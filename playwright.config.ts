import { defineConfig } from "@playwright/test";

// Start the stack first: e2e/stack.sh up
process.loadEnvFile("e2e/.output/stack.env");

export default defineConfig({
  testDir: "e2e",
  outputDir: "e2e/.output/results",
  // The tests share one queue and one lab.
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 20_000 },
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: {
    actionTimeout: 10_000,
    baseURL: "http://127.0.0.1:8080",
    permissions: ["clipboard-read", "clipboard-write"],
    screenshot: "only-on-failure",
  },
});
