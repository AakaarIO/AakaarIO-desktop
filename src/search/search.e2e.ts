import type { Page } from "@playwright/test";
import { expect, openProject, runAction, test } from "../testing/serve";

const tab = (page: Page, name: string | RegExp) => page.getByRole("tab", { name });
const result = (page: Page, name: string | RegExp) => page.getByRole("option", { name });
const cursor = (page: Page) => page.getByTestId("cursor");

test("finds a file by a part of its name", async ({ page, core }) => {
  core.write({ "src/ui/button.tsx": "a", "src/ui/card.tsx": "b", "node_modules/x/button.js": "c" });
  await page.goto(core.url);
  await openProject(page, core.root);
  await page.keyboard.press("Control+P");
  await expect(page.getByText("Type a part of the name")).toBeVisible();
  await page.keyboard.type("uibut");
  await expect(result(page, "button.tsx")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("option")).toHaveCount(1); // Not the ignored one.
  await page.keyboard.press("Enter");
  await expect(tab(page, "button.tsx")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Text")).toBeFocused();

  // A new file is found too, and the other open tabs come without typing.
  core.write({ "src/new-button.tsx": "d" });
  await page.keyboard.press("Control+P");
  await expect(async () => {
    await page.getByRole("combobox").fill("new");
    await page.getByRole("combobox").fill("newbut");
    await expect(result(page, "new-button.tsx")).toBeVisible({ timeout: 300 });
  }).toPass();
  await page.keyboard.press("Enter");
  await expect(tab(page, "new-button.tsx")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Control+P");
  await expect(page.getByRole("option")).toHaveText(["button.tsxsrc/ui"]);
  await page.keyboard.press("Enter");
  await expect(tab(page, /^button.tsx/)).toHaveAttribute("aria-selected", "true");
});

test("searches in files and opens a match, without a mouse", async ({ page, core }) => {
  core.write({
    "src/cart.ts": "const one = 1;\n  let cart = one;\n// a cartoon\n",
    "docs/notes.md": "The Cart\n",
    "node_modules/x/cart.js": "cart",
  });
  await page.goto(core.url);
  await openProject(page, core.root);
  await page.keyboard.press("Control+Shift+F");
  await expect(page.getByLabel("Search for")).toBeFocused();
  await page.keyboard.type("cart");
  await expect(page.getByRole("status")).toHaveText("3 lines in 2 files");
  await expect(page.locator("mark")).toHaveText(["Cart", "cart", "cart"]);
  await page.keyboard.press("ArrowDown");
  await expect(result(page, "Line 1: The Cart")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(tab(page, "cart.ts")).toHaveAttribute("aria-selected", "true");
  await expect(cursor(page)).toHaveText("Ln 2, Col 7");
  await expect(page.getByLabel("Text")).toBeFocused();
});

test("follows the options, and says what is wrong", async ({ page, core }) => {
  core.write({ "a.ts": "cart\nCart(1)\ncartoon\n", "b.md": "cart\n" });
  await page.goto(core.url);
  await openProject(page, core.root);
  await runAction(page, "search in files");
  const status = page.getByRole("status");
  await page.getByLabel("Search for").fill("cart");
  await expect(status).toHaveText("4 lines in 2 files");
  await page.getByLabel("Match whole words").click();
  await expect(status).toHaveText("3 lines in 2 files");
  await page.getByLabel("Match upper and lower case").click();
  await expect(status).toHaveText("2 lines in 2 files");
  await page.getByLabel("Files to exclude").fill("*.md");
  await expect(status).toHaveText("1 line in 1 file");
  await page.getByLabel("Match whole words").click();
  await page.getByLabel("Use a regular expression").click();
  await page.getByLabel("Search for").fill("^c.*n$");
  await expect(page.locator("mark")).toHaveText(["cartoon"]);
  await page.getByLabel("Search for").fill("c(");
  await expect(page.getByRole("alert")).toContainText("unclosed group");
  await expect(page.getByRole("option")).toHaveCount(0);
  await page.getByLabel("Search for").fill("nowhere");
  await expect(status).toHaveText("Nothing found.");
});

test("a long list of results is capped and says so", async ({ page, core }) => {
  core.write({ "many.txt": "needle\n".repeat(6000), "z.txt": "needle\n" });
  await page.goto(core.url);
  await openProject(page, core.root);
  await page.keyboard.press("Control+Shift+F");
  await page.keyboard.type("needle");
  await expect(page.getByRole("status")).toContainText("The first 5000 lines. There are more");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await expect(page.locator("[role=option][aria-selected=true]")).toHaveAttribute("id", "result-5000");
  expect(await page.getByRole("option").count()).toBeLessThan(100); // Only what is in view.
  // Another panel and back: the search is still there.
  await page.keyboard.press("Control+Shift+E");
  await page.keyboard.press("Control+Shift+F");
  await expect(page.getByLabel("Search for")).toHaveValue("needle");
  await expect(page.getByRole("status")).toContainText("The first 5000 lines");
});
