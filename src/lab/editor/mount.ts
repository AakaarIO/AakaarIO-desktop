import "./idle"; // First: CodeMirror looks for the function when it loads.
import { javascript } from "@codemirror/lang-javascript";
import type { Extension } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, basicSetup, minimalSetup } from "codemirror";

const layout = EditorView.theme({
  "&": { height: "100%", fontSize: "13px" },
  ".cm-scroller": { overflow: "auto", fontFamily: '"Geist Mono Variable", monospace' },
  // CodeMirror underlines mistakes with a `data:` image, which our CSP blocks.
  ".cm-lintRange-error": {
    backgroundImage: "none",
    textDecoration: "underline wavy #e06c75",
    textUnderlineOffset: "3px",
  },
});

const language = javascript({ typescript: true });
export const setups = {
  full: [basicSetup, language],
  "no language": [basicSetup],
  "minimal, with language": [minimalSetup, language],
  minimal: [minimalSetup],
};

/**
 * Opens an editor in its own shadow root. There CodeMirror adds its styles as a constructed
 * sheet; in the page itself it would add a `<style>` element, which our CSP blocks.
 */
export function mount(host: HTMLElement, doc: string, extensions: Extension = setups.full) {
  const box = host.appendChild(document.createElement("div"));
  box.className = "h-full";
  const root = box.attachShadow({ mode: "open" });
  const view = new EditorView({
    parent: root,
    root,
    doc,
    extensions: [extensions, oneDark, layout],
  });
  return {
    view,
    root,
    close() {
      view.destroy();
      box.remove();
    },
  };
}
