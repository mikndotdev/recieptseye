import type { CSSProperties } from "react";
import { Toaster } from "sonner";

/** Sonner in daisyUI's colors. At the top, because the dock is at the bottom. */
export function Toasts() {
  return (
    <Toaster
      theme="dark"
      position="top-center"
      // Its own color is only readable on dark themes.
      toastOptions={{ classNames: { description: "text-base-content!" } }}
      style={
        {
          "--normal-bg": "var(--color-base-300)",
          "--normal-text": "var(--color-base-content)",
          "--normal-border": "var(--color-base-content)",
          "--border-radius": "var(--radius-box)",
        } as CSSProperties
      }
    />
  );
}
