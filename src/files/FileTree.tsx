import { ChevronRight } from "lucide-react";
import { type KeyboardEvent, memo, type MouseEvent, useMemo, useRef, useState } from "react";
import { openFile } from "../editor/tabs";
import { fail } from "../store";
import { focusNow } from "../window/areas";
import { Menu } from "../window/Menu";
import { ROW, useRows } from "../window/useRows";
import { deleteEntry, newFile, newFolder, renameEntry } from "./actions";
import { FileIcon } from "./FileIcon";
import { parent } from "./paths";
import { expand, finishNaming, type Row, rowsOf, select, stopNaming, useTree } from "./tree";

/** Draws only the rows in view, so its cost does not grow with the project. */
export function FileTree() {
  const folders = useTree((tree) => tree.folders);
  const expanded = useTree((tree) => tree.expanded);
  const naming = useTree((tree) => tree.naming);
  const selected = useTree((tree) => tree.selected);
  const rows = useMemo(() => rowsOf({ folders, expanded, naming }), [folders, expanded, naming]);
  const at = rows.findIndex((row) => (row.naming ? true : !naming && row.path === selected));

  const list = useRows(at);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== list.box.current || event.ctrlKey || event.metaKey || event.altKey) return;
    const row = rows[at];
    const to = list.move(event.key, rows.length);
    const keys: Record<string, () => void> = {
      ArrowRight() {
        if (row?.kind !== "folder") return;
        if (!row.open) toggle(row);
        else if (rows[at + 1]?.depth === row.depth + 1) select(rows[at + 1]!.path);
      },
      ArrowLeft() {
        if (row?.open) toggle(row);
        else if (row && row.depth > 0) select(parent(row.path));
      },
      Enter: () => row && activate(row),
      " ": () => row && activate(row),
    };
    const act = to === undefined ? keys[event.key] : () => select(rows[to]?.path ?? null);
    if (!act) return;
    event.preventDefault();
    act();
  };

  const onContextMenu = (event: MouseEvent) => {
    if ((event.target as Element).matches("input")) return;
    event.preventDefault();
    const row = (event.target as Element).closest<HTMLElement>("[role=treeitem]");
    if (row) select(row.dataset.path!);
    // With the menu key there is no pointer; the row is where the menu belongs.
    const place = document.getElementById(`row-${at}`)?.getBoundingClientRect();
    const byKey = event.button !== 2 && place;
    setMenu(byKey ? { x: place.left + 40, y: place.bottom } : { x: event.clientX, y: event.clientY });
  };

  return (
    <div
      ref={list.box}
      data-focus
      role="tree"
      aria-label="Files"
      tabIndex={0}
      aria-activedescendant={at >= list.first && at < list.last ? `row-${at}` : undefined}
      onScroll={list.onScroll}
      onKeyDown={onKeyDown}
      onContextMenu={onContextMenu}
      className="group h-full overflow-x-hidden overflow-y-auto text-[13px] outline-none select-none focus-visible:shadow-none"
    >
      <div className="relative" style={{ height: rows.length * ROW }}>
        {rows.slice(list.first, list.last).map((row, index) => (
          <TreeRow
            // A name being typed keeps its own element.
            key={row.naming ? "name" : list.slot(list.first + index)}
            row={row}
            index={list.first + index}
            selected={list.first + index === at}
          />
        ))}
      </div>
      {rows.length === 0 && <p className="px-3 py-2 text-muted">This folder is empty.</p>}
      {menu && (
        <Menu
          {...menu}
          actions={[newFile, newFolder, renameEntry, deleteEntry]}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

const toggle = (row: Row) => expand(row.path, !row.open).catch(fail);

function activate(row: Row) {
  if (row.kind === "folder") toggle(row);
  else openFile(row.path).catch(fail);
}

const TreeRow = memo(function TreeRow(props: { row: Row; index: number; selected: boolean }) {
  const { row, index, selected } = props;
  return (
    <div
      id={`row-${index}`}
      role="treeitem"
      data-path={row.path}
      aria-label={row.name}
      aria-level={row.depth + 1}
      aria-selected={selected}
      aria-expanded={row.kind === "folder" ? row.open : undefined}
      onClick={() => {
        if (row.naming) return;
        select(row.path);
        activate(row);
      }}
      style={{ top: index * ROW, height: ROW, paddingLeft: 8 + row.depth * 12 }}
      className={`absolute inset-x-0 flex items-center gap-1.5 pr-2 hover:bg-line ${
        selected ? "bg-line group-focus:bg-line-strong group-focus:text-ink-strong" : ""
      } ${row.ignored ? "opacity-50" : ""}`}
    >
      <ChevronRight
        size={12}
        aria-hidden
        className={`shrink-0 text-muted ${row.open ? "rotate-90" : ""} ${row.kind === "file" ? "invisible" : ""}`}
      />
      <FileIcon {...row} />
      {row.naming ? <NameField row={row} /> : <span className="truncate">{row.name}</span>}
    </div>
  );
});

function NameField({ row }: { row: Row }) {
  const { error } = row.naming!;
  const busy = useRef(false);
  const submit = async (name: string) => {
    if (busy.current) return; // A second Enter must not create it twice.
    busy.current = true;
    const path = await finishNaming(name);
    busy.current = false;
    if (path === null) return;
    focusNow("files");
    if (!row.name && row.kind === "file") openFile(path).catch(fail);
  };
  const back = () => {
    stopNaming();
    focusNow("files");
  };
  return (
    <span className="relative min-w-0 flex-1">
      <input
        aria-label={row.name ? `New name for ${row.name}` : `Name of the new ${row.kind}`}
        aria-invalid={!!error}
        spellCheck={false}
        defaultValue={row.name}
        ref={(input) => {
          // Only when it appears: the name without its ending is selected.
          if (!input || input.dataset.ready) return;
          input.dataset.ready = "true";
          input.focus();
          const dot = row.kind === "file" ? row.name.lastIndexOf(".") : 0;
          input.setSelectionRange(0, dot > 0 ? dot : row.name.length);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          const name = event.currentTarget.value.trim();
          if (event.key === "Escape" || (event.key === "Enter" && !name)) back();
          else if (event.key === "Enter") void submit(name);
        }}
        // Another window in front is no reason to stop.
        onBlur={() => document.hasFocus() && stopNaming()}
        className="h-5 w-full rounded-[var(--radius-xs)] border border-accent bg-bg px-1 outline-none focus-visible:shadow-none aria-invalid:border-danger"
      />
      {error && (
        <span
          role="alert"
          className="absolute top-full left-0 z-10 mt-0.5 w-full rounded-[var(--radius-xs)] border border-danger bg-surface px-1.5 py-0.5 break-words whitespace-normal text-danger"
        >
          {error}
        </span>
      )}
    </span>
  );
}
