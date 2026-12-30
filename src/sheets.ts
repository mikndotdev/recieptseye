import { formatMonth } from "./dates";
import { decimalsOf, majorUnits } from "./money";
import type { Money, Receipt, Workspace } from "./useWorkspace";

/** A month or all months, in one currency, as amounts in different ones can't be added up. */
export type Sheet = {
  /** `YYYY-MM`, or `null` for the sheet with all months. */
  month: string | null;
  currency: string;
  total: Money;
  /** The columns. `null` holds receipts without a type. */
  types: (string | null)[];
  /**
   * Every day of the month as `YYYY-MM-DD`, or every month with receipts as
   * `YYYY-MM`. Has an amount for each column that has receipts.
   */
  rows: { period: string; amounts: (Money | undefined)[] }[];
  /** For each column. */
  typeTotals: Money[];
};

export type Dated = Receipt & { purchasedOn: string; total: Money };

/** Whether a receipt has what it takes to be in a sheet. */
export const isDated = (receipt: Receipt): receipt is Dated =>
  receipt.purchasedOn !== null && receipt.total !== null;

/** The months, oldest first, and then the sheet with all months for each currency. */
export function buildSheets({ receipts, productTypeList }: Workspace): Sheet[] {
  const dated = receipts.filter(isDated);
  const currencies = unique(dated.map(({ total }) => total.currency));
  const groups = currencies.map((currency) => {
    const found = dated.filter(({ total }) => total.currency === currency);
    const months = unique(found.map(({ purchasedOn }) => monthOf(purchasedOn)));
    return { currency, found, months };
  });
  const monthly = groups.flatMap(({ currency, found, months }) =>
    months.map((month) => {
      const inMonth = found.filter((r) => monthOf(r.purchasedOn) === month);
      const days = daysOf(month);
      return buildSheet(month, currency, inMonth, productTypeList, days);
    }),
  );
  return [
    // Keeps the order of the currencies within a month.
    ...monthly.sort((a, b) => a.month!.localeCompare(b.month!)),
    ...groups.map(({ currency, found, months }) =>
      buildSheet(null, currency, found, productTypeList, months),
    ),
  ];
}

const monthOf = (date: string) => date.slice(0, 7);
const unique = (values: string[]) => [...new Set(values)].sort();

function daysOf(month: string) {
  const [year, number] = month.split("-").map(Number);
  const count = new Date(year, number, 0).getDate();
  return Array.from(
    { length: count },
    (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`,
  );
}

function buildSheet(
  month: string | null,
  currency: string,
  receipts: Dated[],
  knownTypes: string[],
  periods: string[],
): Sheet {
  const add = (receipts: Dated[]) => ({
    minor: receipts.reduce((sum, { total }) => sum + total.minor, 0),
    currency,
  });
  // Types that were removed from the settings can still be on receipts.
  const used = new Set(receipts.map(({ productType }) => productType));
  const others = [...used]
    .filter((type) => type !== null && !knownTypes.includes(type))
    .sort();
  const types = [...knownTypes, ...others, ...(used.has(null) ? [null] : [])];
  const byType = types.map((type) =>
    receipts.filter(({ productType }) => productType === type),
  );
  const rows = periods.map((period) => ({
    period,
    amounts: byType.map((receipts) => {
      const found = receipts.filter((r) => r.purchasedOn.startsWith(period));
      return found.length > 0 ? add(found) : undefined;
    }),
  }));
  const total = add(receipts);
  return { month, currency, total, types, rows, typeTotals: byType.map(add) };
}

export const NO_TYPE = "No type";

/** Names the sheet, with the currency only if `sheets` has several for the same month. */
export function sheetName({ month, currency }: Sheet, sheets: Sheet[]) {
  const name = month ? formatMonth(month) : "Monthly totals";
  const several = sheets.filter((other) => other.month === month).length > 1;
  return several ? `${name} (${currency})` : name;
}

/** The sheets of a year for `export_excel`, which adds the totals. */
export function yearBooks(workspace: Workspace, year: string) {
  const receipts = workspace.receipts.filter((r) =>
    r.purchasedOn?.startsWith(year),
  );
  const sheets = buildSheets({ ...workspace, receipts });
  return sheets
    .filter(({ month }) => !month)
    .map((summary) => {
      const { currency, types } = summary;
      const months = sheets.filter((s) => s.month && s.currency === currency);
      return {
        currency,
        decimals: decimalsOf(currency),
        types: types.map((type) => type ?? NO_TYPE),
        summary: sheetName(summary, sheets),
        months: months.map((sheet) => ({
          name: sheetName(sheet, sheets),
          month: sheet.month,
          days: sheet.rows.map(({ period, amounts }) => ({
            date: period,
            // All sheets get the same columns, also those without receipts that month.
            amounts: types.map(
              (type) => amounts[sheet.types.indexOf(type)]?.minor ?? null,
            ),
          })),
        })),
      };
    });
}

/** The amounts as plain numbers, so that they can be calculated with. Leaves out the totals. */
export function toCsv({ month, types, rows }: Sheet) {
  const amount = (money?: Money) => (money ? String(majorUnits(money)) : "");
  const lines = [
    [month ? "Day" : "Month", ...types.map((type) => text(type ?? NO_TYPE))],
    ...rows.map(({ period, amounts }) => [period, ...amounts.map(amount)]),
  ];
  // Excel only recognizes UTF-8 by the mark at the start.
  return `\uFEFF${lines.map((line) => line.join(",")).join("\r\n")}\r\n`;
}

function text(value: string) {
  // Spreadsheets would run text that starts like this as a formula.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
