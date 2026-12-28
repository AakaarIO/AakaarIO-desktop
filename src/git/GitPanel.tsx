import { Minus, Plus, Undo2 } from "lucide-react";
import { type KeyboardEvent, memo, type MouseEvent, useEffect, useMemo, useState } from "react";
import { type Action, isAvailable, run } from "../action";
import type { GitChangeKind } from "../core/bindings";
import { FileIcon } from "../files/FileIcon";
import { nameOf, parent } from "../files/paths";
import { keyOf, showKey } from "../keys";
import { ActionButton } from "../window/ActionButton";
import { Menu } from "../window/Menu";
import { ROW, useRows } from "../window/useRows";
import * as actions from "./actions";
import { chosenIn, type Ready, type Row, rowsOf, useGit } from "./git";

export function GitPanel() {
  const state = useGit((git) => git.state);
  switch (state?.state) {
    case "none":
      return <Start text="This project has no Git repository. With one, you can keep versions of your files and see what changed." />;
    case "within":
      return <Start text={`This folder is a part of the repository in ${state.folder}. Open that folder to work with it, or start one just for this folder.`} />;
    case "failed":
      return (
        <p role="alert" className="p-3 text-[13px] break-words text-danger">
          Git cannot read this project: {state.message}.
        </p>
      );
    case "ready":
      return <Changes state={state} />;
    default:
      return null; // Only until the core has looked.
  }
}

function Start({ text }: { text: string }) {
  return (
    <div className="flex flex-col items-start gap-3 p-3 text-[13px] break-words text-muted">
      <p className="max-w-full">{text}</p>
      <ActionButton action={actions.startRepository} className="border border-line-strong !text-ink">
        {actions.startRepository.title}
      </ActionButton>
    </div>
  );
}

function Changes({ state }: { state: Ready }) {
  const busy = useGit((git) => git.busy);
  const isClean = state.staged.count + state.changed.count === 0;
  return (
    <div className="flex h-full flex-col text-[13px]">
      <Message staged={state.staged.count} />
      {(busy || isClean) && (
        <p role="status" className="shrink-0 px-3 py-1.5 text-[12px] text-muted">
          {busy
            ? "Working…"
            : state.head
              ? "Nothing has changed since the last commit."
              : "There are no files yet."}
        </p>
      )}
      <List state={state} />
    </div>
  );
}

function Message({ staged }: { staged: number }) {
  const message = useGit((git) => git.message);
  const commit = () => run(actions.commit);
  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-b border-line p-2">
      <textarea
        id="commit-message"
        aria-label="Message of the commit"
        placeholder="What changed, and why"
        rows={3}
        value={message}
        onChange={(event) => useGit.setState({ message: event.target.value })}
        onKeyDown={(event) => {
          if (keyOf(event) !== "Mod+Enter") return;
          event.preventDefault();
          void commit();
        }}
        className="resize-none rounded-[var(--radius-xs)] border border-line-strong bg-bg px-2 py-1 outline-none focus:border-accent focus-visible:shadow-none"
      />
      <button
        type="button"
        title={`${actions.commit.title} (${showKey("Mod+Enter")} in the message)`}
        onClick={commit}
        className="rounded-[var(--radius-xs)] border border-line-strong px-2 py-1 text-ink hover:bg-line"
      >
        {staged === 0 ? "Commit" : `Commit ${staged} ${staged === 1 ? "file" : "files"}`}
      </button>
    </div>
  );
}

function List({ state }: { state: Ready }) {
  const rows = useMemo(() => rowsOf(state), [state]);
  const chosen = useGit((git) => git.chosen);
  const now = useMemo(() => chosenIn(state, chosen), [state, chosen]);
  const at = now ? rows.findIndex((row) => "at" in row && row.group === now.group && row.at === now.at) : -1;
  const list = useRows(at);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  // The button that started the repository had the keyboard, and is gone.
  useEffect(() => {
    if (document.activeElement === document.body) list.box.current!.focus();
  }, [list.box]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== list.box.current || event.ctrlKey || event.metaKey || event.altKey) return;
    const to = list.move(event.key, rows.length);
    if (to !== undefined) choose(nearest(rows, to, to < at ? -1 : 1));
    else if (event.key === "Enter") void run(actions.openChange);
    else if (event.key === " ") void run(now?.group === "staged" ? actions.unstageFile : actions.stageFile);
    else return;
    event.preventDefault();
  };

  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault();
    const element = (event.target as Element).closest<HTMLElement>("[role=treeitem]");
    const row = element && rows[Number(element.dataset.index)];
    if (row) choose(row);
    const place = document.getElementById(`change-${at}`)?.getBoundingClientRect();
    const byKey = event.button !== 2 && place;
    setMenu(byKey ? { x: place.left + 40, y: place.bottom } : { x: event.clientX, y: event.clientY });
  };

  return (
    <div
      ref={list.box}
      data-focus
      role="tree"
      aria-label="Changes"
      tabIndex={0}
      aria-activedescendant={at >= list.first && at < list.last ? `change-${at}` : undefined}
      onFocus={() => !now && choose(rows[1])}
      onScroll={list.onScroll}
      onKeyDown={onKeyDown}
      onContextMenu={onContextMenu}
      className="group min-h-0 flex-1 overflow-x-hidden overflow-y-auto outline-none select-none focus-visible:shadow-none"
    >
      <div className="relative" style={{ height: rows.length * ROW }}>
        {rows.slice(list.first, list.last).map((row, index) => (
          <ChangeRow
            key={list.slot(list.first + index)}
            row={row}
            index={list.first + index}
            selected={list.first + index === at}
          />
        ))}
      </div>
      {menu && now && (
        <Menu
          {...menu}
          actions={[actions.openChange, actions.stageFile, actions.unstageFile, actions.discardFile].filter(isAvailable)}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

/** The first row with a file from here on, or else before. */
const nearest = (rows: Row[], from: number, step: 1 | -1) => {
  const isFile = (row?: Row) => row && "file" in row;
  let to = from;
  while (rows[to] && !isFile(rows[to])) to += step;
  if (!isFile(rows[to])) for (to = from; rows[to] && !isFile(rows[to]); ) to -= step;
  return rows[to];
};

function choose(row?: Row) {
  if (!row || !("file" in row)) return;
  useGit.setState({ chosen: { group: row.group, path: row.file.path, at: row.at } });
}

/** In words: not everyone who builds something here knows Git's letters. */
const KINDS: Record<GitChangeKind, [word: string, color: string]> = {
  added: ["new", "text-signal"],
  changed: ["changed", "text-muted"],
  deleted: ["deleted", "text-danger"],
  conflict: ["conflict", "text-danger"],
};

const ChangeRow = memo(function ChangeRow(props: { row: Row; index: number; selected: boolean }) {
  const { row, index, selected } = props;
  const place = { top: index * ROW, height: ROW };
  if (!("file" in row)) {
    const all = row.group === "staged" ? actions.unstageAll : actions.stageAll;
    return (
      <div style={place} className="absolute inset-x-0 flex items-center pr-2 pl-3 text-[12px] text-muted">
        {"title" in row ? row.title : `and ${row.more} more`}
        {"title" in row && (
          <span className="ml-auto">
            <RowButton action={all} group={row.group} />
          </span>
        )}
      </div>
    );
  }
  const { path, kind } = row.file;
  const name = nameOf(path);
  const [word, color] = KINDS[kind];
  return (
    <div
      id={`change-${index}`}
      data-index={index}
      role="treeitem"
      aria-label={`${path}, ${word}${row.group === "staged" ? ", staged" : ""}`}
      aria-selected={selected}
      title={path}
      onClick={() => {
        choose(row);
        void run(actions.openChange);
      }}
      style={place}
      className={`group/row absolute inset-x-0 flex items-center gap-1.5 pr-2 pl-3 hover:bg-line ${
        selected ? "bg-line group-focus:bg-line-strong" : ""
      }`}
    >
      <FileIcon name={name} kind="file" open={false} />
      <span className={`truncate text-ink-strong ${kind === "deleted" ? "line-through" : ""}`}>{name}</span>
      <span className="min-w-0 shrink-[99] truncate text-[12px] text-muted">{parent(path)}</span>
      <span className={`ml-auto shrink-0 text-[12px] group-hover/row:hidden ${color}`}>{word}</span>
      <span className="ml-auto hidden shrink-0 group-hover/row:flex">
        {row.group === "changed" && kind !== "conflict" && (
          <RowButton row={row} action={actions.discardFile} />
        )}
        <RowButton row={row} action={row.group === "staged" ? actions.unstageFile : actions.stageFile} group={row.group} />
      </span>
    </div>
  );
});

/** For the mouse. The keyboard has keys and the menu for the same. */
function RowButton({ row, action, group }: { row?: Row; action: Action; group?: Row["group"] }) {
  const Icon = group === "staged" ? Minus : group === "changed" ? Plus : Undo2;
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={action.title}
      title={action.title}
      onMouseDown={(event) => event.preventDefault()} // The list keeps the keyboard.
      onClick={(event) => {
        event.stopPropagation();
        choose(row);
        void run(action);
      }}
      className="grid size-5 place-items-center rounded-[var(--radius-xs)] text-muted hover:bg-line-strong hover:text-ink"
    >
      <Icon size={13} />
    </button>
  );
}
