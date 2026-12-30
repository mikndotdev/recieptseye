import { useEffect, useRef } from "react";
import type { Connection } from "./useConnection";

const MESSAGES: Record<
  Exclude<Connection, "connected">,
  { title: string; text: string; waiting?: string }
> = {
  unreachable: {
    title: "Disconnected",
    text: "Can't reach the computer. Check that the app is open and that both devices are on the same network. If the app was restarted, scan the QR code again.",
    waiting: "Reconnecting",
  },
  expired: {
    title: "This link has expired",
    text: "Scan the QR code under Scanners on the computer again.",
  },
  closed: {
    title: "No workspace open",
    text: "Open a workspace on the computer to send photos to it.",
    waiting: "Waiting for a workspace",
  },
};

/** Covers the page until the computer can receive photos again. */
export function ConnectionDialog({ connection }: { connection: Connection }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const connected = connection === "connected";
  const message = connected ? undefined : MESSAGES[connection];

  useEffect(() => {
    if (connected) dialog.current?.close();
    else if (!dialog.current?.open) dialog.current?.showModal();
  }, [connected]);

  return (
    <dialog
      ref={dialog}
      className="modal"
      aria-labelledby="connection-title"
      onCancel={(event) => event.preventDefault()}
    >
      <div className="modal-box">
        <h2 id="connection-title" className="text-lg font-semibold">
          {message?.title}
        </h2>
        <p className="pt-4">{message?.text}</p>
        {message?.waiting && (
          <p className="flex items-center gap-2 pt-4" role="status">
            <span className="loading loading-dots loading-sm" aria-hidden />
            {message.waiting}
          </p>
        )}
      </div>
    </dialog>
  );
}
