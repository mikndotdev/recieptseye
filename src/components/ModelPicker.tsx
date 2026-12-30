import { type KeyboardEvent, useState } from "react";

/** A field that searches `models`. Only a model from the list can be chosen. */
export function ModelPicker({
  id,
  models,
  value,
  onChange,
}: {
  id: string;
  models: string[];
  value: string;
  onChange: (model: string) => void;
}) {
  // `null` while closed, when the field shows the chosen model.
  const [search, setSearch] = useState<string | null>(null);
  const [active, setActive] = useState(0);

  const open = search !== null;
  const words = (search ?? "").toLowerCase().split(/\s+/);
  const matches = open
    ? models.filter((model) =>
        words.every((word) => model.toLowerCase().includes(word)),
      )
    : [];

  function show(search: string) {
    setSearch(search);
    setActive(0);
  }

  function choose(model: string) {
    onChange(model);
    setSearch(null);
  }

  function handleKey(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) return show("");
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive(Math.max(0, Math.min(matches.length - 1, active + step)));
    } else if (event.key === "Enter" && open) {
      // Chooses instead of submitting the form.
      event.preventDefault();
      if (matches[active]) choose(matches[active]);
    } else if (event.key === "Escape") {
      setSearch(null);
    }
  }

  return (
    <div className="relative flex-1">
      <input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={
          matches[active] ? `${id}-option-${active}` : undefined
        }
        autoComplete="off"
        spellCheck={false}
        required
        disabled={models.length === 0}
        className="input w-full"
        placeholder={
          models.length === 0
            ? "Load the models first"
            : value || "Search models"
        }
        value={search ?? value}
        onFocus={() => show("")}
        onClick={() => !open && show("")}
        onBlur={() => setSearch(null)}
        onChange={(e) => show(e.currentTarget.value)}
        onKeyDown={handleKey}
      />
      {open && (
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label="Models"
          className="menu absolute z-10 mt-1 max-h-60 w-full flex-nowrap overflow-y-auto rounded-box border border-base-300 bg-base-100 shadow-lg"
          // Keeps the focus in the field, so that clicking doesn't close the list.
          onMouseDown={(event) => event.preventDefault()}
        >
          {matches.map((model, index) => (
            <li
              key={model}
              id={`${id}-option-${index}`}
              role="option"
              aria-selected={model === value}
              ref={
                index === active
                  ? (option) => option?.scrollIntoView({ block: "nearest" })
                  : undefined
              }
              onClick={() => choose(model)}
            >
              <span className={index === active ? "menu-active" : ""}>
                {model}
              </span>
            </li>
          ))}
          {matches.length === 0 && (
            <li className="menu-disabled">
              <span>No models found</span>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
