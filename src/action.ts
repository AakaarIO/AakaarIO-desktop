import { fail, useApp } from "./store";

/**
 * Something the person can do. The palette lists every action; buttons, menus and keys run the
 * same ones. New actions are added to the list in `actions.ts`.
 */
export interface Action {
  id: string;
  title: string;
  /** As `keyOf` writes it. */
  key?: string;
  /** The part of the window the key works in, if not everywhere. Not while typing in a field. */
  area?: string;
  /** Whether its key also works in a terminal, where Ctrl and a letter belong to the shell. */
  overShell?: boolean;
  /** Whether it can be done now. Always, if not given. */
  available?: () => boolean;
  run: () => unknown;
}

export const isAvailable = (action: Action) => action.available?.() ?? true;

export async function run(action: Action) {
  try {
    if (isAvailable(action)) await action.run();
  } catch (error) {
    fail(error);
  }
}

export const inProject = () => useApp.getState().project !== null;
