import type { Page } from "@playwright/test";
import { type Core, expect, openProject, runAction, test } from "../testing/serve";

// The first start of Node can take a while on a busy computer.
const SLOW = { timeout: 15_000 };

/** Stands in for Vite: answers on the port it is given, and does what a file says. */
const VITE = `
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const port = process.argv[process.argv.indexOf("--port") + 1];
writeFileSync("server.pid", String(process.pid));
console.log("args " + process.argv.slice(2).join(" "));
if (existsSync("broken")) { console.error("cannot read the settings"); process.exit(3); }
for (let n = 1; n <= 3000; n++) console.log("line " + n);
require("node:http").createServer((_, answer) => answer.end("hello")).listen(port, "127.0.0.1");
`;

const status = (page: Page) => page.getByTestId("run");
const output = (page: Page) => page.getByRole("log", { name: "Output of the project" });

async function open(page: Page, core: Core) {
  core.write({
    "package.json": '{ "devDependencies": { "vite": "1.0.0" } }\n',
    "node_modules/vite/bin/vite.js": VITE,
  });
  await page.goto(core.url);
  await openProject(page, core.root);
}

test("runs the project, shows its output, and stops it", async ({ page, core }) => {
  await open(page, core);
  await expect(status(page)).toHaveText("Run"); // Opening it has started nothing.
  await expect(page.getByRole("tab", { name: "Output" })).toHaveCount(0);

  await page.keyboard.press("F5");
  const running = status(page).getByRole("button", { name: /^Running at/ });
  await expect(running).toBeVisible(SLOW);
  const address = (await running.getAttribute("aria-label"))!.match(/http:\/\/127\.0\.0\.1:\d+/)![0];
  expect(await (await fetch(address)).text()).toBe("hello");
  expect(core.isRunning("server.pid")).toBe(true);

  await expect(output(page)).toContainText("line 3000");
  await expect(output(page).getByText("line 3000")).toBeInViewport(); // It follows the end.

  await page.keyboard.press("F5"); // Runs already, and the page is not loaded again.
  await expect(running).toBeVisible();
  await page.keyboard.press("Shift+F5");
  await expect(status(page)).toHaveText("Run");
  await expect(output(page)).toContainText("Stopped");
  await expect.poll(() => core.isRunning("server.pid"), SLOW).toBe(false);

  await runAction(page, "run the project");
  await expect(running).toHaveAttribute("aria-label", new RegExp(address), SLOW);
});

test("says why it does not run", async ({ page, core }) => {
  await page.goto(core.url);
  await openProject(page, core.root);
  await page.keyboard.press("F5");
  await expect(page.getByRole("alert")).toContainText("Vite and Next.js");
  core.write({ "package.json": '{ "dependencies": { "vite": "1.0.0" } }\n' });
  await page.keyboard.press("F5");
  await expect(page.getByRole("alert")).toContainText("npm install");

  core.write({ "node_modules/vite/bin/vite.js": VITE, broken: "" });
  await page.keyboard.press("F5");
  await expect(status(page).getByRole("button", { name: /^Failed/ })).toBeVisible(SLOW);
  await expect(output(page)).toContainText("cannot read the settings");
  await expect(output(page)).toContainText("ended by itself with code 3");
});

test("a terminal and the output share the panel, and closing the project ends it", async ({ page, core }) => {
  await open(page, core);
  await page.keyboard.press("F5");
  await expect(status(page).getByRole("button", { name: /^Running at/ })).toBeVisible(SLOW);
  await expect(output(page)).toBeVisible();
  await page.keyboard.press("Control+Shift+T");
  await expect(output(page)).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Terminal 1" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Output" }).click();
  await expect(output(page)).toContainText("line 3000");
  await page.getByRole("tab", { name: "Terminal 1" }).click();
  await expect(output(page)).toHaveCount(0);

  await runAction(page, "close the project");
  await expect(page.getByRole("button", { name: "shop" })).toBeVisible();
  await expect.poll(() => core.isRunning("server.pid"), SLOW).toBe(false);
  await page.getByRole("button", { name: "shop" }).click();
  await expect(status(page)).toHaveText("Run"); // Nothing starts by itself.
});
