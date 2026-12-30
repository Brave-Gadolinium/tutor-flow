// Stage 59: проверка единственной оболочки после удаления локального legacy-приложения.
// Запуск: PLAYWRIGHT_BROWSERS_PATH=D:/Tutor-stage10-home/ms-playwright STAGE59_TEACHER_EMAIL=... \
//         STAGE59_TEACHER_PASS_FILE=... node scripts/stage59-clean-shell-smoke.mjs
// Пароль читается только из файла/окружения и не печатается. Данные — синтетический стенд.
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const BASE = process.env.TUTOR_WEB_URL ?? "http://127.0.0.1:5183";
const EMAIL = process.env.STAGE59_TEACHER_EMAIL ?? "cleanup.teacher@example.test";
const PASS_FILE = process.env.STAGE59_TEACHER_PASS_FILE ?? "D:/Tutor/.tmp-stand/cleanup-teacher.pass";
const OUT = "docs/rewrite/checks/cleanup-shell";
const checks = [];
const axe = [];
const overflow = [];
const screenshots = [];
const errors = [];
const report = { startedAt: new Date().toISOString(), base: BASE, checks, axe, overflow, screenshots, errors };
let browser = null;
let context = null;
let page = null;
let failure = null;

function ok(condition, label) {
  if (!condition) throw new Error(`CHECK FAILED: ${label}`);
  checks.push(label);
  console.log(`  ok  ${label}`);
}
async function shot(name) {
  const file = `${OUT}/${name}.png`;
  await page.screenshot({ path: file, fullPage: false });
  screenshots.push(file);
}

try {
  await mkdir(OUT, { recursive: true });
  const password = (await readFile(PASS_FILE, "utf8")).trim();
  if (!password) throw new Error("Пустой файл пароля синтетического преподавателя");
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ru-RU" });
  page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror: ${String(error.message).slice(0, 300)}`));
  page.on("console", (message) => { if (message.type() === "error") errors.push(`console: ${message.text().slice(0, 300)}`); });

  // Корень и прежние маршруты: старого приложения больше нет, только вход или новая 404.
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/login$/, { timeout: 10000 });
  await page.getByRole("heading", { name: "Войти в Tutor Flow" }).waitFor();
  ok(true, "корень / перенаправляет на /login с новой формой входа");
  const loginText = await page.locator("body").innerText();
  ok(!/Локальная демонстрация|T01–T05|Мои уроки|Профиль ученика/.test(loginText), "на входе нет ссылок и текстов старого локального приложения");
  ok(await page.locator('a[href="/forgot-password"]').count() === 1, "восстановление пароля доступно на входе");

  for (const legacy of ["/students", "/calendar", "/student", "/teacher/courses", "/analytics", "/settings", "/lessons"]) {
    await page.goto(`${BASE}${legacy}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "Страница не найдена" }).waitFor({ timeout: 10000 });
    const text = await page.locator("body").innerText();
    ok(!/Профиль ученика|Ученики|Расписание|Аналитика дохода/.test(text), `прежний маршрут ${legacy} показывает новую 404, а не старый экран`);
  }

  await page.goto(`${BASE}/app/teacher`, { waitUntil: "domcontentloaded" });
  await page.waitForURL(/\/login$/, { timeout: 10000 });
  ok(true, "закрытый кабинет без сессии перенаправляет на /login");

  for (const asset of ["game/map-world.png", "fonts/manrope-400.ttf"]) {
    ok(!existsSync(`dist/${asset}`), `dist/${asset} отсутствует после чистой сборки`);
    const response = await fetch(`${BASE}/${asset}`);
    ok((response.headers.get("content-type") ?? "").includes("text/html"), `удалённый ресурс /${asset} не отдаётся как старый файл`);
  }

  await page.getByLabel("Почта").fill(EMAIL);
  await page.getByLabel("Пароль").fill(password);
  await page.getByRole("button", { name: "Войти" }).click();
  await page.waitForURL(/\/app\/teacher$/, { timeout: 15000 });
  await page.getByRole("heading", { name: "Ученики", exact: true }).waitFor({ timeout: 15000 });
  errors.length = 0;
  ok(true, "реальный вход преподавателя открывает новый кабинет /app/teacher");
  for (const href of ["/app/teacher/schedule", "/app/teacher/courses", "/app/teacher/question-bank", "/app/teacher/homework", "/app/teacher/rewards", "/app/teacher/shop"]) {
    ok(await page.locator(`a[href="${href}"]`).count() > 0, `в кабинете есть ссылка ${href}`);
  }
  ok(await page.locator('a[href="/"]').count() === 0, "в новом кабинете нет ссылки на старую локальную главную");
  const styles = await page.evaluate(() => {
    const app = document.querySelector(".tf-app");
    return {
      bodyMargin: getComputedStyle(document.body).margin,
      appBackground: app ? getComputedStyle(app).backgroundColor : "",
      appFont: app ? getComputedStyle(app).fontFamily : "",
    };
  });
  ok(styles.bodyMargin === "0px", "базовые стили приложения задают body без внешнего отступа");
  ok(styles.appBackground !== "" && styles.appBackground !== "rgba(0, 0, 0, 0)", "единственная оболочка применила фон оформления");

  for (const [label, width, height] of [["1440", 1440, 1000], ["390", 390, 844], ["320", 320, 720]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    const metrics = await page.evaluate(() => ({
      viewport: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      heading: document.querySelector("h1")?.textContent ?? "",
      navVisible: Boolean(document.querySelector('a[href="/app/teacher/courses"]')),
    }));
    const passed = metrics.documentWidth <= metrics.viewport + 1 && metrics.bodyWidth <= metrics.viewport + 1 && metrics.heading === "Ученики";
    overflow.push({ label, ...metrics, ok: passed });
    ok(passed, `кабинет на ${width}×${height}: заголовок и нет горизонтального переполнения`);
    const result = await new AxeBuilder({ page }).analyze();
    axe.push({ label, violations: result.violations.length, ids: result.violations.map((v) => v.id) });
    ok(result.violations.length === 0, `axe на ${width}×${height}: нарушений нет`);
    if (width !== 320) await shot(`teacher-students-${label}`);
  }
  ok(errors.length === 0, `консоль браузера после входа без ошибок (${errors.join(" | ") || "чисто"})`);
} catch (error) {
  failure = String(error?.stack ?? error);
  console.error(failure);
  if (page) await page.screenshot({ path: `${OUT}/failure.png` }).catch(() => undefined);
} finally {
  await browser?.close();
  report.finishedAt = new Date().toISOString();
  report.ok = !failure;
  report.failure = failure;
  await mkdir(OUT, { recursive: true });
  await writeFile(`${OUT}/report.json`, `${JSON.stringify(report, null, 2)}\n`);
}

if (failure) process.exit(1);
console.log(`STAGE59 CLEAN SHELL SMOKE PASSED checks=${checks.length} axe=${axe.length} overflow=${overflow.length} screenshots=${screenshots.length} secretsLogged=false`);
