import { expect } from "../testing/serve";
import { it, signIn } from "../testing/website";

it("finds a template, keeps it, and starts a project from it", async ({ page, core, website }) => {
  await page.goto(core.url);
  await signIn(page);
  await page
    .getByRole("navigation", { name: "Pages" })
    .getByRole("button", { name: "Templates" })
    .click();
  await expect(page.getByRole("heading", { name: "Start from a template" })).toBeVisible();
  await expect(page.getByText("3 templates")).toBeVisible();

  await page.getByLabel("Search templates").fill("pott");
  await expect(page.getByText("1 template", { exact: true })).toBeVisible();
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByRole("button", { name: "Clear search" }).click();
  await page.getByRole("tab", { name: "Portfolios" }).click();
  await expect(page.getByRole("article")).toContainText("Designer Portfolio");
  await page.getByRole("tab", { name: "All" }).click();
  await expect(page.getByRole("article")).toHaveCount(3);

  // Saved on the account, and shown under Saved.
  await page.getByRole("button", { name: "Save AI CRM to favorites" }).click();
  await expect(page.getByRole("button", { name: "Remove AI CRM from favorites" })).toBeVisible();
  expect(website.saved).toEqual(["crm"]);
  const sections = page.getByRole("complementary", { name: "Templates" });
  await sections.getByRole("button", { name: "Saved Templates" }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await sections.getByRole("button", { name: "Explore Templates" }).click();

  // A look at it, then into BuildIO.
  await page.getByRole("button", { name: "Preview Pottery Store" }).click();
  const preview = page.getByRole("dialog", { name: "Pottery Store preview" });
  await expect(preview).toContainText("Pricing");
  await preview.getByRole("button", { name: "Use Template" }).click();
  await expect(page.getByRole("heading", { name: "BuildIO" })).toBeVisible();
  await expect(page.getByLabel("Describe More")).toHaveValue("A pottery store for a small team.");
  await expect(page.getByRole("radio", { name: "Complete app" })).toBeChecked();
  expect(website.events.map((event) => `${event.action} ${event.id}`)).toEqual([
    "use shop",
    "view shop",
  ]);

  // The side panel of BuildIO knows what was saved and used, and marks what is chosen.
  const side = page.getByRole("complementary", {
    name: "Templates and history",
  });
  await expect(side.getByRole("group", { name: "Saved" })).toContainText("AI CRM");
  await expect(
    side.getByRole("group", { name: "Recently used" }).getByRole("button"),
  ).toHaveAttribute("aria-pressed", "true");
  await side.getByRole("button", { name: /^Designer Portfolio/ }).click();
  await expect(page.getByLabel("Describe More")).toHaveValue(
    "A designer portfolio for a small team.",
  );
  await expect(page.getByRole("radio", { name: "Website" })).toBeChecked();
  await side.getByRole("button", { name: /^Start from scratch/ }).click();
  await expect(page.getByLabel("Describe More")).toHaveValue("");
  await side.getByRole("button", { name: "Browse all templates" }).click();
  await expect(page.getByRole("heading", { name: "Start from a template" })).toBeVisible();
});
