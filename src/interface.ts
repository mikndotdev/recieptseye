/** The themes enabled in index.css, which also has the default. */
export const THEMES = [
  "light", "dark", "cupcake", "bumblebee", "emerald", "corporate",
  "synthwave", "retro", "cyberpunk", "valentine", "halloween", "garden",
  "forest", "aqua", "lofi", "pastel", "fantasy", "wireframe", "black",
  "luxury", "dracula", "cmyk", "autumn", "business", "acid", "lemonade",
  "night", "coffee", "winter", "dim", "nord", "sunset", "caramellatte",
  "abyss", "silk",
].sort();

/** The names of the text sizes, with the size of normal text in pixels. */
export const TEXT_SIZES = {
  Small: 14,
  Medium: 16,
  Large: 18,
  "Extra large": 20,
};
export type TextSize = keyof typeof TEXT_SIZES;

export const savedTheme = () => localStorage.getItem("theme") ?? "abyss";
export const savedTextSize = () =>
  (localStorage.getItem("textSize") ?? "Medium") as TextSize;

export function saveTheme(theme: string) {
  localStorage.setItem("theme", theme);
  applyInterface();
}

export function saveTextSize(size: TextSize) {
  localStorage.setItem("textSize", size);
  applyInterface();
}

export function applyInterface() {
  const root = document.documentElement;
  root.dataset.theme = savedTheme();
  // Everything is sized relative to this.
  root.style.fontSize = `${TEXT_SIZES[savedTextSize()]}px`;
}
