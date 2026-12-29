import { CircleAlert, LoaderCircle, Play, Radio, Square } from "lucide-react";
import { ActionButton } from "../window/ActionButton";
import { copyAddress, runProject, showRunOutput, stopProject } from "./actions";
import { isOn, useRun } from "./run";

/** Runs and stops the project, and says how it is doing. */
export function RunStatus() {
  const run = useRun(({ state }) => state);
  return (
    <span className="flex items-center" data-testid="run">
      {run.state === "starting" && (
        <ActionButton action={showRunOutput} label={`Starting. ${showRunOutput.title}`}>
          <LoaderCircle size={13} /> Starting
        </ActionButton>
      )}
      {run.state === "running" && (
        <ActionButton action={copyAddress} label={`Running at ${run.address}. ${copyAddress.title}`}>
          <Radio size={13} className="text-signal" /> {run.address.replace("http://", "")}
        </ActionButton>
      )}
      {run.state === "failed" && (
        <ActionButton action={showRunOutput} label={`Failed. ${showRunOutput.title}`}>
          <CircleAlert size={13} className="text-danger" /> Failed
        </ActionButton>
      )}
      {isOn(run) ? (
        <ActionButton action={stopProject}>
          <Square size={12} /> Stop
        </ActionButton>
      ) : (
        <ActionButton action={runProject}>
          <Play size={12} /> Run
        </ActionButton>
      )}
    </span>
  );
}
