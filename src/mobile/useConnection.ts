import { useEffect, useState } from "react";
import { callApi } from "./api";

const INTERVAL = 3000;
const TIMEOUT = 4000;
const RETRY = 1000;

export type Connection =
  | "connected"
  | "unreachable"
  | "expired"
  /** Reachable, but without an open workspace to receive photos. */
  | "closed";

async function check(): Promise<Connection> {
  try {
    const signal = AbortSignal.timeout(TIMEOUT);
    const response = await callApi("/api/status", { signal });
    if (response.status === 401) return "expired";
    if (response.status === 409) return "closed";
    return response.ok ? "connected" : "unreachable";
  } catch {
    return "unreachable";
  }
}

/** Asks the computer every few seconds whether it can receive photos. */
export function useConnection() {
  const [connection, setConnection] = useState<Connection>("connected");

  useEffect(() => {
    let stopped = false;
    let timer: number;
    let missed = false;

    async function poll() {
      const result = await check();
      if (stopped) return;
      // A single missed answer is normal on Wi-Fi, or after the phone was locked.
      const unsure = result === "unreachable" && !missed;
      missed = result === "unreachable";
      if (!unsure) setConnection(result);
      timer = window.setTimeout(poll, missed ? RETRY : INTERVAL);
    }

    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  return connection;
}
