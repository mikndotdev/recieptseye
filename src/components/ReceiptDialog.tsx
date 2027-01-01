import { convertFileSrc } from "@tauri-apps/api/core";
import { Expand } from "lucide-react";
import { type Ref, useId, useRef } from "react";
import { majorUnits } from "../money";
import type { Receipt, ReceiptEdit, Workspace } from "../useWorkspace";
import { PhotoDialog } from "./PhotoDialog";

/** What was entered in the `ReceiptFields` of a form. */
export function readEdit(form: HTMLFormElement): ReceiptEdit {
  const data = new FormData(form);
  const text = (name: string) => String(data.get(name)).trim() || null;
  const total = text("total");
  return {
    shop: text("shop"),
    productType: text("productType"),
    purchasedOn: text("purchasedOn"),
    total: total === null ? null : Number(total),
    currency: text("currency"),
  };
}

/** The photo of a receipt, and its details to edit. */
export function ReceiptFields({
  receipt,
  workspace: { receipts, productTypeList: productTypes },
}: {
  receipt: Receipt;
  workspace: Workspace;
}) {
  const ids = useId();
  const { shop, productType, purchasedOn, total } = receipt;
  const photo = convertFileSrc(receipt.photo);
  const photoDialog = useRef<HTMLDialogElement>(null);
  // Suggestions.
  const shops = [...new Set(receipts.flatMap(({ shop }) => shop ?? []))].sort();
  // Filled in when the receipt has none.
  const currency = receipts.find(({ total }) => total)?.total?.currency;
  // A type that was removed from the settings stays available here.
  const types =
    productType && !productTypes.includes(productType)
      ? [productType, ...productTypes]
      : productTypes;

  return (
    <>
      <div className="grid grid-cols-2 gap-6 py-4">
        <button
          type="button"
          className="relative h-[60vh] cursor-zoom-in overflow-hidden rounded-box bg-base-300"
          aria-label="Enlarge photo"
          onClick={() => photoDialog.current?.showModal()}
        >
          <img src={photo} alt="Receipt" className="size-full object-contain" />
          <span className="btn btn-square btn-sm absolute right-2 bottom-2">
            <Expand className="size-4" aria-hidden />
          </span>
        </button>
        <fieldset className="fieldset content-start">
          <label className="fieldset-legend" htmlFor={`${ids}-shop`}>
            Shop
          </label>
          <input
            id={`${ids}-shop`}
            name="shop"
            list={`${ids}-shops`}
            autoComplete="off"
            defaultValue={shop ?? ""}
            className="input w-full"
          />
          <datalist id={`${ids}-shops`}>
            {shops.map((shop) => (
              <option key={shop} value={shop} />
            ))}
          </datalist>

          <label className="fieldset-legend" htmlFor={`${ids}-type`}>
            Type of product
          </label>
          {productTypes.length > 0 ? (
            <select
              id={`${ids}-type`}
              name="productType"
              defaultValue={productType ?? ""}
              className="select w-full"
            >
              <option value="">–</option>
              {types.map((type) => (
                <option key={type}>{type}</option>
              ))}
            </select>
          ) : (
            <input
              id={`${ids}-type`}
              name="productType"
              defaultValue={productType ?? ""}
              className="input w-full"
            />
          )}

          <label className="fieldset-legend" htmlFor={`${ids}-date`}>
            Date of purchase
          </label>
          <input
            id={`${ids}-date`}
            name="purchasedOn"
            type="date"
            max="9999-12-31"
            defaultValue={purchasedOn ?? ""}
            className="input w-full"
          />

          <label className="fieldset-legend" htmlFor={`${ids}-total`}>
            Total
          </label>
          <div className="flex gap-2">
            <input
              id={`${ids}-total`}
              name="total"
              type="number"
              step="any"
              defaultValue={total ? majorUnits(total) : ""}
              className="input flex-1"
            />
            <input
              name="currency"
              aria-label="Currency"
              required
              pattern="[A-Za-z]{3}"
              title="Three letters, such as EUR"
              placeholder="EUR"
              defaultValue={total?.currency ?? currency ?? "EUR"}
              className="input w-20 uppercase"
            />
          </div>
        </fieldset>
      </div>
      <PhotoDialog ref={photoDialog} src={photo} />
    </>
  );
}

export function ReceiptDialog({
  ref,
  receipt,
  workspace,
  onSave,
}: {
  ref: Ref<HTMLDialogElement>;
  receipt: Receipt;
  workspace: Workspace;
  onSave: (edit: ReceiptEdit) => void;
}) {
  return (
    <dialog ref={ref} className="modal" aria-labelledby="receipt-title">
      <form
        method="dialog"
        className="modal-box max-w-3xl"
        onSubmit={(event) => onSave(readEdit(event.currentTarget))}
      >
        <h2 id="receipt-title" className="text-lg font-semibold">
          Edit receipt
        </h2>
        <ReceiptFields receipt={receipt} workspace={workspace} />
        <div className="modal-action">
          <button
            type="button"
            className="btn"
            onClick={(event) => event.currentTarget.closest("dialog")?.close()}
          >
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
