import { type UIEvent, useLayoutEffect, useRef, useState } from "react";

export const ROW = 24;
/** Rows drawn above and below what is visible. */
const MARGIN = 10;

/**
 * For a list of rows of one height that draws only the ones in view, so that its cost does not
 * grow with its length. Keeps the row `at` in view when it changes.
 */
export function useRows(at: number) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 0 });
  useLayoutEffect(() => {
    const element = box.current!;
    const measure = () => setView({ top: element.scrollTop, height: element.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const element = box.current!;
    if (at < 0) return;
    const top = at * ROW;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + ROW > element.scrollTop + element.clientHeight) {
      element.scrollTop = top + ROW - element.clientHeight;
    }
  }, [at]);

  const first = Math.max(0, Math.floor(view.top / ROW) - MARGIN);
  const count = Math.ceil(view.height / ROW) + 1 + 2 * MARGIN;
  return {
    box,
    onScroll({ currentTarget }: UIEvent<HTMLElement>) {
      setView({ top: currentTarget.scrollTop, height: currentTarget.clientHeight });
    },
    first,
    last: first + count,
    /** A key for React: an element that leaves the view is used for a row that enters it. */
    slot: (index: number) => index % count,
    /** Where a key goes from the row `at`, or undefined if it does not move. */
    move(key: string, length: number) {
      const page = Math.max(1, Math.floor(view.height / ROW) - 1);
      const steps: Record<string, number> = {
        ArrowDown: at + 1,
        ArrowUp: at < 0 ? 0 : at - 1,
        PageDown: at + page,
        PageUp: at - page,
        Home: 0,
        End: length - 1,
      };
      const to = steps[key];
      return to === undefined ? undefined : Math.max(0, Math.min(length - 1, to));
    },
  };
}
