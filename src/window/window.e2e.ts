import { existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import pkg from "../../package.json" with { type: "json" };
import { expect, openProject, runAction, test } from "../testing/serve";

test("the start screen shows the version and where the data is", async ({ page, core }) => {
  await page.goto(core.url);
  await expect(page.getByTestId("version")).toHaveText(pkg.version);
  await expect(page.getByTestId("data dir")).toHaveText(core.data);
});

test("says so when the token is wrong", async ({ page, core }) => {
  await page.goto(core.url.replace(/\.\w+$/, ".wrong"));
  await expect(page.getByRole("alert")).toContainText("aakaar serve");
});

test("opens a project, creates, renames and deletes without a mouse", async ({ page, core }) => {
  await page.goto(core.url);
  await openProject(page, core.root);
  const row = (name: string) => page.getByRole("treeitem", { name, exact: true });
  await expect(row("node_modules")).toHaveClass(/opacity-50/);

  await page.keyboard.press("Control+Shift+E");
  await expect(page.getByRole("tree")).toBeFocused();
  for (const key of ["Home", "ArrowDown", "ArrowRight"]) await page.keyboard.press(key);
  await expect(row("ui")).toBeVisible();
  for (const key of ["ArrowRight", "ArrowRight"]) await page.keyboard.press(key);
  await expect(row("button.tsx")).toBeVisible();

  await page.keyboard.press("Control+N");
  await page.keyboard.type("button.tsx");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("already exists");
  await page.keyboard.press("Control+A");
  await page.keyboard.type("card.tsx");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Name of the new file")).toHaveCount(0);
  await expect(row("card.tsx")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "card.tsx" })).toBeVisible();
  await expect(page.getByLabel("Text")).toBeFocused(); // Ready to type.
  await page.keyboard.press("Control+Shift+E");
  expect(existsSync(join(core.root, "src/ui/card.tsx"))).toBe(true);

  await page.keyboard.press("F2");
  await page.keyboard.type("panel"); // The ending is not selected, so it stays.
  await page.keyboard.press("Enter");
  await expect(row("panel.tsx")).toBeVisible();
  await expect(row("card.tsx")).toHaveCount(0);
  expect(existsSync(join(core.root, "src/ui/panel.tsx"))).toBe(true);

  await page.keyboard.press("Delete");
  await expect(row("panel.tsx")).toHaveCount(0);
  await expect(page.getByRole("status")).toContainText("trash");
  expect(existsSync(join(core.home, "share/Trash/files/panel.tsx"))).toBe(true);
});

test("the menu of a file works with the mouse and the keyboard", async ({ page, core }) => {
  await page.goto(core.url);
  await openProject(page, core.root);
  const file = page.getByRole("treeitem", { name: "package.json" });
  await file.click({ button: "right" });
  await expect(page.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByRole("tree")).toBeFocused();
  await file.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await expect(page.getByLabel("New name for package.json")).toBeFocused();
});

test("the tree follows other programs", async ({ page, core }) => {
  await page.goto(core.url);
  await openProject(page, core.root);
  const row = (name: string) => page.getByRole("treeitem", { name, exact: true });
  await row("src").click();
  await expect(row("app.ts")).toBeVisible();
  core.write({ "src/made-elsewhere.ts": "" });
  await expect(row("made-elsewhere.ts")).toBeVisible();
  renameSync(join(core.root, "src/app.ts"), join(core.root, "main.ts"));
  await expect(row("main.ts")).toBeVisible();
  await expect(row("app.ts")).toHaveCount(0);
});

test("every action is in the palette, and typing its title runs it", async ({ page, core }) => {
  await page.goto(core.url);
  await openProject(page, core.root);
  await page.keyboard.press("Control+Shift+P");
  const options = page.getByRole("option");
  await expect(options.first()).toBeVisible();
  const shown = await options.evaluateAll((all) => all.map((one) => one.firstChild!.textContent));
  // The registry of the running page, from the development server.
  const registry = await page.evaluate(async (module) => {
    const { actions } = (await import(module)) as { actions: { title: string }[] };
    return actions.map(({ title }) => title);
  }, "/src/actions.ts");
  expect(shown.sort()).toEqual(registry.sort());
  await page.keyboard.press("Escape");

  await runAction(page, "terminal");
  await expect(page.getByRole("region", { name: "Terminal" })).toBeFocused();
  await runAction(page, "search in");
  await expect(page.getByRole("region", { name: "Search" })).toBeFocused();
  await runAction(page, "left panel");
  await expect(page.getByRole("region", { name: "Search" })).toHaveCount(0);
});

test("keys reach every part of the window", async ({ page, core }) => {
  await page.goto(core.url);
  await openProject(page, core.root);
  const here = () =>
    page.evaluate(() => document.activeElement?.closest<HTMLElement>("[data-area]")?.dataset.area);
  await page.keyboard.press("Control+J");
  await expect.poll(here).toBe("terminal");
  await page.keyboard.press("Control+Shift+E");
  await expect.poll(here).toBe("files");
  for (const area of ["editor", "terminal", "status", "files"]) {
    await page.keyboard.press("F6");
    expect(await here()).toBe(area);
  }
});

test("a project comes back the way it was left", async ({ page, core }) => {
  await page.goto(core.url);
  await openProject(page, core.root);
  await page.getByRole("treeitem", { name: "src" }).click();
  const width = page.getByRole("separator", { name: "Width of the left panel" });
  await width.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
  await expect(width).toHaveAttribute("aria-valuenow", "308");
  await page.keyboard.press("Control+J");
  await runAction(page, "close the project");
  await page.getByRole("button", { name: "shop" }).click();
  await expect(page.getByRole("treeitem", { name: "app.ts" })).toBeVisible();
  await expect(width).toHaveAttribute("aria-valuenow", "308");
  await expect(page.getByRole("region", { name: "Terminal" })).toBeVisible();
});

test("a recent project that is gone is reported, not hidden", async ({ page, core }) => {
  await page.goto(core.url);
  await openProject(page, core.root);
  await runAction(page, "close the project");
  renameSync(core.root, `${core.root}-moved`);
  await page.reload();
  const recent = page.getByRole("button", { name: "shop" });
  await expect(recent).toContainText("not found");
  await recent.click();
  await expect(page.getByRole("alert")).toContainText("does not exist");
});
