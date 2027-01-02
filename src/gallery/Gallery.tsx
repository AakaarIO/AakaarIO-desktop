import {
  AlertTriangle,
  ArrowRight,
  Check,
  Code2,
  Copy,
  ExternalLink,
  FileText,
  Heart,
  LayoutGrid,
  Link2,
  List,
  type LucideIcon,
  Monitor,
  PenTool,
  Search,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { openWebsite } from "../core";
import t from "../templates/templates.module.css";
import pe from "../web/build.module.css";
import { ConsoleHeader } from "../web/Header";
import { ShellGlyphs } from "../web/Hero";
import { goTo } from "../web/page";
import { THEME } from "../web/theme";
import * as catalog from "./assets";
import type { Asset, Listing } from "./assets";
import g from "./gallery.module.css";

/** The website has two more: canvas sections and the showcase. They come with CanvasIO. */
const COLLECTIONS: [string, string, LucideIcon][] = [
  ["", "All", LayoutGrid],
  ["ios", "iOS UI", Smartphone],
  ["components", "Components", Code2],
  ["funky", "Funky", Sparkles],
  ["visual", "Visual assets", PenTool],
];
/** What the server files assets under, until it says so itself. */
const CATEGORIES = [
  "iOS UI",
  "Components",
  "Navigation",
  "Dashboards",
  "Cards",
  "Forms",
  "AI Interfaces",
  "Animations",
  "3D",
  "Funky",
  "Illustrations",
  "Icons",
  "Device Mockups",
  "Design Systems",
  "Canvas Sections",
];
const KINDS = [
  ["component", "Components"],
  ["screen", "Screens"],
  ["section", "Canvas sections"],
  ["visual", "Visual assets"],
] as const;
const KIND: Record<string, string> = {
  component: "Component",
  screen: "Screen",
  section: "Canvas section",
  visual: "Visual asset",
};
const SORTS = [
  ["recommended", "Recommended"],
  ["newest", "Newest"],
  ["popular", "Popular"],
  ["name", "Name A–Z"],
] as const;
const EMPTY: Listing = { items: [], total: 0, page: 0, pages: 1, size: 0, facets: {} };
const said = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isDrawing = (one: Asset) => one.lang === "svg";
const price = (one: Asset) => (one.tier === "premium" ? "Premium" : "Free");

/**
 * What a card shows of an asset. A drawing is shown as a picture, where scripts never run. Code is
 * shown as code: running it needs a page of its own, apart from the app, which the preview brings.
 */
function Shot({ one, lines }: { one: Asset; lines?: number }) {
  if (one.kind === "section")
    return (
      <div className={g.assetLive}>
        <p className={g.liveMissing}>A canvas section. It opens in CanvasIO.</p>
      </div>
    );
  if (!one.source)
    return (
      <div className={g.assetLive}>
        <div className={g.liveSkeleton} aria-hidden="true" />
      </div>
    );
  if (isDrawing(one))
    return (
      <div className={g.assetLive} data-loaded="true">
        <img
          className={g.liveImg}
          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(one.source)}`}
          alt={one.name}
        />
      </div>
    );
  return (
    <div className={g.assetLive} data-loaded="true">
      <pre
        aria-hidden="true"
        className="absolute inset-0 m-0 overflow-hidden px-4 py-3.5 text-left font-mono text-[11px] leading-[1.55] whitespace-pre text-zinc-400 [mask-image:linear-gradient(#000_55%,transparent)]"
      >
        {catalog.excerpt(one.source, lines)}
      </pre>
    </div>
  );
}

/** The website's Gallery: pieces for an app, from the catalog on the server. */
export function Gallery() {
  const [collection, setCollection] = useState("");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [style, setStyle] = useState("");
  const [kind, setKind] = useState("");
  const [device, setDevice] = useState("");
  const [tier, setTier] = useState("");
  const [sort, setSort] = useState<string>("recommended");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [savedOnly, setSavedOnly] = useState(false);
  const [categories, setCategories] = useState(CATEGORIES);
  const [list, setList] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<string[]>([]);
  const [open, setOpen] = useState<Asset | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const shell = useRef<HTMLDivElement>(null);

  useEffect(() => {
    catalog
      .favorites()
      .then(setSaved)
      .catch(() => {}); // The list below says what is wrong.
    catalog
      .categories()
      .then((named) => named.length && setCategories(named))
      .catch(() => {});
    const keys = (event: KeyboardEvent) => event.key === "Escape" && setOpen(null);
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);

  useEffect(() => {
    const later = setTimeout(() => setQ(typed.trim()), 250);
    return () => clearTimeout(later);
  }, [typed]);

  // While only the favorites are listed, taking one out takes it off the list.
  const only = savedOnly ? saved.join(",") || "-" : "";
  const filters = useMemo(
    () => ({ q, category, style, kind, device, tier, sort, collection, ids: only, page_size: 18 }),
    [q, category, style, kind, device, tier, sort, collection, only],
  );
  useEffect(() => {
    let current = true;
    setLoading(true);
    catalog
      .assets({ ...filters, page: 1 })
      .then((found) => current && (setList(found), setError("")))
      .catch((error) => current && setError(said(error)))
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [filters]);

  const more = async () => {
    setLoading(true);
    try {
      const next = await catalog.assets({ ...filters, page: list.page + 1 });
      setList({ ...next, items: [...list.items, ...next.items] });
    } catch (error) {
      setError(said(error));
    }
    setLoading(false);
  };
  const toggle = (id: string) =>
    catalog
      .setSaved(id, !saved.includes(id))
      .then(setSaved)
      .catch((error) => setError(said(error)));
  const look = (one: Asset) => {
    setOpen(one);
    catalog.track(one.id, "view");
  };
  const clear = () => {
    setTyped("");
    setCategory("");
    setStyle("");
    setKind("");
    setDevice("");
    setTier("");
    setSavedOnly(false);
  };
  const filtering = !!(q || category || style || kind || device || tier || savedOnly);
  const { facets } = list;
  const narrowed = [
    category,
    style,
    KIND[kind],
    device,
    tier,
    savedOnly && "favorites",
    q && `“${q}”`,
  ].filter(Boolean);

  const heart = (one: Asset) => {
    const isSaved = saved.includes(one.id);
    return (
      <button
        type="button"
        className={g.iconBtn}
        aria-pressed={isSaved}
        aria-label={isSaved ? `Remove ${one.name} from favorites` : `Save ${one.name} to favorites`}
        onClick={() => toggle(one.id)}
      >
        <Heart size={15} fill={isSaved ? "currentColor" : "none"} />
      </button>
    );
  };
  const card = (one: Asset) => (
    <article key={one.id} className={g.card}>
      <button
        type="button"
        className={g.cardShot}
        aria-label={`Open ${one.name}`}
        onClick={() => look(one)}
      >
        <Shot one={one} />
        <span className={g.hoverHint}>Open</span>
      </button>
      <div className={g.cardMeta}>
        <div>
          <h3>{one.name}</h3>
          <small>
            {KIND[one.kind]} · {one.category}
            {one.style && ` · ${one.style}`}
          </small>
        </div>
        {heart(one)}
      </div>
      <div className={g.cardFoot}>
        <span className={g.assetTags}>
          {(one.frameworks.length ? one.frameworks : [isDrawing(one) ? "SVG" : "Canvas"]).map(
            (name) => (
              <i key={name}>{name}</i>
            ),
          )}
        </span>
        <span className={g.tierTag} data-tier={one.tier}>
          {price(one)}
          {one.uses > 0 && ` · ${one.uses}× used`}
        </span>
      </div>
    </article>
  );
  const row = (one: Asset) => {
    const Icon = one.kind === "section" ? PenTool : one.kind === "visual" ? Sparkles : Code2;
    return (
      <li key={one.id} className={g.compactRow}>
        <button type="button" className={g.compactMain} onClick={() => look(one)}>
          <span className={g.kindDot} data-kind={one.kind} aria-hidden="true">
            <Icon size={14} />
          </span>
          <b>{one.name}</b>
          <small>{one.desc}</small>
        </button>
        <span className={g.compactMeta}>
          {KIND[one.kind]} · {one.category}
        </span>
        <span className={g.tierTag} data-tier={one.tier}>
          {price(one)}
        </span>
        {heart(one)}
      </li>
    );
  };
  const counted = (name: string) =>
    Object.entries(facets[name] ?? {}).map(([value, n]) => (
      <option key={value} value={value}>
        {value} ({n})
      </option>
    ));

  return (
    <div ref={scroller} className="h-full overflow-x-hidden overflow-y-auto" style={THEME}>
      <div className={`${pe.root} ${g.page}`}>
        <ConsoleHeader />
        <div ref={shell} className={pe.shell} data-side="open">
          <div className={pe.glow} aria-hidden="true" />
          <div className={pe.grid} aria-hidden="true" />
          <ShellGlyphs rootRef={shell} scroller={scroller} />
          <aside
            className={`${pe.side} ${pe.glass} ${pe.glassDeep} ${t.side}`}
            aria-label="Collections"
          >
            <div className={t.sideHead}>
              <span>Gallery</span>
            </div>
            <nav className={t.sideNav} aria-label="Collections">
              {COLLECTIONS.map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  aria-current={collection === id ? "page" : undefined}
                  onClick={() => {
                    setCollection(id);
                    setOpen(null);
                  }}
                >
                  <Icon size={17} aria-hidden="true" /> {label}
                </button>
              ))}
            </nav>
          </aside>
          <main className={`${pe.main} ${t.main}`}>
            <div className={t.toolbar}>
              <label className={t.search}>
                <Search size={15} aria-hidden="true" />
                <input
                  value={typed}
                  placeholder="Search tab bars, pricing, glass, charts, 3D…"
                  aria-label="Search the gallery"
                  onChange={(event) => setTyped(event.target.value)}
                />
                {typed && (
                  <button type="button" aria-label="Clear search" onClick={() => setTyped("")}>
                    <X size={13} />
                  </button>
                )}
              </label>
            </div>
            <header className={t.hero}>
              <div className={`${pe.eyebrow} ${pe.label}`}>
                <span className={pe.liveDot} aria-hidden="true" />
                Gallery
              </div>
              <h1>Components, screens &amp; visual assets</h1>
              <p>Look at them, copy the code and put them into your project.</p>
            </header>
            <div className={g.filters}>
              <div className={g.chips} role="tablist" aria-label="Categories">
                <button
                  type="button"
                  role="tab"
                  aria-selected={!category}
                  onClick={() => setCategory("")}
                >
                  All
                </button>
                {categories.map((name) => {
                  const n = facets.category?.[name];
                  return (
                    <button
                      key={name}
                      type="button"
                      role="tab"
                      aria-selected={category === name}
                      disabled={!!facets.category && !n && category !== name}
                      onClick={() => setCategory(name)}
                    >
                      {name}
                      {n ? <small> {n}</small> : null}
                    </button>
                  );
                })}
              </div>
              <div className={g.selects}>
                <select
                  value={style}
                  aria-label="Style"
                  onChange={(event) => setStyle(event.target.value)}
                >
                  <option value="">Any style</option>
                  {counted("style")}
                </select>
                <select
                  value={kind}
                  aria-label="Asset type"
                  onChange={(event) => setKind(event.target.value)}
                >
                  <option value="">Any type</option>
                  {KINDS.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
                <select
                  value={device}
                  aria-label="Device"
                  onChange={(event) => setDevice(event.target.value)}
                >
                  <option value="">Any device</option>
                  {counted("device")}
                </select>
                <select
                  value={tier}
                  aria-label="Price"
                  onChange={(event) => setTier(event.target.value)}
                >
                  <option value="">Free &amp; premium</option>
                  <option value="free">Free ({facets.tier?.free ?? 0})</option>
                  <option value="premium">Premium ({facets.tier?.premium ?? 0})</option>
                </select>
                <select
                  value={sort}
                  aria-label="Sort"
                  onChange={(event) => setSort(event.target.value)}
                >
                  {SORTS.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={g.toggle}
                  aria-pressed={savedOnly}
                  onClick={() => setSavedOnly(!savedOnly)}
                >
                  <Heart size={14} fill={savedOnly ? "currentColor" : "none"} /> Favorites
                  {saved.length > 0 && ` · ${saved.length}`}
                </button>
                <div className={g.viewToggle} role="group" aria-label="Layout">
                  <button
                    type="button"
                    aria-pressed={view === "grid"}
                    aria-label="Grid view"
                    onClick={() => setView("grid")}
                  >
                    <LayoutGrid size={15} />
                  </button>
                  <button
                    type="button"
                    aria-pressed={view === "list"}
                    aria-label="Compact list"
                    onClick={() => setView("list")}
                  >
                    <List size={15} />
                  </button>
                </div>
              </div>
            </div>
            {error && (
              <div className={g.errorBox} role="alert">
                <AlertTriangle size={15} /> <span>{error}</span>
                <button type="button" className={g.linkBtn} onClick={() => setError("")}>
                  Dismiss
                </button>
              </div>
            )}
            <section className={g.section}>
              <header className={g.sectionHead}>
                <div>
                  <h2 aria-live="polite">
                    {loading && !list.items.length
                      ? "Loading…"
                      : `${list.total} asset${list.total === 1 ? "" : "s"}`}
                  </h2>
                  <p>
                    {filtering
                      ? narrowed.join(" · ")
                      : `${list.size || "—"} original assets, made by AakaarIO`}
                  </p>
                </div>
                {filtering && (
                  <button type="button" className={g.linkBtn} onClick={clear}>
                    Clear all
                  </button>
                )}
              </header>
              {list.items.length > 0 ? (
                view === "grid" ? (
                  <div className={g.grid}>{list.items.map(card)}</div>
                ) : (
                  <ul className={g.compact}>{list.items.map(row)}</ul>
                )
              ) : (
                !loading && (
                  <div className={g.empty}>
                    <b>
                      {error
                        ? "The gallery couldn’t load"
                        : savedOnly
                          ? "No favorites yet"
                          : "Nothing matches"}
                    </b>
                    <p>
                      {error
                        ? "AakaarIO didn’t answer. Check your connection and try again."
                        : savedOnly
                          ? "Tap ♥ on any asset to keep it here."
                          : "Try another search or category."}
                    </p>
                    {filtering && (
                      <button type="button" className={g.ghost} onClick={clear}>
                        Clear filters
                      </button>
                    )}
                  </div>
                )
              )}
              {list.items.length > 0 && list.page < list.pages && (
                <button type="button" className={g.loadMore} disabled={loading} onClick={more}>
                  {loading ? "Loading…" : `Load more · ${list.total - list.items.length} left`}
                </button>
              )}
            </section>
            <section className={g.cta}>
              <div>
                <h2>Need a whole app?</h2>
                <p>
                  Templates are complete starting points — pages, data and flows. The Gallery is for
                  the pieces.
                </p>
              </div>
              <div className={g.ctaActions}>
                <button type="button" className={g.ghost} onClick={() => goTo("templates")}>
                  Browse templates
                </button>
                <button type="button" className={g.primary} onClick={() => goTo("build")}>
                  Start building <ArrowRight size={14} />
                </button>
              </div>
            </section>
          </main>
        </div>
        {open && (
          <Detail
            key={open.id}
            one={open}
            saved={saved.includes(open.id)}
            onSave={() => toggle(open.id)}
            onClose={() => setOpen(null)}
          />
        )}
      </div>
    </div>
  );
}

/** One asset, larger: the drawing or the code, what it needs, and what can be done with it. */
function Detail(props: { one: Asset; saved: boolean; onSave: () => void; onClose: () => void }) {
  const { one, saved, onSave, onClose } = props;
  const drawing = isDrawing(one);
  const [tab, setTab] = useState<"preview" | "code" | "docs">(
    drawing || !one.source ? "preview" : "code",
  );
  const [flash, setFlash] = useState("");
  const say = (message: string) => {
    setFlash(message);
    setTimeout(() => setFlash(""), 1800);
  };
  const copy = async (what: string, done: string, then?: () => void) => {
    try {
      await navigator.clipboard.writeText(what);
      then?.();
      say(done);
    } catch {
      say("The clipboard is not open to the app. Select the code instead.");
      if (one.source) setTab("code");
    }
  };
  const tabs: ["preview" | "code" | "docs", string, LucideIcon, boolean][] = [
    ["preview", "Preview", Monitor, drawing || !one.source],
    ["code", "Code", Code2, !!one.source],
    ["docs", "Docs", FileText, !!one.docs],
  ];
  return (
    <div className={g.backdrop} role="presentation" onClick={onClose}>
      <div
        className={g.detail}
        role="dialog"
        aria-modal="true"
        aria-label={one.name}
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className={g.close} aria-label="Close" autoFocus onClick={onClose}>
          <X size={16} />
        </button>
        <div className={g.stage}>
          <div className={g.stageBar}>
            <div className={g.devices} role="tablist" aria-label="View">
              {tabs.map(
                ([id, label, Icon, there]) =>
                  there && (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={tab === id}
                      onClick={() => setTab(id)}
                    >
                      <Icon size={14} /> {label}
                    </button>
                  ),
              )}
            </div>
          </div>
          {tab === "preview" && (
            <div className={g.frameWrap}>
              <div className={g.assetFrame} data-device="desktop">
                <Shot one={one} />
              </div>
            </div>
          )}
          {tab === "code" && (
            <pre className={g.codeBox} tabIndex={0} aria-label={`${one.name} source code`}>
              <code>{one.source}</code>
            </pre>
          )}
          {tab === "docs" && (
            <div className={g.docsBox}>
              <p>{one.docs}</p>
              {one.file && (
                <p>
                  <b>Suggested path:</b> <code>{one.file}</code>
                </p>
              )}
            </div>
          )}
          <small className={g.stageNote}>
            {one.kind === "section"
              ? "Canvas sections open in CanvasIO, which is not in the app yet."
              : drawing
                ? "Original SVG artwork."
                : "The app shows the code. To see it running, open it on the website."}
          </small>
        </div>
        <div className={g.info}>
          <div className={g.infoTags}>
            <span className={g.sampleTag}>{KIND[one.kind]}</span>
            <span className={g.tierTag} data-tier={one.tier}>
              {price(one)}
            </span>
          </div>
          <h2>{one.name}</h2>
          <p className={g.by}>
            {one.category}
            {one.style && ` · ${one.style}`}
            {one.version && ` · v${one.version}`}
          </p>
          <p>{one.desc}</p>
          <dl className={g.facts}>
            {one.frameworks.length > 0 && (
              <>
                <dt>Works with</dt>
                <dd>{one.frameworks.join(", ")}</dd>
              </>
            )}
            <dt>Dependencies</dt>
            <dd>{one.dependencies.join(", ") || "None"}</dd>
            {one.devices.length > 0 && (
              <>
                <dt>Devices</dt>
                <dd>{one.devices.join(", ")}</dd>
              </>
            )}
            {one.license && (
              <>
                <dt>Licence</dt>
                <dd>
                  {one.license}
                  {one.attribution && ` — ${one.attribution}`}
                </dd>
              </>
            )}
            {one.uses > 0 && (
              <>
                <dt>Used</dt>
                <dd>{one.uses}× on AakaarIO</dd>
              </>
            )}
          </dl>
          {one.tags.length > 0 && (
            <div className={g.stack}>
              {one.tags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>
          )}
          <div className={g.detailActions}>
            {one.source && (
              <button
                type="button"
                className={g.primary}
                onClick={() =>
                  copy(one.source, drawing ? "SVG copied" : "Code copied", () =>
                    catalog.track(one.id, "copy"),
                  )
                }
              >
                <Copy size={14} /> {drawing ? "Copy SVG" : "Copy code"}
              </button>
            )}
            <button
              type="button"
              className={g.ghost}
              onClick={() => void openWebsite("asset", one.id)}
            >
              <ExternalLink size={14} /> Open on the website
            </button>
            <button type="button" className={g.ghost} aria-pressed={saved} onClick={onSave}>
              <Heart size={14} fill={saved ? "currentColor" : "none"} /> {saved ? "Saved" : "Save"}
            </button>
            <button
              type="button"
              className={g.ghost}
              onClick={() =>
                copy(
                  `https://aakaario.com/gallery?asset=${encodeURIComponent(one.id)}`,
                  "Link copied",
                )
              }
            >
              <Link2 size={14} /> Share
            </button>
          </div>
          {flash && (
            <p className={g.flash} role="status">
              <Check size={13} /> {flash}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
