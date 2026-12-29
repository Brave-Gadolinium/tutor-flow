// Stage 55: браузерный E2E «Теория и мини-тест» (teacher UI + student UI) на синтетическом стенде.
// Запуск: PLAYWRIGHT_BROWSERS_PATH=D:/Tutor-stage10-home/ms-playwright node scripts/stage55-browser-e2e.mjs
// Пароль преподавателя НЕ печатается: он читается из STAGE55_TEACHER_PASSWORD или из файла STAGE55_TEACHER_PASS_FILE
// (по умолчанию D:/Tutor/.tmp-stand/teacher.pass). Все созданные данные — синтетические (example.test).
// Stage 58: движок выбирается переменной STAGE58_ENGINE=chromium|firefox|webkit (по умолчанию chromium).
// При STAGE58_MATRIX=1 отчёты и скриншоты пишутся в docs/rewrite/checks/stage58/<engine>/ (логика и проверки те же).
import { chromium, firefox, webkit } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, readFile, copyFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";

const BASE = process.env.TUTOR_WEB_URL ?? "http://127.0.0.1:5183";
const API = BASE;
const DATABASE_URL = process.env.STAGE55_DATABASE_URL ?? "postgres://postgres@127.0.0.1:56032/tutor_flow_stand_ui";
const TEACHER_EMAIL = process.env.STAGE55_TEACHER_EMAIL ?? "stage42.teacher@example.test";
const PASS_FILE = process.env.STAGE55_TEACHER_PASS_FILE ?? "D:/Tutor/.tmp-stand/teacher.pass";
const ENGINE = String(process.env.STAGE58_ENGINE ?? "chromium").toLowerCase();
const ENGINE_TYPES = { chromium, firefox, webkit };
if (!ENGINE_TYPES[ENGINE]) throw new Error(`Неизвестный движок STAGE58_ENGINE=${ENGINE} (ожидается chromium|firefox|webkit)`);
const MATRIX = process.env.STAGE58_MATRIX === "1";
const REPORT_DIR = MATRIX ? `docs/rewrite/checks/stage58/${ENGINE}` : "docs/rewrite/checks/stage55";
const SHOTS_DIR = `${REPORT_DIR}/shots`;
const LOG_FILE = MATRIX ? `${REPORT_DIR}/stage55-browser-e2e.txt` : "docs/rewrite/checks/stage55-browser-e2e.txt";
const REPORT_FILE = `${REPORT_DIR}/browser-report.json`;
const REPORT_COPY = MATRIX ? `${REPORT_DIR}/stage55-browser-e2e.json` : "docs/rewrite/checks/stage55-browser-e2e.json";
// Разрешения Clipboard API различаются по движкам: Firefox не знает clipboard-read/write в permissions (нужны prefs),
// WebKit принимает только clipboard-read, Chromium — оба. Проверки копирования кода при этом не ослабляются.
const CLIPBOARD_PERMS = ENGINE === "firefox" ? [] : ENGINE === "webkit" ? ["clipboard-read"] : ["clipboard-read", "clipboard-write"];
const FIREFOX_PREFS = { "dom.events.testing.asyncClipboard": true, "dom.events.asyncClipboard.readText": true, "dom.events.asyncClipboard.clipboardItem": true };

const startedAt = new Date().toISOString();
const logLines = [];
const milestones = [];
const checks = [];
const axeResults = [];
const overflowResults = [];
const screenshots = [];
let stepName = "init";
let browser = null;
let tp = null;
let sp = null;
let failure = null;

function line(msg) { const s = `[${new Date().toISOString()}] ${msg}`; logLines.push(s); console.log(s); }
function ok(cond, label) { if (!cond) { const e = new Error(`CHECK FAILED: ${label}`); e.isCheck = true; throw e; } checks.push(label); }
function eq(a, b, label) { if (JSON.stringify(a) !== JSON.stringify(b)) { const e = new Error(`CHECK FAILED: ${label} (получено ${JSON.stringify(a)}, ожидалось ${JSON.stringify(b)})`); e.isCheck = true; throw e; } checks.push(label); }
async function step(name, fn) { stepName = name; const t0 = Date.now(); line(`STEP ${name}`); const v = await fn(); milestones.push({ name, ms: Date.now() - t0 }); line(`PASS ${name} (${Date.now() - t0} мс)`); return v; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUntil(fn, label, timeout = 15000, interval = 120) {
  const end = Date.now() + timeout; let lastErr = null;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { lastErr = e; }
    await sleep(interval);
  }
  throw new Error(`waitUntil timeout: ${label}${lastErr ? ` (${String(lastErr.message).slice(0, 200)})` : ""}`);
}
function allKeysDeep(v, out = []) {
  if (Array.isArray(v)) for (const x of v) allKeysDeep(x, out);
  else if (v && typeof v === "object") for (const [k, val] of Object.entries(v)) { out.push(k); allKeysDeep(val, out); }
  return out;
}
function errorCodeOf(res) { return res?.body?.error?.code ?? res?.body?.code ?? null; }

async function api(method, p, body, cookie, key) {
  // /auth/login и /auth/accept-invite имеют серверный лимит 10 попыток/мин на IP: при 429 ждём окно и повторяем.
  const rateLimited = p === "/api/v1/auth/login" || p === "/api/v1/auth/accept-invite";
  let r;
  for (let attempt = 0; ; attempt++) {
    r = await fetch(API + p, { method, headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(key ? { "x-idempotency-key": key } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    if (r.status !== 429 || !rateLimited || attempt >= 14) break;
    await sleep(5000);
  }
  const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { status: r.status, body: d, text: t, cookie: (r.headers.getSetCookie?.()[0] ?? r.headers.get("set-cookie"))?.split(";")[0] ?? null };
}

const T = (cid, nid) => `/api/v1/courses/${cid}/nodes/${nid}/theory`;
const S = (cid, nid) => `/api/v1/me/courses/${cid}/nodes/${nid}/theory`;
const teacherCookie = { cookie: "" };

// ── Содержимое материала (создаётся через UI преподавателя) ─────────────────────────────────
const FINAL_TITLE = "Основы JavaScript: теория и мини-тест";
const SECOND_TITLE = "Основы JavaScript: теория и мини-тест (изменено в другом окне)";
const SECTION0 = "Основы теории";
const SECTION1 = "Пример и код";
const HEADING_TEXT = "Как работает код в JavaScript";
const TEXT_BLOCK = "Код в JavaScript выполняется построчно. Сначала интерпретатор читает инструкцию, затем выполняет её и только потом переходит к следующей.";
const CALLOUT_TEXT = "Проверяйте результат в консоли: она показывает то, что увидит пользователь.";
const EXAMPLE_TEXT = "Пример: переменная answer хранит сумму двух чисел, а затем выводится в консоль.";
const CODE_TS = "const answer: number = 2 + 2;\nconsole.log(answer);";
const QS = [
  { prompt: "Сколько будет 2 + 2?", options: ["3", "4", "5"], correct: 1, correctText: "4", wrongText: "5", explanation: "Сложение: 2 + 2 = 4." },
  { prompt: "Столица Франции?", options: ["Париж", "Лион", "Марсель", "Ницца"], correct: 0, correctText: "Париж", explanation: "Париж — столица Франции." },
  { prompt: "Что делает console.log в JavaScript?", options: ["Выводит значение в консоль", "Компилирует код"], correct: 0, correctText: "Выводит значение в консоль", explanation: "console.log выводит значение в консоль." },
];
const EXPLANATIONS = QS.map((q) => q.explanation);

let pool = null;
let suffix = "", teacherEmail = "", courseTitle = "", cid = "", lessonTitle = "", depTitle = "";
let L = null, D = null;
let main = null, gate = null;
let material = null;
const studentCapture = [];
const teacherConsole = { errors: [], pageErrors: [] };
const studentConsole = { errors: [], pageErrors: [] };

function attachConsole(page, sink, tag) {
  page.on("pageerror", (err) => { sink.pageErrors.push(String(err?.message ?? err).slice(0, 400)); });
  page.on("console", (msg) => { if (msg.type() === "error") sink.errors.push(`[${tag}] ${msg.text().slice(0, 300)}`); });
}

// ── Проверки вёрстки/доступности ────────────────────────────────────────────────────────────
async function checkOverflow(page, rootSelector, label, viewportName) {
  await sleep(250);
  const res = await page.evaluate((sel) => {
    const vw = window.innerWidth; const doc = document.documentElement; const root = sel ? document.querySelector(sel) : null; const bad = [];
    if (root) {
      for (const el of root.querySelectorAll("*")) {
        const r = el.getBoundingClientRect(); if (r.width === 0 && r.height === 0) continue;
        if (r.right > vw + 1 || r.left < -1) {
          let p = el.parentElement; let clipped = false;
          while (p && p !== root.parentElement) { const cs = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(cs.overflowX)) { clipped = true; break; } p = p.parentElement; }
          if (!clipped) bad.push({ tag: el.tagName, cls: String(el.className ?? "").slice(0, 60), left: Math.round(r.left), right: Math.round(r.right) });
        }
      }
    }
    return { vw, docScroll: doc.scrollWidth, bodyScroll: document.body.scrollWidth, rootFound: Boolean(root), badCount: bad.length, bad: bad.slice(0, 8) };
  }, rootSelector);
  const entry = { label, viewport: viewportName, scope: rootSelector, ...res, ok: (rootSelector === null || res.rootFound) && res.docScroll <= res.vw + 1 && res.bodyScroll <= res.vw + 1 && res.badCount === 0 };
  overflowResults.push(entry);
  ok(entry.ok, `overflow ${label} @${viewportName}: scrollWidth=${res.docScroll} vw=${res.vw} badInScope=${res.badCount}${res.bad.length ? " " + JSON.stringify(res.bad) : ""}`);
  return entry;
}
async function runAxe(page, includeSelector, label, viewportName) {
  await sleep(200);
  const results = await new AxeBuilder({ page }).include(includeSelector).analyze();
  const violations = results.violations.map((v) => ({ id: v.id, impact: v.impact ?? null, help: v.help, nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }));
  const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  const entry = { label, viewport: viewportName, include: includeSelector, violationCount: violations.length, seriousOrCritical: serious.length, violations };
  axeResults.push(entry);
  ok(serious.length === 0, `axe ${label} @${viewportName}: нет serious/critical нарушений (${serious.map((v) => v.id).join(", ") || "нет"}; всего правил с замечаниями: ${violations.length})`);
  return entry;
}
async function shot(page, name, opts = {}) {
  await page.waitForTimeout(200);
  const file = `${SHOTS_DIR}/${name}.png`;
  await page.screenshot({ path: file, ...opts });
  screenshots.push(file); line(`screenshot ${file}`);
}

// ── API-сетап ────────────────────────────────────────────────────────────────────────────────
async function createStudent(tag) {
  const email = `stage55.${tag}.${suffix}@example.test`; const password = `Ui-${randomUUID()}-Pass!`; const name = `Ученик ${tag} ${suffix}`;
  const c = await api("POST", "/api/v1/students", { name, contacts: "@stage55-theory", defaultHourlyRate: 1000, invitationEmail: email }, teacherCookie.cookie, `${suffix}-student-${tag}`);
  eq(c.status, 201, `createStudent(${tag}) → 201`); const id = c.body.student.id; ok(Boolean(id), `student(${tag}) id получен`);
  const token = new URL("http://x" + c.body.invitation.path).searchParams.get("token"); ok(Boolean(token), `invitation token(${tag}) извлечён (не логируется)`);
  eq((await api("POST", "/api/v1/auth/accept-invite", { token, password })).status, 200, `accept-invite(${tag}) → 200`);
  const lg = await api("POST", "/api/v1/auth/login", { email, password }); eq(lg.status, 200, `student(${tag}) login → 200`); ok(Boolean(lg.cookie), `student(${tag}) cookie получен`);
  return { id, name, email, password, cookie: lg.cookie };
}
async function assignToCourse(studentId) {
  const d = await api("GET", `/api/v1/courses/${cid}`, undefined, teacherCookie.cookie);
  eq(d.status, 200, "teacher GET course → 200");
  const r = await api("PUT", `/api/v1/courses/${cid}/students/${studentId}`, { expectedRevision: d.body.course.revision }, teacherCookie.cookie, `${suffix}-assign-${studentId}`);
  eq(r.status, 200, "course assigned to student → 200");
}
async function myView(student) {
  const r = await api("GET", `/api/v1/me/courses/${cid}`, undefined, student.cookie);
  eq(r.status, 200, `student ${student.name}: GET /me/courses/{cid} → 200`);
  return r.body;
}
const nodeOf = (view, id) => view.nodes.find((n) => n.id === id);
async function rewardsOf(studentId) {
  const r = await api("GET", `/api/v1/learning/students/${studentId}/rewards`, undefined, teacherCookie.cookie);
  eq(r.status, 200, "teacher GET rewards → 200");
  const tx = (r.body.transactions ?? []).filter((t) => t.source === "theory_test");
  return { balance: r.body.balance, theoryTestTx: tx, txCount: tx.length };
}
async function ledgerOf(studentId) {
  const r = await pool.query("SELECT reward_kind, amount, source_id, reversal_of_id FROM learning_reward_transactions WHERE student_id = $1 AND source = 'theory_test' ORDER BY reward_kind, amount", [studentId]);
  return r.rows;
}

// ── UI: преподаватель ────────────────────────────────────────────────────────────────────────
async function loginPage(page, email, password) {
  await page.goto(BASE + "/login");
  await page.getByLabel("Почта").fill(email);
  await page.getByLabel("Пароль").fill(password);
  for (let attempt = 0; attempt < 16; attempt++) {
    await page.getByRole("button", { name: "Войти" }).click();
    try {
      await page.waitForURL(/\/app\/(teacher|student)/, { timeout: 8000 });
      return;
    } catch {
      // вероятно, серверный лимит попыток входа (429 RATE_LIMITED): ждём окно и пробуем снова
      await sleep(6000);
      if (!page.url().includes("/login")) return;
      if (!(await page.getByRole("button", { name: "Войти" }).isEnabled().catch(() => false))) await sleep(3000);
    }
  }
  throw new Error("loginPage: не удалось войти после нескольких попыток (возможно, RATE_LIMITED)");
}
const sel = (page, testid) => page.locator(`[data-testid="${testid}"]`);
const secSel = (page, si) => page.locator(`[data-testid="theory-section-${si}"]`);

async function fillQuestion(page, qi, q) {
  const card = sel(page, `theory-question-${qi}`);
  await card.locator('[data-testid="theory-question-prompt"]').fill(q.prompt);
  const current = await card.locator('[data-testid="theory-option-text"]').count();
  for (let i = current; i < q.options.length; i++) await card.locator('[data-testid="theory-option-add"]').click();
  eq(await card.locator('[data-testid="theory-option-text"]').count(), q.options.length, `вопрос ${qi + 1}: число вариантов ${q.options.length}`);
  for (let i = 0; i < q.options.length; i++) await sel(page, `theory-option-${qi}-${i}`).locator('[data-testid="theory-option-text"]').fill(q.options[i]);
  await sel(page, `theory-option-${qi}-${q.correct}`).locator('[data-testid="theory-option-correct"]').check();
  ok(await sel(page, `theory-option-${qi}-${q.correct}`).locator('[data-testid="theory-option-correct"]').isChecked(), `вопрос ${qi + 1}: правильный вариант отмечен (radio)`);
  eq(await card.locator('[data-testid="theory-option-correct"]:checked').count(), 1, `вопрос ${qi + 1}: отмечен ровно один правильный вариант`);
  await card.locator('[data-testid="theory-question-explanation"]').fill(q.explanation);
}

async function teacherCreatesMaterial(page) {
  const courseBtn = page.locator("button.tf-course-pick").filter({ hasText: courseTitle }).first();
  await courseBtn.waitFor({ timeout: 20000 });
  await courseBtn.click();
  const openBtn = sel(page, `teacher-theory-${L.id}`);
  await openBtn.waitFor({ timeout: 15000 });
  await openBtn.click();
  const titleInput = sel(page, "theory-material-title");
  await titleInput.waitFor({ timeout: 15000 });
  await page.waitForTimeout(300);

  // 1) Валидация: пустая форма не сохраняется, ошибки показаны в сводке.
  await sel(page, "theory-save").click();
  const valErr = sel(page, "theory-validation-errors");
  await valErr.waitFor({ timeout: 6000 });
  const vt = await valErr.innerText();
  ok(vt.includes("Вопрос 1: отметьте ровно один правильный вариант (сейчас отмечено: 0)."), "валидация: вопрос без правильного варианта");
  ok(vt.includes("Вопрос 1: введите текст вопроса."), "валидация: пустой текст вопроса");
  ok(vt.includes("введите текст"), "валидация: пустой текстовый блок");
  const tRev = await api("GET", T(cid, L.id), undefined, teacherCookie.cookie);
  eq(tRev.body?.material ?? null, null, "после клиента-валидации материал на сервере не создан");

  // 2) Заполняем материал.
  await titleInput.fill(FINAL_TITLE);
  ok((await sel(page, "theory-threshold").inputValue()) === "70", "порог по умолчанию 70");
  ok(await sel(page, "theory-required").isChecked(), "обязательность для практики по умолчанию true");
  ok((await sel(page, "theory-coins").inputValue()) === "10", "награда coins по умолчанию 10");
  ok((await sel(page, "theory-xp").inputValue()) === "10", "награда xp по умолчанию 10");
  await sel(page, "theory-published").uncheck();
  ok(!(await sel(page, "theory-published").isChecked()), "isPublished снят для черновика");

  const s0 = secSel(page, 0);
  await s0.locator('[data-testid="theory-section-title"]').fill(SECTION0);
  // heading добавляем в конец и поднимаем выше текста
  await s0.locator('[data-testid="theory-add-block-type"]').selectOption("heading");
  await s0.locator('[data-testid="theory-add-block"]').click();
  await sel(page, "theory-block-0-1").locator('[data-testid="theory-block-type"]').waitFor();
  eq(await sel(page, "theory-block-0-1").locator('[data-testid="theory-block-type"]').inputValue(), "heading", "блок 0-1 добавлен как heading");
  await sel(page, "theory-block-0-1").locator('[data-testid="theory-block-up"]').click();
  await waitUntil(async () => (await sel(page, "theory-block-0-0").locator('[data-testid="theory-block-type"]').inputValue().catch(() => null)) === "heading", "heading перемещён выше");
  await sel(page, "theory-block-0-0").locator('[data-testid="theory-block-text"]').fill(HEADING_TEXT);
  eq(await sel(page, "theory-block-0-1").locator('[data-testid="theory-block-type"]').inputValue(), "text", "текстовый блок стал вторым после переупорядочивания");
  await sel(page, "theory-block-0-1").locator('[data-testid="theory-block-text"]').fill(TEXT_BLOCK);
  // callout
  await s0.locator('[data-testid="theory-add-block-type"]').selectOption("callout");
  await s0.locator('[data-testid="theory-add-block"]').click();
  const callout = sel(page, "theory-block-0-2");
  await callout.locator('[data-testid="theory-block-type"]').waitFor();
  eq(await callout.locator('[data-testid="theory-block-type"]').inputValue(), "callout", "блок 0-2 добавлен как callout");
  await callout.locator('[data-testid="theory-block-title"]').fill("Важно");
  await callout.locator('[data-testid="theory-block-text"]').fill(CALLOUT_TEXT);

  // второй раздел
  await sel(page, "theory-add-section").click();
  const s1 = secSel(page, 1); await s1.waitFor();
  await s1.locator('[data-testid="theory-section-title"]').fill(SECTION1);
  const b10 = sel(page, "theory-block-1-0");
  await b10.locator('[data-testid="theory-block-type"]').selectOption("example");
  await b10.locator('[data-testid="theory-block-title"]').waitFor();
  await b10.locator('[data-testid="theory-block-title"]').fill("Пример");
  await b10.locator('[data-testid="theory-block-text"]').fill(EXAMPLE_TEXT);
  await s1.locator('[data-testid="theory-add-block-type"]').selectOption("code");
  await s1.locator('[data-testid="theory-add-block"]').click();
  const code = sel(page, "theory-block-1-1");
  await code.locator('[data-testid="theory-block-type"]').waitFor();
  eq(await code.locator('[data-testid="theory-block-type"]').inputValue(), "code", "блок 1-1 добавлен как code");
  await code.locator('[data-testid="theory-block-title"]').fill("Код на TypeScript");
  await code.locator('[data-testid="theory-block-language"]').fill("typescript");
  await code.locator('[data-testid="theory-block-code"]').fill(CODE_TS);
  // добавление и удаление лишнего блока
  await s1.locator('[data-testid="theory-add-block-type"]').selectOption("text");
  await s1.locator('[data-testid="theory-add-block"]').click();
  await sel(page, "theory-block-1-2").waitFor();
  await sel(page, "theory-block-1-2").locator('[data-testid="theory-block-remove"]').click();
  await sel(page, "theory-block-1-2").waitFor({ state: "detached" });
  ok(true, "блок добавлен и удалён (1-2 отсутствует)");

  // вопросы
  await fillQuestion(page, 0, QS[0]);
  await sel(page, "theory-question-1").waitFor({ state: "detached" });
  await sel(page, "theory-add-question").click();
  await sel(page, "theory-question-1").waitFor();
  await fillQuestion(page, 1, QS[1]);
  await sel(page, "theory-add-question").click();
  await sel(page, "theory-question-2").waitFor();
  await fillQuestion(page, 2, QS[2]);
  eq(await page.locator('[data-testid^="theory-question-"][data-testid$="-prompt"], [data-testid="theory-question-prompt"]').count(), 3, "в форме 3 вопроса");

  // 3) Сохранение черновика (expectedRevision=0 → ревизия 1).
  await sel(page, "theory-save").click();
  await waitUntil(async () => (await page.locator("text=Сохранено на сервере · ревизия 1").count()) > 0, "уведомление о сохранении черновика (ревизия 1)");
  const notice1 = await page.locator(".tf-theory-form").innerText();
  ok(notice1.includes("Материал сохранён как черновик и пока не показывается ученикам."), "уведомление: черновик не показывается ученикам");
  ok((await valErr.count()) === 0, "сводка ошибок валидации исчезла после сохранения");
  const g1 = await api("GET", T(cid, L.id), undefined, teacherCookie.cookie);
  eq(g1.status, 200, "GET teacher theory → 200");
  eq(g1.body.material.isPublished, false, "сервер: черновик isPublished=false");
  eq(g1.body.material.revision, 1, "сервер: ревизия 1");
  eq(g1.body.material.blocks.length, 5, "сервер: 5 блоков");

  // 4) Параллельное изменение (другое окно) → ревизия 2.
  const m1 = g1.body.material;
  const put2 = await api("PUT", T(cid, L.id), {
    title: SECOND_TITLE, blocks: m1.blocks, sections: m1.sections,
    questions: m1.questions.map((q) => ({ prompt: q.prompt, explanation: q.explanation, options: q.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect })) })),
    thresholdPercent: m1.thresholdPercent, requiredForProgression: m1.requiredForProgression, isPublished: false,
    rewardCoins: m1.rewardCoins, rewardXp: m1.rewardXp, expectedRevision: 1,
  }, teacherCookie.cookie, `${suffix}-theory-rev2`);
  eq(put2.status, 200, "API: второе окно сохраняет свою версию (ревизия 2)");
  eq(put2.body.material.revision, 2, "API: ревизия 2");

  // 5) Сохранение из UI с устаревшей ревизией 1 → конфликт.
  await titleInput.fill(`${FINAL_TITLE} — правка из первого окна`);
  await sel(page, "theory-save").click();
  await page.getByText("Конфликт версий").waitFor({ timeout: 8000 });
  const conflictText = await page.locator(".tf-theory-form").innerText();
  ok(conflictText.includes("Материал уже изменён в другом окне или другим преподавателем."), "конфликт: показано понятное сообщение");
  eq((await api("GET", T(cid, L.id), undefined, teacherCookie.cookie)).body.material.revision, 2, "конфликт: серверная ревизия не изменилась (2)");
  await shot(page, "teacher-conflict-1440", { fullPage: false });
  screenshots.pop(); // диагностический кадр не входит в 2–3 итоговых скриншота
  await sel(page, "theory-conflict-reload").click();
  await waitUntil(async () => (await titleInput.inputValue()) === SECOND_TITLE, "после конфликта форма перезагружена с сервера (ревизия 2)");
  ok(true, "конфликт: «Загрузить актуальную версию» подставила серверные данные");

  // 6) Публикация из UI: ревизия 2 → 3.
  await titleInput.fill(FINAL_TITLE);
  await sel(page, "theory-published").check();
  await sel(page, "theory-save").click();
  await waitUntil(async () => (await page.locator(".tf-theory-form").innerText()).includes("ревизия 3"), "уведомление о сохранении ревизии 3");
  const notice3 = await page.locator(".tf-theory-form").innerText();
  ok(notice3.includes("Материал опубликован — ученики увидят его в карточке узла."), "уведомление: материал опубликован");
  const g3 = await api("GET", T(cid, L.id), undefined, teacherCookie.cookie);
  material = g3.body.material;
  eq(material.revision, 3, "сервер: ревизия 3 после публикации");
  eq(material.isPublished, true, "сервер: isPublished=true");
  eq(material.title, FINAL_TITLE, "сервер: заголовок материала");
  eq(material.thresholdPercent, 70, "сервер: порог 70");
  eq(material.requiredForProgression, true, "сервер: обязателен для практики");
  eq([material.rewardCoins, material.rewardXp], [10, 10], "сервер: награды 10/10");
  eq(material.sections.map((s) => s.title), [SECTION0, SECTION1], "сервер: два раздела с названиями");
  eq(material.sections.map((s) => s.blockIds.length), [3, 2], "сервер: 3 блока в первом разделе и 2 во втором");
  eq(material.sections[0].blockIds.map((id) => material.blocks.find((b) => b.id === id).type), ["heading", "text", "callout"], "сервер: порядок блоков раздела 1 — heading, text, callout");
  eq(material.sections[1].blockIds.map((id) => material.blocks.find((b) => b.id === id).type), ["example", "code"], "сервер: порядок блоков раздела 2 — example, code");
  const hb = material.blocks.find((b) => b.type === "heading"), tb = material.blocks.find((b) => b.type === "text"), cb = material.blocks.find((b) => b.type === "callout"), eb = material.blocks.find((b) => b.type === "example"), kb = material.blocks.find((b) => b.type === "code");
  eq(hb.text, HEADING_TEXT, "сервер: текст heading"); eq(tb.text, TEXT_BLOCK, "сервер: текст text"); eq(cb.title, "Важно", "сервер: title callout"); eq(cb.text, CALLOUT_TEXT, "сервер: текст callout");
  eq(eb.title, "Пример", "сервер: title example"); eq(eb.text, EXAMPLE_TEXT, "сервер: текст example");
  eq([kb.title, kb.language, kb.code], ["Код на TypeScript", "typescript", CODE_TS], "сервер: code (title, language, code)");
  eq(material.questions.length, 3, "сервер: 3 вопроса");
  for (let i = 0; i < QS.length; i++) {
    const q = material.questions[i];
    eq(q.prompt, QS[i].prompt, `сервер: prompt вопроса ${i + 1}`);
    eq(q.options.map((o) => o.text), QS[i].options, `сервер: варианты вопроса ${i + 1}`);
    eq(q.options.filter((o) => o.isCorrect).length, 1, `сервер: ровно один правильный вариант в вопросе ${i + 1}`);
    eq(material.blocks.find(() => true) && q.correctOptionId, q.options[QS[i].correct].id, `сервер: correctOptionId вопроса ${i + 1}`);
    eq(q.explanation, QS[i].explanation, `сервер: пояснение вопроса ${i + 1}`);
  }
  eq([material.passScore, material.maxScore, material.questionCount], [3, 3, 3], "сервер: passScore 3 из 3 при пороге 70%");
  // Бейдж узла в карточке преподавателя обновился без закрытия диалога.
  ok((await page.locator(".tf-course-map").innerText()).includes("теория опубликована"), "бейдж узла: «теория опубликована»");
  ok((await page.locator(".tf-course-map").innerText()).includes("ревизия 3"), "бейдж узла: «ревизия 3»");

  // Скриншот итогового вида редактора (диалог открыт, верх формы).
  await titleInput.scrollIntoViewIfNeeded().catch(() => {});
  await page.evaluate(() => { for (const el of document.querySelectorAll('[role="dialog"] *, [role="dialog"]')) { if (el.scrollTop > 0) el.scrollTop = 0; } window.scrollTo(0, 0); });
  await page.waitForTimeout(250);
  await shot(page, "teacher-editor-1440", { fullPage: false });
  // Axe/overflow для диалога на 1440.
  await runAxe(page, '[role="dialog"]', "редактор теории (диалог)", "1440x1000");
  await checkOverflow(page, '[role="dialog"]', "диалог редактора теории", "1440x1000");

  await page.getByRole("button", { name: "Закрыть редактор теории" }).click();
  await sel(page, "theory-editor-overlay").waitFor({ state: "hidden", timeout: 8000 });
}

async function teacherSeesHistory(page) {
  const openBtn = sel(page, `teacher-theory-${L.id}`);
  await openBtn.waitFor(); await openBtn.click();
  await sel(page, "theory-material-title").waitFor();
  await sel(page, "theory-tab-history").click();
  const list = sel(page, "theory-teacher-attempts");
  await list.waitFor({ timeout: 15000 });
  await waitUntil(async () => (await list.locator(":scope > li").count()) === 4, "в истории преподавателя 4 попытки (3 основных + 1 gate-ученика)");
  ok(true, "учитель видит 4 попытки двух учеников (без фильтра)");
  const allText = await list.innerText();
  ok(allText.includes(main.name), "история: имя основного ученика");
  ok(allText.includes(gate.name), "история: имя gate-ученика");
  eq((allText.match(/Награда: \+10 монет, \+10 XP/g) ?? []).length, 2, "история: награда +10/+10 показана ровно у двух успешных первых попыток (по одной на ученика)");

  // фильтр по ученику
  const select = sel(page, "theory-history-student");
  const optValues = await select.locator("option").evaluateAll((els) => els.map((e) => ({ value: e.value, text: e.textContent })));
  ok(optValues.some((o) => o.value === main.id), "фильтр истории: option основного ученика есть");
  await select.selectOption(main.id);
  await waitUntil(async () => (await list.locator(":scope > li").count()) === 3, "фильтр по ученику → 3 попытки");
  const items = list.locator(":scope > li");
  const texts = []; for (let i = 0; i < 3; i++) texts.push(await items.nth(i).innerText());
  ok(texts[0].includes("Попытка №3") && texts[0].includes("Пройден") && texts[0].includes("3 из 3 · 100%"), "история[0]: попытка №3, пройдена, 3 из 3 · 100%");
  ok(texts[1].includes("Попытка №2") && texts[1].includes("Пройден") && texts[1].includes("3 из 3 · 100%"), "история[1]: попытка №2, пройдена, 3 из 3 · 100%");
  ok(texts[2].includes("Попытка №1") && texts[2].includes("Не пройден") && texts[2].includes("2 из 3 · 67%"), "история[2]: попытка №1, не пройдена, 2 из 3 · 67%");
  ok(texts.every((t) => t.includes(main.name)), "история: все строки относятся к основному ученику");
  ok(!texts[2].includes("Награда: +10 монет"), "история: у провальной попытки №1 награды нет");
  ok(texts[1].includes("Награда: +10 монет, +10 XP"), "история: награда +10 монет, +10 XP отмечена у успешной попытки №2");
  ok(!texts[0].includes("Награда: +10 монет, +10 XP"), "история: у повторной успешной попытки №3 награды нет");
  eq(texts.filter((t) => t.includes("Награда: +10 монет, +10 XP")).length, 1, "история ученика: награда отмечена ровно у одной попытки (№2)");

  // раскрываем ответы: свежая успешная, повторная успешная, провальная
  const top = items.nth(0).locator("details");
  await items.nth(0).locator("summary").click();
  await waitUntil(async () => (await top.getAttribute("open")) !== null, "details попытки №3 раскрыт");
  const t3 = await top.innerText();
  ok(t3.includes("Верно") && t3.includes("Выбрано: 4") && t3.includes("Правильный ответ: 4"), "история №3: ответы ученика и правильные ответы");
  ok(t3.includes("Пояснение: Сложение: 2 + 2 = 4."), "история №3: пояснение к вопросу 1");
  ok(t3.includes("Награда: не начислена"), "история №3: повторная успешная попытка — «Награда: не начислена»");
  ok(/\d{2}:\d{2}/.test(t3), "история №3: время попытки отображается");
  await items.nth(2).locator("summary").click();
  await waitUntil(async () => (await items.nth(2).locator("details").getAttribute("open")) !== null, "details попытки №1 раскрыт");
  const t1 = await items.nth(2).locator("details").innerText();
  ok(t1.includes("Неверно") && t1.includes("Выбрано: 5") && t1.includes("Правильный ответ: 4"), "история №1: неверный ответ 5 и правильный 4");
  ok(t1.includes("Пояснение: Сложение: 2 + 2 = 4."), "история №1: пояснение после завершения попытки");
  ok(t1.includes("Награда: не начислена"), "история №1: награда не начислена");
  ok(t1.includes("Верно") && t1.includes("Выбрано: Париж"), "история №1: верные ответы также раскрыты");
  await items.nth(1).locator("summary").click();
  await waitUntil(async () => (await items.nth(1).locator("details").getAttribute("open")) !== null, "details попытки №2 раскрыт");
  const t2 = await items.nth(1).locator("details").innerText();
  ok(t2.includes("Награда: начислена (+10 монет, +10 XP)"), "история №2: награда начислена (+10 монет, +10 XP)");
  ok(t2.includes("Верно") && t2.includes("Выбрано: Париж"), "история №2: ответы раскрыты");
  await shot(page, "teacher-history-1440", { fullPage: false });
  screenshots.pop(); // диагностический кадр; итоговых скриншотов ровно 3
  await page.getByRole("button", { name: "Закрыть редактор теории" }).click();
  await sel(page, "theory-editor-overlay").waitFor({ state: "hidden", timeout: 8000 });
}

// ── UI: ученик (главный сценарий на 390×844) ────────────────────────────────────────────────
const ST = (page) => page.locator('[data-testid="student-theory"]');
const testSec = (page) => page.locator('[data-testid="theory-test"]');
async function pickOptionAndSubmit(page, optionText, doubleClick) {
  const form = page.locator('[data-testid="theory-test"] form.tf-theory-question');
  await form.waitFor({ timeout: 10000 });
  const label = form.locator("label.tf-theory-option").filter({ hasText: optionText }).first();
  await label.click();
  ok(await label.locator("input[type=radio]").isChecked(), `выбран вариант «${optionText}»`);
  eq(await form.locator('input[type="radio"]:checked').count(), 1, "в форме выбран ровно один вариант");
  const submit = form.locator('button[type="submit"]');
  if (doubleClick) {
    // Два синхронных клика подряд: защита busyRef не должна приводить ко второму POST /answers.
    await page.evaluate(() => { const f = document.querySelector('[data-testid="theory-test"] form.tf-theory-question'); const b = f?.querySelector('button[type="submit"]'); if (b) { b.click(); b.click(); } });
    await sleep(150);
    await page.evaluate(() => { const f = document.querySelector('[data-testid="theory-test"] form.tf-theory-question'); const b = f?.querySelector('button[type="submit"]'); if (b && !b.disabled) b.click(); }).catch(() => {});
  } else {
    await submit.click();
  }
}
async function waitReveal(page) {
  await page.locator('[data-testid="theory-reveal"]').waitFor({ timeout: 12000 });
  return page.locator('[data-testid="theory-reveal"]');
}
async function answerCountInCapture(page) {
  await page.waitForTimeout(250);
  await waitUntil(() => studentCapture.some((c) => c.method === "POST" && /\/theory\/attempts\/[^/]+\/answers$/.test(new URL(c.url).pathname) && c.status === 200), "в сети появился POST /answers → 200", 8000);
  return studentCapture.filter((c) => c.method === "POST" && /\/theory\/answers$/.test(c.url)).length;
}

async function studentMainFlow(page) {
  // Вход
  await loginPage(page, main.email, main.password);
  await page.goto(BASE + "/app/student/courses");
  await ST(page).waitFor({ timeout: 20000 });
  await sel(page, "theory-intro").waitFor({ timeout: 15000 });

  // Ученик начинает узел урока (доступен): карточка переходит в «В процессе». Это не завершает урок.
  const startLessonBtn = page.locator(".tf-lesson-card.is-open").getByRole("button", { name: "Начать узел" });
  await startLessonBtn.waitFor({ timeout: 10000 });
  await startLessonBtn.click();
  await waitUntil(async () => (await page.locator(".tf-lesson-card.is-open .tf-lesson-card__status").first().innerText()).includes("В процессе"), "после «Начать узел» карточка урока L — «В процессе»");
  await waitUntil(async () => (await page.locator('[data-testid="student-theory"]').count()) === 1, "блок теории остался в карточке после старта узла");

  // Только свои данные; материал ещё не пройден.
  const introText = await ST(page).innerText();
  ok(introText.toLowerCase().includes("теория и мини-тест"), "ученик видит блок «Теория и мини-тест» внутри карточки урока");
  ok(introText.includes("Не начато"), "статус теории до изучения — «Не начато»");
  ok(introText.includes("Изучено разделов: 0 из 2") && introText.includes("0%"), "прогресс изучения 0 из 2, 0%");
  const pb0 = await page.locator('[data-testid="student-theory"] [role="progressbar"]').getAttribute("aria-valuenow");
  eq(pb0, "0", "progressbar aria-valuenow=0");
  ok((await page.locator('[data-testid="student-theory"]').innerText()).includes("Основы теории") && (await ST(page).innerText()).includes("Пример и код"), "теория разбита на два раздела с названиями");
  const stHtml = await ST(page).innerHTML();
  ok(!stHtml.includes("dangerouslySetInnerHTML"), "в DOM нет dangerouslySetInnerHTML-маркера (контроль)");

  // rich blocks
  const blocks = await page.evaluate(() => {
    const root = document.querySelector('[data-testid="student-theory"]');
    const q = (s) => Array.from(root.querySelectorAll(s));
    return {
      headings: q(".tf-theory-block--heading, .tf-theory-block h6, .tf-theory-block__heading").map((e) => e.textContent.trim()).slice(0, 6),
      hasCodePre: q("pre.tf-theory-code code").map((e) => e.textContent),
      preFont: (() => { const pre = root.querySelector("pre.tf-theory-code"); return pre ? getComputedStyle(pre).fontFamily : null; })(),
      callouts: q(".tf-theory-block--callout, aside.tf-theory-block").map((e) => e.textContent.trim().slice(0, 160)),
      examples: q(".tf-theory-block--example, .tf-theory-example").map((e) => e.textContent.trim().slice(0, 160)),
      text: root.innerText,
    };
  });
  line(`student blocks probe: ${JSON.stringify({ headings: blocks.headings, hasCodePre: blocks.hasCodePre, preFont: blocks.preFont })}`);
  const theoryBlocksText = blocks.text;
  ok(theoryBlocksText.includes("Основы теории"), "раздел 1 отрисован");
  ok(theoryBlocksText.includes("Как работает код в JavaScript"), "heading-блок отрисован текстом");
  ok(theoryBlocksText.includes("Код в JavaScript выполняется построчно"), "text-блок отрисован");
  // подписи callout/example стилизованы через CSS text-transform: uppercase — сравниваем без учёта регистра
  ok(theoryBlocksText.toLowerCase().includes("важно") && theoryBlocksText.includes("Проверяйте результат в консоли"), "callout с заголовком и текстом отрисован");
  ok(theoryBlocksText.toLowerCase().includes("пример") && theoryBlocksText.includes("переменная answer хранит сумму двух чисел"), "example с заголовком и текстом отрисован");
  eq(blocks.hasCodePre, [CODE_TS], "code-блок: <pre><code> содержит исходный код без изменений");
  ok(/mono|consolas|courier|menlo|monaco|liberation|dejavu/i.test(blocks.preFont ?? ""), `code-блок: monospace шрифт pre (${String(blocks.preFont).slice(0, 60)})`);
  ok(blocks.headings.length >= 1, "heading отрисован отдельным заголовочным элементом (не как обычный абзац)");

  // ── Копирование кода: основной путь (Clipboard API + permissions) ──
  const copyBtn = page.getByRole("button", { name: "Копировать код: Код на TypeScript" });
  await copyBtn.waitFor(); await copyBtn.scrollIntoViewIfNeeded();
  await copyBtn.click();
  await waitUntil(async () => (await copyBtn.innerText()).includes("Скопировано"), "кнопка кода показала «Скопировано»");
  const copyOkText = await page.locator(".tf-theory-code__feedback, .tf-theory__copy-msg").first().innerText().catch(() => "");
  ok(copyOkText.includes("Код скопирован в буфер обмена."), "clipboard: сообщение об успешном копировании");
  // Windows-буфер обмена нормализует переводы строк в CRLF — сравниваем построчно нормализованный текст.
  const clip = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n");
  eq(clip, CODE_TS, "clipboard: в буфере обмена ровно исходный код");
  // ── Копирование кода: отказ Clipboard API + отказ fallback → понятное сообщение ──
  await page.evaluate(() => { window.__origClipboard = navigator.clipboard; window.__origExecCommand = document.execCommand; Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("clipboard denied by test")) }, configurable: true }); document.execCommand = () => false; });
  await copyBtn.click();
  await waitUntil(async () => (await page.locator(".tf-theory__copy-msg").first().innerText().catch(() => "")).includes("Не удалось скопировать автоматически"), "сообщение о неудачном автоматическом копировании");
  const copyWarn = await page.locator(".tf-theory__copy-msg").first().innerText();
  ok(copyWarn.includes("Выделите код в блоке и скопируйте вручную (Ctrl+C)."), "clipboard fallback: подсказка скопировать вручную");
  await page.evaluate(() => { if (window.__origClipboard) { Object.defineProperty(navigator, "clipboard", { value: window.__origClipboard, configurable: true }); delete window.__origClipboard; } if (window.__origExecCommand) { document.execCommand = window.__origExecCommand; delete window.__origExecCommand; } });
  // ── Копирование кода: fallback через execCommand (Clipboard API отсутствует) ──
  await page.evaluate(() => { window.__origClipboard = navigator.clipboard; Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }); });
  await copyBtn.click();
  await waitUntil(async () => { const t = await page.locator(".tf-theory__copy-msg").first().innerText().catch(() => ""); return t.includes("Код скопирован в буфер обмена.") || t.includes("Не удалось скопировать автоматически"); }, "fallback execCommand: один из исходов отображён");
  const fbText = await page.locator(".tf-theory__copy-msg").first().innerText();
  ok(true, `clipboard fallback без Clipboard API: ${fbText.includes("Код скопирован") ? "скопировано через execCommand" : "показана инструкция вручную"}`);
  await page.evaluate(() => { if (window.__origClipboard) { Object.defineProperty(navigator, "clipboard", { value: window.__origClipboard, configurable: true }); delete window.__origClipboard; } });
  if (fbText.includes("Код скопирован")) { eq((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n"), CODE_TS, "clipboard fallback: в буфере тот же код"); await sleep(2700); }
  // возвращаем основное поведение и проверяем, что после восстановления снова копируется
  await copyBtn.click();
  await waitUntil(async () => (await page.locator(".tf-theory__copy-msg").first().innerText().catch(() => "")).includes("Код скопирован в буфер обмена."), "после восстановления Clipboard API копирование снова работает");
  eq((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n"), CODE_TS, "clipboard: итоговое содержимое совпадает с кодом");

  // ── Прогресс изучения по разделам ──
  const mark1 = page.getByRole("button", { name: `Отметить раздел «${SECTION0}» изученным` });
  await mark1.scrollIntoViewIfNeeded(); await mark1.click();
  await page.getByText("Прогресс сохранён").waitFor({ timeout: 8000 });
  await waitUntil(async () => (await page.locator('[data-testid="student-theory"] [role="progressbar"]').getAttribute("aria-valuenow")) === "50", "после отметки раздела 1 progressbar=50");
  ok((await ST(page).innerText()).includes("Изучено разделов: 1 из 2"), "после отметки раздела 1: «Изучено разделов: 1 из 2»");
  ok((await ST(page).innerText()).includes("В работе"), "статус теории после отметки раздела — «В работе»");
  ok((await page.locator('[data-testid="student-theory"] .tf-theory-section').first().innerText()).includes("Изучен"), "раздел 1 помечен «Изучен»");
  const mark2 = page.getByRole("button", { name: `Отметить раздел «${SECTION1}» изученным` });
  await mark2.scrollIntoViewIfNeeded(); await mark2.click();
  await waitUntil(async () => (await page.locator('[data-testid="student-theory"] [role="progressbar"]').getAttribute("aria-valuenow")) === "100", "после отметки раздела 2 progressbar=100");
  ok((await ST(page).innerText()).includes("Изучено разделов: 2 из 2"), "оба раздела отмечены: «Изучено разделов: 2 из 2»");
  ok((await ST(page).innerText()).includes("В работе"), "статус «В работе»: теория изучена, но тест ещё не пройден (изучение не заявляется по scroll)");
  ok(!(await ST(page).innerText()).includes("Завершено"), "статус не «Завершено», пока тест не пройден");
  // только клик по кнопке меняет прогресс: до нажатий было 0, после двух нажатий — 100
  ok(true, "прогресс изучения меняется только явными отметками разделов (0% → 50% → 100%)");

  // ── Перезагрузка: прогресс и статусы сохраняются ──
  await page.reload();
  await sel(page, "theory-intro").waitFor({ timeout: 20000 });
  await waitUntil(async () => (await page.locator('[data-testid="student-theory"] [role="progressbar"]').getAttribute("aria-valuenow")) === "100", "после reload прогресс изучения сохранён (100%)");
  const afterReload = await ST(page).innerText();
  ok(afterReload.includes("Изучено разделов: 2 из 2") && afterReload.includes("В работе"), "после reload: 2 из 2 изучено, статус «В работе»");
  ok((await page.locator('[data-testid="student-theory"] .tf-theory-section').nth(0).innerText()).includes("Изучен") && (await page.locator('[data-testid="student-theory"] .tf-theory-section').nth(1).innerText()).includes("Изучен"), "после reload оба раздела «Изучен»");
  const fresh = (await api("GET", S(cid, L.id), undefined, main.cookie)).body;
  eq(fresh.progress.studiedCount, 2, "API: progress.studiedCount=2 после reload");
  eq(fresh.progress.studiedSectionIds.length, 2, "API: обе секции в studiedSectionIds");
  eq(fresh.test.passed, false, "API: тест ещё не пройден");
  ok((await sel(page, "theory-intro").innerText()).includes("Вопросов") && (await sel(page, "theory-intro").innerText()).includes("3"), "интро мини-теста: количество вопросов 3");
  const intro2 = await sel(page, "theory-intro").innerText();
  ok(intro2.includes("Порог") && intro2.includes("70% · нужно 3 из 3"), "интро: порог 70% и нужно 3 из 3");
  ok(intro2.includes("≈ 3 мин") || intro2.includes("мин"), "интро: ориентировочное время указано");
  ok(intro2.includes("+10 монет · +10 XP"), "интро: награда за первое прохождение +10 монет · +10 XP");
  ok(intro2.includes("не завершает урок: завершение подтверждает преподаватель"), "интро: тест не завершает урок");
  // при 0 попыток метка не выводится; важно, что тест не помечен как пройденный
  ok(fresh.test.attemptsCount === 0 && !intro2.includes("Уже пройден"), "интро: тест ещё не пройден — метки «Уже пройден» нет (попыток 0)");
  ok((await sel(page, "theory-history").innerText()).includes("Попыток пока нет"), "история попыток пуста до первой попытки");

  // ── UI: зависимый узел заблокирован до прохождения теста ──
  const depToggle = page.locator(".tf-lesson-card__toggle").filter({ hasText: depTitle });
  await depToggle.click();
  const depCard = page.locator(".tf-lesson-card.is-open");
  await depCard.waitFor();
  ok((await depCard.innerText()).includes(depTitle) || (await depToggle.getAttribute("aria-expanded")) === "true", "зависимый узел раскрыт");
  eq(await depToggle.getAttribute("aria-expanded"), "true", "aria-expanded=true у раскрытого зависимого узла");
  const depText = await depCard.innerText();
  ok(depText.includes("Закрыт"), "UI: зависимый узел «Закрыт» до прохождения обязательного теста и подтверждения урока");
  ok(depText.includes("Сначала пройдите предыдущие этапы маршрута"), "UI: причина блокировки зависимого узла показана");
  ok(!depText.includes("Теория и мини-тест"), "UI: у зависимого узла без материала блока теории нет");
  eq(await depCard.locator('button:has-text("Начать узел")').count(), 0, "UI: кнопки старта у заблокированного узла нет");
  const lockedStart = await api("POST", `/api/v1/me/courses/${cid}/nodes/${D.id}/start`, undefined, main.cookie, `${suffix}-main-locked-start`);
  eq(lockedStart.status, 409, "API: старт зависимого узла до pass → 409");
  line(`  серверная причина старта D до pass: ${errorCodeOf(lockedStart)}`);
  ok(["NODE_LOCKED", "THEORY_TEST_REQUIRED"].includes(errorCodeOf(lockedStart)), "API: причина блокировки старта D до pass — NODE_LOCKED/THEORY_TEST_REQUIRED");
  // возвращаемся к уроку; теория перечитывается с сервера и прогресс на месте
  const lessonToggle = page.locator(".tf-lesson-card__toggle").filter({ hasText: lessonTitle });
  await lessonToggle.click();
  await ST(page).waitFor({ timeout: 10000 });
  await sel(page, "theory-intro").waitFor({ timeout: 15000 });
  eq(await lessonToggle.getAttribute("aria-expanded"), "true", "aria-expanded=true у раскрытого урока с теорией");
  eq(await depToggle.getAttribute("aria-expanded"), "false", "aria-expanded=false у закрытого зависимого узла");
  await waitUntil(async () => (await page.locator('[data-testid="student-theory"] [role="progressbar"]').getAttribute("aria-valuenow")) === "100", "после повторного открытия урока прогресс 100%");

  // ── Скриншот теории на 390 ──
  await ST(page).scrollIntoViewIfNeeded();
  await page.evaluate(() => { const el = document.querySelector('[data-testid="student-theory"]'); if (el) el.scrollIntoView({ block: "start" }); window.scrollBy(0, -8); });
  await runAxe(page, '[data-testid="student-theory"]', "блок теории ученика (до теста)", "390x844");
  await checkOverflow(page, '[data-testid="student-theory"]', "блок теории ученика", "390x844");
  await shot(page, "student-theory-390", { fullPage: true });

  // ── Мини-тест: до старта правильные ответы/пояснения отсутствуют в DOM ──
  const domBefore = await ST(page).innerText();
  ok(EXPLANATIONS.every((t) => !domBefore.includes(t)), "DOM до старта попытки: пояснений правильных ответов нет");
  ok((await page.locator('[data-testid="theory-reveal"]').count()) === 0, "DOM до старта: блока разбора ответа нет");
  eq(await page.locator('[data-testid="theory-intro"] input[type=radio]').count(), 0, "DOM до старта: варианты ответа не отрисованы (только интро)");
  ok(domBefore.includes("Попыток пока нет"), "DOM до старта: история пуста, ответов нет");

  // ── Попытка 1: неверный ответ + правильные → 2/3 = 67% < 70% → FAIL ──
  const introBtn = sel(page, "theory-intro").getByRole("button", { name: "Начать мини-тест" });
  await introBtn.scrollIntoViewIfNeeded(); await introBtn.click();
  await testSec(page).waitFor({ timeout: 12000 });
  await waitUntil(async () => (await testSec(page).innerText()).includes("Вопрос 1 из 3"), "активная попытка: «Вопрос 1 из 3»");
  ok((await testSec(page).innerText()).includes("попытка №1"), "активная попытка №1 начата");
  eq(await page.locator('[data-testid="theory-intro"]').count(), 0, "интро скрыто во время активной попытки");
  ok((await page.locator('[data-testid="student-theory"] [role="progressbar"]').getAttribute("aria-valuenow")) === "100", "во время попытки прогресс изучения сохраняется");
  // Утечки: сеть и DOM до первого ответа.
  await waitUntil(() => studentCapture.some((c) => c.method === "POST" && /\/theory\/attempts$/.test(new URL(c.url).pathname) && [200, 201].includes(c.status)), "в сети POST /theory/attempts → 200/201");
  await sleep(250);
  const preAnswer = studentCapture.filter((c) => (c.method === "GET" && /\/theory$/.test(new URL(c.url).pathname)) || (c.method === "POST" && /\/theory\/attempts$/.test(new URL(c.url).pathname)));
  ok(preAnswer.length >= 2, `сеть: перехвачено ${preAnswer.length} ответов теории/старта до первого ответа`);
  let parsedOk = 0; const badKeys = []; const textLeaks = [];
  for (const c of preAnswer) {
    let json = null; try { json = JSON.parse(c.text); parsedOk++; } catch { textLeaks.push("non-json response"); }
    const keys = json ? allKeysDeep(json) : [];
    for (const k of ["isCorrect", "correctOptionId", "explanation", "correctOptionText", "selectedOptionId"]) if (keys.includes(k)) badKeys.push(`${new URL(c.url).pathname}:${k}`);
    for (const t of EXPLANATIONS) if (c.text.includes(t)) textLeaks.push(`${new URL(c.url).pathname}: ${t}`);
    if (c.text.includes("correctOption")) badKeys.push(`${new URL(c.url).pathname}:raw-correctOption`);
  }
  eq(badKeys, [], "утечка (сеть): до первого ответа в JSON нет ключей isCorrect/correctOptionId/explanation/correctOptionText");
  eq(textLeaks, [], "утечка (сеть): до первого ответа пояснения не встречаются в ответах сервера");
  eq(parsedOk, preAnswer.length, "сеть: все перехваченные ответы — JSON");
  const tStart = await ST(page).innerText();
  ok(EXPLANATIONS.every((t) => !tStart.includes(t)), "утечка (DOM): до первого ответа пояснения отсутствуют в блоке ученика");
  ok(!tStart.includes("Верно!") && !tStart.includes("Неверно"), "утечка (DOM): до первого ответа нет разбора «Верно!/Неверно»");
  eq(await testSec(page).locator('[data-testid="theory-reveal"]').count(), 0, "утечка (DOM): разбор ответа не отрисован до проверки");
  eq(await testSec(page).locator('input[type=radio]:checked').count(), 0, "до выбора ни один вариант не отмечен");
  const q1Text = await testSec(page).innerText();
  ok(q1Text.includes("Сколько будет 2 + 2?") && q1Text.includes("3") && q1Text.includes("4") && q1Text.includes("5"), "вопрос 1 и его варианты отрисованы");
  ok(!q1Text.includes("Столица Франции?"), "показывается только один вопрос за раз (вопрос 2 ещё не показан)");

  // Ответ 1 — неверный («5»); двойной синхронный клик по «Проверить» → только один POST.
  const before1 = studentCapture.filter((c) => /\/answers$/.test(c.url)).length;
  await pickOptionAndSubmit(page, "5", true);
  const reveal1 = await waitReveal(page);
  // во время разбора ответа кнопка submit исчезла; проверяем число POST /answers
  await waitUntil(() => studentCapture.filter((c) => /\/answers$/.test(c.url)).length >= before1 + 1, "POST /answers после «Проверить»");
  await sleep(600);
  eq(studentCapture.filter((c) => /\/answers$/.test(c.url)).length, before1 + 1, "защита от двойного клика: двойной синхронный клик по «Проверить» отправил ровно один POST /answers");
  const r1 = await reveal1.innerText();
  const r1l = r1.toLowerCase(); // подписи «ВАШ ОТВЕТ»/«ПРАВИЛЬНЫЙ ОТВЕТ»/«ПОЯСНЕНИЕ» стилизованы text-transform: uppercase
  ok(r1l.includes("неверно"), "разбор вопроса 1: «Неверно»");
  ok(r1l.includes("ваш ответ:") && r1.includes("5"), "разбор вопроса 1: ваш ответ 5");
  ok(r1l.includes("правильный ответ:") && r1.includes("4"), "разбор вопроса 1: правильный ответ 4");
  ok(r1l.includes("пояснение") && r1.includes("Сложение: 2 + 2 = 4."), "разбор вопроса 1: пояснение сервера");
  eq(await testSec(page).locator(".tf-alert").count(), 0, "после проверки нет ошибок в блоке теста");
  ok((await testSec(page).innerText()).includes("Отвечено: 1 из 3"), "счётчик «Отвечено: 1 из 3» после ответа на вопрос 1");
  eq(await testSec(page).locator('[data-testid="theory-reveal"]').count(), 1, "после ответа показан разбор, форма выбора скрыта");
  const next1 = testSec(page).getByRole("button", { name: "Следующий вопрос" });
  await next1.waitFor(); await next1.click();
  await waitUntil(async () => (await testSec(page).innerText()).includes("Вопрос 2 из 3"), "переход к вопросу 2");
  const q2Text = await testSec(page).innerText();
  ok(q2Text.includes("Столица Франции?") && !q2Text.includes("Сколько будет 2 + 2?"), "вопрос 2 показан вместо вопроса 1");
  ok(!q2Text.includes("Париж — столица Франции."), "пояснение вопроса 2 не показано до ответа");
  await pickOptionAndSubmit(page, "Париж", false);
  const reveal2 = await waitReveal(page);
  const r2 = await reveal2.innerText();
  const r2l = r2.toLowerCase();
  ok(r2l.includes("верно!"), "разбор вопроса 2: «Верно!»");
  ok(r2l.includes("ваш ответ:") && r2.includes("Париж"), "разбор вопроса 2: ваш ответ Париж");
  ok(!r2l.includes("правильный ответ:"), "разбор верного ответа не дублирует «Правильный ответ»");
  ok(r2l.includes("пояснение") && r2.includes("Париж — столица Франции."), "разбор вопроса 2: пояснение сервера");
  await testSec(page).getByRole("button", { name: "Следующий вопрос" }).click();
  await waitUntil(async () => (await testSec(page).innerText()).includes("Вопрос 3 из 3"), "переход к вопросу 3");
  ok((await testSec(page).innerText()).includes("Что делает console.log в JavaScript?"), "вопрос 3 показан");
  await pickOptionAndSubmit(page, "Выводит значение в консоль", false);
  const result1 = sel(page, "theory-result");
  await result1.waitFor({ timeout: 12000 });
  eq(await testSec(page).count(), 0, "после последнего ответа активная попытка заменена итогом");
  const res1 = await result1.innerText();
  ok(res1.includes("Тест завершён"), "итог: «Тест завершён»");
  ok(res1.includes("2 из 3") && res1.includes("67%"), "итог попытки 1: 2 из 3, 67% (серверный расчёт)");
  ok(res1.includes("70% · нужно 3 из 3"), "итог попытки 1: порог 70% · нужно 3 из 3");
  ok(res1.includes("Не пройден") && res1.includes("Порог не достигнут"), "итог попытки 1: 67% < 70% → НЕ пройден");
  ok(res1.includes("Правильных ответов 2 из 3 — для прохождения нужно не меньше 3."), "итог попытки 1: объяснение, сколько нужно для порога");
  ok(res1.includes("Мини-тест не завершает урок. Завершение урока подтверждает преподаватель."), "итог: текст, что тест не завершает урок");
  ok(!res1.includes("Награда начислена"), "итог попытки 1: награда не начислена");
  ok((await ST(page).innerText()).includes("В работе"), "статус теории после провальной попытки остаётся «В работе»");
  ok((await page.locator(".tf-lesson-card.is-open .tf-lesson-card__status").first().innerText()).includes("В процессе"), "карточка урока остаётся «В процессе» после провала теста");
  const rw1 = await rewardsOf(main.id);
  eq([rw1.balance.coins, rw1.balance.xp], [0, 0], "награды после провала: 0 монет, 0 XP");
  eq(rw1.txCount, 0, "награды после провала: транзакций theory_test нет");
  // серверная история попыток
  const h1 = (await api("GET", S(cid, L.id), undefined, main.cookie)).body;
  eq(h1.test.attemptsCount, 1, "API: attemptsCount=1 после первой попытки");
  eq(h1.test.passed, false, "API: test.passed=false (67% < 70%)");
  eq([h1.test.bestScore, h1.test.lastAttempt.status, h1.test.lastAttempt.score, h1.test.lastAttempt.scorePercent], [2, "failed", 2, 67], "API: bestScore=2, lastAttempt failed 2/3=67%");
  eq(h1.test.lastAttempt.passed, false, "API: lastAttempt.passed=false");
  eq(h1.test.lastAttempt.rewardGranted, false, "API: lastAttempt.rewardGranted=false");

  // ── История после первой попытки (раскрытие ответов после завершения) ──
  const hist = sel(page, "theory-history");
  await waitUntil(async () => (await hist.locator("details.tf-theory-attempt").count()) === 1, "история: 1 завершённая попытка");
  const hText1 = await hist.innerText();
  ok(hText1.includes("История моих попыток · 1"), "заголовок истории: «История моих попыток · 1»");
  ok(hText1.includes("Попытка №1") && hText1.includes("Не пройден") && hText1.includes("2 из 3 · 67%"), "история: попытка №1, не пройден, 2 из 3 · 67%");
  ok(!hText1.includes("Награда: +10 монет"), "история: у провальной попытки награды нет");
  await hist.locator("details.tf-theory-attempt summary").first().click();
  await waitUntil(async () => (await hist.locator("details.tf-theory-attempt").first().getAttribute("open")) !== null, "детали попытки №1 раскрыты");
  const hDetail1 = await hist.locator("details.tf-theory-attempt").first().innerText();
  ok(hDetail1.includes("Попытка №1") && hDetail1.includes("Начата:") && hDetail1.includes("Завершена:"), "история: время начала/завершения попытки");
  ok(hDetail1.includes("Неверно") && hDetail1.includes("Ваш ответ: 5") && hDetail1.includes("Правильный ответ: 4"), "история: неверный ответ 5, правильный 4");
  ok(hDetail1.includes("Пояснение: Сложение: 2 + 2 = 4."), "история: пояснение после завершения попытки");
  ok(hDetail1.includes("Верно") && hDetail1.includes("Ваш ответ: Париж"), "история: верный ответ по второму вопросу раскрыт");
  ok(hDetail1.includes("Ваш ответ: Выводит значение в консоль"), "история: ответ по третьему вопросу раскрыт");

  // ── Попытка 2: восстановление после reload и успешное прохождение 3/3 = 100% ──
  await result1.getByRole("button", { name: "Пройти ещё раз" }).scrollIntoViewIfNeeded();
  await result1.getByRole("button", { name: "Пройти ещё раз" }).click();
  await testSec(page).waitFor({ timeout: 12000 });
  await waitUntil(async () => (await testSec(page).innerText()).includes("Вопрос 1 из 3") && (await testSec(page).innerText()).includes("попытка №2"), "попытка №2 начата, вопрос 1 из 3");
  eq(await sel(page, "theory-result").count(), 0, "после «Пройти ещё раз» предыдущий итог скрыт");
  await pickOptionAndSubmit(page, "4", false);
  const reveal21 = await waitReveal(page);
  ok((await reveal21.innerText()).includes("Верно!"), "попытка 2, вопрос 1: «Верно!»");
  eq((await api("GET", S(cid, L.id), undefined, main.cookie)).body.activeAttempt?.answers.length, 1, "API: активная попытка №2 имеет 1 сохранённый ответ до reload");
  const postCountBefore = studentCapture.filter((c) => /\/answers$/.test(c.url)).length;
  await page.reload();
  await ST(page).waitFor({ timeout: 20000 });
  await testSec(page).waitFor({ timeout: 15000 });
  const resumed = await testSec(page).innerText();
  ok(resumed.includes("попытка №2"), "после reload восстановлена та же попытка №2");
  ok(resumed.includes("Вопрос 2 из 3"), "после reload активная попытка открыта на «Вопрос 2 из 3»");
  ok(resumed.includes("Отвечено: 1 из 3"), "после reload счётчик «Отвечено: 1 из 3»");
  eq(await sel(page, "theory-intro").count(), 0, "после reload интро не показано — идёт восстановленная попытка");
  eq(await testSec(page).locator('input[type="radio"]:checked').count(), 0, "в восстановленной попытке новый вопрос без выбранного варианта");
  const dotLabels = await testSec(page).locator("nav.tf-theory-test__nav button").evaluateAll((els) => els.map((b) => ({ label: b.getAttribute("aria-label"), current: b.getAttribute("aria-current"), disabled: b.disabled })));
  line(`  навигация по вопросам после reload: ${JSON.stringify(dotLabels)}`);
  ok(dotLabels.length === 3 && dotLabels[0].label.includes("отвечен") && !dotLabels[0].disabled, "навигация: вопрос 1 помечен «отвечен» и доступен для возврата");
  eq(dotLabels[1].current, "step", "навигация: текущий вопрос 2 (aria-current=step)");
  ok(dotLabels[2].disabled, "навигация: будущий вопрос 3 недоступен до ответа на вопрос 2");
  eq(studentCapture.filter((c) => /\/answers$/.test(c.url)).length, postCountBefore, "после reload ответы автоматически не переотправляются");
  // «Назад» к отвеченному вопросу 1 — разбор сохраняется, затем «Следующий вопрос» обратно.
  await testSec(page).getByRole("button", { name: "Назад" }).click();
  const backReveal = await waitReveal(page);
  ok((await backReveal.innerText()).includes("Верно!") && (await backReveal.innerText()).includes("Ваш ответ: 4"), "после reload разбор отвеченного вопроса 1 доступен по кнопке «Назад»");
  await testSec(page).getByRole("button", { name: "Следующий вопрос" }).click();
  await waitUntil(async () => (await testSec(page).innerText()).includes("Вопрос 2 из 3") && (await testSec(page).locator('[data-testid="theory-reveal"]').count()) === 0, "возврат к вопросу 2 (форма выбора)");
  ok(!(await testSec(page).innerText()).includes("Париж — столица Франции."), "пояснение вопроса 2 не показано до ответа (и после reload тоже)");
  await pickOptionAndSubmit(page, "Париж", false);
  const reveal22 = await waitReveal(page);
  ok((await reveal22.innerText()).includes("Верно!") && (await reveal22.innerText()).includes("Париж — столица Франции."), "попытка 2, вопрос 2: «Верно!» и пояснение");
  await testSec(page).getByRole("button", { name: "Следующий вопрос" }).click();
  await waitUntil(async () => (await testSec(page).innerText()).includes("Вопрос 3 из 3"), "попытка 2: вопрос 3 из 3");
  await pickOptionAndSubmit(page, "Выводит значение в консоль", false);
  const result2 = sel(page, "theory-result");
  await result2.waitFor({ timeout: 12000 });
  const res2 = await result2.innerText();
  ok(res2.includes("Тест завершён") && res2.includes("3 из 3") && res2.includes("100%"), "итог попытки 2: 3 из 3, 100%");
  ok(res2.includes("Порог пройден") && res2.includes("Итог") && res2.includes("Пройден"), "итог попытки 2: «Порог пройден», итог «Пройден»");
  ok(res2.includes("Награда начислена") && res2.includes("+10 монет и +10 XP за первое успешное прохождение."), "итог попытки 2: «Награда начислена» +10 монет и +10 XP");
  ok(res2.includes("Мини-тест не завершает урок. Завершение урока подтверждает преподаватель."), "итог попытки 2: тест не завершает урок");
  // Награда ровно один раз: API + бухгалтерия.
  const rw2 = await rewardsOf(main.id);
  eq([rw2.balance.coins, rw2.balance.xp], [10, 10], "после успешной попытки 2: баланс 10 монет, 10 XP");
  eq(rw2.txCount, 2, "после успешной попытки 2: ровно 2 транзакции theory_test (coins+xp)");
  eq(rw2.theoryTestTx.map((t) => [t.kind ?? t.rewardKind ?? t.type ?? null, t.amount]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))), [["coins", 10], ["xp", 10]], "транзакции награды: coins 10, xp 10");
  const lg2 = await ledgerOf(main.id);
  eq(lg2.map((r) => [r.reward_kind, r.amount]), [["coins", 10], ["xp", 10]], "БД: в learning_reward_transactions ровно 2 строки theory_test (coins 10, xp 10)");
  // теория: статус «Завершено», урок всё ещё in_progress, зависимый узел всё ещё locked
  await waitUntil(async () => (await sel(page, "theory-status").innerText()).includes("Завершено"), "статус теории после pass — «Завершено»");
  ok((await page.locator(".tf-lesson-card.is-open .tf-lesson-card__status").first().innerText()).includes("В процессе"), "после pass теста карточка урока остаётся «В процессе» (урок не завершён)");
  ok((await page.locator(".tf-lesson-card.is-open .tf-lesson-card__state").first().innerText()).includes("Завершение подтверждает преподаватель"), "в карточке урока: завершение подтверждает преподаватель");
  const vAfterPass = await myView(main);
  eq(nodeOf(vAfterPass, L.id).status, "in_progress", "API: L остаётся in_progress после pass (ждёт подтверждения преподавателя)");
  eq(nodeOf(vAfterPass, L.id).theory.testPassed, true, "API: L.theory.testPassed=true");
  eq(nodeOf(vAfterPass, L.id).theory.attemptsCount, 2, "API: L.theory.attemptsCount=2");
  eq(nodeOf(vAfterPass, D.id).status, "locked", "API: D всё ещё locked, пока L не completed преподавателем");
  const startD2 = await api("POST", `/api/v1/me/courses/${cid}/nodes/${D.id}/start`, undefined, main.cookie, `${suffix}-main-start-d2`);
  eq(startD2.status, 409, "API: старт D после pass, но до подтверждения урока → 409");
  eq(errorCodeOf(startD2), "NODE_LOCKED", "API: причина — NODE_LOCKED (ждём подтверждения урока)");
  // Скриншот итога + истории на 390 (область результата и начало истории).
  await page.evaluate(() => { const el = document.querySelector('[data-testid="theory-result"]'); const head = document.querySelector(".tf-lesson-card.is-open"); if (el && head) el.scrollIntoView({ block: "start" }); window.scrollBy(0, -70); });
  await page.waitForTimeout(300);
  await shot(page, "student-result-390", { fullPage: false });

  // ── Попытка 3: повторное успешное прохождение не дублирует награду ──
  await result2.getByRole("button", { name: "Пройти ещё раз" }).click();
  await testSec(page).waitFor({ timeout: 12000 });
  await waitUntil(async () => (await testSec(page).innerText()).includes("попытка №3"), "попытка №3 начата");
  await pickOptionAndSubmit(page, "4", false);
  await waitReveal(page);
  await testSec(page).getByRole("button", { name: "Следующий вопрос" }).click();
  await waitUntil(async () => (await testSec(page).innerText()).includes("Вопрос 2 из 3") && (await testSec(page).locator('[data-testid="theory-reveal"]').count()) === 0, "попытка 3: вопрос 2");
  await pickOptionAndSubmit(page, "Париж", false);
  await waitReveal(page);
  await testSec(page).getByRole("button", { name: "Следующий вопрос" }).click();
  await waitUntil(async () => (await testSec(page).innerText()).includes("Вопрос 3 из 3") && (await testSec(page).locator('[data-testid="theory-reveal"]').count()) === 0, "попытка 3: вопрос 3");
  await pickOptionAndSubmit(page, "Выводит значение в консоль", false);
  const result3 = sel(page, "theory-result");
  await result3.waitFor({ timeout: 12000 });
  const res3 = await result3.innerText();
  ok(res3.includes("3 из 3") && res3.includes("100%") && res3.includes("Порог пройден") && res3.includes("Пройден"), "повторная успешная попытка 3: 3 из 3, 100%, пройден");
  ok(res3.includes("Повторное прохождение"), "повторная успешная попытка: Alert «Повторное прохождение»");
  ok(res3.includes("Награда за первое успешное прохождение уже начислена ранее — эта попытка награду не добавляет."), "повторная успешная попытка: текст, что награда не добавляется");
  ok(!res3.includes("+10 монет и +10 XP"), "повторная успешная попытка: нет сообщения о новом начислении");
  const rw3 = await rewardsOf(main.id);
  eq([rw3.balance.coins, rw3.balance.xp], [10, 10], "после повторной успешной попытки: баланс не изменился (10/10)");
  eq(rw3.txCount, 2, "после повторной успешной попытки: транзакций theory_test по-прежнему 2");
  const lg3 = await ledgerOf(main.id);
  eq(lg3.map((r) => [r.reward_kind, r.amount]), [["coins", 10], ["xp", 10]], "БД: после повторного успеха по-прежнему ровно 2 строки награды");
  ok(lg3.every((r) => r.reversal_of_id === null), "БД: нет сторнирующих/дублирующих записей");

  // ── История ученика: 3 попытки, детали, награда, время ──
  await waitUntil(async () => (await hist.locator("details.tf-theory-attempt").count()) === 3, "история ученика: 3 попытки");
  ok((await hist.innerText()).includes("История моих попыток · 3"), "заголовок истории: «История моих попыток · 3»");
  const hTexts = []; for (let i = 0; i < 3; i++) hTexts.push(await hist.locator("details.tf-theory-attempt").nth(i).innerText());
  ok(hTexts[0].includes("Попытка №3") && hTexts[0].includes("Пройден") && hTexts[0].includes("3 из 3 · 100%"), "история ученика[0]: попытка №3, пройден, 3 из 3 · 100%");
  ok(hTexts[1].includes("Попытка №2") && hTexts[1].includes("Пройден") && hTexts[1].includes("3 из 3 · 100%"), "история ученика[1]: попытка №2, пройден, 3 из 3 · 100%");
  ok(hTexts[2].includes("Попытка №1") && hTexts[2].includes("Не пройден") && hTexts[2].includes("2 из 3 · 67%"), "история ученика[2]: попытка №1, не пройден, 2 из 3 · 67%");
  eq(hTexts.filter((t) => t.includes("Награда: +10 монет, +10 XP")).length, 1, "история ученика: «Награда: +10 монет, +10 XP» только у попытки №2");
  ok(hTexts[1].includes("Награда: +10 монет, +10 XP") && !hTexts[0].includes("Награда: +10 монет, +10 XP"), "история ученика: награда отмечена у попытки №2, а не у повторной №3");
  const h0 = hist.locator("details.tf-theory-attempt").nth(0);
  await h0.locator("summary").click();
  await waitUntil(async () => (await h0.getAttribute("open")) !== null, "детали попытки №3 раскрыты");
  const d3 = await h0.innerText();
  ok(d3.includes("Награда за эту попытку не начислена") && !d3.includes("Награда: +10 монет"), "история: попытка №3 (повторная успешная) — «Награда за эту попытку не начислена», награды в строке нет");
  const h1det = hist.locator("details.tf-theory-attempt").nth(1);
  await h1det.locator("summary").click();
  await waitUntil(async () => (await h1det.getAttribute("open")) !== null, "детали попытки №2 раскрыты");
  const d2 = await h1det.innerText();
  // в истории ученика награда показывается в шапке попытки («Награда: +10 монет, +10 XP»); в теле строки «не начислена» для успешной попытки отсутствует
  ok(d2.includes("Награда: +10 монет, +10 XP") && !d2.includes("не начислена"), "история: у попытки №2 в шапке «Награда: +10 монет, +10 XP», пометки «не начислена» нет");
  ok(d2.includes("Верно") && d2.includes("Ваш ответ: 4") && d2.includes("Пояснение: Сложение: 2 + 2 = 4."), "история: ответы и пояснения попытки №2 раскрыты");
  ok(d2.includes("Ваш ответ: Париж") && d2.includes("Ваш ответ: Выводит значение в консоль"), "история: все три ответа попытки №2 раскрыты");
  ok(/Начата:.*\d{2}:\d{2}/.test(d2) && d2.includes("Завершена:"), "история: время начала/завершения попытки №2 отображается");
  const h2det = hist.locator("details.tf-theory-attempt").nth(2);
  await h2det.locator("summary").click();
  await waitUntil(async () => (await h2det.getAttribute("open")) !== null, "детали попытки №1 раскрыты");
  ok((await h2det.innerText()).includes("Правильный ответ: 4") && (await h2det.innerText()).includes("Ваш ответ: 5"), "история: неверный ответ попытки №1 раскрыт с правильным ответом");

  // ── Вёрстка: desktop 1440, tablet 768, narrow 320 (и axe на 1440) ──
  await page.setViewportSize({ width: 1440, height: 1000 });
  await ST(page).scrollIntoViewIfNeeded(); await page.waitForTimeout(350);
  await runAxe(page, '[data-testid="student-theory"]', "блок теории ученика (после теста)", "1440x1000");
  await checkOverflow(page, '[data-testid="student-theory"]', "блок теории ученика", "1440x1000");
  await page.setViewportSize({ width: 768, height: 1024 }); await page.waitForTimeout(350);
  await checkOverflow(page, '[data-testid="student-theory"]', "блок теории ученика", "768x1024");
  await page.setViewportSize({ width: 320, height: 720 }); await page.waitForTimeout(350);
  await checkOverflow(page, '[data-testid="student-theory"]', "блок теории ученика", "320x720");
  // Вся страница ученика на 320 и 768 без горизонтального скролла.
  await checkOverflow(page, null, "вся страница ученика", "320x720");
  await page.setViewportSize({ width: 768, height: 1024 }); await page.waitForTimeout(350);
  await checkOverflow(page, null, "вся страница ученика", "768x1024");
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.waitForTimeout(350);
  await checkOverflow(page, null, "вся страница ученика", "1440x1000");
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(350);
}

// ── Основной сценарий ────────────────────────────────────────────────────────────────────────
async function run() {
  const pass = process.env.STAGE55_TEACHER_PASSWORD ?? (await readFile(PASS_FILE, "utf8")).trim();
  if (!pass || pass.length < 8) throw new Error("Не удалось получить пароль преподавателя (файл/env), значение не выводится");
  teacherEmail = TEACHER_EMAIL;
  suffix = randomUUID().slice(0, 8);
  courseTitle = `Курс теории Stage55 ${suffix}`;
  lessonTitle = `Урок с теорией ${suffix}`;
  depTitle = `Практика после теста ${suffix}`;
  pool = new pg.Pool({ connectionString: DATABASE_URL });
  await mkdir(SHOTS_DIR, { recursive: true });

  let tr = null;
  try { tr = await readFile(LOG_FILE, "utf8"); } catch { tr = ""; }
  if (tr && !tr.includes("=== FINAL REPORT ===")) { try { await writeFile(`${LOG_FILE}.prev`, tr); } catch { /* ignore */ } }

  browser = await ENGINE_TYPES[ENGINE].launch({ headless: true, ...(ENGINE === "firefox" ? { firefoxUserPrefs: FIREFOX_PREFS } : {}) });

  await step("API-сетап: synthetic teacher/course/nodes/students", async () => {
    const lg = await api("POST", "/api/v1/auth/login", { email: teacherEmail, password: pass });
    eq(lg.status, 200, "teacher login (API) → 200"); teacherCookie.cookie = lg.cookie; ok(Boolean(lg.cookie), "teacher cookie получен");
    // Проверяем, что backend :3108 уже с новым кодом (маршрут теории существует — без cookie отвечает 401, а не 404).
    const probe = await api("GET", T("00000000-0000-0000-0000-000000000000", "00000000-0000-0000-0000-000000000000"));
    ok(probe.status === 401, `backend :3108 обслуживает routes теории (без cookie → ${probe.status})`);
    const c = await api("POST", "/api/v1/courses", { title: courseTitle, description: "Синтетический курс Stage55: теория и мини-тест (browser E2E)" }, teacherCookie.cookie, `${suffix}-course`);
    eq(c.status, 201, "создан курс → 201"); cid = c.body.course.id; ok(Boolean(cid), "course id получен");
    const n1 = await api("POST", `/api/v1/courses/${cid}/nodes`, { title: lessonTitle, kind: "lesson", position: 1 }, teacherCookie.cookie, `${suffix}-node-l`);
    eq(n1.status, 201, "корневой узел lesson создан → 201"); L = n1.body.node; ok(Boolean(L?.id), "lesson node id получен");
    const n2 = await api("POST", `/api/v1/courses/${cid}/nodes`, { title: depTitle, kind: "practice", position: 2, prerequisiteNodeIds: [L.id] }, teacherCookie.cookie, `${suffix}-node-d`);
    eq(n2.status, 201, "зависимый узел practice создан → 201"); D = n2.body.node; ok(Boolean(D?.id), "dependent node id получен");
    eq(D.prerequisiteNodeIds, [L.id], "D.prerequisiteNodeIds = [L]");
    main = await createStudent("main"); gate = await createStudent("gate");
    await assignToCourse(main.id);
    const v = await myView(main);
    eq(nodeOf(v, L.id).status, "available", "main: L доступен (available)");
    eq(nodeOf(v, D.id).status, "locked", "main: D заблокирован (locked)");
    eq(nodeOf(v, L.id).theory ?? null, null, "main: у L ещё нет материала теории");
    const gt = await api("GET", T(cid, L.id), undefined, teacherCookie.cookie);
    eq(gt.status, 200, "GET teacher theory до создания → 200"); eq(gt.body.material ?? null, null, "материал ещё не создан (material=null)");
  });

  tp = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ru-RU" }).then((c) => c.newPage());
  attachConsole(tp, teacherConsole, "teacher");
  tp.setDefaultTimeout(15000);
  await step("Учитель: вход, валидация, создание теории+3 вопросов, черновик, конфликт, публикация (UI)", async () => {
    await loginPage(tp, teacherEmail, pass);
    await tp.goto(BASE + "/app/teacher/courses");
    await teacherCreatesMaterial(tp);
    // На 1440 весь экран преподавателя тоже без горизонтального overflow.
    await checkOverflow(tp, null, "страница курсов преподавателя", "1440x1000");
  });

  const sctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ru-RU", ...(CLIPBOARD_PERMS.length ? { permissions: CLIPBOARD_PERMS } : {}) });
  sp = await sctx.newPage();
  attachConsole(sp, studentConsole, "student");
  sp.setDefaultTimeout(15000);
  sp.on("response", (res) => {
    try {
      const u = res.url();
      if (u.includes("/theory") && res.request().method() !== "OPTIONS") {
        const method = res.request().method(); const status = res.status();
        res.text().then((text) => studentCapture.push({ url: u, method, status, text })).catch(() => {});
      }
    } catch { /* ignore */ }
  });
  await step("Ученик (390×844): теория, rich blocks, копирование кода, отметки разделов, reload, блокировка D", async () => {
    await studentMainFlow(sp);
  });

  await step("API: gate-ученик — серверный гейт THEORY_TEST_REQUIRED до pass и разблокировка после pass", async () => {
    await assignToCourse(gate.id);
    const st = await api("POST", `/api/v1/me/courses/${cid}/nodes/${L.id}/start`, undefined, gate.cookie, `${suffix}-gate-start-l`);
    ok([200, 201].includes(st.status), `gate: старт L → 200/201 (получено ${st.status})`);
    eq((await api("PUT", `/api/v1/courses/${cid}/students/${gate.id}/progress/${L.id}`, { status: "completed" }, teacherCookie.cookie, `${suffix}-gate-complete-l`)).status, 200, "gate: преподаватель подтвердил завершение L → 200");
    let v = await myView(gate);
    eq(nodeOf(v, L.id).status, "completed", "gate: L completed (precondition выполнен)");
    eq(nodeOf(v, D.id).status, "locked", "gate: D locked, хотя L completed — тест ещё не пройден");
    const blocked = await api("POST", `/api/v1/me/courses/${cid}/nodes/${D.id}/start`, undefined, gate.cookie, `${suffix}-gate-start-d-blocked`);
    eq(blocked.status, 409, "gate: старт D до pass → 409");
    eq(errorCodeOf(blocked), "THEORY_TEST_REQUIRED", "gate: серверная причина THEORY_TEST_REQUIRED");
    // Проходим тест gate-учеником через API: правильные варианты ищем по тексту среди options (isCorrect сервер не отдаёт).
    const th = await api("GET", S(cid, L.id), undefined, gate.cookie);
    eq(th.status, 200, "gate: GET theory → 200");
    const thBody = th.body;
    eq(thBody.test.passed, false, "gate: тест ещё не пройден");
    eq(thBody.activeAttempt ?? null, null, "gate: активной попытки нет до старта");
    eq(thBody.questions.length, 3, "gate: ученик получает 3 вопроса");
    ok(allKeysDeep(thBody).every((k) => !["isCorrect", "correctOptionId", "explanation"].includes(k)), "gate: в GET theory нет ключей правильных ответов");
    ok(EXPLANATIONS.every((t) => !th.text.includes(t)), "gate: в GET theory нет текстов пояснений");
    for (const q of thBody.questions) ok(q.options.length >= 2 && q.options.every((o) => !("isCorrect" in o) && !("correctOptionId" in o)), `gate: вопрос «${q.prompt.slice(0, 24)}…» без признаков правильного варианта`);
    const start = await api("POST", `${S(cid, L.id)}/attempts`, undefined, gate.cookie);
    ok([200, 201].includes(start.status), `gate: POST attempts → 200/201 (получено ${start.status})`);
    ok(start.body?.attempt?.id, "gate: активная попытка создана");
    const attempt = start.body.attempt;
    ok(allKeysDeep(attempt).every((k) => !["isCorrect", "correctOptionId", "explanation"].includes(k)), "gate: в ответе старта попытки нет правильных ответов");
    eq(attempt.answers, [], "gate: активная попытка без ответов (answers=[])");
    const correctByPrompt = Object.fromEntries(QS.map((q) => [q.prompt, q.correctText]));
    for (const q of attempt.questions) {
      const target = q.options.find((o) => o.text === correctByPrompt[q.prompt]);
      ok(Boolean(target), `gate: у вопроса «${q.prompt.slice(0, 24)}…» найден вариант с верным текстом`);
      const ans = await api("POST", `${S(cid, L.id)}/attempts/${attempt.id}/answers`, { questionId: q.id, optionId: target.id }, gate.cookie);
      eq(ans.status, 200, "gate: ответ принят → 200");
      eq(ans.body.answer.correct, true, "gate: сервер подтвердил верный ответ");
    }
    const after = await api("GET", S(cid, L.id), undefined, gate.cookie);
    eq(after.body.test.passed, true, "gate: тест успешно пройден (100%)");
    eq([after.body.test.bestScore, after.body.test.lastAttempt.status, after.body.test.lastAttempt.scorePercent, after.body.test.lastAttempt.rewardGranted], [3, "passed", 100, true], "gate: lastAttempt passed 3/3=100%, rewardGranted=true");
    v = await myView(gate);
    eq(nodeOf(v, D.id).status, "available", "gate: после pass D стал available (L completed)");
    const openD = await api("POST", `/api/v1/me/courses/${cid}/nodes/${D.id}/start`, undefined, gate.cookie, `${suffix}-gate-start-d-open`);
    eq(openD.status, 200, "gate: после pass старт D → 200");
    // Изоляция: main не видит попытки gate-ученика.
    const mh = await api("GET", S(cid, L.id), undefined, main.cookie);
    eq(mh.body.test.attemptsCount, 3, "main: attemptsCount=3 (чужие попытки не учитываются)");
    const hist = await api("GET", `${S(cid, L.id)}/attempts`, undefined, main.cookie);
    eq(hist.status, 200, "main: GET history → 200");
    eq(hist.body.attempts.length, 3, "main: в истории ровно 3 свои попытки");
    ok(hist.body.attempts.every((a) => a.studentId === main.id), "main: все попытки в истории принадлежат main (никто чужой не виден)");
    eq(hist.body.attempts.map((a) => a.attemptNumber), [3, 2, 1], "main: история отсортирована от новых к старым (3, 2, 1)");
  });

  await step("Учитель UI: история попыток по ученикам — фильтр, ответы, баллы, время, награда", async () => {
    await tp.bringToFront();
    await teacherSeesHistory(tp);
  });

  await step("API: награда ровно один раз (rewards API + ledger БД) и изоляция наград", async () => {
    const rw = await rewardsOf(main.id);
    eq([rw.balance.coins, rw.balance.xp], [10, 10], "main: итоговый баланс 10 монет / 10 XP (награда ровно один раз)");
    eq(rw.txCount, 2, "main: ровно 2 транзакции source=theory_test (coins + xp)");
    eq(rw.theoryTestTx.map((t) => [t.kind ?? t.rewardKind ?? t.type ?? null, t.amount]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))), [["coins", 10], ["xp", 10]], "main: транзакции coins=10 и xp=10");
    const lg = await ledgerOf(main.id);
    eq(lg.map((r) => [r.reward_kind, r.amount]), [["coins", 10], ["xp", 10]], "БД main: 2 строки награды theory_test (10 coins, 10 xp), дублей нет");
    const lgGate = await ledgerOf(gate.id);
    eq(lgGate.map((r) => [r.reward_kind, r.amount]), [["coins", 10], ["xp", 10]], "БД gate: собственная награда 10/10 (награда не «съедена» другим учеником)");
    const v = await myView(main);
    eq(nodeOf(v, L.id).status, "in_progress", "main: L по-прежнему in_progress (тест не завершает урок)");
    eq(nodeOf(v, D.id).status, "locked", "main: D по-прежнему locked до подтверждения преподавателем");
    eq(v.completedCount ?? 0, 0, "main: completedCount=0 до подтверждения");
  });

  await step("Преподаватель подтверждает завершение L (API PUT progress); ученик: reload, D доступен, «Начать узел», старый UI без теории", async () => {
    const done = await api("PUT", `/api/v1/courses/${cid}/students/${main.id}/progress/${L.id}`, { status: "completed" }, teacherCookie.cookie, `${suffix}-main-complete-l`);
    eq(done.status, 200, "teacher: PUT progress L=completed для main → 200");
    const v = await myView(main);
    eq(nodeOf(v, L.id).status, "completed", "API: L completed после подтверждения преподавателем");
    eq(nodeOf(v, D.id).status, "available", "API: D available после completed L + pass теста");
    eq(v.completedCount, 1, "API: completedCount=1");
    eq(nodeOf(v, L.id).theory.testPassed, true, "API: L.theory.testPassed=true сохраняется");

    await sp.bringToFront();
    await sp.reload();
    const lessonToggle = sp.locator(".tf-lesson-card__toggle").filter({ hasText: lessonTitle });
    const depToggle = sp.locator(".tf-lesson-card__toggle").filter({ hasText: depTitle });
    await lessonToggle.waitFor({ timeout: 20000 });
    await waitUntil(async () => (await depToggle.innerText()).includes("Доступен"), "после reload зависимый узел «Доступен» в UI");
    ok((await lessonToggle.innerText()).includes("Пройден"), "после reload урок L — «Пройден»");
    eq(await lessonToggle.getAttribute("aria-expanded"), "false", "после reload открыт зависимый узел D (L completed, D available), L закрыт");
    eq(await depToggle.getAttribute("aria-expanded"), "true", "после reload D раскрыт (aria-expanded=true)");
    const dCard = sp.locator(".tf-lesson-card.is-open");
    await waitUntil(async () => (await dCard.innerText()).includes("План урока"), "D: план урока отрисован");
    const dText = await dCard.innerText();
    ok(dText.includes("Доступен") || dText.includes("План урока"), "D: карточка доступного зависимого узла открыта");
    ok(dText.includes("Твой прогресс") && dText.includes("План урока"), "D: старый UI урока (план, прогресс) работает");
    eq(await dCard.locator('[data-testid="student-theory"]').count(), 0, "D: у узла без материала блока теории нет");
    const startBtn = dCard.getByRole("button", { name: "Начать узел" });
    await startBtn.waitFor({ timeout: 10000 });
    await startBtn.scrollIntoViewIfNeeded(); await startBtn.click();
    await waitUntil(async () => { const card = sp.locator(".tf-lesson-card").filter({ hasText: depTitle }); const t = await card.innerText(); return t.includes("В процессе") || (await sp.locator(".tf-student-course .tf-alert").count()) > 0; }, "D: статус изменился после «Начать узел» или показана ошибка");
    eq(await sp.locator(".tf-student-course .tf-alert").count(), 0, "D: ошибок после «Начать узел» нет");
    ok((await dCard.innerText()).includes("В процессе") || (await sp.locator(".tf-lesson-card").filter({ hasText: depTitle }).innerText()).includes("В процессе"), "D: после «Начать узел» статус «В процессе»");
    ok((await sp.locator(".tf-lesson-card").filter({ hasText: depTitle }).innerText()).includes("Узел уже в работе. Завершение подтверждает преподаватель."), "D: подсказка «Узел уже в работе. Завершение подтверждает преподаватель.»");
    const vAfterStart = await myView(main);
    eq(nodeOf(vAfterStart, D.id).status, "in_progress", "API: D in_progress после «Начать узел» в UI");
    eq(nodeOf(vAfterStart, L.id).status, "completed", "API: L остаётся completed");
    eq((await rewardsOf(main.id)).balance.coins >= 10, true, "баланс не уменьшился после старта D");

    // Урок L остаётся доступным: теория «Завершено», тест «Уже пройден», история на месте.
    await lessonToggle.click();
    await ST(sp).waitFor({ timeout: 12000 });
    await sel(sp, "theory-intro").waitFor({ timeout: 15000 });
    eq(await lessonToggle.getAttribute("aria-expanded"), "true", "L раскрыт после клика");
    eq(await depToggle.getAttribute("aria-expanded"), "false", "D закрылся (открыта одна карточка)");
    await waitUntil(async () => (await sel(sp, "theory-status").innerText()).includes("Завершено"), "теория L: статус «Завершено» после подтверждения урока");
    const lText = await ST(sp).innerText();
    ok(lText.includes("Уже пройден") && lText.includes("Изучено разделов: 2 из 2") && (await lText.includes("100%")), "теория L: «Уже пройден», изучено 2 из 2, 100%");
    ok((await sel(sp, "theory-intro").innerText()).includes("Пройти ещё раз"), "после pass и подтверждения доступна кнопка «Пройти ещё раз»");
    await waitUntil(async () => (await sel(sp, "theory-history").locator("details.tf-theory-attempt").count()) === 3, "история попыток L сохранилась после подтверждения урока (3 попытки)");
    await checkOverflow(sp, null, "вся страница ученика после подтверждения (L открыт)", "390x844");
    await checkOverflow(sp, '[data-testid="student-theory"]', "блок теории L после подтверждения", "390x844");
  });

  const teacherOverflowWide = await tp.evaluate(() => ({ vw: innerWidth, docScroll: document.documentElement.scrollWidth }));
  ok(teacherOverflowWide.docScroll <= teacherOverflowWide.vw + 1, "страница преподавателя 1440: нет горизонтального overflow");

  await step("Сводка: утечки, консоль, скриншоты", async () => {
    eq(teacherConsole.pageErrors, [], "teacher: нет необработанных JS-ошибок (pageerror)");
    eq(studentConsole.pageErrors, [], "student: нет необработанных JS-ошибок (pageerror)");
    line(`  teacher console errors: ${JSON.stringify(teacherConsole.errors)}`);
    line(`  student console errors: ${JSON.stringify(studentConsole.errors)}`);
    eq(screenshots.length >= 2 && screenshots.length <= 3, true, `итоговых скриншотов 2–3 (сделано ${screenshots.length})`);
  });

  line("=== FINAL REPORT ===");
  line(`PASS: шагов ${milestones.length}, проверок ${checks.length}`);
}

try {
  await run();
} catch (err) {
  failure = { step: stepName, message: String(err?.message ?? err).slice(0, 1200), stack: String(err?.stack ?? "").split("\n").slice(0, 6).join("\n") };
  line(`FAIL step="${stepName}": ${failure.message}`);
  line(failure.stack);
  try { if (sp && !sp.isClosed()) await sp.screenshot({ path: `${SHOTS_DIR}/failure-student.png`, fullPage: false }); } catch { /* ignore */ }
  try { if (tp && !tp.isClosed()) await tp.screenshot({ path: `${SHOTS_DIR}/failure-teacher.png`, fullPage: false }); } catch { /* ignore */ }
  try { if (sp && !sp.isClosed()) { const t = await sp.locator("body").innerText(); line(`student body text at failure (first 1500 chars): ${t.replace(/\s+/g, " ").slice(0, 1500)}`); } } catch { /* ignore */ }
  try { if (tp && !tp.isClosed()) { const t = await tp.locator("body").innerText(); line(`teacher body text at failure (first 1500 chars): ${t.replace(/\s+/g, " ").slice(0, 1500)}`); } } catch { /* ignore */ }
}
const finishedAt = new Date().toISOString();
const okAll = failure === null;
const report = {
  ok: okAll, stage: 55, kind: "theory-ui-browser-e2e", engine: ENGINE, startedAt, finishedAt, durationMs: Date.parse(finishedAt) - Date.parse(startedAt), base: BASE,
  env: { browser: `${ENGINE} (playwright, headless)`, viewports: { main: "390x844", teacher: "1440x1000", layoutChecks: ["1440x1000", "768x1024", "320x720"] }, db: "tutor_flow_stand_ui (PostgreSQL :56032)", clipboardPermissions: CLIPBOARD_PERMS, firefoxPrefs: ENGINE === "firefox" ? FIREFOX_PREFS : null },
  synthetic: { suffix, courseId: cid, courseTitle, lessonNodeId: L?.id ?? null, lessonTitle, dependentNodeId: D?.id ?? null, dependentTitle: depTitle, materialId: material?.id ?? null, materialRevision: material?.revision ?? null, mainStudent: main ? { id: main.id, name: main.name } : null, gateStudent: gate ? { id: gate.id, name: gate.name } : null },
  milestones, checksCount: checks.length, checks,
  axe: axeResults, overflow: overflowResults, screenshots,
  consoleErrors: { teacher: teacherConsole.errors, student: studentConsole.errors },
  pageErrors: { teacher: teacherConsole.pageErrors, student: studentConsole.pageErrors },
  failure,
  notes: ["Награда проверена многократно: UI (Alert «Награда начислена» / «Повторное прохождение»), API GET /learning/students/{id}/rewards (balance, transactions[source=theory_test]) и напрямую в таблице learning_reward_transactions.", "Утечка ответов проверена до первого ответа: перехваченные ответы GET theory и POST attempts не содержат ключей isCorrect/correctOptionId/explanation/correctOptionText и текстов пояснений; DOM до проверки без разбора."],
};
line(`=== FINAL REPORT === ok=${okAll} checks=${checks.length} steps=${milestones.length} axe=${JSON.stringify(axeResults.map((a) => ({ label: a.label, vp: a.viewport, total: a.violationCount, serious: a.seriousOrCritical, ids: a.violations.map((v) => v.id) })))} overflow=${JSON.stringify(overflowResults.map((o) => ({ label: o.label, vp: o.viewport, ok: o.ok })))}`);
line(`screenshots: ${JSON.stringify(screenshots)}`);
try {
  await mkdir(REPORT_DIR, { recursive: true });
  await writeFile(REPORT_FILE, JSON.stringify(report, null, 2) + "\n", "utf8");
  await copyFile(REPORT_FILE, REPORT_COPY);
  await writeFile(LOG_FILE, logLines.join("\n") + "\n", "utf8");
} catch (e) { console.error("Не удалось записать отчёт:", e); process.exitCode = 1; }
try { if (browser) await browser.close(); } catch { /* ignore */ }
try { if (pool) await pool.end(); } catch { /* ignore */ }
if (!okAll) process.exitCode = 1;
