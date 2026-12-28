import { expect, test, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";

const TABLES = [
  "students",
  "recurringLessons",
  "lessonOverrides",
  "settings",
  "payments",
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
] as const;

type Payload = { version: number; schemaVersion: number; [key: string]: unknown };

function payloadTables(payload: Payload) {
  return Object.fromEntries(
    TABLES.map((table) => {
      const rows = payload[table] as Array<{ id: string }>;
      expect(Array.isArray(rows), table).toBe(true);
      return [
        table,
        rows
          .slice()
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((row) => JSON.stringify(row)),
      ];
    }),
  );
}

async function downloadBackup(page: Page, savePath: string) {
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Скачать JSON" }).click();
  const download = await downloadPromise;
  await download.saveAs(savePath);
  return JSON.parse(await readFile(savePath, "utf8")) as Payload;
}

async function importBackup(page: Page, path: string) {
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("#settings-backup-file").setInputFiles(path);
}

test("этап 8: резервная копия всех 19 таблиц восстанавливается в Chromium и переживает перезагрузку", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Резервные копии" })).toBeVisible();
  // Даём приложению завершить первичный bootstrap и showcase-seed.
  await expect.poll(async () =>
    page.evaluate(async () => {
      const { db } = await import("/src/shared/db/appDb.ts");
      return db.students.count();
    }),
  ).toBe(4);
  // Showcase не заполняет три таблицы; добавляем синтетические строки для полного цикла по 19 таблицам.
  await page.evaluate(async () => {
    const { db } = await import("/src/shared/db/appDb.ts");
    const firstNode = await db.courseNodes.orderBy("position").first();
    const bossNode = await db.courseNodes.filter((item) => item.kind === "boss").first();
    const xpTx = await db.rewardTransactions
      .filter((item) => item.studentId === "showcase-artem" && item.rewardKind === "xp")
      .first();
    const createdAt = "2026-01-05T09:00:00.000Z";
    if (!firstNode || !xpTx) throw new Error("Showcase не создал опорные записи");
    await db.recurringLessons.put({
      id: "rehearsal-browser-series",
      title: "Синтетическая серия браузерной репетиции",
      weekday: 2,
      startTime: "09:00",
      durationMin: 60,
      startDate: "2027-01-05",
      endDate: null,
      participantIds: ["showcase-artem"],
      notes: "",
      createdAt,
    });
    await db.bossAttempts.put({
      id: "rehearsal-browser-boss",
      studentId: "showcase-artem",
      nodeId: (bossNode ?? firstNode).id,
      lessonOverrideId: null,
      result: "passed_with_bonus",
      createdAt,
    });
    await db.levelUpEvents.put({
      id: "rehearsal-browser-level",
      studentId: "showcase-artem",
      fromLevel: 1,
      toLevel: 2,
      xpTransactionId: xpTx.id,
      createdAt,
    });
  });

  const exportedPath = testInfo.outputPath("stage8-exported.json");
  const original = await downloadBackup(page, exportedPath);
  expect(original.version).toBe(4);
  expect(original.schemaVersion).toBe(3);
  const baselineTables = payloadTables(original);
  for (const table of TABLES) {
    expect((original[table] as unknown[]).length, table).toBeGreaterThan(0);
  }
  const originalPayments = original.payments as Array<{ amount: number }>;
  expect(originalPayments.reduce((sum, payment) => sum + payment.amount, 0)).toBe(9331);
  const originalProfiles = original.studentProfiles as Array<{
    id: string;
    studentId: string;
    coinsBalance: number;
  }>;
  expect(originalProfiles.find((item) => item.studentId === "showcase-artem")?.coinsBalance).toBe(2430);
  expect(originalProfiles.find((item) => item.studentId === "showcase-sofia")?.coinsBalance).toBe(1260);

  // Готовим повреждённое состояние через штатный импорт: удаляем Софию и обнуляем монеты Артёма.
  const damaged = structuredClone(original);
  damaged.students = (original.students as Array<{ id: string }>).filter(
    (item) => item.id !== "showcase-sofia",
  );
  damaged.studentProfiles = originalProfiles
    .filter((item) => item.studentId !== "showcase-sofia")
    .map((item) =>
      item.studentId === "showcase-artem" ? { ...item, coinsBalance: 1 } : item,
    );
  const damagedPath = testInfo.outputPath("stage8-damaged.json");
  await writeFile(damagedPath, JSON.stringify(damaged));
  await importBackup(page, damagedPath);
  await expect.poll(async () =>
    page.evaluate(async () => {
      const { db } = await import("/src/shared/db/appDb.ts");
      return db.students.count();
    }),
  ).toBe(3);
  expect(
    await page.evaluate(async () => {
      const { db } = await import("/src/shared/db/appDb.ts");
      return (await db.studentProfiles.get("profile_showcase-artem"))?.coinsBalance;
    }),
  ).toBe(1);

  // Восстанавливаем проверенный экспорт через реальный file input и подтверждение диалога.
  await importBackup(page, exportedPath);
  await expect.poll(async () =>
    page.evaluate(async () => {
      const { db } = await import("/src/shared/db/appDb.ts");
      return db.students.count();
    }),
  ).toBe(4);
  await expect(page.getByRole("status")).toContainText("Импорт завершен");

  const restored = await downloadBackup(page, testInfo.outputPath("stage8-restored.json"));
  expect(payloadTables(restored)).toEqual(baselineTables);
  expect(
    await page.evaluate(async () => {
      const { exportJson } = await import("/src/shared/services/backupService.ts");
      const data = JSON.parse(await exportJson());
      return {
        paymentSum: data.payments.reduce(
          (sum: number, payment: { amount: number }) => sum + payment.amount,
          0,
        ),
        artem: data.studentProfiles.find(
          (profile: { studentId: string }) => profile.studentId === "showcase-artem",
        )?.coinsBalance,
      };
    }),
  ).toEqual({ paymentSum: 9331, artem: 2430 });

  // Совместимая версия приложения запускается на восстановленной базе после перезагрузки.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Резервные копии" })).toBeVisible();
  const afterReload = await downloadBackup(page, testInfo.outputPath("stage8-after-reload.json"));
  expect(payloadTables(afterReload)).toEqual(baselineTables);
});
