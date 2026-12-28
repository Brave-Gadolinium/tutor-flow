import { expect, test } from "@playwright/test";
import { openAs } from "./helpers";

const studentRoutes = [
  "/student",
  "/lessons",
  "/student/course/showcase-course-math7",
  "/student/course/showcase-course-math7/lesson?node=showcase-node-4",
  "/student/homework",
  "/student/achievements",
  "/student/course/showcase-course-math7/boss?node=showcase-node-7",
];

test("ученические страницы используют единый shell и бренд", async ({ page }) => {
  await openAs(page, "student", "/student");

  for (const route of studentRoutes) {
    await page.goto(route, { waitUntil: "networkidle" });
    await expect(page.locator(".game-shell.game-student")).toHaveCount(1);
    await expect(page.locator(".game-student .game-side .game-brand")).toContainText("Tutor Flow");
  }
});

test("teacher shell не получает ученические стили", async ({ page }) => {
  await openAs(page, "teacher", "/lessons");
  await expect(page.locator(".game-shell.game-student")).toHaveCount(0);
  await expect(page.locator(".game-shell:not(.game-student) .game-side")).toBeVisible();
});

test("ученический shell сохраняет один и тот же сайдбар на всех маршрутах", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAs(page, "student", "/student");

  let sidebarWidth: number | undefined;
  for (const route of studentRoutes) {
    await page.goto(route, { waitUntil: "networkidle" });

    const sidebar = page.locator(".game-student .game-side");
    await expect(sidebar).toHaveCount(1);
    await expect(sidebar.locator(".game-brand")).toHaveCount(1);
    await expect(sidebar.locator(".game-nav__item")).toHaveCount(5);
    await expect(sidebar.locator(".game-side__planet, .game-side__role, .game-side__settings")).toHaveCount(0);

    const layout = await page.locator(".game-student").evaluate((shell) => {
      const side = shell.querySelector<HTMLElement>(".game-side")?.getBoundingClientRect();
      const main = shell.querySelector<HTMLElement>(".game-main")?.getBoundingClientRect();
      return { sidebarWidth: side?.width ?? 0, mainLeft: main?.left ?? 0, sidebarRight: side?.right ?? 0 };
    });
    sidebarWidth ??= layout.sidebarWidth;
    expect(Math.abs(layout.sidebarWidth - sidebarWidth)).toBeLessThan(1);
    expect(layout.mainLeft).toBeGreaterThanOrEqual(layout.sidebarRight - 1);
  }
});

test("бренд и навигация ученика не исчезают на узком экране", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openAs(page, "student", "/student");

  await expect(page.locator(".game-student .game-side .game-brand")).toBeVisible();
  await expect(page.locator(".game-student .game-side .game-nav__item")).toHaveCount(5);
});
