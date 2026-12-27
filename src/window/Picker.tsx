import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Key } from "./ActionButton";
import { closeThen, Overlay } from "./Overlay";

export interface Choice {
  id: string;
  title: string;
  key?: string;
  disabled?: boolean;
  run: () => unknown;
}

/** A field over a list: type, choose with the arrows, Enter. */
export function Picker(props: {
  label: string;
  query: string;
  onQuery: (query: string) => void;
  choices: Choice[];
}) {
  const { label, query, onQuery, choices } = props;
  const [at, setAt] = useState(0);
  const chosen = Math.min(at, choices.length - 1);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Not returned: newer browsers give a promise, which React would call to clean up.
    void list.current?.children[chosen]?.scrollIntoView({ block: "nearest" });
  }, [chosen]);

  const pick = (choice?: Choice) => choice && !choice.disabled && closeThen(choice.run);
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[event.key];
    if (step) {
      const next = chosen + step;
      const last = choices.length - 1;
      if (Math.abs(step) === 1) setAt(next < 0 ? last : next > last ? 0 : next);
      else setAt(Math.max(0, Math.min(last, next)));
    } else if (event.key === "Enter") pick(choices[chosen]);
    else return;
    event.preventDefault();
  };

  return (
    <Overlay label={label}>
      <input
        autoFocus
        role="combobox"
        aria-label={label}
        aria-expanded
        aria-controls="choices"
        aria-activedescendant={choices[chosen] && `choice-${chosen}`}
        placeholder={label}
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setAt(0);
          onQuery(event.target.value);
        }}
        onKeyDown={onKeyDown}
        className="w-full border-b border-line bg-transparent px-4 py-3 outline-none focus-visible:shadow-none"
      />
      <div ref={list} id="choices" role="listbox" className="max-h-[50vh] overflow-y-auto p-1.5">
        {choices.map((choice, index) => (
          <div
            key={choice.id}
            id={`choice-${index}`}
            role="option"
            aria-selected={index === chosen}
            aria-disabled={choice.disabled}
            onMouseMove={() => setAt(index)}
            onClick={() => pick(choice)}
            className="flex h-8 cursor-default items-center justify-between gap-4 rounded-[var(--radius-md)] px-2.5 aria-disabled:opacity-40 aria-selected:bg-line-strong"
          >
            <span className="truncate">{choice.title}</span>
            {choice.key && <Key>{choice.key}</Key>}
          </div>
        ))}
        {choices.length === 0 && <p className="px-2.5 py-1.5 text-muted">Nothing found.</p>}
      </div>
    </Overlay>
  );
}
