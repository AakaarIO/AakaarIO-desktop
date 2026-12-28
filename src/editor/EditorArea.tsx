import { X } from "lucide-react";
import { lazy, type ReactNode, Suspense, useEffect, useRef } from "react";
import type { Action } from "../action";
import { FileIcon } from "../files/FileIcon";
import { nameOf, parent } from "../files/paths";
import { fail } from "../store";
import { ActionButton, Key } from "../window/ActionButton";
import { goToFile, searchInFiles } from "../search/actions";
import { toggleTerminals } from "../terminal/actions";
import { openPalette, showFiles } from "../window/actions";
import { closeFile, compareWithDisk, keepMine, stopComparing, takeTheirs } from "./actions";
import { closeTab, openFile, type Status, useTabs } from "./tabs";

const TextView = lazy(() => import("./TextView"));

export function EditorArea() {
  const active = useTabs((tabs) => tabs.active);
  const problem = useTabs((tabs) => (active === null ? undefined : tabs.problems[active]));
  return (
    <main
      data-area="editor"
      aria-label="Editor"
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col outline-none focus-visible:shadow-none"
    >
      {active === null ? (
        <Empty />
      ) : (
        <>
          <TabStrip />
          <Banner path={active} />
          <div className="relative min-h-0 flex-1">
            <Suspense>
              <TextView />
            </Suspense>
            {problem && (
              // Over the editor, which keeps its place for the next file.
              <p role="alert" className="absolute inset-0 grid place-items-center bg-bg text-muted">
                {problem}.
              </p>
            )}
          </div>
        </>
      )}
    </main>
  );
}

function TabStrip() {
  const open = useTabs((tabs) => tabs.open);
  const active = useTabs((tabs) => tabs.active);
  const status = useTabs((tabs) => tabs.status);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tab = strip.current?.querySelector("[aria-selected=true]");
    void tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);
  const twice = (path: string) => open.some((one) => one !== path && nameOf(one) === nameOf(path));
  return (
    <div
      ref={strip}
      role="tablist"
      aria-label="Open files"
      className="flex h-9 shrink-0 overflow-x-auto border-b border-line [scrollbar-width:none]"
    >
      {open.map((path) => (
        <Tab
          key={path}
          path={path}
          folder={twice(path) ? nameOf(parent(path)) || "." : undefined}
          selected={path === active}
          status={status[path]}
        />
      ))}
    </div>
  );
}

const NOTES: Partial<Record<Status, string>> = {
  unsaved: "not saved yet",
  conflict: "changed on disk",
  gone: "no longer on disk",
};

function Tab(props: { path: string; folder?: string; selected: boolean; status?: Status }) {
  const { path, folder, selected, status = "saved" } = props;
  const name = nameOf(path);
  const note = NOTES[status];
  const close = () => closeTab(path).catch(fail);
  return (
    <div
      className={`group flex shrink-0 items-center border-r border-line pr-1.5 text-[13px] ${
        selected ? "bg-surface text-ink-strong" : "text-muted hover:text-ink"
      }`}
      onAuxClick={(event) => event.button === 1 && close()}
    >
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        aria-label={note ? `${name}, ${note}` : name}
        title={note ? `${path} (${note})` : path}
        onClick={() => openFile(path).catch(fail)}
        className="flex h-full items-center gap-1.5 pl-3 focus-visible:shadow-none focus-visible:outline-1 focus-visible:-outline-offset-2 focus-visible:outline-ink"
      >
        <FileIcon name={name} kind="file" open={false} />
        <span className={status === "gone" ? "line-through" : ""}>{name}</span>
        {folder && <span className="text-[12px] text-muted">{folder}</span>}
      </button>
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Close ${name}`}
        onClick={close}
        className="ml-1 grid size-5 place-items-center rounded-[var(--radius-xs)] hover:bg-line"
      >
        {note && (
          <span
            className={`size-2 rounded-full group-hover:hidden ${status === "unsaved" ? "bg-muted" : "bg-danger"}`}
          />
        )}
        <X
          size={13}
          className={note ? "hidden group-hover:block" : selected ? "" : "invisible group-hover:visible"}
        />
      </button>
    </div>
  );
}

/** Says what needs a decision, with the actions that make it. */
function Banner({ path }: { path: string }) {
  const status = useTabs((tabs) => tabs.status[path]);
  const comparing = useTabs((tabs) => tabs.comparing[path]);
  if (status === "conflict") {
    return (
      <Bar text="Another program changed this file. Your changes are not saved.">
        <Choice action={keepMine} />
        <Choice action={takeTheirs} />
        <Choice action={comparing ? stopComparing : compareWithDisk} />
      </Bar>
    );
  }
  if (status === "gone") {
    return (
      <Bar text="This file is no longer on disk.">
        <Choice action={keepMine} />
        <Choice action={closeFile} />
      </Bar>
    );
  }
  if (comparing) {
    return (
      <Bar text={`Compared with ${comparing}.`}>
        <Choice action={stopComparing} />
      </Bar>
    );
  }
  return null;
}

const Bar = ({ text, children }: { text: string; children: ReactNode }) => (
  <div
    role="status"
    className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-surface px-3 py-1.5 text-[13px]"
  >
    <span className="mr-auto">{text}</span>
    {children}
  </div>
);

const Choice = ({ action }: { action: Action }) => (
  <ActionButton action={action} className="border border-line-strong !text-ink">
    {action.title}
  </ActionButton>
);

/** No file is open: how to go on. */
function Empty() {
  return (
    <dl className="m-auto grid grid-cols-[auto_auto] items-center gap-x-6 gap-y-2 text-[13px] text-muted">
      {[goToFile, searchInFiles, showFiles, toggleTerminals, openPalette].map((action) => (
        <div key={action.id} className="contents">
          <dt>{action.title}</dt>
          <dd className="justify-self-end">
            <Key>{action.key!}</Key>
          </dd>
        </div>
      ))}
    </dl>
  );
}
