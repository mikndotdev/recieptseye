import { useLayout } from "../Layout";
import { WorkspaceList } from "../components/WorkspaceList";
import { WorkspaceView } from "../components/WorkspaceView";

/** The open workspace, or the list to open one from. */
export function Home() {
  const {
    workspace,
    create,
    open,
    close,
    updateSettings,
    deleteReceipts,
    analyzeReceipts,
    editReceipt,
    deleteWorkspace,
  } = useLayout().workspaces;

  if (workspace === undefined) return <span className="loading loading-dots" />;
  if (workspace === null) return <WorkspaceList onCreate={create} onOpen={open} />;
  return (
    <WorkspaceView
      workspace={workspace}
      onClose={close}
      onSaveSettings={updateSettings}
      onDelete={deleteReceipts}
      onAnalyze={analyzeReceipts}
      onEdit={editReceipt}
      onDeleteWorkspace={deleteWorkspace}
    />
  );
}
