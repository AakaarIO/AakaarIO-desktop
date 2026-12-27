import "./errors"; // First, so that it also catches errors while the others load.
import { lazy } from "react";
import { AppLab } from "./AppLab";
import { PreviewLab } from "./preview/PreviewLab";
import { TerminalLab } from "./terminal/TerminalLab";

// Loaded on demand, so that its size can be read from the build output.
const LanguageServerLab = lazy(() =>
  import("./editor/LanguageServerLab").then((module) => ({ default: module.LanguageServerLab })),
);

/** Spike screens, opened with `?lab=<name>`. Not in normal production builds. */
export default function Lab({ name }: { name: string }) {
  if (name === "app") return <AppLab />;
  if (name === "preview") return <PreviewLab />;
  if (name === "terminal") return <TerminalLab />;
  if (name === "lsp") return <LanguageServerLab />;
  return <p className="p-6">No lab screen called “{name}”.</p>;
}
