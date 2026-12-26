import { expect, test } from "@playwright/test";

test("unknown routes show a recoverable not-found page", async ({ page }) => {
  await page.goto("/not-a-real-route", { waitUntil: "networkidle" });

  await expect(page.getByRole("heading", { name: "Страница не найдена", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "На главную" })).toHaveAttribute("href", "/");
  await expect(page.getByText("Unexpected Application Error")).toHaveCount(0);
});
