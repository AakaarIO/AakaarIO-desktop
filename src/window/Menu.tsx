import { type KeyboardEvent, useEffect, useRef } from "react";
import { type Action, isAvailable, run } from "../action";
import { Key } from "./ActionButton";

/** A menu at the pointer. */
export function Menu(props: { x: number; y: number; actions: Action[]; onClose: () => void }) {
  const { x, y, actions, onClose } = props;
  const menu = useRef<HTMLDivElement>(null);
  const before = useRef(document.activeElement as HTMLElement | null);
  /** Gives the keyboard back. Losing it is what closes the menu. */
  const leave = () => before.current?.focus();
  useEffect(() => {
    const element = menu.current!;
    // Back into the window if it would stick out.
    const { width, height } = element.getBoundingClientRect();
    element.style.left = `${Math.min(x, innerWidth - width - 8)}px`;
    element.style.top = `${Math.min(y, innerHeight - height - 8)}px`;
    element.querySelector("button")?.focus();
  }, [x, y]);

  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (event.key === "Escape" || event.key === "Tab") leave();
    else if (step) {
      const items = [...menu.current!.querySelectorAll("button")];
      const here = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(here + step + items.length) % items.length]?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      ref={menu}
      role="menu"
      onKeyDown={onKeyDown}
      onMouseDown={(event) => event.preventDefault()} // A click must not take the focus away.
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && onClose()}
      className="fixed z-30 min-w-56 rounded-[var(--radius-lg)] border border-line-strong bg-surface p-1 text-ink shadow-[var(--shadow-card)]"
    >
      {actions.map((action) => (
        <button
          key={action.id}
          type="button"
          role="menuitem"
          disabled={!isAvailable(action)}
          onClick={() => {
            leave();
            queueMicrotask(() => run(action));
          }}
          className="flex w-full items-center justify-between gap-6 rounded-[var(--radius-sm)] px-2 py-1 text-left text-[13px] outline-none hover:bg-line focus-visible:bg-line-strong focus-visible:shadow-none disabled:opacity-40"
        >
          {action.title}
          {action.key && <Key>{action.key}</Key>}
        </button>
      ))}
    </div>
  );
}
