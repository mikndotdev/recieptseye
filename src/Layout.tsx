import { listen } from "@tauri-apps/api/event";
import { FolderOpen, ScanLine, Settings, Table } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useOutletContext } from "react-router";
import { toast } from "sonner";
import { playReceived } from "./receivedSound";
import { useConnection } from "./useConnection";
import { useWorkspace, type Workspace } from "./useWorkspace";

type Context = {
  workspaces: ReturnType<typeof useWorkspace>;
  connection: ReturnType<typeof useConnection>;
};

export const useLayout = () => useOutletContext<Context>();

const tabs = [
  { to: "/", label: "Workspace", Icon: FolderOpen },
  { to: "/scanners", label: "Scanners", Icon: ScanLine },
  { to: "/analytics", label: "Analytics", Icon: Table },
  { to: "/settings", label: "Settings", Icon: Settings },
];

/** Counts the photos that arrive while the workspace isn't shown. */
function useUnseenPhotos() {
  const [unseen, setUnseen] = useState(0);
  const shown = useLocation().pathname === "/";
  const latestShown = useRef(shown);
  latestShown.current = shown;

  useEffect(() => {
    const unlisten = listen("photo-received", () => {
      playReceived();
      if (!latestShown.current) setUnseen((unseen) => unseen + 1);
    });
    return () => {
      unlisten.then((stop) => stop());
    };
  }, []);

  useEffect(() => {
    if (shown) setUnseen(0);
  }, [shown]);

  return unseen;
}

/** Warns the first time that receipts are analyzed without product types. */
function useTypesWarning(workspace: Workspace | null | undefined) {
  const untyped =
    workspace?.productTypeList.length === 0 &&
    workspace.receipts.some(({ status }) => status === "analyzing");

  useEffect(() => {
    if (!untyped || localStorage.getItem("typesWarningShown")) return;
    localStorage.setItem("typesWarningShown", "true");
    toast.warning("This workspace has no product types", {
      description:
        "The type of product stays empty. To have the AI fill it in, add types in Workspace settings and analyze the receipts again.",
      duration: Number.POSITIVE_INFINITY,
      action: { label: "OK", onClick: () => {} },
    });
  }, [untyped]);
}

export function Layout() {
  const workspaces = useWorkspace();
  useTypesWarning(workspaces.workspace);
  // After clearing all data, there is nothing left to see.
  const received = useUnseenPhotos();
  const unseen = workspaces.workspace ? received : 0;
  // Lives here so that an open tunnel survives switching tabs.
  const connection = useConnection(Boolean(workspaces.workspace));

  return (
    <>
      <main className="h-dvh p-6 pb-22">
        <Outlet context={{ workspaces, connection } satisfies Context} />
      </main>
      <nav className="dock">
        {tabs.map(({ to, label, Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) => (isActive ? "dock-active" : "")}
          >
            <span className="indicator">
              {to === "/" && unseen > 0 && (
                <span
                  className="indicator-item badge badge-primary badge-xs"
                  aria-label={`${unseen} new`}
                >
                  {unseen}
                </span>
              )}
              <Icon className="size-5" aria-hidden />
            </span>
            <span className="dock-label">{label}</span>
          </NavLink>
        ))}
      </nav>
    </>
  );
}
