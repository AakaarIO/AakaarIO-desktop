import { expect, test, vi } from "vitest";
import { actions } from "./actions";
import { keyOf, showKey } from "./keys";

vi.mock("./core", () => ({ core: { call: vi.fn() } }));

const press = (key: string, code = "", keys = {}) =>
  keyOf({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...keys });

test("no two actions share an id or a title", () => {
  for (const part of ["id", "title"] as const) {
    const values = actions.map((action) => action[part]);
    expect(new Set(values).size, part).toBe(values.length);
  }
});

test("a key means one thing in each part of the window", () => {
  for (const one of actions.filter(({ key }) => key)) {
    const same = actions.filter(({ key }) => key === one.key);
    const areas = new Set(same.map(({ area }) => area));
    // Two actions share it only if each has a part of its own.
    expect(same.length === 1 || (areas.size === same.length && !areas.has(undefined)), one.key).toBe(true);
  }
});

test("keys are written one way", () => {
  expect(press("P", "KeyP", { ctrlKey: true, shiftKey: true })).toBe("Mod+Shift+P");
  expect(press("p", "KeyP", { ctrlKey: true })).toBe("Mod+P");
  expect(press("з", "KeyP", { ctrlKey: true })).toBe("Mod+P");
  expect(press("F2", "F2")).toBe("F2");
  expect(showKey("Mod+Shift+P")).toBe("Ctrl+Shift+P");
  // A key written in another order would never be found.
  for (const { key } of actions) {
    if (!key) continue;
    const parts = key.split("+");
    const order = ["Mod", "Ctrl", "Meta", "Alt", "Shift"].filter((name) => parts.includes(name));
    expect(key).toBe([...order, parts.at(-1)].join("+"));
  }
});
