import { create } from "zustand";
import { core } from "../core";
import type { RunLog, RunState } from "../core/bindings";
import { fail, setLayout, useApp } from "../store";
import { useTerminals } from "../terminal/terminals";

/** As many as the core keeps. */
const LINES = 2000;

interface Run {
  state: RunState;
  /** The last lines of the output. */
  lines: string[];
  /** Whether the panel shows the output instead of a terminal. */
  shown: boolean;
}

const EMPTY: Run = { state: { state: "idle" }, lines: [], shown: false };

export const useRun = create<Run>()(() => EMPTY);

export const isOn = ({ state }: RunState) => state === "starting" || state === "running";

export function addLog({ restarted, lines }: RunLog) {
  const before = restarted ? [] : useRun.getState().lines;
  useRun.setState({ lines: [...before, ...lines].slice(-LINES) });
}

/** Follows the dev server of the open project. Returns how to stop that. */
export function followRun(project: number) {
  const streams = [
    core.subscribe({ stream: "run", project }, (state) => useRun.setState({ state })),
    core.subscribe({ stream: "run_log", project }, addLog),
  ];
  for (const stream of streams) stream.catch(fail);
  return () => streams.forEach((stream) => void stream.then((one) => one.stop(), () => {}));
}

export const resetRun = () => useRun.setState(EMPTY);

/** The keyboard stays where it is. */
export function showOutput() {
  useRun.setState({ shown: true });
  setLayout({ dockOpen: true });
}

async function send(cmd: "run_project" | "restart_project" | "stop_project") {
  await core.call({ cmd, project: useApp.getState().project!.id });
}

export async function start(cmd: "run_project" | "restart_project") {
  await send(cmd);
  showOutput();
}

export const stop = () => send("stop_project");

// A terminal that is opened or chosen is what the person wants to see.
useTerminals.subscribe(({ active }, before) => {
  if (active !== before.active && active !== null) useRun.setState({ shown: false });
});
