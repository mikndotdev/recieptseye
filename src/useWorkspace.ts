import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

export type Money = { minor: number; currency: string };

export type Receipt = {
  id: number;
  photo: string;
  receivedAt: number;
  status: "pending" | "analyzing" | "complete" | "partial" | "failed";
  shop: string | null;
  productType: string | null;
  purchasedOn: string | null;
  total: Money | null;
  /** Other receipts with the same date and total, and no different shop. */
  duplicates: number[];
};

export type Workspace = {
  id: number;
  name: string;
  /** As entered. */
  productTypes: string;
  productTypeList: string[];
  /** The year that all purchases should be from. */
  year: number | null;
  receipts: Receipt[];
  metrics: {
    scanned: number;
    partial: number;
    failed: number;
    months: { month: string; total: Money }[];
  };
};

/** What can be changed by hand. `total` is in major units, such as euros. */
export type ReceiptEdit = {
  shop: string | null;
  productType: string | null;
  purchasedOn: string | null;
  total: number | null;
  currency: string | null;
};

function report(error: unknown) {
  toast.error("Something went wrong", {
    id: "workspace",
    description: String(error),
  });
}

export type WorkspaceSettings = Pick<
  Workspace,
  "name" | "productTypes" | "year"
>;

/** The open workspace: `undefined` while loading, `null` when none is open. */
export function useWorkspace() {
  const [workspace, setWorkspace] = useState<Workspace | null>();
  const latest = useRef(0);

  /**
   * Runs a command that may change the workspace, then loads the result.
   * Resolves to whether the command succeeded.
   */
  async function update(command?: string, args?: Record<string, unknown>) {
    let succeeded = true;
    if (command) {
      await invoke(command, args).catch((error) => {
        succeeded = false;
        report(error);
      });
    }
    try {
      const load = ++latest.current;
      const loaded = await invoke<Workspace | null>("current_workspace");
      // Photos can arrive faster than they load, so only the last load counts.
      if (load === latest.current) setWorkspace(loaded);
    } catch (error) {
      report(error);
    }
    return succeeded;
  }

  useEffect(() => {
    // Loads once subscribed, so no photo is missed in between.
    const unlisten = listen("photo-received", () => update());
    const unlistenChanges = listen("receipts-changed", () => update());
    const unlistenFailures = listen<string>("analysis-failed", (event) =>
      toast.error("Couldn't analyze a receipt", {
        id: "analysis",
        description: event.payload,
      }),
    );
    const listeners = [unlisten, unlistenChanges, unlistenFailures];
    Promise.all(listeners).then(() => update());
    return () => {
      for (const listener of listeners) listener.then((stop) => stop());
    };
  }, []);

  return {
    workspace,
    create: (name: string) => update("create_workspace", { name }),
    updateSettings: (settings: WorkspaceSettings) =>
      update("update_workspace", settings),
    open: (id: number) => update("open_workspace", { id }),
    close: () => update("close_workspace"),
    deleteReceipts: (ids: number[]) => update("delete_receipts", { ids }),
    analyzeReceipts: (ids: number[]) => update("analyze_receipts", { ids }),
    editReceipt: (id: number, edit: ReceiptEdit) =>
      update("edit_receipt", { id, edit }),
    deleteWorkspace: () => update("delete_workspace"),
    clearData: () => update("clear_data"),
  };
}
