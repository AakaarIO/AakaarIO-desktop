import { type Action, inProject } from "../action";
import { chooseProject, closeProject } from "../project";
import { setLayout, useApp } from "../store";
import { focusArea, focusNext, showPanel } from "./areas";

export const openFolder: Action = {
  id: "project.open",
  title: "Open folder…",
  key: "Mod+O",
  run: chooseProject,
};

export const closeFolder: Action = {
  id: "project.close",
  title: "Close the project",
  available: inProject,
  run: closeProject,
};

export const openPalette: Action = {
  id: "window.palette",
  title: "Show all commands",
  key: "Mod+Shift+P",
  run: () => useApp.setState({ overlay: "palette" }),
};

export const showFiles: Action = {
  id: "window.files",
  title: "Show files",
  key: "Mod+Shift+E",
  available: inProject,
  run: () => showPanel("files"),
};

export const showSearch: Action = {
  id: "window.search",
  title: "Search in files",
  key: "Mod+Shift+F",
  available: inProject,
  run: () => showPanel("search"),
};

export const showGit: Action = {
  id: "window.git",
  title: "Show Git changes",
  key: "Mod+Shift+G",
  available: inProject,
  run: () => showPanel("git"),
};

export const toggleLeft: Action = {
  id: "window.toggle_left",
  title: "Show or hide the left panel",
  key: "Mod+B",
  available: inProject,
  run() {
    const { leftOpen, panel } = useApp.getState().layout;
    setLayout({ leftOpen: !leftOpen });
    focusArea(leftOpen ? "editor" : panel);
  },
};

export const toggleDock: Action = {
  id: "window.toggle_terminal",
  title: "Show or hide the terminal",
  key: "Mod+J",
  available: inProject,
  run() {
    const { dockOpen } = useApp.getState().layout;
    setLayout({ dockOpen: !dockOpen });
    focusArea(dockOpen ? "editor" : "terminal");
  },
};

export const nextArea: Action = {
  id: "window.next_area",
  title: "Go to the next part of the window",
  key: "F6",
  available: inProject,
  run: () => focusNext(1),
};

export const previousArea: Action = {
  id: "window.previous_area",
  title: "Go to the previous part of the window",
  key: "Shift+F6",
  available: inProject,
  run: () => focusNext(-1),
};

export const dismissNotice: Action = {
  id: "window.dismiss",
  title: "Dismiss the message",
  available: () => useApp.getState().notice !== null,
  run: () => useApp.setState({ notice: null }),
};
