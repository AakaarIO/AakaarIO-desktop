import { ArrowUp, CircleAlert, FolderOpen, Globe, Layers, Server, X } from "lucide-react";
import { useEffect } from "react";
import icon from "../../src-tauri/icons/icon.svg";
import { AccountLine } from "../account/AccountLine";
import { run } from "../action";
import { fail } from "../store";
import { Key } from "../window/ActionButton";
import { openFolder } from "../window/actions";
import { describe, forget, forgetAll, loadBuilder, makePlan, type Plan, useBuilder } from "./state";
import { detailOf, IDEAS, type Mode, MODES, NICHES, sectionsOf, timeAgo } from "./data";

const ICONS = { frontend: Globe, backend: Server, fullstack: Layers };

/** The website's "New project" page: say what to build, and get the plan for it. */
export function Builder() {
  const { prompt, mode, niche, history, planning, plan, error } = useBuilder();
  useEffect(() => void loadBuilder().catch(fail), []);
  const now = MODES.find((one) => one.id === mode)!;
  const detail = detailOf(prompt);
  const sections = sectionsOf(prompt);

  const chooseMode = (to: Mode) => describe({ mode: to });
  const arrows = (event: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (MODES.indexOf(now) + step + MODES.length) % MODES.length;
    chooseMode(MODES[next]!.id);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 items-center gap-4 border-b border-line px-4 py-2">
        <p className="flex items-center gap-2 font-bold text-ink-strong">
          <img src={icon} alt="" className="size-6" />
          <span>
            Aakaar<span className="text-accent">IO</span>
          </span>
        </p>
        <div className="flex-1" />
        <AccountLine />
        <button
          type="button"
          onClick={() => run(openFolder)}
          className="flex items-center gap-2 rounded-[var(--radius-md)] border border-line-strong px-3 py-1 text-[13px] hover:bg-line"
        >
          <FolderOpen size={14} />
          {openFolder.title}
        </button>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside
          aria-label="History"
          className="flex w-64 shrink-0 flex-col gap-2 overflow-y-auto border-r border-line p-3 max-md:hidden"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] text-muted">History</h2>
            {history.length > 0 && (
              <button type="button" onClick={forgetAll} className="text-[12px] text-muted hover:text-ink">
                Clear all
              </button>
            )}
          </div>
          {history.length === 0 && (
            <p className="text-[13px] text-muted">What you describe is kept here, on this computer.</p>
          )}
          <ul className="flex flex-col gap-1">
            {history.map((past) => (
              <li key={past.at} className="group flex items-start gap-1">
                <button
                  type="button"
                  disabled={planning}
                  onClick={() =>
                    describe({ prompt: past.prompt, mode: past.mode, ...(past.niche ? { niche: past.niche } : {}) })
                  }
                  className="min-w-0 flex-1 rounded-[var(--radius-md)] px-2 py-1.5 text-left hover:bg-line"
                >
                  <span className="line-clamp-2 text-[13px]">{past.prompt}</span>
                  <span className="text-[12px] text-muted">
                    {MODES.find((one) => one.id === past.mode)?.label} · {timeAgo(past.at)}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Remove “${past.prompt.slice(0, 40)}” from the history`}
                  onClick={() => forget(past)}
                  className="rounded-[var(--radius-md)] p-1.5 text-muted opacity-0 group-hover:opacity-100 hover:text-ink focus-visible:opacity-100"
                >
                  <X size={13} />
                </button>
              </li>
            ))}
          </ul>
        </aside>
        <main className="min-w-0 flex-1 overflow-y-auto">
          <form
            noValidate
            className="mx-auto flex max-w-2xl flex-col gap-5 px-6 py-10"
            onSubmit={(event) => {
              event.preventDefault();
              void makePlan();
            }}
          >
            <div>
              <p className="text-[13px] text-accent">New project</p>
              <h1 className="mt-1 text-3xl font-bold tracking-tight text-ink-strong">
                What do you want to build?
              </h1>
              <p className="mt-2 text-muted">
                Describe your idea in everyday words. We’ll turn it into a real project you can
                change however you like — no coding needed.
              </p>
            </div>
            <div className="rounded-[var(--radius-2xl)] border border-line-strong bg-surface">
              <div
                role="radiogroup"
                aria-label="What are you making?"
                onKeyDown={arrows}
                className="flex border-b border-line"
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
                      title={one.desc}
                      disabled={planning}
                      onClick={() => chooseMode(one.id)}
                      className={`flex flex-1 items-center justify-center gap-2 border-b-2 px-3 py-2.5 text-[14px] ${on ? "border-accent text-ink-strong" : "border-transparent text-muted hover:text-ink"}`}
                    >
                      <Icon size={16} />
                      {one.label}
                    </button>
                  );
                })}
              </div>
              <label htmlFor="describe" className="sr-only">
                Describe what you want to build
              </label>
              <textarea
                id="describe"
                autoFocus
                rows={7}
                maxLength={4000}
                disabled={planning}
                placeholder={now.example}
                aria-describedby="describe-help"
                value={prompt}
                onChange={(event) => describe({ prompt: event.target.value })}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) void makePlan();
                }}
                className="block w-full resize-none bg-transparent px-4 py-3 outline-none placeholder:text-muted focus-visible:shadow-none"
              />
              <div className="flex flex-wrap items-center gap-3 border-t border-line px-3 py-2">
                {mode !== "frontend" && (
                  <select
                    aria-label="What the backend is for"
                    disabled={planning}
                    value={niche}
                    onChange={(event) => describe({ niche: event.target.value })}
                    className="max-w-44 rounded-[var(--radius-md)] border border-line-strong bg-bg px-2 py-1 text-[13px]"
                  >
                    {NICHES.map((one) => (
                      <option key={one.id} value={one.id}>
                        {one.label} — {one.desc}
                      </option>
                    ))}
                  </select>
                )}
                <p id="describe-help" aria-live="polite" className="flex items-center gap-2 text-[13px] text-muted">
                  <span aria-hidden="true" className="flex gap-0.5">
                    {[0, 1, 2, 3].map((step) => (
                      <span
                        key={step}
                        className={`h-1 w-4 rounded-full ${prompt.trim() && step <= detail.level ? "bg-accent" : "bg-line-strong"}`}
                      />
                    ))}
                  </span>
                  {detail.words}
                </p>
                <div className="flex-1" />
                <span className="text-[12px] text-muted">{prompt.length} / 4000</span>
                <button
                  type="submit"
                  disabled={planning || !prompt.trim()}
                  className="flex items-center gap-2 rounded-[var(--radius-md)] bg-accent px-4 py-2 font-medium text-accent-ink disabled:opacity-50"
                >
                  {planning ? "Planning…" : now.cta}
                  {!planning && <ArrowUp size={15} />}
                </button>
              </div>
            </div>
            <p className="flex items-center gap-2 text-[13px] text-muted">
              <Key>Ctrl+Enter</Key> sends it. Planning uses your AakaarIO credits.
            </p>
            {sections.length > 0 && (
              <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
                What we’ll build:
                {sections.map((name) => (
                  <span key={name} className="rounded-full border border-line-strong px-2 py-0.5 text-ink">
                    {name}
                  </span>
                ))}
              </p>
            )}
            {error && (
              <p
                role="alert"
                className="flex gap-2 rounded-[10px] border border-danger/30 bg-danger/10 px-3 py-2.5 text-[13px] text-ink-strong"
              >
                <CircleAlert size={15} className="mt-0.5 shrink-0 text-danger" />
                {error}
              </p>
            )}
            {planning && (
              <p role="status" className="text-[13px] text-muted">
                The Blueprint agent is reading your description. This can take a minute or two.
              </p>
            )}
            {plan && <PlanCard plan={plan.plan} stale={plan.of !== prompt.trim()} />}
            {!prompt && !plan && (
              <section>
                <h2 className="mb-2 text-[13px] text-muted">Need an idea?</h2>
                <ul className="flex flex-wrap gap-2">
                  {IDEAS.map((idea) => (
                    <li key={idea.short}>
                      <button
                        type="button"
                        onClick={() => describe({ prompt: idea.text })}
                        className="rounded-full border border-line-strong px-3 py-1 text-[13px] hover:bg-line"
                      >
                        {idea.short}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </form>
        </main>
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
    <section aria-label="Plan" className="rounded-[var(--radius-2xl)] border border-line-strong bg-surface p-4">
      <h2 className="flex items-center gap-2 font-medium text-ink-strong">
        The plan{plan.kind && <span className="text-[13px] font-normal text-muted">{plan.kind}</span>}
      </h2>
      {stale && (
        <p className="mt-1 text-[13px] text-muted">
          You changed the description since. Send it again for a new plan.
        </p>
      )}
      <dl className="mt-3 flex flex-col gap-3 text-[13px]">
        {parts
          .filter(([, items]) => items.length > 0)
          .map(([name, items]) => (
            <div key={name}>
              <dt className="text-muted">
                {name} · {items.length}
              </dt>
              <dd className="mt-1 flex flex-wrap gap-1.5">
                {items.slice(0, 24).map((item, index) => (
                  <span key={index} className="rounded-[var(--radius-sm)] bg-line px-1.5 py-0.5 font-mono text-[12px]">
                    {item}
                  </span>
                ))}
                {items.length > 24 && <span className="text-muted">and {items.length - 24} more</span>}
              </dd>
            </div>
          ))}
      </dl>
    </section>
  );
}
