import type { LucideIcon } from "lucide-react";

/** Fills the space where content will appear. */
export function EmptyState({
  icon: Icon,
  title,
  hint,
}: {
  icon: LucideIcon;
  title: string;
  hint: string;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 p-4 text-center">
      <Icon className="mb-3 size-14 opacity-40" strokeWidth={1.25} aria-hidden />
      <p className="text-lg font-semibold">{title}</p>
      <p className="text-sm text-base-content/70">{hint}</p>
    </div>
  );
}
