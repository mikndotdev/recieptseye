import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { toast } from "sonner";

type Server =
  | { status: "loading" }
  | { status: "ready"; url: string }
  | { status: "failed" };

/** `done` is announced once connected. */
type Request = { tunnel: boolean; done?: string };

/**
 * Connects while a workspace is open. Mount once: connecting without a tunnel
 * closes the tunnel that is open.
 */
export function useConnection(workspaceOpen: boolean) {
  // A new object reconnects, even when `tunnel` stays the same.
  const [request, setRequest] = useState<Request>({ tunnel: false });
  const [server, setServer] = useState<Server>({ status: "loading" });

  useEffect(() => {
    if (!workspaceOpen) return;
    let stale = false;
    invoke<string>("connect", { tunnel: request.tunnel }).then(
      (url) => {
        if (stale) return;
        setServer({ status: "ready", url });
        if (request.done) toast.success(request.done, { id: "connection" });
      },
      (error) => {
        if (stale) return;
        setServer({ status: "failed" });
        toast.error("Couldn't connect", {
          id: "connection",
          description: String(error),
        });
      },
    );
    return () => {
      stale = true;
    };
  }, [request, workspaceOpen]);

  useEffect(() => {
    // Closing the workspace closed the tunnel, so the next one starts without.
    if (!workspaceOpen) connect({ tunnel: false });
  }, [workspaceOpen]);

  const { tunnel } = request;

  function connect(request: Request) {
    setServer({ status: "loading" });
    setRequest(request);
  }

  async function resetToken() {
    try {
      await invoke("reset_token");
      connect({ tunnel, done: "Token reset. Scan the new code" });
    } catch (error) {
      toast.error("Couldn't reset the token", {
        id: "connection",
        description: String(error),
      });
    }
  }

  return {
    server,
    tunnel,
    setTunnel: (tunnel: boolean) => connect({ tunnel }),
    refresh: () => connect({ tunnel, done: "Address refreshed" }),
    resetToken,
  };
}
