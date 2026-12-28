import { mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = process.env.REWRITE_URL || "http://127.0.0.1:5182/";
const output = path.join(root, "test-data", "synthetic-backup-v4.json");
const TABLES = [
  "students", "recurringLessons", "lessonOverrides", "settings", "payments",
  "studentProfiles", "courses", "courseNodes", "studentNodeProgress", "lessonAttendances",
  "homeworkAssignments", "homeworkSubmissions", "rewardTransactions", "achievements",
  "studentAchievements", "characterItems", "studentInventoryItems", "bossAttempts", "levelUpEvents",
];

let browser;
try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const url = new URL("settings", target.endsWith("/") ? target : `${target}/`).href;
  console.log(`Готовлю синтетический набор в новом эфемерном профиле: ${url}`);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await page.getByRole("heading", { name: "Резервные копии" }).waitFor({ state: "visible", timeout: 30_000 });

  const ready = await page.evaluate(async () => {
    const readAll = (db, store) => new Promise((resolve, reject) => {
      const request = db.transaction(store, "readonly").objectStore(store).getAll();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("tutor-flow-db");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    try {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const [students, courses] = await Promise.all([readAll(db, "students"), readAll(db, "courses")]);
        if (students.length > 0 && courses.length > 0) return { students: students.length, courses: courses.length };
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return { students: 0, courses: 0 };
    } finally {
      db.close();
    }
  });
  if (ready.students === 0 || ready.courses === 0) throw new Error("Демо-набор не успел создаться в новом профиле");

  // Showcase заполняет 16 таблиц. Три оставшиеся получают явные синтетические строки,
  // чтобы fixture проверял резервное копирование и восстановление всех 19 хранилищ.
  const added = await page.evaluate(async () => {
    const readAll = (db, store) => new Promise((resolve, reject) => {
      const request = db.transaction(store, "readonly").objectStore(store).getAll();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("tutor-flow-db");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    try {
      const nodes = await readAll(db, "courseNodes");
      const rewards = await readAll(db, "rewardTransactions");
      const boss = nodes.find((item) => item.kind === "boss") ?? nodes[0];
      const xp = rewards.find((item) => item.studentId === "showcase-artem" && item.rewardKind === "xp");
      if (!boss || !xp) throw new Error("Демо-набор не содержит опорных узла и XP-транзакции");
      const createdAt = "2026-01-05T09:00:00.000Z";
      const records = [
        ["recurringLessons", {
          id: "fixture-synthetic-series", title: "Синтетическая серия для проверки резервной копии",
          weekday: 2, startTime: "09:00", durationMin: 60, startDate: "2027-01-05", endDate: null,
          participantIds: ["showcase-artem"], notes: "Только тестовые данные fixture", createdAt,
        }],
        ["bossAttempts", {
          id: "fixture-synthetic-boss-attempt", studentId: "showcase-artem", nodeId: boss.id,
          lessonOverrideId: null, result: "passed_with_bonus", createdAt,
        }],
        ["levelUpEvents", {
          id: "fixture-synthetic-level-up", studentId: "showcase-artem", fromLevel: 1, toLevel: 2,
          xpTransactionId: xp.id, createdAt,
        }],
      ];
      await new Promise((resolve, reject) => {
        const tx = db.transaction(["recurringLessons", "bossAttempts", "levelUpEvents"], "readwrite");
        for (const [store, record] of records) tx.objectStore(store).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error("Транзакция добавления синтетических строк отменена"));
      });
      return records.map(([store, record]) => [store, record.id]);
    } finally {
      db.close();
    }
  });
  if (added.length !== 3) throw new Error("Не добавлены три синтетические строки");

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Скачать JSON" }).click();
  const download = await downloadPromise;
  await mkdir(path.dirname(output), { recursive: true });
  await download.saveAs(output);
  const payload = JSON.parse(await readFile(output, "utf8"));
  if (payload.version !== 4 || payload.schemaVersion !== 3) throw new Error(`Неожиданная версия экспорта: ${payload.version}/${payload.schemaVersion}`);
  const counts = {};
  for (const table of TABLES) {
    if (!Array.isArray(payload[table]) || payload[table].length === 0) throw new Error(`Таблица ${table} пуста в экспорте`);
    counts[table] = payload[table].length;
  }
  const paymentSum = payload.payments.reduce((sum, payment) => sum + payment.amount, 0);
  console.log(`Сохранено: ${path.relative(root, output)} (${(await stat(output)).size} байт)`);
  console.log(JSON.stringify({ version: payload.version, schemaVersion: payload.schemaVersion, exportedAt: payload.exportedAt, counts, paymentSum }, null, 2));
  await context.close();
} catch (error) {
  console.error(`Не удалось подготовить fixture: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
}
