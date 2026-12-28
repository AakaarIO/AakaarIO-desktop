import { defineConfig } from "@playwright/test";

/** Runs the UI in a browser against the real core. Build the CLI first: `npm run e2e` does. */
export default defineConfig({
  testDir: "src",
  testMatch: "**/*.e2e.ts",
  timeout: 30_000,
  use: {
    actionTimeout: 5_000,
    // Set CHROMIUM_PATH to use an installed browser instead of Playwright's download.
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: {
    command: "npm run dev",
    url: "http://127.0.0.1:1420",
    reuseExistingServer: true,
  },
});
