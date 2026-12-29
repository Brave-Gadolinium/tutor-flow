import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

interface StoredStudent {
  id: string;
  name: string;
  contacts: string;
  notes: string;
  defaultHourlyRate: number;
  isActive: boolean;
  createdAt: string;
}

interface StoredProfile {
  id: string;
  studentId: string;
  displayName: string;
  level: number;
  xp: number;
  coinsBalance: number;
  createdAt: string;
  updatedAt: string;
}

async function readStudents(page: Page): Promise<StoredStudent[]> {
  return page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("tutor-flow-db");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    try {
      return await new Promise<StoredStudent[]>((resolve, reject) => {
        const tx = database.transaction("students", "readonly");
        const request = tx.objectStore("students").getAll();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result as StoredStudent[]);
      });
    } finally {
      database.close();
    }
  });
}

async function readState(page: Page, name: string) {
  return page.evaluate(async (studentName) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("tutor-flow-db");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const readAll = (store: string) =>
      new Promise<unknown[]>((resolve, reject) => {
        const tx = database.transaction(store, "readonly");
        const request = tx.objectStore(store).getAll();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result as unknown[]);
      });
    try {
      const students = (await readAll("students")) as StoredStudent[];
      const student = students.find((entry) => entry.name === studentName);
      const profiles = (await readAll("studentProfiles")) as StoredProfile[];
      return {
        student,
        profiles: student
          ? profiles.filter((profile) => profile.studentId === student.id)
          : [],
      };
    } finally {
      database.close();
    }
  }, name);
}

async function updateProfileReward(
  page: Page,
  studentId: string,
  reward: { level: number; xp: number; coinsBalance: number },
) {
  await page.evaluate(
    async ({ id, values }) => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("tutor-flow-db");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      });
      try {
        const profile = await new Promise<Record<string, unknown>>((resolve, reject) => {
          const tx = database.transaction("studentProfiles", "readonly");
          const request = tx.objectStore("studentProfiles").getAll();
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const found = (request.result as Array<Record<string, unknown>>).find(
              (entry) => entry.studentId === id,
            );
            if (!found) {
              reject(new Error("У синтетического ученика нет профиля"));
              return;
            }
            resolve(found);
          };
        });
        await new Promise<void>((resolve, reject) => {
          const tx = database.transaction("studentProfiles", "readwrite");
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
          tx.objectStore("studentProfiles").put({ ...profile, ...values });
        });
      } finally {
        database.close();
      }
    },
    { id: studentId, values: reward },
  );
}

async function openFreshStudentsPage(page: Page) {
  await page.goto("/students");
  // Штатный демо-посев завершён; дальше проверяем только свежие синтетические записи.
  await expect(page.getByRole("button", { name: /Артём/ })).toBeVisible();
}

async function openNewDialog(page: Page) {
  await page.locator(".tf-page-head").getByRole("button", { name: "Новый ученик" }).click();
  const dialog = page.getByRole("dialog", { name: "Новый ученик" });
  await expect(dialog).toBeVisible();
  return dialog;
}

test("F01: активный ученик сохраняется в Dexie, читается старой версией, переживает правку и перезагрузку", async ({
  page,
}) => {
  await openFreshStudentsPage(page);
  const dialog = await openNewDialog(page);
  const nameInput = dialog.getByRole("textbox", { name: "Имя" });
  await expect(nameInput).toBeFocused();
  await nameInput.fill("  Анна Синтетическая  ");
  await dialog.getByRole("spinbutton", { name: "Ставка за час, ₽" }).fill("2300");
  await dialog.getByRole("textbox", { name: "Контакты" }).fill("anna@example.test");
  await dialog
    .getByRole("textbox", { name: "Заметки" })
    .fill("Подготовка к ОГЭ");
  await expect(dialog.getByRole("checkbox", { name: /Ученик активен/ })).toBeChecked();
  await dialog.getByRole("button", { name: "Добавить ученика" }).click();
  await expect(dialog).toBeHidden();

  const created = await readState(page, "Анна Синтетическая");
  expect(created.student).toMatchObject({
    name: "Анна Синтетическая",
    contacts: "anna@example.test",
    notes: "Подготовка к ОГЭ",
    defaultHourlyRate: 2300,
    isActive: true,
  });
  expect(created.student?.id).toBeTruthy();
  expect(created.student?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  expect(created.profiles).toHaveLength(1);
  expect(created.profiles[0]).toMatchObject({
    id: `profile_${created.student?.id}`,
    studentId: created.student?.id,
    displayName: "Анна Синтетическая",
    level: 1,
    xp: 0,
    coinsBalance: 0,
  });

  // Новый список T05 читает ту же запись без миграции и показывает её в дизайне A.
  await expect(page.getByRole("button", { name: /Анна Синтетическая/ })).toBeVisible();
  const legacyRow = page.getByRole("button", { name: /Анна Синтетическая/ });
  await expect(legacyRow).toContainText("anna@example.test");
  await expect(legacyRow).toContainText("2 300,00 ₽");
  await expect(legacyRow).toContainText("Активен");
  await legacyRow.click();
  await expect(page).toHaveURL(new RegExp(`/students/${created.student?.id}$`));
  await expect(page.getByRole("heading", { name: "Анна Синтетическая" })).toBeVisible();

  const studentId = created.student!.id;
  const createdAt = created.student!.createdAt;
  await updateProfileReward(page, studentId, { level: 2, xp: 120, coinsBalance: 75 });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Анна Синтетическая" })).toBeVisible();
  // Долга нет — действие недоступно; это не мешает редактировать и сохранять профиль.
  await expect(page.getByRole("button", { name: "Закрыть весь долг" })).toBeDisabled();

  await page.getByRole("button", { name: "Редактировать" }).click();
  const editDialog = page.getByRole("dialog", { name: "Редактировать ученика" });
  await expect(editDialog).toBeVisible();
  const editName = editDialog.getByRole("textbox", { name: "Имя" });
  await expect(editName).toHaveValue("Анна Синтетическая");
  await expect(editDialog.getByRole("spinbutton", { name: "Ставка за час, ₽" })).toHaveValue(
    "2300",
  );
  await expect(editDialog.getByRole("textbox", { name: "Заметки" })).toHaveValue(
    "Подготовка к ОГЭ",
  );
  await editName.fill("Анна Обновлённая");
  await editDialog.getByRole("textbox", { name: "Контакты" }).fill("updated@example.test");
  await editDialog
    .getByRole("textbox", { name: "Заметки" })
    .fill("Перенос на следующую неделю");
  await editDialog.getByRole("button", { name: "Сохранить изменения" }).click();
  await expect(editDialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Анна Обновлённая" })).toBeVisible();

  const edited = await readState(page, "Анна Обновлённая");
  expect(edited.student).toMatchObject({
    id: studentId,
    createdAt,
    name: "Анна Обновлённая",
    contacts: "updated@example.test",
    notes: "Перенос на следующую неделю",
    defaultHourlyRate: 2300,
    isActive: true,
  });
  expect(edited.profiles).toHaveLength(1);
  expect(edited.profiles[0]).toMatchObject({
    id: `profile_${studentId}`,
    studentId,
    displayName: "Анна Обновлённая",
    level: 2,
    xp: 120,
    coinsBalance: 75,
  });

  // Переход в паузу сохраняет историю и награды; профиль не пересоздаётся.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Анна Обновлённая" })).toBeVisible();
  await page.getByRole("button", { name: "Редактировать" }).click();
  const pauseDialog = page.getByRole("dialog", { name: "Редактировать ученика" });
  await expect(pauseDialog.getByRole("textbox", { name: "Имя" })).toHaveValue(
    "Анна Обновлённая",
  );
  await pauseDialog.getByRole("checkbox", { name: /Ученик активен/ }).uncheck();
  await pauseDialog.getByRole("button", { name: "Сохранить изменения" }).click();
  await expect(pauseDialog).toBeHidden();
  await expect(page.getByText("Пауза", { exact: true }).first()).toBeVisible();

  const paused = await readState(page, "Анна Обновлённая");
  expect(paused.student).toMatchObject({
    id: studentId,
    createdAt,
    name: "Анна Обновлённая",
    isActive: false,
  });
  expect(paused.profiles).toHaveLength(1);
  expect(paused.profiles[0]).toMatchObject({
    id: `profile_${studentId}`,
    studentId,
    displayName: "Анна Обновлённая",
    level: 2,
    xp: 120,
    coinsBalance: 75,
  });

  await page.reload();
  await expect(page.getByRole("heading", { name: "Анна Обновлённая" })).toBeVisible();
  await expect(page.getByText("Перенос на следующую неделю").first()).toBeVisible();
  await expect(page.getByText("Пауза", { exact: true }).first()).toBeVisible();
  const afterReload = await readState(page, "Анна Обновлённая");
  expect(afterReload.student?.id).toBe(studentId);
  expect(afterReload.profiles[0]).toMatchObject({
    displayName: "Анна Обновлённая",
    level: 2,
    xp: 120,
    coinsBalance: 75,
  });
});

test("F01: пустое имя отклоняется без записи; неактивный ученик сохраняется без профиля и находится поиском", async ({
  page,
}) => {
  await openFreshStudentsPage(page);
  const before = await readStudents(page);
  const dialog = await openNewDialog(page);

  await dialog.getByRole("button", { name: "Добавить ученика" }).click();
  await expect(dialog.getByText("Введите имя ученика")).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Имя" })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(dialog).toBeVisible();
  expect(await readStudents(page)).toHaveLength(before.length);

  await dialog.getByRole("textbox", { name: "Имя" }).fill("Илья Синтетический");
  await expect(dialog.getByText("Введите имя ученика")).toHaveCount(0);
  await dialog.getByRole("spinbutton", { name: "Ставка за час, ₽" }).fill("1800");
  await dialog.getByRole("textbox", { name: "Контакты" }).fill("ilya@example.test");
  await dialog.getByRole("textbox", { name: "Заметки" }).fill("Занятия офлайн");
  await dialog.getByRole("checkbox", { name: /Ученик активен/ }).uncheck();
  await expect(dialog.getByText(/Неактивный ученик остаётся в базе/)).toBeVisible();
  await dialog.getByRole("button", { name: "Добавить ученика" }).click();
  await expect(dialog).toBeHidden();

  const created = await readState(page, "Илья Синтетический");
  expect(created.student).toMatchObject({
    name: "Илья Синтетический",
    contacts: "ilya@example.test",
    notes: "Занятия офлайн",
    defaultHourlyRate: 1800,
    isActive: false,
  });
  expect(created.profiles).toHaveLength(0);

  const row = page.getByRole("button", { name: /Илья Синтетический/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Пауза");
  await expect(row).toContainText("1 800,00 ₽");
  await expect(row).toContainText("ilya@example.test");

  const search = page.getByPlaceholder("Имя, контакты или заметка");
  await search.fill("офлайн");
  await expect(row).toBeVisible();
  await expect(page.getByRole("button", { name: /Артём/ })).toHaveCount(0);
  await search.fill("такого-запроса-нет");
  await expect(row).toHaveCount(0);
  await expect(page.getByText("Ничего не найдено")).toBeVisible();

  await page.reload();
  await expect(page.getByRole("button", { name: /Илья Синтетический/ })).toBeVisible();
  const afterReload = await readState(page, "Илья Синтетический");
  expect(afterReload.student?.isActive).toBe(false);
  expect(afterReload.profiles).toHaveLength(0);
});

test("F01: демо-режим ученика не открывает преподавательскую форму", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("tutor-flow:demo-role", "student");
  });
  await page.goto("/");
  await expect(page.locator(".tf-student-shell")).toBeVisible();
  await expect(page.locator(".game-shell")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Новый ученик" })).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("/students");
  await expect(page.locator(".tf-student-shell")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

for (const viewport of [
  { width: 1440, height: 900, label: "1440" },
  { width: 768, height: 1024, label: "768" },
  { width: 390, height: 844, label: "390" },
]) {
  test(`F01: диалог «Тёплая бумага» без переполнения на ${viewport.label}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    // Проверяем итоговую раскладку, а не кадр анимации въезда нижнего листа.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await openFreshStudentsPage(page);
    const dialog = await openNewDialog(page);
    await dialog.getByRole("textbox", { name: "Имя" }).fill("Анна Синтетическая");
    await dialog.getByRole("textbox", { name: "Контакты" }).fill("anna@example.test");
    await dialog.getByRole("textbox", { name: "Заметки" }).fill("Подготовка к ОГЭ");

    const metrics = await dialog.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        documentWidth: document.documentElement.scrollWidth,
        bodyOverflowY: getComputedStyle(document.body).overflowY,
      };
    });
    expect(metrics.left).toBeGreaterThanOrEqual(-1);
    expect(metrics.right).toBeLessThanOrEqual(viewport.width + 1);
    expect(metrics.top).toBeGreaterThanOrEqual(-1);
    expect(metrics.bottom).toBeLessThanOrEqual(viewport.height + 1);
    expect(metrics.documentWidth).toBeLessThanOrEqual(viewport.width);
    expect(metrics.bodyOverflowY).toBe("hidden");
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await page.mouse.move(viewport.width / 2, Math.min(viewport.height - 20, 40));
    await page.mouse.wheel(0, 500);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);

    await expect(dialog.getByRole("button", { name: "Добавить ученика" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Отмена" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Закрыть окно ученика" })).toBeVisible();

    const shotDir = path.resolve(process.cwd(), "docs/rewrite/checks/stage7");
    mkdirSync(shotDir, { recursive: true });
    await page.screenshot({
      path: path.join(shotDir, `student-dialog-${viewport.label}.png`),
      fullPage: false,
    });
    expect(pageErrors).toEqual([]);
  });
}
