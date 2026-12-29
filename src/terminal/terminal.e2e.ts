import type { Page } from "@playwright/test";
import { expect, onWindows, openProject, runAction, test } from "../testing/serve";

/** PowerShell, which finds the number of the shell on Windows, can take long to start. */
const SLOW = { timeout: 15_000 };

/** The same commands for `sh` and for `cmd`. */
const say = onWindows
  ? {
      folder: "cd",
      clear: "cls",
      then: "&",
      name: "%name%",
      setName: (name: string) => `set name=${name}`,
      size: "mode con",
      shownSize: /Lines: +(\d+)\n +Columns: +(\d+)[^$]*\$$/,
      savePid:
        'powershell -NoProfile -Command "$me = Get-CimInstance Win32_Process -Filter ProcessId=$PID; ' +
        "[IO.File]::WriteAllText('pid', $me.ParentProcessId)\"",
    }
  : {
      folder: "pwd",
      clear: "clear",
      then: ";",
      name: "$name",
      setName: (name: string) => `name=${name}`,
      size: "stty size",
      shownSize: /^(\d+) (\d+)\n/,
      savePid: "echo $$ > pid",
    };

/** What the active terminal shows, which is drawn and so not in the page. */
const output = (page: Page) =>
  page.evaluate(async () => {
    const load = (path: string) => import(path);
    const { termOf } = await load("/src/terminal/sessions.ts");
    const { useTerminals } = await load("/src/terminal/terminals.ts");
    const buffer = termOf(useTerminals.getState().active)?.buffer.active;
    const lines = Array.from({ length: buffer?.length ?? 0 }, (_, y) => buffer.getLine(y));
    return lines.map((line) => line.translateToString(true)).join("\n").trimEnd();
  });

const expectOutput = (page: Page) => expect.poll(() => output(page));
const terminal = (page: Page) => page.getByRole("region", { name: "Terminal" });
const tabs = (page: Page) => page.getByRole("tablist", { name: "Terminals" }).getByRole("tab");

/** Waits for the prompt: what is typed before would be shown twice. */
async function openTerminal(page: Page, key = "Control+J") {
  await page.keyboard.press(key);
  await expectOutput(page).toMatch(/\$$/);
  await expect(terminal(page).locator("textarea")).toBeFocused();
}

async function enter(page: Page, command: string) {
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
}

test("two terminals, each with its own shell in the project's folder", async ({ page, core }) => {
  await page.goto(core.url);
  await openProject(page, core.root);
  await openTerminal(page);
  await enter(page, `${say.folder}${say.then} ${say.setName("first")}`);
  await expectOutput(page).toContain(`\n${core.root}\n`);

  await openTerminal(page, "Control+Shift+T");
  await expect(tabs(page)).toHaveText(["Terminal 1", "Terminal 2"]);
  await enter(page, say.setName("second"));
  await enter(page, `echo is=${say.name}`);
  await expectOutput(page).toContain("\nis=second");
  await page.keyboard.press("Control+Shift+PageUp");
  await expect(tabs(page).first()).toHaveAttribute("aria-selected", "true");
  await enter(page, `echo is=${say.name}`);
  await expectOutput(page).toContain("\nis=first");

  // Hidden, both go on.
  await page.keyboard.press("Control+J");
  await expect(terminal(page)).toHaveCount(0);
  await openTerminal(page);
  await enter(page, `echo still=${say.name}`);
  await expectOutput(page).toContain("\nstill=first");

  await enter(page, "exit");
  await expect(tabs(page)).toHaveText(["Terminal 2"]);
  await enter(page, `echo now=${say.name}`);
  await expectOutput(page).toContain("\nnow=second");
  await page.keyboard.press("Control+Shift+W");
  await expect(terminal(page)).toHaveCount(0);
  await expect(page.getByRole("main", { name: "Editor" })).toBeFocused();
});

test("Ctrl and a letter belong to the shell", async ({ page, core }) => {
  await page.goto(core.url);
  await openProject(page, core.root);
  await page.getByRole("treeitem", { name: "package.json" }).click();
  await expect(page.getByLabel("Text")).toBeVisible();
  await openTerminal(page);
  await page.keyboard.type("echo one two");
  await page.keyboard.press("Control+W"); // Deletes a word there, and closes a file elsewhere.
  await enter(page, "three");
  await expectOutput(page).toContain(onWindows ? "echo one two^Wthree\n" : "\none three"); // `cmd` just shows it.
  await expect(page.getByRole("tab", { name: "package.json" })).toBeVisible();
  await page.keyboard.press("Control+Shift+P");
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("the shell knows the size of the terminal", async ({ page, core }) => {
  await page.goto(core.url);
  await openProject(page, core.root);
  await openTerminal(page);
  const size = async () => {
    await enter(page, `${say.clear}${say.then} ${say.size}`);
    await expectOutput(page).toMatch(say.shownSize);
    return say.shownSize.exec(await output(page))!.slice(1).map(Number) as [number, number];
  };
  const [rows, cols] = await size();
  await page.setViewportSize({ width: 800, height: 700 });
  await expect(async () => {
    const [newRows, newCols] = await size();
    expect(newCols).toBeLessThan(cols - 20);
    expect(newRows).toBe(rows);
  }).toPass();
});

test("a path in the output opens the file at the line", async ({ page, core }) => {
  core.write({ "src/app.ts": "one\ntwo\nthree\n" });
  await page.goto(core.url);
  await openProject(page, core.root);
  await openTerminal(page);
  const error = "Error in 日本 ./src/app.ts:3:4, sorry";
  const print = onWindows ? `echo ${error}` : `echo '${error}'`;
  await enter(page, `${say.clear}${say.then} echo src/none.ts:1:1${say.then} ${print}`);
  await expectOutput(page).toMatch(/sorry\n+.*\$$/);
  const screen = terminal(page).locator(".xterm-screen");
  const cell = await page.evaluate(async () => {
    const load = (path: string) => import(path);
    const { termOf } = await load("/src/terminal/sessions.ts");
    const { useTerminals } = await load("/src/terminal/terminals.ts");
    const { cols, rows } = termOf(useTerminals.getState().active);
    return { cols, rows };
  });
  const box = (await screen.boundingBox())!;
  const at = (x: number, y: number) =>
    [box.x + ((x + 0.5) * box.width) / cell.cols, box.y + ((y + 0.5) * box.height) / cell.rows] as const;
  await page.mouse.click(...at(5, 0)); // There is no such file.
  await page.mouse.move(...at(20, 1));
  await expect(screen).toHaveClass(/xterm-cursor-pointer/);
  await page.mouse.click(...at(20, 1));
  await expect(page.getByRole("tab", { name: "app.ts" })).toBeVisible();
  await expect(page.getByTestId("cursor")).toHaveText("Ln 3, Col 4");
  await expect(page.getByLabel("Text")).toBeFocused();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("copies, pastes and clears", async ({ page, core, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(core.url);
  await openProject(page, core.root);
  await openTerminal(page);
  await enter(page, `${say.clear}${say.then} echo pick-me`);
  await expectOutput(page).toMatch(/^pick-me\n/);
  const box = (await terminal(page).locator(".xterm-screen").boundingBox())!;
  await page.mouse.dblclick(box.x + 20, box.y + 8);
  await page.keyboard.press("Control+Shift+C");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("pick-me");

  await page.keyboard.type("echo got=");
  await page.keyboard.press("Control+Shift+V");
  await page.keyboard.press("Enter");
  await expectOutput(page).toContain("\ngot=pick-me");
  await runAction(page, "Clear the terminal");
  await expectOutput(page).not.toContain("got=");
});

test("closing the project ends its shells, and a new start gives a new one", async ({ page, core }) => {
  test.slow(onWindows, "starts PowerShell twice");
  await page.goto(core.url);
  await openProject(page, core.root);
  await openTerminal(page);
  await enter(page, `${say.setName("old")}${say.then} ${say.savePid}`);
  await expect.poll(() => core.isRunning("pid"), SLOW).toBe(true);
  await page.waitForTimeout(400); // The layout is saved shortly after it changed.
  await page.reload();
  await expectOutput(page).toMatch(/\$$/);
  await terminal(page).locator("textarea").focus();
  await enter(page, `echo name=${say.name}=${say.then} ${say.savePid}`);
  // `cmd` shows the name of a variable that is not set.
  await expectOutput(page).toContain(onWindows ? "\nname=%name%=" : "\nname==");
  await expect.poll(() => core.isRunning("pid"), SLOW).toBe(true);
  await runAction(page, "Close the project");
  await expect(page.getByTestId("version")).toBeVisible();
  await expect.poll(() => core.isRunning("pid")).toBe(false);
});
