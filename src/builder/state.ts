import { create } from "zustand";
import { loadCredits } from "../account/account";
import { core } from "../core";
import { fail } from "../store";
import type { Mode } from "./data";

export interface Past {
  prompt: string;
  mode: Mode;
  niche: string | null;
  at: number;
}

/** What the plan shows of the server's blueprint. */
export interface Plan {
  kind: string;
  pages: { name: string; path: string }[];
  data: { name: string; fields: string[] }[];
  routes: { method: string; path: string }[];
  tables: string[];
  roles: string[];
}

interface Builder {
  prompt: string;
  mode: Mode;
  niche: string;
  /** Most recent first. */
  history: Past[];
  planning: boolean;
  /** For the description it was made from. */
  plan: { of: string; plan: Plan } | null;
  error: string;
}

/** The settings that keep the description and the history for the next start. */
const DRAFT = "builder.draft";
const HISTORY = "builder.history";
const KEPT = 25;

const EMPTY: Builder = {
  prompt: "",
  mode: "frontend",
  niche: "REST CRUD API",
  history: [],
  planning: false,
  plan: null,
  error: "",
};

export const useBuilder = create<Builder>()(() => EMPTY);

const save = (key: string, value: unknown) =>
  core.call({ cmd: "save_setting", key, value }).catch(fail);

export async function loadBuilder() {
  const [draft, history] = await Promise.all([
    core.call({ cmd: "load_setting", key: DRAFT }),
    core.call({ cmd: "load_setting", key: HISTORY }),
  ]);
  useBuilder.setState({
    ...(draft && typeof draft === "object" ? (draft as Partial<Builder>) : {}),
    history: Array.isArray(history) ? (history as Past[]) : [],
  });
}

let saving: ReturnType<typeof setTimeout> | undefined;

/** Changes what is being described. Kept for the next start, shortly after. */
export function describe(
  change: Partial<Pick<Builder, "prompt" | "mode" | "niche">>,
) {
  useBuilder.setState({ ...change, error: "" });
  clearTimeout(saving);
  saving = setTimeout(() => {
    const { prompt, mode, niche } = useBuilder.getState();
    void save(DRAFT, { prompt, mode, niche });
  }, 400);
}

function keepHistory(history: Past[]) {
  useBuilder.setState({ history });
  void save(HISTORY, history);
}

export const forget = (past: Past) =>
  keepHistory(useBuilder.getState().history.filter((one) => one !== past));

export const forgetAll = () => keepHistory([]);

type Json = Record<string, unknown>;
const list = (value: unknown) =>
  Array.isArray(value) ? (value as Json[]) : [];
const text = (value: unknown) => (typeof value === "string" ? value : "");

/** The server's blueprint, as far as the plan shows it. Anything may be missing. */
export function planOf(blueprint: unknown): Plan {
  const from = (blueprint ?? {}) as Json;
  const routes = (from.api_endpoints as Json | undefined)?.endpoints;
  return {
    kind: text(from.system_type),
    pages: list(from.pages).map((page) => ({
      name: text(page.name),
      path: text(page.path),
    })),
    data: list(from.entities).map((entity) => ({
      name: text(entity.name),
      fields: list(entity.attributes).map((field) => text(field.name)),
    })),
    routes: list(routes).map((route) => ({
      method: text(route.method),
      path: text(route.path),
    })),
    tables: list(from.db_tables).map((table) => text(table.table_name)),
    roles: list((from.auth_model as Json | undefined)?.roles).map((role) =>
      typeof role === "string" ? role : text(role.name),
    ),
  };
}

/** Sends the description to the Blueprint agent. This costs credits. */
export async function makePlan() {
  const { mode, niche, history, planning } = useBuilder.getState();
  const prompt = useBuilder.getState().prompt.trim();
  if (!prompt || planning) return;
  const same = (past: Past) => past.prompt === prompt && past.mode === mode;
  const past = {
    prompt,
    mode,
    niche: mode === "frontend" ? null : niche,
    at: Date.now(),
  };
  keepHistory([past, ...history.filter((one) => !same(one))].slice(0, KEPT));
  useBuilder.setState({ planning: true, error: "", plan: null });
  try {
    const blueprint = await core.call({
      cmd: "blueprint",
      description: prompt,
    });
    useBuilder.setState({ plan: { of: prompt, plan: planOf(blueprint) } });
  } catch (error) {
    useBuilder.setState({
      error: error instanceof Error ? error.message : String(error),
    });
  }
  useBuilder.setState({ planning: false });
  void loadCredits();
}
