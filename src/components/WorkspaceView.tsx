import { convertFileSrc } from "@tauri-apps/api/core";
import {
  ArrowDown,
  ArrowUp,
  Pencil,
  ReceiptText,
  ScanText,
  Settings2,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type {
  Receipt,
  ReceiptEdit,
  Workspace,
  WorkspaceSettings,
} from "../useWorkspace";
import { localDate } from "../dates";
import { findIssues, isDateMismatch, type Issue } from "../issues";
import { formatDollars, formatMoney } from "../money";
import { useAiCost } from "../useAi";
import { AddFilesButton } from "./AddFilesButton";
import { AnalysisResult } from "./AnalysisResult";
import { ConfirmDialog } from "./ConfirmDialog";
import { DuplicatesDialog } from "./DuplicatesDialog";
import { EmptyState } from "./EmptyState";
import { IssuesDialog } from "./IssuesDialog";
import { ReceiptDialog } from "./ReceiptDialog";
import {
  NEWEST_FIRST,
  nextSort,
  type Sort,
  type SortColumn,
  sortReceipts,
} from "./receiptSort";
import { WorkspaceSettingsDialog } from "./WorkspaceSettingsDialog";

const STATUSES: Record<Receipt["status"], { label: string; color: string }> = {
  pending: { label: "Not analyzed", color: "badge-ghost" },
  analyzing: { label: "Analyzing", color: "badge-info" },
  complete: { label: "Done", color: "badge-success" },
  partial: { label: "Partial data", color: "badge-warning" },
  failed: { label: "Error", color: "badge-error" },
};

function StatusBadge({ status }: Pick<Receipt, "status">) {
  const { label, color } = STATUSES[status];
  return (
    <span className={`badge badge-sm whitespace-nowrap ${color}`}>
      {status === "analyzing" && (
        <span className="loading loading-dots loading-xs" aria-hidden />
      )}
      {label}
    </span>
  );
}

function SortHeader({
  column,
  sort,
  onSort,
  className,
  children,
}: {
  column: SortColumn;
  sort: Sort;
  onSort: (sort: Sort) => void;
  className?: string;
  children: string;
}) {
  const active = sort.column === column;
  const Arrow = active && sort.descending ? ArrowDown : ArrowUp;
  return (
    <th
      className={className}
      aria-sort={
        active ? (sort.descending ? "descending" : "ascending") : undefined
      }
    >
      <button
        type="button"
        className="group inline-flex cursor-pointer items-center gap-1 whitespace-nowrap hover:text-base-content"
        onClick={() => onSort(nextSort(sort, column))}
      >
        {children}
        <Arrow
          className={`size-3.5 ${active ? "" : "opacity-0 group-hover:opacity-50"}`}
          aria-hidden
        />
      </button>
    </th>
  );
}

export function WorkspaceView({
  workspace,
  onClose,
  onSaveSettings,
  onDelete,
  onAnalyze,
  onEdit,
  onDeleteWorkspace,
}: {
  workspace: Workspace;
  onClose: () => void;
  onSaveSettings: (settings: WorkspaceSettings) => void;
  onDelete: (ids: number[]) => void;
  onAnalyze: (ids: number[]) => void;
  onEdit: (id: number, edit: ReceiptEdit) => Promise<boolean>;
  onDeleteWorkspace: () => void;
}) {
  const { id, name, productTypes, productTypeList, year, receipts, metrics } =
    workspace;
  const issues = findIssues(workspace);
  const aiCost = useAiCost();
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [sort, setSort] = useState(NEWEST_FIRST);
  const [deleting, setDeleting] = useState<number[]>([]);
  // `opened` makes the form start over each time.
  const [editing, setEditing] = useState<{ receipt: Receipt; opened: number }>();
  const [comparing, setComparing] = useState<{ ids: number[]; opened: number }>();
  const [reviewing, setReviewing] = useState<{ issues: Issue[]; opened: number }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const duplicatesDialog = useRef<HTMLDialogElement>(null);
  const issuesDialog = useRef<HTMLDialogElement>(null);
  const editDialog = useRef<HTMLDialogElement>(null);
  const settingsDialog = useRef<HTMLDialogElement>(null);
  const workspaceDialog = useRef<HTMLDialogElement>(null);

  function select(ids: number[], on: boolean) {
    const next = new Set(selected);
    for (const id of ids) on ? next.add(id) : next.delete(id);
    setSelected(next);
  }

  useEffect(() => {
    if (editing) editDialog.current?.showModal();
  }, [editing]);

  useEffect(() => {
    if (comparing) duplicatesDialog.current?.showModal();
  }, [comparing]);

  useEffect(() => {
    if (reviewing) issuesDialog.current?.showModal();
  }, [reviewing]);

  function askToDelete(ids: number[]) {
    setDeleting(ids);
    dialog.current?.showModal();
  }

  function confirmDelete() {
    duplicatesDialog.current?.close();
    select(deleting, false);
    onDelete(deleting);
  }

  return (
    <div className="flex h-full flex-col gap-4">
      <header className="flex items-center justify-between gap-4">
        <h1 className="truncate text-lg font-semibold">{name}</h1>
        <div className="flex shrink-0 items-center gap-2">
          {aiCost !== null && (
            <p
              className="pr-2 text-sm tabular-nums"
              title="Estimated from the tokens used since the app was started, at list prices"
            >
              AI cost this session: ~{formatDollars(aiCost)}
            </p>
          )}
          {selected.size > 0 && (
            <>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => {
                  onAnalyze([...selected]);
                  setSelected(new Set());
                }}
              >
                <ScanText className="size-4" aria-hidden />
                Analyze {selected.size} selected
              </button>
              <button
                type="button"
                className="btn btn-error btn-sm"
                onClick={() => askToDelete([...selected])}
              >
                <Trash2 className="size-4" aria-hidden />
                Delete {selected.size} selected
              </button>
            </>
          )}
          <AddFilesButton workspace={id} />
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => settingsDialog.current?.showModal()}
          >
            <Settings2 className="size-4" aria-hidden />
            Workspace settings
          </button>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close workspace
          </button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-[1fr_16rem] gap-4">
        <section className="flex flex-col overflow-auto rounded-box bg-base-200">
          <table className="table table-sm table-pin-rows">
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    aria-label="Select all receipts"
                    disabled={receipts.length === 0}
                    checked={
                      selected.size > 0 && selected.size === receipts.length
                    }
                    ref={(box) => {
                      if (box)
                        box.indeterminate =
                          selected.size > 0 && selected.size < receipts.length;
                    }}
                    onChange={(e) =>
                      select(
                        receipts.map(({ id }) => id),
                        e.currentTarget.checked,
                      )
                    }
                  />
                </th>
                <SortHeader column="received" sort={sort} onSort={setSort}>
                  Received
                </SortHeader>
                <SortHeader column="status" sort={sort} onSort={setSort}>
                  Status
                </SortHeader>
                <SortHeader column="shop" sort={sort} onSort={setSort}>
                  Shop
                </SortHeader>
                <SortHeader column="productType" sort={sort} onSort={setSort}>
                  Type of product
                </SortHeader>
                <SortHeader column="purchasedOn" sort={sort} onSort={setSort}>
                  Date of purchase
                </SortHeader>
                <SortHeader column="total" sort={sort} onSort={setSort} className="text-right">
                  Total
                </SortHeader>
                <th />
              </tr>
            </thead>
            <tbody>
              {sortReceipts(receipts, sort).map((receipt) => (
                <tr key={receipt.id}>
                  <td>
                    <input
                      type="checkbox"
                      className="checkbox checkbox-sm"
                      aria-label="Select receipt"
                      checked={selected.has(receipt.id)}
                      onChange={(e) =>
                        select([receipt.id], e.currentTarget.checked)
                      }
                    />
                  </td>
                  <td>
                    <img
                      src={convertFileSrc(receipt.photo)}
                      alt={`Receipt received ${new Date(receipt.receivedAt).toLocaleString()}`}
                      loading="lazy"
                      className="size-16 rounded-box bg-base-300 object-cover"
                    />
                  </td>
                  <td>
                    <div className="flex flex-col items-start gap-1">
                      <StatusBadge status={receipt.status} />
                      {receipt.duplicates.length > 0 && (
                        <button
                          type="button"
                          className="badge badge-warning badge-outline badge-sm cursor-pointer whitespace-nowrap"
                          title="Another receipt has the same date and total"
                          onClick={() =>
                            setComparing({
                              ids: [receipt.id, ...receipt.duplicates],
                              opened: (comparing?.opened ?? 0) + 1,
                            })
                          }
                        >
                          Possible duplicate
                        </button>
                      )}
                      {isDateMismatch(receipt, year) && (
                        <span
                          className="badge badge-warning badge-outline badge-sm whitespace-nowrap"
                          title={`The purchase isn't from ${year}, the year of this workspace`}
                        >
                          Date mismatch
                        </span>
                      )}
                    </div>
                  </td>
                  <td>{receipt.shop ?? "–"}</td>
                  <td>
                    {receipt.productType ??
                      // Without any types to pick from, none is missing.
                      (productTypeList.length > 0 && "–")}
                  </td>
                  <td>
                    {receipt.purchasedOn
                      ? localDate(receipt.purchasedOn).toLocaleDateString()
                      : "–"}
                  </td>
                  <td className="text-right tabular-nums">
                    {receipt.total ? formatMoney(receipt.total) : "–"}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <button
                      type="button"
                      className="btn btn-ghost btn-square btn-sm"
                      aria-label="Edit receipt"
                      disabled={receipt.status === "analyzing"}
                      onClick={() =>
                        setEditing({
                          receipt,
                          opened: (editing?.opened ?? 0) + 1,
                        })
                      }
                    >
                      <Pencil className="size-4" aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-square btn-sm"
                      aria-label="Delete receipt"
                      onClick={() => askToDelete([receipt.id])}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {receipts.length === 0 && (
            <EmptyState
              icon={ReceiptText}
              title="No receipts yet"
              hint="Connect your phone under Scanners, or add files from this computer."
            />
          )}
        </section>

        <aside className="overflow-y-auto rounded-box bg-base-200">
          <div className="stats stats-vertical w-full">
            <div className="stat">
              <div className="stat-title">Receipts scanned</div>
              <div className="stat-value">{metrics.scanned}</div>
            </div>
            <div className="stat">
              <div className="stat-title">Partially detected</div>
              <div className="stat-value">{metrics.partial}</div>
            </div>
            <div className="stat">
              <div className="stat-title">Detection errors</div>
              <div className="stat-value">{metrics.failed}</div>
            </div>
          </div>
          <div className="px-4 pt-2">
            <button
              type="button"
              className="btn btn-sm btn-block"
              disabled={issues.length === 0}
              onClick={() =>
                setReviewing({ issues, opened: (reviewing?.opened ?? 0) + 1 })
              }
            >
              View all issues
              <span
                className={`badge badge-sm tabular-nums ${issues.length > 0 ? "badge-warning" : ""}`}
              >
                {issues.length}
              </span>
            </button>
          </div>
          <div className="px-6 py-4">
            <h2 className="font-semibold">Totals by month</h2>
            {metrics.months.length === 0 && <p>No totals yet.</p>}
            <ul>
              {metrics.months.map(({ month, total }) => (
                <li
                  key={month + total.currency}
                  className="flex justify-between gap-2 py-1"
                >
                  <span>
                    {localDate(`${month}-01`).toLocaleDateString(undefined, {
                      month: "short",
                      year: "numeric",
                    })}
                  </span>
                  <span className="tabular-nums">{formatMoney(total)}</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>

      <AnalysisResult receipts={receipts} />

      <WorkspaceSettingsDialog
        ref={settingsDialog}
        settings={{ name, productTypes, year }}
        onSave={onSaveSettings}
        onDelete={() => workspaceDialog.current?.showModal()}
      />

      {editing && (
        <ReceiptDialog
          key={editing.opened}
          ref={editDialog}
          receipt={editing.receipt}
          workspace={workspace}
          onSave={(edit) => onEdit(editing.receipt.id, edit)}
        />
      )}

      {comparing && (
        <DuplicatesDialog
          key={comparing.opened}
          ref={duplicatesDialog}
          receipts={receipts.filter(({ id }) => comparing.ids.includes(id))}
          onDelete={askToDelete}
        />
      )}

      {reviewing && (
        <IssuesDialog
          key={reviewing.opened}
          ref={issuesDialog}
          issues={reviewing.issues}
          workspace={workspace}
          onSave={onEdit}
          onDelete={askToDelete}
        />
      )}

      <ConfirmDialog
        ref={dialog}
        title={
          deleting.length === 1
            ? "Delete receipt?"
            : `Delete ${deleting.length} receipts?`
        }
        confirm="Delete"
        onConfirm={confirmDelete}
      >
        {deleting.length === 1
          ? "Its photo is deleted from this computer too."
          : "Their photos are deleted from this computer too."}
      </ConfirmDialog>

      <ConfirmDialog
        ref={workspaceDialog}
        title={`Delete ${name}?`}
        confirm="Delete workspace"
        onConfirm={onDeleteWorkspace}
      >
        The workspace is deleted from this computer, with all its receipts and
        photos ({receipts.length}).
      </ConfirmDialog>
    </div>
  );
}
