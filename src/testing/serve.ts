import { type ChildProcess, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { test as base, expect, type Page } from "@playwright/test";

/** A folder with a project in it, and the real core, which knows no other home than that. */
export class Core {
  readonly home = realpathSync(mkdtempSync(join(tmpdir(), "aakaar-e2e-")));
  readonly data = join(this.home, "data");
  readonly root = join(this.home, "shop");
  url = "";
  private serve?: ChildProcess;

  async start() {
    this.serve = spawn("target/debug/aakaar", ["serve", "--port", "0"], {
      env: {
        PATH: process.env.PATH,
        HOME: this.home,
        XDG_DATA_HOME: join(this.home, "share"),
        AAKAAR_DATA_DIR: this.data,
        SHELL: "/bin/sh",
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    for await (const line of createInterface({ input: this.serve.stdout! })) {
      if (line.startsWith("open ")) {
        this.url = line.slice("open ".length);
        return;
      }
    }
    throw new Error("the core did not start");
  }

  stop() {
    this.serve?.kill();
  }

  /** Whether the process runs whose number is in a file of the project. */
  isRunning(file: string) {
    const path = join(this.root, file);
    return existsSync(path) && existsSync(`/proc/${readFileSync(path, "utf8").trim() || "none"}`);
  }

  /** Writes files into the project, as another program would. */
  write(files: Record<string, string>) {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(this.root, path)), { recursive: true });
      writeFileSync(join(this.root, path), text);
    }
  }
}

/** Opens a folder the way a person does in a browser: by typing its path. */
export async function openProject(page: Page, root: string) {
  await expect(page.getByTestId("version")).toBeVisible(); // The page has started.
  await page.keyboard.press("Control+O");
  await page.getByLabel("Path of the folder").fill(root);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tree")).toBeVisible();
}

/** Runs an action by typing its title into the palette. */
export async function runAction(page: Page, title: string) {
  await page.keyboard.press("Control+Shift+P");
  await page.keyboard.type(title);
  await page.keyboard.press("Enter");
}

export const test = base.extend<{ core: Core }>({
  // The empty pattern is how Playwright is told that a fixture needs no other.
  core: async ({}, use) => {
    const core = new Core();
    core.write({
      ".gitignore": "node_modules\n",
      "node_modules/react/index.js": "",
      "package.json": "{}\n",
      "src/app.ts": "export const app = 1;\n",
      "src/ui/button.tsx": "export {};\n",
    });
    await core.start();
    await use(core);
    core.stop();
    // A shell writes its history when it ends, which can be right now. Then it is tried again.
    rmSync(core.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  },
});

export { expect };
