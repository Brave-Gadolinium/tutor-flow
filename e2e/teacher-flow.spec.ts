import { expect, test } from "@playwright/test";
import { openAs } from "./helpers";

async function learningSnapshot(page: import("@playwright/test").Page) {
  return page.evaluate(async () => {
    const { db } = await import("/src/shared/db/appDb.ts");
    const profile = await db.studentProfiles.where("studentId").equals("showcase-artem").first();
    const txs = await db.rewardTransactions.where("studentId").equals("showcase-artem").toArray();
    const homework = await db.homeworkAssignments.where("studentId").equals("showcase-artem").toArray();
    return {
      coins: profile?.coinsBalance ?? 0,
      xp: profile?.xp ?? 0,
      txCount: txs.length,
      rewards: txs.filter((tx) => tx.rewardKind === "coins" && tx.amount > 0 && !tx.reversalOfId).length,
      reviewedHomework: homework.filter((h) => h.status === "reviewed").length,
      submittedHomework: homework.filter((h) => h.status === "submitted").length,
    };
  });
}

test.describe("Сценарий преподавателя: награды и защита от повторов", () => {
  test("итоги урока: выбор уровня награды, начисление уроку и ДЗ, повторная выдача заблокирована", async ({ page }) => {
    await openAs(page, "teacher", "/lessons");
    await expect(page.getByRole("heading", { name: "Мои уроки", level: 1 })).toBeVisible();

    const artemRow = page.locator(".lesson-row").filter({ hasText: "Артём" }).first();
    await expect(artemRow).toContainText("Завершён");
    const before = await learningSnapshot(page);

    await artemRow.getByRole("button", { name: /Итоги урока/ }).click();
    const dialog = page.getByRole("dialog", { name: "Урок завершён" });
    await expect(dialog).toBeVisible();
    await expect(page.getByRole("button", { name: "Закрыть окно награды" })).toBeFocused();

    // Выбираем повышенную награду за урок.
    await dialog.getByRole("radio", { name: /Больше/ }).first().click();
    await expect(dialog.getByRole("radio", { name: /Больше/ }).first()).toHaveAttribute("aria-checked", "true");

    // Раскрываем выбор уровня для домашнего задания и тоже выбираем «Больше».
    await dialog.getByRole("button", { name: "Изменить размер награды за домашнее задание" }).click();
    const hwTiers = dialog.getByRole("radiogroup", { name: "Размер награды за домашнее задание" });
    await expect(hwTiers).toBeVisible();
    await hwTiers.getByRole("radio", { name: "Больше" }).click();
    await expect(hwTiers.getByRole("radio", { name: "Больше" })).toHaveAttribute("aria-checked", "true");

    const submit = dialog.locator(".reward-submit");
    await expect(submit).toHaveAccessibleName(/Выдать награду/);
    await expect(submit).toBeEnabled();
    await submit.click();

    const toast = page.locator(".reward-toast").filter({ hasText: "Награды выданы!" });
    await expect(toast).toBeVisible();
    await expect(submit).toBeDisabled();
    await expect(submit).toContainText("Награда уже выдана");

    const after = await learningSnapshot(page);
    const coinDelta = after.coins - before.coins;
    const xpDelta = after.xp - before.xp;
    // Минимум: 40+40 монет и 200+120 XP; возможен небольшой бонус за новое достижение.
    expect(coinDelta).toBeGreaterThanOrEqual(80);
    expect(xpDelta).toBeGreaterThanOrEqual(320);
    expect(after.reviewedHomework).toBeGreaterThan(before.reviewedHomework);
    expect(after.rewards).toBeGreaterThan(before.rewards);
    await expect(toast).toContainText(`+${coinDelta} монет`);
    await expect(toast).toContainText(`+${xpDelta} XP`);

    // Закрываем по Escape и открываем снова: награда уже выдана, кнопка неактивна.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await artemRow.getByRole("button", { name: /Итоги урока/ }).click();
    const reopened = page.getByRole("dialog", { name: "Урок завершён" });
    await expect(reopened).toBeVisible();
    await expect(reopened.getByRole("button", { name: "Награда уже выдана" })).toBeDisabled();
    await expect(reopened.locator(".reward-homework__amount")).toContainText("40");
    await page.keyboard.press("Escape");
    await expect(reopened).toBeHidden();

    const afterReopen = await learningSnapshot(page);
    expect(afterReopen.coins).toBe(after.coins);
    expect(afterReopen.xp).toBe(after.xp);
    expect(afterReopen.rewards).toBe(after.rewards);
  });

  test("обучающийся видит только своё расписание без кнопок начисления наград", async ({ page }) => {
    await openAs(page, "student", "/lessons");
    await expect(page.getByRole("heading", { name: "Мои уроки", level: 1 })).toBeVisible();
    await expect(page.locator(".lesson-row").first()).toContainText("Артём");
    await expect(page.locator(".lesson-row__finish")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Завершить урок|Итоги урока/ })).toHaveCount(0);

    // Кабинет преподавателя закрыт для ученического режима.
    await page.goto("/teacher/courses");
    await expect(page).toHaveURL(/\/student$/);
    await expect(page.getByRole("heading", { name: "Профиль ученика" })).toBeVisible();
  });
});
