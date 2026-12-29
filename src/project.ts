import type { StoreApi } from "zustand";
import { loadAccount, useAccount } from "./account/account";
import { core, pickFolder } from "./core";
import type { FilesChanged } from "./core/bindings";
import * as tabs from "./editor/tabs";
import * as tree from "./files/tree";
import { followGit, resetGit } from "./git/git";
import { followRun, resetRun } from "./run/run";
import { queue } from "./queue";
import { resetSearch } from "./search/search";
import { fail, LAYOUT, type Layout, loadStart, useApp } from "./store";
import { closeTerminals, newTerminal } from "./terminal/terminals";
import { focusArea } from "./window/areas";

/** What to end when the project closes. */
let leave: (() => unknown)[] = [];

// One at a time: opening a second project while the first still opens would mix the two up.
const inTurn = queue();

export const openProject = (path: string) => inTurn(() => open(path));

/** Closes the project because the person asked for it: the next start does not reopen it. */
export const closeProject = () =>
  inTurn(async () => {
    await close();
    await core.call({ cmd: "save_setting", key: LAST, value: null });
    await loadStart();
  });

/** Saves everything, because the app is about to quit. Says whether it may. */
export const beforeQuit = () =>
  inTurn(async () => {
    try {
      await tabs.saveToClose();
      await keepNow();
      return true;
    } catch (error) {
      fail(error);
      return false;
    }
  });

/** The setting that names the project to open at the next start. */
const LAST = "project";

/** Continues with the project that was open when the app was closed. */
export async function start() {
  try {
    await loadStart();
    await loadAccount();
    const last = await core.call({ cmd: "load_setting", key: LAST });
    const there = useApp.getState().recent.some(({ root, missing }) => root === last && !missing);
    // Signing in comes first, as on the website, unless the person chose to work without it.
    const { account, local } = useAccount.getState();
    if (there && (account.state === "signed_in" || local)) await openProject(last as string);
  } catch (error) {
    fail(error);
  }
  useApp.setState({ ready: true });
}

/** Asks for a folder and opens it. */
export async function chooseProject() {
  if (!pickFolder) return useApp.setState({ overlay: "folder" });
  const path = await pickFolder();
  if (path) await openProject(path);
}

async function open(path: string) {
  await tabs.saveToClose();
  const project = await core.call({ cmd: "open_project", path });
  if (project.id === useApp.getState().project?.id) return;
  await close();
  const { id } = project;
  const [layout, expanded, open, active, places] = await Promise.all([
    load<Partial<Layout>>(id, "layout"),
    load<string[]>(id, "expanded"),
    load<string[]>(id, "tabs"),
    load<string>(id, "active"),
    load<tabs.Tabs["places"]>(id, "places"),
  ]);
  await tree.openTree(id, expanded ?? []);
  useApp.setState({ project, layout: { ...LAYOUT, ...layout } });
  tabs.openTabs({ open: open ?? [], active, places: places ?? {} })?.catch(fail);
  if (useApp.getState().layout.dockOpen) newTerminal(); // Shells do not outlive the app.
  focusArea("files");
  core.call({ cmd: "save_setting", key: LAST, value: project.root }).catch(fail);

  // Watching a large project takes a moment, so what changed until then is looked at again.
  const filesChanged = (change: FilesChanged) => {
    tree.filesChanged(change);
    tabs.filesChanged(change).catch(fail);
  };
  const watching = core.subscribe({ stream: "files", project: id }, filesChanged);
  watching.then(() => filesChanged({ paths: [], everything: true, problem: null }), fail);
  leave = [
    () => void watching.then((files) => files.stop(), () => {}),
    followGit(id),
    followRun(id),
    keep(id, "layout", useApp, (state) => state.layout),
    keep(id, "expanded", tree.useTree, (state) => state.expanded, (paths) => [...paths]),
    keep(id, "tabs", tabs.useTabs, (state) => state.open),
    keep(id, "active", tabs.useTabs, (state) => state.active),
    keep(id, "places", tabs.useTabs, (state) => state.places),
  ];
}

async function close() {
  const { project } = useApp.getState();
  if (!project) return;
  await tabs.saveToClose();
  await keepNow();
  await tabs.closeTabs();
  closeTerminals();
  useApp.setState({ project: null });
  tree.closeTree();
  resetSearch();
  resetGit();
  resetRun();
  await core.call({ cmd: "close_project", project: project.id });
}

/** Ends what runs for the project, and stores how it was left. */
const keepNow = () => Promise.all(leave.splice(0).map((end) => end()));

const load = async <T>(project: number, key: string) =>
  (await core.call({ cmd: "load_state", project, key })) as T | null;

/** Saves a part of a store whenever it changes, for the next time the project opens. */
function keep<S, V>(
  project: number,
  key: string,
  store: Pick<StoreApi<S>, "getState" | "subscribe">,
  select: (state: S) => V,
  toJson: (value: V) => unknown = (value) => value,
) {
  let value = select(store.getState());
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    timer = undefined;
    return core.call({ cmd: "save_state", project, key, value: toJson(value) }).catch(fail);
  };
  const end = store.subscribe((state) => {
    if (select(state) === value) return;
    value = select(state);
    timer ??= setTimeout(save, 300);
  });
  return () => {
    end();
    if (timer) {
      clearTimeout(timer);
      return save();
    }
  };
}
