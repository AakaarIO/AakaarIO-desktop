import type { IBufferCellPosition, ILink, Terminal } from "@xterm/xterm";
import { core } from "../core";
import { type Line, openFile } from "../editor/tabs";
import { fail } from "../store";

interface NamedPlace {
  path: string;
  at?: Line;
  /** Where it is in the text, with the line and the column. */
  start: number;
  end: number;
}

// Folders may be called "(shop)" or "[id]", as in Next.js, but a path in brackets ends before the
// closing one. On Windows it can start with a drive. After it comes ":3:5" or, from TypeScript, "(3,5)".
const PLACE =
  /((?:\/*\b[A-Za-z]:(?=[\\/]))?(?:\([\w.-]+\)\/|[^\s"'`<>|:(),;*?])+)(?::(\d+)(?::(\d+))?|\((\d+),(\d+)\))?/g;

/** Everything in a line that could name a file. The core knows which ones do. */
export function placesIn(text: string): NamedPlace[] {
  const places: NamedPlace[] = [];
  for (const { 0: all, 1: path = "", 2: a, 3: b, 4: c, 5: d, index: start } of text.matchAll(PLACE)) {
    let trimmed = path.length; // A full stop after a path is not part of it.
    while (path[trimmed - 1] === "." || path[trimmed - 1] === "/") trimmed--;
    const file = path.slice(0, trimmed);
    if (!/[./]/.test(file)) continue;
    const line = Number(a ?? c);
    const at = line ? { line, column: Number(b ?? d ?? 1) } : undefined;
    places.push({ path: file, at, start, end: start + (at ? all.length : trimmed) });
  }
  return places;
}

/** Makes the names of the project's files in the output open them. */
export function linkFiles(term: Terminal, project: number) {
  term.registerLinkProvider({
    provideLinks(row, callback) {
      const { text, cells } = lineAt(term, row - 1);
      const places = placesIn(text).slice(0, 50);
      if (places.length === 0) return callback(undefined);
      const paths = places.map(({ path }) => path);
      const toLink = (path: string | null, i: number): ILink[] => {
        const { at, start, end } = places[i]!;
        if (path === null) return [];
        return [
          {
            text: text.slice(start, end),
            range: { start: cells[start]!, end: cells[end - 1]! },
            activate() {
              // The end of selecting text is not a click.
              if (!term.hasSelection()) openFile(path, at).catch(fail);
            },
          },
        ];
      };
      core.call({ cmd: "named_files", project, paths }).then(
        (files) => callback(files.flatMap(toLink)),
        () => callback(undefined),
      );
    },
  });
}

/** Rows above and below that are looked at. The output can be one line of a megabyte. */
const FAR = 10;

/** The text of the line that a row belongs to, and the cell of each character. */
function lineAt(term: Terminal, row: number) {
  const { active } = term.buffer;
  let first = row;
  while (first > row - FAR && active.getLine(first)?.isWrapped) first--;
  let text = "";
  const cells: IBufferCellPosition[] = [];
  for (let y = first; y <= row + FAR; y++) {
    const line = active.getLine(y);
    if (!line || (y > first && !line.isWrapped)) break;
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x)!;
      if (cell.getWidth() === 0) continue; // The second half of a wide character.
      const characters = cell.getChars() || " ";
      text += characters;
      for (let i = 0; i < characters.length; i++) cells.push({ x: x + 1, y: y + 1 });
    }
  }
  return { text, cells };
}
