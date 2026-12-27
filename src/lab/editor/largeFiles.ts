import { percentile, sleep, watchFrames } from "../terminal/measure";
import type { EditorView } from "codemirror";
import { mount, setups } from "./mount";

export function sampleCode(size: { lines: number } | { characters: number }) {
  const lines: string[] = [];
  let characters = 0;
  const enough = () =>
    "lines" in size ? lines.length >= size.lines : characters >= size.characters;
  for (let n = 0; !enough(); n++) {
    const block = [
      `/** Order ${n}: adds tax and keeps the "net" price. */`,
      `export async function order${n}(items: Item[], rate = 0.${n % 90}): Promise<Order> {`,
      `  const net = items.reduce((sum, { price, count }) => sum + price * count, 0);`,
      `  if (net > ${n * 7}) {`,
      `    await log(\`order ${n} is \${net.toFixed(2)}\`, { level: "info", retry: true });`,
      `  }`,
      `  return { id: "${n}", net, gross: net * (1 + rate), items: [...items] };`,
      `}`,
      ``,
    ];
    lines.push(...block);
    characters += block.join("\n").length + 1;
  }
  return "lines" in size
    ? lines.slice(0, size.lines).join("\n")
    : lines.join("\n").slice(0, size.characters);
}

const frame = () => new Promise(requestAnimationFrame);

/** From the start of a frame until the browser has finished it: script, layout and paint. */
async function workInFrame(work: () => void) {
  await frame();
  const start = performance.now();
  work();
  await new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => resolve();
    port2.postMessage(null);
  });
  return performance.now() - start;
}

const spread = (values: number[]) => ({
  median: percentile(values, 0.5),
  p95: percentile(values, 0.95),
  worst: percentile(values, 1),
});

/** Types through the browser's own editing, at about 20 characters a second. */
async function typeInMiddle(view: EditorView) {
  const length = view.state.doc.length;
  const middle = view.state.doc.lineAt(Math.floor(length / 2)).to;
  view.dispatch({ selection: { anchor: middle }, scrollIntoView: true });
  view.focus();
  await sleep(500);
  const keys: number[] = [];
  const frames = watchFrames();
  for (const key of "const extra = items.map((item) => item.price * 2); // more words here") {
    keys.push(await workInFrame(() => document.execCommand("insertText", false, key)));
    await sleep(40);
  }
  const typing = frames();
  const slowest_key = keys.indexOf(Math.max(...keys));
  const typed = view.state.doc.length - length;
  return { typed, key_ms: { ...spread(keys), slowest_key }, typing };
}

/** Which part makes typing slow: the size of the file, or what runs on each key? */
export async function compareTyping(host: HTMLElement, add: (result: object) => void) {
  for (const lines of [200, 50_000]) {
    for (const [setup, extensions] of Object.entries(setups)) {
      const { view, close } = mount(host, sampleCode({ lines }), extensions);
      await sleep(1000);
      add({ lines, setup, ...(await typeInMiddle(view)) });
      close();
    }
  }
}

export async function measureLargeFile(host: HTMLElement, text: string) {
  let frames = watchFrames();
  await sleep(1000);
  const idle = frames();

  const start = performance.now();
  const { view, close } = mount(host, text);
  await frame();
  await frame();
  const load_ms = Math.round(performance.now() - start);
  frames = watchFrames();
  await sleep(1500);
  const after_load = frames();

  const typing = await typeInMiddle(view);

  const scroller = view.scrollDOM;
  scroller.scrollTop = 0;
  await sleep(300);
  frames = watchFrames();
  for (let i = 0; i < 120; i++) {
    await frame();
    scroller.scrollTop += 120;
  }
  const wheel = frames();

  frames = watchFrames();
  for (let i = 0; i < 20; i++) {
    scroller.scrollTop = scroller.scrollHeight * ((i * 0.37) % 1);
    await sleep(100);
  }
  const jumps = frames();
  const lines = view.state.doc.lines;
  close();
  await sleep(300);
  return { lines, load_ms, idle, after_load, ...typing, wheel, jumps };
}
