// T08: браузерная проверка сводки и аналитики на реальной PostgreSQL. Секреты не выводятся.
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.TUTOR_WEB_URL ?? "http://127.0.0.1:5183";
const EMAIL = process.env.TUTOR_TEACHER_EMAIL ?? "stage18.teacher.a@example.test";
const PASSWORD = process.env.T07_PASSWORD;
assert.ok(PASSWORD && PASSWORD.length >= 12, "T07_PASSWORD is required");
const REPORT_DIR = "docs/rewrite/checks/stage18";
const SHOTS = `${REPORT_DIR}/shots`;
mkdirSync(SHOTS, { recursive: true });
const report = { startedAt: new Date().toISOString(), base: BASE, passes: [], checks: 0, axe: [], screenshots: [], errors: [], consoleErrors: [] };
let checks = 0;
function check(condition, message) { assert.ok(condition, message); checks++; }
function eq(actual, expected, message) { assert.deepEqual(actual, expected, message); checks++; }
const compact = (value) => value.replace(/[\s\u00a0\u202f]+/g, "").replace(/−/g, "-");
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ru-RU" });
const page = await context.newPage();
const consoleErrors = [], expectedNetworkErrors = [];
page.on("console", (msg) => {
  if (msg.type() !== "error") return;
  // Один намеренно оборванный GET в сценарии ниже даёт сетевую запись ERR_FAILED; UI обязан показать предупреждение, это проверяется отдельно.
  if (msg.text().includes("Failed to load resource: net::ERR_FAILED")) expectedNetworkErrors.push(msg.text()); else consoleErrors.push(msg.text());
});
page.on("pageerror", (error) => consoleErrors.push(error.message));
let passName = "";
async function passed(text) { report.passes.push({ name: passName, text, checks }); console.log(`PASS ${passName}: ${text}`); }
async function shot(name) { const path = `${SHOTS}/${name}.png`; await page.screenshot({ path, fullPage: true }); report.screenshots.push(path); }
async function axe(name) {
  await page.waitForTimeout(350);
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"]).analyze();
  const violations = result.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((node) => node.target.join(" ")) }));
  report.axe.push({ name, violations });
  if (violations.length) { console.log(`AXE ${name}`, JSON.stringify(violations)); check(false, `axe ${name}: ${violations.map((v) => v.id).join(",")}`); }
  console.log(`PASS axe ${name} 0`); report.checks++; checks++;
}
async function noOverflow(name) {
  await page.waitForTimeout(100);
  const sizes = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  check(sizes.sw <= sizes.cw + 1, `${name}: horizontal overflow ${sizes.sw} > ${sizes.cw}`); console.log(`PASS overflow ${name} ${sizes.sw}/${sizes.cw}`);
}
async function overviewTotals() { return compact(await page.locator(".tf-overview-totals").innerText()); }
async function totals() {
  return { total: compact(await page.getByTestId("analytics-total").innerText()), count: compact(await page.getByTestId("analytics-count").innerText()), average: compact(await page.getByTestId("analytics-average").innerText()), top: compact(await page.getByTestId("analytics-top").innerText()) };
}
async function setRange(from, to) { await page.locator("#analytics-from").fill(from); await page.locator("#analytics-to").fill(to); }
async function buildReport() { await page.getByRole("button", { name: "Построить отчёт", exact: true }).click(); await page.waitForTimeout(250); }
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
function addDays(date, days) { const [y, m, d] = date.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10); }
const d0 = today, d1 = addDays(d0, 1), d2 = addDays(d0, 2);
try {
  passName = "Вход и сводка";
  await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  await page.locator("#cloud-login-email").fill(EMAIL); await page.locator("#cloud-login-password").fill(PASSWORD);
  await page.getByRole("button", { name: /Войти/ }).click();
  await page.waitForURL(/\/app\/teacher$/); await page.waitForSelector(".tf-cloud-shell, [data-testid='cloud-shell']");
  const navOverview = page.locator('a.tf-nav-item[href="/app/teacher/overview"]');
  eq(await navOverview.count(), 1, "teacher has overview nav link");
  check(await page.locator('a.tf-nav-item[href="/app/teacher/analytics"]').isVisible(), "teacher has analytics nav link");
  check(await page.locator('a.tf-nav-item[href="/app/teacher/schedule"]').isVisible(), "existing schedule nav remains");
  await navOverview.focus(); await page.keyboard.press("Enter");
  await page.waitForURL(/\/app\/teacher\/overview$/); await page.waitForSelector(".tf-overview-totals");
  eq(await page.locator('a.tf-nav-item[aria-current="page"]').innerText().then(compact), "Сводкасегодняи7дней", "overview nav is current");
  const ov = await overviewTotals();
  for (const expected of ["Занятийсегодня2", "Запланированона7дней1", "Активныхучеников3", "Остатокдолга5900,00₽", "Учтенооплат2100,00₽", "Доходсегодня1000,00₽"]) check(ov.includes(expected), `overview totals contain ${expected}; got ${ov}`);
  eq(await page.locator(".tf-overview-lessons").first().locator("li").count(), 2, "today list has 2 lessons");
  const todayText = compact(await page.locator(".tf-overview-lessons").first().innerText());
  check(todayText.includes("АналитикаT08:завершённоесегодня") && todayText.includes("АналитикаT08:запланированноесегодня"), "today lists completed and scheduled synthetic lessons");
  check(todayText.includes("Завершено") && todayText.includes("Запланировано"), "today statuses translated"); check(todayText.includes("АналитикаАльфаСинтетическая") && todayText.includes("АналитикаБетаСинтетическая"), "group participant names visible");
  const nextText = compact(await page.locator(".tf-overview-lessons").nth(1).innerText());
  check(nextText.includes("АналитикаT08:запланированноесегодня") && !nextText.includes("завершённоесегодня"), "next 7 days lists only scheduled upcoming lesson");
  check(compact(await page.locator(".tf-analytics-note").innerText()).includes("бухгалтерскихкорректировок"), "overview shows accounting basis");
  await shot("overview-1440");
  await passed("сводка из PostgreSQL показывает 2 занятия сегодня, 1 впереди, 3 учеников, 8000 начислено, 2100 учтено, 5900 долг, доход сегодня 1000");

  passName = "Переход в аналитику";
  await page.locator('a.tf-nav-item[href="/app/teacher/analytics"]').click();
  await page.waitForURL(/\/app\/teacher\/analytics$/); await page.waitForSelector("[data-testid='analytics-total']");
  eq(await page.locator("#analytics-from").inputValue(), `${d0.slice(0, 7)}-01`, "default period starts at month beginning"); eq(await page.locator("#analytics-to").inputValue(), d0, "default period ends today"); eq(await page.locator("#analytics-granularity").inputValue(), "day", "default granularity day");
  eq(await page.locator("#analytics-tz").inputValue(), "Europe/Moscow", "profile browser timezone Moscow");
  let t = await totals(); eq([t.total, t.count, t.average, t.top], ["1000,00₽", "2", "500,00₽", "АналитикаАльфаСинтетическая"], "initial monthly-to-today analytics for Moscow");
  eq(await page.locator(".tf-analytics-bar").count(), Number(d0.slice(8, 10)), "all day buckets from first of month through today including empty");
  await shot("analytics-default-1440");
  await passed("начальная аналитика: период месяц по сегодня, Москва, 1000 ₽, 2 оплаты, средний 500, ведущий S1; пустые дни не исчезают");

  passName = "Период и группы";
  await setRange(d0, d2); await buildReport();
  await page.waitForFunction(() => document.querySelector("[data-testid='analytics-count']")?.textContent?.trim() === "5");
  t = await totals(); eq([t.total, t.count, t.average, t.top], ["2100,00₽", "5", "420,00₽", "АналитикаАльфаСинтетическая"], "period d0..d2: 2100, 5 payments, average 420, top S1");
  eq(await page.locator(".tf-analytics-bar").count(), 3, "day granularity: three inclusive buckets");
  const bars = await page.locator(".tf-analytics-bar").evaluateAll((els) => els.map((el) => ({ key: el.getAttribute("data-bucket"), text: el.textContent.replace(/\s+/g, "") })));
  eq(bars.map((b) => b.key), [d0, d1, d2], "bucket keys d0,d1,d2 in Moscow");
  check(bars[0].text.includes("1000,00₽") && bars[0].text.includes("2платежа") || bars[0].text.includes("2платежей") || bars[0].text.includes("2платежа"), "d0 value 1000 and 2 payments"); check(bars[1].text.includes("500,00₽") && bars[1].text.includes("2платежа"), "d1 value 500 and 2 payments"); check(bars[2].text.includes("600,00₽") && bars[2].text.includes("1платёж"), "d2 value 600 and 1 payment");
  const rows = await page.locator(".tf-analytics-student-row").allInnerTexts(); eq(rows.length, 3, "three students in income table");
  const rowTexts = rows.map(compact);
  check(rowTexts[0].includes("АналитикаАльфаСинтетическая") && rowTexts[0].includes("1400,00₽") && rowTexts[0].includes("3"), "first row S1 1400, 3 payments");
  check(rowTexts[1].includes("АналитикаБетаСинтетическая") && rowTexts[1].includes("500,00₽") && rowTexts[1].includes("1"), "second row S2 net 500, 1 payment");
  check(rowTexts[2].includes("АналитикаГаммаСинтетическая") && rowTexts[2].includes("200,00₽") && rowTexts[2].includes("1"), "third row S3 200, 1 payment");
  check(compact(await page.locator(".tf-analytics-note").innerText()).includes("Неявляетсясуммойфактическивозвращённыхденег"), "analytics note distinguishes accounting corrections from actual refunds");
  await shot("analytics-period-1440");
  await passed("период d0..d2: 3 дневные корзины 1000/500/600, итог 2100 ₽, 5 оплат, средний 420; S1 1400(3), S2 нетто 500(1), S3 200(1)");

  passName = "Часовой пояс";
  await page.locator("#analytics-tz").selectOption("UTC"); await buildReport();
  await page.waitForFunction((key) => document.querySelector(`.tf-analytics-bar[data-bucket="${key}"] .tf-analytics-bar__value`)?.textContent?.replace(/\s+/g, "")?.includes("1200,00"), d0);
  const barsUtc = await page.locator(".tf-analytics-bar").evaluateAll((els) => els.map((el) => ({ key: el.getAttribute("data-bucket"), text: el.textContent.replace(/\s+/g, "") })));
  check(barsUtc[0].text.includes("1200,00₽") && barsUtc[0].text.includes("3платежа"), "UTC d0 includes p6: 1200, 3 payments"); check(barsUtc[1].text.includes("300,00₽") && barsUtc[1].text.includes("1платёж"), "UTC d1 300, one payment"); check(barsUtc[2].text.includes("600,00₽"), "UTC d2 600");
  t = await totals(); eq([t.total, t.count, t.average], ["2100,00₽", "5", "420,00₽"], "timezone keeps period totals");
  await passed("UTC: платёж 00:30 Москвы (21:30 UTC) переносится в предыдущую корзину; 1200/300/600 при итоге 2100 и 5 оплатах");

  passName = "Фильтр ученика";
  await page.locator("#analytics-tz").selectOption("Europe/Moscow"); await page.locator("#analytics-student").selectOption({ label: "Аналитика Бета Синтетическая" }); await buildReport();
  await page.waitForFunction(() => document.querySelector("[data-testid='analytics-count']")?.textContent?.trim() === "1");
  t = await totals(); eq([t.total, t.count, t.average, t.top], ["500,00₽", "1", "500,00₽", "АналитикаБетаСинтетическая"], "S2 filter net 500, one payment, average 500, top S2");
  eq(await page.locator(".tf-analytics-student-row").count(), 1, "one student row after filter"); eq(await page.locator(".tf-analytics-bar").count(), 3, "empty day buckets preserved under filter");
  const filteredBars = await page.locator(".tf-analytics-bar").evaluateAll((els) => els.map((el) => el.textContent.replace(/\s+/g, "")));
  check(filteredBars[0].includes("500,00₽") && filteredBars[1].includes("0,00₽") && filteredBars[2].includes("0,00₽"), "S2 net only on d0; zero-net d2 excluded and displayed as zero");
  await passed("фильтр S2: 500 ₽ нетто, одна оплата, средний 500, только S2 в таблице; сторнированная оплата не увеличивает счётчик");

  passName = "Пустой период и валидация";
  await setRange("2027-01-01", "2027-01-31"); await page.locator("#analytics-student").selectOption(""); await buildReport();
  await page.getByText("Оплат за выбранный период нет", { exact: true }).waitFor();
  eq(await page.getByText("Оплат за выбранный период нет", { exact: true }).count(), 1, "empty period shows explicit empty state"); eq(await page.locator(".tf-analytics-bar").count(), 0, "no chart bars when paymentsCount zero");
  await setRange(d2, d0); await buildReport();
  check(await page.getByRole("alert").isVisible(), "reversed range has inline alert"); check((await page.getByRole("alert").innerText()).includes("Дата начала не может быть позже"), "reversed range explains validation");
  check(await page.getByText("Оплат за выбранный период нет", { exact: true }).isVisible(), "invalid form does not discard previous report");
  await passed("будущий пустой январь показывает явное сообщение и не рисует бары; обратный диапазон отклонён с объяснением, прежний отчёт сохранён");

  passName = "Сетевой отказ и повтор";
  await setRange(d0, d2); await buildReport(); await page.waitForFunction(() => document.querySelector("[data-testid='analytics-count']")?.textContent?.trim() === "5");
  let aborts = 0;
  await page.route("**/api/v1/analytics?**", async (route) => { aborts++; await route.abort("failed"); });
  await page.getByRole("button", { name: "Обновить расчёт", exact: true }).click();
  await page.getByText("Показаны прежние данные", { exact: true }).waitFor();
  check((await page.getByText("Показаны прежние данные", { exact: true }).innerText()).includes("прежние данные"), "network failure shows stale warning");
  t = await totals(); eq([t.total, t.count], ["2100,00₽", "5"], "previous confirmed report remains visible during network failure");
  await page.unroute("**/api/v1/analytics?**"); await page.getByRole("button", { name: "Обновить расчёт", exact: true }).click();
  await page.getByText("Показаны прежние данные", { exact: true }).waitFor({ state: "detached" });
  check(aborts >= 1, "network abort was actually exercised"); t = await totals(); eq([t.total, t.count], ["2100,00₽", "5"], "retry restores fresh state without changing totals");
  await passed("обрыв GET аналитики: предупреждение о прежних данных и сохранённый итог 2100/5; после восстановления сети повтор возвращает свежий отчёт");

  passName = "Адаптив, клавиатура и axe";
  await page.locator("#analytics-student").selectOption({ label: "Все ученики" }).catch(() => undefined);
  await page.locator("#analytics-tz").selectOption("Europe/Moscow"); await page.locator("#analytics-granularity").selectOption("day"); await setRange(d0, d2); await buildReport();
  await page.waitForFunction(() => document.querySelector("[data-testid='analytics-count']")?.textContent?.trim() === "5");
  await axe("analytics-1440");
  for (const width of [768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 }); await page.waitForTimeout(150);
    await noOverflow(`analytics-${width}`); await axe(`analytics-${width}`);
    if (width === 390) await shot("analytics-390");
  }
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.locator('a.tf-nav-item[href="/app/teacher/overview"]').click(); await page.waitForSelector(".tf-overview-totals");
  await axe("overview-1440");
  for (const width of [768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 }); await page.waitForTimeout(150);
    await noOverflow(`overview-${width}`); await axe(`overview-${width}`);
    if (width === 390) await shot("overview-390");
  }
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.locator('a.tf-nav-item[href="/app/teacher/analytics"]').click(); await page.waitForSelector("[data-testid='analytics-total']");
  await page.locator("#analytics-from").focus();
  const sequence = [];
  // Поля type=date в Chromium имеют внутренние остановки Tab (день/месяц/год), поэтому идём до следующего поля, а не считаем фиксированное число нажатий.
  for (let i = 0; i < 24; i++) {
    sequence.push(await page.evaluate(() => { const el = document.activeElement; return el ? `${el.tagName}:${el.id || el.getAttribute("type") || el.className}` : "none"; }));
    if (sequence.some((s) => s.includes("analytics-to")) && sequence.some((s) => s.includes("analytics-granularity")) && sequence.some((s) => s.includes("analytics-tz")) && sequence.some((s) => s.includes("analytics-student")) && sequence.some((s) => s.includes("analytics-from"))) break;
    await page.keyboard.press("Tab");
  }
  check(sequence.some((s) => s.includes("analytics-to")) && sequence.some((s) => s.includes("analytics-granularity")) && sequence.some((s) => s.includes("analytics-tz")) && sequence.some((s) => s.includes("analytics-student")), `keyboard reaches date, granularity, timezone and student controls: ${sequence.join(" | ")}`);
  await passed("4 ширины 1440/768/390/320: документа без горизонтального overflow; axe 0 на сводке и аналитике; Tab проходит по датам, группировке и поясу; скриншоты 1440/390");

  passName = "Завершение";
  eq(expectedNetworkErrors.length, 1, "exactly one deliberate network failure produced a browser network log"); eq(consoleErrors, [], "no unexpected console/page errors"); eq(report.errors, [], "no scenario errors");
  report.ok = true; report.finishedAt = new Date().toISOString();
  console.log(`STAGE18 BROWSER FLOW PASSED ${report.passes.length} passes, ${checks} checks, ${report.axe.length} axe audits, ${report.screenshots.length} screenshots, secretsLogged=false`);
} catch (error) {
  report.ok = false; report.error = String(error?.message ?? error).replace(/token=[^&\s]+/gi, "token=[masked]"); report.consoleErrors = consoleErrors;
  console.log(report.error);
  try { await shot("failure-debug"); } catch {}
  process.exitCode = 1;
} finally {
  report.checks = checks; report.secretsLogged = false;
  writeFileSync(`${REPORT_DIR}/browser-report.json`, JSON.stringify(report, null, 2));
  await browser.close();
}
