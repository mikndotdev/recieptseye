import { type Ref, useRef } from "react";

/** Asks for the name of a new workspace. Open it with `showModal()`. */
export function NewWorkspaceDialog({
  ref,
  onCreate,
}: {
  ref: Ref<HTMLDialogElement>;
  onCreate: (name: string) => void;
}) {
  const form = useRef<HTMLFormElement>(null);

  return (
    <dialog
      ref={ref}
      className="modal"
      aria-labelledby="new-workspace-title"
      onClose={() => form.current?.reset()}
    >
      <form
        ref={form}
        method="dialog"
        className="modal-box"
        onSubmit={(event) =>
          onCreate(String(new FormData(event.currentTarget).get("name")))
        }
      >
        <h2 id="new-workspace-title" className="text-lg font-semibold">
          Name your workspace
        </h2>
        <input
          name="name"
          required
          pattern=".*\S.*"
          title="Enter a name"
          aria-labelledby="new-workspace-title"
          className="input mt-4 w-full"
        />
        <div className="modal-action">
          <button
            type="button"
            className="btn"
            onClick={(event) => event.currentTarget.closest("dialog")?.close()}
          >
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Create
          </button>
        </div>
      </form>
    </dialog>
  );
}
