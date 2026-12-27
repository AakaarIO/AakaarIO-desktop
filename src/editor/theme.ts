import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

const theme = EditorView.theme(
  {
    "&": { height: "100%", fontSize: "13px", color: "var(--c-ink)", backgroundColor: "var(--c-bg)" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { overflow: "auto", fontFamily: "var(--font-mono)", lineHeight: "1.5" },
    ".cm-content": { caretColor: "var(--c-accent)" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--c-accent)" },
    ".cm-gutters": { backgroundColor: "var(--c-bg)", color: "#5c5c66", border: "none" },
    ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "rgba(255, 255, 255, 0.04)" },
    ".cm-activeLineGutter": { color: "var(--c-ink)" },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground":
      { backgroundColor: "rgba(255, 107, 0, 0.28)" },
    ".cm-selectionMatch": { backgroundColor: "rgba(255, 255, 255, 0.1)" },
    ".cm-searchMatch": { backgroundColor: "rgba(255, 107, 0, 0.3)" },
    ".cm-searchMatch-selected": { backgroundColor: "rgba(255, 107, 0, 0.6)" },
    "&.cm-focused .cm-matchingBracket": {
      backgroundColor: "rgba(255, 255, 255, 0.14)",
      color: "inherit",
    },
    "&.cm-focused .cm-nonmatchingBracket": { color: "var(--c-danger)", background: "none" },
    ".cm-foldPlaceholder": { backgroundColor: "var(--c-line)", border: "none", color: "inherit" },
    ".cm-panels": {
      backgroundColor: "var(--c-surface)",
      color: "var(--c-ink)",
      fontFamily: "var(--font-body)",
    },
    ".cm-panels.cm-panels-bottom": { borderTop: "1px solid var(--c-line)" },
    ".cm-textfield": {
      backgroundColor: "var(--c-bg)",
      border: "1px solid var(--c-line-strong)",
      borderRadius: "var(--radius-xs)",
    },
    ".cm-button": {
      background: "var(--c-line)",
      border: "1px solid var(--c-line-strong)",
      borderRadius: "var(--radius-xs)",
    },
    ".cm-changedLine": { backgroundColor: "rgba(61, 220, 151, 0.1)" },
    ".cm-changedText": { background: "rgba(61, 220, 151, 0.24)" },
    ".cm-deletedChunk": { backgroundColor: "rgba(255, 99, 105, 0.12)" },
    ".cm-deletedChunk .cm-deletedText": { background: "rgba(255, 99, 105, 0.3)" },
  },
  { dark: true },
);

// Few colours on purpose: neighbours of one colour need no elements of their own.
const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], color: "#c792ea" },
  { tag: [tags.string, tags.regexp, tags.special(tags.string)], color: "#a5d6a7" },
  { tag: [tags.comment, tags.meta], color: "#7d7d88" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.color], color: "#f0a36b" },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.tagName], color: "#6fd3c0" },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.heading],
    color: "#82aaff",
  },
  { tag: [tags.attributeName, tags.definition(tags.propertyName)], color: "#e8c15a" },
  { tag: tags.link, color: "#82aaff", textDecoration: "underline" },
  { tag: tags.strong, fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.invalid, color: "#ff6369" },
]);

export const look = [theme, syntaxHighlighting(colors)];
