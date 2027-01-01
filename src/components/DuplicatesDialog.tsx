import { convertFileSrc } from "@tauri-apps/api/core";
import { Trash2 } from "lucide-react";
import { type Ref, useState } from "react";
import { localDate } from "../dates";
import { formatMoney } from "../money";
import type { Receipt } from "../useWorkspace";

/** Receipts side by side, to select some of them. */
export function DuplicateList({
  receipts,
  selected,
  onSelect,
}: {
  receipts: Receipt[];
  selected: number[];
  onSelect: (ids: number[]) => void;
}) {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-4 py-2">
      {receipts.map(({ id, photo, shop, purchasedOn, total, receivedAt }) => (
        <li key={id}>
          <label className="flex cursor-pointer flex-col gap-2 rounded-box bg-base-200 p-3 has-checked:outline-2 has-checked:outline-error">
            <img
              src={convertFileSrc(photo)}
              alt="Receipt"
              className="h-64 w-full rounded-box bg-base-300 object-contain"
            />
            <span className="flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                className="checkbox checkbox-sm"
                checked={selected.includes(id)}
                onChange={(event) =>
                  onSelect(
                    event.currentTarget.checked
                      ? [...selected, id]
                      : selected.filter((other) => other !== id),
                  )
                }
              />
              {shop ?? "Unknown shop"}
            </span>
            <span className="flex justify-between gap-2 text-sm">
              <span>
                {purchasedOn && localDate(purchasedOn).toLocaleDateString()}
              </span>
              <span className="tabular-nums">
                {total && formatMoney(total)}
              </span>
            </span>
            <span className="text-xs">
              Scanned {new Date(receivedAt).toLocaleString()}
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/** Shows receipts that may be the same side by side, to delete the extra ones. */
export function DuplicatesDialog({
  ref,
  receipts,
  onDelete,
}: {
  ref: Ref<HTMLDialogElement>;
  receipts: Receipt[];
  onDelete: (ids: number[]) => void;
}) {
  const [selected, setSelected] = useState<number[]>([]);

  return (
    <dialog ref={ref} className="modal" aria-labelledby="duplicates-title">
      <form method="dialog" className="modal-box max-w-3xl">
        <h2 id="duplicates-title" className="text-lg font-semibold">
          Possible duplicates
        </h2>
        <p className="py-2">
          These receipts have the same date and total. Select the ones to
          delete.
        </p>
        <DuplicateList
          receipts={receipts}
          selected={selected}
          onSelect={setSelected}
        />
        <div className="modal-action">
          <button className="btn">Close</button>
          <button
            type="button"
            className="btn btn-error"
            disabled={selected.length === 0}
            onClick={() => onDelete(selected)}
          >
            <Trash2 className="size-4" aria-hidden />
            Delete {selected.length} selected
          </button>
        </div>
      </form>
      <form method="dialog" className="modal-backdrop">
        <button>Close</button>
      </form>
    </dialog>
  );
}
