import { useLayoutEffect, useRef } from "react";
import { useRun } from "./run";

/** What the dev server wrote. Follows the end, unless the person has scrolled up. */
export function Output() {
  const state = useRun((run) => run.state);
  const lines = useRun((run) => run.lines);
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    if (atEnd.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines, state]);
  return (
    <div
      ref={box}
      role="log"
      aria-label="Output of the project"
      aria-live="off"
      tabIndex={0}
      data-focus
      onScroll={({ currentTarget: { scrollTop, clientHeight, scrollHeight } }) => {
        atEnd.current = scrollTop + clientHeight >= scrollHeight - 8;
      }}
      className="h-full overflow-auto pr-3 pb-2 font-mono text-[13px] outline-none focus-visible:shadow-none"
    >
      <pre className="break-words whitespace-pre-wrap">{lines.join("\n")}</pre>
      {state.state === "failed" && <p className="text-danger">{state.message}</p>}
      {state.state === "stopped" && <p className="text-muted">Stopped</p>}
    </div>
  );
}
