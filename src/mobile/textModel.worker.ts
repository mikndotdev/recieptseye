import * as ort from "onnxruntime-web/wasm";
import mjs from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import wasm from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import model from "./text-detection.onnx?url";
import {
  type Answer,
  MODEL_HEIGHT,
  MODEL_WIDTH,
  type Question,
} from "./textModel";

const COUNT = MODEL_WIDTH * MODEL_HEIGHT;
/** In pixels. Smaller spots are noise. */
const MIN_TEXT = 8;

const absolute = (url: string) => new URL(url, location.href).href;
ort.env.wasm.wasmPaths = { mjs: absolute(mjs), wasm: absolute(wasm) };
const loading = ort.InferenceSession.create(absolute(model));

async function countTexts(pixels: Question) {
  const session = await loading;
  const input = new Float32Array(COUNT);
  for (let i = 0; i < COUNT; i++) {
    const [r, g, b] = [pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]];
    input[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255 - 0.5;
  }
  const shape = [1, 1, MODEL_HEIGHT, MODEL_WIDTH];
  const output = await session.run({
    [session.inputNames[0]]: new ort.Tensor("float32", input, shape),
  });
  // For each pixel, how likely it is to be text.
  return countSpots(output[session.outputNames[0]].data as Float32Array);
}

function countSpots(likelihood: Float32Array) {
  const seen = new Uint8Array(COUNT);
  let spots = 0;
  for (let start = 0; start < COUNT; start++) {
    if (seen[start] || likelihood[start] <= 0.5) continue;
    const queue = [start];
    seen[start] = 1;
    for (const i of queue) {
      const x = i % MODEL_WIDTH;
      const neighbors = [i - MODEL_WIDTH, i + MODEL_WIDTH];
      if (x > 0) neighbors.push(i - 1);
      if (x < MODEL_WIDTH - 1) neighbors.push(i + 1);
      for (const next of neighbors) {
        // Also false outside of the image.
        if (!(likelihood[next] > 0.5) || seen[next]) continue;
        seen[next] = 1;
        queue.push(next);
      }
    }
    if (queue.length >= MIN_TEXT) spots++;
  }
  return spots;
}

onmessage = async ({ data }: MessageEvent<Question>) => {
  let answer: Answer;
  try {
    answer = { texts: await countTexts(data) };
  } catch (error) {
    answer = { error: String(error) };
  }
  postMessage(answer);
};
