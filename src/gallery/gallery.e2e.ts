import { expect } from "../testing/serve";
import { it, signIn } from "../testing/website";

it("finds an asset, keeps it, and takes its code", async ({ page, core, website, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(core.url);
  await signIn(page);
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: "Gallery" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Components, screens & visual assets" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "2 assets" })).toBeVisible();
  // The server says which categories there are, and how many assets each has.
  await expect(page.getByRole("tab", { name: "Navigation 1" })).toBeVisible();

  // A drawing is a picture. Code is shown as code, and never runs in the app.
  await expect(page.getByRole("img", { name: "Spark Icon" })).toBeVisible();
  const card = page.getByRole("article").filter({ hasText: "Glass Tab Bar" });
  await expect(card).toContainText("export default function TabBar()");
  await expect(card).not.toContainText("import");
  expect(await page.locator("iframe").count()).toBe(0);

  const collections = page.getByRole("complementary", { name: "Collections" });
  await collections.getByRole("button", { name: "Visual assets" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await collections.getByRole("button", { name: "All" }).click();
  await page.getByLabel("Search the gallery").fill("glass");
  await expect(page.getByRole("heading", { name: "1 asset", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(page.getByRole("article")).toHaveCount(2);

  // Saved on the account, apart from the saved templates.
  await page.getByRole("button", { name: "Save Glass Tab Bar to favorites" }).click();
  await expect(
    page.getByRole("button", { name: "Remove Glass Tab Bar from favorites" }),
  ).toBeVisible();
  expect(website.savedAssets).toEqual(["tab-bar"]);
  expect(website.saved).toEqual([]);
  await page.getByRole("button", { name: "Favorites · 1" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByRole("button", { name: "Favorites · 1" }).click();

  // Its code, its notes, and the code on the clipboard.
  await page.getByRole("button", { name: "Open Glass Tab Bar" }).click();
  const detail = page.getByRole("dialog", { name: "Glass Tab Bar" });
  await expect(detail.getByLabel("Glass Tab Bar source code")).toContainText('from "react"');
  await detail.getByRole("tab", { name: "Docs" }).click();
  await expect(detail).toContainText("components/TabBar.jsx");
  await detail.getByRole("button", { name: "Copy code" }).click();
  await expect(detail.getByRole("status")).toHaveText("Code copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("function TabBar");
  await expect
    .poll(() => website.events.map((event) => `${event.action} ${event.kind} ${event.id}`))
    .toEqual(["copy asset tab-bar", "view asset tab-bar"]);
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();

  // From the pieces to the whole apps.
  await page.getByRole("button", { name: "Browse templates" }).click();
  await expect(page.getByRole("heading", { name: "Start from a template" })).toBeVisible();
});
