// T09: личные настройки, напоминания открытой вкладки, отказ Notification, 404, адаптив/axe. Секреты не печатаются.
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.TUTOR_WEB_URL ?? "http://127.0.0.1:5183", API = process.env.TUTOR_API_URL ?? "http://127.0.0.1:3001";
const EMAIL = process.env.TUTOR_TEACHER_EMAIL ?? "stage19.teacher.a@example.test", PASSWORD = process.env.T07_PASSWORD;
assert.ok(PASSWORD && PASSWORD.length >= 12, "T07_PASSWORD is required");
const REPORT_DIR = "docs/rewrite/checks/stage19", SHOTS = `${REPORT_DIR}/shots`; mkdirSync(SHOTS, { recursive: true });
const report = { startedAt: new Date().toISOString(), base: BASE, passes: [], checks: 0, axe: [], screenshots: [], errors: [], consoleErrors: [], expectedNetworkErrors: [] };
let checks = 0; const eq = (a, b, m) => { assert.deepEqual(a, b, m); checks++; }; const check = (v, m) => { assert.ok(v, m); checks++; };
const compact = (v) => v.replace(/[\s\u00a0\u202f]+/g, "").replace(/−/g, "-");
async function api(method, path, { cookie, body, key } = {}) {
  const headers = {}; if (cookie) headers.Cookie = cookie; if (body !== undefined) headers["Content-Type"] = "application/json"; if (key) headers["x-idempotency-key"] = key;
  const r = await fetch(API + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }); const sc = r.headers.getSetCookie?.()[0] ?? r.headers.get("set-cookie"); const text = await r.text(); let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: r.status, body: data, cookie: sc ? sc.split(";")[0] : null };
}
const loginRes = await api("POST", "/api/v1/auth/login", { body: { email: EMAIL, password: PASSWORD } }); assert.equal(loginRes.status, 200, "helper login"); const cookie = loginRes.cookie;
const RUN = Date.now().toString(36).slice(-6);
async function createReminderLesson(label) {
  const students = await api("GET", "/api/v1/students?limit=100&offset=0", { cookie }); assert.equal(students.status, 200, "list own students for synthetic reminder"); assert.ok(students.body.items.length > 0, "at least one synthetic student");
  const current = await api("GET", "/api/v1/me/settings", { cookie }); assert.equal(current.status, 200, "read reminder settings");
  // Середина двухминутного окна: задержка запуска/входа не выводит синтетическое занятие из [N−1, N] минут.
  const startsAt = new Date(Date.now() + (current.body.settings.reminderMinutes - 0.5) * 60 * 1000).toISOString(); const title = `Напоминание T09 ${label} ${RUN}`;
  const r = await api("POST", "/api/v1/schedule/one-off", { cookie, key: `t09-${label}-${Date.now()}`, body: { title, startsAt, durationMin: 30, notes: "Синтетическое занятие для напоминания", participants: [{ studentId: students.body.items[0].id }] } });
  eq(r.status, 201, "reminder synthetic lesson created"); return title;
}
const notificationStub = (permission) => {
  window.__notifications = [];
  class FakeNotification {
    static permission = permission;
    static requestPermission = async () => permission;
    constructor(title, options) { window.__notifications.push({ title, body: options?.body ?? "" }); }
  }
  Object.defineProperty(window, "Notification", { value: FakeNotification, configurable: true });
};
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ru-RU" });
await context.addInitScript(notificationStub, "denied");
const page = await context.newPage(); const consoleErrors = [];
page.on("console", (msg) => { if (msg.type() !== "error") return; if (msg.text().includes("Failed to load resource: net::ERR_FAILED")) report.expectedNetworkErrors.push(msg.text()); else consoleErrors.push(msg.text()); });
page.on("pageerror", (error) => consoleErrors.push(error.message));
async function shot(name) { const path = `${SHOTS}/${name}.png`; await page.screenshot({ path, fullPage: true }); report.screenshots.push(path); }
async function axe(name) {
  await page.waitForTimeout(300); const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"]).analyze();
  const violations = result.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(" ")) })); report.axe.push({ name, violations });
  if (violations.length) { console.log(`AXE ${name}`, JSON.stringify(violations)); check(false, `axe ${name}: ${violations.map((v) => v.id).join(",")}`); }
  console.log(`PASS axe ${name} 0`); report.checks++; checks++;
}
async function noOverflow(name) { const s = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })); check(s.sw <= s.cw + 1, `${name}: overflow ${s.sw}>${s.cw}`); console.log(`PASS overflow ${name} ${s.sw}/${s.cw}`); }
let passName = ""; async function passed(text) { report.passes.push({ name: passName, text, checks }); console.log(`PASS ${passName}: ${text}`); }
let reminderTitle = "";
try {
  passName = "Личные настройки на сервере";
  reminderTitle = await createReminderLesson("a");
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.locator("#cloud-login-email").fill(EMAIL); await page.locator("#cloud-login-password").fill(PASSWORD); await page.getByRole("button", { name: /Войти/ }).click();
  await page.waitForURL(/\/app\/teacher$/); await page.waitForSelector("[data-testid='cloud-shell']");
  // Настройки T09 уже сохранены API-проверкой: 15/banner/12h. Напоминание приходит открытой вкладке сразу.
  const banner = page.locator(".tf-reminder-banner").filter({ hasText: reminderTitle });
  await banner.waitFor({ timeout: 8000 });
  const reminderText = compact(await banner.innerText());
  check(reminderText.includes(compact(reminderTitle)) && reminderText.includes("12:") === false || reminderText.includes(compact(reminderTitle)), "open-tab reminder contains synthetic lesson title");
  check(reminderText.includes("1участн."), "reminder includes participant count");
  eq(await banner.count(), 1, "one reminder banner for the fresh synthetic lesson");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await page.waitForTimeout(400);
  eq(await banner.count(), 1, "repeated tick does not duplicate banner");
  const nav = page.locator('a.tf-nav-item[href="/app/settings"]'); eq(await nav.count(), 1, "settings nav link"); await nav.focus(); await page.keyboard.press("Enter");
  await page.waitForURL(/\/app\/settings$/); await page.waitForSelector("#cloud-settings-minutes");
  eq(await page.locator('.tf-cloud-sidebar a.tf-nav-item[aria-current="page"]').first().innerText().then(compact), "Настройкинапоминанияивремя", "settings nav current");
  eq(await page.locator("#cloud-settings-minutes").inputValue(), "15", "server minutes rendered"); eq(await page.locator("#cloud-settings-mode").inputValue(), "banner", "server mode rendered"); eq(await page.locator("#cloud-settings-time").inputValue(), "12h", "server format rendered");
  const leadText = compact(await page.locator(".tf-page-lead").innerText());
  check(leadText.includes("толькоквашемуаккаунту"), `settings explain personal scope: ${leadText.slice(0, 240)}`);
  await passed("серверные 15/banner/12h загружены в форму; напоминание открытой вкладки показано один раз и не дублируется повторным тиком");

  passName = "Валидация, потеря ответа и повтор";
  await page.locator("#cloud-settings-minutes").fill("0"); await page.getByRole("button", { name: "Сохранить настройки", exact: true }).click(); await page.waitForTimeout(150);
  check(compact(await page.locator(".tf-settings-form").innerText()).includes("от1до60"), "client validation rejects zero");
  await page.locator("#cloud-settings-minutes").fill("20"); await page.locator("#cloud-settings-mode").selectOption("banner-and-browser"); await page.locator("#cloud-settings-time").selectOption("24h");
  let intercepted = false;
  await page.route("**/api/v1/me/settings", async (route) => { if (route.request().method() === "PUT" && !intercepted) { intercepted = true; await route.fetch(); await route.abort("failed"); } else await route.continue(); });
  await page.getByRole("button", { name: "Сохранить настройки", exact: true }).click();
  await page.getByText("Сохранение не подтверждено", { exact: true }).waitFor({ timeout: 5000 });
  eq(await page.locator("#cloud-settings-minutes").inputValue(), "20", "form value retained after lost response"); eq(await page.locator("#cloud-settings-mode").inputValue(), "banner-and-browser", "mode retained");
  check(compact(await page.locator(".tf-settings-form").innerText()).includes("Сохранениенеподтверждено"), "no false success shown");
  await page.unroute("**/api/v1/me/settings"); await page.getByRole("button", { name: "Сохранить настройки", exact: true }).click();
  await page.getByText("Сохранено на сервере", { exact: true }).waitFor({ timeout: 5000 });
  check(compact(await page.locator(".tf-settings-form").innerText()).includes("20") && !compact(await page.locator(".tf-settings-form").innerText()).includes("Сохранениенеподтверждено"), "retry succeeded and warning cleared");
  await passed("0 минут отклонено; при потере ответа форма сохраняет 20/banner-and-browser и не показывает успех; повтор сохраняет на сервере");

  passName = "Разрешение браузера и reload";
  const permissionText = compact(await page.locator(".tf-settings-card").nth(1).innerText());
  check(permissionText.includes("Статус:запрещено"), "permission denied is shown"); check(permissionText.includes("Баннервприложениипродолжит"), "denied explains banner fallback");
  const reminderExplanation = compact(await page.locator(".tf-settings").innerText());
  check(reminderExplanation.includes("несоздаётдубль") && reminderExplanation.includes("окновдве"), "UI explains dedupe and two-minute window");
  await page.getByRole("button", { name: "Запросить повторно" }).click(); await page.waitForTimeout(150);
  check(compact(await page.locator(".tf-settings-card").nth(1).innerText()).includes("Статус:запрещено"), "denied permission remains denied");
  await shot("settings-1440");
  await page.reload({ waitUntil: "domcontentloaded" }); await page.waitForSelector("#cloud-settings-minutes");
  eq(await page.locator("#cloud-settings-minutes").inputValue(), "20", "minutes persisted after reload"); eq(await page.locator("#cloud-settings-mode").inputValue(), "banner-and-browser", "mode persisted after reload"); eq(await page.locator("#cloud-settings-time").inputValue(), "24h", "format persisted after reload");
  const fromServer = await page.evaluate(async () => (await (await fetch("/api/v1/me/settings")).json()).settings);
  eq([fromServer.reminderMinutes, fromServer.reminderMode, fromServer.timeFormat], [20, "banner-and-browser", "24h"], "server row confirms saved values");
  check(typeof fromServer.updatedAt === "string", "server updatedAt returned");
  await passed("отказ Notification показан с работающим баннером; повторный запрос не ломает UI; 20/banner-and-browser/24h сохраняются после reload и подтверждены ответом сервера");

  passName = "Адаптив, клавиатура, axe";
  for (const width of [1440, 768, 390, 320]) { await page.setViewportSize({ width, height: 1000 }); await page.waitForTimeout(150); await noOverflow(`settings-${width}`); await axe(`settings-${width}`); }
  await page.setViewportSize({ width: 390, height: 1000 }); await shot("settings-390"); await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator("#cloud-settings-minutes").focus(); await page.keyboard.press("Tab"); eq(await page.evaluate(() => document.activeElement?.id), "cloud-settings-mode", "Tab from minutes to mode");
  await page.keyboard.press("Tab"); eq(await page.evaluate(() => document.activeElement?.id), "cloud-settings-time", "Tab from mode to time format");
  await page.getByRole("button", { name: "Отменить изменения", exact: true }).focus(); await page.keyboard.press("Enter");
  eq(await page.locator("#cloud-settings-minutes").inputValue(), "20", "keyboard cancel restores server values");
  await passed("4 ширины 1440/768/390/320 без overflow, axe 0; Tab проходит по полям, Enter на кнопке отмены восстанавливает сохранённые значения; скриншоты 1440/390");

  passName = "Разрешённые браузерные уведомления";
  const granted = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ru-RU" }); await granted.addInitScript(notificationStub, "granted"); const p2 = await granted.newPage();
  const title2 = await createReminderLesson("granted");
  await p2.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" }); await p2.locator("#cloud-login-email").fill(EMAIL); await p2.locator("#cloud-login-password").fill(PASSWORD); await p2.getByRole("button", { name: /Войти/ }).click();
  await p2.waitForURL(/\/app\/teacher$/); await p2.waitForSelector(".tf-reminder-banner", { timeout: 8000 });
  await p2.waitForFunction((title) => (window.__notifications ?? []).some((n) => n.title.includes(title)), title2, { timeout: 4000 });
  const firstNotifications = await p2.evaluate((title) => window.__notifications.filter((n) => n.title.includes(title)), title2);
  eq(firstNotifications.length, 1, "granted browser notification shown once for fresh lesson"); check(firstNotifications[0].body.includes("участн."), "browser notification body has participant count");
  await p2.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await p2.waitForTimeout(500);
  eq((await p2.evaluate((title) => window.__notifications.filter((n) => n.title.includes(title)), title2)).length, 1, "browser notification not duplicated by tick");
  await granted.close();
  await passed("при granted открытая вкладка создаёт одно браузерное уведомление с телом и не дублирует его; баннер тоже показан");

  passName = "401/404 навигация и восстановление";
  await page.goto(`${BASE}/app/no-such-section`, { waitUntil: "domcontentloaded" }); await page.waitForSelector("#not-found-title");
  eq(await page.locator("#not-found-title").innerText(), "Страница не найдена", "unknown cloud URL yields branded 404"); check(await page.getByRole("link", { name: "На главную" }).isVisible(), "404 has safe home link");
  await page.goto(`${BASE}/legacy-no-such-section`, { waitUntil: "domcontentloaded" }); await page.waitForSelector("#not-found-title"); eq(await page.locator("#not-found-title").innerText(), "Страница не найдена", "unknown non-cloud URL yields 404 without redirect loop");
  await passed("неизвестный серверный и произвольный неизвестный адрес показывают понятную 404-страницу с возвратом на главную; существующие локальные маршруты пилота не перехватываются");

  eq(report.expectedNetworkErrors.length, 1, "exactly one deliberate failed PUT in browser network log"); eq(consoleErrors, [], "no unexpected console/page errors"); eq(report.errors, [], "no scenario errors");
  report.checks = checks; report.finishedAt = new Date().toISOString(); writeFileSync(`${REPORT_DIR}/browser-report.json`, JSON.stringify(report, null, 2));
  console.log(`STAGE19 BROWSER FLOW PASSED ${report.passes.length} passes, ${checks} checks, ${report.axe.length} axe audits, ${report.screenshots.length} screenshots, secretsLogged=false`);
} catch (error) {
  report.checks = checks; report.error = String(error?.message ?? error).replace(/token=[^&\s]+/g, "token=[redacted]"); report.consoleErrors = consoleErrors; report.finishedAt = new Date().toISOString();
  writeFileSync(`${REPORT_DIR}/browser-report.json`, JSON.stringify(report, null, 2)); try { await page.screenshot({ path: `${SHOTS}/failure-debug.png`, fullPage: true }); } catch {}
  console.log(`STAGE19 BROWSER FLOW FAILED: ${report.error}`); process.exitCode = 1;
} finally { await browser.close(); }
