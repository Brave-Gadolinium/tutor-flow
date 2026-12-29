import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("F24: уроки преподавателя остаются в контрастной тёмной оболочке до переноса страницы", async ({
  page,
}) => {
  await page.goto("/lessons");
  await expect(page.locator(".game-shell.game-lessons:not(.game-student)")).toBeVisible();
  await expect(page.locator(".tf-shell")).toHaveCount(0);
  await expect(page.locator(".game-main h1", { hasText: "Мои уроки" })).toBeVisible();
  await expect(page.locator(".game-side")).toBeVisible();
  await expect(page.locator(".lessons-side .lessons-side__title")).toBeVisible();

  // Проверяем именно тот экран, который ранее оказался нечитаемым в светлой оболочке.
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    results.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      targets: violation.nodes.map((node) => node.target.join(" ")),
    })),
  ).toEqual([]);
});

test("доступное имя бренда совпадает с видимым текстом", async ({ page }) => {
  await page.goto("/students");
  const brand = page.locator(".tf-sidebar .tf-brand");
  await expect(brand).toBeVisible();
  await expect(brand).toHaveAccessibleName("Tutor Flow Кабинет преподавателя");
  await expect(brand).not.toHaveAttribute("aria-label", /./);

  const results = await new AxeBuilder({ page })
    .withRules(["label-content-name-mismatch"])
    .analyze();
  expect(results.violations).toEqual([]);
});

test("F11: ученику без курса заранее объясняется недоступность награды за урок", async ({
  page,
}) => {
  await page.goto("/students");
  await expect(page.locator(".tf-shell")).toBeVisible();
  await expect(page.getByRole("button", { name: /Артём/ })).toBeVisible();
  await page.locator(".tf-page-head").getByRole("button", { name: "Новый ученик" }).click();
  const createDialog = page.getByRole("dialog", { name: "Новый ученик" });
  await createDialog.getByRole("textbox", { name: "Имя" }).fill("Без Курса Синтетический");
  await createDialog.getByRole("button", { name: "Добавить ученика" }).click();
  await expect(createDialog).toBeHidden();

  await page.getByRole("button", { name: /Без Курса Синтетический/ }).click();
  await expect(page).toHaveURL(/\/students\/[^/]+$/);
  await page.getByRole("button", { name: "Добавить урок", exact: true }).click();
  const title = page.locator("#lesson-title");
  await expect(title).toBeVisible();
  const price = page
    .locator("form .field")
    .filter({ hasText: "Цена по каждому ученику" })
    .locator('input[type="number"]')
    .first();
  // Ждём применения черновика формы до ввода: поздний reset очистил бы поля.
  await expect(price).toHaveValue("1500");
  await title.fill("Урок без курса");
  await page.getByRole("button", { name: "Создать урок" }).click();
  await expect(title).toBeHidden();

  await page.goto("/lessons");
  const lessonRow = page.locator(".lesson-row").filter({ hasText: "Урок без курса" });
  await expect(lessonRow).toBeVisible();
  await lessonRow.getByRole("button", { name: /Завершить урок/ }).click();
  const rewardDialog = page.getByRole("dialog", { name: "Урок завершён" });
  const submit = rewardDialog.locator(".reward-submit");
  await expect(submit).toBeDisabled();
  await expect(submit).toContainText("Награда недоступна");
  await expect(rewardDialog.locator("#reward-availability-note")).toHaveText(
    "Назначьте ученику курс, чтобы определить награду за урок и домашнее задание.",
  );
  await expect(submit).toHaveAttribute("aria-describedby", "reward-availability-note");
  await page.keyboard.press("Escape");
  await expect(rewardDialog).toBeHidden();
});
