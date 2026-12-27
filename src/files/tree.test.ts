import { beforeEach, expect, test, vi } from "vitest";
import { core } from "../core";
import type { Entry, Request } from "../core/bindings";
import { CoreError } from "../core/client";
import { moved } from "./paths";
import { expand, filesChanged, finishNaming, openTree, rowsOf, select, startCreate, startRename, useTree } from "./tree";

vi.mock("../core", () => ({ core: { call: vi.fn() } }));

const folder = (name: string): Entry => ({ name, kind: "folder", ignored: false });
const file = (name: string): Entry => ({ name, kind: "file", ignored: false });
let disk: Record<string, Entry[]>;
let calls: Request[];

const list = async (path: string) => {
  if (!disk[path]) throw new CoreError("not_found", `${path} does not exist`);
  return disk[path];
};
const shown = () => rowsOf(useTree.getState()).map(({ path, depth }) => `${" ".repeat(depth)}${path}`);

beforeEach(async () => {
  disk = { "": [folder("src"), file("a.ts")], src: [folder("ui"), file("b.ts")], "src/ui": [file("c.ts")] };
  calls = [];
  vi.mocked(core.call).mockImplementation((async (request: Request) => {
    calls.push(request);
    if (request.cmd === "list_folder") return list(request.path);
  }) as never);
  await openTree(1, []);
});

test("shows folders as they are opened", async () => {
  expect(shown()).toEqual(["src", "a.ts"]);
  await expand("src");
  await expand("src/ui");
  expect(shown()).toEqual(["src", " src/ui", "  src/ui/c.ts", " src/b.ts", "a.ts"]);
  await expand("src", false);
  expect(shown()).toEqual(["src", "a.ts"]);
});

test("opens as it was left, without a folder that is gone since", async () => {
  await openTree(1, ["src", "old"]);
  expect(shown()).toEqual(["src", " src/ui", " src/b.ts", "a.ts"]);
  expect([...useTree.getState().expanded]).toEqual(["src"]);
});

test("lists only what changed and is shown", async () => {
  await expand("src");
  calls = [];
  disk.src = [file("b.ts"), file("new.ts")];
  filesChanged({ paths: ["src/new.ts", "other/x.ts"], everything: false, problem: null });
  await vi.waitFor(() => expect(shown()).toContain(" src/new.ts"));
  expect(calls).toEqual([{ cmd: "list_folder", project: 1, path: "src" }]);
});

test("an answer that comes late does not replace a newer one", async () => {
  let answer: (entries: Entry[]) => void = () => {};
  vi.mocked(core.call).mockImplementationOnce(() => new Promise((done) => (answer = done as never)));
  const late = expand("src");
  await expand("src");
  answer([file("stale.ts")]);
  await late;
  expect(shown()).not.toContain(" src/stale.ts");
});

test("a new file goes where the selection is", async () => {
  await expand("src");
  select("src/b.ts");
  startCreate("file");
  expect(rowsOf(useTree.getState()).map((row) => !!row.naming)).toEqual([false, true, false, false, false]);
  expect(await finishNaming("new.ts")).toBe("src/new.ts");
  expect(calls).toContainEqual({ cmd: "create_entry", project: 1, path: "src/new.ts", kind: "file" });
  expect(useTree.getState()).toMatchObject({ naming: null, selected: "src/new.ts" });
});

test("a refused name keeps the field and says why", async () => {
  select("a.ts");
  startRename();
  vi.mocked(core.call).mockRejectedValueOnce(new CoreError("already_exists", "b.ts already exists"));
  expect(await finishNaming("b.ts")).toBeNull();
  expect(useTree.getState().naming).toEqual({ rename: "a.ts", error: "b.ts already exists" });
});

test("a renamed folder stays open", async () => {
  await expand("src");
  await expand("src/ui");
  select("src");
  startRename();
  disk = { "": [folder("lib"), file("a.ts")] };
  await finishNaming("lib");
  expect(shown()).toEqual(["lib", " lib/ui", "  lib/ui/c.ts", " lib/b.ts", "a.ts"]);
  expect(moved("srcs/a", "src", "lib")).toBe("srcs/a");
});
