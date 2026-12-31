import { X } from "lucide-react";
import { type Ref, useState } from "react";

/** The whole photo as large as the window allows. Clicking it fills the width. */
export function PhotoDialog({
  ref,
  src,
}: {
  ref: Ref<HTMLDialogElement>;
  src: string;
}) {
  const [zoomed, setZoomed] = useState(false);

  return (
    <dialog
      ref={ref}
      className="modal"
      aria-label="Photo"
      onClose={() => setZoomed(false)}
    >
      <div className="modal-box relative h-[calc(100dvh-3rem)] max-h-none w-[calc(100vw-3rem)] max-w-none overflow-hidden p-0">
        <div className="h-full overflow-auto">
          <button
            type="button"
            aria-label={zoomed ? "Show the whole photo" : "Zoom in"}
            className={`block w-full ${zoomed ? "cursor-zoom-out" : "h-full cursor-zoom-in"}`}
            onClick={() => setZoomed(!zoomed)}
          >
            <img
              src={src}
              alt="Receipt"
              className={`w-full ${zoomed ? "" : "h-full object-contain"}`}
            />
          </button>
        </div>
        <button
          type="button"
          className="btn btn-circle absolute top-4 right-6"
          aria-label="Close photo"
          onClick={(event) => event.currentTarget.closest("dialog")?.close()}
        >
          <X className="size-5" aria-hidden />
        </button>
      </div>
    </dialog>
  );
}
