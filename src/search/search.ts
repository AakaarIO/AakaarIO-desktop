import { create } from "zustand";
import { core } from "../core";
import type { FileMatches, SearchEnd, SearchQuery } from "../core/bindings";
import type { Subscription } from "../core/client";
import { useApp } from "../store";

interface SearchState {
  query: SearchQuery;
  files: FileMatches[];
  status: "idle" | "running" | SearchEnd;
  /** What is wrong with the query. */
  problem: string | null;
}

const EMPTY: SearchState = {
  query: { text: "", regex: false, match_case: false, whole_word: false, include: "", exclude: "" },
  files: [],
  status: "idle",
  problem: null,
};

export const useSearch = create<SearchState>()(() => EMPTY);

/** How long to wait for the next key before searching. */
const PAUSE = 120;
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<Subscription> | undefined;

export function setQuery(change: Partial<SearchQuery>) {
  useSearch.setState(({ query }) => ({ query: { ...query, ...change } }));
  clearTimeout(timer);
  timer = setTimeout(search, PAUSE);
}

/** Starts the search again. The core stops the one before. */
export function search() {
  stopSearch();
  const { query } = useSearch.getState();
  const { project } = useApp.getState();
  if (!query.text || !project) {
    useSearch.setState({ files: [], status: "idle", problem: null });
    return;
  }
  useSearch.setState({ status: "running", problem: null });
  let first = true;
  const mine = core.subscribe({ stream: "search", project: project.id, query }, ({ files, end }) => {
    if (running !== mine) return;
    // The old results stay until there are new ones, so that the list does not flicker.
    const before = first ? [] : useSearch.getState().files;
    first = false;
    useSearch.setState({ files: [...before, ...files], status: end ?? "running" });
    if (end) release(); // Not `stopSearch`: the next search may already be waiting.
  });
  running = mine;
  mine.catch((error: Error) => {
    if (running !== mine) return;
    running = undefined;
    useSearch.setState({ files: [], status: "idle", problem: error.message });
  });
}

export function stopSearch() {
  clearTimeout(timer);
  release();
}

function release() {
  running?.then((search) => search.stop(), () => {});
  running = undefined;
}

export function resetSearch() {
  stopSearch();
  useSearch.setState(EMPTY);
}
