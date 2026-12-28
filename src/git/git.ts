import { create } from "zustand";
import { core } from "../core";
import type { GitAuthor, GitChange, GitState, Request } from "../core/bindings";
import { CoreError } from "../core/client";
import { closeUnder, editor, openFile, saveAll, useTabs } from "../editor/tabs";
import { queue } from "../queue";
import { fail, notify, useApp } from "../store";
import { focusArea, showPanel } from "../window/areas";

export type Group = "staged" | "changed";
export type Ready = Extract<GitState, { state: "ready" }>;

interface Git {
  /** Null until the core has looked. */
  state: GitState | null;
  message: string;
  /** The file the keyboard is on, and its place in the list, for when it has left that. */
  chosen: { group: Group; path: string; at: number } | null;
  /** Something takes long, as in a large project. */
  busy: boolean;
  /** What the open question is about. */
  discarding: GitChange | null;
  /** Whether a commit waits for the name of its author. */
  committing: boolean;
}

const EMPTY: Git = {
  state: null,
  message: "",
  chosen: null,
  busy: false,
  discarding: null,
  committing: false,
};

export const useGit = create<Git>()(() => EMPTY);

export const ready = () => {
  const { state } = useGit.getState();
  return state?.state === "ready" ? state : null;
};

// ---- What the panel shows

export type Row = { group: Group } & ({ title: string } | { file: GitChange; at: number } | { more: number });

export function rowsOf(state: Ready): Row[] {
  const rows: Row[] = [];
  for (const group of ["staged", "changed"] as const) {
    const { files, count } = state[group];
    if (count === 0) continue;
    rows.push({ group, title: `${group === "staged" ? "Staged" : "Not staged"} (${count})` });
    files.forEach((file, at) => rows.push({ group, file, at }));
    if (count > files.length) rows.push({ group, more: count - files.length });
  }
  return rows;
}

/** The chosen file. If it has left its list, the one that took its place. */
export function chosenIn(state: Ready, chosen: Git["chosen"]) {
  if (!chosen) return null;
  const { group, path } = chosen;
  const { files } = state[group];
  const found = files.findIndex((file) => file.path === path);
  const at = found >= 0 ? found : Math.min(chosen.at, files.length - 1);
  return files[at] ? { group, at, file: files[at] } : null;
}

export const chosenNow = () => {
  const state = ready();
  return state && chosenIn(state, useGit.getState().chosen);
};

// ---- Following the project

/** Follows a project in Git. Returns what ends it. */
export function followGit(project: number) {
  const following = core.subscribe({ stream: "git", project }, stateChanged);
  following.catch(fail);
  return () => void following.then((git) => git.stop(), () => {});
}

export const resetGit = () => useGit.setState(EMPTY);

const LAST = "the last commit";

export function stateChanged(state: GitState) {
  const before = ready()?.head;
  useGit.setState({ state });
  if (ready()?.head === before) return;
  // Another commit is the last one now.
  for (const [path, name] of Object.entries(useTabs.getState().comparing)) {
    if (name === LAST) compareWithLast(path).catch(fail);
  }
}

async function compareWithLast(path: string) {
  const [text, { compareWith }] = await Promise.all([
    core.call({ cmd: "git_last", project: project(), path }),
    editor(),
  ]);
  await compareWith(path, text, LAST);
}

// ---- What the person can do

const project = () => useApp.getState().project!.id;

// One at a time, in the order they were asked for.
const inTurn = queue();
const call = <C extends Request["cmd"]>(request: Extract<Request, { cmd: C }>) =>
  inTurn(async () => {
    const slow = setTimeout(() => useGit.setState({ busy: true }), 400);
    try {
      return await core.call(request);
    } finally {
      clearTimeout(slow);
      useGit.setState({ busy: false });
    }
  });

export const start = () => call({ cmd: "git_start", project: project() });

/** Without paths: everything. */
export async function stage(paths: string[] | null) {
  await saveAll(); // What the person sees is what gets staged.
  await call({ cmd: "git_stage", project: project(), paths });
}

export const unstage = (paths: string[] | null) =>
  call({ cmd: "git_unstage", project: project(), paths });

/** Shows a file with what differs from the last commit. */
export async function openChange({ path, kind }: GitChange) {
  if (kind === "deleted") return notify(`${path} was deleted.`);
  await openFile(path);
  // A file that cannot be shown says so in its tab.
  if (useTabs.getState().status[path] !== "closed") await compareWithLast(path);
}

export async function discard({ path, kind }: GitChange) {
  await saveAll(); // Otherwise, text that is not saved yet would be written over the old version.
  await call({ cmd: "git_discard", project: project(), path });
  if (kind === "added") await closeUnder(path);
}

export async function commit() {
  const { message } = useGit.getState();
  if (!message.trim()) {
    showPanel("git");
    queueMicrotask(() => document.getElementById("commit-message")?.focus());
    return notify("A commit needs a message: what changed, and why.");
  }
  try {
    await call({ cmd: "git_commit", project: project(), message });
  } catch (error) {
    if (!(error instanceof CoreError && error.code === "no_author")) throw error;
    useGit.setState({ committing: true });
    useApp.setState({ overlay: "author" });
    return;
  }
  // The person may have started on the next message.
  useGit.setState((git) => (git.message === message ? { message: "" } : {}));
  focusArea("git");
}

/** Keeps who makes the commits, and makes the one that waited for it. */
export async function saveAuthor(author: GitAuthor) {
  await core.call({ cmd: "save_git_author", author });
  useApp.setState({ overlay: null });
  if (useGit.getState().committing) await commit().catch(fail); // The dialog is gone by now.
  else notify("Saved.");
}
