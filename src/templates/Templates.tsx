import {
  ArrowRight,
  ChevronRight,
  Clock,
  Heart,
  LayoutGrid,
  List,
  type LucideIcon,
  Monitor,
  Search,
  Shapes,
  Smartphone,
  Sparkles,
  Tablet,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { timeAgo } from "../builder/data";
import { describe } from "../builder/state";
import pe from "../web/build.module.css";
import { ConsoleHeader } from "../web/Header";
import { ShellGlyphs } from "../web/Hero";
import { goTo } from "../web/page";
import { THEME } from "../web/theme";
import * as catalog from "./catalog";
import type { Listing, Seen, Template } from "./catalog";
import t from "./templates.module.css";
import { Thumb } from "./Thumb";

const SORTS = [
  ["recommended", "Recommended"],
  ["newest", "Newest"],
  ["popular", "Popular"],
  ["name", "Name A–Z"],
] as const;
const DEVICES: Record<string, LucideIcon> = {
  desktop: Monitor,
  tablet: Tablet,
  mobile: Smartphone,
};
const SECTIONS = [
  ["explore", "Explore Templates", LayoutGrid],
  ["categories", "Categories", Shapes],
  ["saved", "Saved Templates", Heart],
  ["recent", "Recently Viewed", Clock],
] as const;
type Section = (typeof SECTIONS)[number][0];
const EMPTY: Listing = { items: [], total: 0, page: 0, pages: 1, size: 0 };
const said = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Puts the template's description into BuildIO, where the project starts. */
function use(template: Template) {
  const mode = catalog.modeOf(template);
  describe({ prompt: template.prompt, ...(mode ? { mode } : {}) });
  catalog.track(template.id, true);
  goTo("build");
}

/** The website's Templates page: complete starting points, from the catalog on the server. */
export function Templates() {
  const [section, setSection] = useState<Section>("explore");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState<string>("recommended");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [list, setList] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  /** The whole catalog, for the categories and for what was saved or seen. */
  const [all, setAll] = useState<Template[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [seen, setSeen] = useState<Seen[]>([]);
  const [preview, setPreview] = useState<Template | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const chips = useRef<HTMLDivElement>(null);

  const loadMine = () =>
    Promise.all([catalog.favorites(), catalog.recent()]).then(([mine, looked]) => {
      setSaved(mine);
      setSeen(looked);
    });

  useEffect(() => {
    catalog
      .templates({ page_size: 60 })
      .then((whole) => setAll(whole.items))
      .catch(() => {}); // The list below says what is wrong.
    loadMine().catch(() => {});
    const keys = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSection("explore");
        setTimeout(() => search.current?.focus());
      } else if (event.key === "Escape") setPreview(null);
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);

  useEffect(() => {
    const later = setTimeout(() => setQ(typed.trim()), 250);
    return () => clearTimeout(later);
  }, [typed]);

  const filters = useMemo(() => ({ q, category, sort, page_size: 24 }), [q, category, sort]);
  useEffect(() => {
    let current = true;
    setLoading(true);
    catalog
      .templates({ ...filters, page: 1 })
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
      const next = await catalog.templates({ ...filters, page: list.page + 1 });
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
  const open = (template: Template) => {
    setPreview(template);
    catalog.track(template.id, false);
  };

  const byId = useMemo(() => new Map(all.map((one) => [one.id, one])), [all]);
  const savedOnes = saved.flatMap((id) => byId.get(id) ?? []);
  const seenOnes = seen.flatMap((look) => {
    const one = byId.get(look.id);
    return one ? [{ one, look }] : [];
  });

  const card = (one: Template) => {
    const isSaved = saved.includes(one.id);
    return (
      <article key={one.id} className={t.card}>
        <button
          type="button"
          className={t.cardThumb}
          aria-label={`Preview ${one.name}`}
          onClick={() => open(one)}
        >
          <Thumb template={one} />
        </button>
        {one.badge && (
          <span className={t.cardBadge} data-badge={one.badge}>
            {one.badge}
          </span>
        )}
        <button
          type="button"
          className={t.heart}
          aria-pressed={isSaved}
          aria-label={
            isSaved ? `Remove ${one.name} from favorites` : `Save ${one.name} to favorites`
          }
          onClick={() => toggle(one.id)}
        >
          <Heart size={15} fill={isSaved ? "currentColor" : "none"} />
        </button>
        <div className={t.cardBody}>
          <h3>
            <button type="button" onClick={() => open(one)}>
              {one.name}
            </button>
          </h3>
          <p>{one.desc}</p>
          <div className={t.cardMetaRow}>
            <span>
              {one.category}
              {one.style && ` · ${one.style}`}
            </span>
            {one.responsive.length > 0 && (
              <span className={t.devices} title={`Works on ${one.responsive.join(", ")}`}>
                {one.responsive.map((device) => {
                  const Icon = DEVICES[device];
                  return Icon && <Icon key={device} size={12} aria-hidden="true" />;
                })}
              </span>
            )}
            {one.tier && (
              <span className={t.tier} data-tier={one.tier}>
                {one.tier === "premium" ? "Premium" : "Free"}
              </span>
            )}
          </div>
          <div className={t.tags}>
            {one.stack.slice(0, 3).map((part) => (
              <span key={part}>{part}</span>
            ))}
            {one.stack.length > 3 && (
              <span title={one.stack.slice(3).join(", ")}>+{one.stack.length - 3}</span>
            )}
          </div>
          <div className={t.cardFoot}>
            <span className={t.stat}>
              {one.uses
                ? `${one.uses}× used`
                : `${one.pages.length || "—"} pages · ${one.features.length} features`}
            </span>
            <div className={t.footActions}>
              <button type="button" className={t.ghostSm} onClick={() => open(one)}>
                Preview
              </button>
              <button
                type="button"
                className={t.useBtn}
                aria-label={`Use ${one.name}`}
                disabled={!one.prompt}
                onClick={() => use(one)}
              >
                Use <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div ref={scroller} className="h-full overflow-x-hidden overflow-y-auto" style={THEME}>
      <div className={`${pe.root} ${t.page}`}>
        <ConsoleHeader />
        <div ref={shell} className={`${pe.shell} ${t.shell}`} data-side="open">
          <div className={pe.glow} aria-hidden="true" />
          <div className={pe.grid} aria-hidden="true" />
          <ShellGlyphs rootRef={shell} scroller={scroller} />
          <aside
            className={`${pe.side} ${pe.glass} ${pe.glassDeep} ${t.side}`}
            aria-label="Templates"
          >
            <div className={t.sideHead}>
              <span>Templates</span>
            </div>
            <nav className={t.sideNav}>
              {SECTIONS.map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  aria-current={section === id ? "page" : undefined}
                  onClick={() => setSection(id)}
                >
                  <Icon size={17} aria-hidden="true" /> {label}
                  {id === "saved" && saved.length > 0 && <small>{saved.length}</small>}
                </button>
              ))}
            </nav>
          </aside>
          <main className={`${pe.main} ${t.main}`}>
            <div className={t.toolbar}>
              <label className={t.search}>
                <Search size={15} aria-hidden="true" />
                <input
                  ref={search}
                  value={typed}
                  placeholder="Search by name, feature or use case…"
                  aria-label="Search templates"
                  onChange={(event) => {
                    setTyped(event.target.value);
                    setSection("explore");
                  }}
                />
                {typed ? (
                  <button type="button" aria-label="Clear search" onClick={() => setTyped("")}>
                    <X size={13} />
                  </button>
                ) : (
                  <kbd>Ctrl K</kbd>
                )}
              </label>
              <button
                type="button"
                className={t.savedBtn}
                aria-pressed={section === "saved"}
                onClick={() => setSection(section === "saved" ? "explore" : "saved")}
              >
                <Heart size={14} fill={section === "saved" ? "currentColor" : "none"} /> Saved
              </button>
            </div>
            {error && (
              <div className={t.errorBox} role="alert">
                <span>{error}</span>
                <button type="button" className={t.linkBtn} onClick={() => setError("")}>
                  Dismiss
                </button>
              </div>
            )}
            {section === "explore" && (
              <>
                <header className={t.hero}>
                  <div className={`${pe.eyebrow} ${pe.label}`}>
                    <span className={pe.liveDot} aria-hidden="true" />
                    Templates
                  </div>
                  <h1>Start from a template</h1>
                  <p>
                    {list.size
                      ? `${list.size} starting points across ${catalog.CATEGORIES.length} categories.`
                      : "Production-ready starting points."}{" "}
                    Pick one, and change anything in plain words in BuildIO.
                  </p>
                </header>
                <div className={t.chipsRow}>
                  <div className={t.chips} ref={chips} role="tablist" aria-label="Categories">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={!category}
                      onClick={() => setCategory("")}
                    >
                      All
                    </button>
                    {catalog.CATEGORIES.map((name) => (
                      <button
                        key={name}
                        type="button"
                        role="tab"
                        aria-selected={category === name}
                        onClick={() => setCategory(name)}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={t.chipsMore}
                    aria-label="More categories"
                    onClick={() => chips.current?.scrollBy({ left: 260, behavior: "smooth" })}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
                <div className={t.controls}>
                  <select
                    value={sort}
                    aria-label="Sort templates"
                    onChange={(event) => setSort(event.target.value)}
                  >
                    {SORTS.map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <span className={t.count} aria-live="polite">
                    {loading && !list.items.length
                      ? "Loading…"
                      : `${list.total} template${list.total === 1 ? "" : "s"}`}
                  </span>
                  <div className={t.viewToggle} role="group" aria-label="Layout">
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
                      aria-label="List view"
                      onClick={() => setView("list")}
                    >
                      <List size={15} />
                    </button>
                  </div>
                </div>
                {list.items.length > 0 ? (
                  <>
                    <div className={view === "grid" ? t.grid : t.listView}>
                      {list.items.map(card)}
                    </div>
                    {list.page < list.pages && (
                      <button
                        type="button"
                        className={t.loadMore}
                        disabled={loading}
                        onClick={more}
                      >
                        {loading
                          ? "Loading…"
                          : `Load more · ${list.total - list.items.length} left`}
                      </button>
                    )}
                  </>
                ) : (
                  !loading && (
                    <Empty
                      icon={Sparkles}
                      title={error ? "Templates couldn’t load" : "No template matches"}
                      text={
                        error
                          ? "AakaarIO didn’t answer. Check your connection and try again."
                          : "Try another search or category."
                      }
                    />
                  )
                )}
              </>
            )}
            {section === "categories" && (
              <Panel
                title="Categories"
                sub={`${catalog.CATEGORIES.length} categories · ${all.length} templates`}
              >
                <div className={t.catGrid}>
                  {catalog.CATEGORIES.map((name) => {
                    const inside = all.filter((one) => one.category === name);
                    return (
                      <button
                        key={name}
                        type="button"
                        className={t.catTile}
                        disabled={!inside.length}
                        onClick={() => {
                          setCategory(name);
                          setSection("explore");
                        }}
                      >
                        {inside[0] && (
                          <div className={t.catThumb}>
                            <Thumb template={inside[0]} />
                          </div>
                        )}
                        <b>{name}</b>
                        <small>
                          {inside.length
                            ? `${inside.length} template${inside.length > 1 ? "s" : ""}`
                            : "coming soon"}
                        </small>
                      </button>
                    );
                  })}
                </div>
              </Panel>
            )}
            {section === "saved" && (
              <Panel title="Saved Templates" sub="Saved to your account">
                {savedOnes.length ? (
                  <div className={t.grid}>{savedOnes.map(card)}</div>
                ) : (
                  <Empty
                    icon={Heart}
                    title="Nothing saved yet"
                    text="Tap the ♥ on any template to keep it here."
                    action={["Explore templates", () => setSection("explore")]}
                  />
                )}
              </Panel>
            )}
            {section === "recent" && (
              <Panel title="Recently Viewed" sub="Templates you previewed or used, newest first">
                {seenOnes.length ? (
                  <ul className={t.recent}>
                    {seenOnes.map(({ one, look }) => (
                      <li key={one.id}>
                        <div className={t.recentThumb}>
                          <Thumb template={one} />
                        </div>
                        <div className={t.recentText}>
                          <b>{one.name}</b>
                          <small>
                            {look.used ? "Used" : "Viewed"} {timeAgo(look.at)}
                          </small>
                        </div>
                        <button type="button" className={t.ghostSm} onClick={() => open(one)}>
                          Preview
                        </button>
                        <button
                          type="button"
                          className={t.useBtn}
                          disabled={!one.prompt}
                          onClick={() => use(one)}
                        >
                          Use <ArrowRight size={14} />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <Empty
                    icon={Clock}
                    title="Nothing viewed yet"
                    text="Templates you preview or use show up here."
                    action={["Explore templates", () => setSection("explore")]}
                  />
                )}
              </Panel>
            )}
          </main>
        </div>
        {preview && (
          <Preview
            one={preview}
            saved={saved.includes(preview.id)}
            onSave={() => toggle(preview.id)}
            onClose={() => {
              setPreview(null);
              loadMine().catch(() => {});
            }}
          />
        )}
      </div>
    </div>
  );
}

function Panel({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <section className={t.panel}>
      <header className={t.panelHead}>
        <div>
          <h2>{title}</h2>
          <p>{sub}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

function Empty(props: {
  icon: LucideIcon;
  title: string;
  text: string;
  action?: [string, () => void];
}) {
  const { icon: Icon, title, text, action } = props;
  return (
    <div className={t.empty}>
      <Icon size={20} />
      <b>{title}</b>
      <p>{text}</p>
      {action && (
        <button type="button" className={t.primary} onClick={action[1]}>
          {action[0]} <ArrowRight size={14} />
        </button>
      )}
    </div>
  );
}

/** What is in a template, larger, before it is used. */
function Preview(props: {
  one: Template;
  saved: boolean;
  onSave: () => void;
  onClose: () => void;
}) {
  const { one, saved, onSave, onClose } = props;
  const fits = (device: string) => !one.responsive.length || one.responsive.includes(device);
  const [device, setDevice] = useState(fits("desktop") ? "desktop" : "mobile");
  return (
    <div className={t.backdrop} role="presentation" onClick={onClose}>
      <div
        className={t.modal}
        role="dialog"
        aria-modal="true"
        aria-label={`${one.name} preview`}
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className={t.close} aria-label="Close" autoFocus onClick={onClose}>
          <X size={16} />
        </button>
        <div className={t.previewStage}>
          <div className={t.deviceTabs} role="tablist" aria-label="Preview size">
            {(["desktop", "mobile"] as const).map((size) => {
              const Icon = DEVICES[size]!;
              return (
                <button
                  key={size}
                  type="button"
                  role="tab"
                  aria-selected={device === size}
                  disabled={!fits(size)}
                  onClick={() => setDevice(size)}
                >
                  <Icon size={14} /> {size === "desktop" ? "Desktop" : "Mobile"}
                </button>
              );
            })}
          </div>
          <div className={t.deviceFrameWrap}>
            <div className={t.deviceFrame} data-device={device}>
              <Thumb template={one} large />
            </div>
          </div>
          <small className={t.dim}>
            Layout preview — BuildIO generates the real app from this template.
          </small>
        </div>
        <div className={t.modalBody}>
          <span className={t.badge}>{one.category}</span>
          <h2>{one.name}</h2>
          <p>{one.desc}</p>
          <div className={t.metaChips}>
            {one.style && <span>{one.style}</span>}
            {one.responsive.map((size) => (
              <span key={size}>{size[0]!.toUpperCase() + size.slice(1)}</span>
            ))}
            <span>{one.tier === "premium" ? "Premium" : "Free"}</span>
          </div>
          <div className={t.modalCols}>
            <div>
              <b>Pages</b>
              <ul>
                {one.pages.map((page) => (
                  <li key={page}>{page}</li>
                ))}
              </ul>
            </div>
            <div>
              <b>Includes</b>
              <ul>
                {one.features.map((feature) => (
                  <li key={feature}>{feature}</li>
                ))}
              </ul>
            </div>
          </div>
          <div className={t.tags}>
            {one.stack.map((part) => (
              <span key={part}>{part}</span>
            ))}
          </div>
          {one.prompt && <p className={t.modalNote}>“{one.prompt}”</p>}
          <div className={t.modalActions}>
            <button type="button" className={t.ghost} aria-pressed={saved} onClick={onSave}>
              <Heart size={14} fill={saved ? "currentColor" : "none"} /> {saved ? "Saved" : "Save"}
            </button>
            <button
              type="button"
              className={t.primary}
              disabled={!one.prompt}
              onClick={() => use(one)}
            >
              Use Template <ArrowRight size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
