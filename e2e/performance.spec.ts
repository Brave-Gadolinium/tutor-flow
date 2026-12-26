import { expect, test } from "@playwright/test";
import { openAs } from "./helpers";

test("analytics charts mount without invalid dimensions", async ({ page }) => {
  const chartWarnings: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "warning" && message.text().includes("chart should be greater than 0")) {
      chartWarnings.push(message.text());
    }
  });

  await openAs(page, "teacher", "/lessons");
  await page.goto("/analytics", { waitUntil: "networkidle" });
  await page.waitForTimeout(1000);

  expect(chartWarnings).toEqual([]);
});
