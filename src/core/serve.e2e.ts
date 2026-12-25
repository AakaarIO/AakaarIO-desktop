import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, test } from "@playwright/test";
import pkg from "../../package.json" with { type: "json" };

let serve: ChildProcess;
let dataDir: string;
let url: string;

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "aakaar-e2e-"));
  serve = spawn("target/debug/aakaar", ["serve", "--port", "0"], {
    env: { ...process.env, AAKAAR_DATA_DIR: dataDir },
    stdio: ["ignore", "pipe", "inherit"],
  });
  for await (const line of createInterface({ input: serve.stdout! })) {
    if (line.startsWith("open ")) {
      url = line.slice("open ".length);
      break;
    }
  }
});

test.afterAll(() => {
  serve?.kill();
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
});

test("shows the version and three ticks from the real core", async ({ page }) => {
  await page.goto(url);
  await expect(page.getByTestId("version")).toHaveText(pkg.version);
  await expect(page.getByTestId("data dir")).toHaveText(dataDir);

  const tick = page.getByTestId("tick");
  await expect(tick).toHaveText(/^\d+$/);
  const first = Number(await tick.textContent());
  for (const step of [1, 2, 3]) await expect(tick).toHaveText(String(first + step));
});

test("says so when the token is wrong", async ({ page }) => {
  await page.goto(url.replace(/\.\w+$/, ".wrong"));
  await expect(page.getByRole("alert")).toContainText("aakaar serve");
});
