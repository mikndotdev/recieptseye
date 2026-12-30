import {
  type Answer,
  MODEL_HEIGHT,
  MODEL_WIDTH,
  type Question,
} from "./textModel";

/** Width of the frames that motion is measured in. */
const WIDTH = 160;
const INTERVAL = 50;
/** Motion is measured over this many frames, as single ones are too close together. */
const MOTION_FRAMES = 2;
/** Motion is compared in blocks this wide, to even out camera noise and fine print. */
const BLOCK = 5;
const MAX_MOTION = 4;
/** How many frames the camera has to be still, to not get a blurred photo. */
const STILL_FRAMES = 3;

/** Test photos of receipts had 48 pieces of text or more, and other things at most 10. */
const MIN_TEXTS = 20;
/** How long to wait before looking at the same scene again, to save battery. */
const LOOK_AGAIN = 400;
/**
 * How long a receipt has to be gone before the next one counts. Its text also
 * disappears for a moment while the camera focuses.
 */
const GONE = 500;
/** The same while the camera moves, as blur hides text for longer. */
const GONE_MOVING = 1000;

export type Phase = "waiting" | "steadying" | "taken";

/** The average brightness of each block. */
function averageBlocks({ data, width, height }: ImageData) {
  const columns = Math.floor(width / BLOCK);
  const rows = Math.floor(height / BLOCK);
  const blocks = new Float32Array(columns * rows);
  for (let y = 0; y < rows * BLOCK; y++)
    for (let x = 0; x < columns * BLOCK; x++) {
      const i = (y * width + x) * 4;
      blocks[Math.floor(y / BLOCK) * columns + Math.floor(x / BLOCK)] +=
        (0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2]) / BLOCK ** 2;
    }
  return blocks;
}

function motion(a: Float32Array, b: Float32Array) {
  if (a.length !== b.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

function createContext(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext("2d", { willReadFrequently: true })!;
}

/** The frame at the model's size. Of a wide one only the middle, to keep text readable. */
function modelPixels(
  video: HTMLVideoElement,
  context: CanvasRenderingContext2D,
): Question {
  const { videoWidth, videoHeight } = video;
  const width = Math.min(
    videoWidth,
    (videoHeight * MODEL_WIDTH) / MODEL_HEIGHT,
  );
  const scale = MODEL_HEIGHT / videoHeight;
  context.clearRect(0, 0, MODEL_WIDTH, MODEL_HEIGHT);
  context.drawImage(
    video,
    (videoWidth - width) / 2,
    0,
    width,
    videoHeight,
    0,
    0,
    width * scale,
    MODEL_HEIGHT,
  );
  return context.getImageData(0, 0, MODEL_WIDTH, MODEL_HEIGHT).data;
}

/**
 * Calls `onReceipt` once for each receipt that is held still in front of the
 * camera. The next one only counts after the last one is gone. Returns a
 * function that stops watching.
 */
export function watchForReceipts(
  video: HTMLVideoElement,
  onReceipt: () => void,
  onPhase: (phase: Phase) => void,
  onError: (error: string) => void,
) {
  const worker = new Worker(new URL("./textModel.worker.ts", import.meta.url), {
    type: "module",
  });
  const modelContext = createContext(MODEL_WIDTH, MODEL_HEIGHT);
  let context = createContext(WIDTH, WIDTH);
  const earlier: Float32Array[] = [];
  let phase: Phase = "waiting";
  let still = 0;
  let looking = false;
  /** Whether the camera was still for the frame being looked at, and since. */
  let sharp = false;
  let lookedAt = 0;
  let goneSince: number | undefined;
  /** Like `goneSince`, but only counts while the camera is still. */
  let stillGoneSince: number | undefined;

  function change(next: Phase) {
    if (next !== phase) onPhase(next);
    phase = next;
  }

  function check() {
    if (!video.videoWidth) return;
    const height = Math.round((WIDTH * video.videoHeight) / video.videoWidth);
    if (context.canvas.height !== height) context = createContext(WIDTH, height);
    context.drawImage(video, 0, 0, WIDTH, height);
    const blocks = averageBlocks(context.getImageData(0, 0, WIDTH, height));
    const steady =
      earlier.length === MOTION_FRAMES &&
      motion(earlier[0], blocks) < MAX_MOTION;
    earlier.push(blocks);
    if (earlier.length > MOTION_FRAMES) earlier.shift();
    still = steady ? still + 1 : 0;
    if (!steady) {
      sharp = false;
      stillGoneSince = undefined;
    }

    const newScene = still >= STILL_FRAMES && !sharp;
    if (looking || !(newScene || performance.now() - lookedAt >= LOOK_AGAIN))
      return;
    looking = true;
    sharp = still >= STILL_FRAMES;
    const pixels = modelPixels(video, modelContext);
    worker.postMessage(pixels, [pixels.buffer]);
  }

  worker.onmessage = ({ data }: MessageEvent<Answer>) => {
    if ("error" in data) return fail(data.error);
    looking = false;
    lookedAt = performance.now();
    const receipt = data.texts >= MIN_TEXTS;

    if (phase === "taken") {
      if (receipt) {
        goneSince = stillGoneSince = undefined;
        return;
      }
      goneSince ??= lookedAt;
      if (sharp) stillGoneSince ??= lookedAt;
      if (
        lookedAt - goneSince >= GONE_MOVING ||
        lookedAt - (stillGoneSince ?? lookedAt) >= GONE
      )
        change("waiting");
    } else if (receipt && sharp) {
      goneSince = stillGoneSince = undefined;
      change("taken");
      onReceipt();
    } else {
      change(receipt ? "steadying" : "waiting");
    }
  };
  worker.onerror = (event) => fail(event.message);

  function fail(error: string) {
    stop();
    onError(error);
  }

  function stop() {
    clearInterval(timer);
    worker.terminate();
  }

  onPhase(phase);
  const timer = setInterval(check, INTERVAL);
  return stop;
}
