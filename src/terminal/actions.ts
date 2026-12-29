import { type Action, inProject } from "../action";
import { useRun } from "../run/run";
import { useApp } from "../store";
import * as terminals from "./terminals";

const active = () => terminals.useTerminals.getState().active!;
const term = async () => (await import("./sessions")).termOf(active());
const isOpen = () =>
  useApp.getState().layout.dockOpen &&
  !useRun.getState().shown &&
  terminals.useTerminals.getState().active !== null;

export const toggleTerminals: Action = {
  id: "terminal.toggle",
  title: "Show or hide the terminal",
  key: "Mod+J",
  overShell: true,
  available: inProject,
  run: () =>
    useApp.getState().layout.dockOpen ? terminals.hideTerminals() : terminals.showTerminals(),
};

export const newTerminal: Action = {
  id: "terminal.new",
  title: "New terminal",
  key: "Mod+Shift+T",
  available: inProject,
  run: terminals.newTerminal,
};

export const closeTerminal: Action = {
  id: "terminal.close",
  title: "Close the terminal and end what runs in it",
  key: "Mod+Shift+W",
  area: "terminal",
  available: isOpen,
  run: () => terminals.closeTerminal(active()),
};

export const nextTerminal: Action = {
  id: "terminal.next",
  title: "Next terminal",
  key: "Mod+Shift+PageDown",
  area: "terminal",
  available: isOpen,
  run: () => terminals.nextTerminal(1),
};

export const previousTerminal: Action = {
  id: "terminal.previous",
  title: "Previous terminal",
  key: "Mod+Shift+PageUp",
  area: "terminal",
  available: isOpen,
  run: () => terminals.nextTerminal(-1),
};

export const copyFromTerminal: Action = {
  id: "terminal.copy",
  title: "Copy what is selected in the terminal",
  key: "Mod+Shift+C",
  area: "terminal",
  available: isOpen,
  async run() {
    const text = (await term())?.getSelection();
    if (text) await navigator.clipboard.writeText(text);
  },
};

export const clearTerminal: Action = {
  id: "terminal.clear",
  title: "Clear the terminal",
  key: "Mod+Shift+K",
  area: "terminal",
  available: isOpen,
  run: async () => (await term())?.clear(),
};
