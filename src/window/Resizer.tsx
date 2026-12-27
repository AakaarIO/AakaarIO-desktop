import { type KeyboardEvent, type PointerEvent, useRef } from "react";

/** The line between two panels. Drag it, or focus it and use the arrow keys. */
export function Resizer(props: {
  label: string;
  /** "x" changes a width, "y" the height of what is below. */
  axis: "x" | "y";
  value: number;
  min: number;
  max: () => number;
  onChange: (value: number) => void;
}) {
  const { label, axis, value, min, max, onChange } = props;
  const drag = useRef<{ from: number; value: number } | null>(null);
  const across = axis === "x";
  const set = (value: number) => onChange(Math.round(Math.max(min, Math.min(max(), value))));
  const at = (event: PointerEvent) => (across ? event.clientX : -event.clientY);

  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 64 : 16;
    if (event.key === (across ? "ArrowRight" : "ArrowUp")) set(value + step);
    else if (event.key === (across ? "ArrowLeft" : "ArrowDown")) set(value - step);
    else return;
    event.preventDefault();
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={across ? "vertical" : "horizontal"}
      aria-valuenow={value}
      aria-valuemin={min}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { from: at(event), value };
      }}
      onPointerMove={(event) => {
        if (drag.current) set(drag.current.value + at(event) - drag.current.from);
      }}
      onLostPointerCapture={() => (drag.current = null)}
      // Wider than it looks, so that it is easy to catch.
      className={`relative z-10 shrink-0 touch-none bg-line after:absolute hover:bg-accent focus-visible:bg-accent focus-visible:shadow-none ${
        across
          ? "w-px cursor-col-resize after:-inset-x-1 after:inset-y-0"
          : "h-px cursor-row-resize after:inset-x-0 after:-inset-y-1"
      }`}
    />
  );
}
