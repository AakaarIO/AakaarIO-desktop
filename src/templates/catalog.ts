import { core } from "../core";
import type { CatalogAsk } from "../core/bindings";
import type { Mode } from "../builder/data";

/** A template as the cards and the side panel show it. */
export interface Template {
  id: string;
  name: string;
  desc: string;
  prompt: string;
  category: string;
  style: string;
  tier: string;
  mode: string;
  badge: string;
  uses: number;
  pages: string[];
  features: string[];
  stack: string[];
  responsive: string[];
  /** Which drawing stands for it, and whether that is light or dark. */
  preview: string;
  tone: string;
}

export interface Listing {
  items: Template[];
  total: number;
  page: number;
  pages: number;
  /** How many templates there are at all. */
  size: number;
}

export type Json = Record<string, unknown>;
export const text = (value: unknown) => (typeof value === "string" ? value : "");
export const texts = (value: unknown) =>
  Array.isArray(value) ? value.filter((one) => typeof one === "string") : [];
export const count = (value: unknown) => (typeof value === "number" ? value : 0);
export const items = (answer: unknown) => {
  const list = (answer as Json | null)?.items;
  return Array.isArray(list) ? (list as Json[]) : [];
};

/** The server's template. Anything may be missing. */
function template(from: Json): Template {
  const preview = (from.preview ?? {}) as Json;
  return {
    id: text(from.id),
    name: text(from.name),
    desc: text(from.description),
    prompt: text(from.prompt),
    category: text(from.category),
    style: text(from.style),
    tier: text(from.tier),
    mode: text(from.mode),
    badge: text(from.badge),
    uses: count(from.uses),
    pages: texts(from.pages),
    features: texts(from.features),
    stack: texts(from.frameworks),
    responsive: texts(from.responsive),
    preview: text(preview.kind) || "dashboard",
    tone: text(preview.tone) || "dark",
  };
}

export const ask = (ask: CatalogAsk) => core.call({ cmd: "catalog", ask });

export async function templates(filters: Record<string, string | number>): Promise<Listing> {
  const all = Object.entries(filters).map(([key, value]) => [key, String(value)]);
  const answer = (await ask({
    what: "templates",
    filters: Object.fromEntries(all),
  })) as Json;
  return {
    items: items(answer)
      .map(template)
      .filter((one) => one.id),
    total: count(answer.total),
    page: count(answer.page) || 1,
    pages: count(answer.pages) || 1,
    size: count(answer.catalog_size),
  };
}

const ids = (answer: unknown) =>
  items(answer)
    .filter((one) => one.kind === undefined || one.kind === "template")
    .map((one) => text(one.id));

/** The ids of the templates the person saved, newest first. */
export const favorites = async () => ids(await ask({ what: "favorites" }));
/** Saves it, or takes it out. Returns what is saved after that. */
export const setSaved = async (id: string, saved: boolean) =>
  ids(await ask({ what: saved ? "save" : "unsave", kind: "template", id }));

export interface Seen {
  id: string;
  used: boolean;
  at: number;
}

export const recent = async (): Promise<Seen[]> =>
  items(await ask({ what: "recent" })).map((one) => ({
    id: text(one.id),
    used: one.action === "use",
    at: Date.parse(text(one.at)) || 0,
  }));

/** Tells the catalog of a look or a use. It never holds up what the person does. */
export const track = (id: string, used: boolean) =>
  void ask({ what: "track", kind: "template", id, action: used ? "use" : "view" }).catch(() => {});

/** What the template makes, as BuildIO names it. */
export const modeOf = (one: Template): Mode | undefined =>
  (["frontend", "backend", "fullstack"] as const).find((mode) => mode === one.mode);

export interface Group {
  id: string;
  label: string;
  items: Template[];
}

/**
 * The templates of the side panel, as the website ranks them: the saved ones, those used lately,
 * then the rest with the categories first that the person seems to like.
 */
export function rank(all: Template[], saved: string[], seen: Seen[]): Group[] {
  const usable = all.filter((one) => one.prompt);
  const byId = new Map(usable.map((one) => [one.id, one]));
  const taken = new Set<string>();
  const pick = (from: string[], most: number) => {
    const picked: Template[] = [];
    for (const id of from) {
      const one = byId.get(id);
      if (!one || taken.has(id) || picked.length >= most) continue;
      taken.add(id);
      picked.push(one);
    }
    return picked;
  };
  const mine = pick(saved, 4);
  const used = pick(
    seen.map((one) => one.id),
    4,
  );
  const weight = new Map<string, number>();
  const lean = (id: string, by: number) => {
    const category = byId.get(id)?.category;
    if (category) weight.set(category, (weight.get(category) ?? 0) + by);
  };
  saved.forEach((id) => lean(id, 3));
  seen.forEach((one) => lean(one.id, one.used ? 2 : 1));
  const of = (one: Template) => weight.get(one.category) ?? 0;
  const rest = usable
    .filter((one) => !taken.has(one.id))
    .map((one, index) => ({ one, index }))
    .sort((a, b) => of(b.one) - of(a.one) || a.index - b.index)
    .slice(0, 8)
    .map(({ one }) => one);
  return [
    { id: "saved", label: "Saved", items: mine },
    { id: "recent", label: "Recently used", items: used },
    {
      id: "foryou",
      label: weight.size > 0 ? "For you" : "Popular",
      items: rest,
    },
  ].filter((group) => group.items.length > 0);
}

/** The names the catalog uses, in the website's order. */
export const CATEGORIES = [
  "SaaS Applications",
  "AI Tools & Agents",
  "Admin Dashboards",
  "CRM & Business",
  "E-commerce Stores",
  "iOS-Inspired Apps",
  "Mobile App UI",
  "Landing Pages",
  "Portfolios",
  "Education",
  "Healthcare",
  "Finance & Fintech",
  "Real Estate",
  "Community",
  "Marketplaces",
  "Blogs & Content",
  "Developer Tools",
  "Analytics & Data",
  "Gaming & Entertainment",
  "Startup Boilerplates",
  "Premium 3D",
  "Funky & Experimental",
];
