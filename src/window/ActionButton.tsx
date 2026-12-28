import type { ReactNode } from "react";
import { type Action, run } from "../action";
import { showKey } from "../keys";

/** Runs an action. Its tooltip says what it does and which key does the same. */
export function ActionButton(props: {
  action: Action;
  /** Read aloud instead of the title, if the button shows more than that. */
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  const { action, label = action.title, className = "", children } = props;
  return (
    <button
      type="button"
      aria-label={label}
      title={action.key ? `${action.title} (${showKey(action.key)})` : action.title}
      onClick={() => run(action)}
      className={`flex items-center gap-1.5 rounded-[var(--radius-xs)] px-1.5 py-0.5 text-muted hover:bg-line hover:text-ink ${className}`}
    >
      {children}
    </button>
  );
}

export function Key({ children }: { children: string }) {
  return (
    <kbd className="rounded-[var(--radius-xs)] border border-line px-1.5 font-mono text-[11px] text-muted">
      {showKey(children)}
    </kbd>
  );
}
