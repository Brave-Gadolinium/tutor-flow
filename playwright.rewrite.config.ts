import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e-rewrite",
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:5181",
    trace: "off",
    screenshot: "off",
  },
  webServer: {
    command: "npm run dev:rewrite",
    url: "http://127.0.0.1:5181",
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
