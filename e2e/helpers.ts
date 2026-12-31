import { expect, type Page } from "@playwright/test";

export async function openPublicPage(page: Page, path = "/login"): Promise<void> {
  await page.goto(path);
  await expect(page.locator("main").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}
