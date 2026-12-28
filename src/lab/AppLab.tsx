import { useEffect } from "react";
import { App } from "../App";
import { run } from "../action";
import { core } from "../core";
import { openFile } from "../editor/tabs";
import { expand } from "../files/tree";
import { openProject } from "../project";
import { setQuery, useSearch } from "../search/search";
import { setLayout, useApp } from "../store";
import { newTerminal, useTerminals } from "../terminal/terminals";
import { openFolder } from "../window/actions";
import { lab } from "./client";
import { percentile, watchFrames } from "./measure";
import { sampleCode, typeInMiddle } from "./typing";

const query = new URLSearchParams(location.search);
let started = false;

/**
 * The real app, driven by a script: `?lab=app&project=<folder>` and then `&tree=<folder in it>` to
 * time scrolling, `&type=1` to time typing in a file of 50,000 lines (with `&search=1` too, while
 * searches run, or `&git=1` while the core looks at the repository), `&terminal=<large text file>`
 * to time the terminal, `&dialog=1` to open the folder dialog. `&nogpu=1` is a computer without
 * WebGL. The results are in `lab-report.json` in the data folder.
 */
export function AppLab() {
  useEffect(() => {
    if (started) return;
    started = true;
    drive().catch((error) => report({ error: String(error) }));
  }, []);
  return <App />;
}

const report = (result: object) =>
  lab.call({ cmd: "lab_report", text: JSON.stringify(result, null, 1) });
const frame = () => new Promise<number>(requestAnimationFrame);
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function drive() {
  if (query.has("nogpu")) HTMLCanvasElement.prototype.getContext = () => null;
  await wait(1000);
  await openProject(query.get("project")!);
  if (query.has("type")) {
    const files = [await typing("large-1.ts"), await typing("large-2.ts")];
    const { theView } = await import("../editor/documents");
    if (query.has("git")) {
      return report({ typing: files, looking: await whileLooking(() => typeInMiddle(theView)) });
    }
    if (!query.has("search")) return report({ typing: files });
    await report({ typing: files, searching: await whileSearching(() => typeInMiddle(theView)) });
  }
  if (query.has("tree")) await report(await scrolling(query.get("tree")!));
  if (query.has("terminal")) await report(await inTerminal(query.get("terminal")!));
  if (query.has("dialog")) await run(openFolder);
}

/**
 * Types in the middle of a large file: soon after it is opened, as the Phase 0 measurement did, and
 * again when the text before that place has been parsed.
 */
async function typing(path: string) {
  const project = useApp.getState().project!.id;
  const text = sampleCode(50_000);
  await core.call({ cmd: "create_entry", project, path, kind: "file" }).catch(() => {});
  const { stamp } = await core.call({ cmd: "read_file", project, path });
  await core.call({ cmd: "write_file", project, path, text, stamp });
  const before = performance.now();
  await openFile(path);
  await frame();
  const open_ms = performance.now() - before;
  await wait(1500);
  const { theView } = await import("../editor/documents");
  const soon = await typeInMiddle(theView);
  await wait(4000);
  return { open_ms, soon, later: await typeInMiddle(theView) };
}

/** Has the core read the state of the repository again and again, without a pause. */
async function whileLooking<T>(work: () => Promise<T>) {
  const project = useApp.getState().project!.id;
  let done = false;
  let looks = 0;
  const loop = (async () => {
    while (!done) {
      await new Promise<void>((seen) => {
        const stream = { stream: "git", project } as const;
        const git = core.subscribe(stream, () => void git.then((it) => it.stop()).then(seen));
      });
      looks++;
    }
  })();
  const result = await work();
  done = true;
  await loop;
  return { looks, ...result };
}

/** Searches for something else again and again, with the results on the screen. */
async function whileSearching<T>(work: () => Promise<T>) {
  setLayout({ panel: "search" });
  await wait(300);
  const words = ["return", "zebraCrossing", "price", "order", "notInAnyFile"];
  let searches = 0;
  const next = () => setQuery({ text: words[searches++ % words.length]! });
  const timer = setInterval(next, 200);
  const result = await work();
  clearInterval(timer);
  return { searches, lines: useSearch.getState().files.length, ...result };
}

/** The delay of a key press, the time and smoothness of `cat`, and how fast Ctrl-C stops it. */
async function inTerminal(file: string) {
  const blocked = new Set<string>();
  document.addEventListener("securitypolicyviolation", (event) => {
    blocked.add(`${event.effectiveDirective} ${event.blockedURI}`);
  });
  newTerminal();
  const { termOf } = await import("../terminal/sessions");
  await wait(2000); // The shell's own start-up.
  const term = termOf(useTerminals.getState().active!)!;
  /** Resolves when output is on the screen that has this in it. */
  const drawn = (text = "") =>
    new Promise<void>((done) => {
      const listener = term.onWriteParsed(() => {
        const { active } = term.buffer;
        const end = active.baseY + active.cursorY;
        const lines = [end - 2, end - 1, end].map((y) => active.getLine(y)?.translateToString(true));
        if (!lines.join("\n").includes(text)) return;
        listener.dispose();
        done();
      });
    });
  // The command line itself does not contain the marker.
  const say = (name: string) => `printf '__%s__\\n' ${name}\r`;

  const echo: number[] = [];
  for (let i = 0; i < 15; i++) {
    await wait(60);
    const before = performance.now();
    const seen = drawn();
    term.input("x");
    await seen;
    echo.push(performance.now() - before);
  }
  term.input("\x15"); // Clears the line.
  await wait(200);

  const cats: object[] = [];
  for (let i = 0; i < 3; i++) {
    const frames = watchFrames();
    const before = performance.now();
    const done = drawn(`__CAT${i}__`);
    term.input(`cat ${file}; ${say(`CAT${i}`)}`);
    await done;
    cats.push({ s: (performance.now() - before) / 1000, ...frames() });
    await wait(500);
  }

  term.input(`cat ${file}\r`);
  await wait(300);
  const before = performance.now();
  const stopped = drawn("__STOP__");
  term.input("\x03");
  term.input(say("STOP"));
  await stopped;
  const interrupt_ms = performance.now() - before;
  const { cols, rows } = term;
  const echo_ms = { median: percentile(echo, 0.5), worst: percentile(echo, 1) };
  return { size: { cols, rows }, echo_ms, cats, interrupt_ms, blocked: [...blocked] };
}

async function scrolling(folder: string) {
  const before = performance.now();
  await expand(folder);
  await frame();
  const list_ms = performance.now() - before;
  await wait(1000);
  // Half a screen of new rows in every frame, then several screens.
  const tree = document.querySelector<HTMLElement>("[role=tree]")!;
  const slow = await scroll(tree, 300);
  const fast = await scroll(tree, 3000);
  const plain = plainList(tree);
  const alone = { slow: await scroll(plain, 300), fast: await scroll(plain, 3000) };
  plain.remove();
  return { list_ms, tree: { slow, fast }, plain: alone };
}

/** The same text without any code behind it: what the browser alone needs to scroll. */
function plainList(tree: HTMLElement) {
  const list = document.createElement("div");
  list.className = "fixed z-50 overflow-y-auto bg-surface text-[13px]";
  const { left, top, width, height } = tree.getBoundingClientRect();
  Object.assign(list.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  for (let i = 0; i < 10_000; i++) {
    const row = document.createElement("div");
    row.style.height = "24px";
    row.textContent = `file-${i}.ts`;
    list.append(row);
  }
  document.body.append(list);
  return list;
}

/** Scrolls a list by so many pixels in every frame, there and back, for three seconds. */
async function scroll(tree: HTMLElement, step: number) {
  const gaps: number[] = [];
  let last = await frame();
  const end = last + 3000;
  tree.scrollTop = 0;
  while (last < end) {
    const top = tree.scrollTop;
    tree.scrollTop += step;
    if (tree.scrollTop === top) step = -step;
    const now = await frame();
    gaps.push(now - last);
    last = now;
  }
  gaps.sort((a, b) => a - b);
  const at = (part: number) => Math.round(gaps[Math.floor(part * (gaps.length - 1))]! * 10) / 10;
  return { frames: gaps.length, median: at(0.5), p99: at(0.99), worst: at(1) };
}
