import { expect, openProject, runAction, test } from "../testing/serve";
import { CODE, giveCode, it, openBrowser, signInButton } from "../testing/website";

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
  await expect(page.getByLabel("1,250 credits")).toBeVisible();
  await page.getByRole("button", { name: "Account menu" }).click();
  await expect(page.getByText("ada@example.com")).toBeVisible();

  // Loading the window again does not ask again.
  await page.reload();
  await expect(page.getByLabel("1,250 credits")).toBeVisible();
  // The page never gets the token.
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain("T1");

  website.ended = true;
  await page.reload();
  await expect(page.getByText("Your AakaarIO session has ended.")).toBeVisible();
  await expect(signInButton(page)).toBeVisible();

  website.ended = false;
  await openBrowser(page);
  await giveCode(page, CODE);
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("button", { name: "Sign Out" }).click();
  await expect(signInButton(page)).toBeVisible();
});

it("asks to sign in before it opens the last project again", async ({ page, core, website }) => {
  void website;
  await page.goto(core.url);
  await openBrowser(page);
  await giveCode(page, CODE);
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("button", { name: "Open folder…" }).click();
  await page.getByLabel("Path of the folder").fill(core.root);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tree")).toBeVisible();
  // Signed in, the project comes back.
  await page.reload();
  await expect(page.getByRole("tree")).toBeVisible();
  await runAction(page, "Sign out of AakaarIO");
  await page.waitForTimeout(300);
  await page.reload();
  await expect(signInButton(page)).toBeVisible();
  await expect(page.getByRole("tree")).toHaveCount(0);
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
