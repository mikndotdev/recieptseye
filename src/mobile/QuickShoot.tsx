import { Check, Flashlight, FlashlightOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { type Phase, watchForReceipts } from "./receiptDetector";
import { playShutter } from "../shutterSound";

const HINTS: Record<Phase, string> = {
  waiting: "Hold a receipt in front of the camera",
  steadying: "Hold still",
  taken: "Photo taken. Remove the receipt, or tap the button for the next one",
};

// TypeScript doesn't know `torch` yet.
type Torch = { torch?: boolean };

/**
 * A live viewfinder that hands over each photo the moment it is taken. With
 * `auto`, it also takes one whenever it sees a receipt.
 */
export function QuickShoot({
  auto,
  paused,
  onPhoto,
}: {
  auto: boolean;
  /** Stops `auto` from taking photos. */
  paused: boolean;
  onPhoto: (photo: Blob) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  /** `undefined` when the page can't control the light. */
  const [light, setLight] = useState<boolean>();
  const [shots, setShots] = useState(0);
  const [phase, setPhase] = useState<Phase>("waiting");

  useEffect(() => {
    let stream: MediaStream | undefined;
    let closed = false;

    async function open() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: "environment",
            width: { ideal: 3840 },
            height: { ideal: 2160 },
          },
        });
        if (closed) stream.getTracks().forEach((track) => track.stop());
        else if (video.current) video.current.srcObject = stream;
      } catch (error) {
        if (closed) return;
        setFailed(true);
        toast.error("Can't open the camera", {
          id: "camera",
          description: String(error),
        });
      }
    }

    if (!failed) open();
    return () => {
      closed = true;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [failed]);

  useEffect(() => {
    if (!auto || !ready || paused) return;
    const stop = watchForReceipts(
      video.current!,
      () => latestShoot.current(),
      setPhase,
      (error) =>
        toast.error("Auto mode doesn't work on this phone", {
          id: "auto",
          description: error,
        }),
    );
    // The phone may be propped up without being touched. Not all browsers support this.
    const lock = navigator.wakeLock?.request("screen").catch(() => undefined);
    return () => {
      stop();
      lock?.then((lock) => lock?.release());
    };
  }, [auto, ready, paused]);

  const track = () =>
    (video.current!.srcObject as MediaStream).getVideoTracks()[0];

  function handlePlaying() {
    setReady(true);
    const { torch } = (track().getCapabilities?.() ?? {}) as Torch;
    if (torch) setLight((light) => light ?? false);
  }

  async function switchLight(on: boolean) {
    try {
      await track().applyConstraints({
        // Constraints left out are dropped, which could lower the resolution.
        ...track().getConstraints(),
        advanced: [{ torch: on } as MediaTrackConstraintSet],
      });
      setLight(on);
    } catch (error) {
      toast.error("Can't switch the flashlight", {
        id: "light",
        description: String(error),
      });
    }
  }

  function shoot() {
    playShutter();
    setShots((shots) => shots + 1);
    const source = video.current!;
    const canvas = document.createElement("canvas");
    canvas.width = source.videoWidth;
    canvas.height = source.videoHeight;
    canvas.getContext("2d")!.drawImage(source, 0, 0);
    canvas.toBlob((photo) => photo && onPhoto(photo), "image/jpeg", 0.92);
  }

  const latestShoot = useRef(shoot);
  latestShoot.current = shoot;

  if (failed) {
    return (
      <button type="button" className="btn" onClick={() => {
          setReady(false);
          setFailed(false);
        }}>
        Try camera again
      </button>
    );
  }

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative w-full">
        <video
          ref={video}
          autoPlay
          muted
          playsInline
          onPlaying={handlePlaying}
          className="max-h-[60dvh] w-full rounded-box bg-base-300"
        />
        {light !== undefined && (
          <button
            type="button"
            className={`btn btn-circle absolute top-2 right-2 ${light ? "btn-primary" : ""}`}
            aria-label="Flashlight"
            aria-pressed={light}
            onClick={() => switchLight(!light)}
          >
            {light ? (
              <Flashlight className="size-5" aria-hidden />
            ) : (
              <FlashlightOff className="size-5" aria-hidden />
            )}
          </button>
        )}
        {shots > 0 && (
          <div
            // A new key restarts the animation for each photo.
            key={shots}
            className="pointer-events-none absolute inset-0 grid animate-taken place-items-center"
          >
            <span className="rounded-full bg-success p-5 text-success-content">
              <Check className="size-16" strokeWidth={3} aria-hidden />
            </span>
          </div>
        )}
      </div>
      {auto && <p role="status">{HINTS[phase]}</p>}
      <button
        type="button"
        className="btn btn-circle btn-primary size-20"
        aria-label="Take and send photo"
        disabled={!ready}
        onClick={shoot}
      />
    </div>
  );
}
