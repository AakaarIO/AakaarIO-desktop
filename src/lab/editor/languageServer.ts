import { javascript } from "@codemirror/lang-javascript";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { LSPClient, languageServerExtensions, type Transport } from "@codemirror/lsp-client";
import { look } from "../../editor/theme";
import { lab } from "../client";
import { sleep } from "../terminal/measure";

const code = `/** Adds two numbers. */
function add(a: number, b: number) {
  return a + b;
}

const total: string = add(1, 2);
console.log(total);
`;

/** A file checked by the language server that the core starts in `folder`. */
export async function showLanguageServer(host: HTMLElement, folder: string) {
  const server = await connect(folder);
  const client = new LSPClient({
    rootUri: `file://${folder}`,
    extensions: languageServerExtensions(),
  }).connect(server.transport);
  const started = performance.now();
  const editor = mount(host, client.plugin(`file://${folder}/demo.ts`, "typescript"));
  const { view, root } = editor;

  /** Moves the pointer over the first `word` after `from` and waits for the tooltip. */
  async function hover(word: string, tooltip: string) {
    const at = view.coordsAtPos(view.state.doc.toString().indexOf(word) + 1)!;
    const where = { clientX: at.left + 1, clientY: (at.top + at.bottom) / 2, bubbles: true };
    const start = performance.now();
    const target = root.elementFromPoint(where.clientX, where.clientY) ?? view.contentDOM;
    target.dispatchEvent(new MouseEvent("mousemove", where));
    const element = await until(() => root.querySelector(tooltip));
    return { text: element.textContent, ms: Math.round(performance.now() - start) };
  }

  async function tryIt() {
    await until(() => root.querySelector(".cm-lintRange-error"));
    const first_diagnostic_ms = Math.round(performance.now() - started);
    const diagnostic = await hover("total: string", ".cm-tooltip-lint");

    // Fix the mistake, then bring it back, to time a normal edit.
    const at = code.indexOf("string");
    let start = performance.now();
    view.dispatch({ changes: { from: at, to: at + 6, insert: "number" } });
    await until(() => !root.querySelector(".cm-lintRange-error"));
    const cleared_after_edit_ms = Math.round(performance.now() - start);
    view.dispatch({ changes: { from: at, to: at + 6, insert: "string" } });
    await until(() => root.querySelector(".cm-lintRange-error"));

    return {
      server: client.serverCapabilities ? "ready" : "not ready",
      first_diagnostic_ms,
      diagnostic: diagnostic.text,
      cleared_after_edit_ms,
      hover: await hover("add(1", ".cm-lsp-hover-tooltip"),
    };
  }

  return {
    tryIt,
    close() {
      client.disconnect();
      editor.close();
      server.stop();
    },
  };
}

function mount(host: HTMLElement, plugin: Extension) {
  const root = host.attachShadow({ mode: "open" });
  // CodeMirror underlines mistakes with a `data:` image, which our CSP blocks.
  const underline = EditorView.theme({
    ".cm-lintRange-error": {
      backgroundImage: "none",
      textDecoration: "underline wavy #e06c75",
      textUnderlineOffset: "3px",
    },
  });
  const extensions = [javascript({ typescript: true }), look, underline, plugin];
  const view = new EditorView({ parent: root, root, doc: code, extensions });
  return { view, root, close: () => view.destroy() };
}

async function connect(root: string) {
  const handlers = new Set<(message: string) => void>();
  const server = await lab.subscribe({ stream: "lsp", root }, (message) => {
    for (const handler of handlers) handler(message);
  });
  const transport: Transport = {
    send: (message) => void server.write(message),
    subscribe: (handler) => void handlers.add(handler),
    unsubscribe: (handler) => void handlers.delete(handler),
  };
  return { transport, stop: server.stop };
}

async function until<T>(test: () => T, limit = 20_000): Promise<NonNullable<T>> {
  for (const end = performance.now() + limit; performance.now() < end; await sleep(10)) {
    const value = test();
    if (value) return value;
  }
  throw new Error(`gave up waiting for ${test}`);
}
