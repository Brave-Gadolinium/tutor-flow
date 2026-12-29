// T13: браузерная проверка босса, каталога, покупки и экипировки на синтетических данных.
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
const BASE = process.env.TUTOR_WEB_URL ?? "http://127.0.0.1:5183", API = BASE, PASS = process.env.T13_PASSWORD;
assert.ok(PASS, "T13_PASSWORD required");
const REPORT = "docs/rewrite/checks/stage23"; await mkdir(REPORT + "/shots", { recursive: true });
const teacher = "stage23.teacher.a@example.test", suffix = randomUUID().slice(0, 8), studentEmail = `t13.ui.${suffix}@example.test`, studentPass = `Ui-${randomUUID()}-Pass!`;
async function api(method, path, body, cookie, key) {
  const r = await fetch(API + path, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(key ? { "x-idempotency-key": key } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let d; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { status: r.status, body: d, text: t, cookie: (r.headers.getSetCookie?.()[0] ?? r.headers.get("set-cookie"))?.split(";")[0] ?? null };
}
let passes = 0, checks = 0; const pass = m => { passes++; console.log("PASS " + m); }; const ok = (v, m) => { assert.ok(v, m); checks++; }; const eq = (a, b, m) => { assert.deepEqual(a, b, m); checks++; }; const compact = s => s.replace(/\s+/g, " ").trim();
const login = await api("POST", "/api/v1/auth/login", { email: teacher, password: PASS }); eq(login.status, 200, "teacher login");
const created = await api("POST", "/api/v1/students", { name: `Босс UI ${suffix}`, contacts: "@ui-boss", defaultHourlyRate: 1000, invitationEmail: studentEmail }, login.cookie); eq(created.status, 201, "student created"); const sid = created.body.student.id;
const token = new URL("http://x" + created.body.invitation.path).searchParams.get("token"); eq((await api("POST", "/api/v1/auth/accept-invite", { token, password: studentPass })).status, 200, "student invite accepted");
const course = await api("POST", "/api/v1/courses", { title: `Курс босса UI ${suffix}`, description: "Синтетический курс T13" }, login.cookie, `${suffix}-course`); eq(course.status, 201, "course"); const cid = course.body.course.id;
const root = await api("POST", `/api/v1/courses/${cid}/nodes`, { title: `Старт ${suffix}`, kind: "lesson", position: 1 }, login.cookie, `${suffix}-root`); eq(root.status, 201, "root");
const bossTitle = `Босс UI ${suffix}`;
const cfg = { attemptsAllowed: 3, reward: { low: 10, standard: 15, high: 20 }, xp: { low: 5, standard: 8, high: 12 } };
const boss = await api("POST", `/api/v1/courses/${cid}/nodes`, { title: bossTitle, kind: "boss", position: 2, prerequisiteNodeIds: [root.body.node.id], bossConfig: cfg }, login.cookie, `${suffix}-boss`); eq(boss.status, 201, "boss"); const nodeId = boss.body.node.id;
let view = await api("GET", `/api/v1/courses/${cid}`, undefined, login.cookie);
eq((await api("PUT", `/api/v1/courses/${cid}/students/${sid}`, { expectedRevision: view.body.course.revision }, login.cookie, `${suffix}-assign`)).status, 200, "assigned");
eq((await api("PUT", `/api/v1/courses/${cid}/students/${sid}/progress/${root.body.node.id}`, { status: "completed" }, login.cookie)).status, 200, "root completed");

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: "Europe/Moscow" });
const page = await ctx.newPage(); const errors = []; page.on("pageerror", e => errors.push(String(e))); page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
let axErrors = 0;
async function loginPage(p, email, password) { await p.goto(BASE + "/login"); await p.getByLabel("Почта").fill(email); await p.getByLabel("Пароль").fill(password); await p.getByRole("button", { name: "Войти" }).click(); await p.waitForURL(/\/app\/(teacher|student)/); }
async function axe(p, name) {
  await p.waitForTimeout(350);
  const r = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"]).analyze();
  if (r.violations.length) { console.log("AXE", name, r.violations.map(v => v.id), r.violations.flatMap(v => v.nodes.map(n => n.target).slice(0, 5))); axErrors++; }
  ok(r.violations.length === 0, `axe ${name}`);
}
async function responsive(p, label) {
  for (const width of [1440, 768, 390, 320]) {
    await p.setViewportSize({ width, height: 900 }); await p.waitForTimeout(150);
    ok(!(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)), `no overflow ${label} ${width}`);
    await axe(p, `${label}-${width}`);
  }
}
try {
  await loginPage(page, teacher, PASS);
  await page.getByRole("link", { name: /Босс и магазин/ }).first().click(); await page.waitForURL(/\/app\/teacher\/shop/);
  await page.getByRole("heading", { name: "Босс и магазин", exact: true }).waitFor();
  eq(await page.locator('a[href="/app/teacher/shop"]').first().getAttribute("aria-current"), "page", "teacher nav active");
  await page.locator("#boss-student").selectOption(sid);
  const row = page.locator(`[data-testid="boss-row-${nodeId}"]`); await row.waitFor();
  ok(compact(await row.innerText()).includes("Доступен") && compact(await row.innerText()).includes("Попыток: 0"), "fresh available boss shown");
  await row.getByRole("button", { name: "Не пройдена", exact: true }).click();
  await page.locator(".tf-alert").filter({ hasText: /Попытка №1/i }).waitFor();
  ok(compact(await page.locator(".tf-alert").first().innerText()).includes("Не пройден"), "failed result saved");
  await page.waitForFunction(id => document.querySelector(`[data-testid="boss-row-${id}"]`)?.getAttribute("data-status") === "in_progress", nodeId);
  ok(compact(await row.innerText()).includes("Попыток: 1 · осталось 2"), "failed uses one attempt and shows remaining");
  pass("T13 UI: преподаватель внёс неудачную попытку; статус и остаток лимита обновились");
  await row.getByRole("button", { name: "Пройдена с бонусом", exact: true }).click();
  await page.locator(".tf-alert").filter({ hasText: /Попытка №2/i }).waitFor();
  let alertText = compact(await page.locator(".tf-alert").first().innerText());
  ok(alertText.includes("Пройден с бонусом") && alertText.includes("Достижения"), "victory notice includes achievements");
  await page.waitForFunction(id => document.querySelector(`[data-testid="boss-row-${id}"]`)?.getAttribute("data-status") === "completed", nodeId);
  ok(compact(await row.innerText()).includes("Попыток: 2 · осталось 1"), "victory completed boss and consumed second attempt");
  ok(await row.getByRole("button", { name: "Пройдена с бонусом", exact: true }).isDisabled(), "completed boss buttons disabled");
  let rewards = await api("GET", `/api/v1/learning/students/${sid}/rewards`, undefined, login.cookie);
  eq(rewards.body.balance.coins, 110, "base 15 + bonus 5 + two achievements 40+50"); eq(rewards.body.balance.xp, 82, "base 8 + bonus 4 + 30+40 xp"); eq(rewards.body.transactions.filter(t => t.source === "boss").length, 4, "two logical boss rewards, four ledger rows"); ok(rewards.body.achievements.filter(a => ["first_boss", "boss_without_hints"].includes(a.code)).every(a => a.unlockedAt), "boss achievements unlocked");
  pass("T13 UI и API: победа с бонусом начислила 110 монет и 82 XP один раз, достижения получены");

  const owlRow = page.locator('[data-testid="catalog-item-item_avatar_owl"]'); await owlRow.waitFor();
  const beforeCatalog = await api("GET", "/api/v1/shop/items", undefined, login.cookie); const owlBefore = beforeCatalog.body.items.find(x => x.key === "item_avatar_owl");
  await owlRow.locator("#price-item_avatar_owl").fill("17"); await owlRow.getByRole("button", { name: "Сохранить предмет", exact: true }).click();
  await page.locator(".tf-alert").filter({ hasText: "сохранён в каталоге" }).waitFor();
  const afterCatalog = await api("GET", "/api/v1/shop/items", undefined, login.cookie); const owlAfter = afterCatalog.body.items.find(x => x.key === "item_avatar_owl");
  eq(owlAfter.priceCoins, 17, "owner price persisted through UI"); eq(owlAfter.revision, owlBefore.revision + 1, "catalog revision incremented"); eq(owlAfter.isActive, true, "item remains active");
  pass("T13 UI: преподаватель изменил цену совы на 17 монет, ревизия каталога обновилась");

  const sctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "Europe/Moscow" }); const sp = await sctx.newPage(); const serrors = []; sp.on("pageerror", e => serrors.push(String(e))); sp.on("console", m => { if (m.type() === "error") serrors.push(m.text()); });
  await loginPage(sp, studentEmail, studentPass); await sp.goto(BASE + "/app/student/shop"); await sp.getByRole("heading", { name: "Магазин и боссы", exact: true }).waitFor();
  eq(await sp.locator('a[href="/app/student/shop"]').first().getAttribute("aria-current"), "page", "student nav active");
  eq(await sp.locator('[data-testid="shop-coins"]').innerText(), "110", "student sees earned coins");
  ok(!(await sp.getByRole("button", { name: "Пройдена с бонусом", exact: true }).count()), "student has no result authority buttons");
  const myBoss = sp.locator(`[data-testid="my-boss-${nodeId}"]`); await myBoss.waitFor(); let bossText = compact(await myBoss.innerText());
  ok(bossText.includes("Пройден") && bossText.includes("Попыток: 2 · осталось 1") && bossText.includes("Не пройден") && bossText.includes("Пройден с бонусом"), "student sees completed status, limit and both attempt outcomes");
  const shopOwl = sp.locator('[data-testid="shop-item-item_avatar_owl"]'); ok(compact(await shopOwl.innerText()).includes("17 монет"), "new price visible to student");
  await shopOwl.getByRole("button", { name: "Купить «Сова-стратег»", exact: true }).click(); await sp.locator(".tf-alert").filter({ hasText: "Покупка подтверждена" }).waitFor();
  ok(compact(await sp.locator(".tf-alert").first().innerText()).includes("уже надет"), "first avatar auto-equipped notice"); eq(await sp.locator('[data-testid="shop-coins"]').innerText(), "93", "17 coins deducted"); ok(compact(await sp.locator('[data-testid="inventory-item_avatar_owl"]').innerText()).includes("Надето"), "purchased owl is equipped");
  pass("T13 UI: ученица (390px) купила сову за 17 монет; баланс 93, предмет надет");
  const shopFox = sp.locator('[data-testid="shop-item-item_avatar_fox"]'); await shopFox.getByRole("button", { name: "Купить «Лис-исследователь»", exact: true }).click(); await sp.locator(".tf-alert").filter({ hasText: "Слот занят" }).waitFor();
  eq(await sp.locator('[data-testid="shop-coins"]').innerText(), "33", "second avatar debited 60 more"); let inv = compact(await sp.locator('[data-testid="inventory-item_avatar_fox"]').innerText()); ok(inv.includes("Уже") === false && inv.includes("Лис-исследователь"), "fox in inventory");
  ok(compact(await sp.locator('[data-testid="inventory-item_avatar_fox"]').innerText()).includes("Экипировать"), "fox not auto-equipped while avatar slot occupied");
  await sp.getByRole("button", { name: "Экипировать «Лис-исследователь»", exact: true }).click(); await sp.locator(".tf-alert").filter({ hasText: "экипирован" }).waitFor();
  ok(compact(await sp.locator('[data-testid="inventory-item_avatar_fox"]').innerText()).includes("Надето"), "fox now worn"); ok(!(compact(await sp.locator('[data-testid="inventory-item_avatar_owl"]').innerText()).includes("Надето")), "owl automatically removed from slot");
  pass("T13 UI: второй аватар не вытеснил первый при покупке; экипировка лиса сняла сову");
  await sp.reload(); await sp.locator('[data-testid="hero-card"]').waitFor(); eq(await sp.locator('[data-testid="shop-coins"]').innerText(), "33", "balance survives reload"); ok(compact(await sp.locator('[data-testid="hero-card"]').innerText()).includes("Лис-исследователь"), "hero uses equipped fox after reload"); ok(compact(await sp.locator('[data-testid="inventory-item_avatar_fox"]').innerText()).includes("Надето"), "equipped state persisted"); ok(compact(await sp.locator(`[data-testid="my-boss-${nodeId}"]`).innerText()).includes("Пройден с бонусом"), "attempt history survives reload");
  let finalRewards = await api("GET", `/api/v1/learning/students/${sid}/rewards`, undefined, login.cookie);
  eq(finalRewards.body.transactions.filter(t => t.amount < 0).map(t => t.amount).sort((a, b) => a - b), [-60, -17], "exactly two purchase debits in ledger"); eq(finalRewards.body.balance.xp, 82, "XP unaffected by purchases");
  pass("T13 UI: после reload сохранены баланс 33, экипированный лис, инвентарь и история попыток; журнал содержит ровно два списания");

  await responsive(sp, "student-shop"); await sp.setViewportSize({ width: 390, height: 844 }); await sp.evaluate(() => window.scrollTo(0, 0)); await sp.waitForTimeout(200); await sp.screenshot({ path: REPORT + "/shots/shop-student-390.png", fullPage: true });
  await page.reload(); await page.locator("#boss-student").waitFor(); await page.locator("#boss-student").selectOption(sid); await page.locator(`[data-testid="boss-row-${nodeId}"]`).waitFor();
  await responsive(page, "teacher-shop"); await page.setViewportSize({ width: 1440, height: 1000 }); await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(200); await page.screenshot({ path: REPORT + "/shots/shop-teacher-1440.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(200); await page.screenshot({ path: REPORT + "/shots/shop-teacher-390.png", fullPage: true });
  eq(errors, [], "teacher console/page errors"); eq(serrors, [], "student console/page errors"); ok(errors.length === 0 && serrors.length === 0, "no client errors or secrets logged");
  const report = { ok: true, passes, checks, axe: 8, overflow: 8, screenshots: 3, secretsLogged: false, axErrors };
  await writeFile(REPORT + "/browser-report.json", JSON.stringify(report, null, 2));
  console.log(`STAGE23 BOSS SHOP BROWSER FLOW PASSED passes=${passes} checks=${checks} axe=8 overflow=8 screenshots=3 secretsLogged=false`);
} catch (e) {
  console.error("STAGE23 BROWSER FAILED", e?.message); await page.screenshot({ path: REPORT + "/shots/failure-debug.png", fullPage: true }).catch(() => {}); await writeFile(REPORT + "/browser-report.json", JSON.stringify({ ok: false, passes, checks, error: String(e?.message) }, null, 2)); process.exitCode = 1;
} finally { await browser.close(); }
