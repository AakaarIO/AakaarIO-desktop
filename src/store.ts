import { create } from "zustand";
import type { AppInfo } from "./core/bindings";
import type { CoreClient } from "./core/client";

interface AppState {
  info: AppInfo | null;
  tick: number;
  error: string | null;
  /** Loads app info and follows the tick. Returns a function that disconnects. */
  connect: (core: CoreClient) => () => void;
}

export const useApp = create<AppState>()((set) => ({
  info: null,
  tick: 0,
  error: null,
  connect(core) {
    const fail = (error: Error) => set({ error: error.message });
    core.call({ cmd: "app_info" }).then((info) => set({ info, error: null }), fail);
    const ticks = core.subscribe({ stream: "tick" }, ({ count }) => set({ tick: count }));
    ticks.catch(fail);
    return () => void ticks.then((ticks) => ticks.stop(), () => {});
  },
}));
