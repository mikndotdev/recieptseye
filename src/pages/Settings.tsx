import { Trash2 } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { toast } from "sonner";
import { AiSettingsForm } from "../components/AiSettingsForm";
import {
  areResultsShown,
  resultSeconds,
  setResultSeconds,
  setResultsShown,
} from "../components/AnalysisResult";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ThemePicker } from "../components/ThemePicker";
import {
  savedTextSize,
  saveTextSize,
  TEXT_SIZES,
  type TextSize,
} from "../interface";
import { useLayout } from "../Layout";
import mikandevLogo from "../mikandevLogo.png";
import { isMuted, setMuted } from "../receivedSound";
import { useAi } from "../useAi";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold">{title}</h2>
      <div className="card card-border bg-base-200">
        <div className="card-body">{children}</div>
      </div>
    </section>
  );
}

function Setting({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <h3 className="font-semibold">{title}</h3>
        <p className="text-base-content/70">{description}</p>
      </div>
      {children}
    </div>
  );
}

export function Settings() {
  const { clearData } = useLayout().workspaces;
  const dialog = useRef<HTMLDialogElement>(null);
  const [textSize, setTextSize] = useState(savedTextSize);
  const [results, setResults] = useState(areResultsShown);
  const [seconds, setSeconds] = useState(resultSeconds);
  const [sound, setSound] = useState(!isMuted());
  const { settings, setAutoAnalyze, save } = useAi();

  async function clear() {
    if (await clearData()) toast.success("All data cleared");
  }

  return (
    <div className="flex h-full flex-col gap-6 overflow-y-auto">
      <Section title="Analysis">
        <Setting
          title="Auto analyze new pictures"
          description="Reads the details of each receipt as soon as it arrives."
        >
          <input
            type="checkbox"
            className="toggle"
            aria-label="Auto analyze new pictures"
            disabled={!settings}
            checked={settings?.autoAnalyze ?? false}
            onChange={(e) => setAutoAnalyze(e.currentTarget.checked)}
          />
        </Setting>
        <Setting
          title="Show results"
          description="Shows the details of each new receipt in large text while its workspace is on the screen."
        >
          <input
            type="checkbox"
            className="toggle"
            aria-label="Show results"
            checked={results}
            onChange={(e) => {
              setResults(e.currentTarget.checked);
              setResultsShown(e.currentTarget.checked);
            }}
          />
        </Setting>
        <Setting
          title="Show results for"
          description="How long each result stays on the screen."
        >
          <select
            className="select w-56"
            aria-label="Show results for"
            disabled={!results}
            value={seconds}
            onChange={(e) => {
              const seconds = Number(e.currentTarget.value);
              setSeconds(seconds);
              setResultSeconds(seconds);
            }}
          >
            {[1, 2, 3, 4, 5, 7, 10, 15, 30].map((seconds) => (
              <option key={seconds} value={seconds}>
                {seconds} {seconds === 1 ? "second" : "seconds"}
              </option>
            ))}
          </select>
        </Setting>
      </Section>

      <Section title="AI settings">
        {settings ? (
          <AiSettingsForm settings={settings} onSave={save} />
        ) : (
          <span className="loading loading-dots" />
        )}
      </Section>

      <Section title="Interface">
        <Setting title="Theme" description="Changes the colors of this app. Hover over one to try it.">
          <ThemePicker />
        </Setting>
        <Setting
          title="Text size"
          description="Also scales buttons and spacing to match."
        >
          <select
            className="select w-56"
            aria-label="Text size"
            value={textSize}
            onChange={(e) => {
              const size = e.currentTarget.value as TextSize;
              setTextSize(size);
              saveTextSize(size);
            }}
          >
            {Object.keys(TEXT_SIZES).map((size) => (
              <option key={size}>{size}</option>
            ))}
          </select>
        </Setting>
      </Section>

      <Section title="Sound">
        <Setting
          title="Sound for new pictures"
          description="Plays on this computer when a picture arrives from the phone."
        >
          <input
            type="checkbox"
            className="toggle"
            aria-label="Sound for new pictures"
            checked={sound}
            onChange={(e) => {
              setSound(e.currentTarget.checked);
              setMuted(!e.currentTarget.checked);
            }}
          />
        </Setting>
      </Section>

      <Section title="Data management">
        <Setting
          title="Clear data"
          description="Deletes every workspace, receipt and photo."
        >
          <button
            type="button"
            className="btn btn-error"
            onClick={() => dialog.current?.showModal()}
          >
            <Trash2 className="size-4" aria-hidden />
            Clear all data
          </button>
        </Setting>
      </Section>

      <footer className="flex flex-col items-center gap-2 py-4 text-sm">
        <a href="https://mikn.dev" target="_blank" rel="noreferrer">
          <img src={mikandevLogo} alt="MikanDev" className="w-40" />
        </a>
        <span>&copy; 2020-{new Date().getFullYear()} MikanDev</span>
      </footer>

      <ConfirmDialog
        ref={dialog}
        title="Clear all data?"
        confirm="Clear all data"
        onConfirm={clear}
      >
        Every workspace is deleted from this computer, with all its receipts and
        photos.
      </ConfirmDialog>
    </div>
  );
}
