import { chromium, expect } from "@playwright/test";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Приёмочный прогон production-сборки пилота против реального браузера.
 * Запуск: `npm run preview:rewrite` (порт 5182) уже поднят, затем
 * `node scripts/acceptance-rewrite.mjs`. Данные синтетические, создаются
 * в свежем временном профиле Chromium и исчезают вместе с ним.
 */
const BASE = process.env.ACCEPTANCE_URL ?? "http://127.0.0.1:5182";
const OUT = path.resolve("docs/rewrite/checks/stage11");
const SHOTS = path.join(OUT, "acceptance");
const STORES = [
  "students",
  "recurringLessons",
  "lessonOverrides",
  "payments",
  "settings",
  "studentProfiles",
  "courses",
  "courseNodes",
  "studentNodeProgress",
  "lessonAttendances",
  "homeworkAssignments",
  "homeworkSubmissions",
  "rewardTransactions",
  "achievements",
  "studentAchievements",
  "characterItems",
  "studentInventoryItems",
  "bossAttempts",
  "levelUpEvents",
];

function moscowToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" }).format(new Date());
}

async function readStores(page, names = STORES) {
  return page.evaluate(async (storeNames) => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open("tutor-flow-db");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    try {
      const result = {};
      for (const name of storeNames) {
        result[name] = await new Promise((resolve, reject) => {
          const tx = database.transaction(name, "readonly");
          const request = tx.objectStore(name).getAll();
          request.onerror = () => reject(request.error);
          request.onsuccess = () => resolve(request.result);
        });
      }
      return result;
    } finally {
      database.close();
    }
  }, names);
}

async function counts(page) {
  const snapshot = await readStores(page);
  return Object.fromEntries(STORES.map((name) => [name, snapshot[name].length]));
}

const results = [];
const observations = [];

async function run(browser, { id, role, title, viewport = { width: 1440, height: 900 }, init, fn }) {
  const context = await browser.newContext({
    viewport,
    locale: "ru-RU",
    timezoneId: "Europe/Moscow",
    reducedMotion: "reduce",
    acceptDownloads: true,
  });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console.error: ${message.text()}`);
  });
  const started = Date.now();
  try {
    const detail = await fn(page, errors);
    if (errors.length) throw new Error(`Ошибки страницы: ${errors.join(" | ")}`);
    results.push({ id, role, title, status: "passed", ms: Date.now() - started, detail: detail ?? "" });
    console.log(`PASS ${id} ${title}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    results.push({
      id,
      role,
      title,
      status: "failed",
      ms: Date.now() - started,
      error: message.split("\n").slice(0, 8).join(" | "),
    });
    console.error(`FAIL ${id} ${title}: ${message.split("\n")[0]}`);
    try {
      await page.screenshot({ path: path.join(SHOTS, `FAIL-${id}.png`), fullPage: false });
    } catch {
      // Диагностический снимок не должен маскировать исходную ошибку.
    }
  } finally {
    await context.close();
  }
}

async function waitSeededStudents(page) {
  await page.goto(`${BASE}/students`, { waitUntil: "networkidle" });
  await expect(page.locator(".tf-shell")).toBeVisible();
  await expect(page.getByRole("button", { name: /Артём/ })).toBeVisible();
}

async function createStudent(page, values) {
  await page.locator(".tf-page-head").getByRole("button", { name: "Новый ученик" }).click();
  const dialog = page.getByRole("dialog", { name: "Новый ученик" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Имя" }).fill(values.name);
  await dialog.getByRole("spinbutton", { name: "Ставка за час, ₽" }).fill(String(values.rate));
  await dialog.getByRole("textbox", { name: "Контакты" }).fill(values.contacts ?? "");
  await dialog.getByRole("textbox", { name: "Заметки" }).fill(values.notes ?? "");
  await dialog.getByRole("button", { name: "Добавить ученика" }).click();
  await expect(dialog).toBeHidden();
}

const browser = await chromium.launch({ headless: true });
await fs.mkdir(SHOTS, { recursive: true });

try {
  await run(browser, {
    id: "A01",
    role: "Преподаватель",
    title: "Ученик: создать, найти, изменить и перечитать после перезагрузки",
    async fn(page) {
      await waitSeededStudents(page);
      const before = await counts(page);
      await page.screenshot({ path: path.join(SHOTS, "teacher-students-1440.png") });
      await createStudent(page, {
        name: "  Приёмочный Ученик  ",
        rate: 2400,
        contacts: "acceptance@example.test",
        notes: "Приёмочная синтетика",
      });
      let state = await readStores(page);
      const student = state.students.find((entry) => entry.name === "Приёмочный Ученик");
      expect(student).toBeTruthy();
      expect(student).toMatchObject({
        contacts: "acceptance@example.test",
        notes: "Приёмочная синтетика",
        defaultHourlyRate: 2400,
        isActive: true,
      });
      const profile = state.studentProfiles.find((entry) => entry.studentId === student.id);
      expect(profile).toMatchObject({ displayName: "Приёмочный Ученик", level: 1, xp: 0, coinsBalance: 0 });
      expect(state.students).toHaveLength(before.students + 1);
      expect(state.studentProfiles).toHaveLength(before.studentProfiles + 1);
      const row = page.getByRole("button", { name: /Приёмочный Ученик/ });
      await expect(row).toBeVisible();
      await page.reload({ waitUntil: "networkidle" });
      await expect(row).toBeVisible();
      const search = page.getByPlaceholder("Поиск по имени, контактам, заметкам");
      await search.fill("Приёмочная синтетика");
      await expect(row).toBeVisible();
      await expect(page.getByRole("button", { name: /Артём/ })).toHaveCount(0);
      await search.fill("acceptance@example.test");
      await expect(row).toBeVisible();
      await search.fill("нет-такого-запроса");
      await expect(page.getByText("Ничего не найдено")).toBeVisible();
      await search.fill("");
      await row.click();
      await expect(page).toHaveURL(new RegExp(`/students/${student.id}$`));
      await expect(page.getByRole("heading", { name: "Приёмочный Ученик" })).toBeVisible();
      await page.getByRole("button", { name: "Редактировать" }).click();
      const edit = page.getByRole("dialog", { name: "Редактировать ученика" });
      await expect(edit).toBeVisible();
      await expect(edit.getByRole("textbox", { name: "Имя" })).toHaveValue("Приёмочный Ученик");
      await edit.getByRole("textbox", { name: "Контакты" }).fill("updated@example.test");
      await edit.getByRole("textbox", { name: "Заметки" }).fill("Обновлённая приёмочная синтетика");
      await edit.getByRole("button", { name: "Сохранить изменения" }).click();
      await expect(edit).toBeHidden();
      state = await readStores(page);
      expect(state.students.find((entry) => entry.id === student.id)).toMatchObject({
        name: "Приёмочный Ученик",
        contacts: "updated@example.test",
        defaultHourlyRate: 2400,
        createdAt: student.createdAt,
      });
      expect(state.studentProfiles.filter((entry) => entry.studentId === student.id)).toHaveLength(1);
      return `создан ${student.id}; активный профиль создан, поиск по заметкам и контактам, правка и reload подтверждены`;
    },
  });

  await run(browser, {
    id: "A02",
    role: "Преподаватель",
    title: "Недопустимый ввод: пустое имя и отрицательная ставка не создают запись",
    async fn(page) {
      await waitSeededStudents(page);
      const before = await counts(page);
      await page.locator(".tf-page-head").getByRole("button", { name: "Новый ученик" }).click();
      const dialog = page.getByRole("dialog", { name: "Новый ученик" });
      await dialog.getByRole("textbox", { name: "Имя" }).fill("");
      await dialog.getByRole("button", { name: "Добавить ученика" }).click();
      await expect(dialog.getByText("Введите имя ученика")).toBeVisible();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("textbox", { name: "Имя" }).fill("Отрицательный Тест Синтетический");
      await dialog.getByRole("spinbutton", { name: "Ставка за час, ₽" }).fill("-10");
      await dialog.getByRole("button", { name: "Добавить ученика" }).click();
      await expect(dialog.getByText("Ставка не может быть отрицательной")).toBeVisible();
      expect(await counts(page)).toEqual(before);
      await dialog.getByRole("button", { name: "Отмена" }).click();
      await expect(dialog).toBeHidden();
      return "оба сообщения показаны в диалоге, число записей во всех 19 таблицах не изменилось";
    },
  });

  await run(browser, {
    id: "A03",
    role: "Преподаватель",
    title: "Ученик → урок → завершение → долг → оплата → повторное чтение",
    async fn(page) {
      await waitSeededStudents(page);
      await createStudent(page, {
        name: "Ученик Приёмки Сквозной",
        rate: 2400,
        contacts: "flow@example.test",
        notes: "Синтетика: урок и оплата",
      });
      let state = await readStores(page);
      const student = state.students.find((entry) => entry.name === "Ученик Приёмки Сквозной");
      expect(student).toBeTruthy();
      await page.goto(`${BASE}/students/${student.id}`, { waitUntil: "networkidle" });
      await expect(page.getByRole("heading", { name: "Ученик Приёмки Сквозной" })).toBeVisible();
      await page.getByRole("button", { name: "Добавить урок", exact: true }).click();
      await expect(page.locator("#lesson-title")).toBeVisible();
      const today = moscowToday();
      const participant = page.locator(`#lesson-title`).locator("xpath=ancestor::form").locator(`input[type="checkbox"][value="${student.id}"]`);
      await expect(participant).toBeChecked();
      const price = page.locator("form .field").filter({ hasText: "Цена по каждому ученику" }).locator('input[type="number"]').first();
      await expect(price).toBeVisible();
      // Форма асинхронно применяет черновик и пересчитывает цену из ставки;
      // дождаться расчёта нужно до ввода, иначе поздний reset очистит поля.
      await expect(price).toHaveValue("2400");
      const initialPrice = await price.inputValue();
      await page.locator("#lesson-title").fill("Приёмочный урок: дроби");
      await page.locator("#lesson-date").fill(today);
      await page.locator("#lesson-time").fill("13:30");
      await page.locator("#lesson-duration").fill("60");
      await price.fill("2500");
      await expect(page.locator("#lesson-title")).toHaveValue("Приёмочный урок: дроби");
      await page.getByRole("button", { name: "Создать урок" }).click();
      await expect(page.locator("#lesson-title")).toBeHidden();
      await expect
        .poll(async () => (await readStores(page, ["lessonOverrides"])).lessonOverrides.filter((item) => item.title === "Приёмочный урок: дроби").length)
        .toBe(1);
      state = await readStores(page);
      let lesson = state.lessonOverrides.find((item) => item.title === "Приёмочный урок: дроби");
      const charge = lesson.participantCharges.find((item) => item.studentId === student.id);
      expect(lesson).toMatchObject({ status: "scheduled", durationMin: 60 });
      expect(lesson.startsAt).toBe(new Date(`${today}T13:30:00+03:00`).toISOString());
      expect(charge).toMatchObject({ studentId: student.id, hourlyRateSnapshot: 2400, finalPrice: 2500, isPaid: false });
      const beforeRewardProfile = state.studentProfiles.find((item) => item.studentId === student.id);

      await page.goto(`${BASE}/lessons`, { waitUntil: "networkidle" });
      await expect(page.locator(".game-shell.game-lessons:not(.game-student)")).toBeVisible();
      await expect(page.locator(".tf-shell")).toHaveCount(0);
      const lessonRow = page.locator(".lesson-row").filter({ hasText: "Приёмочный урок: дроби" });
      await expect(lessonRow).toBeVisible();
      await expect(lessonRow).toContainText("Запланирован");
      await page.screenshot({ path: path.join(SHOTS, "teacher-lessons-after-fix-1440.png") });
      await lessonRow.getByRole("button", { name: /Завершить урок/ }).click();
      const rewardDialog = page.getByRole("dialog", { name: "Урок завершён" });
      await expect(rewardDialog).toBeVisible();
      state = await readStores(page);
      lesson = state.lessonOverrides.find((item) => item.title === "Приёмочный урок: дроби");
      expect(lesson.status).toBe("completed");
      expect(state.lessonAttendances.find((item) => item.lessonOverrideId === lesson.id && item.studentId === student.id)).toMatchObject({ status: "present" });

      // Награда — отдельная игровая операция. Для нового ученика без курса
      // проверяем, что интерфейс заранее объясняет недоступность действия.
      const rewardButton = rewardDialog.locator(".reward-submit");
      await expect(rewardButton).toBeDisabled();
      await expect(rewardButton).toContainText("Награда недоступна");
      const availabilityNote = rewardDialog.locator("#reward-availability-note");
      await expect(availabilityNote).toBeVisible();
      await expect(availabilityNote).toContainText("Назначьте ученику курс");
      await expect(rewardButton).toHaveAttribute("aria-describedby", "reward-availability-note");
      state = await readStores(page);
      const afterRewardProfile = state.studentProfiles.find((item) => item.studentId === student.id);
      expect(afterRewardProfile).toMatchObject({ coinsBalance: beforeRewardProfile.coinsBalance, xp: beforeRewardProfile.xp });
      expect(state.rewardTransactions.filter((item) => item.studentId === student.id)).toHaveLength(0);
      observations.push("A03 (бизнес-правило): награда за урок определяется курсом ученика. Для нового ученика без курса кнопка заранее заблокирована («Награда недоступна»), показана причина «Назначьте ученику курс…»; награда и баланс не изменены. Награда ученику с курсом проверена в A04.");
      await page.screenshot({ path: path.join(SHOTS, "teacher-reward-new-student-1440.png") });
      await page.keyboard.press("Escape");
      await expect(rewardDialog).toBeHidden();

      await page.goto(`${BASE}/students/${student.id}`, { waitUntil: "networkidle" });
      await expect(page.getByRole("heading", { name: "Ученик Приёмки Сквозной" })).toBeVisible();
      await page.getByRole("button", { name: "Закрыть весь долг" }).click();
      await expect
        .poll(async () => (await readStores(page, ["payments"])).payments.filter((item) => item.studentId === student.id).length)
        .toBe(1);
      state = await readStores(page);
      lesson = state.lessonOverrides.find((item) => item.id === lesson.id);
      const paidCharge = lesson.participantCharges.find((item) => item.studentId === student.id);
      const payment = state.payments.find((item) => item.studentId === student.id);
      expect(paidCharge.isPaid).toBe(true);
      expect(paidCharge.paymentId).toBe(payment.id);
      expect(payment).toMatchObject({ studentId: student.id, lessonOverrideId: lesson.id, amount: 2500 });
      const finalProfile = state.studentProfiles.find((item) => item.studentId === student.id);
      expect(finalProfile.coinsBalance).toBe(beforeRewardProfile.coinsBalance);
      expect(finalProfile.xp).toBe(beforeRewardProfile.xp);
      await page.reload({ waitUntil: "networkidle" });
      await expect(page.getByRole("heading", { name: "Ученик Приёмки Сквозной" })).toBeVisible();
      state = await readStores(page);
      expect(state.payments.filter((item) => item.studentId === student.id)).toHaveLength(1);
      expect(state.lessonOverrides.find((item) => item.id === lesson.id).participantCharges.find((item) => item.studentId === student.id).isPaid).toBe(true);
      return `урок ${lesson.id}: цена по умолчанию ${initialPrice} → итоговая 2500, проведён и посещён; оплата 2500 связана с уроком; повторная загрузка сохраняет; кошелёк игры не изменился (${finalProfile.coinsBalance} монет, ${finalProfile.xp} XP)`;
    },
  });

  await run(browser, {
    id: "A04",
    role: "Преподаватель",
    title: "Успеваемость ученика с курсом: итоги урока начисляют награду",
    async fn(page) {
      await page.goto(`${BASE}/lessons`, { waitUntil: "networkidle" });
      await expect(page.locator(".game-shell.game-lessons:not(.game-student)")).toBeVisible();
      const artemRow = page.locator(".lesson-row").filter({ hasText: "Артём" }).first();
      await expect(artemRow).toContainText("Завершён");
      let state = await readStores(page);
      const beforeProfile = state.studentProfiles.find((item) => item.studentId === "showcase-artem");
      const beforeTx = state.rewardTransactions.filter((item) => item.studentId === "showcase-artem").length;
      await artemRow.getByRole("button", { name: /Итоги урока/ }).click();
      const dialog = page.getByRole("dialog", { name: "Урок завершён" });
      await expect(dialog).toBeVisible();
      await page.screenshot({ path: path.join(SHOTS, "teacher-reward-dialog-1440.png") });
      await dialog.getByRole("radio", { name: /Больше/ }).first().click();
      await expect(dialog.getByRole("radio", { name: /Больше/ }).first()).toHaveAttribute("aria-checked", "true");
      await dialog.locator(".reward-submit").click();
      await expect(page.locator(".reward-toast").filter({ hasText: "Награды выданы!" })).toBeVisible();
      await expect(dialog.locator(".reward-submit")).toBeDisabled();
      await expect(dialog.locator(".reward-submit")).toContainText("Награда уже выдана");
      state = await readStores(page);
      const afterProfile = state.studentProfiles.find((item) => item.studentId === "showcase-artem");
      const afterTx = state.rewardTransactions.filter((item) => item.studentId === "showcase-artem").length;
      expect(afterProfile.coinsBalance - beforeProfile.coinsBalance).toBeGreaterThanOrEqual(40);
      expect(afterProfile.xp - beforeProfile.xp).toBeGreaterThanOrEqual(200);
      expect(afterTx).toBeGreaterThan(beforeTx);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await artemRow.getByRole("button", { name: /Итоги урока/ }).click();
      const reopened = page.getByRole("dialog", { name: "Урок завершён" });
      await expect(reopened.locator(".reward-submit")).toBeDisabled();
      await page.keyboard.press("Escape");
      const unchanged = await readStores(page);
      expect(unchanged.studentProfiles.find((item) => item.studentId === "showcase-artem")).toMatchObject({
        coinsBalance: afterProfile.coinsBalance,
        xp: afterProfile.xp,
      });
      return `начислено +${afterProfile.coinsBalance - beforeProfile.coinsBalance} монет и +${afterProfile.xp - beforeProfile.xp} XP; повторное открытие блокирует повтор`;
    },
  });

  await run(browser, {
    id: "A05",
    role: "Владелец данных",
    title: "Резервная копия: экспорт всех таблиц, восстановление, повтор и повреждённый файл",
    async fn(page) {
      await page.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
      await expect(page.getByRole("button", { name: "Скачать JSON" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Скачать JSON" })).toBeEnabled();
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Скачать JSON" }).click(),
      ]);
      const filePath = await download.path();
      const raw = await fs.readFile(filePath, "utf8");
      const backup = JSON.parse(raw);
      expect(backup).toMatchObject({ version: 4, schemaVersion: 3 });
      expect(Object.keys(backup)).toEqual(expect.arrayContaining(["exportedAt", ...STORES]));
      for (const name of STORES) expect(Array.isArray(backup[name])).toBe(true);
      await fs.writeFile(path.join(SHOTS, "exported-backup.json"), raw);
      const before = await readStores(page);
      for (const name of STORES) expect(backup[name]).toHaveLength(before[name].length);
      const sum = (items, pick) => items.reduce((total, item) => total + Number(pick(item) ?? 0), 0);
      const balances = {
        coins: sum(before.studentProfiles, (item) => item.coinsBalance),
        xp: sum(before.studentProfiles, (item) => item.xp),
      };
      const ledger = {
        coins: sum(before.rewardTransactions.filter((item) => item.rewardKind === "coins"), (item) => item.amount),
        xp: sum(before.rewardTransactions.filter((item) => item.rewardKind === "xp"), (item) => item.amount),
      };
      expect(balances).toEqual(ledger);
      const paymentsBefore = sum(before.payments, (item) => item.amount);
      expect(balances).toEqual({ coins: 5010, xp: 12170 });
      expect(paymentsBefore).toBe(9331);

      await createStudent(page, { name: "Временный После Экспорта", rate: 1500 });
      await expect
        .poll(async () => (await readStores(page, ["students"])).students.some((item) => item.name === "Временный После Экспорта"))
        .toBe(true);
      await page.goto(`${BASE}/settings`, { waitUntil: "networkidle" });
      await expect(page.getByRole("button", { name: "Скачать JSON" })).toBeVisible();
      const dialogMessages = [];
      const importFile = async (payload) => {
        page.once("dialog", async (dialog) => {
          dialogMessages.push(dialog.message());
          await dialog.accept();
        });
        await page.locator("#settings-backup-file").setInputFiles({
          name: "acceptance-backup.json",
          mimeType: "application/json",
          buffer: Buffer.from(payload),
        });
      };
      await importFile(raw);
      await expect(page.getByText("Импорт завершен. Данные восстановлены.")).toBeVisible();
      const restored = await readStores(page);
      for (const name of STORES) expect(restored[name]).toHaveLength(before[name].length);
      expect(restored.students.some((item) => item.name === "Временный После Экспорта")).toBe(false);
      expect(restored.students.find((item) => item.name === "Артём")).toEqual(before.students.find((item) => item.name === "Артём"));
      expect(sum(restored.payments, (item) => item.amount)).toBe(paymentsBefore);
      expect(dialogMessages[0]).toContain("заменит текущие локальные данные");

      await importFile(raw);
      await expect.poll(async () => dialogMessages.length).toBe(2);
      await page.waitForTimeout(300);
      const repeated = await readStores(page);
      for (const name of STORES) expect(repeated[name]).toHaveLength(before[name].length);
      expect(repeated.studentProfiles).toEqual(before.studentProfiles);
      expect(repeated.rewardTransactions).toEqual(before.rewardTransactions);

      await importFile("{это не json");
      await expect(page.getByRole("alert").filter({ hasText: "Импорт не выполнен" })).toBeVisible();
      const afterBad = await readStores(page);
      for (const name of STORES) expect(afterBad[name]).toEqual(repeated[name]);
      return `экспортированы 19 таблиц; учеников ${before.students.length}, платежей ${before.payments.length} на ${paymentsBefore} ₽, монет ${balances.coins}, XP ${balances.xp} (балансы равны журналу); восстановление удалило временную запись, повтор не изменил данные, повреждённый JSON отклонён без мутации`;
    },
  });

  await run(browser, {
    id: "S01",
    role: "Ученик",
    title: "Домашнее задание: текст, ссылка и файл сохраняются, статус «Проверяется» переживает перезагрузку",
    init: () => {
      localStorage.setItem("tutor-flow:demo-role", "student");
      localStorage.setItem("tutor-flow:demo-student", "showcase-artem");
    },
    async fn(page) {
      // Вход через меню «Главная → Домашние задания» открывает выданное
      // задание; прямой заход по URL выбирает первый пункт списка.
      await page.goto(`${BASE}/student`, { waitUntil: "networkidle" });
      await expect(page.locator(".game-shell.game-student")).toBeVisible();
      await expect(page.locator(".tf-shell")).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Профиль ученика" })).toBeVisible();
      await page.getByRole("link", { name: "Домашние задания", exact: true }).click();
      await expect(page).toHaveURL(/\/student\/homework$/);
      await expect(page.locator(".hw-quest h2")).toHaveText("Собрать мини-проект");
      const before = await readStores(page, ["homeworkAssignments"]);
      const beforeSubmitted = before.homeworkAssignments.filter((item) => item.studentId === "showcase-artem" && item.status === "submitted").length;
      const beforeGroupCount = await page.locator(".hw-group").filter({ hasText: "Проверяется" }).locator(".hw-list-item").count();
      expect(beforeGroupCount).toBe(beforeSubmitted);
      const solutionText = "Приёмочная синтетическая работа: интерактивный таймер и список задач на React.";
      await page.getByLabel("Текст решения").fill(solutionText);
      await page.getByRole("button", { name: "Добавить ссылку" }).click();
      await page.getByLabel("Ссылка на работу").fill("https://example.test/acceptance-project");
      await page.locator('.hw-editor__attachments input[type="file"]').setInputFiles({
        name: "acceptance-solution.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("%PDF-1.4 acceptance synthetic"),
      });
      await expect(page.getByRole("link", { name: "Скачать файл acceptance-solution.pdf" })).toBeVisible();
      await expect(page.locator(".hw-submit")).toBeEnabled();
      await page.locator(".hw-submit").click();
      await expect(page.locator(".reward-toast").first()).toContainText("Работа отправлена на проверку");
      await expect(page.locator(".quest-status-pill")).toContainText("Проверяется");
      await expect(page.locator(".hw-submit")).toBeDisabled();
      const state = await readStores(page);
      const submitted = state.homeworkAssignments.filter((item) => item.studentId === "showcase-artem" && item.status === "submitted");
      expect(submitted).toHaveLength(beforeSubmitted + 1);
      const saved = submitted.find((item) => item.attachments?.some((file) => file.name === "acceptance-solution.pdf"));
      expect(saved).toBeTruthy();
      expect(saved.attachments).toHaveLength(1);
      expect(saved.attachments[0]).toMatchObject({ name: "acceptance-solution.pdf", mimeType: "application/pdf" });
      expect(saved.attachments[0].dataUrl.startsWith("data:")).toBe(true);
      expect(saved.submissionText ?? saved.text ?? JSON.stringify(saved)).toContain("Приёмочная синтетическая работа");
      await page.screenshot({ path: path.join(SHOTS, "student-homework-submitted-1440.png") });
      await page.reload({ waitUntil: "networkidle" });
      await expect(page.locator(".game-shell.game-student")).toBeVisible();
      await expect(page.locator(".hw-quest h2")).toBeVisible();
      const after = await readStores(page, ["homeworkAssignments"]);
      expect(after.homeworkAssignments.filter((item) => item.studentId === "showcase-artem" && item.status === "submitted")).toHaveLength(beforeSubmitted + 1);
      await expect(page.locator(".hw-group").filter({ hasText: "Проверяется" }).locator(".hw-list-item")).toHaveCount(beforeSubmitted + 1);
      return `работа «${saved.title}» сохранена (статус submitted, вложение ${saved.attachments[0].name}); число отправленных ${beforeSubmitted} → ${beforeSubmitted + 1}; после reload данные на месте`;
    },
  });

  await run(browser, {
    id: "S02",
    role: "Ученик",
    title: "Магазин персонажа: покупка списывает цену, предмет выдаётся и сохраняется",
    init: () => {
      localStorage.setItem("tutor-flow:demo-role", "student");
      localStorage.setItem("tutor-flow:demo-student", "showcase-artem");
    },
    async fn(page) {
      await page.goto(`${BASE}/student/achievements`, { waitUntil: "networkidle" });
      await expect(page.locator(".game-shell.game-student")).toBeVisible();
      let state = await readStores(page);
      const before = state.studentProfiles.find((item) => item.studentId === "showcase-artem");
      const beforeItems = state.studentInventoryItems.filter((item) => item.studentId === "showcase-artem");
      await page.getByRole("button", { name: "Лазурная рамка — не куплено" }).click();
      await page.locator(".char-equip-btn").click();
      await expect.poll(async () => (await readStores(page, ["studentProfiles"])).studentProfiles.find((item) => item.studentId === "showcase-artem").coinsBalance).toBe(before.coinsBalance - 250);
      await expect(page.locator(".char-wallet")).toContainText("2 180");
      await expect(page.getByRole("button", { name: "Лазурная рамка — экипировано" })).toBeVisible();
      state = await readStores(page);
      const after = state.studentProfiles.find((item) => item.studentId === "showcase-artem");
      const afterItems = state.studentInventoryItems.filter((item) => item.studentId === "showcase-artem");
      expect(before.coinsBalance - after.coinsBalance).toBe(250);
      expect(after.xp).toBe(before.xp);
      expect(afterItems).toHaveLength(beforeItems.length + 1);
      const azure = state.characterItems.find((item) => item.title === "Лазурная рамка");
      expect(azure).toBeTruthy();
      expect(afterItems.find((item) => item.itemId === azure.id)).toMatchObject({ equipped: true });
      await page.reload({ waitUntil: "networkidle" });
      await expect(page.locator(".char-wallet")).toContainText("2 180");
      await expect(page.getByRole("button", { name: "Лазурная рамка — экипировано" })).toBeVisible();
      state = await readStores(page);
      expect(state.studentProfiles.find((item) => item.studentId === "showcase-artem").coinsBalance).toBe(after.coinsBalance);
      return `баланс ${before.coinsBalance} → ${after.coinsBalance} монет (−250), XP не изменился (${after.xp}), куплен и экипирован предмет «${azure.title}»; после reload сохраняется`;
    },
  });

  await run(browser, {
    id: "R01",
    role: "Демо-режим",
    title: "Переключение роли сохраняется, но не является разграничением доступа",
    async fn(page) {
      await waitSeededStudents(page);
      await page.getByRole("combobox", { name: "Демо-режим" }).selectOption("student");
      await expect(page.locator(".game-shell.game-student")).toBeVisible();
      await expect(page.locator(".tf-shell")).toHaveCount(0);
      await page.reload({ waitUntil: "networkidle" });
      await expect(page.locator(".game-side")).toBeVisible();
      await expect(page.locator(".tf-shell")).toHaveCount(0);
      await page.goto(`${BASE}/students`, { waitUntil: "networkidle" });
      await expect(page.locator(".game-shell.game-student")).toBeVisible();
      await expect(page.getByRole("button", { name: "Новый ученик" })).toHaveCount(0);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      observations.push("R01: переключение роли — только демонстрационное представление в localStorage; локальная база и API не имеют серверной аутентификации/ACL. Проверено отсутствие формы ученика в демо-режиме, но это не защита от доступа.");
      return "роль student сохраняется после reload; маршрут /students показывает ученическую оболочку без кнопки и диалога создания";
    },
  });
} finally {
  await browser.close();
}

const report = {
  generatedAt: new Date().toISOString(),
  baseUrl: BASE,
  browser: "Chromium bundled with @playwright/test",
  summary: Object.fromEntries(
    ["passed", "failed"].map((status) => [status, results.filter((item) => item.status === status).length]),
  ),
  results,
  observations,
};
await fs.writeFile(path.join(OUT, "acceptance-report.json"), JSON.stringify(report, null, 2));
console.log(`SUMMARY ${report.summary.passed} passed, ${report.summary.failed} failed`);
for (const observation of observations) console.log(`OBSERVATION ${observation}`);
if (report.summary.failed > 0) process.exitCode = 1;
