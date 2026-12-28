import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { type Core, expect, openProject, runAction, test } from "../testing/serve";

const text = (page: Page) => page.locator(".cm-content");
const tab = (page: Page, name: string | RegExp) => page.getByRole("tab", { name });
const onDisk = (core: Core, path: string) => () => readFileSync(join(core.root, path), "utf8");

/** Opens a project and a file at its top level. */
async function open(page: Page, core: Core, name: string) {
  await page.goto(core.url);
  await openProject(page, core.root);
  await page.getByRole("treeitem", { name, exact: true }).click();
  await expect(text(page)).toBeFocused();
}

test("opens a file, and saves by itself after a pause", async ({ page, core }) => {
  core.write({ "a.ts": "const a = 1;\n" });
  await open(page, core, "a.ts");
  await expect(text(page)).toContainText("const a = 1;");
  await expect(text(page).locator("span").first()).toBeVisible(); // Highlighted.
  await page.keyboard.type("// new\n");
  await expect(tab(page, "a.ts, not saved yet")).toBeVisible();
  expect(onDisk(core, "a.ts")()).toBe("const a = 1;\n");
  await expect.poll(onDisk(core, "a.ts")).toBe("// new\nconst a = 1;\n");
  await expect(tab(page, /^a.ts$/)).toBeVisible();
});

test("saves at once on the key, and when another part takes over", async ({ page, core }) => {
  core.write({ "a.txt": "" });
  await open(page, core, "a.txt");
  await page.keyboard.type("one");
  await page.keyboard.press("Control+S");
  await expect.poll(onDisk(core, "a.txt"), { timeout: 700 }).toBe("one");
  await page.keyboard.type(" two");
  await page.keyboard.press("F6");
  await expect.poll(onDisk(core, "a.txt"), { timeout: 700 }).toBe("one two");
});

test("keeps the line ends of a file", async ({ page, core }) => {
  core.write({ "crlf.txt": "one\r\ntwo\r\n", "mixed.txt": "one\r\ntwo\nthree\r" });
  await open(page, core, "crlf.txt");
  await page.keyboard.type("zero\n");
  await expect.poll(onDisk(core, "crlf.txt")).toBe("zero\r\none\r\ntwo\r\n");
  await page.getByRole("treeitem", { name: "mixed.txt" }).click();
  await expect(text(page)).toContainText("three");
  await page.keyboard.type("0");
  await expect.poll(onDisk(core, "mixed.txt")).toBe("0one\r\ntwo\nthree\r");
});

test("a change on disk appears if there are none here", async ({ page, core }) => {
  core.write({ "a.txt": "first\nsecond\n" });
  await open(page, core, "a.txt");
  await page.keyboard.press("Control+End");
  core.write({ "a.txt": "first, longer\nsecond\n" });
  await expect(text(page)).toContainText("first, longer");
  await expect(tab(page, /^a.txt$/)).toBeVisible();
  // The cursor is still at the end.
  await page.keyboard.type("third");
  await expect.poll(onDisk(core, "a.txt")).toBe("first, longer\nsecond\nthird");
});

test("a change on disk asks if there are some here", async ({ page, core }) => {
  core.write({ "a.txt": "one\n" });
  await open(page, core, "a.txt");
  const conflict = async (theirs: string) => {
    await page.keyboard.type("mine ");
    core.write({ "a.txt": theirs });
    await expect(page.getByRole("status")).toContainText("Another program changed this file");
  };

  await conflict("theirs\n");
  await page.waitForTimeout(1500); // Longer than saving waits: nothing may be written over.
  expect(onDisk(core, "a.txt")()).toBe("theirs\n");
  await page.getByRole("button", { name: "Compare with the version on disk" }).click();
  await expect(page.locator(".cm-deletedChunk")).toContainText("theirs");
  await expect(page.locator(".cm-changedLine")).toContainText("mine one");
  await page.getByRole("button", { name: "Keep my version" }).click();
  await expect.poll(onDisk(core, "a.txt")).toBe("mine one\n");
  await expect(page.locator(".cm-deletedChunk")).toHaveCount(0);
  await expect(tab(page, /^a.txt$/)).toBeVisible();

  await text(page).click();
  await conflict("theirs again\n");
  await runAction(page, "take the version");
  await expect(text(page)).toHaveText("theirs again");
  await expect(tab(page, /^a.txt$/)).toBeVisible();
  expect(onDisk(core, "a.txt")()).toBe("theirs again\n");
});

test("closing does not lose changes without saying so", async ({ page, core }) => {
  core.write({ "a.txt": "one\n" });
  await open(page, core, "a.txt");
  await page.keyboard.type("mine ");
  core.write({ "a.txt": "theirs\n" });
  await expect(page.getByRole("status")).toContainText("Another program changed this file");
  await runAction(page, "close the project");
  await expect(page.getByRole("alert")).toContainText("Not saved: a.txt. Close again");
  await page.keyboard.press("Control+W");
  await expect(tab(page, /a.txt/)).toHaveCount(0);
  expect(onDisk(core, "a.txt")()).toBe("theirs\n");
});

test("a file that is gone can be saved again", async ({ page, core }) => {
  core.write({ "a.txt": "text\n" });
  await open(page, core, "a.txt");
  rmSync(join(core.root, "a.txt"));
  await expect(page.getByRole("status")).toContainText("no longer on disk");
  await runAction(page, "keep my version");
  await expect.poll(() => existsSync(join(core.root, "a.txt"))).toBe(true);
  await expect.poll(onDisk(core, "a.txt")).toBe("text\n");
});

test("after a restart the project, tabs, cursor and scroll position are back", async ({ page, core }) => {
  const lines = Array.from({ length: 500 }, (_, n) => `line ${n + 1}`).join("\n");
  core.write({ "a.txt": lines, "b.txt": "b" });
  await open(page, core, "b.txt");
  await page.getByRole("treeitem", { name: "a.txt" }).click();
  await expect(text(page)).toContainText("line 1");
  await page.keyboard.press("Control+G");
  await page.keyboard.type("300");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("cursor")).toHaveText("Ln 300, Col 1");
  // Away from the cursor, so that it alone would not bring the view back.
  await page.locator(".cm-scroller").evaluate((scroller) => (scroller.scrollTop += 900));
  const first = () =>
    page.locator(".cm-scroller").evaluate((scroller) => {
      const { top } = scroller.getBoundingClientRect();
      const all = [...scroller.querySelectorAll(".cm-line")];
      return all.find((line) => line.getBoundingClientRect().bottom > top + 1)?.textContent;
    });
  await page.waitForTimeout(800); // Until it is stored.
  const before = await first();
  expect(before).not.toBe("line 300");

  await page.reload();
  await expect(tab(page, "a.txt")).toHaveAttribute("aria-selected", "true");
  await expect(tab(page, "b.txt")).toBeVisible();
  await expect(page.getByTestId("cursor")).toHaveText("Ln 300, Col 1");
  await expect.poll(first).toBe(before);
});

test("tabs follow a rename and close with a delete", async ({ page, core }) => {
  core.write({ "a.txt": "text", "b.txt": "b" });
  await open(page, core, "b.txt");
  await page.getByRole("treeitem", { name: "a.txt" }).click();
  await expect(text(page)).toHaveText("text");
  await page.keyboard.type("more ");
  await page.keyboard.press("Control+Shift+E");
  await page.keyboard.press("F2");
  await page.keyboard.type("c");
  await page.keyboard.press("Enter");
  await expect(tab(page, "c.txt")).toHaveAttribute("aria-selected", "true");
  expect(onDisk(core, "c.txt")()).toBe("more text");
  await text(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("!");
  await expect.poll(onDisk(core, "c.txt")).toBe("more text!");
  await page.keyboard.press("Control+Shift+E");
  await page.keyboard.press("Delete");
  await expect(tab(page, "c.txt")).toHaveCount(0);
  await expect(text(page)).toHaveText("b");
});

test("finds and replaces, and moves between tabs by key", async ({ page, core }) => {
  core.write({ "a.txt": "red blue red", "b.txt": "b" });
  await open(page, core, "b.txt");
  await page.getByRole("treeitem", { name: "a.txt" }).click();
  await expect(text(page)).toHaveText("red blue red");
  await page.keyboard.press("Control+F");
  await page.keyboard.type("red");
  await page.getByPlaceholder("Replace").fill("green");
  await page.getByRole("button", { name: "replace all" }).click();
  await expect.poll(onDisk(core, "a.txt")).toBe("green blue green");
  await page.keyboard.press("Control+PageDown");
  await expect(tab(page, "b.txt")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Control+W");
  await expect(tab(page, "b.txt")).toHaveCount(0);
  await expect(text(page)).toHaveText("green blue green");
});

test("says why a file cannot be shown, and shows it when it can", async ({ page, core }) => {
  core.write({ "data.bin": "a\0b" });
  await page.goto(core.url);
  await openProject(page, core.root);
  await page.getByRole("treeitem", { name: "data.bin" }).click();
  await expect(page.getByRole("alert")).toContainText("not a text file");
  core.write({ "data.bin": "plain" });
  await expect(text(page)).toHaveText("plain");
});

test("an unsaved change survives closing the project at once", async ({ page, core }) => {
  core.write({ "a.txt": "" });
  await open(page, core, "a.txt");
  await page.keyboard.type("last words");
  await runAction(page, "close the project");
  await expect(page.getByRole("button", { name: "shop" })).toBeVisible();
  expect(onDisk(core, "a.txt")()).toBe("last words");
  renameSync(join(core.root, "a.txt"), join(core.root, "b.txt"));
  await page.getByRole("button", { name: "shop" }).click();
  await expect(page.getByRole("alert")).toContainText("does not exist");
});
