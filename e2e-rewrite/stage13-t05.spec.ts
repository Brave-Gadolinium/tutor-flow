import { mkdirSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

interface StoredRecord {
  [key: string]: unknown;
}

async function readStore(page: Page, store: string): Promise<StoredRecord[]> {
  return page.evaluate(async (storeName) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("tutor-flow-db");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    try {
      return await new Promise<StoredRecord[]>((resolve, reject) => {
        const tx = database.transaction(storeName, "readonly");
        const request = tx.objectStore(storeName).getAll();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result as StoredRecord[]);
      });
    } finally {
      database.close();
    }
  }, store);
}

async function openStudents(page: Page) {
  await page.goto("/students");
  await expect(page.locator(".tf-shell")).toBeVisible();
  await expect(page.locator(".tf-student-card")).toHaveCount(4);
}

async function createStudent(
  page: Page,
  input: { name: string; rate?: string; contacts?: string; notes?: string; active?: boolean },
) {
  await page.locator(".tf-page-head").getByRole("button", { name: "Новый ученик" }).click();
  const dialog = page.getByRole("dialog", { name: "Новый ученик" });
  await expect(dialog).toBeVisible();
  const name = dialog.getByRole("textbox", { name: "Имя" });
  await expect(name).toBeFocused();
  await name.fill(input.name);
  if (input.rate) await dialog.getByRole("spinbutton", { name: "Ставка за час, ₽" }).fill(input.rate);
  if (input.contacts) await dialog.getByRole("textbox", { name: "Контакты" }).fill(input.contacts);
  if (input.notes) await dialog.getByRole("textbox", { name: "Заметки" }).fill(input.notes);
  if (input.active === false) {
    await dialog.getByRole("checkbox", { name: /Ученик активен/ }).uncheck();
  }
  await dialog.getByRole("button", { name: "Добавить ученика" }).click();
  await expect(dialog).toBeHidden();
}

async function expectNoHorizontalOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    offenders: Array.from(document.querySelectorAll<HTMLElement>("body *"))
      .filter((element) => {
        const style = getComputedStyle(element);
        if (style.position === "fixed" || style.position === "absolute" || style.visibility === "hidden") {
          return false;
        }
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.right > window.innerWidth + 1;
      })
      .slice(0, 5)
      .map((element) => `${element.tagName.toLowerCase()}.${element.className}`),
  }));
  expect(metrics.scrollWidth, `${label}: ${metrics.offenders.join(", ")}`).toBeLessThanOrEqual(
    metrics.innerWidth,
  );
}

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoAxeViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(
    results.violations.map((violation) => ({
      page: label,
      id: violation.id,
      impact: violation.impact,
      targets: violation.nodes.map((node) => node.target.join(" ")),
    })),
  ).toEqual([]);
}

test("T05 / F01: список, поиск, неактивный ученик, пустая карточка и клавиатурный вход", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudents(page);
  await expect(page.getByRole("heading", { level: 1, name: "Ученики" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "База учеников" })).toHaveCount(0);
  await expect(page.locator(".tf-page-head").getByRole("button", { name: "Новый ученик" })).toHaveCount(1);
  await expect(page.locator(".tf-directory").getByRole("button", { name: "Новый ученик" })).toHaveCount(0);
  await expect(page.locator(".tf-directory__summary")).toHaveText("4 ученика · активных 4");

  const artem = page.locator(".tf-student-card").filter({ hasText: "Артём" });
  await expect(artem).toContainText("Активен");
  await expect(artem).toContainText("Уровень 12 · 7 480 XP · 2 430 монет");
  await expect(artem).toContainText("1 600,00 ₽");
  await expect(artem).toContainText("Нет долга");
  await expect(artem).toContainText("9 331,00 ₽");
  await expect(artem).toContainText("2 урока");

  const search = page.getByLabel("Поиск по ученикам");
  await expect(search).toHaveAttribute("placeholder", "Имя, контакты или заметка");
  await search.fill("  АРТЁМ  ");
  await expect(page.locator(".tf-student-card")).toHaveCount(1);
  await expect(page.locator(".tf-directory__summary")).toHaveText("Найдено: 1");
  await search.fill("такого запроса нет");
  await expect(page.locator(".tf-student-card")).toHaveCount(0);
  await expect(page.getByText("Ничего не найдено", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Очистить поиск" }).click();
  await expect(page.locator(".tf-student-card")).toHaveCount(4);
  await expect(search).toHaveValue("");

  await createStudent(page, {
    name: "Илья Пауза Синтетический",
    rate: "1800",
    contacts: "ilya@example.test",
    notes: "Занятия офлайн",
    active: false,
  });
  const rows = page.locator(".tf-student-card");
  await expect(rows).toHaveCount(5);
  await expect(page.locator(".tf-directory__summary")).toHaveText("5 учеников · активных 4");
  const paused = rows.filter({ hasText: "Илья Пауза Синтетический" });
  await expect(paused).toContainText("Пауза");
  await expect(paused).toContainText("1 800,00 ₽");
  await expect(paused).toContainText("Учебный профиль ещё не создан");
  await expect(paused).toContainText("ilya@example.test");
  // Сортировка: активные выше паузы, поэтому новый неактивный ученик — последний.
  await expect(rows.last()).toContainText("Илья Пауза Синтетический");
  const stored = (await readStore(page, "students")).find(
    (item) => item.name === "Илья Пауза Синтетический",
  );
  expect(stored).toMatchObject({ isActive: false, defaultHourlyRate: 1800 });
  const storedId = String(stored?.id ?? "");
  expect((await readStore(page, "studentProfiles")).some((item) => item.studentId === storedId)).toBe(false);

  await search.fill("офлайн");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Илья Пауза Синтетический");
  await search.fill("ilya@example.test");
  await expect(rows).toHaveCount(1);
  await search.fill("");
  await expect(rows).toHaveCount(5);

  // Клавиатурный вход в карточку: строка — обычная кнопка, а не только mouse click.
  await paused.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/students/${storedId}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Карточка ученика" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Илья Пауза Синтетический" })).toBeVisible();
  await expect(page.locator(".tf-page-actions")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Новый ученик" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Новый урок" })).toHaveCount(0);
  await expect(page.locator(".tf-student-hero")).toContainText("Пауза");
  await expect(page.locator(".tf-learning-snapshot")).toHaveCount(0);
  await expect(page.getByText("У этого ученика пока нет уроков", { exact: true })).toBeVisible();
  await expect(page.getByText("История оплат пока пуста", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Закрыть весь долг" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Добавить урок", exact: true })).toBeEnabled();
  await page.screenshot({
    path: path.resolve("docs/rewrite/checks/stage13/shots/t05-paused-card-empty.png"),
    fullPage: true,
  });
});

test("T05 / F01: активный ученик — урок, долг, закрытие по денежному контракту, оплата и reload", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudents(page);
  await createStudent(page, {
    name: "Долг T05 Синтетический",
    rate: "2100",
    contacts: "debt-t05@example.test",
    notes: "Проверка оплаты",
  });
  const row = page.locator(".tf-student-card").filter({ hasText: "Долг T05 Синтетический" });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(/\/students\/[^/]+$/);
  await expect(page.getByRole("heading", { level: 1, name: "Карточка ученика" })).toBeVisible();
  await expect(page.locator(".tf-page-actions")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Новый ученик" })).toHaveCount(0);
  const studentId = new URL(page.url()).pathname.split("/").pop() ?? "";
  const storedBefore = (await readStore(page, "students")).find((item) => item.id === studentId);
  expect(storedBefore).toBeDefined();
  const profileBefore = (await readStore(page, "studentProfiles")).find(
    (item) => item.studentId === studentId,
  );
  expect(profileBefore).toMatchObject({ level: 1, xp: 0, coinsBalance: 0 });

  const stat = (label: string) => page.locator(".tf-stat-tile").filter({ hasText: label });
  await expect(stat("Ставка за час")).toContainText("2 100,00 ₽");
  await expect(stat("Текущий долг")).toContainText("Нет долга");
  await expect(stat("Заплатил всего")).toContainText("0,00 ₽");
  await expect(stat("Ближайших уроков")).toContainText("0");
  await expect(page.getByRole("button", { name: "Закрыть весь долг" })).toBeDisabled();
  const snapshot = page.locator(".tf-learning-snapshot");
  await expect(snapshot).toBeVisible();
  await expect(snapshot).toContainText("Прогресс ученика");
  await expect(snapshot.locator(".tf-snapshot-grid")).toContainText("Уровень");
  await expect(snapshot.locator(".tf-snapshot-grid")).toContainText("1");
  await expect(snapshot.locator(".tf-snapshot-grid")).toContainText("0 XP");
  await expect(snapshot.locator(".tf-snapshot-grid")).toContainText("0 дней");
  await expect(snapshot).toContainText("Курс пока не назначен");

  await page.getByRole("button", { name: "Добавить урок", exact: true }).click();
  const title = page.locator("#lesson-title");
  await expect(title).toBeVisible();
  const price = page
    .locator("form .field")
    .filter({ hasText: "Цена по каждому ученику" })
    .locator('input[type="number"]')
    .first();
  // Форма сначала применяет preset и пересчитывает цену; ввод до reset потерялся бы.
  await expect(price).toHaveValue("2100");
  await price.fill("2500");
  await title.fill("Урок для оплаты T05");
  await expect(title).toHaveValue("Урок для оплаты T05");
  await page.getByRole("button", { name: "Создать урок" }).click();
  await expect(title).toBeHidden();

  // После завершения урока глобальный баннер самозанятости тоже содержит
  // название урока, поэтому строку истории ищем только в её карточке.
  const lessonsCard = page.locator(".tf-activity-card").filter({ hasText: "История уроков" });
  const lessonRow = lessonsCard.getByRole("button", { name: /Урок для оплаты T05/ });
  await expect(lessonRow).toBeVisible();
  await expect(lessonRow).toContainText("2 500,00 ₽");
  await expect(lessonRow).toContainText("Запланирован");
  await lessonRow.click();
  const occurrence = page.getByRole("dialog", { name: "Карточка урока" });
  await expect(occurrence).toBeVisible();
  await occurrence.locator("#occurrence-status").selectOption("completed");
  await occurrence.getByRole("button", { name: "Сохранить изменения" }).click();
  await expect
    .poll(
      async () =>
        (await readStore(page, "lessonOverrides")).find((item) => item.title === "Урок для оплаты T05")
          ?.status,
    )
    .toBe("completed");
  await occurrence.getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(occurrence).toBeHidden();

  await expect(stat("Текущий долг")).toContainText("2 500,00 ₽");
  await expect(page.getByRole("button", { name: "Закрыть весь долг" })).toBeEnabled();
  await expect(lessonRow).toContainText("Завершён");
  await expect(lessonRow).toContainText("Не оплачен");
  await expect(lessonRow).toContainText("Не внесён в самозанятость");
  await page.screenshot({
    path: path.resolve("docs/rewrite/checks/stage13/shots/t05-card-debt.png"),
    fullPage: true,
  });

  await page.getByRole("button", { name: "Закрыть весь долг" }).click();
  await expect(
    page.getByText("Весь долг закрыт: оплаты созданы по существующим правилам. Данные обновлены."),
  ).toBeVisible();
  await expect(stat("Текущий долг")).toContainText("Нет долга");
  await expect(stat("Заплатил всего")).toContainText("2 500,00 ₽");
  await expect(page.getByRole("button", { name: "Закрыть весь долг" })).toBeDisabled();
  await expect(lessonRow).toContainText("Оплачен");
  await expect(lessonRow).not.toContainText("Не оплачен");
  const paymentsCard = page.locator(".tf-activity-card").filter({ hasText: "История оплат" });
  const paymentRows = paymentsCard.locator(".tf-payment-row");
  await expect(paymentRows).toHaveCount(1);
  await expect(paymentRows.first()).toContainText("Урок для оплаты T05");
  await expect(paymentRows.first()).toContainText("2 500,00 ₽");
  await expect(paymentRows.first()).toContainText("Оплата");

  const payments = (await readStore(page, "payments")).filter((item) => item.studentId === studentId);
  expect(payments).toHaveLength(1);
  expect(payments[0]).toMatchObject({ amount: 2500, studentId });
  const lessons = (await readStore(page, "lessonOverrides")).filter((item) =>
    String(item.title).includes("Урок для оплаты T05"),
  );
  expect(lessons).toHaveLength(1);
  const charges = lessons[0].participantCharges as Array<Record<string, unknown>>;
  expect(charges[0]).toMatchObject({ studentId, finalPrice: 2500, isPaid: true, paymentId: payments[0].id });
  // Денежные операции не начисляют учебные награды.
  const profileAfter = (await readStore(page, "studentProfiles")).find(
    (item) => item.studentId === studentId,
  );
  expect(profileAfter).toMatchObject({ level: 1, xp: 0, coinsBalance: 0 });
  expect((await readStore(page, "rewardTransactions")).filter((item) => item.studentId === studentId)).toEqual([]);

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Карточка ученика" })).toBeVisible();
  await expect(page.locator(".tf-page-actions")).toHaveCount(0);
  await expect(stat("Текущий долг")).toContainText("Нет долга");
  await expect(stat("Заплатил всего")).toContainText("2 500,00 ₽");
  await expect(page.locator(".tf-payment-row")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Закрыть весь долг" })).toBeDisabled();
});

test("T05 / F13: профиль Артёма сверяется с ledger, переключение демо-ученика и reload", async ({
  page,
  context,
}) => {
  await context.addInitScript(() => {
    if (!localStorage.getItem("tutor-flow:demo-role")) {
      localStorage.setItem("tutor-flow:demo-role", "student");
    }
    if (!localStorage.getItem("tutor-flow:demo-student")) {
      localStorage.setItem("tutor-flow:demo-student", "showcase-artem");
    }
  });
  await page.goto("/student");
  await expect(page.locator(".tf-student-shell")).toBeVisible();
  await expect(page.locator(".game-shell")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Профиль ученика" })).toBeVisible();
  const profilePage = page.locator(".tf-profile");
  await expect(profilePage.locator(".tf-profile-hero h2")).toHaveText("Артём");
  await expect(profilePage.locator(".tf-profile-level")).toHaveText(/Уровень\s*12/);
  await expect(profilePage.locator(".tf-profile-xp")).toContainText("7 480 / 7 800 XP");
  await expect(profilePage.locator(".tf-profile-xp")).toContainText("До 13 уровня осталось 320 XP.");
  const stat = (label: string) => profilePage.locator(".tf-profile-stat").filter({ hasText: label });
  await expect(stat("Монеты")).toContainText("2 430");
  await expect(stat("Серия занятий")).toContainText("7 дней");
  await expect(stat("Достижения")).toContainText("4 / 7");
  const next = profilePage.locator(".tf-profile-next");
  await expect(next.locator("h3")).toHaveText("Времена в английском: практика и реальные примеры");
  await expect(next).toContainText("45 минут");
  await expect(next).toContainText(/29 декабря/);
  const goal = profilePage.locator(".tf-profile-goal");
  await expect(goal).toContainText("Математика. 7 класс");
  await expect(goal.locator("h3")).toHaveText("Закрыть «Неравенства»");
  await expect(goal).toContainText("3 из 7 шагов");
  await expect(goal).toContainText("43%");
  const homework = profilePage.locator(".tf-profile-homework");
  await expect(homework.locator("li")).toHaveCount(3);
  const achievements = profilePage.locator(".tf-profile-achievements__grid");
  await expect(achievements.locator(".tf-profile-achievement")).toHaveCount(4);
  await expect(achievements.locator(".tf-profile-achievement.is-unlocked")).toHaveCount(2);
  await expect(profilePage).toContainText("4 из 7 открыто");

  const profiles = await readStore(page, "studentProfiles");
  const rewards = await readStore(page, "rewardTransactions");
  const artem = profiles.find((item) => item.studentId === "showcase-artem");
  expect(artem).toMatchObject({ level: 12, xp: 7480, coinsBalance: 2430 });
  const sum = (kind: string) =>
    rewards
      .filter((item) => item.studentId === "showcase-artem" && item.rewardKind === kind)
      .reduce((total, item) => total + Number(item.amount), 0);
  expect(sum("coins")).toBe(artem?.coinsBalance);
  expect(sum("xp")).toBe(artem?.xp);
  expect(await page.evaluate(() => localStorage.getItem("tutor-flow:demo-student"))).toBe("showcase-artem");

  const select = profilePage.locator("#tf-profile-student");
  await expect(select).toBeVisible();
  await select.selectOption("showcase-sofia");
  await expect(profilePage.locator(".tf-profile-hero h2")).toHaveText("София");
  const sofia = profiles.find((item) => item.studentId === "showcase-sofia");
  expect(sofia).toBeDefined();
  await expect(profilePage.locator(".tf-profile-level")).toContainText(String(sofia?.level));
  await expect(profilePage.locator(".tf-profile-xp")).toContainText(
    `${sofia?.xp} `.replace(/\B(?=(\d{3})+(?!\d))/g, " "),
  );
  await expect(stat("Монеты")).toContainText(
    String(sofia?.coinsBalance).replace(/\B(?=(\d{3})+(?!\d))/g, " "),
  );
  await expect.poll(async () => page.evaluate(() => localStorage.getItem("tutor-flow:demo-student"))).toBe("showcase-sofia");
  await page.reload();
  await expect(page.locator(".tf-profile-hero h2")).toHaveText("София");
  await expect(profilePage.locator("#tf-profile-student")).toHaveValue("showcase-sofia");
});

test("T05 / F13: новый ученик без курса не получает выдуманных данных; пустой набор активных", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openStudents(page);
  await createStudent(page, { name: "Профиль Без Курса Синтетический" });
  const created = (await readStore(page, "students")).find(
    (item) => item.name === "Профиль Без Курса Синтетический",
  );
  expect(created).toBeDefined();
  await page.evaluate(() => {
    localStorage.setItem("tutor-flow:demo-student", "showcase-artem");
  });
  await page.locator(".tf-topbar").getByRole("combobox", { name: "Демо-режим" }).selectOption("student");
  await page.goto("/student");
  await expect(page.locator(".tf-student-shell")).toBeVisible();
  const profilePage = page.locator(".tf-profile");
  await profilePage.locator("#tf-profile-student").selectOption(String(created?.id));
  await expect(profilePage.locator(".tf-profile-hero h2")).toHaveText("Профиль Без Курса Синтетический");
  await expect(profilePage.locator(".tf-profile-level")).toHaveText(/Уровень\s*1/);
  await expect(profilePage.locator(".tf-profile-xp")).toContainText("0 / ");
  const stat = (label: string) => profilePage.locator(".tf-profile-stat").filter({ hasText: label });
  await expect(stat("Монеты")).toContainText("0");
  await expect(stat("Серия занятий")).toContainText("0 дней");
  await expect(stat("Достижения")).toContainText("0 / 7");
  await expect(profilePage.locator(".tf-profile-next")).toHaveCount(0);
  await expect(profilePage.locator(".tf-profile-goal")).toHaveCount(0);
  await expect(profilePage.locator(".tf-profile-empty").filter({ hasText: "Ближайших уроков нет" })).toBeVisible();
  await expect(profilePage.locator(".tf-profile-empty").filter({ hasText: "Курс пока не назначен" })).toBeVisible();
  await expect(profilePage.locator(".tf-profile-empty").filter({ hasText: "Активных заданий нет" })).toBeVisible();
  await expect(profilePage).not.toContainText("Времена в английском");
  await expect(profilePage).not.toContainText("Английский язык");
  await expect(profilePage).not.toContainText("Закрыть «Неравенства»");
  await expect(profilePage.locator(".tf-profile-goal__course")).toHaveCount(0);
  const createdProfile = (await readStore(page, "studentProfiles")).find(
    (item) => item.studentId === created?.id,
  );
  expect(createdProfile).toMatchObject({ level: 1, xp: 0, coinsBalance: 0 });

  await page.evaluate(async () => {
    const { db } = await import("/src/shared/db/appDb.ts");
    await db.transaction("rw", [db.studentProfiles, db.students], async () => {
      await db.studentProfiles.clear();
      await db.students.clear();
    });
  });
  await expect(page.getByText("Нет активного учебного профиля", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Профиль ученика" })).toBeVisible();
  await expect(page.locator(".tf-profile-hero")).toHaveCount(0);
});

test("T05: 1440 / 768 / 390 / 320 — список, карточка и профиль без переполнения и нарушений axe", async ({
  browser,
}) => {
  const shots = path.resolve("docs/rewrite/checks/stage13/shots");
  mkdirSync(shots, { recursive: true });
  for (const viewport of [
    { width: 1440, height: 900, label: "1440" },
    { width: 768, height: 1024, label: "768" },
    { width: 390, height: 844, label: "390" },
    { width: 320, height: 700, label: "320" },
  ]) {
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      locale: "ru-RU",
      timezoneId: "Europe/Moscow",
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    try {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await openStudents(page);
      await expectNoHorizontalOverflow(page, `students ${viewport.label}`);
      await page.screenshot({
        path: path.join(shots, `t05-students-${viewport.label}.png`),
        fullPage: true,
      });
      await expectNoAxeViolations(page, `students ${viewport.label}`);

      await page.locator(".tf-student-card").filter({ hasText: "Артём" }).click();
      await expect(page.locator(".tf-student-page")).toBeVisible();
      await expect(page.getByRole("heading", { level: 2, name: "Артём" })).toBeVisible();
      await expect(page.locator(".tf-page-actions")).toHaveCount(0);
      await expectNoHorizontalOverflow(page, `card ${viewport.label}`);
      await page.screenshot({
        path: path.join(shots, `t05-card-${viewport.label}.png`),
        fullPage: true,
      });
      await expectNoAxeViolations(page, `card ${viewport.label}`);

      await page.evaluate(() => {
        localStorage.setItem("tutor-flow:demo-role", "student");
        localStorage.setItem("tutor-flow:demo-student", "showcase-artem");
      });
      await page.goto("/student");
      await expect(page.locator(".tf-profile-hero h2")).toHaveText("Артём");
      await expectNoHorizontalOverflow(page, `profile ${viewport.label}`);
      await page.screenshot({
        path: path.join(shots, `t05-profile-${viewport.label}.png`),
        fullPage: true,
      });
      await expectNoAxeViolations(page, `profile ${viewport.label}`);
      expect(errors, `page errors ${viewport.label}`).toEqual([]);
    } finally {
      await context.close();
    }
  }
});
