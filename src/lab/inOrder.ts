/**
 * Calls to the core run at the same time and can overtake each other. This sends one at a
 * time, for input whose order matters.
 */
export function inOrder<T>(send: (value: T) => Promise<unknown>) {
  let last: Promise<unknown> = Promise.resolve();
  return (value: T) => (last = last.catch(() => {}).then(() => send(value)));
}
