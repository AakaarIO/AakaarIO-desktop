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
  /** The ids of the saved templates and assets, and what the catalog was told of. */
  saved: string[] = [];
  savedAssets: string[] = [];
  events: { kind?: string; id: string; action: string }[] = [];
  private server?: Server;

  async start() {
    this.server = createServer((request, response) => {
      let body = "";
      request.on("data", (part) => (body += part));
      request.on("end", () => {
        const { url, method, headers } = request;
        const [status, answer] = this.answer(url!, method!, body, headers.authorization);
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(answer));
      });
    });
    await new Promise<void>((done) => this.server!.listen(0, "127.0.0.1", done));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  stop = () => this.server?.close();

  private catalog(
    url: string,
    method: string,
    body: string,
    authorization?: string,
  ): [number, object] {
    const { pathname, searchParams } = new URL(url, "http://x");
    const path = pathname.replace("/api/v1/app/catalog/", "");
    if (path === "templates") {
      const q = (searchParams.get("q") ?? "").toLowerCase();
      const category = searchParams.get("category") ?? "";
      const items = TEMPLATES.filter(
        (one) => one.name.toLowerCase().includes(q) && (!category || one.category === category),
      );
      return [
        200,
        {
          items,
          total: items.length,
          page: 1,
          pages: 1,
          catalog_size: TEMPLATES.length,
        },
      ];
    }
    if (path === "assets") {
      const q = (searchParams.get("q") ?? "").toLowerCase();
      const only = searchParams.get("ids")?.split(",");
      const fits = (one: (typeof ASSETS)[number]) =>
        one.name.toLowerCase().includes(q) &&
        (["category", "collection"] as const).every(
          (key) => !searchParams.get(key) || one[key] === searchParams.get(key),
        ) &&
        (!only || only.includes(one.id));
      const items = ASSETS.filter(fits);
      const category: Record<string, number> = {};
      for (const one of items) category[one.category] = (category[one.category] ?? 0) + 1;
      return [
        200,
        {
          items,
          total: items.length,
          page: 1,
          pages: 1,
          catalog_size: ASSETS.length,
          facets: { category, tier: { free: items.length } },
        },
      ];
    }
    if (path === "facets") return [200, { asset_categories: ["Navigation", "Icons"] }];
    if (authorization !== "Bearer T1") return [401, {}];
    const favorites = () => ({
      items: [
        ...this.saved.map((id) => ({ kind: "template", id })),
        ...this.savedAssets.map((id) => ({ kind: "asset", id })),
      ],
    });
    if (path === "favorites" && method === "GET") return [200, favorites()];
    if (path === "favorites" && method === "POST") {
      const { kind, id } = JSON.parse(body);
      (kind === "asset" ? this.savedAssets : this.saved).unshift(id);
      return [200, favorites()];
    }
    if (path.startsWith("favorites/asset/") && method === "DELETE") {
      this.savedAssets = this.savedAssets.filter((id) => id !== path.split("/")[2]);
      return [200, favorites()];
    }
    if (path.startsWith("favorites/template/") && method === "DELETE") {
      this.saved = this.saved.filter((id) => id !== path.split("/")[2]);
      return [200, favorites()];
    }
    if (path === "events") {
      this.events.unshift(JSON.parse(body));
      return [200, { ok: true }];
    }
    if (path === "recent") {
      const at = new Date().toISOString();
      const seen = this.events.filter((event) => event.kind === "template");
      return [200, { items: seen.map((event) => ({ ...event, at })) }];
    }
    return [404, {}];
  }

  private answer(
    url: string,
    method: string,
    body: string,
    authorization?: string,
  ): [number, object] {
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
    if (url.startsWith("/api/v1/app/catalog/"))
      return this.catalog(url, method, body, authorization);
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

export const signInButton = (page: Page) =>
  page.getByRole("button", { name: "Sign in with AakaarIO" });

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

const card = (id: string, name: string, category: string, kind: string, mode: string) => ({
  id,
  kind: "template",
  name,
  category,
  style: "Minimal",
  tier: "free",
  description: `${name}, ready to change.`,
  frameworks: ["Next.js", "Tailwind"],
  responsive: ["desktop", "mobile"],
  features: ["Accounts", "Search"],
  pages: ["Home", "Pricing"],
  preview: { kind, tone: "dark" },
  uses: 0,
  mode,
  prompt: `A ${name.toLowerCase()} for a small team.`,
});

/** A small catalog in the shape of the server's. */
const TEMPLATES = [
  card("crm", "AI CRM", "CRM & Business", "crm", "fullstack"),
  card("shop", "Pottery Store", "E-commerce Stores", "store", "fullstack"),
  card("folio", "Designer Portfolio", "Portfolios", "portfolio", "frontend"),
];

const piece = (id: string, name: string, category: string, collection: string, source: string) => ({
  id,
  kind: "asset",
  asset_kind: source.startsWith("<svg") ? "visual" : "component",
  name,
  category,
  collection,
  style: "Glass",
  tier: "free",
  description: `${name}, ready to use.`,
  frameworks: source.startsWith("<svg") ? [] : ["React", "Tailwind"],
  devices: ["mobile"],
  tags: ["original"],
  dependencies: [],
  license: "AakaarIO Asset Licence",
  version: "1.0.0",
  uses: 0,
  source,
  source_lang: source.startsWith("<svg") ? "svg" : "jsx",
  docs: source.startsWith("<svg") ? "" : "Put it at the bottom of a screen.",
  file_name: "components/TabBar.jsx",
});

/** A few assets in the shape of the server's, with their code. */
const ASSETS = [
  piece(
    "tab-bar",
    "Glass Tab Bar",
    "Navigation",
    "ios",
    'import { useState } from "react";\n\nexport default function TabBar() {\n  return <nav>Home</nav>;\n}\n',
  ),
  piece(
    "spark",
    "Spark Icon",
    "Icons",
    "visual",
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M4 0v8"/></svg>',
  ),
];

/** Signs in as the stand-in website's only account. */
export async function signIn(page: Page) {
  await openBrowser(page);
  await giveCode(page, CODE);
  // The first page after signing in is loaded then, which takes longest the first time.
  await page.getByLabel("Account menu").waitFor({ timeout: 20_000 });
}
