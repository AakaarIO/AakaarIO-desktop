import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, parse } from "node:path";
import { createInterface } from "node:readline";
import { test as base, expect, type Page } from "@playwright/test";

export const onWindows = process.platform === "win32";

/** What only Windows needs, to keep the person's own settings, history and shell out of it. */
function forWindows(home: string) {
  const programs = join(home, "programs");
  const system = join(process.env.SystemRoot!, "System32");
  mkdirSync(join(home, "config/git"), { recursive: true });
  mkdirSync(programs, { recursive: true });
  // The first `pwsh.exe` is the shell. This one is `cmd`, which has no profile and no history.
  copyFileSync(join(system, "cmd.exe"), join(programs, "pwsh.exe"));
  // Git for Windows has settings for the whole computer. These come before them.
  const settings = "[core]\nautocrlf = false\n[init]\ndefaultBranch = main\n";
  writeFileSync(join(home, "config/git/config"), settings);
  return {
    PATH: [programs, system, join(system, "WindowsPowerShell/v1.0"), dirname(process.execPath)].join(
      delimiter,
    ),
    PROMPT: "$$",
    USERPROFILE: home,
    HOMEDRIVE: home.slice(0, 2),
    HOMEPATH: home.slice(2),
    XDG_CONFIG_HOME: join(home, "config"),
  };
}

/** The files in the Recycle Bin that were deleted from this folder: where each was and is. */
function recycled(home: string) {
  const bin = join(parse(home).root, "$Recycle.Bin");
  const found: { from: string; about: string; now: string }[] = [];
  for (const user of readdirSync(bin)) {
    let names: string[] = [];
    try {
      names = readdirSync(join(bin, user));
    } catch {
      continue; // Another person's.
    }
    for (const name of names.filter((name) => name.startsWith("$I"))) {
      const about = join(bin, user, name);
      let text: Buffer;
      try {
        text = readFileSync(about);
      } catch {
        continue; // Another test has just taken it out.
      }
      // After 28 bytes comes the path, which ends with a zero.
      const from = text.subarray(28).toString("utf16le").split("\0")[0]!;
      const now = join(bin, user, name.replace("$I", "$R"));
      if (from.startsWith(join(home, "/"))) found.push({ from, about, now });
    }
  }
  return found;
}

/** A folder with a project in it, and the real core, which knows no other home than that. */
export class Core {
  readonly home = realpathSync(mkdtempSync(join(tmpdir(), "aakaar-e2e-")));
  readonly data = join(this.home, "data");
  readonly root = join(this.home, "shop");
  url = "";
  /** Stands in for aakaario.com. Without one, nothing answers: tests never use the real one. */
  server = "http://127.0.0.1:9";
  private serve?: ChildProcess;

  async start() {
    this.serve = spawn("target/debug/aakaar", ["serve", "--port", "0"], {
      env: {
        PATH: process.env.PATH,
        HOME: this.home,
        XDG_DATA_HOME: join(this.home, "share"),
        AAKAAR_DATA_DIR: this.data,
        AAKAAR_API_URL: this.server,
        SHELL: "/bin/sh",
        ...(onWindows ? forWindows(this.home) : {}),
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

  /** Ends the core, and waits until it is gone: on Windows it holds its folder until then. */
  async stop() {
    const { serve } = this;
    if (!serve || serve.exitCode !== null || serve.signalCode !== null) return;
    const gone = once(serve, "exit");
    serve.kill();
    await gone;
  }

  /** Whether the process runs whose number is in a file of the project. */
  isRunning(file: string) {
    const path = join(this.root, file);
    const id = existsSync(path) && readFileSync(path, "utf8").trim();
    if (!id) return false;
    if (!onWindows) return existsSync(`/proc/${id}`);
    try {
      return process.kill(Number(id), 0);
    } catch {
      return false;
    }
  }

  /** The text of a file in the trash, or null if there is none with this name. */
  inTrash(name: string) {
    const path = onWindows
      ? recycled(this.home).find(({ from }) => basename(from) === name)?.now
      : join(this.home, "share/Trash/files", name);
    return path && existsSync(path) ? readFileSync(path, "utf8") : null;
  }

  /** Windows has one Recycle Bin for everything. This takes out what the test put in. */
  emptyTrash() {
    if (!onWindows) return;
    for (const { about, now } of recycled(this.home)) {
      rmSync(now, { recursive: true, force: true });
      rmSync(about, { force: true });
    }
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
  // Nobody is signed in. The start screen with the recent projects comes after this choice.
  const local = page.getByRole("button", { name: "Work on this computer without signing in" });
  if (await local.isVisible()) await local.click();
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
    await core.stop();
    core.emptyTrash();
    // A shell writes its history when it ends, which can be right now. Then it is tried again.
    rmSync(core.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  },
});

export { expect };
