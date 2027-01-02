import type { CSSProperties } from "react";

/** What the website's styles expect from the page around them (UI-Server/app/app-ui.css). */
export const THEME = {
  "--app-bg": "#0b0b0c",
  "--app-surface": "#141416",
  "--app-surface-2": "#101012",
  "--app-fill-hover": "rgba(255, 255, 255, 0.06)",
  "--app-ink": "#ececee",
  "--app-ink-strong": "#ffffff",
  "--app-muted": "#a3a3ab",
  "--app-subtle": "#7d7d86",
  "--app-line": "rgba(255, 255, 255, 0.08)",
  "--app-line-strong": "rgba(255, 255, 255, 0.14)",
  "--app-line-focus": "rgba(255, 255, 255, 0.26)",
  "--app-root-zoom": "0.85",
  "--font-geist": '"Geist Variable"',
  "--font-geist-mono": '"Geist Mono Variable"',
  "--side-w": "280px",
} as CSSProperties;
