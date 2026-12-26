import { expect, type Page } from "@playwright/test";

export const DEMO_ROLE_KEY = "tutor-flow:demo-role";
export const DEMO_STUDENT_KEY = "tutor-flow:demo-student";

/** Каждый тест получает чистый контекст браузера, поэтому IndexedDB создаётся заново. */
export async function openAs(page: Page, role: "teacher" | "student", path = "/student") {
  await page.addInitScript(
    ([roleKey, roleValue, studentKey]) => {
      localStorage.setItem(roleKey, roleValue);
      localStorage.setItem(studentKey, "showcase-artem");
    },
    [DEMO_ROLE_KEY, role, DEMO_STUDENT_KEY] as const,
  );
  await page.goto(path);
  await expect(page.locator(".game-shell, .page-shell, .app-shell, .boss-page").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}

export async function expectNoHorizontalOverflow(page: Page) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.scrollWidth, "горизонтальный overflow страницы").toBeLessThanOrEqual(metrics.clientWidth + 1);
}

export async function dismissToasts(page: Page) {
  const closers = page.locator(".reward-toast-close");
  for (let count = await closers.count(); count > 0; count -= 1) {
    await closers.first().click({ timeout: 1500 }).catch(() => undefined);
  }
}
