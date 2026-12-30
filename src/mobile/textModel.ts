/** The size of the images that the model was made for. */
export const MODEL_WIDTH = 600;
export const MODEL_HEIGHT = 800;

/** RGBA pixels. */
export type Question = Uint8ClampedArray<ArrayBuffer>;
/** The number of pieces of text found. */
export type Answer = { texts: number } | { error: string };
