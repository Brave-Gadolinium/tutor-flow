// T06.1: дневная/недельная сетки, drag-and-drop и resize на серверных командах T06.
// Секреты остаются в памяти; ссылки/пароли/токены не печатаются и не пишутся в отчёт.
import { chromium, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const BASE = process.env.TUTOR_WEB_URL ?? "http://127.0.0.1:5183";
const EMAIL = process.env.TUTOR_TEACHER_EMAIL ?? "stage15.teacher@example.test";
const PASSWORD = process.env.TUTOR_E2E_PASSWORD;
assert.ok(PASSWORD && PASSWORD.length >= 12, "TUTOR_E2E_PASSWORD is required");
const SHOTS = resolve("docs/rewrite/checks/stage17/shots"); mkdirSync(SHOTS, { recursive: true });
const report = { passes: [], checks: 0, axe: [], overflows: [], screenshots: [], errors: [], secretsLogged: false };
const pass = (m) => { report.passes.push(m); report.checks++; console.log("PASS", m); };
const check = (v, m) => { assert.ok(v, m); report.checks++; };
async function api(method, path, { cookie, body, key } = {}) {
  const headers = {}; if (cookie) headers.Cookie = cookie; if (body !== undefined) headers["Content-Type"] = "application/json"; if (key) headers["x-idempotency-key"] = key;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }); const text = await res.text(); let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, body: data, cookie: (res.headers.getSetCookie?.()[0] ?? res.headers.get("set-cookie") ?? "").split(";")[0] || null };
}
const login = await api("POST", "/api/v1/auth/login", { body: { email: EMAIL, password: PASSWORD } }); assert.equal(login.status, 200, "teacher login");
const cookie = login.cookie;
const suffix = randomUUID().slice(0, 8);
const createdStudent = await api("POST", "/api/v1/students", { cookie, body: { name: `T061 Ученик ${suffix}`, contacts: "@t061", defaultHourlyRate: 1500, invitationEmail: `t061.${suffix}@example.test` } }); assert.equal(createdStudent.status, 201, "synthetic student created"); const student = createdStudent.body.student;
const ONE = `T061 разовое ${suffix}`, SERIES = `T061 серия ${suffix}`;
const RANGE = "from=2027-03-01T00:00:00.000Z&to=2027-04-01T00:00:00.000Z";
async function schedule() { const r = await api("GET", `/api/v1/schedule/occurrences?${RANGE}`, { cookie }); assert.equal(r.status, 200); return r.body.occurrences; }
let one = (await api("POST", "/api/v1/schedule/one-off", { cookie, key: `t061-one-${suffix}`, body: { title: ONE, startsAt: "2027-03-02T07:00:00.000Z", durationMin: 60, status: "scheduled", participants: [{ studentId: student.id }] } })); assert.equal(one.status, 201); one = one.body.occurrence;
const ser = await api("POST", "/api/v1/schedule/series", { cookie, key: `t061-series-${suffix}`, body: { title: SERIES, weekday: new Date("2027-03-02T00:00:00Z").getUTCDay(), startTime: "12:00", startDate: "2027-03-02", endDate: "2027-03-16", timezone: "Europe/Moscow", durationMin: 45, participantIds: [student.id] } }); assert.equal(ser.status, 201); const seriesId = ser.body.series.id;
let initial = await schedule(); check(initial.filter((o) => o.title === ONE).length === 1, "seeded one-off visible"); check(initial.filter((o) => o.seriesId === seriesId).length === 3, "seeded three virtual occurrences");
console.log("PASS Подготовка: синтетические занятие и серия в будущем марте; исходные данные изолированы");

const browser = await chromium.launch({ headless: true }); const context = await browser.newContext({ locale: "ru-RU", timezoneId: "Europe/Moscow", viewport: { width: 1440, height: 1000 } }); const page = await context.newPage();
page.on("pageerror", (e) => report.errors.push(e.message));
page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|ERR_ABORTED|ERR_FAILED|net::ERR/.test(m.text())) report.errors.push(m.text()); });
async function shot(name) { await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(80); await page.screenshot({ path: resolve(SHOTS, `${name}.png`), fullPage: true }); report.screenshots.push(`${name}.png`); }
async function axe(name) { await page.waitForTimeout(350); const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze(); report.axe.push({ name, violations: r.violations.length }); if (r.violations.length) { for (const v of r.violations) console.log("AXE", name, v.id, v.impact, v.nodes.slice(0, 2).map((n) => n.target.join(" "))); throw new Error("axe " + name + ": " + r.violations.map((v) => v.id).join(",")); } report.checks++; console.log("PASS axe", name, "0"); }
async function overflow(name) { const d = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })); report.overflows.push({ name, ...d }); check(d.scrollWidth <= d.innerWidth + 1, `overflow ${name}: ${d.scrollWidth}>${d.innerWidth}`); }
const card = (title) => page.locator(".tf-timegrid__event").filter({ hasText: title });
async function waitAt(title, time) { await expect(card(title)).toHaveAttribute("aria-label", new RegExp(time)); }
async function dragToDay(title, columnIndex, hour) { const target = page.locator(".tf-timegrid__day").nth(columnIndex); const box = await target.boundingBox(); assert.ok(box, "day column is visible"); await card(title).dragTo(target, { targetPosition: { x: Math.round(box.width / 2), y: hour * 56 } }); }
try {
  await page.goto(`${BASE}/login`); await page.locator("#cloud-login-email").fill(EMAIL); await page.locator("#cloud-login-password").fill(PASSWORD); await page.getByRole("button", { name: "Войти", exact: true }).click(); await expect(page).toHaveURL(/\/app\/teacher$/);
  await page.locator('a[href="/app/teacher/schedule"]').first().click(); await expect(page.getByRole("heading", { level: 1, name: "Занятия", exact: true })).toBeVisible(); await expect(page.locator(".tf-calendar")).toBeVisible();
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Следующий месяц", exact: true }).click(); await expect(page.locator(".tf-calendar__title")).toContainText("март 2027");
  await page.getByRole("button", { name: "Неделя", exact: true }).click(); await expect(page.locator(".tf-timegrid--week")).toBeVisible(); await waitAt(ONE, "10:00"); await waitAt(SERIES, "12:00"); check(await page.locator(".tf-timegrid__day").count() === 7, "week has seven columns"); check(await card(ONE).locator(".tf-timegrid__resize").count() === 1 && await card(SERIES).locator(".tf-timegrid__resize").count() === 1, "scheduled curated occurrences have resize handles"); pass("T06.1 недельная сетка: 7 дней, занятия в своих временных слотах");
  await shot("week-before-1440");
  // Перенос разового: вторник 10:00 → среда 11:00.
  await dragToDay(ONE, 2, 11); await waitAt(ONE, "11:00"); await expect.poll(async () => (await schedule()).find((o) => o.id === one.id).startsAt, { timeout: 8000 }).toBe("2027-03-03T08:00:00.000Z");
  check((await schedule()).filter((o) => o.seriesId === seriesId).map((o) => o.startsAt).join() === "2027-03-02T09:00:00.000Z,2027-03-09T09:00:00.000Z,2027-03-16T09:00:00.000Z", "one-off drag did not move series"); pass("T06.1 drag-and-drop разового: вт 10:00 → ср 11:00, серия не изменилась");
  // Resize нижней ручкой: 60 → 90 минут.
  const resize = card(ONE).locator(".tf-timegrid__resize"); const hb = await resize.boundingBox(); assert.ok(hb); await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await page.mouse.down(); await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2 + 28, { steps: 8 }); await page.mouse.up();
  await expect.poll(async () => (await schedule()).find((o) => o.id === one.id).durationMin, { timeout: 8000 }).toBe(90); await expect(card(ONE)).toHaveAttribute("aria-label", /11:00–12:30.*90 мин/); pass("T06.1 resize: длительность 60 → 90 минут, граница 15 минут");
  // Перенос виртуального экземпляра серии создаёт индивидуальный override только для него.
  await dragToDay(SERIES, 3, 13); await waitAt(SERIES, "13:00"); await expect.poll(async () => { const list = await schedule(); return list.filter((o) => o.seriesId === seriesId).map((o) => `${o.occurrenceKey}:${o.startsAt}`).sort().join("|"); }, { timeout: 8000 }).toBe("2027-03-02:2027-03-04T10:00:00.000Z|2027-03-09:2027-03-09T09:00:00.000Z|2027-03-16:2027-03-16T09:00:00.000Z");
  const movedSeries = (await schedule()).find((o) => o.seriesId === seriesId && o.startsAt === "2027-03-04T10:00:00.000Z"); check(movedSeries && movedSeries.kind === "series" && movedSeries.id !== `series:${seriesId}:2027-03-04`, "individual override has stable id while siblings stay virtual"); pass("T06.1 перенос экземпляра серии: изменён только 04.03, остальные два сохранили 12:00");
  await shot("week-after-move-1440");
  // Сетевой отказ: оптимистичный перенос должен откатиться.
  let failPATCH = 0; await page.route("**/api/v1/schedule/occurrences/*", (route) => { if (route.request().method() !== "PATCH") return route.continue(); failPATCH++; return route.abort("failed"); });
  await dragToDay(ONE, 3, 9); await expect(page.getByText(/не подтверждено сервером/i).first()).toBeVisible({ timeout: 8000 }); await waitAt(ONE, "11:00"); const afterNet = (await schedule()).find((o) => o.id === one.id); check(afterNet.startsAt === "2027-03-03T08:00:00.000Z" && afterNet.durationMin === 90, "network failure keeps server state"); await page.unroute("**/api/v1/schedule/occurrences/*"); pass("T06.1 сетевой отказ: показано предупреждение, оптимистичный перенос откатился к подтверждённым данным");
  await page.reload(); await expect(page.locator(".tf-calendar")).toBeVisible(); for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Следующий месяц", exact: true }).click(); await page.getByRole("button", { name: "Неделя", exact: true }).click(); await waitAt(ONE, "11:00"); await waitAt(SERIES, "13:00"); pass("T06.1 reload: недельная сетка и серверные изменения восстановлены");
  // Конфликт ревизий: внешний преподаватель меняет занятие после загрузки страницы; drag получает 409 и откатывается, UI перечитывает ревизию.
  const fresh = (await schedule()).find((o) => o.id === one.id); const external = await api("PATCH", `/api/v1/schedule/occurrences/${one.id}`, { cookie, key: `t061-ext-${suffix}`, body: { title: `${ONE} (изменено)`, startsAt: fresh.startsAt, durationMin: 75, status: "scheduled", notes: "", participants: fresh.participants.map((p) => ({ studentId: p.studentId, ...(p.finalPrice !== undefined ? { finalPrice: p.finalPrice } : {}) })), expectedVersion: fresh.revision } }); assert.equal(external.status, 200, "external update wins");
  await dragToDay(ONE, 0, 10); await expect(page.getByText(/уже изменено в другом окне/i).first()).toBeVisible({ timeout: 8000 }); await expect.poll(async () => (await schedule()).find((o) => o.id === one.id).startsAt).toBe("2027-03-03T08:00:00.000Z"); await expect(page.locator(".tf-timegrid__event").filter({ hasText: `${ONE} (изменено)` })).toHaveAttribute("aria-label", /11:00–12:15.*75 мин/); pass("T06.1 конфликт ревизий: 409, сообщение об изменении данных, откат и загрузка актуальной ревизии");
  // Клавиатурная/телефонная альтернатива: выбрать занятие кнопкой Enter, затем кнопка +15 минут длительности.
  const moved = page.locator(".tf-timegrid__event").filter({ hasText: `${ONE} (изменено)` }).locator(".tf-timegrid__event-main"); await moved.focus(); await page.keyboard.press("Enter"); const quick = page.locator(".tf-quick-actions"); await expect(quick).toBeVisible(); await quick.getByRole("button", { name: "+15 минут ко времени", exact: true }).click(); await expect.poll(async () => (await schedule()).find((o) => o.id === one.id).startsAt, { timeout: 8000 }).toBe("2027-03-03T08:15:00.000Z"); await expect(page.locator(".tf-timegrid__event").filter({ hasText: `${ONE} (изменено)` })).toHaveAttribute("aria-label", /11:15–12:30.*75 мин/); pass("T06.1 клавиатура и форма: Enter выбирает занятие, кнопка +15 минут сохраняет перенос на сервере");
  // Дневная сетка и адаптив/клавиатура/axe.
  await page.getByRole("button", { name: "День", exact: true }).click(); await expect(page.locator(".tf-timegrid--day")).toBeVisible(); await waitAt(`${ONE} (изменено)`, "11:15"); check(await page.locator(".tf-timegrid__day").count() === 1, "day view has one column"); pass("T06.1 дневная сетка: один день, выбранное занятие 11:15–12:30");
  await shot("day-1440");
  for (const width of [768, 390, 320]) { await page.setViewportSize({ width, height: 900 }); await expect(page.locator(".tf-timegrid-scroll")).toBeVisible(); await overflow(`day-${width}`); await axe(`day-${width}`); if (width === 390 || width === 320) await shot(`day-${width}`); }
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.getByRole("button", { name: "Неделя", exact: true }).click(); await expect(page.locator(".tf-timegrid--week")).toBeVisible();
  for (const width of [768, 390, 320]) { await page.setViewportSize({ width, height: 900 }); await expect(page.locator(".tf-timegrid-scroll")).toBeVisible(); await overflow(`week-${width}`); await axe(`week-${width}`); if (width === 390) await shot(`week-${width}`); }
  check(report.errors.length === 0, "client errors: " + report.errors.join(" | ")); writeFileSync(resolve("docs/rewrite/checks/stage17/browser-report.json"), JSON.stringify(report, null, 2));
  console.log(`STAGE17 BROWSER FLOW PASSED ${report.passes.length} passes, ${report.checks} checks, ${report.axe.length} axe audits, ${report.screenshots.length} screenshots, secretsLogged=false`);
} catch (error) {
  try { await page.screenshot({ path: resolve(SHOTS, "failure-debug.png"), fullPage: true }); } catch {}
  report.failure = String(error?.message ?? error).replace(/token=[^&\s]+/g, "token=[скрыто]"); writeFileSync(resolve("docs/rewrite/checks/stage17/browser-report.json"), JSON.stringify(report, null, 2)); console.error("STAGE17 BROWSER FLOW FAILED:", report.failure); process.exitCode = 1;
} finally { await browser.close(); }
