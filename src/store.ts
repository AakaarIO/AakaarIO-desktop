import { create } from "zustand";
import { core } from "./core";
import type { AppInfo, Project, RecentProject } from "./core/bindings";

export type Panel = "files" | "search" | "git";

/** Kept per project. */
export interface Layout {
  panel: Panel;
  left: number;
  leftOpen: boolean;
  dock: number;
  dockOpen: boolean;
}

interface AppState {
  /** Whether it is decided what to start with. */
  ready: boolean;
  info: AppInfo | null;
  recent: RecentProject[];
  project: Project | null;
  layout: Layout;
  /** What lies over the window and takes the keyboard. */
  overlay: "palette" | "files" | "folder" | "author" | "discard" | null;
  notice: { text: string; error: boolean } | null;
}

export const LAYOUT: Layout = {
  panel: "files",
  left: 260,
  leftOpen: true,
  dock: 240,
  dockOpen: false,
};

export const useApp = create<AppState>()(() => ({
  ready: false,
  info: null,
  recent: [],
  project: null,
  layout: LAYOUT,
  overlay: null,
  notice: null,
}));

export const setLayout = (change: Partial<Layout>) =>
  useApp.setState(({ layout }) => ({ layout: { ...layout, ...change } }));

export const notify = (text: string) => useApp.setState({ notice: { text, error: false } });

/** For the `catch` of anything the person should hear about. */
export const fail = (error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  useApp.setState({ notice: { text, error: true } });
};

/** What the start screen shows. */
export async function loadStart() {
  const [info, recent] = await Promise.all([
    core.call({ cmd: "app_info" }),
    core.call({ cmd: "recent_projects" }),
  ]);
  useApp.setState({ info, recent });
}
