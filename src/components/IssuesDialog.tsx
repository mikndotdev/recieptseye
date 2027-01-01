import { CircleCheck, Trash2, TriangleAlert } from "lucide-react";
import { type Ref, useState } from "react";
import { detailProblems, findIssues, type Issue } from "../issues";
import type { ReceiptEdit, Workspace } from "../useWorkspace";
import { DuplicateList } from "./DuplicatesDialog";
import { EmptyState } from "./EmptyState";
import { ReceiptFields, readEdit } from "./ReceiptDialog";

/** Goes through issues one by one. */
export function IssuesDialog({
  ref,
  issues,
  workspace,
  onSave,
  onDelete,
}: {
  ref: Ref<HTMLDialogElement>;
  /** As found when this was opened, so that solving one doesn't move the others. */
  issues: Issue[];
  workspace: Workspace;
  /** Resolves to whether it was saved. */
  onSave: (id: number, edit: ReceiptEdit) => Promise<boolean>;
  onDelete: (ids: number[]) => void;
}) {
  const { receipts } = workspace;
  const [position, setPosition] = useState(0);
  const [selected, setSelected] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);

  const receiptsOf = (issue: Issue) =>
    receipts.filter(({ id }) =>
      issue.kind === "details" ? id === issue.id : issue.ids.includes(id),
    );
  // Issues are skipped once their receipts are deleted.
  const steps = issues
    .map((issue, index) => ({ issue, index, receipts: receiptsOf(issue) }))
    .filter(
      ({ issue, receipts }) =>
        receipts.length >= (issue.kind === "duplicates" ? 2 : 1),
    );
  const found = steps.findIndex(({ index }) => index >= position);
  const at = found === -1 ? steps.length : found;
  const step = at < steps.length ? steps[at] : undefined;
  const previous = at > 0 ? steps[at - 1] : undefined;
  const left = step ? 0 : findIssues(workspace).length;

  function goTo(index: number) {
    setSelected([]);
    setPosition(index);
  }

  async function save(form: HTMLFormElement) {
    if (step?.issue.kind !== "details") return;
    setSaving(true);
    const saved = await onSave(step.issue.id, readEdit(form));
    setSaving(false);
    if (saved) goTo(step.index + 1);
  }

  let problems: string[] = [];
  if (step?.issue.kind === "details")
    problems = detailProblems(step.receipts[0], workspace);
  else if (step?.receipts.some(({ duplicates }) => duplicates.length > 0))
    problems = ["Possible duplicates: same date and total"];
  const analyzing = step?.receipts[0].status === "analyzing";
  // Those may have been deleted elsewhere in the meantime.
  const deletable = selected.filter((id) =>
    step?.receipts.some((receipt) => receipt.id === id),
  );

  return (
    <dialog ref={ref} className="modal" aria-labelledby="issues-title">
      <form
        className="modal-box max-w-3xl"
        onSubmit={(event) => {
          event.preventDefault();
          save(event.currentTarget);
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="issues-title" className="mr-2 text-lg font-semibold">
            {step ? `Issue ${at + 1} of ${steps.length}` : "Issues"}
          </h2>
          {problems.map((problem) => (
            <span key={problem} className="badge badge-warning badge-outline">
              {problem}
            </span>
          ))}
          {step && problems.length === 0 && (
            <span className={`badge ${analyzing ? "badge-info" : "badge-success"}`}>
              {analyzing ? "Analyzing" : "Fixed"}
            </span>
          )}
        </div>

        {step?.issue.kind === "details" && (
          <ReceiptFields
            // Starts over for another receipt, and once it was analyzed.
            key={`${step.issue.id} ${step.receipts[0].status}`}
            receipt={step.receipts[0]}
            workspace={workspace}
          />
        )}
        {step?.issue.kind === "duplicates" && (
          <>
            <p className="py-2">
              Select the ones to delete, or skip this if they are different
              receipts.
            </p>
            <DuplicateList
              receipts={step.receipts}
              selected={selected}
              onSelect={setSelected}
            />
          </>
        )}
        {!step && (
          <div className="flex h-64 flex-col">
            {left === 0 ? (
              <EmptyState
                icon={CircleCheck}
                title="No issues left"
                hint="All receipts look fine."
              />
            ) : (
              <EmptyState
                icon={TriangleAlert}
                title={left === 1 ? "1 issue is left" : `${left} issues are left`}
                hint="You've reached the end. Close this and open it again to go through the rest."
              />
            )}
          </div>
        )}

        <div className="modal-action">
          <button
            type="button"
            className="btn mr-auto"
            onClick={(event) => event.currentTarget.closest("dialog")?.close()}
          >
            Close
          </button>
          <button
            type="button"
            className="btn"
            disabled={!previous || saving}
            onClick={() => previous && goTo(previous.index)}
          >
            Previous
          </button>
          {step && (
            <button
              type="button"
              className="btn"
              disabled={saving}
              onClick={() => goTo(step.index + 1)}
            >
              Skip
            </button>
          )}
          {step?.issue.kind === "details" && (
            <>
              <button
                type="button"
                className="btn btn-error"
                disabled={saving}
                onClick={() => onDelete([step.receipts[0].id])}
              >
                <Trash2 className="size-4" aria-hidden />
                Delete
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={saving || analyzing}
              >
                Save
              </button>
            </>
          )}
          {step?.issue.kind === "duplicates" && (
            <button
              type="button"
              className="btn btn-error"
              disabled={deletable.length === 0}
              onClick={() => onDelete(deletable)}
            >
              <Trash2 className="size-4" aria-hidden />
              Delete {deletable.length} selected
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
