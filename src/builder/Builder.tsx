import "@fontsource/sora/700.css";
import gsap from "gsap";
import {
  ArrowRight,
  ArrowUp,
  Check,
  CircleAlert,
  Globe,
  History,
  Layers,
  Lightbulb,
  RotateCcw,
  Server,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { fail } from "../store";
import * as catalog from "../templates/catalog";
import styles from "../web/build.module.css";
import { BrandWordmark } from "../web/Wordmark";
import { ConsoleHeader } from "../web/Header";
import { HeroWordmark, RotatingLede, ShellGlyphs } from "../web/Hero";
import { calm, EASE, trackGlass, trackSpotlight } from "../web/motion";
import { goTo } from "../web/page";
import { THEME } from "../web/theme";
import { detailOf, IDEAS, LEDES, type Mode, MODES, NICHES, timeAgo } from "./data";
import { describe, forget, forgetAll, loadBuilder, makePlan, type Plan, useBuilder } from "./state";

const ICONS = { frontend: Globe, backend: Server, fullstack: Layers };

/** The website's "New project" page, BuildIO: say what to build, and get the plan for it. */
export function Builder() {
  const { prompt, mode, niche, planning, plan, error } = useBuilder();
  const scroller = useRef<HTMLDivElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const meter = useRef<HTMLSpanElement>(null);
  useEffect(() => void loadBuilder().catch(fail), []);
  const now = MODES.find((one) => one.id === mode)!;
  const detail = detailOf(prompt);
  const written = prompt.trim().length > 0;

  // The page comes in as on the website: the title a letter at a time, the rest after it.
  useLayoutEffect(() => {
    if (calm()) return;
    const context = gsap.context(() => {
      gsap
        .timeline({ defaults: { ease: EASE.outExpo } })
        .from('[data-anim="eyebrow"]', { y: 12, opacity: 0, duration: 0.5 }, 0.1)
        .from('[data-anim="letter"]', { yPercent: 110, duration: 0.8, stagger: 0.045 }, 0.15)
        .from('[data-anim="fade"]', { y: 16, opacity: 0, duration: 0.6, stagger: 0.06 }, 0.35)
        .from('[data-anim="side"]', { x: -12, opacity: 0, duration: 0.5, stagger: 0.03 }, 0.2);
    }, scroller);
    return () => context.revert();
  }, []);

  useEffect(() => {
    const fill = written ? Math.max(0.08, (detail.level + 1) / 4) : 0;
    gsap.to(meter.current, {
      scaleX: fill,
      duration: calm() ? 0 : 0.5,
      ease: EASE.outQuart,
    });
  }, [detail.level, written]);

  const arrows = (event: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (MODES.indexOf(now) + step + MODES.length) % MODES.length;
    describe({ mode: MODES[next]!.id });
    event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };

  return (
    <div ref={scroller} className="h-full overflow-x-hidden overflow-y-auto" style={THEME}>
      <div className={styles.root} data-pe-root>
        <ConsoleHeader />
        <div ref={shell} className={styles.shell}>
          <div className={styles.glow} aria-hidden="true" />
          <div className={styles.grid} aria-hidden="true" />
          <ShellGlyphs rootRef={shell} scroller={scroller} />
          <aside
            className={`${styles.side} ${styles.glass} ${styles.glassDeep}`}
            onPointerMove={trackGlass}
            aria-label="Templates and history"
            data-collapsed="false"
            data-anim="side"
          >
            <Side />
          </aside>
          <main className={styles.main} id="main">
            <form
              className={styles.mainInner}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void makePlan();
              }}
            >
              <div className={`${styles.eyebrow} ${styles.label}`} data-anim="eyebrow">
                <span className={styles.liveDot} aria-hidden="true" />
                New project
              </div>
              <HeroWordmark />
              <RotatingLede lines={LEDES} />
              <div className={styles.console} data-anim="fade">
                <div
                  className={styles.consoleTabs}
                  role="radiogroup"
                  aria-label="What are you making?"
                  onKeyDown={arrows}
                >
                  {MODES.map((one) => {
                    const Icon = ICONS[one.id];
                    const on = one.id === mode;
                    return (
                      <button
                        key={one.id}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        tabIndex={on ? 0 : -1}
                        className={styles.consoleTab}
                        title={one.desc}
                        disabled={planning}
                        onClick={() => describe({ mode: one.id as Mode })}
                      >
                        <Icon size={16} aria-hidden="true" />
                        {one.label}
                      </button>
                    );
                  })}
                </div>
                <div className={styles.composer} data-invalid={error ? "true" : "false"}>
                  <label htmlFor="describe" className={styles.composerLabel}>
                    Describe More
                  </label>
                  <textarea
                    id="describe"
                    autoFocus
                    className={styles.textarea}
                    maxLength={4000}
                    disabled={planning}
                    placeholder={now.example}
                    aria-describedby="describe-help"
                    aria-invalid={error ? true : undefined}
                    value={prompt}
                    onChange={(event) => describe({ prompt: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && (event.ctrlKey || event.metaKey))
                        void makePlan();
                    }}
                  />
                  <div className={styles.composerBar}>
                    <div className={styles.toolGroup}>
                      {mode !== "frontend" && (
                        <select
                          aria-label="What the backend is for"
                          className={styles.toolChip}
                          disabled={planning}
                          value={niche}
                          onChange={(event) => describe({ niche: event.target.value })}
                        >
                          {NICHES.map((one) => (
                            <option key={one.id} value={one.id} title={one.desc}>
                              {one.label}
                            </option>
                          ))}
                        </select>
                      )}
                      <div className={styles.meter} id="describe-help" aria-live="polite">
                        <span className={styles.meterTrack} aria-hidden="true">
                          <span ref={meter} className={styles.meterFill} />
                        </span>
                        <span className={styles.meterText}>{detail.words}</span>
                      </div>
                    </div>
                    <div className={styles.toolGroup}>
                      <span
                        className={styles.count}
                        aria-label={`${prompt.length} of 4000 characters`}
                      >
                        {prompt.length}/4000
                      </span>
                      {prompt && !planning && (
                        <button
                          type="button"
                          className={styles.toolIcon}
                          aria-label="Clear the description"
                          onClick={() => describe({ prompt: "" })}
                        >
                          <X size={16} aria-hidden="true" />
                        </button>
                      )}
                      <span className={styles.sendWrap}>
                        <button
                          type="submit"
                          className={styles.send}
                          disabled={!written || planning}
                          aria-busy={planning}
                          aria-label={planning ? "Creating…" : `${now.cta} (Ctrl + Enter)`}
                          title={
                            planning ? "Creating…" : `${now.cta} — Ctrl + Enter. Uses your credits.`
                          }
                        >
                          {planning ? (
                            <span className={styles.spinner} aria-hidden="true" />
                          ) : (
                            <ArrowUp size={18} strokeWidth={2.4} aria-hidden="true" />
                          )}
                        </button>
                      </span>
                    </div>
                  </div>
                </div>
                {error && (
                  <div className={styles.alert}>
                    <div className={styles.alertInner} role="alert">
                      <CircleAlert size={16} aria-hidden="true" />
                      <span>
                        <strong>We couldn’t create it this time.</strong> {error} Your description
                        is saved — press the arrow button to try again.
                      </span>
                    </div>
                  </div>
                )}
                {planning && (
                  <p role="status" className={styles.sideNote}>
                    BlueprintIO is reading your description. This can take a minute or two.
                  </p>
                )}
                {plan && <PlanCard plan={plan.plan} stale={plan.of !== prompt.trim()} />}
                <div className={styles.ideas}>
                  {IDEAS.map((idea) => (
                    <button
                      key={idea.short}
                      type="button"
                      className={styles.chip}
                      disabled={planning}
                      onClick={() => describe({ prompt: idea.text })}
                    >
                      <Lightbulb size={14} aria-hidden="true" />
                      {idea.short}
                    </button>
                  ))}
                </div>
              </div>
            </form>
          </main>
          <footer className={styles.footer}>
            <div className={styles.footerBottom}>
              <span className={styles.brand}>
                <BrandWordmark />
              </span>
              <p style={{ margin: 0 }}>
                © {new Date().getFullYear()} AakaarIO. All rights reserved.
              </p>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}

const TABS = [
  ["templates", "Templates"],
  ["history", "History"],
] as const;

/** Where a description can come from: a template of the catalog, or what was described before. */
function Side() {
  const history = useBuilder((state) => state.history);
  const prompt = useBuilder((state) => state.prompt);
  const planning = useBuilder((state) => state.planning);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("templates");
  const [sure, setSure] = useState(false);
  /** Null while they load, and what went wrong if they did not. */
  const [groups, setGroups] = useState<catalog.Group[] | string | null>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    const mine = Promise.all([catalog.favorites(), catalog.recent()]);
    Promise.all([catalog.templates({ sort: "recommended", page_size: 60 }), mine])
      .then(([all, [saved, seen]]) => setGroups(catalog.rank(all.items, saved, seen)))
      .catch((error) => setGroups(error instanceof Error ? error.message : String(error)));
  }, []);

  useLayoutEffect(() => {
    const button = buttons.current[TABS.findIndex(([id]) => id === tab)];
    if (!button || !indicator.current) return;
    indicator.current.style.transform = `translateX(${button.offsetLeft}px)`;
    indicator.current.style.width = `${button.offsetWidth}px`;
  }, [tab, history.length]);

  const take = (template: catalog.Template) => {
    const mode = catalog.modeOf(template);
    describe({ prompt: template.prompt, ...(mode ? { mode } : {}) });
    catalog.track(template.id, true);
  };
  const chosen = Array.isArray(groups)
    ? groups.flatMap((group) => group.items).find((one) => one.prompt === prompt)
    : undefined;
  const check = (
    <span className={styles.tplCheck} aria-hidden="true">
      <Check size={12} strokeWidth={3} />
    </span>
  );

  return (
    <div className={styles.sideInner}>
      <div className={styles.sidePanel}>
        <div className={styles.sideTop}>
          <div className={styles.sideTabs} role="tablist" aria-label="Start from">
            <span ref={indicator} className={styles.sideTabInd} aria-hidden="true" />
            {TABS.map(([id, label], index) => (
              <button
                key={id}
                ref={(button) => void (buttons.current[index] = button)}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={styles.sideTab}
                onClick={() => setTab(id)}
              >
                {label}
                {id === "history" && history.length > 0 && (
                  <span className={styles.tabCount}>{history.length}</span>
                )}
              </button>
            ))}
          </div>
        </div>
        <div className={styles.sideBody} role="tabpanel">
          {tab === "templates" ? (
            <>
              <p className={styles.sideNote}>Optional. Fills in a description you can change.</p>
              <div className={styles.sideList}>
                <button
                  type="button"
                  className={`${styles.tpl} ${styles.spot}`}
                  aria-pressed={!chosen}
                  onPointerMove={trackSpotlight}
                  onClick={() => chosen && describe({ prompt: "" })}
                >
                  <span className={styles.tplText}>
                    <span className={styles.tplName}>Start from scratch</span>
                    <span className={styles.tplDesc}>Write your own description</span>
                  </span>
                  {!chosen && check}
                </button>
                <div className={styles.sideDivider} />
                {groups === null && (
                  <div
                    className={styles.tplLoading}
                    aria-busy="true"
                    aria-label="Loading your templates"
                  >
                    {[0, 1, 2, 3, 4].map((line) => (
                      <span key={line} className={styles.tplSkeleton} aria-hidden="true" />
                    ))}
                  </div>
                )}
                {typeof groups === "string" && (
                  <p className={styles.sideNote} role="status">
                    The templates did not load. {groups}
                  </p>
                )}
                {Array.isArray(groups) &&
                  groups.map((group) => (
                    <div
                      key={group.id}
                      className={styles.tplGroup}
                      role="group"
                      aria-label={group.label}
                    >
                      <span className={styles.tplGroupLabel}>{group.label}</span>
                      {group.items.map((one) => (
                        <button
                          key={one.id}
                          type="button"
                          className={`${styles.tpl} ${styles.spot}`}
                          aria-pressed={one === chosen}
                          disabled={planning}
                          onPointerMove={trackSpotlight}
                          onClick={() => take(one)}
                        >
                          <span className={styles.tplText}>
                            <span className={styles.tplName}>{one.name}</span>
                            <span className={styles.tplDesc}>{one.desc}</span>
                          </span>
                          {one === chosen && check}
                        </button>
                      ))}
                    </div>
                  ))}
                <button
                  type="button"
                  className={styles.tplBrowse}
                  onClick={() => goTo("templates")}
                >
                  Browse all templates <ArrowRight size={13} aria-hidden="true" />
                </button>
              </div>
            </>
          ) : history.length === 0 ? (
            <div className={styles.histEmpty}>
              <span className={styles.histEmptyIcon} aria-hidden="true">
                <History size={18} />
              </span>
              <p>Nothing here yet.</p>
              <p>
                Every time you create something, your description is saved here, on this computer,
                so you can reuse or tweak it later.
              </p>
            </div>
          ) : (
            <>
              <p className={styles.sideNote}>Your past descriptions. Click one to use it again.</p>
              <ul className={styles.histList}>
                {history.map((past) => (
                  <li key={past.at} className={styles.histRow}>
                    <button
                      type="button"
                      className={`${styles.histMain} ${styles.spot}`}
                      disabled={planning}
                      onPointerMove={trackSpotlight}
                      onClick={() =>
                        describe({
                          prompt: past.prompt,
                          mode: past.mode,
                          ...(past.niche ? { niche: past.niche } : {}),
                        })
                      }
                    >
                      <span className={styles.histPrompt}>{past.prompt}</span>
                      <span className={styles.histMeta}>
                        <span className={styles.histTag}>
                          {MODES.find((one) => one.id === past.mode)?.label}
                        </span>
                        {timeAgo(past.at)}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={styles.histRemove}
                      aria-label={`Remove “${past.prompt.slice(0, 40)}” from history`}
                      onClick={() => forget(past)}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className={`${styles.clearAll} ${sure ? styles.clearAllConfirm : ""}`}
                onClick={() => {
                  if (sure) forgetAll();
                  setSure(!sure);
                }}
              >
                <RotateCcw size={14} aria-hidden="true" />
                {sure ? "Click again to clear all history" : "Clear history"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function PlanCard({ plan, stale }: { plan: Plan; stale: boolean }) {
  const parts: [string, string[]][] = [
    ["Pages", plan.pages.map((page) => (page.path ? `${page.name} (${page.path})` : page.name))],
    ["Data", plan.data.map((one) => one.name)],
    ["API", plan.routes.map((route) => `${route.method} ${route.path}`)],
    ["Database tables", plan.tables],
    ["Roles", plan.roles],
  ];
  return (
    <section
      aria-label="Plan"
      className={`${styles.glass} my-4 rounded-[12px] border border-[var(--c-line-strong)] p-4 text-left`}
    >
      <h2 className="flex items-center gap-2 font-medium text-[var(--c-ink-strong)]">
        The plan
        {plan.kind && <span className={styles.histTag}>{plan.kind}</span>}
      </h2>
      {stale && (
        <p className={styles.sideNote}>
          You changed the description since. Send it again for a new plan.
        </p>
      )}
      <dl className="mt-3 flex flex-col gap-3 text-[13px]">
        {parts
          .filter(([, items]) => items.length > 0)
          .map(([name, items]) => (
            <div key={name}>
              <dt className="text-[var(--c-muted)]">
                {name} · {items.length}
              </dt>
              <dd className="mt-1 flex flex-wrap gap-1.5">
                {items.slice(0, 24).map((item, index) => (
                  <span key={index} className={styles.histTag}>
                    {item}
                  </span>
                ))}
                {items.length > 24 && <span>and {items.length - 24} more</span>}
              </dd>
            </div>
          ))}
      </dl>
    </section>
  );
}
