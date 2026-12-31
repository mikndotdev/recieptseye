import { type Ref, useRef } from "react";
import type { WorkspaceSettings } from "../useWorkspace";

export function WorkspaceSettingsDialog({
  ref,
  settings,
  onSave,
  onDelete,
}: {
  ref: Ref<HTMLDialogElement>;
  settings: WorkspaceSettings;
  onSave: (settings: WorkspaceSettings) => void;
  onDelete: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);

  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby="settings-title"
      // Drops edits that weren't saved.
      onClose={() => form.current?.reset()}
    >
      <form
        ref={form}
        method="dialog"
        className="modal-box"
        onSubmit={(event) => {
          const data = new FormData(event.currentTarget);
          onSave({
            name: String(data.get("name")),
            productTypes: String(data.get("productTypes")),
            year: Number(data.get("year")) || null,
          });
        }}
      >
        <h2 id="settings-title" className="text-lg font-semibold">
          Workspace settings
        </h2>
        <fieldset className="fieldset py-4">
          <label className="fieldset-legend" htmlFor="workspace-name">
            Name
          </label>
          <input
            id="workspace-name"
            name="name"
            required
            pattern=".*\S.*"
            title="Enter a name"
            defaultValue={settings.name}
            className="input w-full"
          />
          <label className="fieldset-legend" htmlFor="workspace-year">
            Year
          </label>
          <input
            id="workspace-year"
            name="year"
            type="number"
            min={1900}
            max={2999}
            defaultValue={settings.year ?? ""}
            className="input w-full"
          />
          <p className="label">
            Optional. Receipts from another year get a warning.
          </p>
          <label className="fieldset-legend" htmlFor="product-types">
            Product types
          </label>
          <textarea
            id="product-types"
            name="productTypes"
            rows={6}
            placeholder={"Groceries\nTravel\nOffice supplies"}
            defaultValue={settings.productTypes}
            className="textarea w-full"
          />
          <p className="label">
            One per line. The AI picks one for each receipt, or none if this is
            empty.
          </p>
        </fieldset>
        <div className="modal-action">
          <button
            type="button"
            className="btn btn-outline btn-error mr-auto"
            onClick={(event) => {
              event.currentTarget.closest("dialog")?.close();
              onDelete();
            }}
          >
            Delete workspace
          </button>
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
