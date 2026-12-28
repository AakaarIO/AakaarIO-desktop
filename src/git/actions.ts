import { type Action, inProject } from "../action";
import { useApp } from "../store";
import * as git from "./git";

const has = (group: git.Group) => () => (git.ready()?.[group].count ?? 0) > 0;
const isChosen = (group: git.Group) => () => git.chosenNow()?.group === group;
const chosen = () => git.chosenNow()!.file;

export const startRepository: Action = {
  id: "git.start",
  title: "Start a Git repository",
  available: () => ["none", "within"].includes(git.useGit.getState().state?.state ?? ""),
  run: git.start,
};

export const commit: Action = {
  id: "git.commit",
  title: "Commit what is staged",
  available: () => git.ready() !== null,
  run: git.commit,
};

export const stageAll: Action = {
  id: "git.stage_all",
  title: "Stage every change",
  available: has("changed"),
  run: () => git.stage(null),
};

export const unstageAll: Action = {
  id: "git.unstage_all",
  title: "Unstage everything",
  available: has("staged"),
  run: () => git.unstage(null),
};

export const openChange: Action = {
  id: "git.open",
  title: "Compare the chosen file with the last commit",
  available: () => git.chosenNow() !== null,
  run: () => git.openChange(chosen()),
};

export const stageFile: Action = {
  id: "git.stage",
  title: "Stage the chosen file",
  available: isChosen("changed"),
  run: () => git.stage([chosen().path]),
};

export const unstageFile: Action = {
  id: "git.unstage",
  title: "Unstage the chosen file",
  available: isChosen("staged"),
  run: () => git.unstage([chosen().path]),
};

export const discardFile: Action = {
  id: "git.discard",
  title: "Discard the changes in the chosen file…",
  key: "Delete",
  area: "git",
  available: isChosen("changed"),
  run() {
    git.useGit.setState({ discarding: chosen() });
    useApp.setState({ overlay: "discard" });
  },
};

export const setAuthor: Action = {
  id: "git.author",
  title: "Set the name and email address for commits…",
  available: inProject,
  run() {
    git.useGit.setState({ committing: false });
    useApp.setState({ overlay: "author" });
  },
};
