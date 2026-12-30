import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import { toast } from "sonner";

export type AiSettings = {
  endpoint: string;
  hasApiKey: boolean;
  model: string;
  systemPrompt: string;
  defaultSystemPrompt: string;
  autoAnalyze: boolean;
};

/** Without `apiKey`, the saved key is kept if the endpoint is the same. */
export type AiChanges = {
  endpoint: string;
  apiKey: string | null;
  model: string;
  systemPrompt: string;
};

/**
 * An estimate in US dollars since the app was started. `null` before the AI was
 * used, or when its prices aren't known.
 */
export function useAiCost() {
  const [cost, setCost] = useState<number | null>(null);

  useEffect(() => {
    const load = () =>
      invoke<number | null>("ai_session_cost").then(setCost, console.error);
    const unlisten = listen("receipts-changed", load);
    unlisten.then(load);
    return () => {
      unlisten.then((stop) => stop());
    };
  }, []);

  return cost;
}

/** The AI settings: `undefined` while loading. */
export function useAi() {
  const [settings, setSettings] = useState<AiSettings>();

  /** Resolves to whether the command succeeded. */
  async function update(command?: string, args?: Record<string, unknown>) {
    try {
      if (command) await invoke(command, args);
      setSettings(await invoke<AiSettings>("ai_settings"));
      return true;
    } catch (error) {
      toast.error("Something went wrong", {
        id: "ai",
        description: String(error),
      });
      return false;
    }
  }

  useEffect(() => {
    update();
  }, []);

  return {
    settings,
    setAutoAnalyze: (on: boolean) => update("set_auto_analyze", { on }),
    save: (changes: AiChanges) => update("save_ai_settings", changes),
  };
}
