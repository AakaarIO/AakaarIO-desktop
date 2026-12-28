import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { core } from "../core";
import type { Subscription } from "../core/client";
import { fail } from "../store";
import { linkFiles } from "./links";
import { closeTerminal, useTerminals } from "./terminals";

interface Session {
  term: Terminal;
  fit: FitAddon;
  /** On the page only while its tab is the active one. */
  box: HTMLElement;
  shell?: Promise<Subscription>;
}

const sessions = new Map<number, Session>();

// A tab that is gone ends what was behind it.
useTerminals.subscribe(({ open }) => {
  for (const [id, { term, shell }] of sessions) {
    if (open.some((terminal) => terminal.id === id)) continue;
    sessions.delete(id);
    shell?.then((shell) => shell.stop(), () => {});
    term.dispose();
  }
});

/** Puts a terminal on the page and starts its shell if it is new. Returns how to take it away. */
export function show(id: number, host: HTMLElement) {
  const { project } = useTerminals.getState().open.find((terminal) => terminal.id === id)!;
  const session = sessions.get(id) ?? create();
  sessions.set(id, session);
  const { term, fit, box } = session;
  host.append(box);
  if (!term.element) {
    term.open(box);
    term.textarea!.dataset.focus = "";
    adoptStyles(term);
    drawLastTwice(term);
    linkFiles(term, project);
  }
  // Only for the one on the page: a browser allows a few such canvases, not one per terminal.
  const gpu = drawWithGpu(term);
  fit.fit();
  // Now that the size is known: a shell does not like to be resized under its first prompt.
  session.shell ??= start(id, project, term);
  const observer = new ResizeObserver(() => fit.fit());
  observer.observe(host);
  const panel = host.closest<HTMLElement>("[data-area]")!;
  if (panel.contains(document.activeElement)) term.focus();
  return () => {
    observer.disconnect();
    // The panel keeps the keyboard for the terminal that comes next.
    if (box.contains(document.activeElement)) panel.focus();
    gpu?.dispose();
    box.remove();
  };
}

export const termOf = (id: number) => sessions.get(id)?.term;

function create(): Session {
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => css.getPropertyValue(`--c-${name}`).trim();
  const term = new Terminal({
    fontFamily: "Geist Mono Variable",
    fontSize: 13,
    scrollback: 5000,
    theme: {
      background: color("bg"),
      foreground: color("ink"),
      cursor: color("accent"),
      cursorAccent: color("accent-ink"),
      selectionBackground: color("line-strong"),
    },
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  const box = document.createElement("div");
  box.className = "h-full";
  return { term, fit, box };
}

function start(id: number, project: number, term: Terminal) {
  const { cols, rows } = term;
  let typed = false;
  let ended = false;
  const onEnd = () => {
    // Someone who typed `exit` is done. A shell that ends on its own may have said why.
    if (typed) return closeTerminal(id);
    ended = true;
    term.write("\r\n[The shell has ended. Press a key to close.]");
  };
  const shell = core.subscribe({ stream: "terminal", project, cols, rows }, (output) => {
    const bytes = output.byteLength;
    if (bytes === 0) return term.write("", onEnd);
    term.write(new Uint8Array(output), () => {
      // The core reads on when it knows that this much is on the screen.
      const drawn = (shell: Subscription) => core.call({ cmd: "ack_terminal", id: shell.id, bytes });
      shell.then(drawn).catch(() => {});
    });
  });
  shell.catch((error) => {
    fail(error);
    closeTerminal(id);
  });
  term.onKey(() => {
    typed = true;
    if (ended) closeTerminal(id);
  });
  term.onData((data) => {
    if (!ended) shell.then((shell) => shell.write(data)).catch(() => {});
  });
  term.onResize((size) => {
    const resize = ({ id }: Subscription) => core.call({ cmd: "resize_terminal", id, ...size });
    if (!ended) shell.then(resize).catch(() => {});
  });
  return shell;
}

/** Many times faster than xterm's own way of drawing, which takes over if there is no WebGL. */
function drawWithGpu(term: Terminal) {
  const gpu = new WebglAddon();
  gpu.onContextLoss(() => gpu.dispose());
  try {
    term.loadAddon(gpu);
    return gpu;
  } catch {
    gpu.dispose();
  }
}

/**
 * Without DMA-BUF, which people switch off for NVIDIA cards, WebKit shows a canvas one picture late:
 * a letter would appear only with the next one. So the last picture is drawn once more.
 */
function drawLastTwice(term: Terminal) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiting = false; // There is output that has not been drawn at all.
  let repeating = false;
  const repeat = () => {
    if (!term.element?.isConnected) return;
    repeating = !waiting;
    term.refresh(0, term.rows - 1);
  };
  term.onWriteParsed(() => {
    waiting = true;
    repeating = false;
  });
  term.onRender(() => {
    clearTimeout(timer);
    if (!repeating) timer = setTimeout(repeat, 40); // Not between two frames.
    waiting = false;
    repeating = false;
  });
}

/**
 * xterm puts some of its rules in style elements, which the app's security policy ignores. Rules
 * added by code are allowed.
 */
function adoptStyles(term: Terminal) {
  const screen = term.element!.querySelector(".xterm-screen")!;
  const sheet = new CSSStyleSheet();
  document.adoptedStyleSheets.push(sheet);
  const observer = new MutationObserver(() => adopt());
  const adopt = () => {
    const styles = [...screen.querySelectorAll("style")];
    for (const style of styles) observer.observe(style, { childList: true });
    sheet.replaceSync(styles.map((style) => style.textContent).join("\n"));
  };
  observer.observe(screen, { childList: true });
  adopt();
  term.loadAddon({
    activate() {},
    dispose() {
      observer.disconnect();
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((one) => one !== sheet);
    },
  });
}
