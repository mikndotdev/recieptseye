import { invoke } from "@tauri-apps/api/core";
import { ChevronRight, FolderOpen, Plus } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { formatMonth } from "../dates";
import { formatMoney } from "../money";
import type { Money } from "../useWorkspace";
import { EmptyState } from "./EmptyState";
import { NewWorkspaceDialog } from "./NewWorkspaceDialog";

type Summary = {
  id: number;
  name: string;
  createdAt: number;
  receiptCount: number;
  /** Receipts with missing details, or that couldn't be read. */
  incomplete: number;
  lastReceivedAt: number | null;
  firstPurchase: string | null;
  lastPurchase: string | null;
  /** One for each currency. */
  totals: Money[];
};

const formatDay = (time: number) => new Date(time).toLocaleDateString();

/** Such as `Nov 2026 – Dec 2026`, or only one month. */
function period({ firstPurchase, lastPurchase }: Summary) {
  if (!firstPurchase || !lastPurchase) return "–";
  const first = formatMonth(firstPurchase.slice(0, 7));
  const last = formatMonth(lastPurchase.slice(0, 7));
  return first === last ? first : `${first} – ${last}`;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="flex flex-col">
      <span className="text-xs text-base-content/70">{label}</span>
      <span className="font-medium">{children}</span>
    </span>
  );
}

function WorkspaceCard({
  summary,
  onOpen,
}: {
  summary: Summary;
  onOpen: () => void;
}) {
  const { name, createdAt, receiptCount, incomplete, lastReceivedAt, totals } =
    summary;
  return (
    <button
      type="button"
      className="card card-border w-full cursor-pointer bg-base-200 text-left hover:bg-base-300"
      onClick={onOpen}
    >
      <span className="card-body w-full flex-row items-center gap-4 p-5">
        <span className="flex min-w-0 flex-1 flex-col gap-3">
          <span className="flex items-start justify-between gap-4">
            <span className="line-clamp-2 min-w-0 text-lg font-semibold break-words">
              {name}
            </span>
            {incomplete > 0 && (
              <span className="badge badge-warning badge-soft mt-0.5 shrink-0">
                {incomplete} incomplete
              </span>
            )}
          </span>
          <span className="flex flex-wrap gap-x-10 gap-y-2">
            <Fact label="Receipts">{receiptCount}</Fact>
            {receiptCount > 0 && (
              <>
                <Fact label="Total">
                  {totals.map(formatMoney).join(" + ") || "–"}
                </Fact>
                <Fact label="Purchases">{period(summary)}</Fact>
              </>
            )}
            {lastReceivedAt !== null && (
              <Fact label="Last receipt added">{formatDay(lastReceivedAt)}</Fact>
            )}
            <Fact label="Created">{formatDay(createdAt)}</Fact>
          </span>
        </span>
        <ChevronRight className="size-5 shrink-0 opacity-60" aria-hidden />
      </span>
    </button>
  );
}

function AddCard({ onCreate }: { onCreate: (name: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <>
      <button
        type="button"
        className="card card-dash w-full cursor-pointer border-base-content/40 text-left hover:bg-base-200"
        onClick={() => dialog.current?.showModal()}
      >
        <span className="card-body w-full flex-row items-center gap-4 p-5">
          <Plus className="size-8 shrink-0" aria-hidden />
          <span className="text-lg font-semibold">New workspace</span>
        </span>
      </button>
      <NewWorkspaceDialog ref={dialog} onCreate={onCreate} />
    </>
  );
}

export function WorkspaceList({
  onCreate,
  onOpen,
}: {
  /** Without it, workspaces can't be added here. */
  onCreate?: (name: string) => void;
  onOpen: (id: number) => void;
}) {
  const [workspaces, setWorkspaces] = useState<Summary[]>();

  useEffect(() => {
    invoke<Summary[]>("list_workspaces").then(setWorkspaces, (error) =>
      toast.error("Couldn't load workspaces", {
        id: "workspaces",
        description: String(error),
      }),
    );
  }, []);

  if (!onCreate && workspaces?.length === 0) {
    return (
      <div className="flex h-full flex-col">
        <EmptyState
          icon={FolderOpen}
          title="No workspaces yet"
          hint="Create one under Workspace first."
        />
      </div>
    );
  }
  return (
    <section className="h-full overflow-y-auto">
      <ul className="flex flex-col gap-4">
        {workspaces?.map((summary) => (
          <li key={summary.id}>
            <WorkspaceCard
              summary={summary}
              onOpen={() => onOpen(summary.id)}
            />
          </li>
        ))}
        {onCreate && (
          <li>
            <AddCard onCreate={onCreate} />
          </li>
        )}
      </ul>
    </section>
  );
}
