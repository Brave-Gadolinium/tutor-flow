import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { openAs } from "./helpers";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoAxeViolations(page: import("@playwright/test").Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  const summary = results.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(" ")) }));
  expect(summary, `Нарушения WCAG на экране «${label}»`).toEqual([]);
}

const studentRoutes = [
  ["профиль ученика", "/student"],
  ["карта курса", "/student/course/showcase-course-math7"],
  ["домашние задания", "/student/homework"],
  ["персонаж и магазин", "/student/achievements"],
  ["подготовка к контрольной", "/student/course/showcase-course-math7/boss?node=showcase-node-7"],
] as const;

test("ученические экраны не имеют нарушений WCAG A/AA", async ({ page }) => {
  test.setTimeout(120_000);
  await openAs(page, "student", "/student");
  for (const [label, route] of studentRoutes) {
    await page.goto(route, { waitUntil: "networkidle" });
    await page.waitForTimeout(900);
    await expectNoAxeViolations(page, label);
  }
});

test("кабинет преподавателя и модалки не имеют нарушений WCAG A/AA", async ({ page }) => {
  test.setTimeout(120_000);
  await openAs(page, "teacher", "/lessons");
  await page.waitForTimeout(900);
  await expectNoAxeViolations(page, "уроки преподавателя");
  for (const [label, route] of [["главная преподавателя", "/"], ["курсы преподавателя", "/teacher/courses"]] as const) {
    await page.goto(route, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    await expectNoAxeViolations(page, label);
  }
  await page.goto("/lessons", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /Итоги урока/ }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectNoAxeViolations(page, "модалка награды за урок");
});

test("основные поля управления имеют явные доступные имена", async ({ page }) => {
  await openAs(page, "teacher", "/lessons");
  await page.goto("/calendar", { waitUntil: "networkidle" });
  await expect(page.getByLabel("Ученик для фильтра")).toBeVisible();
  await expect(page.getByLabel("Статус занятия для фильтра")).toBeVisible();

  await page.goto("/students", { waitUntil: "networkidle" });
  await expect(page.getByLabel("Поиск по ученикам")).toBeVisible();
});

test("список достижений сохраняет иерархию заголовков", async ({ page }) => {
  await openAs(page, "student", "/student");
  await page.goto("/student/achievements", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Список достижений", level: 2 })).toBeAttached();
  const levels = await page.locator("h1, h2, h3, h4, h5, h6").evaluateAll((nodes) =>
    nodes.map((node) => Number(node.tagName.slice(1))),
  );
  expect(levels.indexOf(3)).toBeGreaterThanOrEqual(0);
  expect(levels.indexOf(2)).toBeLessThan(levels.indexOf(3));
});
