import { type ReactNode, type Ref, useId } from "react";

/** Asks before something is deleted for good. Open it with `showModal()`. */
export function ConfirmDialog({
  ref,
  title,
  confirm,
  onConfirm,
  children,
}: {
  ref: Ref<HTMLDialogElement>;
  title: string;
  confirm: string;
  onConfirm: () => void;
  children: ReactNode;
}) {
  const titleId = useId();

  return (
    <dialog ref={ref} className="modal" aria-labelledby={titleId}>
      <form method="dialog" className="modal-box">
        <h2 id={titleId} className="text-lg font-semibold">
          {title}
        </h2>
        <p className="py-4">{children} This can't be undone.</p>
        <div className="modal-action">
          <button type="submit" className="btn">
            Cancel
          </button>
          <button type="submit" className="btn btn-error" onClick={onConfirm}>
            {confirm}
          </button>
        </div>
      </form>
    </dialog>
  );
}
