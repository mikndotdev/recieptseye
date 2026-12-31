import { convertFileSrc } from "@tauri-apps/api/core";
import { Expand } from "lucide-react";
import { type Ref, useRef } from "react";
import { majorUnits } from "../money";
import type { Receipt, ReceiptEdit } from "../useWorkspace";
import { PhotoDialog } from "./PhotoDialog";

export function ReceiptDialog({
  ref,
  receipt,
  shops,
  productTypes,
  currency,
  onSave,
}: {
  ref: Ref<HTMLDialogElement>;
  receipt: Receipt;
  /** Suggestions. */
  shops: string[];
  /** The types to choose from. When empty, any text is allowed. */
  productTypes: string[];
  /** Filled in when the receipt has none. */
  currency: string;
  onSave: (edit: ReceiptEdit) => void;
}) {
  const { shop, productType, purchasedOn, total } = receipt;
  const photo = convertFileSrc(receipt.photo);
  const photoDialog = useRef<HTMLDialogElement>(null);
  // A type that was removed from the settings stays available here.
  const types =
    productType && !productTypes.includes(productType)
      ? [productType, ...productTypes]
      : productTypes;

  function save(form: HTMLFormElement) {
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name)).trim() || null;
    const total = text("total");
    onSave({
      shop: text("shop"),
      productType: text("productType"),
      purchasedOn: text("purchasedOn"),
      total: total === null ? null : Number(total),
      currency: text("currency"),
    });
  }

  return (
    <>
      <dialog ref={ref} className="modal" aria-labelledby="receipt-title">
        <form
          method="dialog"
          className="modal-box max-w-3xl"
          onSubmit={(event) => save(event.currentTarget)}
        >
          <h2 id="receipt-title" className="text-lg font-semibold">
            Edit receipt
          </h2>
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
              <label className="fieldset-legend" htmlFor="receipt-shop">
                Shop
              </label>
              <input
                id="receipt-shop"
                name="shop"
                list="known-shops"
                autoComplete="off"
                defaultValue={shop ?? ""}
                className="input w-full"
              />
              <datalist id="known-shops">
                {shops.map((shop) => (
                  <option key={shop} value={shop} />
                ))}
              </datalist>

              <label className="fieldset-legend" htmlFor="receipt-type">
                Type of product
              </label>
              {productTypes.length > 0 ? (
                <select
                  id="receipt-type"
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
                  id="receipt-type"
                  name="productType"
                  defaultValue={productType ?? ""}
                  className="input w-full"
                />
              )}

              <label className="fieldset-legend" htmlFor="receipt-date">
                Date of purchase
              </label>
              <input
                id="receipt-date"
                name="purchasedOn"
                type="date"
                max="9999-12-31"
                defaultValue={purchasedOn ?? ""}
                className="input w-full"
              />

              <label className="fieldset-legend" htmlFor="receipt-total">
                Total
              </label>
              <div className="flex gap-2">
                <input
                  id="receipt-total"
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
                  defaultValue={total?.currency ?? (currency || "EUR")}
                  className="input w-20 uppercase"
                />
              </div>
            </fieldset>
          </div>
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
      <PhotoDialog ref={photoDialog} src={photo} />
    </>
  );
}
