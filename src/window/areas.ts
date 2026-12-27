import { type Panel, setLayout } from "../store";

/**
 * The parts of the window that keys move between: every element with `data-area`, in the order
 * they are in the page. In one, `data-focus` takes the keyboard, or else the first button of an
 * area that cannot take it itself.
 */
const areas = () => [...document.querySelectorAll<HTMLElement>("[data-area]")];

function focus(area?: HTMLElement) {
  const target = area?.querySelector<HTMLElement>("[data-focus]");
  (target ?? (area?.matches("[tabindex]") ? area : area?.querySelector("button")))?.focus();
}

export const focusNow = (name: string) =>
  focus(areas().find((area) => area.dataset.area === name));

/**
 * After React has drawn a panel that was just opened, but before the next key press: that one is
 * already meant for the panel.
 */
export const focusArea = (name: string) => queueMicrotask(() => focusNow(name));

export function focusNext(step: 1 | -1) {
  const all = areas();
  const here = all.findIndex((area) => area.contains(document.activeElement));
  const next = here < 0 ? 0 : (here + step + all.length) % all.length;
  focus(all[next]);
}

export function showPanel(panel: Panel) {
  setLayout({ panel, leftOpen: true });
  focusArea(panel);
}
