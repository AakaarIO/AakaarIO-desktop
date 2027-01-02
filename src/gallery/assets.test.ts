import { expect, test, vi } from "vitest";
import { excerpt } from "./assets";

vi.mock("../core", () => ({ core: { call: vi.fn() } }));

test("a card shows the component, not what it imports", () => {
  const source =
    'import { useState } from "react";\nimport x from "y";\n\nexport default function Tab() {\n  return null;\n}\n';
  expect(excerpt(source, 2)).toBe("export default function Tab() {\n  return null;");
});
