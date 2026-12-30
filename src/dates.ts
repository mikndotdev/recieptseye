// Without a time, dates would be read as UTC and could shift by a day.
export const localDate = (date: string) => new Date(`${date}T00:00`);

/** Such as Dec 2026 for `2026-12`. */
export const formatMonth = (month: string) =>
  localDate(`${month}-01`).toLocaleDateString(undefined, {
    month: "short",
    year: "numeric",
  });
