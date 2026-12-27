import { useEffect } from "react";
import { App } from "../App";
import { run } from "../action";
import { expand } from "../files/tree";
import { openProject } from "../project";
import { openFolder } from "../window/actions";
import { lab } from "./client";

const query = new URLSearchParams(location.search);
let started = false;

/** The real app, driven by a script: `?lab=app&project=<folder>&tree=<folder in it>`. */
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
  await wait(1000);
  await openProject(query.get("project")!);
  const folder = query.get("tree");
  const before = performance.now();
  if (folder) await expand(folder);
  await frame();
  const list_ms = performance.now() - before;
  await wait(1000);
  // Half a screen of new rows in every frame, then several screens.
  const tree = document.querySelector<HTMLElement>("[role=tree]")!;
  const slow = await scroll(tree, 300);
  const fast = await scroll(tree, 3000);
  const plain = plainList(tree);
  await report({
    list_ms,
    tree: { slow, fast },
    plain: { slow: await scroll(plain, 300), fast: await scroll(plain, 3000) },
  });
  plain.remove();
  if (query.has("dialog")) await run(openFolder);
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
