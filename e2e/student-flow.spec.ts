import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow, openAs } from "./helpers";

test.describe("Сквозной сценарий ученика", () => {
  test("профиль → карта → домашнее задание → персонаж и магазин", async ({ page }) => {
    await openAs(page, "student", "/student");

    // 1. Профиль: реальные показатели ученика и отсутствие фантомного скролла.
    await expect(page.getByRole("heading", { name: "Профиль ученика" })).toBeVisible();
    await expect(page.locator(".profile-hero")).toContainText("2 430");
    await expect(page.locator(".profile-hero")).toContainText("XP 7 480 / 7 800");
    await expect(page.locator(".profile-hero")).toContainText("320 XP");
    const profileMetrics = await page.evaluate(() => ({
      sh: document.documentElement.scrollHeight,
      ch: document.documentElement.clientHeight,
    }));
    expect(profileMetrics.sh, "профиль не должен получать лишний вертикальный скролл").toBe(profileMetrics.ch);
    await expectNoHorizontalOverflow(page);

    // 2. Карта курса: переход из CTA, выбор другого узла, корректный «Следующий шаг».
    await page.getByRole("link", { name: /Продолжить обучение/ }).click();
    await expect(page).toHaveURL(/\/student\/course\/showcase-course-math7$/);
    await expect(page.getByRole("heading", { name: "Карта курса" })).toBeVisible();
    await expect(page.locator(".cm-current")).toContainText("Модуль 4. Неравенства");
    const nextStep = page.locator(".cm-next");
    await expect(nextStep).toContainText("Модуль 5. Системы уравнений");
    await page.getByRole("button", { name: /Системы уравнений —/ }).click();
    await expect(page.locator(".cm-current")).toContainText("Модуль 5. Системы уравнений");
    await expect(page.locator(".cm-next")).not.toContainText("Модуль 5.");
    await expect(page.getByRole("button", { name: /Модуль пока закрыт/ })).toBeDisabled();
    await page.locator(".cm-current").click();
    await expect(page.locator(".cm-current")).toContainText("Модуль 4. Неравенства");
    await page.getByRole("button", { name: "Продолжить обучение" }).click();
    await expect(page).toHaveURL(/\/student\/course\/showcase-course-math7\/lesson\?node=showcase-node-4$/);
    await expect(page.getByRole("heading", { name: "Урок", level: 1 })).toBeVisible();
    await page.getByRole("link", { name: "К карте курса" }).click();
    await expect(page).toHaveURL(/\/student\/course\/showcase-course-math7$/);
    await expectNoHorizontalOverflow(page);

    // 3. Домашнее задание: реальная отправка текста и смена статуса на «Проверяется».
    // На карте курса навигация повторяет референс; в раздел ДЗ попадаем через главную.
    await page.getByRole("link", { name: "Главная", exact: true }).click();
    await expect(page).toHaveURL(/\/student$/);
    await page.getByRole("link", { name: "Домашние задания", exact: true }).click();
    await expect(page).toHaveURL(/\/student\/homework$/);
    await expect(page.getByRole("heading", { name: "Домашние задания", level: 1 })).toBeVisible();
    await expect(page.locator(".hw-quest h2")).toHaveText("Собрать мини-проект");
    const beforeGroup = page.locator(".hw-group").filter({ hasText: "Проверяется" });
    const beforeSubmitted = await beforeGroup.locator(".hw-list-item").count();
    await expect(page.locator(".hw-submit")).toBeDisabled();
    const solution = page.getByLabel("Текст решения");
    await solution.fill("Сделал интерактивный проект на React: таймер и список задач. Использовал хуки состояния.");
    await page.getByRole("button", { name: "Добавить ссылку" }).click();
    await page.getByLabel("Ссылка на работу").fill("https://github.com/example/student-project");
    await page.locator('.hw-editor__attachments input[type="file"]').setInputFiles({
      name: "solution.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4 tutor-flow-test"),
    });
    await expect(page.getByRole("link", { name: "Скачать файл solution.pdf" })).toBeVisible();
    await expect(page.locator(".hw-submit")).toBeEnabled();
    // Форматирование работает по выделенному фрагменту, а не по всему тексту.
    await solution.fill("Привет мир");
    await solution.evaluate((el: HTMLTextAreaElement) => {
      el.focus();
      el.setSelectionRange(0, 6);
    });
    await page.getByRole("button", { name: "Жирный", exact: true }).click();
    await expect(solution).toHaveValue("**Привет** мир");
    await solution.fill("Интерактивный проект: таймер и список задач. Ссылка на исходники приложена.");
    await page.locator(".hw-submit").click();
    await expect(page.locator(".reward-toast").first()).toContainText("Работа отправлена на проверку");
    await expect(page.locator(".quest-status-pill")).toContainText("Проверяется");
    await expect(page.locator(".hw-submit")).toBeDisabled();
    await expect(page.locator(".hw-submit")).toContainText("Отправлено на проверку");
    const storedAttachment = await page.evaluate(async () => {
      const { db } = await import("/src/shared/db/appDb.ts");
      const submitted = await db.homeworkAssignments
        .where("studentId")
        .equals("showcase-artem")
        .filter((item) => item.status === "submitted" && item.attachments?.length === 1)
        .first();
      return submitted?.attachments?.[0]?.name;
    });
    expect(storedAttachment).toBe("solution.pdf");
    const afterSubmitted = await page.locator(".hw-group").filter({ hasText: "Проверяется" }).locator(".hw-list-item").count();
    expect(afterSubmitted).toBe(beforeSubmitted + 1);
    await expectNoHorizontalOverflow(page);

    // 4. Персонаж и магазин: покупка блокируется при нехватке монет, покупка списывает реальный баланс.
    await page.goto("/student/achievements");
    await expect(page.locator(".char-wallet")).toContainText("2 430");
    await expect(page.getByRole("heading", { name: "Достижения" })).toBeVisible();
    const invTabs = page.locator(".char-inventory").getByRole("tablist", { name: "Категории инвентаря" });
    await expect(invTabs.getByRole("tab", { name: "Рамки" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".inv-grid .inv-tile")).toHaveCount(6);
    await page.getByRole("button", { name: "Лазурная рамка — не куплено" }).click();
    await page.locator(".char-equip-btn").click();
    await expect(page.locator(".char-wallet")).toContainText("2 180");
    await expect(page.locator(".char-equip-btn")).toContainText("Снять");
    await expect(page.getByRole("button", { name: "Лазурная рамка — экипировано" })).toBeVisible();

    // Вкладки магазина фильтруют каталог; после покупки кнопка «Куплено».
    const shop = page.locator(".char-shop");
    await shop.getByRole("tab", { name: "Рамки" }).click();
    await expect(shop.locator(".shop-card")).toHaveCount(6);
    await expect(shop.locator(".shop-card").filter({ hasText: "Лазурная рамка" }).getByRole("button", { name: "Куплено" })).toBeDisabled();

    // Покупка второй рамки списывает цену из каталога (1 500), а не фиксированную сумму.
    await page.getByRole("button", { name: "Элитная рамка — не куплено" }).click();
    await page.locator(".char-equip-btn").click();
    await expect(page.locator(".char-wallet")).toContainText("680");
    await expect(page.getByRole("button", { name: "Элитная рамка — экипировано" })).toBeVisible();

    // Недостаток средств: выбираем «Звёздную рамку» (1 100) при балансе 680 — баланс не меняется.
    await page.getByRole("button", { name: "Звёздная рамка — не куплено" }).click();
    await page.locator(".char-equip-btn").click();
    await expect(page.locator(".reward-toast").filter({ hasText: "Пока не хватает монет" })).toBeVisible();
    await expect(page.locator(".char-wallet")).toContainText("680");
    await expectNoHorizontalOverflow(page);
  });
});
