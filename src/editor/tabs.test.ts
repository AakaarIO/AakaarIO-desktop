import { beforeEach, expect, test, vi } from "vitest";
import * as documents from "./documents";
import { closeTab, closeUnder, moveTabs, nextTab, openFile, openTabs, saveToClose, type Status, useTabs } from "./tabs";

vi.mock("./documents", () => ({
  show: vi.fn(),
  focus: vi.fn(),
  save: vi.fn(),
  savePlace: vi.fn(),
  drop: vi.fn(),
  move: vi.fn(),
}));

const state = () => useTabs.getState();
const setStatus = (path: string, status: Status) =>
  useTabs.setState({ status: { ...state().status, [path]: status } });

beforeEach(async () => {
  vi.clearAllMocks();
  await openTabs({ open: ["a.ts", "src/b.ts", "src/c.ts"], active: "src/b.ts" });
});

test("reads only the tab that is shown", () => {
  expect(vi.mocked(documents.show).mock.calls).toEqual([["src/b.ts"]]);
});

test("a file has one tab", async () => {
  await openFile("a.ts", { line: 3 });
  await openFile("d.ts");
  expect(state()).toMatchObject({ open: ["a.ts", "src/b.ts", "src/c.ts", "d.ts"], active: "d.ts" });
  expect(documents.show).toHaveBeenCalledWith("a.ts", { line: 3 });
  await nextTab(1);
  expect(state().active).toBe("a.ts");
  await nextTab(-1);
  expect(state().active).toBe("d.ts");
});

test("after closing the tab beside it is shown", async () => {
  await closeTab("src/b.ts");
  expect(state().active).toBe("src/c.ts");
  await closeTab("src/c.ts");
  expect(state().active).toBe("a.ts");
  await closeTab("a.ts");
  expect(state()).toMatchObject({ open: [], active: null, cursor: null });
});

test("tabs follow a folder that is renamed or deleted", async () => {
  setStatus("src/c.ts", "unsaved");
  await moveTabs("src", "lib");
  expect(state()).toMatchObject({ open: ["a.ts", "lib/b.ts", "lib/c.ts"], active: "lib/b.ts" });
  expect(state().status).toEqual({ "lib/c.ts": "unsaved" });
  await closeUnder("lib");
  expect(state()).toMatchObject({ open: ["a.ts"], active: "a.ts", status: {} });
});

test("changes that cannot be saved are lost only after a warning", async () => {
  setStatus("a.ts", "conflict");
  await expect(saveToClose()).rejects.toThrow("Not saved: a.ts. Close again");
  expect(state().active).toBe("a.ts");
  setStatus("src/c.ts", "unsaved");
  // Something else would be lost now, so it is said again.
  await expect(saveToClose()).rejects.toThrow("Not saved: a.ts, src/c.ts.");
  await saveToClose();
});
