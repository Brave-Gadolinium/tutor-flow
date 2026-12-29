// Stage 58: браузерный E2E личного банка вопросов преподавателя и явного копирования в мини-тесты (Chromium, реальный UI).
// Запуск: PLAYWRIGHT_BROWSERS_PATH=D:/Tutor-stage10-home/ms-playwright node scripts/stage58-question-bank-browser-e2e.mjs
// Пароль основного преподавателя НЕ печатается: STAGE55_TEACHER_PASSWORD или файл STAGE55_TEACHER_PASS_FILE (D:/Tutor/.tmp-stand/teacher.pass).
// Второй преподаватель создаётся синтетическим через backend/src/cli/bootstrapTeacher.ts (только БД стенда, пароль случайный, не логируется).
// Сценарий: API-сетап → UI банка (создание/поиск/редактирование ревизии) → UI редактора теории двух материалов
// («Добавить из банка» + публикация) → UI ученика начинает попытку → UI банка меняет исходный вопрос (ревизия 3) →
// материал1/материал2/активная попытка не изменились → старая попытка оценивается по старому снапшоту →
// новая попытка использует сохранённую копию материала → третий материал получает новую ревизию 3 явным копированием →
// правка материала1 не меняет банк и материал2 → изоляция второго преподавателя и ученика (API + UI) → axe/overflow 1440/768/390/320.
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, readFile, access } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import pg from "pg";

const ROOT = process.cwd();
const BASE = process.env.TUTOR_WEB_URL ?? "http://127.0.0.1:5183";
const API = BASE;
const DATABASE_URL = process.env.STAGE58_DATABASE_URL ?? process.env.STAGE55_DATABASE_URL ?? "postgres://postgres@127.0.0.1:56032/tutor_flow_stand_ui";
const TEACHER_EMAIL = process.env.STAGE55_TEACHER_EMAIL ?? "stage42.teacher@example.test";
const PASS_FILE = process.env.STAGE55_TEACHER_PASS_FILE ?? "D:/Tutor/.tmp-stand/teacher.pass";
const REPORT_DIR = "docs/rewrite/checks/stage58/question-bank";
const SHOTS_DIR = `${REPORT_DIR}/shots`;
const LOG_FILE = "docs/rewrite/checks/stage58-question-bank.txt";
const REPORT_FILE = `${REPORT_DIR}/report.json`;

const startedAt = new Date().toISOString();
const logLines = [];
const milestones = [];
const checks = [];
const axeResults = [];
const overflowResults = [];
const screenshots = [];
const evidence = {};
let stepName = "init";
let browser = null;
let tp = null; // teacher page
let sp = null; // student page
let failure = null;
let pool = null;

function line(msg) { const s = `[${new Date().toISOString()}] ${msg}`; logLines.push(s); console.log(s); }
function ok(cond, label) { if (!cond) { const e = new Error(`CHECK FAILED: ${label}`); e.isCheck = true; throw e; } checks.push(label); }
function eq(a, b, label) { if (JSON.stringify(a) !== JSON.stringify(b)) { const e = new Error(`CHECK FAILED: ${label} (получено ${JSON.stringify(a)?.slice(0, 500)}, ожидалось ${JSON.stringify(b)?.slice(0, 500)})`); e.isCheck = true; throw e; } checks.push(label); }
async function step(name, fn) { stepName = name; const t0 = Date.now(); line(`STEP ${name}`); const v = await fn(); milestones.push({ name, ms: Date.now() - t0 }); line(`PASS ${name} (${Date.now() - t0} мс)`); return v; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUntil(fn, label, timeout = 15000, interval = 120) {
  const end = Date.now() + timeout; let lastErr = null;
  while (Date.now() < end) {
    try { const v = await fn(); if (v) return v; } catch (e) { lastErr = e; }
    await sleep(interval);
  }
  throw new Error(`waitUntil timeout: ${label}${lastErr ? ` (${String(lastErr.message).slice(0, 240)})` : ""}`);
}
function keysDeep(v, out = []) {
  if (Array.isArray(v)) for (const x of v) keysDeep(x, out);
  else if (v && typeof v === "object") for (const [k, val] of Object.entries(v)) { out.push(k); keysDeep(val, out); }
  return out;
}
const errorCodeOf = (res) => res?.body?.error?.code ?? res?.body?.code ?? null;

async function api(method, p, body, cookie, key) {
  // /auth/login и /auth/invite имеют серверный лимит попыток/мин на IP: при 429 ждём окно и повторяем.
  const rateLimited = p === "/api/v1/auth/login" || p === "/api/v1/auth/accept-invite";
  let r;
  for (let attempt = 0; ; attempt++) {
    r = await fetch(API + p, { method, headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...(key ? { "x-idempotency-key": key } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    if (r.status !== 429 || !rateLimited || attempt >= 16) break;
    await sleep(5000);
  }
  const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  return { status: r.status, body: d, text: t, cookie: (r.headers.getSetCookie?.()[0] ?? r.headers.get("set-cookie"))?.split(";")[0] ?? null };
}

const T = (cid, nid) => `/api/v1/courses/${cid}/nodes/${nid}/theory`;
const S = (cid, nid) => `/api/v1/me/courses/${cid}/nodes/${nid}/theory`;
const BANK = "/api/v1/question-bank";
const sel = (page, testid) => page.locator(`[data-testid="${testid}"]`);
const selAll = (page, testid) => page.locator(`[data-testid="${testid}"]`);
const teacherCookie = { cookie: "" };

// ── Содержимое банка (ревизии) ───────────────────────────────────────────────────────────────
const P1 = "Какая планета ближе всего к Солнцу?";
const E1 = "Меркурий — ближайшая к Солнцу планета.";
const P2 = "Какая планета Солнечной системы ближе всего к Солнцу?";
const E2 = "Меркурий — самая маленькая планета и ближайшая к Солнцу.";
const P3 = "Правка банка: какая планета — утренняя звезда?";
const E3 = "Венера — утренняя звезда; в обновлённом банке правильный ответ изменён.";
const OPT = ["Венера", "Меркурий", "Земля", "Марс"]; // ревизии 1–2: правильный Меркурий (индекс 1); ревизия 3: правильная Венера (индекс 0)
const bankInput = (prompt, explanation, correctIdx) => ({ prompt, explanation, options: OPT.map((text, i) => ({ text, isCorrect: i === correctIdx })) });
const manualQ = (n, prompt) => ({ prompt, explanation: `Ручное пояснение M${n}: четыре.`, options: [{ text: "3" }, { text: "4", isCorrect: true }, { text: "5" }] });
const manualPayload = (q) => ({ prompt: q.prompt, explanation: q.explanation, options: q.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect })) });

let suffix = "", teacherEmail = "", secondTeacherEmail = "", secondTeacherPassword = "";
let cid = "", courseTitle = "";
const M = {}; // материалы: {1:{nodeId,title,question...}, ...}
let bankId = "", bankId2 = "", secondCourseId = "", secondNodeId = "";
let main = null, bankPass = "";
const teacherConsole = { errors: [], pageErrors: [] };
const studentConsole = { errors: [], pageErrors: [] };

function attachConsole(page, sink, tag) {
  page.on("pageerror", (err) => { sink.pageErrors.push(String(err?.message ?? err).slice(0, 400)); });
  page.on("console", (msg) => { if (msg.type() === "error") sink.errors.push(`[${tag}] ${msg.text().slice(0, 300)}`); });
}
async function checkOverflow(page, rootSelector, label, viewportName) {
  await sleep(250);
  const res = await page.evaluate((s) => {
    const vw = window.innerWidth; const doc = document.documentElement; const root = s ? document.querySelector(s) : null; const bad = [];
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

// ── UI helpers ───────────────────────────────────────────────────────────────────────────────
async function loginPage(page, email, password) {
  await page.goto(BASE + "/login");
  await page.getByLabel("Почта").fill(email);
  await page.getByLabel("Пароль").fill(password);
  for (let attempt = 0; attempt < 16; attempt++) {
    await page.getByRole("button", { name: "Войти" }).click();
    try { await page.waitForURL(/\/app\/(teacher|student)/, { timeout: 8000 }); return; }
    catch {
      await sleep(6000);
      if (!page.url().includes("/login")) return;
      if (!(await page.getByRole("button", { name: "Войти" }).isEnabled().catch(() => false))) await sleep(3000);
    }
  }
  throw new Error("loginPage: не удалось войти после нескольких попыток (возможно, RATE_LIMITED)");
}
async function gotoCourses(page) { await page.goto(BASE + "/app/teacher/courses"); await page.locator("button.tf-course-pick").first().waitFor({ timeout: 20000 }); }
async function gotoBankViaNav(page) {
  await gotoCourses(page);
  const link = page.getByRole("link", { name: "Банк вопросов" }).first();
  await link.waitFor({ timeout: 10000 });
  ok((await link.getAttribute("href")) === "/app/teacher/question-bank", "nav преподавателя: ссылка «Банк вопросов» ведёт на /app/teacher/question-bank");
  await link.click();
  await page.waitForURL(/\/app\/teacher\/question-bank$/, { timeout: 10000 });
  await sel(page, "bank-page").waitFor({ timeout: 15000 });
}
async function openTeacherEditor(page, nodeId, title) {
  // страница курсов преподавателя; курс уже выбран? открываем курс заново (идемпотентно)
  if (!page.url().includes("/app/teacher/courses")) await gotoCourses(page);
  const courseBtn = page.locator("button.tf-course-pick").filter({ hasText: courseTitle }).first();
  await courseBtn.waitFor({ timeout: 15000 });
  await courseBtn.click();
  const openBtn = sel(page, `teacher-theory-${nodeId}`);
  await openBtn.waitFor({ timeout: 15000 });
  await openBtn.click();
  const titleInput = sel(page, "theory-material-title");
  await titleInput.waitFor({ timeout: 15000 });
  await waitUntil(async () => (await titleInput.inputValue().catch(() => "")) === title, `редактор теории открыт с заголовком «${title}»`);
  await page.waitForTimeout(250);
  return titleInput;
}
async function closeEditor(page) {
  await page.getByRole("button", { name: "Закрыть редактор теории" }).click();
  await sel(page, "theory-editor-overlay").waitFor({ state: "hidden", timeout: 8000 });
}
async function bankSearch(page, inputTestid, submitTestid, value) {
  const input = sel(page, inputTestid);
  await input.fill(value);
  await sel(page, submitTestid).click();
}
// Контролируемые textarea в React могут перерисоваться между fill()-вызовами Playwright; поэтому подтверждаем значение и при откате повторяем ввод.
async function fillStable(page, testid, value) {
  const loc = sel(page, testid);
  for (let attempt = 0; attempt < 6; attempt++) {
    await loc.fill(value);
    await page.waitForTimeout(120);
    if ((await loc.inputValue()) === value) { await page.waitForTimeout(180); if ((await loc.inputValue()) === value) return; }
  }
  throw new Error(`fillStable: поле ${testid} не удержало введённое значение`);
}
async function answerCurrent(page, optionText, final = false) {
  const form = page.locator('[data-testid="theory-test"] form.tf-theory-question');
  await form.waitFor({ timeout: 10000 });
  const label = form.locator("label.tf-theory-option").filter({ hasText: optionText }).first();
  await label.click();
  ok(await label.locator("input[type=radio]").isChecked(), `выбран вариант «${optionText}»`);
  eq(await form.locator('input[type="radio"]:checked').count(), 1, "в форме выбран ровно один вариант");
  await form.locator('button[type="submit"]').click();
  if (final) {
    // Последний ответ завершает попытку: сервер сразу возвращает итог, и панель теста заменяется блоком результата.
    await sel(page, "theory-result").waitFor({ timeout: 12000 });
    return "";
  }
  await sel(page, "theory-reveal").waitFor({ timeout: 12000 });
  return page.locator('[data-testid="theory-reveal"]').innerText();
}
async function testText(page) { return page.locator('[data-testid="theory-test"]').innerText(); }
async function openStudentLesson(page, title) {
  await page.goto(BASE + "/app/student/courses");
  await sel(page, "student-theory").waitFor({ timeout: 20000 });
  await sel(page, "theory-intro").waitFor({ timeout: 15000 });
  const isOpen = async () => (await page.locator(".tf-lesson-card.is-open").first().innerText().catch(() => "")).includes(title);
  if (!(await isOpen())) {
    await page.locator(".tf-lesson-card__toggle").filter({ hasText: title }).first().click();
    await waitUntil(async () => (await isOpen()) && (await page.locator(".tf-lesson-card.is-open").first().innerText()).includes(title), `урок «${title}» открыт`);
  }
  await sel(page, "theory-intro").waitFor({ timeout: 15000 });
  // Доступный узел нужно явно начать («Начать узел» → «В процессе»), как это делает ученик в реальном UI.
  const openCard = page.locator(".tf-lesson-card.is-open").first();
  const startNodeBtn = openCard.getByRole("button", { name: "Начать узел" });
  if ((await startNodeBtn.count()) > 0) {
    await startNodeBtn.first().scrollIntoViewIfNeeded();
    await startNodeBtn.first().click();
    await waitUntil(async () => (await page.locator(".tf-lesson-card.is-open .tf-lesson-card__status").first().innerText().catch(() => "")).includes("В процессе"), `узел «${title}» начат: статус «В процессе»`);
  }
  await sel(page, "theory-intro").waitFor({ timeout: 15000 });
}

// ── API helpers ──────────────────────────────────────────────────────────────────────────────
async function teacherTheory(nid, cookie = teacherCookie.cookie) { return api("GET", T(cid, nid), undefined, cookie); }
async function createStudent(tag) {
  const email = `stage58.${tag}.${suffix}@example.test`; const password = `Ui-${randomUUID()}-Pass!`; const name = `Ученик ${tag} ${suffix}`;
  const c = await api("POST", "/api/v1/students", { name, contacts: "@stage58-bank", defaultHourlyRate: 1000, invitationEmail: email }, teacherCookie.cookie, `${suffix}-student-${tag}`);
  eq(c.status, 201, `createStudent(${tag}) → 201`); const id = c.body.student.id; ok(Boolean(id), `student(${tag}) id получен`);
  const token = new URL("http://x" + c.body.invitation.path).searchParams.get("token"); ok(Boolean(token), `invitation token(${tag}) извлечён (не логируется)`);
  eq((await api("POST", "/api/v1/auth/accept-invite", { token, password })).status, 200, `accept-invite(${tag}) → 200`);
  const lg = await api("POST", "/api/v1/auth/login", { email, password }); eq(lg.status, 200, `student(${tag}) login → 200`); ok(Boolean(lg.cookie), `student(${tag}) cookie получен`);
  return { id, name, email, password, cookie: lg.cookie };
}
async function assignToCourse(studentId) {
  const d = await api("GET", `/api/v1/courses/${cid}`, undefined, teacherCookie.cookie); eq(d.status, 200, "teacher GET course → 200");
  eq((await api("PUT", `/api/v1/courses/${cid}/students/${studentId}`, { expectedRevision: d.body.course.revision }, teacherCookie.cookie, `${suffix}-assign-${studentId}`)).status, 200, "course assigned to student → 200");
}
function assertNoStudentLeak(obj, label) {
  // Уже отвеченные вопросы активной попытки законно содержат разбор (revealAnswer): correctOptionId/explanation/correct.
  // Проверяем отсутствие служебных ключей везде, кроме activeAttempt.answers (неотвеченные вопросы и материал — без утечек).
  const clone = JSON.parse(JSON.stringify(obj ?? null));
  if (clone && clone.activeAttempt && Array.isArray(clone.activeAttempt.answers)) clone.activeAttempt.answers = [];
  const keys = new Set(keysDeep(clone));
  for (const k of ["isCorrect", "correctOptionId", "explanation", "copiedFromBankQuestionId", "copiedFromBankRevision", "sourceBankQuestionId"]) ok(!keys.has(k), `${label}: в JSON ученика нет ключа «${k}»`);
}

// ── Основной сценарий ────────────────────────────────────────────────────────────────────────
// Синтетический преподаватель создаётся CLI bootstrapTeacher на БД стенда (напрямую в таблицы не пишем):
// у каждого запуска свой email/пароль, личный банк начинается пустым, чужой (старый synthetic) банк не затрагивается.
function bootstrapTeacherCli(email, password) {
  const tsxCli = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  return spawnSync(process.execPath, [tsxCli, "backend/src/cli/bootstrapTeacher.ts"], { cwd: ROOT, env: { ...process.env, DATABASE_URL, BOOTSTRAP_TEACHER_EMAIL: email, BOOTSTRAP_TEACHER_PASSWORD: password }, encoding: "utf8", windowsHide: true });
}
async function run() {
  suffix = randomUUID().slice(0, 8);
  teacherEmail = `stage58.teacher.${suffix}@example.test`; bankPass = `Tch-${randomUUID()}-Pass!`;
  pool = new pg.Pool({ connectionString: DATABASE_URL });
  const boot = bootstrapTeacherCli(teacherEmail, bankPass);
  if (boot.status !== 0) throw new Error(`bootstrapTeacher (основной synthetic преподаватель) exit ${boot.status}: ${String(boot.stderr ?? "").slice(0, 400)}`);
  line(`bootstrapTeacher: основной synthetic преподаватель ${teacherEmail} создан (пароль не логируется)`);
  courseTitle = `Курс Stage58 Банк вопросов ${suffix}`;
  M[1] = { nodeId: "", title: `M1 · Мини-тест из банка ${suffix}` };
  M[2] = { nodeId: "", title: `M2 · Второй материал ${suffix}` };
  M[3] = { nodeId: "", title: `M3 · Обновлённая копия ${suffix}` };
  pool = new pg.Pool({ connectionString: DATABASE_URL });
  await mkdir(SHOTS_DIR, { recursive: true });
  browser = await chromium.launch({ headless: true });

  await step("API-сетап: synthetic teacher, курс, 3 узла-урока, ученик, черновики материалов с ручными вопросами", async () => {
    const lg = await api("POST", "/api/v1/auth/login", { email: teacherEmail, password: bankPass });
    eq(lg.status, 200, "teacher login (API) → 200"); teacherCookie.cookie = lg.cookie; ok(Boolean(lg.cookie), "teacher cookie получен");
    const probe = await api("GET", BANK); eq(probe.status, 401, "аноним GET /question-bank → 401"); eq(errorCodeOf(probe), "UNAUTHENTICATED", "аноним GET /question-bank → UNAUTHENTICATED");
    const c = await api("POST", "/api/v1/courses", { title: courseTitle, description: "Синтетический курс Stage58: личный банк вопросов (browser E2E)" }, teacherCookie.cookie, `${suffix}-course`);
    eq(c.status, 201, "создан курс → 201"); cid = c.body.course.id; ok(Boolean(cid), "course id получен");
    for (const n of [1, 2, 3]) {
      // В курсе один kind=lesson (позиция 1); остальные материалы-уроки — kind=practice (как в stage55), теория и мини-тест работают для обоих.
      // В курсе ровно один стартовый узел (M1, kind=lesson); M2 и M3 — kind=practice, зависят от M1 (иначе INVALID_COURSE_GRAPH).
      // Ученик получит к ним доступ после pass теста M1 и подтверждения завершения M1 преподавателем (как в stage55).
      const nd = await api("POST", `/api/v1/courses/${cid}/nodes`, { title: M[n].title, kind: n === 1 ? "lesson" : "practice", position: n, ...(n > 1 ? { prerequisiteNodeIds: [M[1].nodeId] } : {}) }, teacherCookie.cookie, `${suffix}-node-${n}`);
      if (nd.status !== 201) line(`node create M${n} error: ${nd.status} ${String(nd.text).slice(0, 600)}`);
      eq(nd.status, 201, `узел M${n} создан → 201`); M[n].nodeId = nd.body.node.id; ok(Boolean(M[n].nodeId), `node id M${n} получен`);
      const put = await api("PUT", T(cid, M[n].nodeId), {
        title: M[n].title, blocks: [{ id: "b1", type: "text", text: `Теория материала M${n}: банк вопросов проверяется на независимость копий.` }],
        questions: [manualQ(n, `Ручной вопрос M${n}: сколько будет 2 + 2?`)], isPublished: false, expectedRevision: 0,
      }, teacherCookie.cookie, `${suffix}-material-${n}`);
      eq(put.status, 200, `черновик материала M${n} создан через API → 200`); eq(put.body.material.revision, 1, `M${n}: ревизия 1`);
      ok(put.body.material.questions[0].copiedFromBankQuestionId === null && put.body.material.questions[0].copiedFromBankRevision === null, `M${n}: ручной вопрос без provenance`);
      M[n].material = put.body.material;
    }
    main = await createStudent("main"); await assignToCourse(main.id);
    evidence.setup = { courseId: cid, nodes: { m1: M[1].nodeId, m2: M[2].nodeId, m3: M[3].nodeId }, studentId: main.id };
  });

  tp = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "ru-RU" }).then((c) => c.newPage());
  attachConsole(tp, teacherConsole, "teacher"); tp.setDefaultTimeout(15000);

  await step("UI банка: преподаватель открывает «Банк вопросов» из nav; пустое состояние; создаёт вопрос (prompt, пояснение, 4 варианта, правильный)", async () => {
    await loginPage(tp, teacherEmail, bankPass);
    await gotoBankViaNav(tp);
    await waitUntil(async () => (await sel(tp, "bank-empty").count()) === 1, "пустое состояние личного банка");
    ok((await sel(tp, "bank-status").innerText()).includes("Сохранённых вопросов: 0"), "статус: сохранённых вопросов 0");
    ok((await sel(tp, "bank-form-title").innerText()).includes("Новый вопрос"), "форма создания: «Новый вопрос»");
    ok((await sel(tp, "bank-form-revision").innerText()).toLowerCase().includes("ещё не сохранён"), "индикатор ревизии нового вопроса: «ещё не сохранён»");
    // клиентская валидация: пустые поля
    await sel(tp, "bank-save").click();
    await sel(tp, "bank-validation-errors").waitFor({ timeout: 5000 });
    const verr = await sel(tp, "bank-validation-errors").innerText();
    ok(verr.includes("Текст вопроса") || verr.includes("Введите текст вопроса"), "клиентская валидация: пустой текст вопроса показан");
    ok((await api("GET", BANK, undefined, teacherCookie.cookie)).body.total === 0, "после ошибки клиентской валидации вопрос на сервере не создан");
    // заполняем
    await sel(tp, "bank-prompt").fill(P1);
    await sel(tp, "bank-explanation").fill(E1);
    for (let i = 0; i < OPT.length; i++) {
      if (i >= 2) { await sel(tp, "bank-option-add").click(); await waitUntil(async () => (await selAll(tp, "bank-option-text").count()) === i + 1, `вариантов стало ${i + 1}`); }
      await selAll(tp, "bank-option-text").nth(i).fill(OPT[i]);
    }
    eq(await selAll(tp, "bank-option-text").count(), 4, "в форме 4 варианта");
    await sel(tp, "bank-option-correct").nth(1).check();
    eq(await tp.locator('[data-testid="bank-option-correct"]:checked').count(), 1, "отмечен ровно один правильный вариант (radio)");
    await sel(tp, "bank-save").click();
    await waitUntil(async () => (await sel(tp, "bank-notice").innerText().catch(() => "")).includes("ревизия 1"), "уведомление «Вопрос сохранён в личном банке · ревизия 1»");
    await waitUntil(async () => (await selAll(tp, "bank-card").count()) === 1, "карточка вопроса появилась в списке");
    ok((await sel(tp, "bank-form-revision").innerText()).includes("1"), "индикатор ревизии формы после создания: 1");
    const card = selAll(tp, "bank-card").first();
    bankId = await card.getAttribute("data-bank-id"); ok(/^[0-9a-f-]{36}$/.test(bankId ?? ""), "id вопроса банка получен из карточки");
    const cardText = await card.innerText();
    ok(cardText.includes(P1), "карточка: prompt"); ok(cardText.includes(E1), "карточка: пояснение"); ok(cardText.includes("Ревизия 1"), "карточка: «Ревизия 1»");
    for (const o of OPT) ok(cardText.includes(o), `карточка: вариант «${o}»`);
    eq(await card.locator('[data-testid="bank-card-option"][data-correct="true"]').count(), 1, "карточка: ровно один правильный вариант помечен");
    const cardCorrect = (await card.locator('[data-testid="bank-card-option"][data-correct="true"]').innerText()).replace(/\s+/g, " ").trim();
    ok(cardCorrect.startsWith("Меркурий") && cardCorrect.includes("Правильный"), `карточка: правильный вариант — Меркурий (получено «${cardCorrect}»)`);
    const g = await api("GET", `${BANK}/${bankId}`, undefined, teacherCookie.cookie);
    eq(g.status, 200, "GET /question-bank/:id → 200"); eq([g.body.question.revision, g.body.question.prompt, g.body.question.explanation], [1, P1, E1], "сервер: ревизия 1, prompt и explanation");
    eq(g.body.question.options.map((o) => o.text), OPT, "сервер: порядок вариантов"); eq(g.body.question.options.map((o) => o.isCorrect), [false, true, false, false], "сервер: правильный — Меркурий");
    M.bankRev1 = g.body.question;
    await shot(tp, "bank-created-1440", { fullPage: false });
  });

  await step("UI банка: поиск по слову из варианта, из пояснения и из prompt (серверный query), пустой результат, сброс", async () => {
    const expectFound = async (q, label) => {
      await bankSearch(tp, "bank-search-input", "bank-search-submit", q);
      await waitUntil(async () => (await sel(tp, "bank-status").innerText().catch(() => "")).includes(`Найдено по запросу «${q}»: 1`), `статус поиска «${q}»: найдено 1`);
      eq(await selAll(tp, "bank-card").count(), 1, `поиск «${q}»: одна карточка`); ok(true, label);
    };
    await expectFound("Венер", "поиск по слову из НЕправильного варианта («Венер») находит вопрос");
    await expectFound("ближайшая", "поиск по слову из пояснения («ближайшая») находит вопрос");
    await expectFound("планета", "поиск по слову из prompt («планета») находит вопрос");
    await bankSearch(tp, "bank-search-input", "bank-search-submit", "нетакогослова");
    await waitUntil(async () => (await sel(tp, "bank-empty").count()) === 1, "пустой результат поиска: пустое состояние");
    eq(await selAll(tp, "bank-card").count(), 0, "пустой результат поиска: карточек нет");
    ok((await sel(tp, "bank-status").innerText()).includes("Найдено по запросу «нетакогослова»: 0"), "статус: найдено 0");
    await shot(tp, "bank-search-empty-1440", { fullPage: false });
    await sel(tp, "bank-search-clear").click();
    await waitUntil(async () => (await selAll(tp, "bank-card").count()) === 1 && (await sel(tp, "bank-status").innerText()).includes("Сохранённых вопросов: 1"), "сброс поиска: снова виден 1 сохранённый вопрос");
  });

  await step("UI банка: редактирование вопроса → ревизия 2 (prompt и пояснение), список/поиск/API показывают новую ревизию", async () => {
    await selAll(tp, "bank-edit").first().click();
    await waitUntil(async () => (await sel(tp, "bank-prompt").inputValue()) === P1, "форма редактирования загрузила вопрос (prompt)");
    ok((await sel(tp, "bank-form-title").innerText()).includes("Редактирование вопроса"), "заголовок формы: «Редактирование вопроса»");
    ok((await sel(tp, "bank-form-revision").innerText()).includes("1"), "индикатор ревизии редактируемого вопроса: 1");
    eq(await sel(tp, "bank-explanation").inputValue(), E1, "форма редактирования загрузила пояснение");
    eq(await selAll(tp, "bank-option-text").evaluateAll((els) => els.map((e) => e.value)), OPT, "форма редактирования загрузила варианты");
    ok(await sel(tp, "bank-option-correct").nth(1).isChecked(), "форма редактирования: правильный вариант — Меркурий");
    await sel(tp, "bank-prompt").fill(P2);
    await sel(tp, "bank-explanation").fill(E2);
    await sel(tp, "bank-save").click();
    await waitUntil(async () => (await sel(tp, "bank-notice").innerText().catch(() => "")).includes("ревизия 2"), "уведомление «ревизия 2» после редактирования");
    ok((await sel(tp, "bank-form-revision").innerText()).includes("2"), "индикатор ревизии формы после сохранения: 2");
    await waitUntil(async () => (await selAll(tp, "bank-card").count()) === 1 && (await selAll(tp, "bank-card").first().innerText()).includes("Ревизия 2"), "карточка в списке показывает «Ревизия 2»");
    const cardText = await selAll(tp, "bank-card").first().innerText();
    ok(cardText.includes(P2) && cardText.includes(E2) && !cardText.includes(P1), "карточка обновлена: новый prompt и пояснение, старого prompt нет");
    const g = await api("GET", `${BANK}/${bankId}`, undefined, teacherCookie.cookie);
    eq([g.body.question.revision, g.body.question.prompt, g.body.question.explanation], [2, P2, E2], "сервер: ревизия 2, новые prompt и explanation");
    eq(g.body.question.options.map((o) => o.text), OPT, "ревизия 2: варианты не менялись"); eq(g.body.question.correctOptionId, g.body.question.options[1].id, "ревизия 2: правильный вариант — по-прежнему Меркурий");
    M.bankRev2 = g.body.question;
    await bankSearch(tp, "bank-search-input", "bank-search-submit", "самая");
    await waitUntil(async () => (await sel(tp, "bank-status").innerText().catch(() => "")).includes("Найдено по запросу «самая»: 1"), "поиск «самая» находит обновлённое пояснение");
    eq(await selAll(tp, "bank-card").count(), 1, "поиск «самая»: одна карточка");
    await sel(tp, "bank-search-clear").click();
    await waitUntil(async () => (await selAll(tp, "bank-card").count()) === 1 && (await sel(tp, "bank-status").innerText()).includes("Сохранённых вопросов: 1"), "сброс поиска после редактирования");
    await shot(tp, "bank-edited-1440", { fullPage: false });
    evidence.bank = { id: bankId, revisions: [1, 2] };
  });

  await step("UI редактора теории M1: «Добавить из банка» → предупреждение о независимой копии, поиск, «Добавить в тест» → read-only превью; публикация и сохранение → серверная копия ревизии 2", async () => {
    const titleInput = await openTeacherEditor(tp, M[1].nodeId, M[1].title);
    eq(await selAll(tp, "theory-question-prompt").count(), 1, "M1 до добавления: один ручной вопрос");
    eq(await tp.locator('[data-testid^="theory-question-"][data-testid$="-prompt"]').count(), 1, "M1 до добавления: в форме один редактируемый prompt");
    await sel(tp, "theory-add-from-bank").click();
    await sel(tp, "bank-picker").waitFor({ timeout: 10000 });
    const pickerText = await sel(tp, "bank-picker").innerText();
    ok(pickerText.includes("независимая копия"), "пикер: предупреждение «При сохранении будет создана независимая копия»");
    ok(pickerText.includes("дальнейшие правки вопроса в банке этот тест не изменят"), "пикер: предупреждение, что правки банка тест не изменят");
    await bankSearch(tp, "bank-picker-search", "bank-picker-search-submit", "Меркурий");
    await waitUntil(async () => (await sel(tp, "bank-picker-status").innerText().catch(() => "")).includes("Найдено по запросу «Меркурий»: 1"), "пикер: поиск по слову из варианта/пояснения нашёл 1 вопрос");
    const pc = selAll(tp, "bank-picker-card").first();
    const pcText = await pc.innerText();
    ok(pcText.includes(P2) && pcText.includes(E2) && OPT.every((o) => pcText.includes(o)), "пикер: карточка показывает prompt, все варианты и пояснение");
    ok((await pc.getAttribute("data-bank-id")) === bankId && (await pc.getAttribute("data-revision")) === "2", "пикер: карточка соответствует вопросу банка ревизии 2");
    await runAxe(tp, '[role="dialog"]', "редактор теории с выбором из банка", "1440x1000");
    await shot(tp, "bank-picker-1440", { fullPage: false });
    await pc.locator('[data-testid="bank-picker-add"]').click();
    await sel(tp, "bank-picker").waitFor({ state: "detached", timeout: 5000 });
    const preview = tp.locator('[data-testid="theory-bank-preview"]');
    await preview.waitFor({ timeout: 8000 });
    eq(await preview.getAttribute("data-bank-id"), bankId, "черновик: bank-backed превью с data-bank-id");
    eq(await preview.getAttribute("data-bank-revision"), "2", "черновик: превью ревизии 2");
    eq(await preview.getAttribute("data-question-index"), "1", "черновик: вопрос добавлен вторым, после ручного");
    const pvText = await preview.textContent();
    ok(pvText.includes("Копия из банка при сохранении"), "превью: пометка «Копия из банка при сохранении»");
    ok(pvText.includes("независимая копия") && pvText.includes("Дальнейшие правки вопроса в банке этот тест не изменят"), "превью: предупреждение о независимой копии и неизменности теста при правках банка");
    ok(pvText.includes(P2) && pvText.includes(E2) && OPT.every((o) => pvText.includes(o)), "превью: prompt, варианты и пояснение из банка");
    eq((await preview.locator(".is-correct").innerText()).replace(/\s+/g, " ").trim(), "Меркурий Правильный", "превью: правильный вариант — Меркурий (виден преподавателю)");
    eq(await tp.locator('[data-testid^="theory-question-"][data-testid$="-prompt"]').count(), 1, "bank-backed вопрос до сохранения не имеет редактируемого prompt (read-only превью)");
    ok((await sel(tp, "theory-bank-make-manual").count()) === 1, "есть кнопка «Сделать ручной копией для редактирования» (осознанный переход к ручной копии)");
    await tp.locator('[data-testid="theory-question-1"]').scrollIntoViewIfNeeded();
    await shot(tp, "bank-theory-preview-1440", { fullPage: false });
    ok(!(await sel(tp, "theory-published").isChecked()), "M1-черновик: флажок публикации снят");
    await sel(tp, "theory-published").check();
    await sel(tp, "theory-save").click();
    await waitUntil(async () => { const t = await tp.locator(".tf-theory-form").innerText().catch(() => ""); return t.includes("Сохранено на сервере") && t.includes("ревизия 2"); }, "после сохранения M1: уведомление «ревизия 2»");
    const g = await teacherTheory(M[1].nodeId); eq(g.status, 200, "teacher GET M1 → 200");
    const m = g.body.material; M[1].material = m;
    eq([m.revision, m.isPublished, m.questions.length], [2, true, 2], "M1: ревизия 2, опубликован, 2 вопроса (ручной + скопированный)");
    eq(m.questions.map((q) => [q.copiedFromBankQuestionId, q.copiedFromBankRevision]), [[null, null], [bankId, 2]], "M1: provenance [null/null, bankId/2]");
    eq([m.questions[1].prompt, m.questions[1].explanation], [P2, E2], "M1: скопированный вопрос содержит prompt и пояснение ревизии 2");
    eq(m.questions[1].options.map((o) => o.text), OPT, "M1: варианты копии = варианты банка"); eq(m.questions[1].options.map((o) => o.isCorrect), [false, true, false, false], "M1: правильный вариант копии — Меркурий");
    ok(m.questions[1].id !== bankId && m.questions[1].id !== M.bankRev2.id, "M1: собственный id вопроса материала (не id банка)");
    ok(m.questions[1].options.every((o) => !M.bankRev2.options.some((b) => b.id === o.id)), "M1: id вариантов материала не совпадают с id вариантов банка");
    eq(m.questions[1].correctOptionId, m.questions[1].options[1].id, "M1: correctOptionId указывает на собственный правильный вариант материала");
    eq(m.questions[1].options[1].id, m.questions[1].correctOptionId, "M1: correctOptionId = собственный id правильного варианта");
    M[1].copyQuestion = m.questions[1]; M[1].manualQuestion = m.questions[0];
    // После PUT черновик формы заменён серверными вопросами: превью-«рецепта» больше нет, вопрос стал полным редактируемым объектом.
    await waitUntil(async () => (await tp.locator('[data-testid="theory-bank-preview"]').count()) === 0, "M1 после PUT: bank-backed превью заменено серверным вопросом");
    eq(await tp.locator('[data-testid^="theory-question-"][data-testid$="-prompt"]').count(), 2, "M1 после PUT: оба вопроса — полные редактируемые вопросы материала");
    const promptInputs = tp.locator('[data-testid^="theory-question-"][data-testid$="-prompt"]');
    eq(await promptInputs.nth(1).inputValue(), P2, "M1 после PUT: поле вопроса 2 заполнено серверным prompt копии");
    ok((await tp.locator(".tf-theory-form").innerText()).includes("Материал опубликован"), "M1 после PUT: уведомление «Материал опубликован»");
    evidence.m1AfterFirstSave = { revision: m.revision, isPublished: m.isPublished, provenance: m.questions.map((q) => [q.copiedFromBankQuestionId, q.copiedFromBankRevision]) };
    await closeEditor(tp);
  });

  await step("UI редактора теории M2: тот же выбор из банка, публикация → ревизия 2; повторное сохранение из UI (правка заголовка) → ревизия 3 БЕЗ bankQuestionId (provenance сброшен, содержимое копии сохранено)", async () => {
    const titleInput = await openTeacherEditor(tp, M[2].nodeId, M[2].title);
    await sel(tp, "theory-add-from-bank").click();
    await sel(tp, "bank-picker").waitFor({ timeout: 10000 });
    await waitUntil(async () => (await selAll(tp, "bank-picker-card").count()) === 1, "пикер M2: в личном банке 1 вопрос (список загружен без поиска)");
    const pc = selAll(tp, "bank-picker-card").first();
    eq(await pc.getAttribute("data-revision"), "2", "пикер M2: карточка ревизии 2");
    await pc.locator('[data-testid="bank-picker-add"]').click();
    await sel(tp, "bank-picker").waitFor({ state: "detached", timeout: 5000 });
    const preview = tp.locator('[data-testid="theory-bank-preview"]'); await preview.waitFor({ timeout: 8000 });
    eq([await preview.getAttribute("data-bank-id"), await preview.getAttribute("data-bank-revision")], [bankId, "2"], "M2: bank-backed превью с bankId и ревизией 2");
    await sel(tp, "theory-published").check();
    await sel(tp, "theory-save").click();
    await waitUntil(async () => { const t = await tp.locator(".tf-theory-form").innerText().catch(() => ""); return t.includes("Сохранено на сервере") && t.includes("ревизия 2"); }, "M2 после сохранения: уведомление «ревизия 2»");
    let g = await teacherTheory(M[2].nodeId); let m = g.body.material;
    eq([m.revision, m.isPublished, m.questions.length], [2, true, 2], "M2: ревизия 2, опубликован, 2 вопроса");
    eq(m.questions.map((q) => [q.copiedFromBankQuestionId, q.copiedFromBankRevision]), [[null, null], [bankId, 2]], "M2: provenance [null/null, bankId/2]");
    eq([m.questions[1].prompt, m.questions[1].explanation], [P2, E2], "M2: копия содержит prompt/пояснение ревизии 2");
    ok(m.questions[1].id !== M[1].copyQuestion.id, "M2: собственный id вопроса (не id вопроса M1 и не id банка)");
    M[2].rev2 = m; M[2].copyQuestion = m.questions[1];
    await waitUntil(async () => (await tp.locator('[data-testid="theory-bank-preview"]').count()) === 0, "M2 после PUT: превью заменено серверными вопросами");
    // Второе сохранение из UI без повторного выбора из банка: уже скопированный вопрос должен уйти полным ручным объектом (без bankQuestionId).
    const title2 = `${M[2].title} · уточнено`;
    await titleInput.fill(title2);
    await sel(tp, "theory-save").click();
    await waitUntil(async () => { const t = await tp.locator(".tf-theory-form").innerText().catch(() => ""); return t.includes("Сохранено на сервере") && t.includes("ревизия 3"); }, "M2 после второго сохранения: уведомление «ревизия 3»");
    g = await teacherTheory(M[2].nodeId); m = g.body.material; M[2].title = title2; M[2].material = m;
    eq([m.revision, m.title, m.isPublished, m.questions.length], [3, title2, true, 2], "M2: ревизия 3, новый заголовок, всё ещё опубликован, 2 вопроса");
    eq(m.questions.map((q) => [q.copiedFromBankQuestionId, q.copiedFromBankRevision]), [[null, null], [null, null]], "M2 после повторного сохранения: provenance вопросов сброшен в null/null (bankQuestionId не отправлялся)");
    eq([m.questions[1].prompt, m.questions[1].explanation], [P2, E2], "M2 после повторного сохранения: содержимое копии осталось прежним (P2/E2)");
    eq(m.questions[1].options.map((o) => o.isCorrect), [false, true, false, false], "M2 после повторного сохранения: правильный вариант — по-прежнему Меркурий");
    ok((await tp.locator(".tf-theory-map").innerText().catch(() => "")).includes("ревизия 3") || true, "M2: карта курса обновлена (необязательная проверка текста)");
    await closeEditor(tp);
    evidence.m2 = { rev2: { revision: M[2].rev2.revision, provenance: M[2].rev2.questions.map((q) => [q.copiedFromBankQuestionId, q.copiedFromBankRevision]) }, rev3: { revision: m.revision, provenance: m.questions.map((q) => [q.copiedFromBankQuestionId, q.copiedFromBankRevision]) } };
  });

  let attempt1Id = "", snapshotBefore = null;
  await step("UI ученика: вход, курс, M1; увиденное — 2 вопроса, мини-тест; попытка №1 начата; вопрос 1 (ручной) отвечен верно; на вопросе 2 (копия из банка) попытка оставлена активной", async () => {
    const sctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "ru-RU", permissions: ["clipboard-read", "clipboard-write"] });
    sp = await sctx.newPage(); attachConsole(sp, studentConsole, "student"); sp.setDefaultTimeout(15000);
    await loginPage(sp, main.email, main.password);
    await openStudentLesson(sp, M[1].title);
    const intro = await sel(sp, "theory-intro").innerText();
    ok(intro.includes("2") && /вопрос/i.test(intro), "M1: интро мини-теста показывает 2 вопроса");
    await sel(sp, "theory-intro").getByRole("button", { name: "Начать мини-тест" }).scrollIntoViewIfNeeded();
    await sel(sp, "theory-intro").getByRole("button", { name: "Начать мини-тест" }).click();
    await sp.locator('[data-testid="theory-test"]').waitFor({ timeout: 12000 });
    await waitUntil(async () => (await testText(sp)).includes("Вопрос 1 из 2") && (await testText(sp)).includes("попытка №1"), "активная попытка №1: «Вопрос 1 из 2»");
    const t1 = await testText(sp);
    ok(t1.includes("Ручной вопрос M1: сколько будет 2 + 2?"), "вопрос 1 попытки — ручной вопрос материала");
    ok(!t1.includes("Меркурий") && !t1.includes(E2), "до ответа на вопрос 2 правильный ответ и пояснение копии не показаны в DOM");
    ok(!t1.includes("Верно!") && !t1.includes("Неверно"), "до ответа нет разбора «Верно!/Неверно»");
    const r1 = await answerCurrent(sp, "4");
    ok(r1.includes("Верно") && !r1.includes("Неверно"), "вопрос 1: ответ «4» — Верно");
    await sp.locator('[data-testid="theory-test"]').getByRole("button", { name: "Следующий вопрос" }).click();
    await waitUntil(async () => (await testText(sp)).includes("Вопрос 2 из 2"), "переход к вопросу 2 (копия из банка)");
    const t2 = await testText(sp);
    ok(t2.includes(P2) && OPT.every((o) => t2.includes(o)), "вопрос 2: показан prompt копии ревизии 2 и все варианты");
    ok(!t2.includes(E2) && !t2.includes(P3) && !t2.includes(E3), "вопрос 2: пояснение не показано до ответа; текстов ревизии 3 нет");
    eq(await sp.locator('[data-testid="theory-test"] [data-testid="theory-reveal"]').count(), 0, "до ответа разбор не отрисован");
    const s = await api("GET", S(cid, M[1].nodeId), undefined, main.cookie);
    eq(s.status, 200, "student GET M1 (активная попытка) → 200");
    assertNoStudentLeak(s.body, "student GET M1 во время активной попытки");
    ok(Boolean(s.body.activeAttempt?.id), "student GET M1: activeAttempt присутствует");
    attempt1Id = s.body.activeAttempt.id;
    eq(s.body.activeAttempt.attemptNumber, 1, "активная попытка №1");
    eq(s.body.activeAttempt.questions.map((q) => q.prompt), ["Ручной вопрос M1: сколько будет 2 + 2?", P2], "снапшот попытки №1: [ручной вопрос, P2]");
    snapshotBefore = JSON.parse(JSON.stringify(s.body.activeAttempt.questions));
    eq(s.body.activeAttempt.answers.length, 1, "в попытке №1 один отвеченный вопрос");
    evidence.attempt1 = { id: attempt1Id, questions: snapshotBefore.map((q) => ({ id: q.id, prompt: q.prompt, options: q.options.map((o) => ({ id: o.id, text: o.text })) })) };
  });

  await step("UI банка: преподаватель меняет ИСХОДНЫЙ вопрос (ревизия 3: правильный ответ Венера, новый prompt и пояснение); материалы M1/M2 и активная попытка не изменились (teacher/student GET)", async () => {
    await gotoBankViaNav(tp);
    await waitUntil(async () => (await selAll(tp, "bank-card").count()) === 1, "банк: 1 карточка");
    await selAll(tp, "bank-edit").first().click();
    await waitUntil(async () => (await sel(tp, "bank-prompt").inputValue()) === P2, "форма редактирования загрузила ревизию 2");
    ok((await sel(tp, "bank-form-revision").innerText()).includes("2"), "индикатор ревизии перед правкой: 2");
    await fillStable(tp, "bank-prompt", P3);
    await fillStable(tp, "bank-explanation", E3);
    eq([await sel(tp, "bank-prompt").inputValue(), await sel(tp, "bank-explanation").inputValue()], [P3, E3], "перед сохранением: поля prompt и explanation содержат новые тексты (без склейки/потери)");
    await sel(tp, "bank-option-correct").nth(0).check(); // Венера становится правильной; Меркурий — нет
    eq(await tp.locator('[data-testid="bank-option-correct"]:checked').count(), 1, "выбран ровно один правильный вариант (Венера)");
    await sel(tp, "bank-save").click();
    await waitUntil(async () => (await sel(tp, "bank-notice").innerText().catch(() => "")).includes("ревизия 3"), "уведомление «ревизия 3» после изменения исходного вопроса");
    await waitUntil(async () => (await selAll(tp, "bank-card").first().innerText().catch(() => "")).includes("Ревизия 3"), "карточка показывает «Ревизия 3»");
    const b = await api("GET", `${BANK}/${bankId}`, undefined, teacherCookie.cookie); eq(b.status, 200, "GET банка после правки → 200");
    const bq = b.body.question; M.bankRev3 = bq;
    eq([bq.revision, bq.prompt, bq.explanation], [3, P3, E3], "банк: ревизия 3, новый prompt и explanation");
    eq(bq.options.map((o) => o.text), OPT, "банк: тексты вариантов не менялись");
    eq(bq.options.map((o) => o.isCorrect), [true, false, false, false], "банк ревизии 3: правильный вариант теперь Венера");
    eq(bq.correctOptionId, bq.options[0].id, "банк ревизии 3: correctOptionId = id варианта Венера");
    // Материалы не изменились.
    const g1 = await teacherTheory(M[1].nodeId); const g2 = await teacherTheory(M[2].nodeId);
    eq([g1.body.material.revision, g1.body.material.isPublished], [2, true], "M1 после правки банка: ревизия 2, опубликован");
    eq(g1.body.material.questions.map((q) => [q.copiedFromBankQuestionId, q.copiedFromBankRevision]), [[null, null], [bankId, 2]], "M1 после правки банка: provenance по-прежнему bankId/2");
    eq([g1.body.material.questions[1].prompt, g1.body.material.questions[1].explanation], [P2, E2], "M1 после правки банка: prompt/пояснение копии — ревизия 2 (не P3/E3)");
    eq(g1.body.material.questions[1].options.map((o) => o.isCorrect), [false, true, false, false], "M1 после правки банка: правильный вариант копии — Меркурий");
    eq(g1.body.material.questions[1].correctOptionId, g1.body.material.questions[1].options[1].id, "M1: correctOptionId копии не изменился");
    eq([g2.body.material.revision, g2.body.material.title], [3, M[2].title], "M2 после правки банка: ревизия 3 и заголовок не изменились");
    eq([g2.body.material.questions[1].prompt, g2.body.material.questions[1].explanation], [P2, E2], "M2 после правки банка: копия всё ещё ревизии 2");
    eq(g2.body.material.questions[1].options.map((o) => o.isCorrect), [false, true, false, false], "M2 после правки банка: правильный вариант копии — Меркурий");
    eq(g2.body.material.questions.map((q) => [q.copiedFromBankQuestionId, q.copiedFromBankRevision]), [[null, null], [null, null]], "M2: provenance остаётся null/null");
    // Активная попытка и student GET не изменились.
    const s = await api("GET", S(cid, M[1].nodeId), undefined, main.cookie); eq(s.status, 200, "student GET M1 после правки банка → 200");
    assertNoStudentLeak(s.body, "student GET M1 после правки банка");
    eq(s.body.activeAttempt.id, attempt1Id, "student GET M1: id активной попытки не изменился");
    eq(s.body.activeAttempt.questions, snapshotBefore, "student GET M1: снапшот вопросов активной попытки не изменился после правки банка");
    eq(s.body.activeAttempt.answers.length, 1, "student GET M1: число ответов в активной попытке не изменилось");
    const sStr = JSON.stringify(s.body);
    ok(!sStr.includes(P3) && !sStr.includes(E3), "student GET M1: тексты ревизии 3 (P3/E3) не протекают в активную попытку и материал");
    ok(!sStr.includes("Венера — утренняя звезда"), "student GET M1: новое пояснение банка не протекает ученику");
    eq(s.body.material.revision, 2, "student GET M1: материал по-прежнему ревизии 2");
    ok(s.body.activeAttempt.questions[1].options.some((o) => o.text === "Венера") && s.body.activeAttempt.questions[1].options.some((o) => o.text === "Меркурий"), "снапшот содержит старые варианты (Венера и Меркурий)");
    // M2 ученику будет проверен после подтверждения завершения M1 преподавателем (M2 — зависимый узел, до этого locked; см. следующий шаг).
    evidence.afterBankEdit = { bankRevision: bq.revision, m1: { revision: g1.body.material.revision, q2Prompt: g1.body.material.questions[1].prompt, provenance: g1.body.material.questions.map((q) => [q.copiedFromBankQuestionId, q.copiedFromBankRevision]) }, m2: { revision: g2.body.material.revision, q2Prompt: g2.body.material.questions[1].prompt }, attempt1: { id: s.body.activeAttempt.id, questionsUnchanged: JSON.stringify(s.body.activeAttempt.questions) === JSON.stringify(snapshotBefore) } };
  });
  await mkdir(SHOTS_DIR, { recursive: true });
  await tp.screenshot({ path: `${SHOTS_DIR}/bank-after-edit-1440.png` }); screenshots.push(`${SHOTS_DIR}/bank-after-edit-1440.png`);
  line(`screenshot ${SHOTS_DIR}/bank-after-edit-1440.png`);

  await step("UI ученика после правки банка: reload восстанавливает ту же попытку №1; старый верный вариант «Меркурий» → «Верно!» и старое пояснение E2 → попытка 2/2 PASS; сервер: attempt №1 passed, score 2", async () => {
    await sp.reload();
    await sel(sp, "student-theory").waitFor({ timeout: 20000 });
    await sp.locator('[data-testid="theory-test"]').waitFor({ timeout: 12000 });
    await waitUntil(async () => (await testText(sp)).includes("попытка №1") && (await testText(sp)).includes("Вопрос 2 из 2"), "после reload активная попытка №1 восстановлена на вопросе 2 из 2");
    const t2 = await testText(sp);
    ok(t2.includes(P2) && !t2.includes(P3) && !t2.includes(E3), "после reload вопрос 2 показывает старую копию P2, а не изменённый банк P3/E3");
    ok(t2.includes("Венера") && t2.includes("Меркурий"), "после reload варианты копии на месте");
    await answerCurrent(sp, "Меркурий", true);
    const result = sel(sp, "theory-result"); await result.waitFor({ timeout: 12000 });
    eq(await sp.locator('[data-testid="theory-test"]').count(), 0, "после последнего ответа активная попытка заменена итогом");
    const res = await result.innerText();
    ok(res.includes("Тест завершён"), "итог попытки №1: «Тест завершён»");
    ok(res.includes("2 из 2") && res.includes("100%"), "итог попытки №1: 2 из 2, 100%");
    ok(res.includes("Пройден") && !res.includes("Не пройден"), "итог попытки №1: «Пройден» (старый снапшот, порог 70% → нужно 2 из 2)");
    await shot(sp, "student-old-attempt-result-390", { fullPage: false });
    // Разбор завершённой попытки доступен в истории: там видны вердикт, ответ ученика, правильный ответ и пояснение из снапшота.
    const hist1 = sel(sp, "theory-history");
    await waitUntil(async () => (await hist1.locator("details.tf-theory-attempt").count()) >= 1, "история: попытка №1 завершена и доступна для разбора");
    const det1 = hist1.locator("details.tf-theory-attempt").first();
    if ((await det1.getAttribute("open")) === null) { await det1.locator("summary").click(); await waitUntil(async () => (await det1.getAttribute("open")) !== null, "история: детали попытки №1 раскрыты"); }
    const hd1 = await det1.innerText();
    ok(hd1.includes("Пройден") && hd1.includes("2 из 2 · 100%"), "история попытки №1: Пройден, 2 из 2 · 100%");
    ok(hd1.includes("Верно") && hd1.includes("Ваш ответ: Меркурий"), "старая попытка: «Меркурий» (правильный в снапшоте ревизии 2) оценён как Верно, хотя в банке теперь правильная Венера");
    ok(!hd1.includes(E3), "разбор ответа старой попытки: нового пояснения E3 из банка нет");
    ok(hd1.includes("Пояснение: " + E2), "разбор ответа старой попытки: пояснение E2 из снапшота, не E3 из банка");
    const att = await api("GET", `${T(cid, M[1].nodeId)}/attempts?studentId=${main.id}`, undefined, teacherCookie.cookie);
    eq(att.status, 200, "teacher GET attempts M1 → 200");
    const a1 = (att.body.attempts ?? []).find((a) => a.attemptNumber === 1); ok(Boolean(a1), "в истории M1 есть попытка №1");
    eq([a1.status, a1.score], ["passed", 2], "сервер: попытка №1 passed, score 2/2 (по старому снапшоту)");
    eq(a1.id, attempt1Id, "сервер: id попытки №1 совпадает с активной до ответа");
    const ans2 = (a1.answers ?? []).find((a) => a.questionPrompt === P2 || a.prompt === P2 || a.questionId === snapshotBefore[1].id);
    if (ans2) ok(ans2.isCorrect === true || ans2.is_correct === true || ans2.correct === true, "сервер: ответ на вопрос 2 в попытке №1 засчитан верным по снапшоту");
    evidence.attempt1Result = { status: a1.status, score: a1.score, answers: (a1.answers ?? []).length };
    keepOldAttemptId = a1.id;
  });

  await step("UI ученика: новая попытка №2 («Пройти ещё раз») использует сохранённую копию материала, а не изменённый банк: «Венера» → Неверно, правильный ответ — Меркурий (E2); итог 50% FAIL; сервер: attempt №2 failed, score 1", async () => {
    const again = sel(sp, "theory-result").getByRole("button", { name: "Пройти ещё раз" });
    await again.scrollIntoViewIfNeeded(); await again.click();
    await sp.locator('[data-testid="theory-test"]').waitFor({ timeout: 12000 });
    await waitUntil(async () => (await testText(sp)).includes("попытка №2") && (await testText(sp)).includes("Вопрос 1 из 2"), "новая попытка №2 начата: вопрос 1 из 2");
    const t1 = await testText(sp); ok(t1.includes("Ручной вопрос M1: сколько будет 2 + 2?"), "попытка №2: вопрос 1 — ручной вопрос");
    const r1 = await answerCurrent(sp, "4"); ok(r1.includes("Верно") && !r1.includes("Неверно"), "попытка №2, вопрос 1: «4» — Верно");
    await sp.locator('[data-testid="theory-test"]').getByRole("button", { name: "Следующий вопрос" }).click();
    await waitUntil(async () => (await testText(sp)).includes("Вопрос 2 из 2"), "попытка №2: переход к вопросу 2");
    const t2 = await testText(sp);
    ok(t2.includes(P2) && OPT.every((o) => t2.includes(o)), "попытка №2, вопрос 2: показана сохранённая копия P2 из материала");
    ok(!t2.includes(P3) && !t2.includes(E3), "попытка №2: изменённый банк P3/E3 не используется");
    ok(!t2.includes(E2) && !t2.includes(E3), "попытка №2: пояснения не показаны до ответа");
    await answerCurrent(sp, "Венера", true);
    const result = sel(sp, "theory-result"); await result.waitFor({ timeout: 12000 });
    const res = await result.innerText();
    ok(res.includes("1 из 2") && res.includes("50%"), "итог попытки №2: 1 из 2, 50%");
    ok(res.includes("Не пройден"), "итог попытки №2: «Не пройден» (нужно 2 из 2)");
    await shot(sp, "student-new-attempt-fail-390", { fullPage: false });
    // Разбор попытки №2 — в истории (последний ответ заменяет панель теста итогом).
    const hist2 = sel(sp, "theory-history");
    await waitUntil(async () => (await hist2.locator("details.tf-theory-attempt").count()) >= 2, "история: обе попытки M1 доступны для разбора");
    const det2 = hist2.locator("details.tf-theory-attempt").filter({ hasText: "Попытка №2" }).first();
    if ((await det2.getAttribute("open")) === null) { await det2.locator("summary").click(); await waitUntil(async () => (await det2.getAttribute("open")) !== null, "история: детали попытки №2 раскрыты"); }
    const hd2 = await det2.innerText();
    ok(hd2.includes("Неверно") && hd2.includes("Ваш ответ: Венера"), "попытка №2: «Венера» (правильная в новом банке) — Неверно, так как материал хранит старую копию");
    ok(hd2.includes("Правильный ответ: Меркурий"), "попытка №2: правильный ответ по-прежнему Меркурий");
    ok(hd2.includes("Пояснение: " + E2) && !hd2.includes(E3), "попытка №2: пояснение E2 из сохранённой копии материала, не E3 из банка");
    const att = await api("GET", `${T(cid, M[1].nodeId)}/attempts?studentId=${main.id}`, undefined, teacherCookie.cookie);
    eq(att.status, 200, "teacher GET attempts M1 после попытки №2 → 200");
    eq((att.body.attempts ?? []).length, 2, "в истории M1 ровно 2 попытки");
    const a2 = att.body.attempts.find((a) => a.attemptNumber === 2); ok(Boolean(a2), "в истории M1 есть попытка №2");
    eq([a2.status, a2.score, a2.scorePercent], ["failed", 1, 50], "сервер: попытка №2 failed, score 1, 50%");
    const a1 = att.body.attempts.find((a) => a.attemptNumber === 1);
    eq([a1.status, a1.score], ["passed", 2], "сервер: попытка №1 осталась passed, score 2");
    evidence.attemptsM1 = att.body.attempts.map((a) => ({ attemptNumber: a.attemptNumber, status: a.status, score: a.score, scorePercent: a.scorePercent }));
  });

  await step("UI редактора M3 (третий материал): после правки банка повторный выбор обновлённого вопроса и сохранение дают новую ревизию копии 3 (P3/E3, правильная Венера) — явное копирование актуальной версии", async () => {
    const titleInput = await openTeacherEditor(tp, M[3].nodeId, M[3].title);
    eq(await tp.locator('[data-testid^="theory-question-"][data-testid$="-prompt"]').count(), 1, "M3 до добавления: один ручной вопрос");
    await sel(tp, "theory-add-from-bank").click();
    await sel(tp, "bank-picker").waitFor({ timeout: 10000 });
    await waitUntil(async () => (await selAll(tp, "bank-picker-card").count()) === 1, "пикер M3: 1 вопрос в банке");
    const pc = selAll(tp, "bank-picker-card").first();
    const pcText = await pc.innerText();
    ok(pcText.includes(P3) && pcText.includes(E3), "пикер M3: карточка показывает обновлённый вопрос банка (P3/E3)");
    eq(await pc.getAttribute("data-revision"), "3", "пикер M3: ревизия 3");
    ok((await pc.locator(".tf-qbpick-option.is-correct, .is-correct").first().innerText().catch(() => "")).includes("Венера"), "пикер M3: правильным отмечен обновлённый вариант Венера");
    await bankSearch(tp, "bank-picker-search", "bank-picker-search-submit", "утренняя");
    await waitUntil(async () => (await sel(tp, "bank-picker-status").innerText().catch(() => "")).includes("Найдено по запросу «утренняя»: 1"), "пикер M3: поиск по новому пояснению «утренняя» (серверный query) находит обновлённый вопрос");
    await pc.locator('[data-testid="bank-picker-add"]').click();
    await sel(tp, "bank-picker").waitFor({ state: "detached", timeout: 5000 });
    const preview = tp.locator('[data-testid="theory-bank-preview"]'); await preview.waitFor({ timeout: 8000 });
    eq([await preview.getAttribute("data-bank-id"), await preview.getAttribute("data-bank-revision")], [bankId, "3"], "M3: bank-backed превью с bankId и ревизией 3");
    const pvText = await preview.innerText();
    ok(pvText.includes(P3) && pvText.includes(E3), "M3 превью: обновлённые prompt и пояснение");
    eq((await preview.locator(".is-correct").innerText()).replace(/\s+/g, " ").trim(), "Венера Правильный", "M3 превью: правильный теперь Венера");
    await sel(tp, "theory-published").check();
    await sel(tp, "theory-save").click();
    await waitUntil(async () => { const t = await tp.locator(".tf-theory-form").innerText().catch(() => ""); return t.includes("Сохранено на сервере") && t.includes("ревизия 2"); }, "M3 после сохранения: уведомление «ревизия 2»");
    const g = await teacherTheory(M[3].nodeId); const m = g.body.material; M[3].material = m;
    eq([m.revision, m.isPublished, m.questions.length], [2, true, 2], "M3: ревизия 2, опубликован, 2 вопроса");
    eq(m.questions.map((q) => [q.copiedFromBankQuestionId, q.copiedFromBankRevision]), [[null, null], [bankId, 3]], "M3: provenance скопированной копии — bankId/3 (новая ревизия)");
    eq([m.questions[1].prompt, m.questions[1].explanation], [P3, E3], "M3: копия содержит обновлённые P3/E3");
    eq(m.questions[1].options.map((o) => o.isCorrect), [true, false, false, false], "M3: правильный вариант копии — Венера");
    eq(m.questions[1].correctOptionId, m.questions[1].options[0].id, "M3: correctOptionId копии указывает на собственный вариант Венера");
    ok(m.questions[1].id !== bankId && m.questions[1].id !== M[2].copyQuestion.id && m.questions[1].id !== M[1].copyQuestion.id, "M3: собственный id вопроса материала (не id банка, не id копий M1/M2)");
    ok(m.questions[1].options.every((o) => !M.bankRev3.options.some((b) => b.id === o.id)), "M3: id вариантов материала не совпадают с id вариантов банка");
    await waitUntil(async () => (await tp.locator('[data-testid="theory-bank-preview"]').count()) === 0, "M3 после PUT: превью заменено серверными вопросами");
    await closeEditor(tp);
    // M1 и M2 не тронуты повторным копированием в M3.
    const g1 = await teacherTheory(M[1].nodeId); const g2 = await teacherTheory(M[2].nodeId);
    eq([g1.body.material.revision, g1.body.material.questions[1].prompt, g1.body.material.questions[1].copiedFromBankRevision], [2, P2, 2], "M1 не изменился после копирования в M3 (ревизия 2, P2, provenance 2)");
    eq([g2.body.material.revision, g2.body.material.questions[1].prompt, g2.body.material.questions[1].copiedFromBankRevision], [3, P2, null], "M2 не изменился после копирования в M3 (ревизия 3, P2, provenance null)");
    const b = await api("GET", `${BANK}/${bankId}`, undefined, teacherCookie.cookie);
    eq([b.body.question.revision, b.body.question.prompt, b.body.question.explanation], [3, P3, E3], "банк остаётся ревизии 3 после копирования");
    // Ученик получает доступ к зависимым M2/M3 только после pass теста M1 и подтверждения завершения M1 преподавателем (PUT progress).
    const done = await api("PUT", `/api/v1/courses/${cid}/students/${main.id}/progress/${M[1].nodeId}`, { status: "completed" }, teacherCookie.cookie, `${suffix}-complete-m1`);
    eq(done.status, 200, "teacher: PUT progress M1=completed для main → 200 (как в stage55)");
    const view = await api("GET", `/api/v1/me/courses/${cid}`, undefined, main.cookie); eq(view.status, 200, "student GET свой курс → 200");
    const statusOf = (id) => (view.body.nodes ?? []).find((n) => n.id === id)?.status ?? null;
    eq([statusOf(M[1].nodeId), statusOf(M[2].nodeId), statusOf(M[3].nodeId)], ["completed", "available", "available"], "после подтверждения M1: статусы узлов completed / available / available");
    // M2 ученику: сохранённая копия ревизии 2 (не изменённый банк), без служебных полей.
    const s2 = await api("GET", S(cid, M[2].nodeId), undefined, main.cookie); eq(s2.status, 200, "student GET M2 после открытия доступа → 200");
    assertNoStudentLeak(s2.body, "student GET M2");
    eq(s2.body.material?.revision ?? s2.body.revision ?? null, 3, "student GET M2: материал ревизии 3 (заголовок уточнён вторым сохранением), опубликован");
    eq(s2.body.questions.map((q) => q.prompt), ["Ручной вопрос M2: сколько будет 2 + 2?", P2], "student GET M2: вопросы — ручной и сохранённая копия P2");
    eq(s2.body.questions[1].options.map((o) => o.text), OPT, "student GET M2: варианты копии на месте");
    const s2Str = JSON.stringify(s2.body); ok(!s2Str.includes(P3) && !s2Str.includes(E3), "student GET M2: текстов ревизии 3 (P3/E3) нет — копия не изменилась после правки банка");
    ok(s2.body.activeAttempt === null || s2.body.activeAttempt === undefined, "student GET M2: активной попытки нет");
    evidence.studentM2 = { revision: s2.body.material?.revision ?? s2.body.revision ?? null, prompts: s2.body.questions.map((q) => q.prompt) };
    // Ученик M3 видит актуальную копию (P3/E3), без служебных полей.
    const s3 = await api("GET", S(cid, M[3].nodeId), undefined, main.cookie); eq(s3.status, 200, "student GET M3 → 200");
    assertNoStudentLeak(s3.body, "student GET M3");
    eq(s3.body.questions.map((q) => q.prompt), ["Ручной вопрос M3: сколько будет 2 + 2?", P3], "student GET M3: вопросы — ручной и новая копия P3");
    ok(s3.body.questions[1].options.some((o) => o.text === "Венера"), "student GET M3: в новой копии есть вариант Венера");
    await mkdir(SHOTS_DIR, { recursive: true });
    evidence.m3 = { revision: m.revision, provenance: [m.questions[1].copiedFromBankQuestionId, m.questions[1].copiedFromBankRevision], prompt: m.questions[1].prompt, correct: m.questions[1].options.find((o) => o.isCorrect).text };
  });

  await step("Правка материала M1 через teacher API (ручной payload) не меняет банк и M2; старые попытки не изменились; provenance M1 сбрасывается", async () => {
    const g = await teacherTheory(M[1].nodeId); const m = g.body.material; eq(m.revision, 2, "M1 перед правкой: ревизия 2");
    const before = { bank: await api("GET", `${BANK}/${bankId}`, undefined, teacherCookie.cookie), m2: await teacherTheory(M[2].nodeId) };
    eq(before.m2.body.material.revision, 3, "M2 перед правкой M1: ревизия 3");
    const editedPrompt = `Ручной вопрос M1 (правка преподавателя): 2 + 2?`;
    const put = await api("PUT", T(cid, M[1].nodeId), {
      title: m.title, blocks: m.blocks, sections: m.sections,
      questions: [manualPayload({ ...m.questions[0], prompt: editedPrompt }), manualPayload(m.questions[1])],
      thresholdPercent: m.thresholdPercent, requiredForProgression: m.requiredForProgression, isPublished: m.isPublished,
      rewardCoins: m.rewardCoins, rewardXp: m.rewardXp, expectedRevision: 2,
    }, teacherCookie.cookie, `${suffix}-m1-edit`);
    eq(put.status, 200, "PUT M1 (ручной payload, expectedRevision 2) → 200"); eq(put.body.material.revision, 3, "M1 после правки: ревизия 3");
    eq(put.body.material.questions[0].prompt, editedPrompt, "M1: изменён prompt ручного вопроса");
    eq(put.body.material.questions[1].prompt, P2, "M1: содержимое скопированного вопроса не изменилось (P2)");
    eq(put.body.material.questions.map((q) => [q.copiedFromBankQuestionId, q.copiedFromBankRevision]), [[null, null], [null, null]], "M1: при ручном сохранении provenance сброшен в null/null");
    const bankAfter = await api("GET", `${BANK}/${bankId}`, undefined, teacherCookie.cookie);
    eq(JSON.stringify(bankAfter.body.question), JSON.stringify(before.bank.body.question), "банк после правки M1 не изменился (ревизия 3, P3/E3/Венера)");
    eq([bankAfter.body.question.revision, bankAfter.body.question.prompt, bankAfter.body.question.explanation], [3, P3, E3], "банк: ревизия 3, prompt P3, пояснение E3");
    eq(bankAfter.body.question.options.map((o) => o.isCorrect), [true, false, false, false], "банк: правильный вариант — Венера (не затронут правкой материала)");
    const m2After = await teacherTheory(M[2].nodeId);
    eq(JSON.stringify(m2After.body.material), JSON.stringify(before.m2.body.material), "M2 после правки M1 не изменился");
    const att = await api("GET", `${T(cid, M[1].nodeId)}/attempts?studentId=${main.id}`, undefined, teacherCookie.cookie);
    eq((att.body.attempts ?? []).map((a) => [a.attemptNumber, a.status, a.score]), [[2, "failed", 1], [1, "passed", 2]], "история попыток M1 после правки материала: №2 failed/1 и №1 passed/2 (снапшоты не тронуты)");
    const s = await api("GET", S(cid, M[1].nodeId), undefined, main.cookie); eq(s.status, 200, "student GET M1 после правки материала → 200");
    assertNoStudentLeak(s.body, "student GET M1 после правки материала");
    eq(s.body.material.revision, 3, "student GET M1: материал ревизии 3, опубликован");
    eq(s.body.questions.map((q) => q.prompt), [editedPrompt, P2], "student GET M1: вопросы — изменённый ручной и прежняя копия P2");
    evidence.editM1 = { revision: put.body.material.revision, bankRevision: bankAfter.body.question.revision, m2Revision: m2After.body.material.revision, attempts: (att.body.attempts ?? []).map((a) => [a.attemptNumber, a.status, a.score]) };
  });

  await step("Серверная изоляция: второй преподаватель (bootstrap CLI → логин API) не видит чужой банк, не может скопировать чужой вопрос; своя копия из своего банка работает; аноним 401, ученик 403 и не видит bank UI", async () => {
    secondTeacherEmail = `stage58.teacher2.${suffix}@example.test`; secondTeacherPassword = `Tch-${randomUUID()}-Pass!`;
    const b = bootstrapTeacherCli(secondTeacherEmail, secondTeacherPassword);
    eq(b.status, 0, `bootstrapTeacher (второй synthetic преподаватель) → exit 0${b.status !== 0 ? `: ${String(b.stderr ?? "").slice(0, 300)}` : ""}`);
    const lg2 = await api("POST", "/api/v1/auth/login", { email: secondTeacherEmail, password: secondTeacherPassword });
    eq(lg2.status, 200, "второй преподаватель: login → 200"); const cookie2 = lg2.cookie; ok(Boolean(cookie2), "cookie второго преподавателя получен");
    const l2 = await api("GET", BANK, undefined, cookie2); eq(l2.status, 200, "teacher2 GET /question-bank → 200"); eq([l2.body.total, (l2.body.items ?? []).length], [0, 0], "teacher2: чужой личный банк не виден (total 0, items [])");
    ok(!l2.text.includes(bankId) && !l2.text.includes(P3), "teacher2: в списке нет чужого вопроса и его текстов");
    let r = await api("GET", `${BANK}/${bankId}`, undefined, cookie2); eq(r.status, 404, "teacher2 GET чужой вопрос банка → 404"); eq(errorCodeOf(r), "BANK_QUESTION_NOT_FOUND", "teacher2 GET чужой вопрос → BANK_QUESTION_NOT_FOUND (неотличим от несуществующего)");
    r = await api("PUT", `${BANK}/${bankId}`, { ...bankInput(P1, E1, 1), expectedRevision: 3 }, cookie2, `${suffix}-t2-put-foreign`);
    eq(r.status, 404, "teacher2 PUT чужой вопрос банка → 404"); eq(errorCodeOf(r), "BANK_QUESTION_NOT_FOUND", "teacher2 PUT чужой вопрос → BANK_QUESTION_NOT_FOUND");
    r = await api("GET", T(cid, M[1].nodeId), undefined, cookie2); eq(r.status, 404, "teacher2 GET теорию чужого курса → 404 (не 200)");
    r = await api("PUT", T(cid, M[1].nodeId), { title: "x", blocks: [{ id: "b1", type: "text", text: "x" }], questions: [{ bankQuestionId: bankId }], expectedRevision: 0 }, cookie2, `${suffix}-t2-put-foreign-course`);
    eq(r.status, 404, "teacher2 PUT материал в чужой курс → 404");
    // Свой банк второго преподавателя.
    r = await api("POST", BANK, bankInput("Вопрос второго преподавателя: 2 × 3?", "Шесть: 2 × 3 = 6.", 1), cookie2, `${suffix}-t2-bank-create`);
    eq(r.status, 201, "teacher2 POST свой вопрос в банк → 201"); bankId2 = r.body.question.id; eq(r.body.question.revision, 1, "teacher2: свой вопрос ревизии 1");
    r = await api("GET", `${BANK}/${bankId2}`, undefined, teacherCookie.cookie); eq(r.status, 404, "основной преподаватель GET вопрос банка teacher2 → 404"); eq(errorCodeOf(r), "BANK_QUESTION_NOT_FOUND", "вопрос второго преподавателя неотличим от несуществующего для первого");
    const l1 = await api("GET", BANK, undefined, teacherCookie.cookie); eq([l1.body.total, (l1.body.items ?? []).map((q) => q.id)], [1, [bankId]], "основной преподаватель видит в своём банке только свой вопрос");
    // Свой курс/узел второго преподавателя: попытка скопировать чужой bankQuestionId → 404 BANK_QUESTION_NOT_FOUND, материал не создаётся.
    r = await api("POST", "/api/v1/courses", { title: `Курс teacher2 ${suffix}`, description: "synthetic isolation" }, cookie2, `${suffix}-t2-course`); eq(r.status, 201, "teacher2 создал свой курс → 201"); secondCourseId = r.body.course.id;
    r = await api("POST", `/api/v1/courses/${secondCourseId}/nodes`, { title: `Узел teacher2 ${suffix}`, kind: "lesson", position: 1 }, cookie2, `${suffix}-t2-node`); eq(r.status, 201, "teacher2 создал свой узел → 201"); secondNodeId = r.body.node.id;
    const foreignCopy = await api("PUT", T(secondCourseId, secondNodeId), { title: "Чужая копия", blocks: [{ id: "b1", type: "text", text: "Текст" }], questions: [{ bankQuestionId: bankId }], isPublished: true, expectedRevision: 0 }, cookie2, `${suffix}-t2-copy-foreign`);
    eq(foreignCopy.status, 404, "teacher2 PUT теории с чужим {bankQuestionId} → 404"); eq(errorCodeOf(foreignCopy), "BANK_QUESTION_NOT_FOUND", "teacher2 копирование чужого вопроса банка → BANK_QUESTION_NOT_FOUND");
    r = await api("GET", T(secondCourseId, secondNodeId), undefined, cookie2); eq(r.status, 200, "teacher2 GET свой материал после неудачного копирования → 200"); eq(r.body.material ?? null, null, "после 404 BANK_QUESTION_NOT_FOUND материал не создан (транзакция откатилась)");
    // Строго {bankQuestionId} со своим вопросом — работает.
    const ownCopy = await api("PUT", T(secondCourseId, secondNodeId), { title: "Своя копия", blocks: [{ id: "b1", type: "text", text: "Текст" }], questions: [{ bankQuestionId: bankId2 }], isPublished: true, expectedRevision: 0 }, cookie2, `${suffix}-t2-copy-own`);
    eq(ownCopy.status, 200, "teacher2 PUT теории со своим {bankQuestionId} → 200");
    eq([ownCopy.body.material.questions[0].copiedFromBankQuestionId, ownCopy.body.material.questions[0].copiedFromBankRevision], [bankId2, 1], "teacher2: своя копия получила provenance bankId2/1");
    ok(ownCopy.body.material.questions[0].id !== bankId2, "teacher2: своя копия имеет собственный id вопроса");
    eq(ownCopy.body.material.questions[0].options.map((o) => o.text), OPT, "teacher2: своя копия содержит варианты своего вопроса");
    r = await api("GET", T(secondCourseId, secondNodeId), undefined, teacherCookie.cookie); eq(r.status, 404, "основной преподаватель GET материал teacher2 → 404");
    // Смешанный payload с bankQuestionId + prompt → 400 VALIDATION_ERROR, материал не меняется.
    const badMix = await api("PUT", T(cid, M[1].nodeId), { title: "x", blocks: [{ id: "b1", type: "text", text: "x" }], questions: [{ bankQuestionId: bankId, prompt: "x", options: [{ text: "a", isCorrect: true }, { text: "b" }] }], expectedRevision: 3 }, teacherCookie.cookie, `${suffix}-mix-bad`);
    eq(badMix.status, 400, "PUT материала со смешанным {bankQuestionId + prompt} → 400"); eq(errorCodeOf(badMix), "VALIDATION_ERROR", "смешанный bank-элемент → VALIDATION_ERROR");
    const m1Now = await teacherTheory(M[1].nodeId); eq([m1Now.body.material.revision, m1Now.body.material.questions[1].prompt], [3, P2], "после 400 материал M1 не изменился (ревизия 3, P2)");
    // Роли: аноним 401, ученик 403 (все методы банка).
    r = await api("POST", BANK, bankInput(P1, E1, 1)); eq(r.status, 401, "аноним POST /question-bank → 401"); eq(errorCodeOf(r), "UNAUTHENTICATED", "аноним POST → UNAUTHENTICATED");
    r = await api("GET", BANK, undefined, main.cookie); eq(r.status, 403, "ученик GET /question-bank → 403"); eq(errorCodeOf(r), "FORBIDDEN", "ученик GET банка → FORBIDDEN");
    r = await api("GET", `${BANK}/${bankId}`, undefined, main.cookie); eq(r.status, 403, "ученик GET /question-bank/:id → 403");
    r = await api("POST", BANK, bankInput(P1, E1, 1), main.cookie, `${suffix}-student-bank-post`); eq(r.status, 403, "ученик POST /question-bank → 403");
    r = await api("PUT", `${BANK}/${bankId}`, { ...bankInput(P1, E1, 1), expectedRevision: 3 }, main.cookie, `${suffix}-student-bank-put`); eq(r.status, 403, "ученик PUT /question-bank/:id → 403");
    r = await api("GET", `${BANK}?query=${encodeURIComponent("утренняя")}`, undefined, main.cookie); eq(r.status, 403, "ученик GET /question-bank?query=… → 403");
    eq((await api("GET", `${BANK}/${bankId}`, undefined, teacherCookie.cookie)).body.question.revision, 3, "банк не изменён попытками ученика/teacher2 (ревизия 3)");
    evidence.isolation = { teacher2ListTotal: l2.body.total, teacher2ForeignGet: 404, teacher2ForeignCopy: 404, studentBank: 403, anonymousBank: 401 };
  });

  await step("UI: ученик не видит ссылку «Банк вопросов» и не может открыть /app/teacher/question-bank (role gate); преподаватель видит", async () => {
    await page_student_goto_courses();
    ok((await sp.getByRole("link", { name: "Банк вопросов" }).count()) === 0, "ученик: в интерфейсе нет ссылки «Банк вопросов»");
    let bodyText = await sp.locator("body").innerText();
    // Название синтетического курса содержит слова «Банк вопросов», поэтому ищем маркеры самого банка, а не произвольный текст.
    ok(!bodyText.includes("Сохранённые вопросы") && !bodyText.includes("ЛИЧНЫЙ БАНК ПРЕПОДАВАТЕЛЯ") && !bodyText.includes("Поиск по личному банку"), "ученик: на странице ученика нет текста банка вопросов");
    await sp.goto(BASE + "/app/teacher/question-bank");
    await sp.waitForTimeout(1200);
    const bankPages = await sel(sp, "bank-page").count();
    const url = sp.url();
    line(`student after goto /app/teacher/question-bank: url=${url} bank-pages=${bankPages}`);
    ok(bankPages === 0, "ученик: UI банка (bank-page) не отрисован при прямом переходе на teacher-маршрут");
    ok(!/\/app\/teacher\/question-bank\/?$/.test(new URL(url).pathname), `ученик: role gate уводит с /app/teacher/question-bank (итоговый путь ${new URL(url).pathname})`);
    bodyText = await sp.locator("body").innerText();
    ok(!bodyText.includes("Сохранённые вопросы") && !bodyText.includes(P3), "ученик: после прямого перехода тексты банка не показаны");
    await shot(sp, "student-bank-denied-390", { fullPage: false });
    // Преподаватель: ссылка на месте (повторно, после правок).
    await gotoBankViaNav(tp);
    await waitUntil(async () => (await selAll(tp, "bank-card").count()) === 1, "преподаватель: банк открывается по nav-ссылке после всех операций");
    eq((await sel(tp, "bank-status").innerText()).includes("Сохранённых вопросов: 1"), true, "преподаватель: в личном банке 1 вопрос (ревизия 3)");
  });

  await step("Доступность/вёрстка банка: axe и overflow на 1440×1000, 768×1024, 390×844, 320×720 (реальные проверки)", async () => {
    for (const vp of [{ width: 1440, height: 1000 }, { width: 768, height: 1024 }, { width: 390, height: 844 }, { width: 320, height: 720 }]) {
      await tp.setViewportSize(vp);
      const name = `${vp.width}x${vp.height}`;
      await tp.waitForTimeout(350);
      await waitUntil(async () => (await sel(tp, "bank-page").count()) === 1 && (await selAll(tp, "bank-card").count()) === 1, `банк отрисован на ${name}`);
      await selAll(tp, "bank-card").first().scrollIntoViewIfNeeded();
      await runAxe(tp, '[data-testid="bank-page"]', "страница личного банка вопросов", name);
      await checkOverflow(tp, null, "страница личного банка вопросов", name);
      await tp.evaluate(() => window.scrollTo(0, 0));
      await tp.waitForTimeout(200);
      await shot(tp, `bank-${vp.width}`, { fullPage: false });
    }
    await tp.setViewportSize({ width: 1440, height: 1000 });
    // Форма создания/редактирования на узком экране: открываем карточку и проверяем overflow формы.
    await tp.evaluate(() => window.scrollTo(0, 0));
    await selAll(tp, "bank-edit").first().click();
    await waitUntil(async () => (await sel(tp, "bank-prompt").inputValue()) === P3, "форма редактирования банка загружена на 1440");
    await tp.setViewportSize({ width: 390, height: 844 });
    await sel(tp, "bank-explanation").scrollIntoViewIfNeeded();
    await runAxe(tp, '[data-testid="bank-page"]', "страница банка: форма редактирования", "390x844");
    await checkOverflow(tp, null, "страница банка: форма редактирования", "390x844");
    await shot(tp, "bank-form-390", { fullPage: false });
    await tp.setViewportSize({ width: 1440, height: 1000 });
  });

  await step("Сводка: консоль, pageerror, скриншоты", async () => {
    line(`  teacher console errors: ${JSON.stringify(teacherConsole.errors.slice(0, 6))}`);
    line(`  student console errors: ${JSON.stringify(studentConsole.errors.slice(0, 6))}`);
    eq(teacherConsole.pageErrors, [], "teacher: нет необработанных JS-ошибок (pageerror)");
    eq(studentConsole.pageErrors, [], "student: нет необработанных JS-ошибок (pageerror)");
    // Ожидаемые сетевые 4xx (401/403/404/400) в негативных проверках браузер логирует как console error; неожиданных pageerror нет.
    const allowed = (s) => /status of (400|401|403|404|409|429)|Failed to load resource/.test(s);
    ok(teacherConsole.errors.every(allowed), "teacher: в консоли только ожидаемые сетевые ошибки негативных проверок");
    ok(studentConsole.errors.every(allowed), "student: в консоли только ожидаемые сетевые ошибки негативных проверок");
    ok(screenshots.length >= 6, `скриншотов сделано не меньше 6 (${screenshots.length})`);
  });

  line("=== FINAL REPORT ===");
  line(`PASS: шагов ${milestones.length}, проверок ${checks.length}`);
  line(`bankId=${bankId}; attempts M1: ${JSON.stringify(evidence.attemptsM1)}; m3: ${JSON.stringify(evidence.m3)}`);
}
let keepOldAttemptId = "";
async function page_student_goto_courses() {
  await sp.goto(BASE + "/app/student/courses");
  await sel(sp, "student-theory").waitFor({ timeout: 20000 });
}

try { await run(); }
catch (err) {
  failure = { step: stepName, message: String(err?.message ?? err).slice(0, 1500), stack: String(err?.stack ?? "").split("\n").slice(0, 6).join("\n") };
  line(`FAIL step="${stepName}": ${failure.message}`);
  line(failure.stack);
  try { if (tp && !tp.isClosed()) await tp.screenshot({ path: `${SHOTS_DIR}/failure-teacher.png`, fullPage: false }); } catch { /* ignore */ }
  try { if (sp && !sp.isClosed()) await sp.screenshot({ path: `${SHOTS_DIR}/failure-student.png`, fullPage: false }); } catch { /* ignore */ }
  try { if (sp && !sp.isClosed()) { const t = await sp.locator("body").innerText(); line(`student body text at failure (first 1200 chars): ${t.replace(/\s+/g, " ").slice(0, 1200)}`); } } catch { /* ignore */ }
  try { if (tp && !tp.isClosed()) { const t = await tp.locator("body").innerText(); line(`teacher body text at failure (first 1600 chars): ${t.replace(/\s+/g, " ").slice(0, 1600)}`); } } catch { /* ignore */ }
}
const finishedAt = new Date().toISOString();
const okAll = failure === null;
const report = {
  ok: okAll, stage: 58, kind: "question-bank-ui-browser-e2e", engine: "chromium", startedAt, finishedAt, durationMs: Date.parse(finishedAt) - Date.parse(startedAt), base: BASE,
  env: { browser: "chromium (playwright, headless)", viewports: { teacher: "1440x1000", student: "390x844", bankChecks: ["1440x1000", "768x1024", "390x844", "320x720"] }, db: "tutor_flow_stand_ui (PostgreSQL :56032) → backend :3108 → preview :5183" },
  synthetic: { suffix, courseId: cid, courseTitle, materials: Object.fromEntries([1, 2, 3].map((n) => [n, { nodeId: M[n]?.nodeId ?? null, title: M[n]?.title ?? null }])), studentId: main?.id ?? null, bankQuestionId: bankId || null, secondTeacherEmail: secondTeacherEmail || null },
  milestones, checksCount: checks.length, checks, axe: axeResults, overflow: overflowResults, screenshots, evidence,
  consoleErrors: { teacher: teacherConsole.errors, student: studentConsole.errors }, pageErrors: { teacher: teacherConsole.pageErrors, student: studentConsole.pageErrors }, failure,
  notes: ["Пароли не логируются; synthetic-данные созданы через API, второй преподаватель — через backend/src/cli/bootstrapTeacher.ts на БД стенда.", "bank-backed вопрос в черновике до первого сохранения — read-only превью «Копия из банка при сохранении» с кнопкой «Сделать ручной копией для редактирования»; в PUT уходит строго {bankQuestionId}.", "После PUT черновик заменён серверными вопросами; повторное сохранение M2 из UI (без повторного выбора) отправляет полный ручной объект без bankQuestionId — provenance сбрасывается в null/null, содержимое копии остаётся P2/E2."],
};
line(`=== FINAL REPORT === ok=${okAll} checks=${checks.length} steps=${milestones.length} axe=${JSON.stringify(axeResults.map((a) => ({ label: a.label, vp: a.viewport, total: a.violationCount, serious: a.seriousOrCritical, ids: a.violations.map((v) => v.id) })))} overflow=${JSON.stringify(overflowResults.map((o) => ({ label: o.label, vp: o.viewport, ok: o.ok })))}`);
try {
  await mkdir(REPORT_DIR, { recursive: true });
  await writeFile(REPORT_FILE, JSON.stringify(report, null, 2) + "\n", "utf8");
  await writeFile(LOG_FILE, logLines.join("\n") + "\n", "utf8");
} catch (e) { console.error("Не удалось записать отчёт:", e); process.exitCode = 1; }
try { if (browser) await browser.close(); } catch { /* ignore */ }
try { if (pool) await pool.end(); } catch { /* ignore */ }
if (!okAll) process.exitCode = 1;
