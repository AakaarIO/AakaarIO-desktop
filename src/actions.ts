import * as account from "./account/actions";
import { type Action, run } from "./action";
import * as editor from "./editor/actions";
import * as files from "./files/actions";
import * as git from "./git/actions";
import * as running from "./run/actions";
import * as search from "./search/actions";
import { isShellKey, keyOf } from "./keys";
import { useApp } from "./store";
import * as terminal from "./terminal/actions";
import * as window from "./window/actions";

/** Every action there is, in the order the palette shows them. */
export const actions: Action[] = [
  ...Object.values(files),
  ...Object.values(search),
  ...Object.values(editor),
  ...Object.values(terminal),
  ...Object.values(running),
  ...Object.values(git),
  ...Object.values(account),
  ...Object.values(window),
];

/** Listens before anything else does, so that no editor or terminal can take a key away. */
export function onKeyDown(event: KeyboardEvent) {
  if (event.isComposing || useApp.getState().overlay) return;
  const key = keyOf(event);
  const target = event.target instanceof Element ? event.target : null;
  const area = target?.closest<HTMLElement>("[data-area]")?.dataset.area;
  const inShell = area === "terminal"; // The field that has the keyboard there is xterm's.
  const typing = !inShell && target?.matches("input, textarea");
  const action = actions.find(
    (action) => action.key === key && (!action.area || (action.area === area && !typing)),
  );
  if (!action || (inShell && isShellKey(key) && !action.overShell)) return;
  event.preventDefault();
  event.stopPropagation();
  void run(action);
}
