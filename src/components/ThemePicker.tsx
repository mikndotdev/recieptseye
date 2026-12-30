import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { applyInterface, saveTheme, savedTheme, THEMES } from "../interface";

const GAP = 4;

function Swatches() {
  return (
    <span className="flex gap-1" aria-hidden>
      <span className="size-3 rounded-full bg-primary" />
      <span className="size-3 rounded-full bg-secondary" />
      <span className="size-3 rounded-full bg-accent" />
      <span className="size-3 rounded-full bg-neutral" />
    </span>
  );
}

/** Lists each theme in its own colors, and shows the hovered one on the whole app. */
export function ThemePicker() {
  const [theme, setTheme] = useState(savedTheme);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  // Also ends a preview when leaving the page.
  useEffect(() => applyInterface, []);

  /**
   * The menu floats at a fixed place. Themes differ in sizes, so it would
   * otherwise move away from the mouse during a preview.
   */
  function place() {
    const { top, bottom, right } = button.current!.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height, style } = menu.current!;
    const fitsBelow = bottom + GAP + height <= innerHeight;
    style.left = `${right - width}px`;
    style.top = `${fitsBelow ? bottom + GAP : Math.max(GAP, top - GAP - height)}px`;
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        popoverTarget="themes"
        aria-label={`Theme: ${theme}`}
        className="select w-56 cursor-pointer justify-between bg-none pe-3 capitalize"
      >
        {theme}
        <span className="flex items-center gap-2">
          <Swatches />
          <ChevronDown className="size-4" aria-hidden />
        </span>
      </button>
      <div
        ref={menu}
        id="themes"
        popover="auto"
        role="radiogroup"
        aria-label="Theme"
        className="fixed inset-auto m-0 h-80 w-56 overflow-y-auto rounded-lg border border-base-content/30 bg-base-100 p-0 shadow-xl"
        onToggle={(event) => {
          if (event.newState === "open") {
            place();
            menu.current!.querySelector<HTMLElement>(":checked")?.focus();
          } else applyInterface();
        }}
        onMouseLeave={applyInterface}
      >
        {THEMES.map((name) => (
          <label
            key={name}
            data-theme={name}
            className="flex h-10 cursor-pointer items-center justify-between bg-base-100 px-3 text-sm text-base-content capitalize outline-base-content -outline-offset-2 hover:bg-base-300 has-checked:font-bold has-focus-visible:outline-2"
            onMouseEnter={() => {
              document.documentElement.dataset.theme = name;
            }}
          >
            <input
              type="radio"
              name="theme"
              className="sr-only"
              checked={name === theme}
              onChange={() => {
                setTheme(name);
                saveTheme(name);
              }}
              onClick={(event) => {
                // Arrow keys also click, but without a mouse button.
                if (event.detail > 0) menu.current!.hidePopover();
              }}
            />
            {name}
            <Swatches />
          </label>
        ))}
      </div>
    </>
  );
}
