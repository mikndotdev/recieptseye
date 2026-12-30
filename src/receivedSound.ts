import { playShutter } from "./shutterSound";

const MUTED = "receivedSoundMuted";

export const isMuted = () => localStorage.getItem(MUTED) === "true";
export const setMuted = (muted: boolean) =>
  localStorage.setItem(MUTED, String(muted));

/** Tells that a photo arrived, unless muted in the settings. */
export function playReceived() {
  if (!isMuted()) playShutter();
}
