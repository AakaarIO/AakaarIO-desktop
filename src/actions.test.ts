import { expect, test, vi } from "vitest";
import { actions } from "./actions";
import { keyOf, showKey } from "./keys";

vi.mock("./core", () => ({ core: { call: vi.fn() } }));

const press = (key: string, code = "", keys = {}) =>
  keyOf({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...keys });

test("no two actions share an id, a title or a key", () => {
  for (const part of ["id", "title", "key"] as const) {
    const values = actions.map((action) => action[part]).filter(Boolean);
    expect(new Set(values).size, part).toBe(values.length);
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
