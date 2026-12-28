import { beforeEach, expect, test, vi } from "vitest";
import { core } from "../core";
import type { GitChange } from "../core/bindings";
import { useTabs } from "../editor/tabs";
import { useApp } from "../store";
import { chosenIn, type Ready, resetGit, rowsOf, stateChanged } from "./git";

vi.mock("../core", () => ({ core: { call: vi.fn(async () => "old text") } }));
const compareWith = vi.fn();
vi.mock("../editor/documents", () => ({ compareWith }));

const files = (...paths: string[]) => ({
  files: paths.map((path): GitChange => ({ path, kind: "changed" })),
  count: paths.length,
});
const state = (staged: Ready["staged"], changed: Ready["changed"], head = "1"): Ready => ({
  state: "ready",
  branch: "main",
  head,
  staged,
  changed,
});

beforeEach(() => {
  vi.clearAllMocks();
  resetGit();
  useApp.setState({ project: { id: 7, name: "shop", root: "/shop" } });
});

test("lists what is staged, then the rest, and says when there is more", () => {
  const rows = rowsOf(state(files("a.ts"), { ...files("b.ts", "c.ts"), count: 40 }));
  const text = rows.map((row) => ("title" in row ? row.title : "file" in row ? row.file.path : row.more));
  expect(text).toEqual(["Staged (1)", "a.ts", "Not staged (40)", "b.ts", "c.ts", 38]);
  expect(rowsOf(state(files(), files()))).toEqual([]);
});

test("when the chosen file leaves its list, the next one is chosen", () => {
  const chosen = { group: "changed" as const, path: "b.ts", at: 1 };
  const next = (...paths: string[]) => chosenIn(state(files(), files(...paths)), chosen)?.file.path;
  expect(next("a.ts", "b.ts", "c.ts")).toBe("b.ts");
  expect(next("0.ts", "a.ts", "b.ts")).toBe("b.ts"); // It moved.
  expect(next("a.ts", "c.ts")).toBe("c.ts");
  expect(next("a.ts")).toBe("a.ts");
  expect(next()).toBeUndefined();
});

test("after a commit, files are compared with the new one", async () => {
  useTabs.setState({ comparing: { "a.ts": "the last commit", "b.ts": "the disk" } });
  stateChanged(state(files(), files("a.ts")));
  await vi.waitFor(() => expect(compareWith).toHaveBeenCalledTimes(1));
  stateChanged(state(files("a.ts"), files()));
  stateChanged(state(files(), files(), "2"));
  await vi.waitFor(() => expect(compareWith).toHaveBeenCalledTimes(2));
  expect(compareWith).toHaveBeenLastCalledWith("a.ts", "old text", "the last commit");
  expect(core.call).toHaveBeenCalledWith({ cmd: "git_last", project: 7, path: "a.ts" });
});
