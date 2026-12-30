import { formatMonth, localDate } from "../dates";
import { formatMoney } from "../money";
import { NO_TYPE, type Sheet } from "../sheets";

const CELL = "border-r border-b border-base-content/15 px-3 py-1";
const HEADING = `${CELL} bg-base-300 font-semibold`;

/** A read-only spreadsheet with a row per day or month, and a column per product type. */
export function SheetTable({ sheet }: { sheet: Sheet }) {
  const { month, types, rows, typeTotals } = sheet;
  return (
    <table className="border-separate border-spacing-0 text-sm whitespace-nowrap">
      <thead className="sticky top-0 z-10">
        <tr>
          <th scope="col" className={`${HEADING} sticky left-0 text-left`}>
            {month ? "Day" : "Month"}
          </th>
          {types.map((type) => (
            <th
              key={type}
              scope="col"
              className={`${HEADING} min-w-28 text-right`}
            >
              {type ?? NO_TYPE}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ period, amounts }) => (
          <tr key={period}>
            <th scope="row" className={`${HEADING} sticky left-0 text-left`}>
              {month
                ? localDate(period).toLocaleDateString()
                : formatMonth(period)}
            </th>
            {amounts.map((amount, i) => (
              <td key={i} className={`${CELL} text-right tabular-nums`}>
                {amount && formatMoney(amount)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      <tfoot className="sticky bottom-0 z-10">
        <tr>
          <th scope="row" className={`${HEADING} sticky left-0 text-left`}>
            Total
          </th>
          {typeTotals.map((total, i) => (
            <td key={i} className={`${HEADING} text-right tabular-nums`}>
              {formatMoney(total)}
            </td>
          ))}
        </tr>
      </tfoot>
    </table>
  );
}
