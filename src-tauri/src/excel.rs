//! Writes the receipts of a year as an Excel file, with totals that Excel calculates.

use rust_xlsxwriter::{
    ColNum, ExcelDateTime, Format, FormatAlign, FormatBorder, Formula, RowNum, Workbook, Worksheet,
    XlsxError,
    utility::{cell_range, quote_sheet_name, row_col_to_cell},
};
use serde::Deserialize;

/// The months of a year with receipts in one currency.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Book {
    currency: String,
    decimals: u8,
    /// The columns of every sheet.
    types: Vec<String>,
    months: Vec<Month>,
    /// The name of the sheet with a row for each month.
    summary: String,
}

#[derive(Deserialize)]
struct Month {
    /// Of its sheet.
    name: String,
    /// `YYYY-MM`
    month: String,
    days: Vec<Day>,
}

#[derive(Deserialize)]
struct Day {
    /// `YYYY-MM-DD`
    date: String,
    /// For each column, in the currency's smallest unit.
    amounts: Vec<Option<i64>>,
}

/// An amount in the currency's smallest unit, and the formula for it if it isn't entered.
struct Cell {
    amount: i64,
    formula: Option<String>,
}

struct Row {
    date: ExcelDateTime,
    cells: Vec<Option<Cell>>,
}

pub fn write(books: &[Book]) -> Result<Vec<u8>, XlsxError> {
    let mut workbook = Workbook::new();
    for book in books {
        let mut summary = Vec::new();
        for month in &book.months {
            let mut rows = Vec::new();
            for day in &month.days {
                let entered = |amount| Cell {
                    amount,
                    formula: None,
                };
                rows.push(Row {
                    date: ExcelDateTime::parse_from_str(&day.date)?,
                    cells: day.amounts.iter().map(|a| a.map(entered)).collect(),
                });
            }
            let name = sheet_name(&month.name);
            let sheet = workbook.add_worksheet().set_name(&name)?;
            book.write_table(sheet, "Day", "yyyy-mm-dd", &rows)?;

            // Each cell of the summary points at a total of the month's sheet.
            let total = |i| Cell {
                amount: column_total(&rows, i),
                formula: Some(format!(
                    "={}!{}",
                    quote_sheet_name(&name),
                    row_col_to_cell(total_row(rows.len()), i as ColNum + 1)
                )),
            };
            summary.push(Row {
                date: ExcelDateTime::parse_from_str(&format!("{}-01", month.month))?,
                cells: (0..book.types.len()).map(|i| Some(total(i))).collect(),
            });
        }
        let sheet = workbook.add_worksheet();
        sheet.set_name(sheet_name(&book.summary))?;
        book.write_table(sheet, "Month", "mmm yyyy", &summary)?;
    }
    workbook.save_to_buffer()
}

/// Leaves an empty row between the table and its totals, so that Excel sees them as separate.
fn total_row(rows: usize) -> RowNum {
    rows as RowNum + 2
}

fn column_total(rows: &[Row], column: usize) -> i64 {
    let cells = rows.iter().filter_map(|row| row.cells[column].as_ref());
    cells.map(|cell| cell.amount).sum()
}

/// Excel limits the length of names, and the characters in them.
fn sheet_name(name: &str) -> String {
    let name = name.replace(['[', ']', ':', '*', '?', '/', '\\'], "-");
    name.chars().take(31).collect()
}

/// The width of a column for this heading. Characters such as Japanese ones are twice as wide.
fn text_width(text: &str) -> f64 {
    let widths = text.chars().map(|c| if c.is_ascii() { 1.0 } else { 2.0 });
    (widths.sum::<f64>() + 3.0).min(60.0)
}

impl Book {
    /// The width of a column for amounts up to this one. The library's own autofit doesn't
    /// count the thousands separators and the currency.
    fn amount_width(&self, minor: i64) -> f64 {
        let digits = minor.to_string().len() as f64;
        (digits * 4.0 / 3.0 + 8.0).max(12.0)
    }

    fn write_table(
        &self,
        sheet: &mut Worksheet,
        corner: &str,
        date_format: &str,
        rows: &[Row],
    ) -> Result<(), XlsxError> {
        let decimals = usize::from(self.decimals);
        let point = if decimals > 0 { "." } else { "" };
        let money = Format::new().set_num_format(format!(
            "#,##0{point}{} \"{}\"",
            "0".repeat(decimals),
            self.currency
        ));
        let bold = Format::new().set_bold();
        let heading = bold.clone().set_border_bottom(FormatBorder::Thin);
        let amount_heading = heading.clone().set_align(FormatAlign::Right);
        let date = bold.clone().set_num_format(date_format);
        let total = money.clone().set_bold();

        let value = |minor: i64| minor as f64 / 10f64.powi(i32::from(self.decimals));
        // The result is only for programs that show the file without calculating.
        let formula =
            |formula: String, minor| Formula::new(formula).set_result(value(minor).to_string());

        let last_column = self.types.len() as ColNum;
        let total_column = last_column + 2;
        let last_row = rows.len() as RowNum;
        let total_row = total_row(rows.len());

        sheet.write_with_format(0, 0, corner, &heading)?;
        for (i, name) in self.types.iter().enumerate() {
            sheet.write_with_format(0, i as ColNum + 1, name, &amount_heading)?;
        }
        sheet.write_with_format(0, total_column, "Total", &amount_heading)?;

        for (i, row) in rows.iter().enumerate() {
            let y = i as RowNum + 1;
            sheet.write_with_format(y, 0, &row.date, &date)?;
            for (i, cell) in row.cells.iter().enumerate() {
                let x = i as ColNum + 1;
                match cell {
                    Some(Cell {
                        amount,
                        formula: Some(text),
                    }) => sheet.write_with_format(y, x, formula(text.clone(), *amount), &money)?,
                    Some(Cell { amount, .. }) => {
                        sheet.write_with_format(y, x, value(*amount), &money)?
                    }
                    None => sheet.write_blank(y, x, &money)?,
                };
            }
            let sum = row.cells.iter().flatten().map(|cell| cell.amount).sum();
            let range = cell_range(y, 1, y, last_column);
            sheet.write_with_format(
                y,
                total_column,
                formula(format!("=SUM({range})"), sum),
                &total,
            )?;
        }

        sheet.write_with_format(total_row, 0, "Total", &bold)?;
        let mut sum = 0;
        for i in 0..self.types.len() {
            let x = i as ColNum + 1;
            let amount = column_total(rows, i);
            let range = cell_range(1, x, last_row, x);
            sheet.write_with_format(
                total_row,
                x,
                formula(format!("=SUM({range})"), amount),
                &total,
            )?;
            sum += amount;
        }
        let range = cell_range(total_row, 1, total_row, last_column);
        sheet.write_with_format(
            total_row,
            total_column,
            formula(format!("=SUM({range})"), sum),
            &total,
        )?;

        sheet.set_freeze_panes(1, 1)?;
        sheet.set_column_width(0, 12)?;
        for (i, name) in self.types.iter().enumerate() {
            let width = text_width(name).max(self.amount_width(column_total(rows, i)));
            sheet.set_column_width(i as ColNum + 1, width)?;
        }
        sheet.set_column_width(total_column, self.amount_width(sum))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;

    use calamine::{Reader, Xlsx};
    use serde_json::json;

    use super::*;

    #[test]
    fn totals_are_formulas() {
        let day = |date, amounts| json!({ "date": date, "amounts": amounts });
        let books: Vec<Book> = serde_json::from_value(json!([{
            "currency": "EUR", "decimals": 2, "types": ["Food", "=1+1"], "summary": "Monthly totals",
            "months": [
                { "name": "Nov 2026", "month": "2026-11", "days": [
                    day("2026-11-01", json!([1999, null])), day("2026-11-02", json!([1, 500])),
                ] },
                { "name": "12/2026", "month": "2026-12", "days": [day("2026-12-01", json!([null, 250]))] },
            ],
        }]))
        .unwrap();
        let mut file: Xlsx<_> = Xlsx::new(Cursor::new(write(&books).unwrap())).unwrap();
        assert_eq!(
            file.sheet_names(),
            ["Nov 2026", "12-2026", "Monthly totals"]
        );

        let mut formula = |sheet: &str, cell| {
            let formulas = file.worksheet_formula(sheet).unwrap();
            formulas.get_value(cell).cloned().unwrap_or_default()
        };
        assert_eq!(formula("Nov 2026", (1, 1)), "");
        assert_eq!(formula("Nov 2026", (0, 2)), "");
        assert_eq!(formula("Nov 2026", (1, 4)), "SUM(B2:C2)");
        assert_eq!(formula("Nov 2026", (4, 1)), "SUM(B2:B3)");
        assert_eq!(formula("Nov 2026", (4, 4)), "SUM(B5:C5)");
        assert_eq!(formula("Monthly totals", (1, 1)), "'Nov 2026'!B5");
        assert_eq!(formula("Monthly totals", (2, 2)), "'12-2026'!C4");

        let summary = file.worksheet_range("Monthly totals").unwrap();
        assert_eq!(summary.get_value((4, 4)).unwrap().to_string(), "27.5");
    }
}
