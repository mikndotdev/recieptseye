import { Camera, Images, ListChecks, ScanEye, Zap } from "lucide-react";
import { type ChangeEvent, useState } from "react";
import { ConnectionDialog } from "./ConnectionDialog";
import { QuickShoot } from "./QuickShoot";
import { UploadLog } from "./UploadLog";
import { playShutter } from "../shutterSound";
import { useConnection } from "./useConnection";
import { useUploads } from "./useUploads";

const MODES = [
  { id: "camera", label: "Camera", Icon: Camera },
  { id: "quick", label: "Quick shoot", Icon: Zap },
  { id: "auto", label: "Auto", Icon: ScanEye },
  { id: "log", label: "Log", Icon: ListChecks },
] as const;

export function MobileApp() {
  const [mode, setMode] = useState<(typeof MODES)[number]["id"]>("camera");
  const { uploads, upload, retry } = useUploads();
  const connection = useConnection();
  const failed = uploads.filter(({ status }) => status === "failed").length;

  function sendFiles(event: ChangeEvent<HTMLInputElement>) {
    Array.from(event.currentTarget.files ?? []).forEach(upload);
    event.currentTarget.value = ""; // Allows picking the same file again
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-4 pb-[calc(5rem+env(safe-area-inset-bottom))]">
      {mode === "log" && <UploadLog uploads={uploads} onRetry={retry} />}
      {(mode === "quick" || mode === "auto") && (
        <QuickShoot
          auto={mode === "auto"}
          paused={connection !== "connected"}
          onPhoto={upload}
        />
      )}
      {mode === "camera" && (
        <div className="my-auto flex flex-col gap-2">
          <label className="btn btn-lg btn-primary focus-within:outline-2">
            <Camera className="size-5" aria-hidden />
            Open camera
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={(event) => {
                playShutter();
                sendFiles(event);
              }}
            />
          </label>
          <label className="btn btn-lg focus-within:outline-2">
            <Images className="size-5" aria-hidden />
            Choose files
            <input
              type="file"
              accept="image/*"
              multiple
              className="sr-only"
              onChange={sendFiles}
            />
          </label>
        </div>
      )}

      <nav className="dock">
        {MODES.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            aria-current={mode === id}
            className={mode === id ? "dock-active" : ""}
            onClick={() => setMode(id)}
          >
            <span className="indicator">
              {id === "log" && failed > 0 && (
                <span
                  className="indicator-item badge badge-error badge-xs"
                  aria-label={`${failed} not sent`}
                >
                  {failed}
                </span>
              )}
              <Icon className="size-5" aria-hidden />
            </span>
            <span className="dock-label">{label}</span>
          </button>
        ))}
      </nav>
      <ConnectionDialog connection={connection} />
    </main>
  );
}
