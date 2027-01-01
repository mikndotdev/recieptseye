import {
  GlobalWorkerOptions,
  getDocument,
  type PDFPageProxy,
  PasswordException,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import workerSrc from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerSrc;

const MAX_PAGES = 10;
/** Pixels for each point, which is 216 DPI. Less if the photo would get too large. */
const SCALE = 3;
const MAX_WIDTH = 4000;
/** Browsers limit the height of canvases to 16384. */
const MAX_HEIGHT = 16000;

/** Needed for some PDFs, such as Japanese ones that don't include their fonts. */
const DATA = import.meta.glob<string>(
  "/node_modules/pdfjs-dist/{cmaps,standard_fonts,wasm}/*.{bcmap,pfb,ttf,wasm,js}",
  { query: "?url", import: "default", eager: true },
);

class DataFactory {
  async fetch({ filename }: { filename: string }) {
    const path = Object.keys(DATA).find((path) => path.endsWith(`/${filename}`));
    if (!path) throw new Error(`There is no ${filename}`);
    const response = await fetch(DATA[path]);
    return new Uint8Array(await response.arrayBuffer());
  }
}

/** Turns a PDF into one photo, with its pages below each other. */
export async function pdfToPhoto(data: ArrayBuffer): Promise<Blob> {
  const task = getDocument({
    data: new Uint8Array(data),
    BinaryDataFactory: DataFactory,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > MAX_PAGES)
      throw new Error(`It has more than ${MAX_PAGES} pages`);
    const pages: PDFPageProxy[] = [];
    for (let i = 1; i <= pdf.numPages; i++) pages.push(await pdf.getPage(i));

    const sizes = pages.map((page) => page.getViewport({ scale: 1 }));
    const width = Math.max(...sizes.map((size) => size.width));
    const height = sizes.reduce((sum, size) => sum + size.height, 0);
    const scale = Math.min(SCALE, MAX_WIDTH / width, MAX_HEIGHT / height);

    const photo = document.createElement("canvas");
    photo.width = Math.ceil(width * scale);
    photo.height = Math.ceil(height * scale);
    const context = photo.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, photo.width, photo.height);
    let top = 0;
    for (const page of pages) {
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      context.drawImage(canvas, 0, top);
      top += viewport.height;
    }
    return await new Promise((resolve, reject) =>
      photo.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("It's too large"))),
        "image/jpeg",
        0.9,
      ),
    );
  } catch (error) {
    if (error instanceof PasswordException)
      throw new Error("It's protected with a password");
    throw error;
  } finally {
    await task.destroy();
  }
}
