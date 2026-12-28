import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"];

test("T04: оболочка преподавателя на 1440px — активный раздел, переходы, отсутствие переполнения и нарушений axe", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/students");
  await expect(page.locator(".tf-shell")).toBeVisible();
  await expect(page.locator(".tf-sidebar")).toBeVisible();
  await expect(page.locator(".tf-mobile-nav")).toBeHidden();
  await expect(page.getByRole("heading", { level: 1, name: "Ученики" })).toBeVisible();
  await expect(page.locator(".tf-sidebar").getByRole("link", { name: /Ученики/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const width = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(width).toBeLessThanOrEqual(0);

  await page.locator(".tf-sidebar").getByRole("link", { name: /Расписание/ }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByRole("heading", { level: 1, name: "Календарь уроков" })).toBeVisible();
  await expect(page.locator(".tf-sidebar").getByRole("link", { name: /Расписание/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.locator(".tf-sidebar").getByRole("link", { name: /Ученики/ })).not.toHaveAttribute(
    "aria-current",
    "page",
  );

  await page.screenshot({ path: "docs/rewrite/checks/stage7/shell-calendar-1440.png" });
  // Контент старого календаря (FullCalendar) получит доступность вместе со своим Txx;
  // здесь проверяем оболочку T04: ориентиры, заголовок страницы, действия, навигацию.
  const axe = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .include(".tf-sidebar")
    .include(".tf-topbar")
    .include(".tf-page-head")
    .include(".tf-mobile-nav")
    .analyze();
  expect(axe.violations).toEqual([]);
});

test("T04: на 390px работает нижняя навигация и меню «Ещё» без переполнения", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/students");
  await expect(page.locator(".tf-shell")).toBeVisible();
  await expect(page.locator(".tf-sidebar")).toBeHidden();
  await expect(page.locator(".tf-mobile-nav")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Ученики" })).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(width).toBeLessThanOrEqual(0);
  await page.screenshot({ path: "docs/rewrite/checks/stage7/shell-students-390.png" });

  const more = page.locator(".tf-mobile-nav").getByRole("button", { name: "Ещё" });
  await more.click();
  const dialog = page.getByRole("dialog", { name: "Ещё" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("link", { name: /Аналитика дохода/ })).toBeVisible();
  await expect(dialog.getByRole("link", { name: /Настройки/ })).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Демо-режим" })).toBeVisible();
  const box = await dialog.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(-1);
  expect(box!.x + box!.width).toBeLessThanOrEqual(391);
  expect(box!.y + box!.height).toBeLessThanOrEqual(845);
  await page.screenshot({ path: "docs/rewrite/checks/stage7/shell-more-390.png" });
  const axe = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .include(".tf-mobile-bar")
    .include(".tf-topbar")
    .include(".tf-page-head")
    .include(".tf-mobile-nav")
    .include(".tf-dialog-overlay")
    .analyze();
  expect(axe.violations).toEqual([]);

  await dialog.getByRole("link", { name: /Аналитика дохода/ }).click();
  await expect(page).toHaveURL(/\/analytics$/);
  await expect(page.getByRole("heading", { level: 1, name: "Аналитика дохода" })).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".tf-mobile-nav").getByRole("link", { name: /Доходы/ })).toHaveCount(0);
});

test("T04: на 768px планшет использует компактную оболочку без переполнения", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/students");
  await expect(page.locator(".tf-shell")).toBeVisible();
  await expect(page.locator(".tf-sidebar")).toBeHidden();
  await expect(page.locator(".tf-mobile-bar")).toBeVisible();
  await expect(page.locator(".tf-mobile-nav")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Ученики" })).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(width).toBeLessThanOrEqual(0);
  await page.screenshot({ path: "docs/rewrite/checks/stage7/shell-students-768.png" });
  await page.locator(".tf-mobile-nav").getByRole("link", { name: /Расписание/ }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByRole("heading", { level: 1, name: "Календарь уроков" })).toBeVisible();
  await expect(page.locator(".tf-mobile-nav").getByRole("link", { name: /Расписание/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("T04: демо-роль переключается между преподавателем и учеником без реальной авторизации", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator(".tf-shell")).toBeVisible();
  await page.getByRole("combobox", { name: "Демо-режим" }).selectOption("student");
  await expect(page.locator(".tf-student-shell")).toBeVisible();
  await expect(page.locator(".game-shell")).toHaveCount(0);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Режим преподавателя" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(".tf-shell")).toBeVisible();
});
