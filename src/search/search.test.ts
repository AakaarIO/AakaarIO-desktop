import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { core } from "../core";
import type { SearchResults, Stream } from "../core/bindings";
import { CoreError } from "../core/client";
import { useApp } from "../store";
import { resetSearch, setQuery, stopSearch, useSearch } from "./search";

vi.mock("../core", () => ({ core: { subscribe: vi.fn() } }));

/** The searches the core was asked for. */
let started: { text: string; send: (results: SearchResults) => void; stop: () => void }[];
const found = (...paths: string[]) => paths.map((path) => ({ path, lines: [] }));
const shown = () => useSearch.getState().files.map(({ path }) => path);
const type = async (text: string) => {
  setQuery({ text });
  await vi.advanceTimersByTimeAsync(200);
};

beforeEach(() => {
  vi.useFakeTimers();
  started = [];
  resetSearch();
  useApp.setState({ project: { id: 1, name: "shop", root: "/shop" } });
  vi.mocked(core.subscribe).mockImplementation((async (stream: Extract<Stream, { stream: "search" }>, send: never) => {
    if (stream.query.text === "(") throw new CoreError("bad_pattern", "unclosed group");
    const stop = vi.fn();
    started.push({ text: stream.query.text, send, stop });
    return { stop };
  }) as never);
});
afterEach(() => vi.useRealTimers());

test("a new query ends the old one, whose late results are ignored", async () => {
  setQuery({ text: "c" });
  await type("ca");
  expect(started.map(({ text }) => text)).toEqual(["ca"]);
  started[0]!.send({ files: found("a.ts"), end: null });
  await type("cart");
  expect(started[0]!.stop).toHaveBeenCalled();
  expect(shown()).toEqual(["a.ts"]); // Until there is something new.
  started[0]!.send({ files: found("late.ts"), end: "complete" });
  started[1]!.send({ files: found("b.ts"), end: null });
  started[1]!.send({ files: found("c.ts"), end: "complete" });
  expect(shown()).toEqual(["b.ts", "c.ts"]);
  expect(useSearch.getState().status).toBe("complete");
});

test("closing the panel ends the search, an empty field clears it", async () => {
  await type("cart");
  stopSearch();
  await vi.advanceTimersByTimeAsync(0);
  expect(started[0]!.stop).toHaveBeenCalled();
  await type("(");
  expect(useSearch.getState()).toMatchObject({ problem: "unclosed group", status: "idle" });
  await type("");
  expect(useSearch.getState()).toMatchObject({ problem: null, status: "idle", files: [] });
  expect(started.length).toBe(1);
});

test("a search that ends while the next query is typed does not cancel the next one", async () => {
  await type("cart");
  setQuery({ text: "cartoon" });
  started[0]!.send({ files: found("old.ts"), end: "complete" });
  await vi.advanceTimersByTimeAsync(200);
  expect(started.map(({ text }) => text)).toEqual(["cart", "cartoon"]);
});
