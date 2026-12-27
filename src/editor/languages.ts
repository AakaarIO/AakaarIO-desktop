import type { Extension } from "@codemirror/state";

const javascript = (options: object) =>
  import("@codemirror/lang-javascript").then((module) => module.javascript(options));

const LANGUAGES: [endings: RegExp, load: () => Promise<Extension>][] = [
  [/\.[cm]?ts$/, () => javascript({ typescript: true })],
  [/\.tsx$/, () => javascript({ typescript: true, jsx: true })],
  [/\.([cm]?js|jsx)$/, () => javascript({ jsx: true })],
  [/\.html?$/, () => import("@codemirror/lang-html").then((module) => module.html())],
  [/\.css$/, () => import("@codemirror/lang-css").then((module) => module.css())],
  [/\.(json|jsonc|webmanifest)$/, () => import("@codemirror/lang-json").then((module) => module.json())],
  [/\.(md|markdown)$/, () => import("@codemirror/lang-markdown").then((module) => module.markdown())],
  [/\.pyi?$/, () => import("@codemirror/lang-python").then((module) => module.python())],
];

/** Loads the highlighting for a file. Nothing, if its language is not one of ours. */
export const languageOf = (path: string): Promise<Extension> =>
  LANGUAGES.find(([endings]) => endings.test(path.toLowerCase()))?.[1]() ?? Promise.resolve([]);
