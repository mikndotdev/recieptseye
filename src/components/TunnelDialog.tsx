import type { Ref } from "react";

const ACCEPTED = "tunnelAccepted";

export const isTunnelAccepted = () =>
  localStorage.getItem(ACCEPTED) === "true";

/** Explains the tunnel before its first use. Open it with `showModal()`. */
export function TunnelDialog({
  ref,
  onAccept,
}: {
  ref: Ref<HTMLDialogElement>;
  onAccept: () => void;
}) {
  return (
    <dialog ref={ref} className="modal" aria-labelledby="tunnel-title">
      <form method="dialog" className="modal-box">
        <h2 id="tunnel-title" className="text-lg font-semibold">
          Use Cloudflare Tunnel?
        </h2>
        <div className="flex flex-col gap-3 py-4">
          <p>
            Everything between your phone and this computer, including your
            photos, will be proxied through Cloudflare's servers.
          </p>
          <p>
            By continuing, you agree to Cloudflare's{" "}
            <a
              href="https://www.cloudflare.com/website-terms/"
              target="_blank"
              rel="noreferrer"
              className="link"
            >
              Terms of Use
            </a>
            . See also its{" "}
            <a
              href="https://www.cloudflare.com/privacypolicy/"
              target="_blank"
              rel="noreferrer"
              className="link"
            >
              Privacy Policy
            </a>
            .
          </p>
        </div>
        <div className="modal-action">
          <button type="submit" className="btn">
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            onClick={() => {
              localStorage.setItem(ACCEPTED, "true");
              onAccept();
            }}
          >
            Continue
          </button>
        </div>
      </form>
    </dialog>
  );
}
