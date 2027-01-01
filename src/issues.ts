import { localDate } from "./dates";
import type { Receipt, Workspace } from "./useWorkspace";

/** One thing to look at: a receipt's details, or receipts that may be the same. */
export type Issue =
  | { kind: "details"; id: number }
  | { kind: "duplicates"; ids: number[] };

export const isDateMismatch = (
  { purchasedOn }: Receipt,
  year: number | null,
) =>
  year !== null &&
  purchasedOn !== null &&
  localDate(purchasedOn).getFullYear() !== year;

/** What is wrong with the details of a receipt. Empty if nothing is. */
export function detailProblems(
  receipt: Receipt,
  { year, productTypeList }: Pick<Workspace, "year" | "productTypeList">,
): string[] {
  const problems: string[] = [];
  if (receipt.status === "failed") problems.push("No data");
  if (receipt.status === "partial") {
    const missing = [
      !receipt.shop && "shop",
      !receipt.productType && productTypeList.length > 0 && "type of product",
      !receipt.purchasedOn && "date",
      !receipt.total && "total",
    ].filter(Boolean);
    problems.push(`Missing: ${missing.join(", ")}`);
  }
  if (receipt.status !== "analyzing" && isDateMismatch(receipt, year))
    problems.push(`Date mismatch: not from ${year}`);
  return problems;
}

/** All issues. Duplicates come first, as deleting one can solve its other issues. */
export function findIssues(workspace: Workspace): Issue[] {
  const { receipts } = workspace;
  const byId = new Map(receipts.map((receipt) => [receipt.id, receipt]));
  const grouped = new Set<number>();
  const issues: Issue[] = [];
  for (const { id, duplicates } of receipts) {
    if (duplicates.length === 0 || grouped.has(id)) continue;
    // Also follows the duplicates of duplicates, so each receipt is in one group.
    const ids = [id];
    grouped.add(id);
    for (const member of ids) {
      for (const other of byId.get(member)?.duplicates ?? []) {
        if (grouped.has(other)) continue;
        grouped.add(other);
        ids.push(other);
      }
    }
    issues.push({ kind: "duplicates", ids });
  }
  for (const receipt of receipts) {
    if (detailProblems(receipt, workspace).length > 0)
      issues.push({ kind: "details", id: receipt.id });
  }
  return issues;
}
