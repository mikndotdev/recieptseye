import { KeyRound, RefreshCw } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useRef } from "react";
import { Link } from "react-router";
import { isTunnelAccepted, TunnelDialog } from "../components/TunnelDialog";
import { useLayout } from "../Layout";

export function Scanners() {
  const { server, tunnel, setTunnel, refresh, resetToken } =
    useLayout().connection;
  const { workspace } = useLayout().workspaces;
  const tunnelDialog = useRef<HTMLDialogElement>(null);

  if (!workspace) {
    return (
      <section className="mx-auto flex h-full max-w-sm flex-col items-center justify-center gap-4 text-center">
        <p>Open a workspace first. Scanned receipts are added to it.</p>
        <Link to="/" className="btn">
          Go to workspaces
        </Link>
      </section>
    );
  }

  return (
    <>
      <section className="card card-border relative top-1/2 mx-auto max-h-full max-w-sm -translate-y-1/2 overflow-y-auto bg-base-200">
        <div className="card-body items-center text-center">
          <h1 className="card-title">Connect your phone</h1>
          <p>Receipts are added to {workspace.name}.</p>
          <p>
            {tunnel
              ? "Scan this code from any network. Anyone with the link can open it."
              : "Scan this code on the same Wi-Fi network. Your phone will warn that the connection isn't private. That's expected, choose to continue."}
          </p>

          {server.status === "loading" && <span className="loading loading-dots" />}
          {server.status === "loading" && tunnel && (
            <p>Opening the tunnel. This can take a minute.</p>
          )}
          {server.status === "ready" && (
            <>
              <QRCodeSVG
                value={server.url}
                size={224}
                marginSize={4}
                title={`QR code for ${server.url}`}
                className="my-2 rounded-box"
              />
              <code className="break-all select-all">{server.url}</code>
            </>
          )}

          <label className="label my-2">
            <input
              type="checkbox"
              className="toggle"
              checked={tunnel}
              onChange={(e) => {
                const on = e.currentTarget.checked;
                if (on && !isTunnelAccepted()) tunnelDialog.current?.showModal();
                else setTunnel(on);
              }}
            />
            Use Cloudflare Tunnel
          </label>

          <div className="card-actions">
            <button type="button" className="btn" onClick={refresh}>
              <RefreshCw className="size-4" aria-hidden />
              Refresh
            </button>
            <button type="button" className="btn" onClick={resetToken}>
              <KeyRound className="size-4" aria-hidden />
              Reset token
            </button>
          </div>
        </div>
      </section>
      <TunnelDialog ref={tunnelDialog} onAccept={() => setTunnel(true)} />
    </>
  );
}
