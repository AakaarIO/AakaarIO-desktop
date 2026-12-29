import { ChevronsDownUp, FilePlus, Files, FolderPlus, GitBranch, Search, SquareTerminal } from "lucide-react";
import type { ReactNode } from "react";
import type { Action } from "../action";
import { EditorArea } from "../editor/EditorArea";
import { useTabs } from "../editor/tabs";
import { FileTree } from "../files/FileTree";
import { collapseFolders, newFile, newFolder } from "../files/actions";
import { useGit } from "../git/git";
import { GitPanel } from "../git/GitPanel";
import { RunStatus } from "../run/RunStatus";
import { searchInFiles } from "../search/actions";
import { SearchPanel } from "../search/SearchPanel";
import { setLayout, useApp } from "../store";
import { toggleTerminals } from "../terminal/actions";
import { Dock } from "../terminal/Dock";
import { ActionButton } from "./ActionButton";
import { openPalette, showFiles, showGit } from "./actions";
import { Resizer } from "./Resizer";

/** The window with a project open: a panel on the left, the editor, the terminal, a status bar. */
export function Workspace() {
  const { left, leftOpen, dock, dockOpen } = useApp((state) => state.layout);
  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        {leftOpen && (
          <>
            <div style={{ width: left }} className="shrink-0">
              <LeftPanel />
            </div>
            <Resizer
              label="Width of the left panel"
              axis="x"
              value={left}
              min={180}
              max={() => innerWidth - 320}
              onChange={(left) => setLayout({ left })}
            />
          </>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <EditorArea />
          {dockOpen && (
            <>
              <Resizer
                label="Height of the terminal"
                axis="y"
                value={dock}
                min={96}
                max={() => innerHeight - 200}
                onChange={(dock) => setLayout({ dock })}
              />
              <div style={{ height: dock }} className="shrink-0">
                <Dock />
              </div>
            </>
          )}
        </div>
      </div>
      <StatusBar />
    </div>
  );
}

function LeftPanel() {
  const panel = useApp((state) => state.layout.panel);
  return (
    <div className="flex h-full flex-col bg-surface">
      <nav aria-label="Panels" className="flex h-9 shrink-0 items-center gap-1 border-b border-line px-2">
        <PanelButton action={showFiles} shown={panel === "files"}>
          <Files size={15} />
        </PanelButton>
        <PanelButton action={searchInFiles} shown={panel === "search"}>
          <Search size={15} />
        </PanelButton>
        <PanelButton action={showGit} shown={panel === "git"}>
          <GitBranch size={15} />
        </PanelButton>
        {panel === "files" && (
          <span className="ml-auto flex">
            <ActionButton action={newFile}>
              <FilePlus size={15} />
            </ActionButton>
            <ActionButton action={newFolder}>
              <FolderPlus size={15} />
            </ActionButton>
            <ActionButton action={collapseFolders}>
              <ChevronsDownUp size={15} />
            </ActionButton>
          </span>
        )}
      </nav>
      <section
        data-area={panel}
        aria-label={{ files: "Files", search: "Search", git: "Git" }[panel]}
        tabIndex={-1}
        className="min-h-0 flex-1 outline-none focus-visible:shadow-none"
      >
        {panel === "files" && <FileTree />}
        {panel === "search" && <SearchPanel />}
        {panel === "git" && <GitPanel />}
      </section>
    </div>
  );
}

function PanelButton(props: { action: Action; shown: boolean; children: ReactNode }) {
  const { action, shown, children } = props;
  return (
    <ActionButton action={action} className={shown ? "bg-line !text-ink-strong" : ""}>
      {children}
    </ActionButton>
  );
}

function StatusBar() {
  const project = useApp((state) => state.project);
  const cursor = useTabs((tabs) => tabs.cursor);
  return (
    <footer
      data-area="status"
      className="flex h-6 shrink-0 items-center justify-between border-t border-line px-2 text-[12px] text-muted"
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate" title={project?.root}>
          {project?.name}
        </span>
        <Branch />
      </span>
      <span className="flex items-center">
        {cursor && (
          <span className="px-1.5" data-testid="cursor">
            Ln {cursor.line}, Col {cursor.column}
          </span>
        )}
        <RunStatus />
        <ActionButton action={toggleTerminals}>
          <SquareTerminal size={13} /> Terminal
        </ActionButton>
        <ActionButton action={openPalette}>Commands</ActionButton>
      </span>
    </footer>
  );
}

function Branch() {
  const git = useGit(({ state }) => state);
  if (git?.state !== "ready") return null;
  const name = git.branch ?? `commit ${git.head?.slice(0, 7)}`;
  return (
    <ActionButton action={showGit} label={`Branch ${name}. ${showGit.title}`} className="min-w-0">
      <GitBranch size={13} className="shrink-0" />
      <span className="max-w-60 truncate">{name}</span>
    </ActionButton>
  );
}
