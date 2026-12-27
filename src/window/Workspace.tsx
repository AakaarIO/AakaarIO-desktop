import { ChevronsDownUp, FilePlus, Files, FolderPlus, GitBranch, Search, SquareTerminal, X } from "lucide-react";
import type { ReactNode } from "react";
import type { Action } from "../action";
import { FileTree } from "../files/FileTree";
import { collapseFolders, newFile, newFolder } from "../files/actions";
import { setLayout, useApp } from "../store";
import { ActionButton, Key } from "./ActionButton";
import { openFolder, openPalette, showFiles, showGit, showSearch, toggleDock, toggleLeft } from "./actions";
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
          <Editor />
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
        <PanelButton action={showSearch} shown={panel === "search"}>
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

function Editor() {
  return (
    <main
      data-area="editor"
      aria-label="Editor"
      tabIndex={-1}
      className="grid min-h-0 flex-1 place-items-center outline-none focus-visible:shadow-none"
    >
      <dl className="grid grid-cols-[auto_auto] items-center gap-x-6 gap-y-2 text-[13px] text-muted">
        {[openPalette, showFiles, toggleLeft, toggleDock, openFolder].map((action) => (
          <div key={action.id} className="contents">
            <dt>{action.title}</dt>
            <dd className="justify-self-end">
              <Key>{action.key!}</Key>
            </dd>
          </div>
        ))}
      </dl>
    </main>
  );
}

function Dock() {
  return (
    <section
      data-area="terminal"
      aria-label="Terminal"
      tabIndex={-1}
      className="flex h-full flex-col outline-none focus-visible:shadow-none"
    >
      <header className="flex h-8 shrink-0 items-center justify-between border-b border-line px-3 text-[13px] text-muted">
        Terminal
        <ActionButton action={toggleDock}>
          <X size={14} />
        </ActionButton>
      </header>
    </section>
  );
}

function StatusBar() {
  const project = useApp((state) => state.project);
  return (
    <footer
      data-area="status"
      className="flex h-6 shrink-0 items-center justify-between border-t border-line px-2 text-[12px] text-muted"
    >
      <span className="truncate" title={project?.root}>
        {project?.name}
      </span>
      <span className="flex">
        <ActionButton action={toggleDock}>
          <SquareTerminal size={13} /> Terminal
        </ActionButton>
        <ActionButton action={openPalette}>Commands</ActionButton>
      </span>
    </footer>
  );
}
