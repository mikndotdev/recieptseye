import type { Money } from "./useWorkspace";

const formatter = (currency: string) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency });

/** 2 for EUR, but 0 for JPY. */
export const decimalsOf = (currency: string) =>
  formatter(currency).resolvedOptions().maximumFractionDigits ?? 2;

/** The amount in euros rather than cents, but in whole yen for JPY. */
export const majorUnits = ({ minor, currency }: Money) =>
  minor / 10 ** decimalsOf(currency);

export function formatMoney(money: Money) {
  return formatter(money.currency).format(majorUnits(money));
}

/** With more decimals for small amounts, as reading a receipt can cost less than a cent. */
export function formatDollars(amount: number) {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: amount < 1 ? 4 : 2,
  }).format(amount);
}
