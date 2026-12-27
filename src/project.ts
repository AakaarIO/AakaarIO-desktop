import type { StoreApi } from "zustand";
import { core, pickFolder } from "./core";
import { closeTree, filesChanged, openTree, useTree } from "./files/tree";
import { fail, LAYOUT, type Layout, loadStart, useApp } from "./store";

/** What to end when the project closes. */
let leave: (() => void)[] = [];

// One at a time: opening a second project while the first still opens would mix the two up.
let last: Promise<unknown> = Promise.resolve();
const inTurn = (work: () => Promise<void>) => {
  const done = last.then(work);
  last = done.catch(() => {});
  return done;
};

export const openProject = (path: string) => inTurn(() => open(path));
export const closeProject = () => inTurn(close);

/** Asks for a folder and opens it. */
export async function chooseProject() {
  if (!pickFolder) return useApp.setState({ overlay: "folder" });
  const path = await pickFolder();
  if (path) await openProject(path);
}

async function open(path: string) {
  const project = await core.call({ cmd: "open_project", path });
  if (project.id === useApp.getState().project?.id) return;
  await close();
  const { id } = project;
  const [layout, expanded] = await Promise.all([
    load<Partial<Layout>>(id, "layout"),
    load<string[]>(id, "expanded"),
  ]);
  await openTree(id, expanded ?? []);
  useApp.setState({ project, layout: { ...LAYOUT, ...layout } });

  // Watching a large project takes a moment, so what changed until then is looked at again.
  const watching = core.subscribe({ stream: "files", project: id }, filesChanged);
  watching.then(() => filesChanged({ paths: [], everything: true, problem: null }), fail);
  leave = [
    () => void watching.then((files) => files.stop(), () => {}),
    keep(id, "layout", useApp, (state) => state.layout),
    keep(id, "expanded", useTree, (state) => state.expanded, (paths) => [...paths]),
  ];
}

async function close() {
  const { project } = useApp.getState();
  if (!project) return;
  for (const end of leave.splice(0)) end();
  useApp.setState({ project: null });
  closeTree();
  await core.call({ cmd: "close_project", project: project.id });
  await loadStart();
}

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
    core.call({ cmd: "save_state", project, key, value: toJson(value) }).catch(fail);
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
      save();
    }
  };
}
