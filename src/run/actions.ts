import { type Action, inProject } from "../action";
import { notify } from "../store";
import { isOn, showOutput, start, stop, useRun } from "./run";

const on = () => isOn(useRun.getState().state);
const wasStarted = () => useRun.getState().state.state !== "idle";

export const runProject: Action = {
  id: "run.start",
  title: "Run the project",
  key: "F5",
  overShell: true,
  available: () => inProject() && !on(),
  run: () => start("run_project"),
};

export const stopProject: Action = {
  id: "run.stop",
  title: "Stop the project",
  key: "Shift+F5",
  overShell: true,
  available: on,
  run: stop,
};

export const restartProject: Action = {
  id: "run.restart",
  title: "Stop the project and run it again",
  available: on,
  run: () => start("restart_project"),
};

export const showRunOutput: Action = {
  id: "run.output",
  title: "Show the output of the project",
  available: wasStarted,
  run: showOutput,
};

export const copyAddress: Action = {
  id: "run.address",
  title: "Copy the address of the project",
  available: () => useRun.getState().state.state === "running",
  async run() {
    const { state } = useRun.getState();
    if (state.state !== "running") return;
    await navigator.clipboard.writeText(state.address);
    notify(`Copied ${state.address}`);
  },
};
