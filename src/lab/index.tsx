import "./errors"; // First, so that it also catches errors while the others load.
import { PreviewLab } from "./preview/PreviewLab";
import { TerminalLab } from "./terminal/TerminalLab";

/** Spike screens, opened with `?lab=<name>`. Not in normal production builds. */
export default function Lab({ name }: { name: string }) {
  if (name === "preview") return <PreviewLab />;
  if (name === "terminal") return <TerminalLab />;
  return <p className="p-6">No lab screen called “{name}”.</p>;
}
