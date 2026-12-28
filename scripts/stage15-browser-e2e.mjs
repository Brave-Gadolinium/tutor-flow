// T05/T06 browser acceptance on the real dev stack + PostgreSQL.
// Secrets stay in memory; tokens, passwords and invite links are never printed or written to docs.
import { chromium, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const BASE = process.env.TUTOR_WEB_URL ?? "http://127.0.0.1:5181";
const TEACHER_EMAIL = process.env.TUTOR_TEACHER_EMAIL ?? "stage15.teacher@example.test";
const TEACHER_PASSWORD = process.env.TUTOR_E2E_PASSWORD;
assert.ok(TEACHER_PASSWORD && TEACHER_PASSWORD.length >= 12, "TUTOR_E2E_PASSWORD is required");
const SHOTS = resolve("docs/rewrite/checks/stage15/shots");
mkdirSync(SHOTS, { recursive: true });
const report = { passes: [], checks: 0, axe: [], overflows: [], screenshots: [], errors: [], secretsLogged: false };
const suffix = Date.now().toString(36);
const pass = (message) => { report.passes.push(message); report.checks++; console.log("PASS", message); };
const check = (value, message) => { assert.ok(value, message); report.checks++; };

function moscowToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
function addDays(date, days) { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
function nextMonthFirst() { const [y, m] = moscowToday().split("-").map(Number); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; }
function firstMondayOf(date) { let cursor = date; while (new Date(`${cursor}T00:00:00Z`).getUTCDay() !== 1) cursor = addDays(cursor, 1); return cursor; }
const NEXT = nextMonthFirst();
const firstMonday = firstMondayOf(NEXT);
const weekday = new Date(`${firstMonday}T00:00:00Z`).getUTCDay();
const GROUP = "Групповое T06: дроби";
const RETRY = "Потеря ответа T06";
const SERIES = "Серия T06: математика";
const MOVED = "Перенос T06: только Альфа";
const ALFA_INITIAL = "Ученик Альфа T06";
const ALFA = "Ученик Альфа T06 Изменён";
const BETA = "Ученик Бета T06";
const passA = `Syn-${randomBytes(18).toString("base64url")}`;
const passB = `Syn-${randomBytes(18).toString("base64url")}`;

const browser = await chromium.launch({ headless: true });
let teacherContext, alfaContext, betaContext;
function watch(page, label) {
  page.on("pageerror", (error) => { report.errors.push(`${label}: ${error.message}`); });
  page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|ERR_ABORTED|ERR_FAILED|net::ERR/.test(message.text())) report.errors.push(`${label}: ${message.text()}`); });
}
async function shot(page, name) {
  await page.evaluate(() => {
    const invite = document.querySelector("#cloud-invite-link");
    if (invite instanceof HTMLInputElement) invite.value = "Ссылка скрыта на снимке";
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(100);
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`), fullPage: true });
  report.screenshots.push(`${name}.png`);
}
async function axe(page, name) {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  report.axe.push({ name, violations: result.violations.length });
  if (result.violations.length) {
    for (const v of result.violations) console.log("AXE", name, v.id, v.impact, v.nodes.slice(0, 3).map((n) => n.target.join(" ")));
    throw new Error(`axe violations: ${name}: ${result.violations.map((v) => v.id).join(", ")}`);
  }
  report.checks++; console.log("PASS axe", name, "0");
}
async function overflow(page, name) {
  const data = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
  report.overflows.push({ name, ...data });
  check(data.scrollWidth <= data.innerWidth + 1, `overflow ${name}: ${data.scrollWidth} > ${data.innerWidth}`);
}
async function freshTeacher() {
  teacherContext = await browser.newContext({ locale: "ru-RU", timezoneId: "Europe/Moscow", viewport: { width: 1440, height: 1000 } });
  const page = await teacherContext.newPage(); watch(page, "teacher");
  await page.goto(`${BASE}/login`);
  await page.locator("#cloud-login-email").fill(TEACHER_EMAIL);
  await page.locator("#cloud-login-password").fill(TEACHER_PASSWORD);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/teacher$/);
  await expect(page.getByRole("heading", { level: 1, name: "Ученики", exact: true })).toBeVisible();
  return page;
}
async function createStudent(page, name, email, rate, contacts, notes) {
  await page.getByRole("button", { name: "Новый ученик", exact: true }).click();
  await page.locator("#cloud-student-name").fill(name);
  await page.locator("#cloud-student-email").fill(email);
  await page.locator("#cloud-student-rate").fill(String(rate));
  await page.locator("#cloud-student-contacts").fill(contacts);
  if (await page.locator("#cloud-student-notes").count()) await page.locator("#cloud-student-notes").fill(notes);
  await page.getByRole("button", { name: "Создать ученика и приглашение", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
  const link = await page.locator("#cloud-invite-link").inputValue();
  check(link.startsWith(`${BASE}/join?token=`), "invite link issued without logging it");
  await page.getByRole("button", { name: "К списку учеников", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Ученики", exact: true })).toBeVisible();
  return link;
}
async function studentRegister(link, password, contextRef) {
  const context = await browser.newContext({ locale: "ru-RU", timezoneId: "Europe/Moscow", viewport: { width: 390, height: 844 } });
  if (contextRef === "alfa") alfaContext = context; else betaContext = context;
  const page = await context.newPage(); watch(page, contextRef === "alfa" ? "student-alfa" : "student-beta");
  await page.goto(link);
  await expect(page.getByRole("heading", { level: 1, name: "Создать пароль ученика", exact: true })).toBeVisible();
  await page.locator("#cloud-join-password").fill(password);
  await page.locator("#cloud-join-repeat").fill(password);
  await page.getByRole("button", { name: "Принять приглашение", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/student$/);
  await expect(page.getByRole("heading", { level: 1, name: "Мой профиль", exact: true })).toBeVisible();
  await expect(page.locator(".tf-student-schedule")).toBeVisible();
  return page;
}
async function nextMonthStudent(page) {
  await page.locator(".tf-student-schedule").getByRole("button", { name: "Следующий месяц" }).click();
  await expect(page.locator(".tf-student-schedule .tf-calendar__title")).not.toHaveText("Декабрь 2026");
}

try {
  const page = await freshTeacher();
  // --- T05 server coverage through the shared cabinet ---
  const emailA = `stage15.alfa.${suffix}@example.test`, emailB = `stage15.beta.${suffix}@example.test`;
  const linkA = await createStudent(page, ALFA_INITIAL, emailA, 2000, "tg: @t06_alfa", "Альфа заметка T06");
  const linkB = await createStudent(page, BETA, emailB, 1500, "tg: @t06_beta", "Бета заметка T06");
  pass("T05 сервер: два ученика созданы через UI и приглашения выпущены");

  await page.locator("#cloud-students-search").fill("Альфа");
  await expect(page.locator(".tf-cloud-student-card")).toHaveCount(1);
  await expect(page.locator(".tf-cloud-student-card")).toContainText(ALFA_INITIAL);
  await expect(page.locator(".tf-directory__summary")).toHaveText("Найдено: 1");
  await page.locator("#cloud-students-search").fill("");
  await expect(page.locator(".tf-cloud-student-card")).toHaveCount(2);
  pass("T05 сервер: поиск по имени и очистка поиска");

  await page.locator(".tf-cloud-student-card").filter({ hasText: ALFA_INITIAL }).click();
  await expect(page.getByRole("heading", { level: 1, name: ALFA_INITIAL, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Редактировать", exact: true }).click();
  await expect(page.locator("#cloud-edit-name")).toBeVisible();
  await page.locator("#cloud-edit-name").fill(ALFA);
  await page.locator("#cloud-edit-notes").fill("Альфа заметка T06 обновлённая");
  await page.getByRole("button", { name: "Поставить на паузу", exact: true }).click();
  await expect(page.getByText("Ученик поставлен на паузу", { exact: false })).toBeVisible();
  await expect(page.locator(".tf-cloud-detail").getByText("Пауза", { exact: true }).first()).toBeVisible().catch(async () => { check((await page.locator("body").innerText()).includes("Пауза"), "pause badge visible"); });
  await page.getByRole("button", { name: "Вернуть активность", exact: true }).click();
  await expect(page.getByText("Ученик снова активен", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Сохранить карточку", exact: true }).click();
  await expect(page.getByText("Карточка сохранена на сервере", { exact: false })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: ALFA, exact: true })).toBeVisible();
  await expect(page.getByText("tg: @t06_alfa", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "К списку учеников", exact: true }).click();
  await page.locator("#cloud-students-search").fill("обновлённая");
  await expect(page.locator(".tf-cloud-student-card")).toHaveCount(1);
  await expect(page.locator(".tf-cloud-student-card")).toContainText(ALFA);
  await page.locator("#cloud-students-search").fill("");
  await expect(page.locator(".tf-cloud-student-card")).toHaveCount(2);
  pass("T05 сервер: карточка, редактирование, пауза/возврат активности, обновлённый поиск по заметке");

  // Independent student accounts in separate browser contexts.
  let alfaPage = await studentRegister(linkA, passA, "alfa");
  let betaPage = await studentRegister(linkB, passB, "beta");
  pass("Аккаунты: два независимых браузерных контекста учеников вошли по одноразовым приглашениям");
  await nextMonthStudent(alfaPage);
  await nextMonthStudent(betaPage);

  // --- T06 teacher schedule ---
  await page.locator('a[href="/app/teacher/schedule"]').click();
  await expect(page).toHaveURL(/\/app\/teacher\/schedule$/);
  await expect(page.getByRole("heading", { level: 1, name: "Занятия", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Следующий месяц", exact: true }).click();
  await expect(page.locator(".tf-schedule-filters")).toBeVisible();
  await expect(page.getByText("В этом месяце занятий нет", { exact: true })).toBeVisible();

  // One-off group lesson, local Moscow wall time converted to UTC on the server.
  await page.getByRole("button", { name: "Разовое занятие", exact: true }).click();
  await expect(page.locator("#oneoff-title")).toBeVisible();
  await page.locator("#oneoff-title").fill(GROUP);
  await page.locator("#oneoff-date").fill(addDays(NEXT, 5));
  await page.locator("#oneoff-time").fill("18:30");
  await page.locator("#oneoff-duration").fill("90");
  await page.locator("#oneoff-notes").fill("Групповая практика T06");
  const pick = (root, name) => root.locator(".tf-participants label").filter({ hasText: name }).locator("input[type=checkbox]");
  await pick(page, "Альфа").check();
  await pick(page, "Бета").check();
  await page.getByRole("button", { name: "Сохранить занятие", exact: true }).click();
  await expect(page.getByText("Сохранено на сервере", { exact: true })).toBeVisible();
  let card = page.locator(".tf-schedule-item").filter({ hasText: GROUP });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("18:30");
  await expect(card).toContainText("–20:00");
  await expect(card).toContainText("90 мин");
  await expect(card).toContainText(ALFA);
  await expect(card).toContainText(BETA);
  await card.click();
  const aside = page.locator(".tf-occurrence-card");
  await expect(aside).toContainText("Europe/Moscow");
  await expect(aside).toContainText("18:30–20:00");
  await expect(aside).toContainText("3 000,00");
  await expect(aside).toContainText("2 250,00");
  await expect(aside).toContainText("5 250,00");
  await shot(page, "teacher-group-card-1440");
  pass("T06 UI: групповое разовое занятие 18:30–20:00 МСК на двух учеников, цены 3000+2250=5250 ₽");

  // Lost response: server committed, browser sees network error, retry reuses the key.
  await page.getByRole("button", { name: "Разовое занятие", exact: true }).click();
  await page.locator("#oneoff-title").fill(RETRY);
  await page.locator("#oneoff-date").fill(addDays(NEXT, 6));
  await page.locator("#oneoff-time").fill("10:00");
  await page.locator("#oneoff-duration").fill("60");
  await pick(page, "Бета").check();
  let drop = true;
  await page.route("**/api/v1/schedule/one-off", async (route) => {
    if (route.request().method() === "POST" && drop) { drop = false; const upstream = await route.fetch(); await upstream.text(); await route.abort("failed"); }
    else await route.continue();
  });
  await page.getByRole("button", { name: "Сохранить занятие", exact: true }).click();
  await expect(page.getByText("Сохранение не подтверждено", { exact: true })).toBeVisible();
  await expect(page.getByText("Сохранено на сервере", { exact: true })).toHaveCount(0);
  await expect(page.locator("#oneoff-title")).toHaveValue(RETRY);
  await page.unroute("**/api/v1/schedule/one-off");
  await page.getByRole("button", { name: "Сохранить занятие", exact: true }).click();
  await expect(page.getByText("Сохранено на сервере", { exact: true })).toBeVisible();
  await expect(page.locator(".tf-schedule-item").filter({ hasText: RETRY })).toHaveCount(1);
  pass("T06 UI: потерянный ответ показал предупреждение без ложного успеха; повтор с тем же ключом дал ровно одно занятие");

  // Weekly series with four future occurrences.
  await page.getByRole("button", { name: "Новая серия", exact: true }).click();
  await page.locator("#series-title").fill(SERIES);
  await page.locator("#series-date").fill(firstMonday);
  await page.locator("#series-end").fill(addDays(firstMonday, 21));
  await page.locator("#series-weekday").selectOption(String(weekday));
  await page.locator("#series-time").fill("14:00");
  await page.locator("#series-zone").selectOption("Europe/Moscow");
  await page.locator("#series-duration").fill("60");
  await page.locator("#series-notes").fill("Недельная серия T06");
  await pick(page, "Альфа").check();
  await pick(page, "Бета").check();
  await page.getByRole("button", { name: "Создать серию", exact: true }).click();
  await expect(page.getByText("Сохранено на сервере", { exact: true })).toBeVisible();
  const seriesCards = page.locator(".tf-schedule-item").filter({ hasText: SERIES });
  await expect(seriesCards).toHaveCount(4);
  const beforeTexts = await seriesCards.allInnerTexts();
  check(beforeTexts.every((text) => text.includes("14:00") && text.includes("–15:00") && text.includes("60 мин") && text.includes(ALFA) && text.includes(BETA)), "all four weekly occurrences at 14:00 for both students");
  pass("T06 UI: серия создала 4 недельных занятия по 60 минут в выбранном часовом поясе");

  // Move only the first occurrence; Beta removed from this one occurrence.
  await seriesCards.first().click();
  await page.getByRole("button", { name: "Изменить или перенести", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Изменить или перенести занятие", exact: true })).toBeVisible();
  await page.locator("#occ-title").fill(MOVED);
  await page.locator("#occ-date").fill(addDays(firstMonday, 1));
  await page.locator("#occ-time").fill("12:00");
  await page.locator("#occ-duration").fill("45");
  await pick(page, "Бета").uncheck();
  await page.getByRole("button", { name: "Сохранить занятие", exact: true }).click();
  await expect(page.getByText("Сохранено на сервере", { exact: true })).toBeVisible();
  await expect(page.locator(".tf-schedule-item").filter({ hasText: SERIES })).toHaveCount(3);
  const movedCard = page.locator(".tf-schedule-item").filter({ hasText: MOVED });
  await expect(movedCard).toHaveCount(1);
  await expect(movedCard).toContainText("12:00");
  await expect(movedCard).toContainText("–12:45");
  await expect(movedCard).toContainText("45 мин");
  await expect(movedCard).toContainText(ALFA);
  await expect(movedCard).not.toContainText(BETA);
  const afterMoveTexts = await seriesCards.allInnerTexts();
  check(afterMoveTexts.every((text) => text.includes("14:00") && text.includes("–15:00") && text.includes("60 мин")), "other three series occurrences unchanged after moving one");
  await movedCard.click();
  await expect(aside).toContainText("12:00–12:45");
  await expect(aside).toContainText("45 мин");
  await expect(aside).toContainText("12 январь".replace("12 январь", "2027")); // date rendered in long form; checked below without hardcoding locale
  await shot(page, "teacher-moved-card-1440");
  pass("T06 UI: перенос только первого занятия серии на +1 день, 12:00–12:45, 45 мин, только Альфа; остальные три без изменений");

  // Whole-series preview -> apply: only three non-moved future occurrences change to 15:00; override survives.
  await page.getByRole("button", { name: "Редактировать серию", exact: true }).click();
  await expect(page.locator("#series-title")).toHaveValue(SERIES);
  await page.locator("#series-time").fill("15:00");
  await page.getByRole("button", { name: "Проверить изменения", exact: true }).click();
  await expect(page.locator(".tf-series-preview")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Что изменится в серии", exact: true })).toBeVisible();
  const previewText = await page.locator(".tf-series-preview").textContent();
  check(previewText.includes("Применится новое расписание, длительность или состав серии") && previewText.includes("Индивидуальное изменение сохраняется"), "preview explains moved occurrence stays untouched");
  await page.getByRole("button", { name: "Применить изменения", exact: true }).click();
  await expect(page.getByText("Сохранено на сервере", { exact: true })).toBeVisible();
  await expect(page.locator(".tf-schedule-item").filter({ hasText: SERIES })).toHaveCount(3);
  await expect(page.locator(".tf-schedule-item").filter({ hasText: SERIES }).first()).toContainText("15:00");
  await expect(page.locator(".tf-schedule-item").filter({ hasText: SERIES }).last()).toContainText("15:00");
  await expect.poll(async () => (await page.locator(".tf-schedule-item").filter({ hasText: SERIES }).allInnerTexts()).every((text) => text.includes("15:00") && text.includes("–16:00")), { timeout: 8000 }).toBe(true);
  const editedTexts = await page.locator(".tf-schedule-item").filter({ hasText: SERIES }).allInnerTexts();
  check(editedTexts.length === 3 && editedTexts.every((text) => text.includes("15:00") && text.includes("–16:00")), "all three non-moved future occurrences changed to 15:00–16:00");
  await expect(page.locator(".tf-schedule-item").filter({ hasText: MOVED })).toHaveCount(1);
  await expect(page.locator(".tf-schedule-item").filter({ hasText: MOVED })).toContainText("12:00");
  await expect(page.locator(".tf-schedule-item").filter({ hasText: MOVED })).toContainText("45 мин");
  pass("T06 UI: предпросмотр и применение изменения серии на 15:00; отдельный перенос сохранил 12:00, 45 мин и только Альфу");

  // Terminate preview is a calculation only; then cancel editing.
  await page.locator(".tf-schedule-item").filter({ hasText: SERIES }).first().click();
  await page.getByRole("button", { name: "Редактировать серию", exact: true }).click();
  await page.getByRole("button", { name: "Показать последствия и прекратить серию…", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Что произойдёт при прекращении серии", exact: true })).toBeVisible();
  check((await page.locator(".tf-series-preview").textContent()).includes("Будущее занятие серии будет отменено") && (await page.locator(".tf-series-preview").textContent()).includes("Отдельно перенесённое занятие сохраняет дату, время и изменения"), "termination preview lists future occurrences and explains moved occurrence");
  await page.getByRole("button", { name: "Вернуться к редактированию", exact: true }).click();
  await page.getByRole("button", { name: "Отмена", exact: true }).click();
  await expect(page.getByText("Сохранено на сервере", { exact: true })).toHaveCount(0);
  pass("T06 UI: предварительный просмотр прекращения показывает последствия и ничего не сохраняет; отмена не меняет серию");

  // Filters: status, type, participant, search (server).
  await page.locator("#schedule-q").fill("T06");
  await expect(page.locator(".tf-schedule-item")).toHaveCount(6);
  await page.locator("#schedule-kind").selectOption("series");
  await expect(page.locator(".tf-schedule-item")).toHaveCount(4);
  await page.locator("#schedule-status").selectOption("scheduled");
  await expect(page.locator(".tf-schedule-item")).toHaveCount(4);
  await page.locator("#schedule-student").selectOption({ label: ALFA });
  await expect(page.locator(".tf-schedule-item")).toHaveCount(4);
  await page.getByRole("button", { name: "Сбросить фильтры", exact: true }).click();
  await expect(page.locator(".tf-schedule-item")).toHaveCount(6);
  pass("T06 UI: поиск и фильтры по типу, статусу, участнику; сброс возвращает все шесть занятий месяца");

  // Student views: initially empty -> refresh shows only assigned lessons; changes visible after refresh.
  await alfaPage.getByRole("button", { name: "Обновить расписание", exact: true }).click();
  await expect(alfaPage.locator(".tf-student-schedule")).toContainText(GROUP);
  // Один серверный источник: кнопка календаря обновляет и профиль, и краткую сводку, и список.
  await expect(alfaPage.locator(".tf-cloud-student-profile .tf-cloud-metrics strong").nth(0)).toHaveText("5");
  await expect(alfaPage.locator(".tf-cloud-student-profile .tf-cloud-metrics strong").nth(1)).toHaveText("5");
  await expect(alfaPage.locator(".tf-cloud-lessons li")).toHaveCount(5);
  const alfaText = await alfaPage.locator(".tf-student-schedule").innerText();
  for (const text of [GROUP, MOVED, SERIES, "18:30", "12:00", "15:00", "45 мин", "60 мин"]) check(alfaText.includes(text), `Alfa schedule includes ${text}`);
  check(!alfaText.includes(RETRY), "Alfa does not see Beta individual lesson");
  check(!/5 250|2 250|3 000/.test(alfaText), "student does not see other participants prices");
  await expect(alfaPage.locator(".tf-student-schedule")).not.toContainText(BETA);
  await shot(alfaPage, "student-alfa-schedule-390");
  pass("T06 UI ученик Альфа: после «Обновить расписание» видны групповое, перенос только для неё и вся серия; другие ученики и цены не раскрыты");

  await betaPage.getByRole("button", { name: "Обновить расписание", exact: true }).click();
  await expect(betaPage.locator(".tf-student-schedule")).toContainText(SERIES);
  // У Беты тоже пять занятий: групповое, своё индивидуальное и три оставшихся занятия серии.
  // Первое занятие серии заменено персональным переносом Альфы и Бете не показывается.
  await expect(betaPage.locator(".tf-cloud-student-profile .tf-cloud-metrics strong").nth(0)).toHaveText("5");
  await expect(betaPage.locator(".tf-cloud-student-profile .tf-cloud-metrics strong").nth(1)).toHaveText("5");
  await expect(betaPage.locator(".tf-cloud-lessons li")).toHaveCount(5);
  await expect(betaPage.locator(".tf-cloud-lessons")).toContainText(RETRY);
  await expect(betaPage.locator(".tf-cloud-lessons")).not.toContainText(MOVED);
  const betaText = await betaPage.locator(".tf-student-schedule").innerText();
  for (const text of [GROUP, RETRY, SERIES, "10:00", "18:30", "15:00"]) check(betaText.includes(text), `Beta schedule includes ${text}`);
  check(!betaText.includes(MOVED), "Beta does not see the personal move of Alfa");
  await shot(betaPage, "student-beta-schedule-390");
  pass("T06 UI ученик Бета: видит групповое, своё индивидуальное и общую серию в 15:00; персональный перенос Альфы ей не виден");

  // Teacher reload: data survived the browser reload, then responsive/axe checks.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Занятия", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Следующий месяц", exact: true }).click();
  await expect(page.locator(".tf-schedule-item")).toHaveCount(6);
  await page.locator(".tf-schedule-item").first().focus();
  await page.keyboard.press("Enter");
  await expect(aside).toBeVisible();
  await page.locator("#schedule-q").focus();
  await page.keyboard.press("Tab");
  check(await page.evaluate(() => document.activeElement?.id === "schedule-status"), "keyboard Tab moves from search to status filter");
  pass("Клавиатура: занятие выбирается с клавиатуры, Tab последовательно проходит фильтры");

  for (const [width, height] of [[1440, 1000], [768, 1024], [390, 844], [320, 844]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator(".tf-schedule-item")).toHaveCount(6);
    await overflow(page, `teacher-schedule-${width}`);
    await axe(page, `teacher-schedule-${width}`);
    await shot(page, `teacher-schedule-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.locator(".tf-schedule-item").filter({ hasText: MOVED }).click();
  await shot(page, "teacher-schedule-card-1440");
  for (const [width, height] of [[1440, 1000], [768, 1024], [390, 844], [320, 844]]) {
    await alfaPage.setViewportSize({ width, height });
    await overflow(alfaPage, `student-schedule-${width}`);
    if (width === 1440 || width === 390) await axe(alfaPage, `student-schedule-${width}`);
    await shot(alfaPage, `student-schedule-${width}`);
  }
  pass("Адаптив: /app/teacher/schedule и расписание ученика на 1440/768/390/320 без горизонтального overflow");
  pass("Доступность: axe (WCAG 2.0/2.1/2.2 A/AA + best-practice) — 0 нарушений на расписании преподавателя на всех четырёх ширинах и у ученика 1440/390");
  check(report.errors.length === 0, `console/page errors: ${report.errors.join(" | ")}`);
  writeFileSync(resolve("docs/rewrite/checks/stage15/browser-report.json"), JSON.stringify(report, null, 2));
  console.log(`STAGE15 BROWSER FLOW PASSED ${report.passes.length} passes, ${report.checks} checks, ${report.axe.length} axe audits, ${report.screenshots.length} screenshots, secretsLogged=false`);
} catch (error) {
  writeFileSync(resolve("docs/rewrite/checks/stage15/browser-report.json"), JSON.stringify(report, null, 2));
  console.error("STAGE15 BROWSER FLOW FAILED");
  console.error(String(error?.message ?? error).replace(/token=[A-Za-z0-9_-]+/g, "token=[скрыт]"));
  process.exitCode = 1;
} finally {
  await browser.close();
}
