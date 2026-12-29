import { expect, test, vi } from "vitest";
import { placesIn } from "./links";

vi.mock("../core", () => ({ core: { call: vi.fn() } }));

const found = (text: string) =>
  placesIn(text).map(({ path, at, start, end }) => [path, at?.line, at?.column, text.slice(start, end)]);

test("finds what could be a file, with the line and the column", () => {
  expect(found("src/app.ts:3:5 - error")).toEqual([["src/app.ts", 3, 5, "src/app.ts:3:5"]]);
  expect(found("src/app.ts(12,7): error TS2304")).toEqual([
    ["src/app.ts", 12, 7, "src/app.ts(12,7)"],
  ]);
  expect(found("  at total (/home/me/shop/src/a.ts:9)")).toEqual([
    ["/home/me/shop/src/a.ts", 9, 1, "/home/me/shop/src/a.ts:9"],
  ]);
  expect(found('Changed "./app/(shop)/[id]/page.tsx".')).toEqual([
    ["./app/(shop)/[id]/page.tsx", undefined, undefined, "./app/(shop)/[id]/page.tsx"],
  ]);
  expect(found("See README.md.")).toEqual([["README.md", undefined, undefined, "README.md"]]);
  expect(found("at C:\\shop\\src\\a.ts:9:2")).toEqual([
    ["C:\\shop\\src\\a.ts", 9, 2, "C:\\shop\\src\\a.ts:9:2"],
  ]);
  expect(found("file:///C:/shop/src/a.ts:9:2")).toEqual([
    ["///C:/shop/src/a.ts", 9, 2, "///C:/shop/src/a.ts:9:2"],
  ]);
  expect(found("three plain words, nothing more")).toEqual([]);
});

test("a very long line does not take long", () => {
  const start = performance.now();
  placesIn("(a".repeat(20_000) + "./".repeat(20_000));
  expect(performance.now() - start).toBeLessThan(500);
});
