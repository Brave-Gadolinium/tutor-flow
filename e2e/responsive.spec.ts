import { expect, test } from "@playwright/test";
import { openAs } from "./helpers";

const teacherRoutes = ["/", "/calendar", "/students", "/analytics", "/settings", "/teacher/courses"];

test("teacher routes do not overflow the document on supported narrow viewports", async ({ page }) => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 768, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await openAs(page, "teacher", "/lessons");
    for (const route of teacherRoutes) {
      await page.goto(route, { waitUntil: "networkidle" });
      await page.waitForTimeout(500);
      const metrics = await page.evaluate(() => ({
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));
      if (metrics.scrollWidth > metrics.clientWidth + 1) {
        throw new Error(`${route} overflows at ${viewport.width}px: ${JSON.stringify(metrics)}`);
      }
    }
  }
});
