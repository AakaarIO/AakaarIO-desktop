import { create } from "zustand";
import { setLayout, useApp } from "../store";
import { focusArea } from "../window/areas";

/** A tab of the terminal panel. What is behind it is in `sessions.ts`, by the same id. */
export interface OpenTerminal {
  id: number;
  project: number;
  /** The lowest number that no other tab has. */
  number: number;
}

interface Terminals {
  open: OpenTerminal[];
  active: number | null;
}

export const useTerminals = create<Terminals>()(() => ({ open: [], active: null }));

let nextId = 1;

/** Opens the panel with a new shell in the project's folder. */
export function newTerminal() {
  const project = useApp.getState().project!.id;
  const { open } = useTerminals.getState();
  let number = 1;
  while (open.some((terminal) => terminal.number === number)) number++;
  const id = nextId++;
  useTerminals.setState({ open: [...open, { id, project, number }], active: id });
  setLayout({ dockOpen: true });
  focusArea("terminal");
}

/** Opens the panel, with a shell if there is none yet. */
export function showTerminals() {
  if (useTerminals.getState().active === null) return newTerminal();
  setLayout({ dockOpen: true });
  focusArea("terminal");
}

/** Hides the panel. The shells go on. */
export function hideTerminals() {
  setLayout({ dockOpen: false });
  focusArea("editor");
}

export function selectTerminal(id: number) {
  useTerminals.setState({ active: id });
  focusArea("terminal");
}

export function nextTerminal(step: 1 | -1) {
  const { open, active } = useTerminals.getState();
  const here = open.findIndex(({ id }) => id === active);
  selectTerminal(open[(here + step + open.length) % open.length]!.id);
}

/** Ends a shell and everything it started. The panel closes with the last one. */
export function closeTerminal(id: number) {
  const { open, active } = useTerminals.getState();
  const at = open.findIndex((terminal) => terminal.id === id);
  if (at < 0) return;
  const left = open.filter((terminal) => terminal.id !== id);
  const next = left[Math.min(at, left.length - 1)]?.id ?? null;
  // A shell can end by itself while the person types somewhere else.
  const wasHere = document.activeElement?.closest("[data-area=terminal]") != null;
  useTerminals.setState({ open: left, active: active === id ? next : active });
  if (next === null) setLayout({ dockOpen: false });
  if (wasHere) focusArea(next === null ? "editor" : "terminal");
}

/** Ends all, because the project closes. */
export const closeTerminals = () => useTerminals.setState({ open: [], active: null });
