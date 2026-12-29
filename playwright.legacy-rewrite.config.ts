import { defineConfig, devices } from "@playwright/test";

/**
 * Старые сквозные сценарии, запущенные против production-сборки пилотной
 * оболочки (VITE_REWRITE_SHELL=1). Сервер поднимается отдельно:
 * `npm run preview:rewrite` после `npm run build:rewrite`.
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:5182";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 8_000 },
  reporter: [["list"]],
  use: {
    baseURL,
    ...devices["Desktop Chrome"],
    headless: true,
    viewport: { width: 1440, height: 900 },
    locale: "ru-RU",
    timezoneId: "Europe/Moscow",
    reducedMotion: "reduce",
    actionTimeout: 8_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
