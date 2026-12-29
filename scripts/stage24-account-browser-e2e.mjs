import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import assert from "node:assert/strict";
import { readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
const BASE = process.env.TUTOR_WEB_URL ?? "http://127.0.0.1:5183", EMAIL = "stage24.teacher.a@example.test";
const outbox = join(process.cwd(), ".tmp/mail-outbox-t15"), reports = "docs/rewrite/checks/stage24", shots = join(reports, "shots");
await mkdir(shots, { recursive: true }); let n = 0; const ok = (v, m) => { assert.ok(v, m); n++; };
const report = { passes: 0, checks: 0, axe: 0, overflow: 0, shots: [], secretsLogged: false };
const browser = await chromium.launch({ headless: true });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } }); const page = await ctx.newPage();
  const errors = []; page.on("pageerror", e => errors.push(String(e)));
  await page.goto(`${BASE}/login`); await page.getByRole("link", { name: "Забыли пароль?" }).click(); await page.waitForURL("**/forgot-password");
  await page.locator("#forgot-email").fill(EMAIL); await page.getByRole("button", { name: "Отправить ссылку" }).click();
  await page.getByText("Запрос принят").waitFor(); ok(true, "neutral reset request confirmed"); report.passes++;
  const files = (await readdir(outbox)).filter(x => x.endsWith(".json")).sort(); let token = "";
  for (const f of files.reverse()) { const m = JSON.parse(await readFile(join(outbox, f), "utf8")); if (m.kind === "password_reset" && m.to === EMAIL) { token = new URL(m.text.match(/https?:\/\/\S+/)[0]).searchParams.get("token") ?? ""; break; } }
  ok(token.length >= 32, "reset mail link available in private local sink");
  await page.goto(`${BASE}/reset-password?token=${encodeURIComponent(token)}`); await page.locator("#reset-password").waitFor(); ok(await page.locator("#reset-password").isVisible(), "reset page accepts mail token");
  const resetPw = `UiReset-${randomBytes(8).toString("hex")}`;
  await page.locator("#reset-password").fill(resetPw); await page.locator("#reset-confirm").fill("different-password-123"); await page.getByRole("button", { name: "Сменить пароль" }).click();
  ok((await page.locator(".tf-alert").innerText()).includes("не совпадают"), "client password mismatch blocked");
  await page.locator("#reset-confirm").fill(resetPw); await page.getByRole("button", { name: "Сменить пароль" }).click();
  await page.getByText("Пароль изменён").first().waitFor(); await page.getByRole("link", { name: "Войти с новым паролем" }).click(); await page.waitForURL("**/login");
  await page.goto(`${BASE}/reset-password?token=${encodeURIComponent(token)}`); await page.locator("#reset-password").fill(resetPw); await page.locator("#reset-confirm").fill(resetPw); await page.getByRole("button", { name: "Сменить пароль" }).click();
  await page.locator(".tf-alert").waitFor(); ok((await page.locator(".tf-alert").innerText()).includes("недействительна или уже использована"), "used reset link rejected on UI with honest reason");
  report.passes++;
  await page.goto(`${BASE}/login`); await page.locator("#cloud-login-email").fill(EMAIL); await page.locator("#cloud-login-password").fill(resetPw); await page.getByRole("button", { name: "Войти", exact: true }).click();
  await page.waitForURL("**/app/teacher"); await page.goto(`${BASE}/app/settings`); await page.getByRole("heading", { name: "Пароль и безопасность" }).waitFor();
  await page.locator(".tf-settings-session").first().waitFor(); ok(await page.locator(".tf-settings-session").count() === 1 && (await page.locator(".tf-settings-session").innerText()).includes("Текущий сеанс"), "one current session after reset");
  const uiNext = `UiNext-${randomBytes(8).toString("hex")}`;
  await page.locator("#security-current").fill(resetPw); await page.locator("#security-new").fill(uiNext); await page.locator("#security-confirm").fill(uiNext);
  await page.locator(".tf-settings-card").filter({ hasText: "Пароль и безопасность" }).getByRole("button", { name: "Сменить пароль", exact: true }).click();
  await page.getByText("Пароль изменён. Другие сеансы завершены").waitFor(); ok(await page.getByRole("heading", { name: "Настройки и напоминания" }).isVisible(), "password changed in UI, current stays");
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } }); const p2 = await ctx2.newPage();
  await p2.goto(`${BASE}/login`); await p2.locator("#cloud-login-email").fill(EMAIL); await p2.locator("#cloud-login-password").fill(uiNext); await p2.getByRole("button", { name: "Войти", exact: true }).click(); await p2.waitForURL("**/app/teacher");
  await page.getByRole("button", { name: "Обновить список" }).click(); await page.waitForFunction(() => document.querySelectorAll(".tf-settings-session").length === 2);
  await page.getByRole("button", { name: "Завершить сеанс", exact: true }).click(); await page.waitForFunction(() => document.querySelectorAll(".tf-settings-session").length === 1);
  await p2.goto(`${BASE}/app/settings`); await p2.waitForURL("**/login"); ok(true, "revoked browser session loses protected settings on next navigation"); report.passes++; await ctx2.close();
  for (const width of [1440, 768, 390, 320]) { await page.setViewportSize({ width, height: 900 }); await page.waitForTimeout(350);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth); ok(!overflow, `no overflow at ${width}`); report.overflow++;
    const axe = await new AxeBuilder({ page }).analyze(); const serious = axe.violations.filter(v => ["serious", "critical"].includes(v.impact)); ok(serious.length === 0, `axe serious/critical 0 at ${width}: ${serious.map(x => x.id).join(",")}`); report.axe++;
    if (width === 1440 || width === 390) { const p = join(shots, `security-${width}.png`); await page.screenshot({ path: p, fullPage: false }); report.shots.push(`security-${width}.png`); } }
  ok(errors.length === 0, "no page errors"); report.checks = n; report.passes = Math.max(report.passes, 1); await writeFile(join(reports, "browser-report.json"), JSON.stringify(report, null, 2));
  console.log(`STAGE24 ACCOUNT BROWSER FLOW PASSED passes=${report.passes} checks=${n} axe=${report.axe} overflow=${report.overflow} screenshots=${report.shots.length} secretsLogged=false`);
} catch (e) { await writeFile(join(reports, "browser-report.json"), JSON.stringify({ ...report, failure: "stage24" }, null, 2)); throw e; }
finally { await browser.close(); }
