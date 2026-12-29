import { expect } from "../testing/serve";
import { it, signIn } from "../testing/website";

const IDEA =
  "A booking app for my yoga studio: a class schedule people can sign up for, with accounts, a contact form and pricing.";

it("describes a project and gets the plan for it", async ({ page, core, website }) => {
  await page.goto(core.url);
  await signIn(page);
  await expect(page.getByRole("heading", { name: "What do you want to build?" })).toBeVisible();
  const send = page.getByRole("button", { name: "Create my website" });
  await expect(send).toBeDisabled();
  await expect(page.getByText("The more detail, the better")).toBeVisible();

  // The arrow keys move between the kinds, and the button follows.
  await page.getByRole("radio", { name: "Website" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Complete app" })).toBeChecked();
  await expect(page.getByLabel("What the backend is for")).toBeVisible();

  await page.getByLabel("Describe what you want to build").fill(IDEA);
  await expect(page.getByText("Looking good")).toBeVisible();
  await expect(page.getByText("Contact / booking form")).toBeVisible();
  await page.keyboard.press("Control+Enter");

  const plan = page.getByRole("region", { name: "Plan" });
  await expect(plan).toContainText("Schedule (/schedule)");
  await expect(plan).toContainText("GET /classes");
  await expect(plan).toContainText("teacher");
  expect(website.described).toEqual([IDEA]);

  await page.getByLabel("Describe what you want to build").fill(`${IDEA} And a blog.`);
  await expect(plan).toContainText("You changed the description since.");

  // The description and the history are there again after a new start.
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.getByLabel("Describe what you want to build")).toHaveValue(`${IDEA} And a blog.`);
  const history = page.getByRole("complementary", { name: "History" });
  await expect(history).toContainText("Complete app · just now");
  await page.getByLabel("Describe what you want to build").fill("");
  await history.getByRole("button", { name: /^A booking app/ }).click();
  await expect(page.getByLabel("Describe what you want to build")).toHaveValue(IDEA);
  await history.getByRole("button", { name: "Clear all" }).click();
  await expect(history).toContainText("kept here, on this computer");
});

it("says why there is no plan, and keeps what was written", async ({ page, core, website }) => {
  website.blueprint = [402, { code: "NO_CREDITS", message: "You are out of credits." }];
  await page.goto(core.url);
  await signIn(page);
  await page.getByRole("button", { name: "Bakery shop with prices" }).click();
  await page.getByRole("button", { name: "Create my website" }).click();
  await expect(page.getByRole("alert")).toHaveText("You are out of credits.");
  await expect(page.getByLabel("Describe what you want to build")).toHaveValue(/neighbourhood bakery/);

  // A session that ended leads back to signing in.
  website.ended = true;
  website.blueprint = [401, {}];
  await page.getByRole("button", { name: "Create my website" }).click();
  await expect(page.getByRole("button", { name: "Sign in with AakaarIO" })).toBeVisible();
});
