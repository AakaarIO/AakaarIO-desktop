import { type Action, inProject } from "../action";
import { setLayout } from "../store";
import { collapseAll, deleteSelected, startCreate, startRename, useTree } from "./tree";

/** Without giving it the keyboard: the field for the name takes that itself. */
const showTree = () => setLayout({ panel: "files", leftOpen: true });
const inTree = () => inProject() && useTree.getState().selected !== null;

export const newFile: Action = {
  id: "files.new_file",
  title: "New file",
  key: "Mod+N",
  available: inProject,
  run() {
    showTree();
    startCreate("file");
  },
};

export const newFolder: Action = {
  id: "files.new_folder",
  title: "New folder",
  key: "Mod+Shift+N",
  available: inProject,
  run() {
    showTree();
    startCreate("folder");
  },
};

export const renameEntry: Action = {
  id: "files.rename",
  title: "Rename file or folder",
  key: "F2",
  area: "files",
  available: inTree,
  run() {
    showTree();
    startRename();
  },
};

export const deleteEntry: Action = {
  id: "files.delete",
  title: "Move file or folder to the trash",
  key: "Delete",
  area: "files",
  available: inTree,
  run: deleteSelected,
};

export const collapseFolders: Action = {
  id: "files.collapse",
  title: "Collapse all folders",
  available: inProject,
  run: collapseAll,
};
