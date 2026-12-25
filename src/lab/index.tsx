import { PreviewLab } from "./preview/PreviewLab";

/** Spike screens, opened with `?lab=<name>`. Not in normal production builds. */
export default function Lab({ name }: { name: string }) {
  if (name === "preview") return <PreviewLab />;
  return <p className="p-6">No lab screen called “{name}”.</p>;
}
