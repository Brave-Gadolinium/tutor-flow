import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"];

test("T04/T09: skip-link ведёт к основному содержимому с клавиатуры", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/students");
  await expect(page.locator(".tf-shell")).toBeVisible();

  await page.keyboard.press("Tab");
  const focused = await page.evaluate(() => ({
    tag: document.activeElement?.tagName,
    className: (document.activeElement as HTMLElement | null)?.className ?? "",
    text: document.activeElement?.textContent ?? "",
  }));
  expect(focused.tag).toBe("A");
  expect(focused.className).toContain("tf-skip-link");
  expect(focused.text).toContain("Перейти к содержимому");

  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.id))
    .toBe("tf-main");
});

test("T04/T09: выбранная демо-роль сохраняется после перезагрузки, а ученик не получает преподавательскую форму", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/students");
  await expect(page.locator(".tf-shell")).toBeVisible();

  await page.getByRole("combobox", { name: "Демо-режим" }).selectOption("student");
  await expect(page.locator(".tf-student-shell")).toBeVisible();
  await expect(page.locator(".game-shell")).toHaveCount(0);

  await page.reload();
  await expect(page.locator(".tf-student-shell")).toBeVisible();
  await expect(page.locator(".game-shell")).toHaveCount(0);
  expect(
    await page.evaluate(() => localStorage.getItem("tutor-flow:demo-role")),
  ).toBe("student");

  await page.goto("/students");
  await expect(page.locator(".tf-student-shell")).toBeVisible();
  await expect(page.getByRole("button", { name: "Новый ученик" })).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Это ограничение представления локального MVP, а не серверное разграничение доступа.
});

test("F01/T09: диалог ученика объявляет обязательные поля, изолирует фон и проходит axe с ошибкой валидации", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/students");
  await expect(page.locator(".tf-shell")).toBeVisible();
  await expect(page.getByRole("button", { name: /Артём/ })).toBeVisible();
  const opener = page.locator(".tf-page-head").getByRole("button", { name: "Новый ученик" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Новый ученик" });
  await expect(dialog).toBeVisible();
  const name = dialog.getByRole("textbox", { name: "Имя" });
  const rate = dialog.getByRole("spinbutton", { name: "Ставка за час, ₽" });
  await expect(name).toHaveAttribute("required", "");
  await expect(rate).toHaveAttribute("required", "");
  await expect.poll(() => page.evaluate(() => document.getElementById("root")?.inert)).toBe(true);

  await name.fill("Анна Синтетическая");
  await rate.fill("-10");
  await dialog.getByRole("button", { name: "Добавить ученика" }).click();
  await expect(dialog.getByText("Ставка не может быть отрицательной")).toBeVisible();
  await expect(dialog).toBeVisible();

  const axe = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .include(".tf-dialog-overlay")
    .analyze();
  expect(axe.violations).toEqual([]);
  await page.screenshot({
    path: "docs/rewrite/checks/stage9/dialog-validation-390.png",
    fullPage: false,
  });

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.getElementById("root")?.inert)).toBe(false);
});

test("F01/T09: быстрая повторная отправка формы создаёт ровно одну запись и переживает перезагрузку", async ({
  page,
}) => {
  await page.goto("/students");
  await expect(page.getByRole("button", { name: /Артём/ })).toBeVisible();
  await page.locator(".tf-page-head").getByRole("button", { name: "Новый ученик" }).click();
  const dialog = page.getByRole("dialog", { name: "Новый ученик" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Имя" }).fill("Однократная Запись Синтетическая");

  const form = dialog.locator("form");
  await form.evaluate((node) => {
    const htmlForm = node as HTMLFormElement;
    htmlForm.requestSubmit();
    htmlForm.requestSubmit();
    htmlForm.requestSubmit();
  });
  await expect(dialog).toBeHidden();
  const row = page.getByRole("button", { name: /Однократная Запись Синтетическая/ });
  await expect(row).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole("button", { name: /Однократная Запись Синтетическая/ })).toHaveCount(1);
});
