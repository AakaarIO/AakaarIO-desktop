import type { EditorView } from "@codemirror/view";
import { percentile, sleep, watchFrames } from "./measure";

/** Dense TypeScript, the same as in the Phase 0 measurements. */
export function sampleCode(count: number) {
  const lines: string[] = [];
  for (let n = 0; lines.length < count; n++) {
    lines.push(
      `/** Order ${n}: adds tax and keeps the "net" price. */`,
      `export async function order${n}(items: Item[], rate = 0.${n % 90}): Promise<Order> {`,
      `  const net = items.reduce((sum, { price, count }) => sum + price * count, 0);`,
      `  if (net > ${n * 7}) {`,
      `    await log(\`order ${n} is \${net.toFixed(2)}\`, { level: "info", retry: true });`,
      `  }`,
      `  return { id: "${n}", net, gross: net * (1 + rate), items: [...items] };`,
      `}`,
      ``,
    );
  }
  return lines.slice(0, count).join("\n");
}

const frame = () => new Promise(requestAnimationFrame);

/** From the start of a frame until the browser has finished it: script, layout and paint. */
async function workInFrame(work: () => void) {
  await frame();
  const start = performance.now();
  work();
  const script = performance.now() - start;
  await new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => resolve();
    port2.postMessage(null);
  });
  return { script, all: performance.now() - start };
}

const spread = (values: number[]) => ({
  median: percentile(values, 0.5),
  p95: percentile(values, 0.95),
  worst: percentile(values, 1),
});

/** Types through the browser's own editing, at about 20 characters a second. */
export async function typeInMiddle(view: EditorView) {
  const { length } = view.state.doc;
  const middle = view.state.doc.lineAt(Math.floor(length / 2)).to;
  view.dispatch({ selection: { anchor: middle }, scrollIntoView: true });
  view.focus();
  await sleep(500);
  // A click or a key from a person would move the cursor, and spoil more than the numbers.
  let touched = 0;
  const touch = (event: Event) => void (event.isTrusted && touched++);
  for (const kind of ["pointerdown", "keydown"]) window.addEventListener(kind, touch, true);
  const text = "const extra = items.map((item) => item.price * 2); // more words here";
  const keys: { script: number; all: number }[] = [];
  const frames = watchFrames();
  for (const key of text) {
    keys.push(await workInFrame(() => document.execCommand("insertText", false, key)));
    await sleep(40);
  }
  const smooth = frames();
  for (const kind of ["pointerdown", "keydown"]) window.removeEventListener(kind, touch, true);
  const typed = view.state.doc.length - length;
  if (view.state.sliceDoc(middle, middle + text.length) !== text || typed !== text.length) {
    const { anchor, head } = view.state.selection.main;
    throw new Error(`${touched} touches; ${typed} more characters, cursor ${anchor}-${head}, not ${middle}`);
  }
  const spans = view.contentDOM.querySelectorAll(".cm-line span").length;
  // Taken out again, so that the next run types in the same place.
  view.dispatch({ changes: { from: middle, to: middle + typed } });
  const all = keys.map((key) => key.all);
  const slowest = all.map((ms, key) => ({ key, ms: Math.round(ms) })).sort((a, b) => b.ms - a.ms);
  return {
    typed,
    spans,
    slowest: slowest.slice(0, 5).map(({ key, ms }) => `${key}: ${ms}`).join(", "),
    key_ms: spread(keys.map(({ all }) => all)),
    of_that_script_ms: spread(keys.map(({ script }) => script)),
    frames: smooth,
  };
}
