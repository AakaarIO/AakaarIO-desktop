import { ask, count, items, type Json, text, texts } from "../templates/catalog";

/** A piece for an app: a component, a screen, a drawing or a canvas section. */
export interface Asset {
  id: string;
  name: string;
  desc: string;
  category: string;
  style: string;
  /** `component`, `screen`, `section` or `visual`. */
  kind: string;
  tier: string;
  uses: number;
  frameworks: string[];
  devices: string[];
  tags: string[];
  dependencies: string[];
  license: string;
  attribution: string;
  version: string;
  /** The code or the drawing itself, and which of the two: `jsx` or `svg`. */
  source: string;
  lang: string;
  docs: string;
  /** Where the website suggests to put it in a project. */
  file: string;
}

export interface Listing {
  items: Asset[];
  total: number;
  page: number;
  pages: number;
  /** How many assets there are at all. */
  size: number;
  /** How many of what is listed have each category, style, device and price. */
  facets: Record<string, Record<string, number>>;
}

/** The server's asset. Anything may be missing. */
function asset(from: Json): Asset {
  return {
    id: text(from.id),
    name: text(from.name),
    desc: text(from.description),
    category: text(from.category),
    style: text(from.style),
    kind: text(from.asset_kind),
    tier: text(from.tier),
    uses: count(from.uses),
    frameworks: texts(from.frameworks),
    devices: texts(from.devices),
    tags: texts(from.tags),
    dependencies: texts(from.dependencies),
    license: text(from.license),
    attribution: text(from.attribution),
    version: text(from.version),
    source: text(from.source),
    lang: text(from.source_lang),
    docs: text(from.docs),
    file: text(from.file_name),
  };
}

function facets(from: unknown): Listing["facets"] {
  const counted: Listing["facets"] = {};
  for (const [name, values] of Object.entries((from ?? {}) as Json)) {
    const numbers = Object.entries((values ?? {}) as Json).filter(
      (one): one is [string, number] => typeof one[1] === "number",
    );
    counted[name] = Object.fromEntries(numbers);
  }
  return counted;
}

/** A page of assets, each with its code, so that a card can show it. */
export async function assets(filters: Record<string, string | number>): Promise<Listing> {
  const all = Object.entries({ ...filters, source: 1 }).map(([key, value]) => [key, String(value)]);
  const answer = (await ask({ what: "assets", filters: Object.fromEntries(all) })) as Json;
  return {
    items: items(answer)
      .map(asset)
      .filter((one) => one.id),
    total: count(answer.total),
    page: count(answer.page) || 1,
    pages: count(answer.pages) || 1,
    size: count(answer.catalog_size),
    facets: facets(answer.facets),
  };
}

/** The categories the server files assets under. */
export const categories = async () =>
  texts(((await ask({ what: "facets" })) as Json).asset_categories);

const ids = (answer: unknown) =>
  items(answer)
    .filter((one) => one.kind === "asset")
    .map((one) => text(one.id));

/** The ids of the assets the person saved to the account. */
export const favorites = async () => ids(await ask({ what: "favorites" }));
/** Saves it, or takes it out. Returns what is saved after that. */
export const setSaved = async (id: string, saved: boolean) =>
  ids(await ask({ what: saved ? "save" : "unsave", kind: "asset", id }));

/** Tells the catalog of a look or a copy. It never holds up what the person does. */
export const track = (id: string, action: "view" | "copy") =>
  void ask({ what: "track", kind: "asset", id, action }).catch(() => {});

/** The start of the code, without the lines that only import. */
export const excerpt = (source: string, lines = 14) =>
  source
    .split("\n")
    .filter((line) => !/^\s*import\s/.test(line))
    .join("\n")
    .trim()
    .split("\n")
    .slice(0, lines)
    .join("\n");
