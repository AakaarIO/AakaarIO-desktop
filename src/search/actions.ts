import { type Action, inProject } from "../action";
import { useApp } from "../store";
import { showPanel } from "../window/areas";

export const goToFile: Action = {
  id: "search.file",
  title: "Go to file…",
  key: "Mod+P",
  available: inProject,
  run: () => useApp.setState({ overlay: "files" }),
};

export const searchInFiles: Action = {
  id: "search.text",
  title: "Search in files",
  key: "Mod+Shift+F",
  available: inProject,
  run: () => showPanel("search"),
};
