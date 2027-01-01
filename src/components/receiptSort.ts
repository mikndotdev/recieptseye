import type { Receipt } from "../useWorkspace";

const STATUS_ORDER: Receipt["status"][] = [
  "failed",
  "partial",
  "pending",
  "analyzing",
  "complete",
];

/** What each column is sorted by. Missing details are `null`. */
const VALUES = {
  received: (r: Receipt) => r.receivedAt,
  status: (r: Receipt) => STATUS_ORDER.indexOf(r.status),
  shop: (r: Receipt) => r.shop,
  productType: (r: Receipt) => r.productType,
  purchasedOn: (r: Receipt) => r.purchasedOn,
  total: (r: Receipt) => r.total?.minor ?? null,
};

export type SortColumn = keyof typeof VALUES;
export type Sort = { column: SortColumn; descending: boolean };

export const NEWEST_FIRST: Sort = { column: "received", descending: true };

/** Clicking a column sorts it ascending, then descending, then not at all. */
export function nextSort(sort: Sort, column: SortColumn): Sort {
  if (sort.column !== column) return { column, descending: false };
  if (!sort.descending) return { column, descending: true };
  return column === NEWEST_FIRST.column
    ? { column, descending: false }
    : NEWEST_FIRST;
}

/** Receipts without the detail come last in both directions. */
export function sortReceipts(
  receipts: Receipt[],
  { column, descending }: Sort,
): Receipt[] {
  const value = VALUES[column];
  return [...receipts].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    if (column === "total") {
      // Amounts in different currencies can't be compared, so those stay apart.
      const byCurrency = a.total!.currency.localeCompare(b.total!.currency);
      if (byCurrency) return byCurrency;
    }
    const order =
      typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y);
    return descending ? -order : order;
  });
}
