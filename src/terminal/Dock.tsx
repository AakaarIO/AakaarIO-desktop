import { ChevronDown, Eraser, Plus, X } from "lucide-react";
import { lazy, Suspense } from "react";
import { Output } from "../run/Output";
import { showOutput, useRun } from "../run/run";
import { ActionButton } from "../window/ActionButton";
import { clearTerminal, newTerminal, toggleTerminals } from "./actions";
import { closeTerminal, selectTerminal, useTerminals } from "./terminals";

/** xterm, loaded with the first terminal. It measures the font once, so that has to be there. */
const Screen = lazy(async () => {
  const font = document.fonts.load('13px "Geist Mono Variable"').catch(() => {});
  const [screen] = await Promise.all([import("./Screen"), font]);
  return screen;
});

export function Dock() {
  const { open, active } = useTerminals();
  const started = useRun(({ state }) => state.state !== "idle");
  const output = useRun(({ shown }) => shown) && started;
  return (
    <section
      data-area="terminal"
      aria-label="Terminal"
      tabIndex={-1}
      className="flex h-full flex-col outline-none focus-visible:shadow-none"
    >
      <header className="flex h-8 shrink-0 items-center border-b border-line pr-2">
        <div
          role="tablist"
          aria-label="Terminals"
          className="flex h-full min-w-0 overflow-x-auto [scrollbar-width:none]"
        >
          {open.map(({ id, number }) => (
            <Tab key={id} id={id} name={`Terminal ${number}`} selected={!output && id === active} />
          ))}
          {started && (
            <button
              type="button"
              role="tab"
              aria-selected={output}
              onClick={showOutput}
              className={`shrink-0 border-r border-line px-3 text-[13px] focus-visible:shadow-none focus-visible:outline-1 focus-visible:-outline-offset-2 focus-visible:outline-ink ${
                output ? "bg-surface text-ink-strong" : "text-muted hover:text-ink"
              }`}
            >
              Output
            </button>
          )}
        </div>
        <ActionButton action={newTerminal} className="ml-1">
          <Plus size={14} />
        </ActionButton>
        <span className="ml-auto flex">
          {!output && (
            <ActionButton action={clearTerminal}>
              <Eraser size={14} />
            </ActionButton>
          )}
          <ActionButton action={toggleTerminals}>
            <ChevronDown size={14} />
          </ActionButton>
        </span>
      </header>
      <div className="min-h-0 flex-1 pt-1 pl-3">
        {output ? <Output /> : <Suspense>{active !== null && <Screen id={active} />}</Suspense>}
      </div>
    </section>
  );
}

function Tab({ id, name, selected }: { id: number; name: string; selected: boolean }) {
  return (
    <div
      className={`flex shrink-0 items-center border-r border-line pr-1.5 text-[13px] ${
        selected ? "bg-surface text-ink-strong" : "text-muted hover:text-ink"
      }`}
      onAuxClick={(event) => event.button === 1 && closeTerminal(id)}
    >
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        onClick={() => {
          useRun.setState({ shown: false });
          selectTerminal(id);
        }}
        className="h-full pl-3 focus-visible:shadow-none focus-visible:outline-1 focus-visible:-outline-offset-2 focus-visible:outline-ink"
      >
        {name}
      </button>
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Close ${name}`}
        onClick={() => closeTerminal(id)}
        className="ml-1 grid size-5 place-items-center rounded-[var(--radius-xs)] hover:bg-line"
      >
        <X size={13} />
      </button>
    </div>
  );
}
