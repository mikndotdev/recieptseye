import { useEffect, useRef, useState } from "react";
import { localDate } from "../dates";
import { formatMoney } from "../money";
import type { Receipt } from "../useWorkspace";

const HIDDEN = "resultsHidden";
const SECONDS = "resultSeconds";

export const areResultsShown = () => localStorage.getItem(HIDDEN) !== "true";
export const setResultsShown = (shown: boolean) =>
  localStorage.setItem(HIDDEN, String(!shown));
/** How long each result stays on the screen. */
export const resultSeconds = () => Number(localStorage.getItem(SECONDS) ?? 3);
export const setResultSeconds = (seconds: number) =>
  localStorage.setItem(SECONDS, String(seconds));

/** Shows what was found on a new receipt, large enough to read from a distance. */
export function AnalysisResult({ receipts }: { receipts: Receipt[] }) {
  // Receipts being read for the first time. Analyzing one again keeps its details.
  const reading = useRef(new Set<number>());
  // The latest result replaces the one before, so that they can't pile up.
  const [result, setResult] = useState<Receipt>();

  useEffect(() => {
    for (const receipt of receipts) {
      const { id, status, shop, productType, purchasedOn, total } = receipt;
      if (status === "analyzing") {
        if (!shop && !productType && !purchasedOn && !total)
          reading.current.add(id);
      } else if (
        reading.current.delete(id) &&
        (status === "complete" || status === "partial") &&
        areResultsShown()
      ) {
        setResult(receipt);
      }
    }
  }, [receipts]);

  useEffect(() => {
    if (!result) return;
    const close = () => setResult(undefined);
    const closeOnEscape = (event: KeyboardEvent) =>
      event.key === "Escape" && close();
    const timer = setTimeout(close, resultSeconds() * 1000);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [result]);

  if (!result) return null;
  const { shop, productType, purchasedOn, total } = result;
  return (
    // Not a <dialog>, which would take the focus and cover one that is open.
    <div
      className="modal modal-open"
      role="status"
      onClick={() => setResult(undefined)}
    >
      <div className="modal-box flex w-11/12 max-w-4xl flex-col items-center gap-6 p-12 text-center">
        <p className="line-clamp-2 max-w-full text-5xl leading-tight font-semibold break-words">
          {shop ?? "Unknown shop"}
        </p>
        <p className="text-8xl font-bold tabular-nums">
          {total ? formatMoney(total) : "–"}
        </p>
        <p className="text-4xl">
          {purchasedOn ? localDate(purchasedOn).toLocaleDateString() : "No date"}
        </p>
        {productType && (
          <p className="max-w-full text-4xl break-words text-base-content/70">
            {productType}
          </p>
        )}
      </div>
    </div>
  );
}
