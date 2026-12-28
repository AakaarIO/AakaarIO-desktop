import { type Action, inProject } from "../action";
import { closeTab, inEditor, nextTab, type Status, useTabs } from "./tabs";

const active = () => useTabs.getState().active!;
const hasTab = () => inProject() && useTabs.getState().active !== null;
const hasStatus = (...wanted: Status[]) => {
  const { active, status } = useTabs.getState();
  return active !== null && wanted.includes(status[active]!);
};
const hasText = () => hasTab() && !hasStatus("closed");

export const saveFile: Action = {
  id: "editor.save",
  title: "Save the file",
  key: "Mod+S",
  available: hasText,
  run: () => inEditor((editor) => editor.save(active())),
};

export const closeFile: Action = {
  id: "editor.close",
  title: "Close the tab",
  key: "Mod+W",
  available: hasTab,
  run: () => closeTab(active()),
};

export const nextFile: Action = {
  id: "editor.next",
  title: "Next tab",
  key: "Mod+PageDown",
  available: hasTab,
  run: () => nextTab(1),
};

export const previousFile: Action = {
  id: "editor.previous",
  title: "Previous tab",
  key: "Mod+PageUp",
  available: hasTab,
  run: () => nextTab(-1),
};

export const findInFile: Action = {
  id: "editor.find",
  title: "Find and replace in the file",
  key: "Mod+F",
  available: hasText,
  run: () => inEditor((editor) => editor.find()),
};

export const goToLine: Action = {
  id: "editor.go_to_line",
  title: "Go to line…",
  key: "Mod+G",
  available: hasText,
  run: () => inEditor((editor) => editor.goToLine()),
};

export const keepMine: Action = {
  id: "editor.keep_mine",
  title: "Keep my version of the file",
  available: () => hasStatus("conflict", "gone"),
  run: () => inEditor((editor) => editor.keepMine(active())),
};

export const takeTheirs: Action = {
  id: "editor.take_theirs",
  title: "Take the version on disk",
  available: () => hasStatus("conflict"),
  run: () => inEditor((editor) => editor.takeTheirs(active())),
};

export const compareWithDisk: Action = {
  id: "editor.compare_disk",
  title: "Compare with the version on disk",
  available: () => hasStatus("conflict"),
  run: () => inEditor((editor) => editor.compareWithTheirs(active())),
};

export const stopComparing: Action = {
  id: "editor.stop_comparing",
  title: "Stop comparing",
  available: () => hasTab() && !!useTabs.getState().comparing[active()],
  run: () => inEditor((editor) => editor.stopComparing(active())),
};
