import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { type Core, expect, openProject, runAction, test } from "../testing/serve";

const change = (page: Page, name: string | RegExp) =>
  page.getByRole("tree", { name: "Changes" }).getByRole("treeitem", { name, exact: true });
const message = (page: Page) => page.getByLabel("Message of the commit");
const text = (page: Page) => page.locator(".cm-content");

/** Opens the project with everything in a first commit, and its Git panel. */
async function withCommit(page: Page, core: Core) {
  writeSettings(core);
  await page.goto(core.url);
  await openProject(page, core.root);
  await page.keyboard.press("Control+Shift+G");
  await page.getByRole("button", { name: "Start a Git repository" }).click();
  await page.getByRole("button", { name: "Stage every change" }).click();
  await message(page).fill("First");
  await expect(change(page, "package.json, new, staged")).toBeVisible();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("Nothing has changed since the last commit.")).toBeVisible();
}

const writeSettings = (core: Core) =>
  core.write({ "../.gitconfig": "[user]\nname = Ada\nemail = ada@example.com\n" });

test("starts a repository and commits, and asks once who does", async ({ page, core }) => {
  await page.goto(core.url);
  await openProject(page, core.root);
  await page.keyboard.press("Control+Shift+G");
  await page.getByRole("button", { name: "Start a Git repository" }).click();
  await expect(page.getByRole("button", { name: /^Branch main\./ })).toBeVisible();
  await expect(change(page, "src/ui/button.tsx, new")).toBeVisible();
  await expect(change(page, /node_modules/)).toHaveCount(0);

  // With the keyboard only: the list has it, on the first file. The next one follows.
  await expect(change(page, ".gitignore, new")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Space");
  await expect(change(page, ".gitignore, new, staged")).toBeVisible();
  await expect(change(page, "package.json, new")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Commit 2 files" })).toBeVisible();

  await page.getByRole("button", { name: "Commit 2 files" }).click();
  await expect(page.getByRole("status").filter({ hasText: "needs a message" })).toBeVisible();
  await expect(message(page)).toBeFocused();
  await page.keyboard.type("First");
  await page.keyboard.press("Control+Enter");
  await page.getByLabel("Your name").fill("Ada");
  await page.getByLabel("Your email address").fill("ada@example.com");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Not staged (2)")).toBeVisible();
  await expect(page.getByText(/^Staged/)).toHaveCount(0);
  await expect(message(page)).toHaveValue("");

  await runAction(page, "Stage every change");
  await message(page).fill("Second");
  await expect(page.getByRole("button", { name: "Commit 2 files" })).toBeVisible();
  await page.keyboard.press("Control+Enter");
  await expect(page.getByText("Nothing has changed since the last commit.")).toBeVisible();
  expect(existsSync(join(core.home, ".gitconfig"))).toBe(false);
});

test("a changed file opens compared with the last commit", async ({ page, core }) => {
  await withCommit(page, core);
  core.write({ "src/app.ts": "export const app = 2;\n" });
  await change(page, "src/app.ts, changed").click();
  await expect(page.getByText("Compared with the last commit.")).toBeVisible();
  await expect(page.locator(".cm-deletedChunk")).toContainText("export const app = 1;");
  await expect(text(page)).toBeFocused();

  // What is typed is compared too, and staged even before it is saved.
  await page.keyboard.type("// new\n");
  await runAction(page, "Stage every change");
  await expect(change(page, "src/app.ts, changed, staged")).toBeVisible();
  await expect(page.getByText(/^Not staged/)).toHaveCount(0);
  await message(page).fill("Second");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator(".cm-deletedChunk")).toHaveCount(0);
  await expect(text(page)).toContainText("// new");
});

test("discards the changes in a file after a question", async ({ page, core }) => {
  await withCommit(page, core);
  core.write({ "src/app.ts": "changed\n", "src/new.ts": "new\n" });
  const onDisk = () => readFileSync(join(core.root, "src/app.ts"), "utf8");
  await change(page, "src/app.ts, changed").click();
  await expect(text(page)).toContainText("changed");
  await page.keyboard.press("Control+Shift+G");
  await page.keyboard.press("Delete");
  const question = page.getByRole("dialog", { name: "Discard the changes in app.ts?" });
  await question.getByRole("button", { name: "Keep it" }).click();
  await expect(question).toHaveCount(0);
  expect(onDisk()).toBe("changed\n");

  await page.keyboard.press("Delete");
  await question.getByRole("button", { name: "Discard the changes" }).click();
  await expect(change(page, /app.ts/)).toHaveCount(0);
  expect(onDisk()).toBe("export const app = 1;\n");
  await expect(text(page)).toContainText("export const app = 1;");
  await expect(page.locator(".cm-deletedChunk")).toHaveCount(0);

  // The next file was chosen. A new one goes to the trash.
  await page.keyboard.press("Delete");
  await page.getByRole("button", { name: "Move to the trash" }).click();
  await expect(page.getByText("Nothing has changed since the last commit.")).toBeVisible();
  const trash = join(core.home, "share/Trash/files");
  expect(readFileSync(join(trash, "app.ts"), "utf8")).toBe("changed\n");
  expect(readFileSync(join(trash, "new.ts"), "utf8")).toBe("new\n");
});
