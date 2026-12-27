import { type ReactNode, useLayoutEffect, useRef } from "react";
import { useApp } from "../store";

const close = () => useApp.setState({ overlay: null });

/** Closes what lies over the window, gives the keyboard back, and then does something else. */
export function closeThen(next: () => unknown) {
  close();
  queueMicrotask(next); // React closes it in a microtask too, which comes first.
}

/** Lies over the window and keeps the keyboard until it is closed. */
export function Overlay({ label, children }: { label: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close(); // Returns the focus to where it was.
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onMouseDown={(event) => event.target === event.currentTarget && close()}
      className="mx-auto mt-[12vh] w-[min(560px,90vw)] rounded-[var(--radius-xl)] border border-line-strong bg-surface text-ink shadow-[var(--shadow-card)] backdrop:bg-black/50"
    >
      {children}
    </dialog>
  );
}
