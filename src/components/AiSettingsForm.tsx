import { invoke } from "@tauri-apps/api/core";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { AiChanges, AiSettings } from "../useAi";
import { ModelPicker } from "./ModelPicker";

const SERVICES = [
  { name: "OpenAI", endpoint: "https://api.openai.com/v1" },
  {
    name: "Google AI Studio",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/openai",
  },
  { name: "Anthropic", endpoint: "https://api.anthropic.com/v1" },
  { name: "Vercel AI Gateway", endpoint: "https://ai-gateway.vercel.sh/v1" },
  { name: "OpenRouter", endpoint: "https://openrouter.ai/api/v1" },
  { name: "Mistral", endpoint: "https://api.mistral.ai/v1" },
  { name: "xAI", endpoint: "https://api.x.ai/v1" },
  { name: "Groq", endpoint: "https://api.groq.com/openai/v1" },
];

type ModelList = { models: string[]; hidden: number };

export function AiSettingsForm({
  settings,
  onSave,
}: {
  settings: AiSettings;
  onSave: (changes: AiChanges) => Promise<boolean>;
}) {
  const [endpoint, setEndpoint] = useState(settings.endpoint);
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(settings.model);
  const [systemPrompt, setSystemPrompt] = useState(settings.systemPrompt);
  const [list, setList] = useState<ModelList>();
  const [loading, setLoading] = useState(false);
  const latest = useRef(0);

  const keySaved = settings.hasApiKey && endpoint === settings.endpoint;
  const models = list?.models ?? (model ? [model] : []);

  /** Drops the loaded models, which belong to the previous endpoint or key. */
  function forgetModels() {
    latest.current++;
    setList(undefined);
    setLoading(false);
  }

  function changeEndpoint(endpoint: string) {
    forgetModels();
    setEndpoint(endpoint);
    setApiKey("");
    setModel(endpoint === settings.endpoint ? settings.model : "");
  }

  async function loadModels() {
    const load = ++latest.current;
    setLoading(true);
    try {
      const list = await invoke<ModelList>("list_models", {
        endpoint,
        apiKey: apiKey || null,
      });
      if (load !== latest.current) return;
      setList(list);
      if (!list.models.includes(model)) setModel("");
    } catch (error) {
      if (load !== latest.current) return;
      toast.error("Couldn't load the models", {
        id: "ai",
        description: String(error),
      });
    }
    setLoading(false);
  }

  async function save() {
    const changes = { endpoint, apiKey: apiKey || null, model, systemPrompt };
    if (await onSave(changes)) {
      setApiKey("");
      // Replaces an error that may still be showing, with its description.
      toast.success("AI settings saved", { id: "ai", description: undefined });
    }
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <fieldset className="fieldset">
        <label className="fieldset-legend" htmlFor="ai-service">
          Service
        </label>
        <select
          id="ai-service"
          className="select w-full"
          value={
            SERVICES.some((service) => service.endpoint === endpoint)
              ? endpoint
              : ""
          }
          onChange={(e) => changeEndpoint(e.currentTarget.value)}
        >
          <option value="">Custom</option>
          {SERVICES.map(({ name, endpoint }) => (
            <option key={endpoint} value={endpoint}>
              {name}
            </option>
          ))}
        </select>

        <label className="fieldset-legend" htmlFor="ai-endpoint">
          Endpoint
        </label>
        <input
          id="ai-endpoint"
          type="url"
          required
          placeholder="https://example.com/v1"
          className="input w-full"
          value={endpoint}
          onChange={(e) => changeEndpoint(e.currentTarget.value)}
        />
        <p className="label">Works with any OpenAI-compatible service.</p>

        <label className="fieldset-legend" htmlFor="ai-key">
          API key
        </label>
        <input
          id="ai-key"
          type="password"
          autoComplete="off"
          placeholder={keySaved ? "Saved. Enter a new key to replace it" : ""}
          className="input w-full"
          value={apiKey}
          onChange={(e) => {
            forgetModels();
            setApiKey(e.currentTarget.value);
          }}
        />

        <label className="fieldset-legend" htmlFor="ai-model">
          Model
        </label>
        <div className="flex gap-2">
          <ModelPicker
            id="ai-model"
            models={models}
            value={model}
            onChange={setModel}
          />
          <button
            type="button"
            className="btn"
            disabled={!endpoint || loading}
            onClick={loadModels}
          >
            {loading && <span className="loading loading-dots loading-sm" />}
            Load models
          </button>
        </div>
        <p className="label whitespace-normal">
          {list
            ? `${list.models.length} models shown. ${list.hidden} hidden, because they aren't known to support images and structured outputs.`
            : "Only shows models that support images and structured outputs."}
        </p>

        <label className="fieldset-legend" htmlFor="ai-prompt">
          System prompt
        </label>
        <textarea
          id="ai-prompt"
          required
          rows={10}
          className="textarea w-full"
          value={systemPrompt}
          onChange={(e) => setSystemPrompt(e.currentTarget.value)}
        />
      </fieldset>
      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          className="btn"
          disabled={systemPrompt === settings.defaultSystemPrompt}
          onClick={() => setSystemPrompt(settings.defaultSystemPrompt)}
        >
          Restore default prompt
        </button>
        <button type="submit" className="btn btn-primary">
          Save
        </button>
      </div>
    </form>
  );
}
