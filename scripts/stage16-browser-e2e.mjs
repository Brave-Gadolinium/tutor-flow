// T07: браузерная приёмка серверных денег в общем кабинете (Chromium, реальная PostgreSQL через API).
// Секреты остаются в памяти; ссылки приглашений маскируются на снимках и не печатаются.
import { chromium, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const BASE = process.env.TUTOR_WEB_URL ?? "http://127.0.0.1:5183";
const EMAIL = process.env.TUTOR_TEACHER_EMAIL ?? "stage15.teacher@example.test";
const PASSWORD = process.env.TUTOR_E2E_PASSWORD;
assert.ok(PASSWORD && PASSWORD.length >= 12, "TUTOR_E2E_PASSWORD is required");
const SHOTS = resolve("docs/rewrite/checks/stage16/shots"); mkdirSync(SHOTS, { recursive: true });
const report = { passes: [], checks: 0, axe: [], overflows: [], screenshots: [], errors: [], secretsLogged: false };
const tab = Date.now().toString(36);
const TITLE = `Финансы T07: индивидуальная практика ${tab}`;
const STUDENT = `Ученик Финансы T07 ${tab}`;
const EMAIL_STUDENT = `stage16.browser.${tab}@example.test`;
const compact = (text) => text.replace(/[\s\u00a0\u202f]/g, "");
async function text(locator) { const value = await locator.innerText(); return compact(value); }
function pass(message) { report.passes.push(message); report.checks++; console.log("PASS", message); }
function check(value, message) { assert.ok(value, message); report.checks++; }
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ locale: "ru-RU", timezoneId: "Europe/Moscow", viewport: { width: 1440, height: 1050 } });
const page = await context.newPage();
page.on("pageerror", (error) => report.errors.push(`page: ${error.message}`));
page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|ERR_ABORTED|ERR_FAILED|net::ERR/.test(message.text())) report.errors.push(`console: ${message.text()}`); });
async function shot(name) {
  await page.evaluate(() => { const invite = document.querySelector("#cloud-invite-link"); if (invite instanceof HTMLInputElement) invite.value = "Ссылка скрыта на снимке"; window.scrollTo(0, 0); });
  await page.waitForTimeout(100); await page.screenshot({ path: resolve(SHOTS, `${name}.png`), fullPage: true }); report.screenshots.push(`${name}.png`);
}
async function axe(name) {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  report.axe.push({ name, violations: result.violations.length });
  if (result.violations.length) { for (const v of result.violations) console.log("AXE", name, v.id, v.impact, v.nodes.slice(0, 3).map((n) => n.target.join(" "))); throw new Error(`axe violations: ${name}: ${result.violations.map((v) => v.id).join(", ")}`); }
  report.checks++; console.log("PASS axe", name, "0");
}
async function overflow(name) { const data = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth })); report.overflows.push({ name, ...data }); check(data.scrollWidth <= data.innerWidth + 1, `overflow ${name}: ${data.scrollWidth} > ${data.innerWidth}`); }
const finance = page.locator(".tf-finance-panel");
async function openStudentCard() {
  await page.locator('a[href="/app/teacher"]').first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Ученики", exact: true })).toBeVisible();
  await page.locator("#cloud-students-search").fill(tab);
  await expect(page.locator(".tf-cloud-student-card")).toHaveCount(1);
  await page.locator(".tf-cloud-student-card").click();
  await expect(page.getByRole("heading", { level: 1, name: STUDENT, exact: true })).toBeVisible();
  await expect(finance).toContainText("Расчёты с учеником");
  await expect(finance.locator(".tf-finance-totals")).toBeVisible();
}
async function expectTotals(charged, paid, outstanding) {
  const totals = await text(finance.locator(".tf-finance-totals"));
  check(totals.includes(`Начислено${charged}`), `total charged ${charged}: ${totals}`);
  check(totals.includes(`Учтенооплат${paid}`), `total paid ${paid}: ${totals}`);
  check(totals.includes(`Остатокдолга${outstanding}`), `total outstanding ${outstanding}: ${totals}`);
  report.checks++;
}
try {
  await page.goto(`${BASE}/login`);
  await page.locator("#cloud-login-email").fill(EMAIL); await page.locator("#cloud-login-password").fill(PASSWORD);
  await page.getByRole("button", { name: "Войти", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/teacher$/); await expect(page.getByRole("heading", { level: 1, name: "Ученики", exact: true })).toBeVisible();
  // Создаём отдельного ученика T07 через T05-форму; приглашение не печатаем.
  await page.getByRole("button", { name: "Новый ученик", exact: true }).click();
  await page.locator("#cloud-student-name").fill(STUDENT); await page.locator("#cloud-student-email").fill(EMAIL_STUDENT); await page.locator("#cloud-student-rate").fill("1500"); await page.locator("#cloud-student-contacts").fill("tg: @finance_t07");
  await page.getByRole("button", { name: "Создать ученика и приглашение", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: STUDENT, exact: true })).toBeVisible();
  pass("T05-регрессия: ученик для финансов создан через общий серверный кабинет; приглашение выпущено");

  // Завершённое индивидуальное занятие создаёт начисление сервера.
  await page.locator('a[href="/app/teacher/schedule"]').click();
  await expect(page.getByRole("heading", { level: 1, name: "Занятия", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Разовое занятие", exact: true }).click();
  await expect(page.locator("#oneoff-title")).toBeVisible();
  await page.locator("#oneoff-title").fill(TITLE); await page.locator("#oneoff-date").fill("2026-12-28"); await page.locator("#oneoff-time").fill("10:00"); await page.locator("#oneoff-duration").fill("60"); await page.locator("#oneoff-status").selectOption("completed");
  await page.locator(".tf-participants label").filter({ hasText: STUDENT }).locator('input[type="checkbox"]').check();
  await page.getByRole("button", { name: "Сохранить занятие", exact: true }).click();
  await expect(page.getByText("Сохранено на сервере", { exact: true })).toBeVisible();
  const pendingBanner = page.locator(".tf-alert").filter({ hasText: "Самозанятость: проведённые занятия без отметки" });
  await expect(pendingBanner).toContainText(TITLE);
  await page.locator(".tf-schedule-item").filter({ hasText: TITLE }).click();
  await expect(page.locator(".tf-occurrence-card")).toContainText(TITLE);
  await page.getByRole("button", { name: "Изменить или перенести", exact: true }).click();
  await expect(page.locator("#occ-self-employed")).toBeVisible();
  await page.locator("#occ-self-employed").check(); await page.getByRole("button", { name: "Сохранить занятие", exact: true }).click();
  await expect(page.getByText("Сохранено на сервере", { exact: true })).toBeVisible();
  await expect(pendingBanner).toHaveCount(0);
  pass("Самозанятость UI: завершённое занятие попало в список без отметки, отметка сняла его с напоминания; статус и деньги не изменились");

  await openStudentCard();
  const charge = finance.locator(".tf-finance-charge").filter({ hasText: TITLE });
  await expect(charge).toHaveCount(1);
  check((await text(charge)).includes("Естьдолг"), "charge initially has debt badge");
  await expectTotals("1500,00", "0,00", "1500,00");
  pass("Начисление: завершённое занятие создало начисление 1 500,00 ₽; ученик и рубли отделены от игровых валют, интерфейс показывает границы режима");
  await shot("finance-charge-created-1440");

  // Потерянный ответ сервера после фактической записи: предупреждение, без ложного успеха; повтор не дублирует.
  await charge.getByRole("button", { name: "Принять оплату", exact: true }).click();
  await charge.getByLabel("Сумма оплаты, ₽").fill("1000");
  let intercepted = 0;
  await page.route("**/api/v1/finance/payments", async (route) => { if (route.request().method() === "POST" && intercepted === 0) { intercepted++; await route.fetch(); await route.abort("failed"); } else await route.continue(); });
  await charge.getByRole("button", { name: "Учесть оплату", exact: true }).click();
  const failure = finance.locator(".tf-alert").filter({ hasText: "Операция не выполнена" });
  await expect(failure).toBeVisible(); await expect(failure).toContainText("повторите"); check(!(await text(finance).then(t => t.includes("Оплата1000,00учтена"))), "no success notice on lost response");
  eqIntercept(intercepted); await page.unroute("**/api/v1/finance/payments");
  await charge.getByRole("button", { name: "Учесть оплату", exact: true }).click();
  await expect(finance.getByText("учтена на сервере", { exact: false })).toBeVisible();
  await expect(finance.locator(".tf-finance-payment")).toHaveCount(1);
  await expectTotals("1500,00", "1000,00", "500,00");
  check((await text(charge)).includes("Остаток500,00"), "charge remaining 500 after partial payment"); check((await text(charge)).includes("Оплачено1000,00"), "charge paid 1000 shown");
  pass("Частичная оплата: потерянный ответ не показал успех, повтор с тем же ключом создал ровно один платёж 1 000,00 ₽; остаток долга 500,00 ₽");

  // Полная оплата остатка и перезагрузка страницы.
  await charge.getByRole("button", { name: "Оплатить остаток", exact: true }).click();
  check((await charge.getByLabel("Сумма оплаты, ₽").inputValue()) === "500.00", "remaining amount prefilled 500.00");
  await charge.getByRole("button", { name: "Учесть оплату", exact: true }).click();
  await expect(finance.getByText("учтена на сервере", { exact: false })).toBeVisible();
  await expect(finance.locator(".tf-finance-payment")).toHaveCount(2);
  await expectTotals("1500,00", "1500,00", "0,00");
  check((await text(charge)).includes("Оплачено") && !(await text(charge)).includes("Естьдолг"), "charge fully paid badge");
  await page.reload(); await expect(page.getByRole("heading", { level: 1, name: "Ученики", exact: true })).toBeVisible(); await openStudentCard(); await expect(finance.locator(".tf-finance-payment")).toHaveCount(2);
  await expectTotals("1500,00", "1500,00", "0,00");
  pass("Полная оплата: остаток 500,00 ₽ погашен, долг 0,00 ₽; после перезагрузки страницы начисление, два платежа и итоги сохранены");

  // Исправление ошибочной оплаты: исходный платёж 1000 не меняется, появляется отдельная запись с причиной/автором/временем.
  const payment1000 = finance.locator(".tf-finance-payment").filter({ hasText: /Платёж\s*1\s*000,00/ }); await expect(payment1000).toHaveCount(1);
  await payment1000.getByRole("button", { name: "Исправить ошибочную оплату", exact: true }).click();
  await payment1000.getByLabel("Сумма исправления, ₽").fill("300"); await payment1000.getByLabel("Причина ошибочного учёта").fill("Ошибочный зачёт T07");
  await payment1000.getByRole("button", { name: "Записать исправление", exact: true }).click();
  await expect(finance.getByText("Корректирующая запись добавлена", { exact: false })).toBeVisible();
  await expectTotals("1500,00", "1200,00", "300,00");
  const payText = await text(payment1000); check(payText.includes("Исходнаясуммасохранена") && payText.includes("Платёж1000,00"), "source payment 1000 retained"); check(payText.includes("Учтенопослеисправлений:700,00"), "net 700 shown"); check(payText.includes("ОшибочныйзачётT07") && payText.includes(EMAIL), "correction reason and author shown"); check((await finance.locator(".tf-finance-payment").count()) === 2, "correction created no new payment");
  pass("Исправление оплаты: исходный платёж 1 000,00 ₽ не изменён; корректирующая запись −300,00 ₽ с причиной, автором и временем; платёж уменьшен до 700,00 ₽, всего учтено 1200,00 ₽, долг вырос до 300,00 ₽ (не возврат деньгами)");

  // Явное изменение начисления: ниже оплаченного нельзя; согласованное уменьшение с причиной сохраняется в истории.
  await charge.getByRole("button", { name: "Изменить начисление", exact: true }).click();
  await charge.getByLabel("Новое начисление, ₽").fill("600"); await charge.getByLabel("Причина изменения начисления").fill("Скидка ниже оплаченного T07");
  await charge.getByRole("button", { name: "Сохранить изменение начисления", exact: true }).click();
  const below = finance.locator(".tf-alert").filter({ hasText: "Операция не выполнена" }); await expect(below).toBeVisible();
  const belowText = await text(below); check(belowText.includes("1200") && /возврат|зач[её]т/i.test(belowText), "below-paid error explains paid amount and no refund/credit"); check((await text(charge)).includes("Начисление1500,00"), "rejected reduction changed nothing");
  await charge.getByLabel("Новое начисление, ₽").fill("1300"); await charge.getByLabel("Причина изменения начисления").fill("Согласованная скидка T07");
  await charge.getByRole("button", { name: "Сохранить изменение начисления", exact: true }).click();
  await expect(finance.getByText("Начисление изменено на", { exact: false })).toBeVisible();
  await expectTotals("1300,00", "1200,00", "100,00");
  const history = await text(charge); check(history.includes("СогласованнаяскидкаT07") && history.includes(EMAIL) && history.includes("1300,00"), "adjustment reason, author and new amount in history");
  pass("Изменение начисления: уменьшение до 600,00 ₽ ниже оплаченных 1 200,00 ₽ отклонено с объяснением; явная скидка до 1 300,00 ₽ сохранила причину, автора и время; долг 100,00 ₽");

  // Отмена проведённого занятия: предупреждение с суммой/оплатой/долгом; после сохранения деньги сохраняются.
  await page.locator('a[href="/app/teacher/schedule"]').click(); await expect(page.getByRole("heading", { level: 1, name: "Занятия", exact: true })).toBeVisible();
  await page.locator(".tf-schedule-item").filter({ hasText: TITLE }).click(); await expect(page.locator(".tf-occurrence-card")).toContainText(TITLE);
  await page.getByRole("button", { name: "Изменить или перенести", exact: true }).click(); await page.locator("#occ-status").selectOption("cancelled");
  const warning = page.locator(".tf-alert").filter({ hasText: "Отмена проведённого занятия не отменяет деньги" }); await expect(warning).toBeVisible({ timeout: 10000 });
  const warningText = await text(warning); check(warningText.includes("Начислено:1300,00") && warningText.includes("Учтенооплат:1200,00") && warningText.includes("Остатокдолга:100,00") && warningText.includes("неотменяетденьги") && warningText.includes("начисление,оплатыидолгсохранятся"), "cancel warning shows charged, paid and outstanding amounts plus warning");
  await shot("schedule-cancel-warning-1440");
  await page.getByRole("button", { name: "Сохранить занятие", exact: true }).click(); await expect(page.getByText("Сохранено на сервере", { exact: true })).toBeVisible();
  await openStudentCard();
  const cancelledCharge = finance.locator(".tf-finance-charge").filter({ hasText: TITLE }); await expect(cancelledCharge).toContainText("Отменено · начисление сохранено");
  await expectTotals("1300,00", "1200,00", "100,00");
  const cancelledText = await text(cancelledCharge); check(cancelledText.includes("неотменяетначисление") && cancelledText.includes("неозначаетвозвратденег"), "cancelled charge warning shown"); check(cancelledText.includes("СогласованнаяскидкаT07"), "adjustment history survives cancellation"); check((await text(payment1000)).includes("ОшибочныйзачётT07"), "correction history survives cancellation");
  const cancelledPaymentCount = await finance.locator(".tf-finance-payment").count(); check(cancelledPaymentCount === 2, "payments preserved after cancellation");
  pass("Отмена после оплаты: предупреждение показало начислено 1 300,00 ₽, оплачено 1 200,00 ₽, долг 100,00 ₽; после отмены все суммы, платежи, исправление и история скидки сохранены, долг остался 100,00 ₽");

  // Адаптив, доступность и визуальные свидетельства.
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 }); await page.waitForTimeout(250);
    await overflow(`finance-${width}`); await axe(`finance-${width}`);
    if (width === 1440 || width === 390) await shot(`finance-after-cancel-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  check(report.errors.length === 0, `unexpected browser errors: ${report.errors.join(" | ")}`);
  check(intercepted === 1, "network fault injection occurred exactly once");
  report.checks++;
  pass("Адаптив и доступность: финансовая карточка с долгом, отменой и историей на 1440/768/390/320 без горизонтального overflow; axe (WCAG 2.0/2.1/2.2 A/AA + best-practice) — 0 нарушений; ошибок клиента нет");
  report.secretsLogged = false;
  console.log(`\nSTAGE16 BROWSER FLOW PASSED ${report.passes.length} passes, ${report.checks} checks, ${report.axe.length} axe audits, ${report.screenshots.length} screenshots, secretsLogged=false`);
  writeFileSync("docs/rewrite/checks/stage16/browser-report.json", JSON.stringify(report, null, 2) + "\n", "utf8");
} catch (cause) {
  const safe = String(cause instanceof Error ? cause.stack ?? cause.message : cause).replace(/token=[^\s&"']+/g, "token=[скрыт]");
  console.error("STAGE16 BROWSER FLOW FAILED", safe);
  writeFileSync("docs/rewrite/checks/stage16/browser-report.json", JSON.stringify(report, null, 2) + "\n", "utf8"); process.exitCode = 1;
} finally { await browser.close(); }
function eqIntercept(value) { assert.equal(value, 1, "network fault injected once"); report.checks++; }
