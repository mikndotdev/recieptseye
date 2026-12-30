import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ArrowLeft, Download, FileSpreadsheet, Table2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { toast } from "sonner";
import { EmptyState } from "../components/EmptyState";
import { SheetTable } from "../components/SheetTable";
import { WorkspaceList } from "../components/WorkspaceList";
import { formatMoney } from "../money";
import {
  buildSheets,
  isDated,
  type Sheet,
  sheetName,
  toCsv,
  yearBooks,
} from "../sheets";
import type { Workspace } from "../useWorkspace";

/** The spending of any workspace, without opening it for scanning. */
export function Analytics() {
  const { id } = useParams();
  const navigate = useNavigate();
  if (id) return <Book key={id} id={Number(id)} />;
  return <WorkspaceList onOpen={(id) => navigate(`/analytics/${id}`)} />;
}

const keyOf = ({ month, currency }: Sheet) => `${month} ${currency}`;

function Book({ id }: { id: number }) {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [chosen, setChosen] = useState<string>();
  const navigate = useNavigate();

  useEffect(() => {
    const load = () =>
      invoke<Workspace>("read_workspace", { id }).then(setWorkspace, (error) => {
        toast.error("Couldn't open the workspace", {
          id: "analytics",
          description: String(error),
        });
        navigate("/analytics");
      });
    const unlisten = listen("receipts-changed", load);
    unlisten.then(load);
    return () => {
      unlisten.then((stop) => stop());
    };
  }, [id]);

  if (!workspace) return <span className="loading loading-dots" />;

  const sheets = buildSheets(workspace);
  const months = sheets.filter(({ month }) => month);
  // The newest month, unless another sheet is chosen.
  const sheet: Sheet | undefined =
    sheets.find((sheet) => keyOf(sheet) === chosen) ??
    months[months.length - 1];
  const left = workspace.receipts.filter((r) => !isDated(r)).length;

  // The sheet with all months has no year of its own.
  const year = (sheet?.month ?? months[months.length - 1]?.month)?.slice(0, 4);
  const label = (sheet: Sheet) => sheetName(sheet, sheets);

  async function save(command: string, args: Record<string, unknown>) {
    try {
      if (await invoke<boolean>(command, args)) toast.success("File exported");
    } catch (error) {
      toast.error("Couldn't export the file", { description: String(error) });
    }
  }

  const exportCsv = (sheet: Sheet) =>
    save("export_csv", {
      name: `${workspace.name} ${sheet.month ?? "monthly totals"} ${sheet.currency}.csv`,
      contents: toCsv(sheet),
    });

  const exportYear = (year: string) =>
    save("export_excel", {
      name: `${workspace.name} ${year}.xlsx`,
      books: yearBooks(workspace, year),
    });

  return (
    <div className="flex h-full flex-col gap-4">
      <header className="flex items-center gap-4">
        <Link
          to="/analytics"
          className="btn btn-square btn-ghost btn-sm"
          aria-label="Back to workspaces"
        >
          <ArrowLeft className="size-4" aria-hidden />
        </Link>
        <h1 className="truncate text-lg font-semibold">{workspace.name}</h1>
        {left > 0 && (
          <p className="shrink-0 text-sm text-base-content/70">
            {left} {left === 1 ? "receipt" : "receipts"} without a date or total
            not included
          </p>
        )}
        {sheet && year && (
          <div className="ml-auto flex shrink-0 gap-2">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => exportCsv(sheet)}
            >
              <Download className="size-4" aria-hidden />
              Export {label(sheet)} as CSV
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => exportYear(year)}
            >
              <FileSpreadsheet className="size-4" aria-hidden />
              Export {year} to Excel
            </button>
          </div>
        )}
      </header>
      {sheet && (
        <p className="flex items-baseline gap-2">
          {sheet.month ? `Total for ${label(sheet)}` : "Total of all months"}
          <span className="text-2xl font-semibold tabular-nums">
            {formatMoney(sheet.total)}
          </span>
        </p>
      )}
      {sheet ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-auto rounded-t-box border border-base-content/15">
            <SheetTable sheet={sheet} />
          </div>
          <div
            role="tablist"
            aria-label="Sheets"
            className="flex shrink-0 overflow-x-auto rounded-b-box bg-base-200"
          >
            {sheets.map((other) => (
              <button
                key={keyOf(other)}
                type="button"
                role="tab"
                aria-selected={other === sheet}
                className={`cursor-pointer border-t-2 px-4 py-2 text-sm whitespace-nowrap ${
                  other === sheet
                    ? "border-primary bg-base-300 font-semibold"
                    : "border-transparent hover:bg-base-300"
                }`}
                onClick={() => setChosen(keyOf(other))}
              >
                {label(other)}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <EmptyState
          icon={Table2}
          title="Nothing to show yet"
          hint="Receipts appear here once they have a date and total."
        />
      )}
    </div>
  );
}
