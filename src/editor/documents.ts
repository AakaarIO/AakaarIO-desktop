import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  bracketMatching,
  ensureSyntaxTree,
  foldGutter,
  foldKeymap,
  indentOnInput,
  language,
  syntaxTreeAvailable,
} from "@codemirror/language";
import { gotoLine, highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { Annotation, Compartment, EditorState, type Extension, type TransactionSpec } from "@codemirror/state";
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { core } from "../core";
import type { FileText, FilesChanged } from "../core/bindings";
import { CoreError } from "../core/client";
import { queue } from "../queue";
import { fail, useApp } from "../store";
import { languageOf } from "./languages";
import { type Line, type Place, type Status, useTabs } from "./tabs";
import { look } from "./theme";

const AUTOSAVE = 1000;

interface Doc {
  path: string;
  project: number;
  /** Up to date also while the file is shown. */
  state: EditorState;
  /** Names the text on disk that this one started from. */
  stamp: string;
  /** Goes up with every change made here. */
  version: number;
  /** What ends a line in the file. CodeMirror itself always uses "\n". */
  lineBreak: string;
  timer?: ReturnType<typeof setTimeout>;
  /** What another program wrote while there were changes here. */
  theirs?: FileText;
  /** Reading and writing one file never overlap; otherwise our own save could look foreign. */
  inTurn: ReturnType<typeof queue>;
}

const docs = new Map<string, Promise<Doc>>();
let shown: Doc | null = null;

// ---- The one editor, which shows one document at a time.

/** Marks a change that was read from the disk. */
const FromDisk = Annotation.define<boolean>();
const compare = new Compartment();

const common: Extension = [
  lineNumbers(),
  foldGutter(),
  highlightActiveLineGutter(),
  highlightActiveLine(),
  highlightSpecialChars(),
  highlightSelectionMatches(),
  history(),
  drawSelection(),
  dropCursor(),
  rectangularSelection(),
  crosshairCursor(),
  indentOnInput(),
  bracketMatching(),
  closeBrackets(),
  search(),
  EditorState.allowMultipleSelections.of(true),
  EditorView.contentAttributes.of({ "aria-label": "Text" }),
  keymap.of([
    ...closeBracketsKeymap,
    ...defaultKeymap,
    ...searchKeymap,
    ...historyKeymap,
    ...foldKeymap,
    // Escape, then Tab, leaves the editor; F6 does too.
    indentWithTab,
  ]),
  compare.of([]),
  look,
  EditorView.updateListener.of((update) => {
    const doc = shown;
    if (!doc) return;
    doc.state = update.state;
    if (update.docChanged && update.transactions.some((t) => t.docChanged && !t.annotation(FromDisk))) {
      changed(doc);
    }
    if (update.selectionSet || update.docChanged) placeChanged();
    if (update.viewportChanged || update.docChanged) parseSoon(update.docChanged ? 200 : 0);
  }),
  EditorView.domEventHandlers({
    blur: () => void (shown && save(shown.path).catch(fail)),
    scroll: () => placeChanged(),
  }),
];

/**
 * In a shadow root, because there CodeMirror adds its styles as a constructed sheet. In the page
 * itself it would add a `<style>` element, which our content policy blocks.
 */
export const host = document.createElement("div");
host.className = "h-full outline-none";
host.tabIndex = -1;
host.dataset.focus = "";
const root = host.attachShadow({ mode: "open" });
const view = new EditorView({ parent: root, root });
host.addEventListener("focus", () => root.activeElement ?? view.focus());

let focusLater = false;

export function focus() {
  // With the first file, the editor is loaded before its place on the page is.
  focusLater = !host.isConnected;
  view.focus();
}

/** Puts the editor into the page, where it was scrolled to before. */
export function attach(place: HTMLElement) {
  if (host.parentElement === place) return;
  place.append(host);
  if (shown) restoreScroll(shown);
  if (focusLater) focus();
}

let parsing: ReturnType<typeof setTimeout> | undefined;

/**
 * Parses as far as the text in view, in short steps while nobody types. CodeMirror takes seconds
 * for that after a jump in a large file, and until then parses in every key press too.
 */
function parseSoon(delay: number) {
  clearTimeout(parsing);
  const { state, viewport } = view;
  if (!state.facet(language) || syntaxTreeAvailable(state, viewport.to)) return;
  parsing = setTimeout(() => {
    if (ensureSyntaxTree(view.state, view.viewport.to, 20)) view.dispatch({});
    else parseSoon(10);
  }, delay);
}

/** For measurements. */
export const theView = view;

// ---- Reading

export async function show(path: string, at?: Line) {
  let doc: Doc;
  try {
    let loading = docs.get(path);
    if (!loading) {
      loading = load(path);
      docs.set(path, loading);
    }
    doc = await loading;
  } catch (error) {
    docs.delete(path);
    if (!useTabs.getState().open.includes(path)) return;
    setProblem(path, error instanceof Error ? error.message : String(error));
    return;
  }
  if (useTabs.getState().active !== path) return; // Another tab was chosen meanwhile.
  if (shown !== doc) {
    if (shown) savePlace();
    shown = doc;
    view.setState(doc.state);
    restoreScroll(doc);
    parseSoon(0);
  }
  if (at) {
    const line = doc.state.doc.line(Math.max(1, Math.min(at.line, doc.state.doc.lines)));
    const anchor = Math.min(line.to, line.from + (at.column ?? 1) - 1);
    view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: "center" }) });
  }
  showCursor();
}

/** Whether the scroll position is that of the document shown. It takes until the next frame. */
let settled = false;

function restoreScroll(doc: Doc) {
  const top = Math.min(useTabs.getState().places[doc.path]?.top ?? 0, doc.state.doc.length);
  settled = false;
  view.dispatch({ effects: EditorView.scrollIntoView(top, { y: "start", yMargin: 0 }) });
  view.requestMeasure({ read() {}, write: () => (settled = true) });
}

async function load(path: string): Promise<Doc> {
  const project = useApp.getState().project?.id ?? NaN;
  const [{ text, stamp }, highlighting] = await Promise.all([
    core.call({ cmd: "read_file", project, path }),
    languageOf(path),
  ]);
  const crlf = text.includes("\r\n") && !/(^|[^\r])\n|\r(?!\n)/.test(text);
  // A file that mixes line ends keeps every one of them: only "\n" counts as one here.
  const mixed = !crlf && text.includes("\r");
  const place = useTabs.getState().places[path];
  const extensions = [common, highlighting, mixed ? EditorState.lineSeparator.of("\n") : []];
  let state = EditorState.create({ doc: text, extensions });
  if (place) {
    const inside = (position: number) => Math.min(position, state.doc.length);
    const selection = { anchor: inside(place.anchor), head: inside(place.head) };
    state = state.update({ selection }).state;
  }
  setStatus(path, "saved");
  const lineBreak = crlf ? "\r\n" : "\n";
  return { path, project, state, stamp, version: 0, lineBreak, inTurn: queue() };
}

/** Changes a document, whether it is shown or not. */
function apply(doc: Doc, spec: TransactionSpec) {
  if (doc === shown) view.dispatch(spec);
  else doc.state = doc.state.update(spec).state;
}

/** Replaces only what differs, so that the cursor and the scroll position stay. */
function replaceText(doc: Doc, text: string) {
  const now = doc.state.doc.toString();
  const next = doc.lineBreak === "\n" ? text : text.replaceAll("\r\n", "\n");
  let from = 0;
  const shorter = Math.min(now.length, next.length);
  while (from < shorter && now.charCodeAt(from) === next.charCodeAt(from)) from++;
  let end = 0;
  while (
    end < shorter - from &&
    now.charCodeAt(now.length - 1 - end) === next.charCodeAt(next.length - 1 - end)
  ) {
    end++;
  }
  apply(doc, {
    changes: { from, to: now.length - end, insert: next.slice(from, next.length - end) },
    annotations: FromDisk.of(true),
  });
}

// ---- Writing

function changed(doc: Doc) {
  doc.version++;
  const status = useTabs.getState().status[doc.path];
  if (status === "conflict" || status === "gone") return; // Waits for the person's choice.
  setStatus(doc.path, "unsaved");
  clearTimeout(doc.timer);
  doc.timer = setTimeout(() => save(doc.path).catch(fail), AUTOSAVE);
}

/** Saves a file if it has changes. Reports a refusal, and does not throw. */
export async function save(path: string) {
  const doc = await docs.get(path)?.catch(() => undefined);
  if (!doc) return;
  clearTimeout(doc.timer);
  await doc.inTurn(async () => {
    if (useTabs.getState().status[doc.path] !== "unsaved") return;
    const { version } = doc;
    const text = doc.state.doc.sliceString(0, undefined, doc.lineBreak);
    try {
      const request = { project: doc.project, path: doc.path, text, stamp: doc.stamp };
      doc.stamp = await core.call({ cmd: "write_file", ...request });
      if (doc.version === version) setStatus(doc.path, "saved");
    } catch (error) {
      const code = error instanceof CoreError ? error.code : undefined;
      if (code === "conflict" || code === "not_found") await compareWithDisk(doc);
      else fail(error);
    }
  });
}

export async function saveAll() {
  await Promise.all([...docs.keys()].map(save));
}

// ---- Changes by other programs

export function filesChanged({ paths, everything }: FilesChanged) {
  for (const [path, loading] of docs) {
    if (!everything && !paths.includes(path)) continue;
    // A file that could not be loaded says so in its tab.
    loading.then((doc) => doc.inTurn(() => compareWithDisk(doc)).catch(fail), () => {});
  }
  // A tab that could not be shown may work now.
  const { active, status } = useTabs.getState();
  if (active !== null && status[active] === "closed" && (everything || paths.includes(active))) {
    show(active).catch(fail);
  }
}

/** Reads a file again. Runs in the document's turn. */
async function compareWithDisk(doc: Doc) {
  let disk: FileText;
  try {
    disk = await core.call({ cmd: "read_file", project: doc.project, path: doc.path });
  } catch (error) {
    if (!(error instanceof CoreError)) throw error;
    if (error.code === "not_found") setStatus(doc.path, "gone");
    else if (error.code !== "project_gone") setProblem(doc.path, error.message);
    return;
  }
  const status = useTabs.getState().status[doc.path];
  if (disk.stamp === doc.stamp) {
    // Someone undid their change, or a file that was gone is back as it was.
    if (status === "conflict" || status === "gone") {
      doc.theirs = undefined;
      endComparing(doc);
      setStatus(doc.path, "unsaved");
      changed(doc);
    }
    return;
  }
  if (status === "saved") {
    replaceText(doc, disk.text);
    doc.stamp = disk.stamp;
    return;
  }
  doc.theirs = disk;
  setStatus(doc.path, "conflict");
  if (useTabs.getState().comparing[doc.path]) await compareWith(doc.path, disk.text, "the disk");
}

// ---- What the person decides about a conflict

/** Writes the text here over what is on disk. Also brings back a file that is gone. */
export async function keepMine(path: string) {
  const doc = await docs.get(path);
  if (!doc) return;
  await doc.inTurn(async () => {
    if (useTabs.getState().status[path] === "gone") {
      const { project } = doc;
      await core.call({ cmd: "create_entry", project, path, kind: "file" });
      doc.theirs = await core.call({ cmd: "read_file", project, path });
    }
    if (doc.theirs) doc.stamp = doc.theirs.stamp;
    doc.theirs = undefined;
    endComparing(doc);
    setStatus(path, "unsaved");
  });
  await save(path);
}

export async function takeTheirs(path: string) {
  const doc = await docs.get(path);
  if (!doc?.theirs) return;
  endComparing(doc);
  replaceText(doc, doc.theirs.text);
  doc.stamp = doc.theirs.stamp;
  doc.theirs = undefined;
  setStatus(path, "saved");
}

export async function compareWithTheirs(path: string) {
  const doc = await docs.get(path);
  if (doc?.theirs) await compareWith(path, doc.theirs.text, "the disk");
}

export async function stopComparing(path: string) {
  const doc = await docs.get(path);
  if (doc) endComparing(doc);
}

/** Shows what differs from another version of a file: added lines marked, removed ones above. */
export async function compareWith(path: string, original: string, name: string) {
  const [doc, { unifiedMergeView }] = await Promise.all([docs.get(path), import("@codemirror/merge")]);
  if (!doc) return;
  const marks = unifiedMergeView({ original: original.replaceAll("\r\n", "\n"), mergeControls: false });
  apply(doc, { effects: compare.reconfigure(marks) });
  useTabs.setState(({ comparing }) => ({ comparing: { ...comparing, [path]: name } }));
}

function endComparing(doc: Doc) {
  const { [doc.path]: name, ...comparing } = useTabs.getState().comparing;
  if (!name) return;
  apply(doc, { effects: compare.reconfigure([]) });
  useTabs.setState({ comparing });
}

// ---- Tabs

export function drop(paths: string[]) {
  for (const path of paths) {
    const loading = docs.get(path);
    docs.delete(path);
    void loading?.then((doc) => {
      clearTimeout(doc.timer);
      if (shown === doc) hide();
    }, () => {});
  }
}

export function reset() {
  drop([...docs.keys()]);
  hide();
}

function hide() {
  shown = null;
  view.setState(EditorState.create({ extensions: common }));
}

export function move(rename: (path: string) => string) {
  const all = [...docs];
  docs.clear();
  for (const [path, loading] of all) {
    docs.set(rename(path), loading);
    void loading.then((doc) => (doc.path = rename(path)), () => {});
  }
}

export const find = () => openSearchPanel(view);
export const goToLine = () => gotoLine(view);

// ---- What the rest of the window sees

const setStatus = (path: string, status: Status) =>
  useTabs.setState((tabs) => {
    if (tabs.status[path] === status) return tabs;
    const { [path]: _, ...problems } = tabs.problems;
    return { status: { ...tabs.status, [path]: status }, problems };
  });

const setProblem = (path: string, problem: string) =>
  useTabs.setState(({ status, problems }) => ({
    status: { ...status, [path]: "closed" },
    problems: { ...problems, [path]: problem },
  }));

let timer: ReturnType<typeof setTimeout> | undefined;

/** The store hears of the cursor a little later, so that a key press does not wait for it. */
function placeChanged() {
  timer ??= setTimeout(() => {
    timer = undefined;
    savePlace();
    showCursor();
  }, 100);
}

/** Remembers the cursor and scroll position of the file shown. */
export function savePlace() {
  if (!shown || !settled || view.scrollDOM.clientHeight === 0) return;
  const { anchor, head } = view.state.selection.main;
  const place: Place = { anchor, head, top: view.lineBlockAtHeight(view.scrollDOM.scrollTop).from };
  const { path } = shown;
  useTabs.setState(({ places }) => ({ places: { ...places, [path]: place } }));
}

function showCursor() {
  if (!shown) return;
  const { head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  useTabs.setState({ cursor: { line: line.number, column: head - line.from + 1 } });
}
