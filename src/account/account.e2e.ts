import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { expect, openProject, runAction, test } from "../testing/serve";

const CODE = "c0de-c0de-c0de-c0de";

/** Answers like aakaario.com: the page that signs the app in, and the routes behind it. */
class Website {
  ended = false;
  /** What the app put in the address of the sign-in page. */
  challenge = "";
  private server?: Server;

  async start() {
    this.server = createServer((request, response) => {
      let body = "";
      request.on("data", (part) => (body += part));
      request.on("end", () => {
        const [status, answer] = this.answer(request.url!, body, request.headers.authorization);
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(answer));
      });
    });
    await new Promise<void>((done) => this.server!.listen(0, "127.0.0.1", done));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop = () => this.server?.close();

  private answer(url: string, body: string, authorization?: string): [number, object] {
    if (url.startsWith("/desktop/connect?")) {
      this.challenge = new URL(url, "http://x").searchParams.get("challenge")!;
      return [200, {}];
    }
    if (url === "/api/v1/app/user/auth/desktop/token") {
      const { code, verifier } = JSON.parse(body);
      // Only the app that asked can know what the challenge was made from.
      const proof = createHash("sha256").update(verifier).digest("base64url");
      if (code !== CODE || proof !== this.challenge) return [400, {}];
      return [200, { token: "T1", email: "ada@example.com" }];
    }
    if (url !== "/api/v1/app/credits/wallet") return [404, {}];
    if (this.ended || authorization !== "Bearer T1") return [401, {}];
    return [200, { available: 1250, reserved: 0 }];
  }
}

const it = test.extend<{ website: Website }>({
  website: async ({ core }, use) => {
    const website = new Website();
    await core.stop();
    core.server = await website.start();
    await core.start();
    await use(website);
    website.stop();
  },
});

const signInButton = (page: Page) => page.getByRole("button", { name: "Sign in with AakaarIO" });

/** Opens the website as the button does, and closes it again. Returns its address. */
async function openBrowser(page: Page, button = signInButton(page)) {
  const [browser] = await Promise.all([page.waitForEvent("popup"), button.click()]);
  await browser.waitForLoadState();
  const address = browser.url();
  await browser.close();
  return address;
}

async function giveCode(page: Page, code: string) {
  await page.getByLabel("Code from the website").fill(code);
  await page.keyboard.press("Enter");
}

it("signs in on the website, and out again", async ({ page, core, website }) => {
  await page.goto(core.url);
  const address = await openBrowser(page);
  expect(address).toContain(`${core.server}/desktop/connect?challenge=`);
  await expect(page.getByText("Finish signing in in your browser.")).toBeVisible();

  await giveCode(page, "not a code");
  await expect(page.getByRole("alert")).toContainText("does not look like a code");
  await giveCode(page, "an-0ther-c0de-1234");
  await expect(page.getByRole("alert")).toContainText("not valid any more");
  await giveCode(page, CODE);
  await expect(page.getByText("ada@example.com")).toBeVisible();
  await expect(page.getByText("1,250 credits")).toBeVisible();

  // Loading the window again does not ask again.
  await page.reload();
  await expect(page.getByText("1,250 credits")).toBeVisible();
  // The page never gets the token.
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain("T1");

  website.ended = true;
  await page.reload();
  await expect(page.getByText("Your AakaarIO session has ended.")).toBeVisible();
  await expect(signInButton(page)).toBeVisible();

  website.ended = false;
  await openBrowser(page);
  await giveCode(page, CODE);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(signInButton(page)).toBeVisible();
});

it("a code is of no use after the app asked again", async ({ page, core, website }) => {
  await page.goto(core.url);
  await openBrowser(page);
  const first = website.challenge;
  await openBrowser(page, page.getByRole("button", { name: "Open the browser again" }));
  // The website still works for the first try.
  website.challenge = first;
  await giveCode(page, CODE);
  await expect(page.getByRole("alert")).toContainText("not valid any more");
});

test("works without an account and without the server", async ({ page, core }) => {
  await page.goto(core.url);
  await openBrowser(page);
  await giveCode(page, CODE);
  await expect(page.getByRole("alert")).toContainText("AakaarIO cannot be reached.");

  await page.getByRole("button", { name: "Work on this computer without signing in" }).click();
  await expect(page.getByRole("button", { name: "Open folder…" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Open folder…" })).toBeVisible();
  await openProject(page, core.root);
  await runAction(page, "Close the project");
  await page.getByRole("button", { name: "Sign in to AakaarIO" }).click();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});
