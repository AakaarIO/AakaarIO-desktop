import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { test } from "./serve";

/** A small answer in the shape of the server's BlueprintJSON. */
const BLUEPRINT = {
  blueprint_id: "b1",
  system_type: "BOOKING",
  pages: [
    { name: "Schedule", path: "/schedule" },
    { name: "Sign in", path: "/login" },
  ],
  entities: [{ name: "Class", attributes: [{ name: "title" }, { name: "starts_at" }] }],
  api_endpoints: { endpoints: [{ method: "GET", path: "/classes" }] },
  db_tables: [{ table_name: "classes" }],
  auth_model: { roles: ["member", "teacher"] },
};

export const CODE = "c0de-c0de-c0de-c0de";

/** Answers like aakaario.com: the page that signs the app in, and the routes behind it. */
export class Website {
  ended = false;
  /** What the app put in the address of the sign-in page. */
  challenge = "";
  /** What the Blueprint agent was asked, and what it answers. */
  described: string[] = [];
  blueprint: [number, object] = [200, { blueprint: BLUEPRINT, metadata: {} }];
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
    if (url === "/api/v1/app/blueprint/generate") {
      if (authorization !== "Bearer T1") return [401, {}];
      this.described.push(JSON.parse(body).description);
      return this.blueprint;
    }
    if (url !== "/api/v1/app/credits/wallet") return [404, {}];
    if (this.ended || authorization !== "Bearer T1") return [401, {}];
    return [200, { available: 1250, reserved: 0 }];
  }
}

export const it = test.extend<{ website: Website }>({
  website: async ({ core }, use) => {
    const website = new Website();
    await core.stop();
    core.server = await website.start();
    await core.start();
    await use(website);
    website.stop();
  },
});

export const signInButton = (page: Page) => page.getByRole("button", { name: "Sign in with AakaarIO" });

/** Opens the website as the button does, and closes it again. Returns its address. */
export async function openBrowser(page: Page, button = signInButton(page)) {
  const [browser] = await Promise.all([page.waitForEvent("popup"), button.click()]);
  await browser.waitForLoadState();
  const address = browser.url();
  await browser.close();
  return address;
}

export async function giveCode(page: Page, code: string) {
  await page.getByLabel("Code from the website").fill(code);
  await page.keyboard.press("Enter");
}


/** Signs in as the stand-in website's only account. */
export async function signIn(page: Page) {
  await openBrowser(page);
  await giveCode(page, CODE);
}
