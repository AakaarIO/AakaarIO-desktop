import { create } from "zustand";
import type { FilesChanged } from "../core/bindings";
import { moved } from "../files/paths";
import "./idle";

/** Where a file was left. Positions count from the start of its text. */
export interface Place {
  anchor: number;
  head: number;
  /** The start of the first line in view. */
  top: number;
}

/**
 * "conflict": another program changed the file while it had changes here. "gone": it is no
 * longer on disk. "closed": it cannot be shown as text, see `problems`.
 */
export type Status = "saved" | "unsaved" | "conflict" | "gone" | "closed";

export interface Tabs {
  open: string[];
  active: string | null;
  places: Record<string, Place>;
  status: Record<string, Status>;
  problems: Record<string, string>;
  /** Files shown with their differences marked, and what they are compared with. */
  comparing: Record<string, string>;
  cursor: { line: number; column: number } | null;
}

const EMPTY: Tabs = {
  open: [],
  active: null,
  places: {},
  status: {},
  problems: {},
  comparing: {},
  cursor: null,
};

export const useTabs = create<Tabs>()(() => EMPTY);

type Editor = typeof import("./documents");
let loaded: Editor | undefined;

/** CodeMirror and all that works on text. Loaded with the first file. */
export const editor = async () => (loaded ??= await import("./documents"));

/** Does something in the editor. At once if it is loaded, so that the next key goes there. */
export const inEditor = (work: (editor: Editor) => unknown) =>
  loaded ? work(loaded) : editor().then(work);

export interface Line {
  line: number;
  column?: number;
}

/** Shows a file, in its tab if it has one. */
export async function openFile(path: string, at?: Line) {
  const { open } = useTabs.getState();
  useTabs.setState({ active: path, open: open.includes(path) ? open : [...open, path] });
  const { show, focus } = await editor();
  await show(path, at);
  if (useTabs.getState().active === path) focus();
}

/** Puts back the tabs of a project. Only the active one is read now. */
export function openTabs(saved: Partial<Pick<Tabs, "open" | "active" | "places">>) {
  useTabs.setState({ ...EMPTY, ...saved });
  const { active } = useTabs.getState();
  if (active !== null) return editor().then(({ show }) => show(active));
}

/** Saves what is unsaved and closes a tab. The one beside it is shown next. */
export async function closeTab(path: string) {
  await saveToClose([path]);
  await dropTabs([path]);
}

/** Which loss the person was told of, and when. */
let told = { files: "", at: -Infinity };

/**
 * Saves files that are about to close. If changes would be lost, because of a conflict or because
 * a file cannot be written, it says so and throws. Closing again soon after goes ahead.
 */
export async function saveToClose(paths = useTabs.getState().open) {
  if (paths.length === 0) return;
  const { save, savePlace } = await editor();
  savePlace();
  await Promise.all(paths.map(save));
  const { status } = useTabs.getState();
  const lost = paths.filter((path) => status[path] === "unsaved" || status[path] === "conflict");
  const files = lost.join(", ");
  if (lost.length === 0 || (told.files === files && performance.now() - told.at < 10_000)) return;
  told = { files, at: performance.now() };
  await openFile(lost[0]!);
  throw new Error(`Not saved: ${files}. Close again to lose the changes.`);
}

/** Closes tabs without saving. */
async function dropTabs(paths: string[]) {
  if (paths.length === 0) return;
  const { open, active } = useTabs.getState();
  const left = open.filter((path) => !paths.includes(path));
  let next = active;
  if (active !== null && paths.includes(active)) {
    const after = open.slice(open.indexOf(active)).find((path) => left.includes(path));
    next = after ?? left.at(-1) ?? null;
  }
  const without = <T>(all: Record<string, T>) =>
    Object.fromEntries(Object.entries(all).filter(([path]) => !paths.includes(path)));
  useTabs.setState(({ places, status, problems, comparing }) => ({
    open: left,
    active: next,
    places: without(places),
    status: without(status),
    problems: without(problems),
    comparing: without(comparing),
    ...(next === null && { cursor: null }),
  }));
  const { drop, show, focus } = await editor();
  drop(paths);
  if (next !== null && next !== active) {
    await show(next);
    focus();
  }
}

export async function nextTab(step: 1 | -1) {
  const { open, active } = useTabs.getState();
  if (active === null) return;
  await openFile(open[(open.indexOf(active) + step + open.length) % open.length]!);
}

const isOpen = () => useTabs.getState().open.length > 0;

/** Saves every file with changes. Resolves when they are on disk or were refused. */
export async function saveAll() {
  if (isOpen()) await (await editor()).saveAll();
}

/** Closes everything without saving, because the project closes. */
export async function closeTabs() {
  if (isOpen()) (await editor()).reset();
  useTabs.setState(EMPTY);
}

/** Tabs follow what is renamed in the tree. */
export async function moveTabs(from: string, to: string) {
  const { open } = useTabs.getState();
  if (!open.some((path) => moved(path, from, to) !== path)) return;
  const rename = <T>(all: Record<string, T>) =>
    Object.fromEntries(Object.entries(all).map(([path, value]) => [moved(path, from, to), value]));
  (await editor()).move((path) => moved(path, from, to));
  useTabs.setState((tabs) => ({
    open: tabs.open.map((path) => moved(path, from, to)),
    active: tabs.active === null ? null : moved(tabs.active, from, to),
    places: rename(tabs.places),
    status: rename(tabs.status),
    problems: rename(tabs.problems),
    comparing: rename(tabs.comparing),
  }));
}

/** Closes the tabs of what was deleted in the tree. */
export const closeUnder = (path: string) =>
  dropTabs(useTabs.getState().open.filter((tab) => moved(tab, path, "") !== tab));

/** Follows the core's `files` stream. */
export async function filesChanged(change: FilesChanged) {
  if (isOpen()) (await editor()).filesChanged(change);
}
