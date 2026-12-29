import process from "node:process";
import { chromium } from "@playwright/test";

const args = process.argv.slice(2);
const urlFlag = args.indexOf("--url");
const rawUrl = urlFlag >= 0 ? args[urlFlag + 1] : process.env.REWRITE_URL || "http://127.0.0.1:5182";
let base;
try {
  base = new URL(rawUrl);
  if (!["http:", "https:"].includes(base.protocol)) throw new Error("нужен http(s) URL");
} catch (error) {
  console.error(`Некорректный URL «${rawUrl}»: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const target = (route) => new URL(route, base.href.endsWith("/") ? base.href : `${base.href}/`).href;
const name = "Проверка Установки Синтетическая";
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error") errors.push(`console: ${message.text()}`); });

  console.log(`Проверяю ${target("/students")} ...`);
  const response = await page.goto(target("/students"), { waitUntil: "domcontentloaded", timeout: 30_000 });
  if (!response || response.status() !== 200) throw new Error(`/students вернул HTTP ${response?.status() ?? "без ответа"}`);
  await page.getByRole("button", { name: /Артём/ }).waitFor({ state: "visible", timeout: 30_000 });
  await page.locator(".tf-shell").waitFor({ state: "visible" });
  console.log("  [OK] HTTP 200, новая оболочка и синтетический демо-набор загружены");

  await page.locator(".tf-page-head").getByRole("button", { name: "Новый ученик" }).click();
  const dialog = page.getByRole("dialog", { name: "Новый ученик" });
  await dialog.waitFor({ state: "visible" });
  await dialog.getByRole("textbox", { name: "Имя" }).fill(name);
  await dialog.getByRole("spinbutton", { name: "Ставка за час, ₽" }).fill("2100");
  await dialog.getByRole("textbox", { name: "Контакты" }).fill("install-check@example.test");
  await dialog.getByRole("button", { name: "Добавить ученика" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: new RegExp(name) }).waitFor({ state: "visible" });
  console.log("  [OK] синтетический ученик создан через новый диалог");

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: new RegExp(name) }).waitFor({ state: "visible", timeout: 30_000 });
  const persisted = await page.evaluate(async (studentName) => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open("tutor-flow-db");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    try {
      const readAll = (store) => new Promise((resolve, reject) => {
        const tx = database.transaction(store, "readonly");
        const request = tx.objectStore(store).getAll();
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      });
      const students = await readAll("students");
      const profiles = await readAll("studentProfiles");
      const student = students.find((item) => item.name === studentName);
      return {
        version: database.version,
        stores: Array.from(database.objectStoreNames).length,
        studentFound: Boolean(student),
        profiles: student ? profiles.filter((item) => item.studentId === student.id).length : 0,
      };
    } finally {
      database.close();
    }
  }, name);
  if (!persisted.studentFound || persisted.profiles !== 1) throw new Error(`Запись не пережила reload: ${JSON.stringify(persisted)}`);
  if (persisted.version !== 40 || persisted.stores !== 19) throw new Error(`Неожиданная схема IndexedDB: ${JSON.stringify(persisted)}`);
  console.log(`  [OK] после reload запись и один учебный профиль на месте; Dexie v4 (native IndexedDB v${persisted.version}), хранилищ ${persisted.stores}`);
  if (errors.length > 0) throw new Error(`Ошибки страницы: ${errors.join(" | ")}`);
  console.log("  [OK] ошибок консоли и pageerror нет");
  await context.close();
  console.log(`HEALTHCHECK OK: ${base.href}`);
} catch (error) {
  console.error(`HEALTHCHECK FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
}
