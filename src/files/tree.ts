import { create } from "zustand";
import { core } from "../core";
import type { Entry, EntryKind, FilesChanged } from "../core/bindings";
import { CoreError } from "../core/client";
import { fail, notify } from "../store";

/** A name being typed: for something new in a folder, or for what is at `path` now. */
export type Naming = ({ create: EntryKind; folder: string } | { rename: string }) & {
  error?: string;
};

interface Tree {
  project: number | null;
  /** The entries of every folder that was listed. The project itself is "". */
  folders: ReadonlyMap<string, Entry[]>;
  expanded: ReadonlySet<string>;
  selected: string | null;
  naming: Naming | null;
}

export interface Row extends Entry {
  path: string;
  depth: number;
  open: boolean;
  /** The row is a field for a name. */
  naming?: Naming;
}

const EMPTY: Tree = {
  project: null,
  folders: new Map(),
  expanded: new Set(),
  selected: null,
  naming: null,
};

export const useTree = create<Tree>()(() => EMPTY);

export const join = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
export const parent = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const isIn = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

/** The path something has after `from` was renamed to `to`. */
export const moved = (path: string, from: string, to: string) =>
  isIn(path, from) ? to + path.slice(from.length) : path;

/** What the tree shows, from top to bottom. */
export function rowsOf({ folders, expanded, naming }: Omit<Tree, "project" | "selected">): Row[] {
  const rows: Row[] = [];
  const add = (folder: string, depth: number) => {
    if (naming && "create" in naming && naming.folder === folder) {
      const place = { name: "", kind: naming.create, ignored: false, open: false };
      rows.push({ ...place, path: join(folder, "\0"), depth, naming });
    }
    for (const entry of folders.get(folder) ?? []) {
      const path = join(folder, entry.name);
      const open = entry.kind === "folder" && expanded.has(path);
      const row: Row = { ...entry, path, depth, open };
      if (naming && "rename" in naming && naming.rename === path) row.naming = naming;
      rows.push(row);
      if (open) add(path, depth + 1);
    }
  };
  add("", 0);
  return rows;
}

export async function openTree(project: number, expanded: string[]) {
  useTree.setState({ ...EMPTY, project, expanded: new Set(expanded) });
  await Promise.all(["", ...expanded].map((folder) => list(folder)));
}

export const closeTree = () => useTree.setState(EMPTY);

// Listings can overtake each other. An answer older than the one shown is dropped.
let asked = 0;
const shown = new Map<string, number>();

/** Lists a folder again. One that is gone leaves the tree. */
async function list(folder: string) {
  const { project } = useTree.getState();
  if (project === null) return;
  const number = ++asked;
  let entries: Entry[] | undefined;
  try {
    entries = await core.call({ cmd: "list_folder", project, path: folder });
  } catch (error) {
    if (!(error instanceof CoreError)) throw error;
    // A link out of the project has nothing to show either; the row stays, and is empty.
    if (error.code !== "not_found" && useTree.getState().project === project) fail(error);
  }
  if (useTree.getState().project !== project || number < (shown.get(folder) ?? 0)) return;
  shown.set(folder, number);
  useTree.setState((tree) => {
    if (entries) return { folders: new Map(tree.folders).set(folder, entries) };
    const outside = (path: string) => !isIn(path, folder);
    return {
      folders: new Map([...tree.folders].filter(([path]) => outside(path))),
      expanded: new Set([...tree.expanded].filter(outside)),
    };
  });
}

/** Follows the core's `files` stream. */
export function filesChanged({ paths, everything, problem }: FilesChanged) {
  if (problem) notify(problem);
  const { folders } = useTree.getState();
  const touched = everything ? folders.keys() : new Set(paths.flatMap((p) => [p, parent(p)]));
  for (const folder of touched) if (folders.has(folder)) list(folder).catch(fail);
}

export const select = (selected: string | null) => useTree.setState({ selected });

export async function expand(folder: string, open = true) {
  useTree.setState((tree) => {
    const expanded = new Set(tree.expanded);
    if (open) expanded.add(folder);
    else expanded.delete(folder);
    return { expanded };
  });
  // Listed again even if it is known: ignored folders are not watched.
  if (open) await list(folder);
}

export const collapseAll = () => useTree.setState({ expanded: new Set(), selected: null });

/** Shows a file or folder in the tree and selects it. */
export async function reveal(path: string) {
  for (let folder = parent(path); folder; folder = parent(folder)) await expand(folder);
  select(path);
}

/**
 * Opens a field for the name of something new, beside or in what is selected. At once, so that
 * no key is lost; the folder is listed meanwhile.
 */
export function startCreate(kind: EntryKind) {
  const { selected } = useTree.getState();
  const row = rowsOf(useTree.getState()).find((row) => row.path === selected);
  const folder = !row ? "" : row.kind === "folder" ? row.path : parent(row.path);
  if (folder) expand(folder).catch(fail);
  useTree.setState({ naming: { create: kind, folder } });
}

export function startRename() {
  const { selected } = useTree.getState();
  if (selected !== null) useTree.setState({ naming: { rename: selected } });
}

export const stopNaming = () => useTree.setState({ naming: null });

/** Creates or renames. Returns the new path, or null if the core refused; then the field stays. */
export async function finishNaming(name: string): Promise<string | null> {
  const { project, naming } = useTree.getState();
  if (project === null || !naming) return null;
  const old = "rename" in naming ? naming.rename : null;
  const folder = "rename" in naming ? parent(naming.rename) : naming.folder;
  const path = join(folder, name);
  if (path === old) {
    stopNaming();
    return path;
  }
  try {
    if ("rename" in naming) {
      await core.call({ cmd: "rename_entry", project, from: naming.rename, to: path });
    } else {
      await core.call({ cmd: "create_entry", project, path, kind: naming.create });
    }
  } catch (error) {
    useTree.setState({ naming: { ...naming, error: (error as Error).message } });
    return null;
  }
  if (old !== null) {
    useTree.setState(({ folders, expanded }) => ({
      folders: new Map([...folders].map(([at, entries]) => [moved(at, old, path), entries])),
      expanded: new Set([...expanded].map((at) => moved(at, old, path))),
    }));
  }
  await list(folder);
  useTree.setState({ naming: null, selected: path });
  return path;
}

/** Moves what is selected to the trash and selects its neighbour. */
export async function deleteSelected() {
  const { project, selected } = useTree.getState();
  if (project === null || selected === null) return;
  const rows = rowsOf(useTree.getState());
  const at = rows.findIndex((row) => row.path === selected);
  const next = rows.slice(at).find((row) => !isIn(row.path, selected)) ?? rows[at - 1];
  await core.call({ cmd: "delete_entry", project, path: selected });
  await list(parent(selected));
  select(next?.path ?? null);
  notify(`Moved ${nameOf(selected)} to the trash.`);
}
