import { expect, test, type Page } from "@playwright/test";
import { openAs } from "./helpers";

const BOSS_URL = "/student/course/showcase-course-math7/boss?node=showcase-node-7";

async function unlockFirstSixModules(page: Page) {
  const statuses = await page.evaluate(async () => {
    const { completeNodeForStudent } = await import("/src/shared/services/progressionService.ts");
    for (const position of [4, 5, 6]) {
      await completeNodeForStudent("showcase-artem", `showcase-node-${position}`);
    }
    const { db } = await import("/src/shared/db/appDb.ts");
    const rows = await db.studentNodeProgress.where("studentId").equals("showcase-artem").toArray();
    return rows.map((row) => `${row.nodeId}:${row.status}`);
  });
  expect(statuses).toContain("showcase-node-6:completed");
}

async function bossSnapshot(page: Page) {
  return page.evaluate(async () => {
    const { db } = await import("/src/shared/db/appDb.ts");
    const profile = await db.studentProfiles.where("studentId").equals("showcase-artem").first();
    const attempts = await db.bossAttempts.where("studentId").equals("showcase-artem").toArray();
    const progress = await db.studentNodeProgress
      .where("studentId").equals("showcase-artem").filter((p) => p.nodeId === "showcase-node-7").first();
    return {
      coins: profile?.coinsBalance ?? 0,
      xp: profile?.xp ?? 0,
      attempts: attempts.length,
      nodeStatus: progress?.status,
    };
  });
}

test.describe("Ледяной босс: доступ, попытки и награда", () => {
  test("закрытый босс недоступен, после прохождения награда начисляется один раз", async ({ page }) => {
    await openAs(page, "student", BOSS_URL);
    const start = page.locator(".boss-start");
    const hint = page.locator("#boss-start-hint");
    await expect(start).toBeDisabled();
    await expect(hint).toContainText("Босс ещё закрыт");
    expect((await bossSnapshot(page)).attempts, "заблокированная контрольная не должна создавать попыток").toBe(0);

    await unlockFirstSixModules(page);
    await page.reload({ waitUntil: "networkidle" });
    await expect(start).toBeEnabled();
    await expect(hint).toContainText("3 вопроса");
    const before = await bossSnapshot(page);

    await start.click();
    const dialog = page.locator(".boss-quiz");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Вопрос 1 из 3" })).toBeVisible();

    // Фокус внутри диалога, Escape закрывает и возвращает его на кнопку запуска.
    await expect(dialog.locator(".boss-quiz__options button").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(start).toBeFocused();

    await start.click();
    await expect(dialog).toBeVisible();
    // Вопрос 1: 2x + 5 = 17 → B 6.
    await dialog.locator(".boss-quiz__options button").filter({ hasText: /^\s*B\s*6\s*$/ }).click();
    await expect(dialog.locator(".boss-quiz__feedback")).toContainText("Верно!");
    await dialog.getByRole("button", { name: /Следующий вопрос/ }).click();
    // Вопрос 2: график y = 2x − 3 проходит через (−1; −5).
    await dialog.locator(".boss-quiz__options button").filter({ hasText: "(−1; −5)" }).click();
    await expect(dialog.locator(".boss-quiz__feedback")).toContainText("Верно!");
    await dialog.getByRole("button", { name: /Следующий вопрос/ }).click();
    // Вопрос 3: система x + y = 5, x − y = 1 → (3; 2).
    await dialog.locator(".boss-quiz__options button").filter({ hasText: "(3; 2)" }).click();
    await dialog.getByRole("button", { name: /Узнать результат/ }).click();

    await expect(dialog.getByRole("heading", { name: "Победа над боссом!" })).toBeVisible();
    await expect(dialog.locator(".boss-quiz__score")).toHaveText("3 из 3 верных ответов");
    await expect(dialog.locator(".boss-quiz__outcome")).toContainText("Начислено 200 монет и 190 XP. Включая бонус за новое достижение!");
    await expect(dialog.getByRole("button", { name: "Пройти ещё раз" })).toHaveCount(0);

    const after = await bossSnapshot(page);
    // 100 стандарт + 50 за безупречное прохождение + 50/40 за достижение «Победитель босса».
    expect(after.coins - before.coins).toBe(200);
    expect(after.xp - before.xp).toBe(190);
    expect(after.attempts).toBe(1);
    expect(after.nodeStatus).toBe("completed");

    await dialog.getByRole("button", { name: "К карте курса" }).click();
    await expect(page).toHaveURL(/\/student\/course\/showcase-course-math7$/);

    // Повторный вход: босс уже побеждён, повторное начисление невозможно.
    await page.goto(BOSS_URL);
    await expect(start).toBeDisabled();
    await expect(hint).toContainText("уже пройдена");
    const final = await bossSnapshot(page);
    expect(final.coins).toBe(after.coins);
    expect(final.xp).toBe(after.xp);
    expect(final.attempts).toBe(1);
  });

  test("неудачная попытка расходует попытку, возвращает выбор и не начисляет награду", async ({ page }) => {
    await openAs(page, "student", BOSS_URL);
    await unlockFirstSixModules(page);
    await page.reload({ waitUntil: "networkidle" });
    const start = page.locator(".boss-start");
    await expect(start).toBeEnabled();
    const before = await bossSnapshot(page);

    await start.click();
    const dialog = page.locator(".boss-quiz");
    await dialog.locator(".boss-quiz__options button").filter({ hasText: /^\s*A\s*4\s*$/ }).click();
    await expect(dialog.locator(".boss-quiz__feedback")).toContainText("Не совсем.");
    await dialog.getByRole("button", { name: /Следующий вопрос/ }).click();
    await dialog.locator(".boss-quiz__options button").filter({ hasText: "(0; 3)" }).click();
    await expect(dialog.locator(".boss-quiz__feedback")).toContainText("Правильный ответ");
    await dialog.getByRole("button", { name: /Следующий вопрос/ }).click();
    await dialog.locator(".boss-quiz__options button").filter({ hasText: "(2; 3)" }).click();
    await dialog.getByRole("button", { name: /Узнать результат/ }).click();

    await expect(dialog.getByRole("heading", { name: "Босс оказался силён" })).toBeVisible();
    await expect(dialog.locator(".boss-quiz__score")).toHaveText("0 из 3 верных ответов");
    const retry = dialog.getByRole("button", { name: "Пройти ещё раз" });
    await expect(retry).toBeVisible();
    await expect(retry).toBeFocused();

    const after = await bossSnapshot(page);
    expect(after.attempts).toBe(1);
    expect(after.coins).toBe(before.coins);
    expect(after.xp).toBe(before.xp);
    expect(after.nodeStatus).not.toBe("completed");

    await retry.click();
    await expect(dialog.getByRole("heading", { name: "Вопрос 1 из 3" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(start).toBeEnabled();
    await expect(page.locator(".boss-attempts")).toContainText("2");
  });
});
