// Stage 57: API E2E личного банка вопросов преподавателя + явного копирования в материал.
// Самодостаточный прогон: создаёт СВЕЖУЮ synthetic БД (по умолчанию tutor_flow_bank; допускаются только имена
// tutor_flow_bank* / tutor_flow_theory*), применяет миграции 001–024, создаёт двух преподавателей, поднимает
// СВОЙ backend на 3109 (по умолчанию) и после прогона останавливает только его и удаляет тестовую БД.
// Основной стенд (PG:56032 другие БД / backend:3108 / preview:5183) не затрагивается: чужие процессы не убиваются,
// занятый порт — ошибка запуска, а не перехват.
// Запуск: node scripts/stage57-question-bank-api-e2e.mjs
// env: BANK_E2E_ADMIN_URL (по умолчанию postgres://postgres@127.0.0.1:56032/postgres), BANK_E2E_DATABASE=tutor_flow_bank,
//      BANK_E2E_PORT=3109. Секреты не печатаются (логины/пароли генерируются в памяти).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import pg from "pg";

const ROOT = process.cwd();
const ADMIN_URL = process.env.BANK_E2E_ADMIN_URL ?? "postgres://postgres@127.0.0.1:56032/postgres";
const DB_NAME = process.env.BANK_E2E_DATABASE ?? "tutor_flow_bank";
const PORT = Number(process.env.BANK_E2E_PORT ?? "3109");
const BASE = `http://127.0.0.1:${PORT}`;
if (!/^tutor_flow_(bank|theory)[a-z0-9_]*$/.test(DB_NAME)) throw new Error("BANK_E2E_DATABASE: допускаются только synthetic-имена tutor_flow_bank* / tutor_flow_theory*");
if (!Number.isInteger(PORT) || PORT === 3108 || PORT === 5183 || PORT === 56032) throw new Error("BANK_E2E_PORT: запрещённый порт основного стенда");
const dbUrl = new URL(ADMIN_URL);
dbUrl.pathname = `/${DB_NAME}`;
const DB_URL = dbUrl.toString();
const backendLog = path.join(ROOT, ".tmp", "stage57-backend.log");

let passed = 0;
const failures = [];
const skipped = [];
function short(v) {
  let s;
  try { s = JSON.stringify(v); } catch { s = String(v); }
  if (s === undefined) s = "undefined";
  return s.length > 600 ? s.slice(0, 600) + "…" : s;
}
function ok(cond, msg) {
  if (cond) { passed++; console.log(`  ok  ${msg}`); } else { failures.push(msg); console.error(`FAIL  ${msg}`); }
  return Boolean(cond);
}
function firstDiff(a, b, path = "$") {
  if (a === b) return null;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return `${path}: actual=${short(a)} expected=${short(b)}`;
  if (Array.isArray(a) !== Array.isArray(b)) return `${path}: array/object mismatch`;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!(k in a)) return `${path}.${k}: отсутствует в actual`;
    if (!(k in b)) return `${path}.${k}: отсутствует в expected`;
    const d = firstDiff(a[k], b[k], `${path}.${k}`);
    if (d) return d;
  }
  return null;
}
function eq(actual, expected, msg) {
  let same = true;
  try { assert.deepEqual(actual, expected); } catch { same = false; }
  if (same) { passed++; console.log(`  ok  ${msg}`); } else { failures.push(msg); console.error(`FAIL  ${msg}\n        diff:     ${firstDiff(actual, expected)}\n        expected: ${short(expected)}\n        actual:   ${short(actual)}`); }
  return same;
}
function section(name) { console.log(`\n== ${name} ==`); }
function skip(name, why) { skipped.push(`${name}: ${why}`); console.log(`  skip ${name} — ${why}`); }

async function req(method, urlPath, { cookie, body, key, raw } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined || raw !== undefined) headers["Content-Type"] = "application/json";
  if (key) headers["x-idempotency-key"] = key;
  const res = await fetch(BASE + urlPath, { method, headers, body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  const sc = res.headers.getSetCookie?.()[0] ?? res.headers.get("set-cookie");
  return { status: res.status, body: data, cookie: sc ? sc.split(";")[0] : null };
}
async function api(method, urlPath, opts, expStatus, label, expCode) {
  const r = await req(method, urlPath, opts);
  if (r.status !== expStatus) console.error(`        ответ сервера: ${short(r.body)}`);
  eq(r.status, expStatus, `${label} → HTTP ${expStatus}`);
  if (expCode) eq(r.body?.error?.code, expCode, `${label} → код ${expCode}`);
  return r;
}
function keysDeep(v, out = []) {
  if (Array.isArray(v)) for (const x of v) keysDeep(x, out);
  else if (v && typeof v === "object") for (const [k, val] of Object.entries(v)) { out.push(k); keysDeep(val, out); }
  return out;
}
function assertNoAnswerKeys(obj, label) {
  const keys = new Set(keysDeep(obj));
  for (const k of ["isCorrect", "correctOptionId", "explanation", "copiedFromBankQuestionId", "copiedFromBankRevision"]) ok(!keys.has(k), `${label}: в JSON ученика нет ключа «${k}»`);
}

function runCli(args, env) {
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ["--import", "tsx", ...args], { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (out += d));
    c.on("error", reject);
    c.on("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(`CLI ${args[0]} завершился с кодом ${code}: ${out.slice(-1200)}`))));
  });
}
function portFree(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: "127.0.0.1", port });
    s.setTimeout(1000);
    s.once("connect", () => { s.destroy(); resolve(false); });
    s.once("timeout", () => { s.destroy(); resolve(true); });
    s.once("error", () => resolve(true));
  });
}
async function waitHttp(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(url); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

const pool = new pg.Pool({ connectionString: DB_URL, max: 5 });
let adminPool = null;
let serverChild = null;
let logFd = null;
let teacherA, teacherB, s1, s2, userAId;
const T = (cid, nid) => `/api/v1/courses/${cid}/nodes/${nid}/theory`;
const S = (cid, nid) => `/api/v1/me/courses/${cid}/nodes/${nid}/theory`;
const startNode = (cid, nid) => `/api/v1/me/courses/${cid}/nodes/${nid}/start`;
const answerUrl = (cid, nid, aid) => `${S(cid, nid)}/attempts/${aid}/answers`;
const BANK = "/api/v1/question-bank";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Проверка DTO вопроса материала, скопированного из банка. */
function checkBankCopy(q, bank, label, expRev) {
  ok(UUID_RE.test(q.id) && q.id !== bank.id, `${label}: собственный id вопроса материала (не id банка)`);
  eq(q.prompt, bank.prompt, `${label}: prompt скопирован из банка`);
  eq(q.explanation, bank.explanation, `${label}: explanation скопировано из банка`);
  eq(q.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect })), bank.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect })), `${label}: варианты (текст, порядок, правильность) совпадают с банком`);
  eq(q.correctOptionId, q.options.find((o) => o.isCorrect).id, `${label}: correctOptionId указывает на собственный правильный вариант материала`);
  ok(q.options.every((o) => !bank.options.some((b) => b.id === o.id)), `${label}: id вариантов материала не совпадают с id вариантов банка`);
  eq(q.copiedFromBankQuestionId, bank.id, `${label}: provenance copiedFromBankQuestionId = id исходного вопроса банка`);
  eq(q.copiedFromBankRevision, expRev, `${label}: provenance copiedFromBankRevision = ${expRev} (ревизия банка на момент копирования)`);
  eq(Object.keys(q).sort(), ["copiedFromBankQuestionId", "copiedFromBankRevision", "correctOptionId", "explanation", "id", "options", "position", "prompt"], `${label}: набор полей вопроса материала`);
}

async function main() {
  section("Подготовка: свежая synthetic БД, миграции 001–024, bootstrap преподавателей, свой backend");
  adminPool = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
  await adminPool.query(`DROP DATABASE IF EXISTS "${DB_NAME}" WITH (FORCE)`);
  await adminPool.query(`CREATE DATABASE "${DB_NAME}"`);
  console.log(`  synthetic DB: ${DB_NAME} (создана заново)`);
  await runCli(["backend/src/db/migrate.ts"], { DATABASE_URL: DB_URL });
  const mig = (await pool.query("SELECT version FROM schema_migrations ORDER BY version")).rows.map((r) => r.version);
  eq(mig.length, 24, "применено 24 миграции (001–024)");
  ok(mig[0].startsWith("001_") && mig[mig.length - 1] === "024_question_bank.sql", "последняя применённая миграция — 024_question_bank.sql");
  ok(mig.includes("023_learning_theory.sql"), "миграция 023 (теория) применена перед 024");
  ok(await portFree(PORT), `порт ${PORT} свободен до запуска собственного backend (чужие процессы не перехватываются)`);
  if (!(await portFree(PORT))) throw new Error(`порт ${PORT} занят другим процессом — остановите его или задайте BANK_E2E_PORT`);
  const suffix = randomUUID().slice(0, 8);
  const credA = { email: `stage57.a.${suffix}@example.test`, password: `S57-A-${randomUUID()}-Pass!9` };
  const credB = { email: `stage57.b.${suffix}@example.test`, password: `S57-B-${randomUUID()}-Pass!9` };
  await runCli(["backend/src/cli/bootstrapTeacher.ts"], { DATABASE_URL: DB_URL, BOOTSTRAP_TEACHER_EMAIL: credA.email, BOOTSTRAP_TEACHER_PASSWORD: credA.password });
  await runCli(["backend/src/cli/bootstrapTeacher.ts"], { DATABASE_URL: DB_URL, BOOTSTRAP_TEACHER_EMAIL: credB.email, BOOTSTRAP_TEACHER_PASSWORD: credB.password });
  ok(true, "два преподавателя созданы через bootstrap CLI (секреты не печатаются)");
  fs.mkdirSync(path.dirname(backendLog), { recursive: true });
  logFd = fs.openSync(backendLog, "w");
  serverChild = spawn(process.execPath, ["--import", "tsx", "backend/src/server.ts"], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: DB_URL, PORT: String(PORT), NODE_ENV: "test", BOOTSTRAP_TEACHER_EMAIL: "", BOOTSTRAP_TEACHER_PASSWORD: "" },
    stdio: ["ignore", logFd, logFd],
    windowsHide: true,
  });
  serverChild.once("exit", (code) => { if (code !== 0 && code !== null) console.error(`  внимание: backend завершился с кодом ${code}`); });
  const up = await waitHttp(`${BASE}/healthz`, 30000);
  ok(up, `собственный backend поднялся на ${BASE} (/healthz 200)`);
  if (!up) throw new Error(`backend не поднялся; см. ${backendLog}`);

  teacherA = (await api("POST", "/api/v1/auth/login", { body: { email: credA.email, password: credA.password } }, 200, "вход преподавателя A")).cookie;
  teacherB = (await api("POST", "/api/v1/auth/login", { body: { email: credB.email, password: credB.password } }, 200, "вход преподавателя B")).cookie;
  ok(Boolean(teacherA) && Boolean(teacherB), "сессионные cookie преподавателей получены");
  userAId = (await pool.query("SELECT id FROM users WHERE email=$1", [credA.email])).rows[0].id;
  ok(UUID_RE.test(userAId), "id пользователя-преподавателя A получен из БД для прямых SQL-проверок");

  async function createCourse(teacher, title) {
    const r = await api("POST", "/api/v1/courses", { cookie: teacher, key: `s57-c-${randomUUID()}`, body: { title, description: "Stage57 synthetic" } }, 201, `создан курс «${title}»`);
    return r.body.course;
  }
  async function createNode(teacher, courseId, title, position, prereq = []) {
    const r = await api("POST", `/api/v1/courses/${courseId}/nodes`, { cookie: teacher, key: `s57-node-${randomUUID()}`, body: { title, kind: "lesson", position, requiredLevel: 1, prerequisiteNodeIds: prereq } }, 201, `создан узел «${title}»`);
    return r.body.node;
  }
  const course1 = await createCourse(teacherA, `Stage57 курс 1 ${suffix}`);
  const course2 = await createCourse(teacherA, `Stage57 курс 2 ${suffix}`);
  const courseB = await createCourse(teacherB, `Stage57 курс B ${suffix}`);
  const n1 = await createNode(teacherA, course1.id, "Курс 1 / урок 1", 1);
  const n2 = await createNode(teacherA, course1.id, "Курс 1 / урок 2", 2, [n1.id]);
  const n3 = await createNode(teacherA, course1.id, "Курс 1 / урок 3", 3, [n1.id]);
  const k1 = await createNode(teacherA, course2.id, "Курс 2 / урок 1", 1);
  const k2 = await createNode(teacherA, course2.id, "Курс 2 / урок 2", 2, [k1.id]);
  const k3 = await createNode(teacherA, course2.id, "Курс 2 / урок 3", 3, [k1.id]);
  const bn1 = await createNode(teacherB, courseB.id, "Курс B / урок 1", 1);
  ok(Boolean(course1.id && course2.id && n1.id && n2.id && n3.id && k1.id && k2.id && k3.id && bn1.id), "курсы и узлы для материалов созданы");

  async function createStudent(teacher, name, password) {
    const email = `stage57.${suffix}.${randomUUID().slice(0, 6)}@example.test`;
    const r = await api("POST", "/api/v1/students", { cookie: teacher, body: { name: `${name} ${suffix}`, contacts: "@s57", defaultHourlyRate: 1000, invitationEmail: email } }, 201, `создан ученик ${name}`);
    const token = new URL("http://x" + r.body.invitation.path).searchParams.get("token");
    const join = await api("POST", "/api/v1/auth/accept-invite", { body: { token, password } }, 200, `ученик ${name} принял приглашение`);
    return { id: r.body.student.id, cookie: join.cookie, name: r.body.student.name };
  }
  s1 = await createStudent(teacherA, "Ученик Банка", `S57-S1-${randomUUID()}-Pass!1`);
  ok(Boolean(s1.cookie && s1.id), "ученик s1 преподавателя A создан и вошёл");
  s2 = await createStudent(teacherA, "Ученик Банка 2", `S57-S2-${randomUUID()}-Pass!1`);
  ok(Boolean(s2.cookie && s2.id), "ученик s2 преподавателя A создан и вошёл (у студента может быть только один активный курс, поэтому курс 2 назначен s2)");
  ok(s2.id !== s1.id, "s2 — отдельный профиль ученика");

  async function assign(teacher, courseId, studentId, label) {
    const details = (await api("GET", `/api/v1/courses/${courseId}`, { cookie: teacher }, 200, "курс прочитан для назначения")).body;
    await api("PUT", `/api/v1/courses/${courseId}/students/${studentId}`, { cookie: teacher, body: { expectedRevision: (details.course ?? details).revision } }, 200, label);
  }
  await assign(teacherA, course1.id, s1.id, "s1 назначен курс 1");
  await assign(teacherA, course2.id, s2.id, "s2 назначен курс 2");

  // =========================================================== A. доступ к банку
  section("A. Доступ к банку: аноним 401, ученик 403, только преподаватель");
  for (const [method, p, body, label] of [
    ["GET", BANK, undefined, "аноним GET /question-bank"],
    ["POST", BANK, { prompt: "x", options: [{ text: "a", isCorrect: true }, { text: "b" }] }, "аноним POST /question-bank"],
    ["GET", `${BANK}/${randomUUID()}`, undefined, "аноним GET /question-bank/:id"],
    ["PUT", `${BANK}/${randomUUID()}`, { prompt: "x", options: [{ text: "a", isCorrect: true }, { text: "b" }], expectedRevision: 1 }, "аноним PUT /question-bank/:id"],
  ]) await api(method, p, { body }, 401, label, "UNAUTHENTICATED");
  for (const [method, p, body, label] of [
    ["GET", BANK, undefined, "ученик GET /question-bank"],
    ["GET", `${BANK}?query=столица`, undefined, "ученик GET /question-bank?query"],
    ["POST", BANK, { prompt: "x", options: [{ text: "a", isCorrect: true }, { text: "b" }] }, "ученик POST /question-bank"],
    ["GET", `${BANK}/${randomUUID()}`, undefined, "ученик GET /question-bank/:id"],
    ["PUT", `${BANK}/${randomUUID()}`, { prompt: "x", options: [{ text: "a", isCorrect: true }, { text: "b" }], expectedRevision: 1 }, "ученик PUT /question-bank/:id"],
  ]) await api(method, p, { cookie: s1.cookie, body }, 403, label, "FORBIDDEN");
  let r = await api("GET", BANK, { cookie: teacherA }, 200, "преподаватель A GET свежего банка");
  eq(r.body, { items: [], total: 0, query: "" }, "свежий банк пуст: {items: [], total: 0, query: \"\"}");
  await api("PUT", BANK, { cookie: teacherA, body: {} }, 405, "PUT на коллекцию банка → 405", "METHOD_NOT_ALLOWED");
  await api("DELETE", BANK, { cookie: teacherA }, 405, "DELETE коллекции банка → 405 (удаление не реализовано)", "METHOD_NOT_ALLOWED");

  // =========================================================== B. CRUD + валидация
  section("B. Банк преподавателя A: создание, валидация, список, поиск, ревизии");
  const bankCreate = (body, label, status = 201, code, cookie = teacherA) => api("POST", BANK, { cookie, body }, status, label, code);
  const bankUpdate = (id, body, label, status, code, cookie = teacherA) => api("PUT", `${BANK}/${id}`, { cookie, body }, status, label, code);
  const twoOpts = [{ text: "Верно", isCorrect: true }, { text: "Неверно" }];

  await bankCreate({}, "пустое тело → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "   ", explanation: "", options: twoOpts }, "prompt из пробелов → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "", options: twoOpts }, "пустой prompt → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "а".repeat(2001), options: twoOpts }, "prompt 2001 символ → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x".repeat(2000) + " ", options: twoOpts }, "prompt 2001 (2000 + пробел) → 400 (лимит до trim)", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "Вопрос\u0000с нулём", options: twoOpts }, "prompt с управляющим символом → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ options: twoOpts }, "нет prompt → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", options: [{ text: "только один", isCorrect: true }] }, "1 вариант → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", options: Array.from({ length: 7 }, (_, i) => ({ text: `в${i + 1}`, isCorrect: i === 0 })) }, "7 вариантов → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", options: [{ text: "a" }, { text: "b" }] }, "0 правильных → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", options: [{ text: "a", isCorrect: true }, { text: "b", isCorrect: true }] }, "2 правильных → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", options: [{ text: "a", isCorrect: false }, { text: "b", isCorrect: false }] }, "isCorrect:false у всех → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", options: [{ text: "", isCorrect: true }, { text: "b" }] }, "пустой текст варианта → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", options: [{ text: "   ", isCorrect: true }, { text: "b" }] }, "вариант из пробелов → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", options: [{ text: "я".repeat(1001), isCorrect: true }, { text: "b" }] }, "текст варианта 1001 символ → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", options: "нет" }, "options не массив → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", options: [{ text: "a", isCorrect: true, extra: 1 }, { text: "b" }] }, "лишнее поле в варианте → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", options: [{ text: "a", isCorrect: "true" }, { text: "b" }] }, "isCorrect строкой → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", explanation: "э".repeat(5001), options: twoOpts }, "объяснение 5001 символ → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", explanation: 123, options: twoOpts }, "объяснение числом → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", options: twoOpts, owner: "другой" }, "лишнее поле верхнего уровня → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ bankQuestionId: randomUUID() }, "создание только с bankQuestionId → 400", 400, "VALIDATION_ERROR");
  await bankCreate({ prompt: "x", options: twoOpts, isCorrect: true }, "лишнее поле isCorrect → 400", 400, "VALIDATION_ERROR");
  r = await req("GET", BANK, { cookie: teacherA });
  eq(r.body.total, 0, "после всех отклонённых create банк A пуст");

  r = await bankCreate({
    prompt: "  Столица Франции?\r\n",
    explanation: "  Париж — столица Франции.\r\n",
    options: [{ text: " Париж ", isCorrect: true }, { text: "Лион" }, { text: "Марсель" }],
  }, "POST q1 (текст с пробелами/CRLF нормализуется)");
  const q1 = r.body.question;
  eq(q1.id, q1.id.toLowerCase(), "id вопроса в нижнем регистре UUID");
  eq(Object.keys(q1).sort(), ["correctOptionId", "createdAt", "explanation", "id", "options", "position", "prompt", "revision", "updatedAt"], "DTO вопроса банка: точный набор полей");
  eq(q1.prompt, "Столица Франции?", "prompt: trim и CRLF→LF");
  eq(q1.explanation, "Париж — столица Франции.", "explanation: trim и CRLF→LF");
  eq(q1.options.map((o) => ({ position: o.position, text: o.text, isCorrect: o.isCorrect })), [{ position: 1, text: "Париж", isCorrect: true }, { position: 2, text: "Лион", isCorrect: false }, { position: 3, text: "Марсель", isCorrect: false }], "варианты q1: позиции 1..3, тексты нормализованы, isCorrect — boolean");
  eq(q1.options.map((o) => Object.keys(o).sort()), Array(3).fill(["id", "isCorrect", "position", "text"]), "DTO варианта банка: {id, position, text, isCorrect}");
  eq(q1.correctOptionId, q1.options[0].id, "correctOptionId q1 = правильный вариант");
  eq([q1.position, q1.revision], [1, 1], "q1: position=1, revision=1");
  ok(typeof q1.createdAt === "string" && !Number.isNaN(Date.parse(q1.createdAt)) && typeof q1.updatedAt === "string" && !Number.isNaN(Date.parse(q1.updatedAt)), "q1: createdAt/updatedAt — ISO-строки");
  eq((await pool.query("SELECT teacher_id FROM question_bank_questions WHERE id=$1", [q1.id])).rows[0].teacher_id, userAId, "в БД владелец q1 — преподаватель A (teacher_id = users.id)");

  r = await bankCreate({ prompt: "Сколько будет 2 × 2?", explanation: "Дважды два — четыре.", options: [{ text: "3" }, { text: "4", isCorrect: true }, { text: "5" }] }, "POST q2");
  const q2 = r.body.question;
  eq([q2.position, q2.revision], [2, 1], "q2: position=2, revision=1");
  eq(q2.correctOptionId, q2.options[1].id, "q2: правильный вариант — второй");
  eq([q2.options[0].isCorrect, q2.options[1].isCorrect, q2.options[2].isCorrect], [false, true, false], "q2: isCorrect ровно у одного варианта");

  r = await bankCreate({ prompt: "Какой газ преобладает в атмосфере Земли?", explanation: "Азот занимает около 78 %.", options: [{ text: "Кислород" }, { text: "Азот", isCorrect: true }, { text: "Аргон" }, { text: "Углекислый газ" }] }, "POST q3");
  const q3 = r.body.question;
  eq([q3.position, q3.revision], [3, 1], "q3: position=3, revision=1");
  ok(q1.id !== q2.id && q2.id !== q3.id && q1.id !== q3.id, "у вопросов банка разные id");

  r = await api("GET", BANK, { cookie: teacherA }, 200, "GET списка банка A");
  eq(r.body.total, 3, "list: total=3");
  eq(r.body.query, "", "list без query: query=\"\"");
  eq(r.body.items.map((q) => q.id), [q1.id, q2.id, q3.id], "list: порядок position ASC (q1, q2, q3)");
  eq(r.body.items[0], q1, "элемент списка deepEqual ответу create q1");
  eq(r.body.items[1], q2, "элемент списка deepEqual ответу create q2");
  eq(r.body.items[2], q3, "элемент списка deepEqual ответу create q3");

  r = await api("GET", `${BANK}/${q1.id}`, { cookie: teacherA }, 200, "GET q1 по id");
  eq(r.body, { question: q1 }, "GET one: {question} = q1");
  r = await api("GET", `${BANK}/${q1.id.toUpperCase()}`, { cookie: teacherA }, 200, "GET q1 по id в верхнем регистре");
  eq(r.body.question.id, q1.id, "UUID в пути нормализуется к нижнему регистру");
  await api("GET", `${BANK}/${randomUUID()}`, { cookie: teacherA }, 404, "GET несуществующего вопроса → 404", "BANK_QUESTION_NOT_FOUND");
  await api("GET", `${BANK}/not-a-uuid`, { cookie: teacherA }, 404, "GET с невалидным UUID → 404", "NOT_FOUND");
  await api("GET", `${BANK}/${q1.id}/options`, { cookie: teacherA }, 404, "неизвестный подмаршрут банка → 404", "NOT_FOUND");
  await api("PATCH", `${BANK}/${q1.id}`, { cookie: teacherA, body: { prompt: "x" } }, 405, "PATCH вопроса банка → 405", "METHOD_NOT_ALLOWED");
  await api("DELETE", `${BANK}/${q1.id}`, { cookie: teacherA }, 405, "DELETE вопроса банка → 405 (delete endpoint намеренно отсутствует)", "METHOD_NOT_ALLOWED");
  r = await req("GET", `${BANK}/${q1.id}`, { cookie: teacherA });
  eq(r.body.question, q1, "после PATCH/DELETE q1 не изменился");

  // ---- поиск
  section("B2. Поиск по банку A: регистронезависимо, по prompt/вариантам/explanation, пустой запрос — все");
  async function search(teacher, query, label, expIds, expStatus = 200, expCode) {
    const res = await api("GET", `${BANK}?query=${encodeURIComponent(query)}`, { cookie: teacher }, expStatus, label, expCode);
    if (expStatus === 200 && expIds) {
      eq(res.body.items.map((q) => q.id), expIds, `${label}: найдены ожидаемые вопросы в порядке position`);
      eq(res.body.total, expIds.length, `${label}: total=${expIds.length}`);
      eq(res.body.query, query.trim(), `${label}: query в ответе = trim(запроса)`);
    }
    return res;
  }
  await search(teacherA, "", "пустой query — все вопросы", [q1.id, q2.id, q3.id]);
  await search(teacherA, "   ", "query из пробелов — все вопросы", [q1.id, q2.id, q3.id]);
  await search(teacherA, "столица", "поиск по prompt (нижний регистр)", [q1.id]);
  await search(teacherA, "СТОЛИЦА", "поиск по prompt (верхний регистр)", [q1.id]);
  await search(teacherA, "фРАНЦии", "поиск по prompt (смешанный регистр)", [q1.id]);
  await search(teacherA, "париж", "поиск по тексту варианта", [q1.id]);
  await search(teacherA, "ПАРИЖ", "поиск по тексту варианта (верхний регистр)", [q1.id]);
  await search(teacherA, "дважды", "поиск по explanation", [q2.id]);
  await search(teacherA, "АТМОСФЕРЕ", "поиск по prompt q3 (верхний регистр)", [q3.id]);
  await search(teacherA, "  столица  ", "query обрезается по краям", [q1.id]);
  await search(teacherA, "т", "поиск по одной букве в нескольких вопросах: порядок position сохранён", [q1.id, q2.id, q3.id]);
  await search(teacherA, "азот", "совпадение в варианте и explanation q3 даёт один результат (без дублей)", [q3.id]);
  await search(teacherA, "%", "символ % ищется буквально, не как шаблон: совпадает только q3, где в explanation есть «78 %»", [q3.id]);
  await search(teacherA, "_", "символ _ (нет ни в одном вопросе) ищется буквально, не как шаблон", []);
  await search(teacherA, "' OR 1=1 --", "SQL-подобная строка ищется буквально", []);
  await search(teacherA, "нет такого слова", "нет совпадений → пустой список", []);
  await search(teacherA, "а".repeat(201), "query 201 символ → 400", null, 400, "VALIDATION_ERROR");
  await search(teacherA, "а".repeat(200), "query ровно 200 символов принимается", []);
  r = await req("GET", `${BANK}?query=${"%D0%B0".repeat(201)}`, { cookie: teacherA });
  eq(r.status, 400, "декодированный query 201 символ (через URL) → 400");
  r = await req("GET", `${BANK}?unknown=1`, { cookie: teacherA });
  eq([r.status, r.body.total], [200, 3], "неизвестный query-параметр игнорируется: 200 и все вопросы");

  // ---- update + ревизии
  section("B3. PUT вопроса банка: ревизии, VERSION_CONFLICT, валидность при обновлении");
  const q1v2Body = { prompt: "Столица Германии?", explanation: "Берлин — столица Германии.", options: [{ text: "Берлин", isCorrect: true }, { text: "Гамбург" }, { text: "Мюнхен" }], expectedRevision: 1 };
  await bankUpdate(q1.id, { ...q1v2Body, expectedRevision: undefined }, "PUT q1 без expectedRevision → 400", 400, "VALIDATION_ERROR");
  await bankUpdate(q1.id, { ...q1v2Body, expectedRevision: 0 }, "PUT q1 с expectedRevision 0 → 400", 400, "VALIDATION_ERROR");
  await bankUpdate(q1.id, { ...q1v2Body, expectedRevision: "1" }, "PUT q1 с expectedRevision строкой → 400", 400, "VALIDATION_ERROR");
  await bankUpdate(q1.id, { ...q1v2Body, expectedRevision: 1.5 }, "PUT q1 с дробным expectedRevision → 400", 400, "VALIDATION_ERROR");
  await bankUpdate(q1.id, { expectedRevision: 1 }, "PUT q1 только с expectedRevision (нет полей) → 400", 400, "VALIDATION_ERROR");
  await bankUpdate(q1.id, { ...q1v2Body, extra: 1 }, "PUT q1 с лишним полем → 400", 400, "VALIDATION_ERROR");
  await bankUpdate(randomUUID(), q1v2Body, "PUT несуществующего вопроса → 404", 404, "BANK_QUESTION_NOT_FOUND");
  await bankUpdate("not-a-uuid", q1v2Body, "PUT с невалидным UUID → 404", 404, "NOT_FOUND");
  r = await api("GET", `${BANK}/${q1.id}`, { cookie: teacherA }, 200, "GET q1 после отклонённых PUT");
  eq(r.body.question, q1, "отклонённые PUT не изменили q1 (revision 1)");

  r = await bankUpdate(q1.id, q1v2Body, "PUT q1 rev 1 → 2 (новый prompt, объяснение, варианты)", 200);
  const q1v2 = r.body.question;
  eq(q1v2.id, q1.id, "PUT q1: id не изменился");
  eq(q1v2.revision, 2, "PUT q1: revision=2");
  eq([q1v2.position, q1v2.prompt, q1v2.explanation], [1, "Столица Германии?", "Берлин — столица Германии."], "PUT q1: position сохранён, prompt/explanation обновлены");
  eq([q1v2.options.map((o) => [o.text, o.isCorrect]), q1v2.correctOptionId], [[["Берлин", true], ["Гамбург", false], ["Мюнхен", false]], q1v2.options[0].id], "PUT q1: новые варианты, правильный — «Берлин» (тот же индекс, но новый id)");
  ok(q1v2.options.every((o) => !q1.options.some((old) => old.id === o.id)), "PUT q1: у вариантов новые id (старые строки заменены)");
  ok(q1v2.options.every((o) => !q1.options.some((old) => old.id === o.id)) && q1v2.correctOptionId !== q1.correctOptionId, "PUT q1: correctOptionId — новый id");
  eq(q1v2.createdAt, q1.createdAt, "PUT q1: createdAt не изменился");
  ok(Date.parse(q1v2.updatedAt) >= Date.parse(q1.updatedAt), "PUT q1: updatedAt не стал раньше");
  r = await api("GET", `${BANK}/${q1.id}`, { cookie: teacherA }, 200, "GET q1 после обновления");
  eq(r.body.question, q1v2, "GET q1 = q1v2 (revision 2)");
  r = await api("GET", BANK, { cookie: teacherA }, 200, "GET списка после обновления q1");
  eq(r.body.items[0], q1v2, "список отдаёт q1v2 первым");

  r = await bankUpdate(q1.id, q1v2Body, "повторный PUT q1 с устаревшим expectedRevision 1 → 409", 409, "VERSION_CONFLICT");
  ok(typeof r.body.error.message === "string" && r.body.error.message.length > 0, "VERSION_CONFLICT содержит сообщение");
  eq((await req("GET", `${BANK}/${q1.id}`, { cookie: teacherA })).body.question, q1v2, "после 409 q1 не изменился (revision 2)");
  await bankUpdate(q1.id, { prompt: "Сломать", explanation: "", options: [{ text: "a", isCorrect: true }, { text: "b", isCorrect: true }], expectedRevision: 2 }, "PUT q1 с актуальной ревизией, но 2 правильных → 400", 400, "VALIDATION_ERROR");
  await bankUpdate(q1.id, { prompt: "Сломать", explanation: "", options: [{ text: "a", isCorrect: true }], expectedRevision: 2 }, "PUT q1 с актуальной ревизией, но 1 вариант → 400", 400, "VALIDATION_ERROR");
  await bankUpdate(q1.id, { prompt: "   ", explanation: "", options: twoOpts, expectedRevision: 2 }, "PUT q1 с актуальной ревизией, но пустым prompt → 400", 400, "VALIDATION_ERROR");
  eq((await req("GET", `${BANK}/${q1.id}`, { cookie: teacherA })).body.question, q1v2, "отклонённые PUT с expectedRevision 2 не изменили q1 и не изменили его ревизию");
  await bankUpdate(q3.id, { prompt: "x", explanation: "", options: twoOpts, expectedRevision: 5 }, "PUT q3 с неверной ревизией 5 → 409", 409, "VERSION_CONFLICT");
  eq((await req("GET", `${BANK}/${q3.id}`, { cookie: teacherA })).body.question, q3, "после 409 q3 не изменился");
  await search(teacherA, "германии", "поиск видит новую версию q1", [q1.id]);
  await search(teacherA, "франции", "поиск больше не находит старую версию q1", []);
  await search(teacherA, "париж", "старый текст варианта q1 больше не находится", []);
  await search(teacherA, "КИСЛОРОД", "поиск по варианту q3 «Кислород»", [q3.id]);

  // ---- изоляция преподавателей
  section("C. Изоляция: преподаватель B не видит, не читает, не редактирует и не использует банк A");
  r = await api("GET", BANK, { cookie: teacherB }, 200, "GET банка преподавателем B");
  eq(r.body, { items: [], total: 0, query: "" }, "банк B пуст — вопросов A не видно");
  r = await api("GET", `${BANK}?query=${encodeURIComponent("столица")}`, { cookie: teacherB }, 200, "поиск B по слову из банка A");
  eq([r.body.items, r.body.total, r.body.query], [[], 0, "столица"], "поиск B не находит вопросы A");
  await api("GET", `${BANK}/${q1.id}`, { cookie: teacherB }, 404, "B GET вопроса A → 404", "BANK_QUESTION_NOT_FOUND");
  await api("GET", `${BANK}/${q1.id.toUpperCase()}`, { cookie: teacherB }, 404, "B GET вопроса A (другой регистр) → 404", "BANK_QUESTION_NOT_FOUND");
  await bankUpdate(q1.id, { ...q1v2Body, prompt: "Взлом из банка B", expectedRevision: 2 }, "B PUT вопроса A → 404", 404, "BANK_QUESTION_NOT_FOUND", teacherB);
  eq((await req("GET", `${BANK}/${q1.id}`, { cookie: teacherA })).body.question, q1v2, "после попытки B вопрос A не изменился");
  r = await req("GET", BANK, { cookie: teacherA });
  eq(r.body.items.map((q) => q.id), [q1.id, q2.id, q3.id], "банк A не изменился после попыток B");

  // собственные вопросы B, включая граничные длины
  const pBlong = "Граница " + "ж".repeat(2000 - "Граница ".length);
  eq(pBlong.length, 2000, "подготовлен prompt ровно 2000 символов");
  const qB1Body = {
    prompt: pBlong,
    explanation: "Э".repeat(5000),
    options: [{ text: "о".repeat(1000), isCorrect: true }, { text: "второй" }, { text: "третий" }, { text: "четвёртый" }, { text: "пятый" }, { text: "шестой" }],
  };
  r = await bankCreate(qB1Body, "B POST qB1: граничные длины (prompt 2000, explanation 5000, вариант 1000, 6 вариантов)", 201, undefined, teacherB);
  const qB1 = r.body.question;
  eq([qB1.position, qB1.revision, qB1.prompt.length, qB1.explanation.length, qB1.options.length, qB1.options[0].text.length], [1, 1, 2000, 5000, 6, 1000], "qB1: position=1, revision=1, длины 2000/5000/1000, вариантов 6");
  eq(qB1.options.filter((o) => o.isCorrect).map((o) => o.position), [1], "qB1: ровно один правильный (position 1)");
  r = await bankCreate({ prompt: "Вопрос преподавателя B", explanation: "Только банк B.", options: [{ text: "Один", isCorrect: true }, { text: "Два" }] }, "B POST qB2", 201, undefined, teacherB);
  const qB2 = r.body.question;
  eq([qB2.position, qB2.revision], [2, 1], "qB2: position=2 (собственная нумерация банка B), revision=1");
  r = await api("GET", BANK, { cookie: teacherB }, 200, "GET банка B после создания своих вопросов");
  eq(r.body.items.map((q) => q.id), [qB1.id, qB2.id], "B видит только свои вопросы [qB1, qB2]");
  eq(r.body.total, 2, "B: total=2");
  await search(teacherB, "преподавателя", "B: поиск по своему prompt", [qB2.id]);
  await search(teacherB, "Граница", "B: поиск по своему длинному prompt", [qB1.id]);
  await search(teacherB, "германии", "B: поиск по словам банка A ничего не находит", []);
  await search(teacherB, "Азот", "B: поиск по варианту q3 из банка A ничего не находит", []);
  r = await api("GET", BANK, { cookie: teacherA }, 200, "GET банка A после создания вопросов B");
  eq(r.body.items.map((q) => q.id), [q1.id, q2.id, q3.id], "A не видит вопросы B: только [q1, q2, q3]");
  eq(r.body.total, 3, "A: total=3");
  await api("GET", `${BANK}/${qB1.id}`, { cookie: teacherA }, 404, "A GET вопроса B → 404", "BANK_QUESTION_NOT_FOUND");
  await api("GET", `${BANK}/${qB2.id}`, { cookie: teacherA }, 404, "A GET qB2 → 404", "BANK_QUESTION_NOT_FOUND");
  await bankUpdate(qB2.id, { prompt: "Взлом из банка A", explanation: "", options: [{ text: "Один", isCorrect: true }, { text: "Два" }], expectedRevision: 1 }, "A PUT вопроса B → 404", 404, "BANK_QUESTION_NOT_FOUND", teacherA);
  eq((await req("GET", `${BANK}/${qB2.id}`, { cookie: teacherB })).body.question, qB2, "после попытки A вопрос B не изменился");
  await search(teacherA, "преподавателя", "A: поиск по словам банка B ничего не находит", []);
  await search(teacherA, "Граница", "A: поиск по длинному prompt B ничего не находит", []);

  // =========================================================== C2. ограничения БД банка
  section("C2. Ограничения БД банка (024): 2–6 вариантов, ровно один правильный, непрерывные позиции, владелец");
  async function dbTx(ops) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      for (const [sql, params] of ops) await c.query(sql, params ?? []);
      await c.query("COMMIT");
      return { ok: true };
    } catch (e) {
      try { await c.query("ROLLBACK"); } catch {}
      return { ok: false, code: e.code, message: e.message };
    } finally { c.release(); }
  }
  async function dbReject(label, ops, codes) {
    const res = await dbTx(ops);
    codes = Array.isArray(codes) ? codes : [codes];
    ok(!res.ok && codes.includes(res.code), `${label}: БД отклонила (${res.ok ? "ошибки не было" : "SQLSTATE " + res.code + (codes.includes(res.code) ? "" : ", ожидался " + codes.join("/"))})`);
    return res;
  }
  const insBQ = (id, pos, prompt = "RAW вопрос банка") => ["INSERT INTO question_bank_questions (id, teacher_id, position, prompt) VALUES ($1,$2,$3,$4)", [id, userAId, pos, prompt]];
  const insBO = (qid, pos, text, isCorrect) => ["INSERT INTO question_bank_options (id, question_id, position, text, is_correct) VALUES ($1,$2,$3,$4,$5)", [randomUUID(), qid, pos, text, isCorrect]];
  const rawA = randomUUID();
  let res = await dbTx([insBQ(rawA, 500, "RAW допустимый вопрос банка"), insBO(rawA, 1, "а", false), insBO(rawA, 2, "б", true), insBO(rawA, 3, "в", false), insBO(rawA, 4, "г", false), insBO(rawA, 5, "д", false)]);
  ok(res.ok, "прямой SQL: корректный вопрос банка (5 вариантов, 1 правильный) вставляется");
  r = await api("GET", `${BANK}/${rawA}`, { cookie: teacherA }, 200, "API видит вопрос, вставленный прямым SQL");
  eq([r.body.question.options.length, r.body.question.options.filter((o) => o.isCorrect).length, r.body.question.revision], [5, 1, 1], "RAW-вопрос: 5 вариантов, 1 правильный, revision 1");
  eq((await pool.query("DELETE FROM question_bank_questions WHERE id=$1", [rawA])).rowCount, 1, "прямое удаление RAW-вопроса из банка");
  eq((await pool.query("SELECT count(*)::int AS c FROM question_bank_options WHERE question_id=$1", [rawA])).rows[0].c, 0, "варианты RAW-вопроса удалены каскадом ON DELETE CASCADE");
  await api("GET", `${BANK}/${rawA}`, { cookie: teacherA }, 404, "удалённый RAW-вопрос → 404", "BANK_QUESTION_NOT_FOUND");
  eq((await req("GET", BANK, { cookie: teacherA })).body.total, 3, "после удаления RAW-вопроса в банке A снова 3 вопроса");
  {
    { const q = randomUUID(); await dbReject("SQL: 0 вариантов у вопроса", [insBQ(q, 501)], "23514"); }
    { const q = randomUUID(); await dbReject("SQL: только 1 вариант", [insBQ(q, 501), insBO(q, 1, "единственный", true)], "23514"); }
    { const q = randomUUID(); await dbReject("SQL: 0 правильных вариантов", [insBQ(q, 501), insBO(q, 1, "а", false), insBO(q, 2, "б", false)], "23514"); }
    { const q = randomUUID(); await dbReject("SQL: 2 правильных варианта", [insBQ(q, 501), insBO(q, 1, "а", true), insBO(q, 2, "б", true)], ["23505", "23514"]); }
    { const q = randomUUID(); await dbReject("SQL: 7 вариантов (позиция 7 вне 1..6)", [insBQ(q, 501), insBO(q, 1, "а", true), insBO(q, 2, "б", false), insBO(q, 3, "в", false), insBO(q, 4, "г", false), insBO(q, 5, "д", false), insBO(q, 6, "е", false), insBO(q, 7, "ж", false)], "23514"); }
    { const q = randomUUID(); await dbReject("SQL: разрыв в позициях вариантов (1 и 3)", [insBQ(q, 501), insBO(q, 1, "а", true), insBO(q, 3, "б", false)], "23514"); }
    { const q = randomUUID(); await dbReject("SQL: пустой текст варианта", [insBQ(q, 501), insBO(q, 1, "   ", true), insBO(q, 2, "б", false)], "23514"); }
    { const q = randomUUID(); await dbReject("SQL: пустой prompt вопроса", [insBQ(q, 501, "   "), insBO(q, 1, "а", true), insBO(q, 2, "б", false)], "23514"); }
    { const q = randomUUID(); await dbReject("SQL: prompt длиннее 2000", [insBQ(q, 501, "ж".repeat(2001)), insBO(q, 1, "а", true), insBO(q, 2, "б", false)], "23514"); }
    { const q = randomUUID(); await dbReject("SQL: текст варианта длиннее 1000", [insBQ(q, 501), insBO(q, 1, "о".repeat(1001), true), insBO(q, 2, "б", false)], "23514"); }
    { const q = randomUUID(); await dbReject("SQL: explanation длиннее 5000", [["INSERT INTO question_bank_questions (id, teacher_id, position, prompt, explanation) VALUES ($1,$2,$3,$4,$5)", [q, userAId, 501, "RAW", "э".repeat(5001)]], insBO(q, 1, "а", true), insBO(q, 2, "б", false)], "23514"); }
    { const q = randomUUID(); await dbReject("SQL: два вопроса с одной position у одного преподавателя", [insBQ(randomUUID(), 502), insBQ(randomUUID(), 502), insBO(randomUUID(), 1, "а", true)], "23505"); }
    { const q = randomUUID(); await dbReject("SQL: вопрос банка без существующего владельца (FK users)", [["INSERT INTO question_bank_questions (id, teacher_id, position, prompt) VALUES ($1,$2,$3,$4)", [q, randomUUID(), 501, "RAW"]], insBO(q, 1, "а", true), insBO(q, 2, "б", false)], "23503"); }
  }
  eq((await req("GET", BANK, { cookie: teacherA })).body.items.map((q) => q.id), [q1.id, q2.id, q3.id], "после всех отклонённых SQL-вставок банк A не изменился: [q1, q2, q3]");

  // =========================================================== D. материалы
  section("D. Явное копирование из банка в материалы: PUT материала с {bankQuestionId}");
  const blocks = [{ id: "b1", type: "text", text: "Текст теории Stage57." }];
  const matBody = (questions, extra = {}) => ({ title: "Материал Stage57", blocks, questions, thresholdPercent: 60, ...extra });
  const bankSnapshotBefore = (await req("GET", BANK, { cookie: teacherA })).body;
  eq(bankSnapshotBefore.items.map((q) => [q.id, q.revision]), [[q1.id, 2], [q2.id, 1], [q3.id, 1]], "перед копированием: q1 rev 2, q2 rev 1, q3 rev 1");
  const bankDbRows = async (teacherId) => (await pool.query(`SELECT q.*, COALESCE((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.position, o.id) FROM question_bank_options o WHERE o.question_id=q.id), '[]'::jsonb) AS options FROM question_bank_questions q WHERE q.teacher_id=$1 ORDER BY q.position, q.created_at, q.id`, [teacherId])).rows;

  r = await api("PUT", T(course1.id, n1.id), { cookie: teacherA, body: matBody([{ bankQuestionId: q1.id }, { bankQuestionId: q2.id }], { title: "Материал 1 (курс 1)", expectedRevision: 0 }) }, 200, "PUT материала 1 курса 1: два вопроса из банка A (bankQuestionId)");
  const mat1 = r.body.material;
  eq([mat1.courseId, mat1.nodeId, mat1.title, mat1.revision], [course1.id, n1.id, "Материал 1 (курс 1)", 1], "материал 1: курс/узел/title/revision 1");
  eq([mat1.questionCount, mat1.maxScore, mat1.passScore, mat1.thresholdPercent], [2, 2, 2, 60], "материал 1: questionCount=2, maxScore=2, passScore=2, порог 60");
  eq(mat1.questions.map((q) => q.position), [1, 2], "материал 1: позиции вопросов 1..2 в порядке массива");
  checkBankCopy(mat1.questions[0], q1v2, "материал 1 / вопрос 1 (q1)", 2);
  checkBankCopy(mat1.questions[1], q2, "материал 1 / вопрос 2 (q2)", 1);
  ok(mat1.questions[0].id !== mat1.questions[1].id && mat1.questions.every((q) => q.id !== q1.id && q.id !== q2.id), "материал 1: собственные id вопросов, не равные id банка");
  eq((await req("GET", BANK, { cookie: teacherA })).body, bankSnapshotBefore, "копирование в материал 1 не изменило банк (items/ревизии/updatedAt прежние)");
  eq((await pool.query("SELECT c.teacher_id FROM learning_theory_questions q JOIN learning_theory_materials m ON m.id=q.material_id JOIN course_nodes cn ON cn.id=m.course_node_id JOIN courses c ON c.id=cn.course_id WHERE q.id=$1", [mat1.questions[0].id])).rows[0].teacher_id, userAId, "контроль: вопрос материала 1 принадлежит материалу преподавателя A");

  r = await api("PUT", T(course2.id, k1.id), { cookie: teacherA, body: matBody([{ bankQuestionId: q1.id }, { bankQuestionId: q2.id }], { title: "Материал 2 (курс 2)" }) }, 200, "PUT материала 2 курса 2: те же два вопроса из банка A");
  const mat2 = r.body.material;
  eq([mat2.courseId, mat2.nodeId, mat2.revision, mat2.questionCount, mat2.maxScore, mat2.passScore], [course2.id, k1.id, 1, 2, 2, 2], "материал 2: другой курс (курс 2), revision 1, questionCount=2, passScore=2");
  checkBankCopy(mat2.questions[0], q1v2, "материал 2 / вопрос 1 (q1)", 2);
  checkBankCopy(mat2.questions[1], q2, "материал 2 / вопрос 2 (q2)", 1);
  const idsM1 = new Set([...mat1.questions.flatMap((q) => [q.id, ...q.options.map((o) => o.id)])]);
  ok(mat2.questions.every((q) => !idsM1.has(q.id) && q.options.every((o) => !idsM1.has(o.id) && !bankSnapshotBefore.items.some((b) => b.options.some((bo) => bo.id === o.id)))), "материал 2 — независимая копия: ни один id вопроса/варианта не совпадает с материалом 1 и банком");
  eq((await req("GET", BANK, { cookie: teacherA })).body, bankSnapshotBefore, "копирование в материал 2 не изменило банк");

  const dbMat = async (nodeId) => (await pool.query(
    `SELECT q.id, q.position, q.prompt, q.explanation, q.source_bank_question_id, q.source_bank_revision,
            COALESCE((SELECT jsonb_agg(jsonb_build_object('id', o.id, 'position', o.position, 'text', o.text, 'isCorrect', o.is_correct) ORDER BY o.position, o.id) FROM learning_theory_options o WHERE o.question_id=q.id), '[]'::jsonb) AS options
       FROM learning_theory_questions q JOIN learning_theory_materials m ON m.id=q.material_id WHERE m.course_node_id=$1 ORDER BY q.position`, [nodeId])).rows;
  const dtoToDb = (q) => ({ id: q.id, position: q.position, prompt: q.prompt, explanation: q.explanation, source_bank_question_id: q.copiedFromBankQuestionId, source_bank_revision: q.copiedFromBankRevision, options: q.options.map((o) => ({ id: o.id, position: o.position, text: o.text, isCorrect: o.isCorrect })) });
  eq((await dbMat(n1.id)), mat1.questions.map(dtoToDb), "БД материала 1: собственные строки вопросов и вариантов + source_bank_question_id/source_bank_revision");
  eq((await dbMat(k1.id)), mat2.questions.map(dtoToDb), "БД материала 2: собственные строки вопросов и вариантов + provenance");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_options o JOIN learning_theory_questions q ON q.id=o.question_id JOIN learning_theory_materials m ON m.id=q.material_id WHERE m.course_node_id=$1", [n1.id])).rows[0].c, 6, "БД материала 1: 6 строк вариантов (3+3) — варианты скопированы, а не переиспользованы");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_options o JOIN learning_theory_questions q ON q.id=o.question_id JOIN learning_theory_materials m ON m.id=q.material_id WHERE m.course_node_id=$1", [k1.id])).rows[0].c, 6, "БД материала 2: 6 строк вариантов (3+3), отдельные от материала 1");

  // ---- смешанные материалы и количество вопросов 1..5
  section("D2. Материалы 3–4: смесь bank + manual, количества вопросов 3 и 5, ручные вопросы без provenance");
  const M1 = { prompt: "Ручной вопрос 1", explanation: "Объяснение 1", options: [{ text: "Да", isCorrect: true }, { text: "Нет" }] };
  const M2 = { prompt: "Ручной вопрос 2", options: [{ text: "А" }, { text: "Б", isCorrect: true }] };
  const M3 = { prompt: "Ручной вопрос 3", explanation: "Объяснение 3", options: [{ text: "1" }, { text: "2" }, { text: "3", isCorrect: true }] };
  const M4 = { prompt: "Ручной вопрос 4", explanation: "", options: [{ text: "X", isCorrect: true }, { text: "Y" }] };
  const M5 = { prompt: "Ручной вопрос 5", explanation: "Объяснение 5", options: [{ text: "P", isCorrect: true }, { text: "Q" }, { text: "R" }] };
  const manualShape = (m) => ({ prompt: m.prompt, explanation: m.explanation ?? "", options: m.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect === true })) });
  function checkManualCopy(q, m, label) {
    eq({ prompt: q.prompt, explanation: q.explanation, options: q.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect })) }, manualShape(m), `${label}: ручной вопрос сохранён как самостоятельная копия (prompt/explanation/варианты)`);
    eq(q.correctOptionId, q.options.find((o) => o.isCorrect).id, `${label}: correctOptionId — собственный вариант материала`);
    eq([q.copiedFromBankQuestionId, q.copiedFromBankRevision], [null, null], `${label}: provenance отсутствует (null/null) — вопрос не из банка`);
  }

  r = await api("PUT", T(course1.id, n2.id), { cookie: teacherA, body: matBody([{ bankQuestionId: q1.id }, M1, { bankQuestionId: q2.id }, M2, M3], { title: "Материал 3 (5 вопросов: bank + manual)" }) }, 200, "PUT материала 3 курса 1: 5 вопросов вперемешку (bank q1, ручной, bank q2, ручные)");
  const mat3 = r.body.material;
  eq([mat3.revision, mat3.questionCount, mat3.maxScore, mat3.passScore], [1, 5, 5, 3], "материал 3: revision 1, questionCount=5, maxScore=5, passScore=ceil(60*5/100)=3");
  eq(mat3.questions.map((q) => q.position), [1, 2, 3, 4, 5], "материал 3: позиции 1..5 по порядку массива");
  checkBankCopy(mat3.questions[0], q1v2, "материал 3 / вопрос 1 (bank q1)", 2);
  checkManualCopy(mat3.questions[1], M1, "материал 3 / вопрос 2 (manual)");
  checkBankCopy(mat3.questions[2], q2, "материал 3 / вопрос 3 (bank q2)", 1);
  checkManualCopy(mat3.questions[3], M2, "материал 3 / вопрос 4 (manual без explanation)");
  eq(mat3.questions[3].explanation, "", "материал 3 / вопрос 4: explanation по умолчанию пустой");
  checkManualCopy(mat3.questions[4], M3, "материал 3 / вопрос 5 (manual)");
  const mat3ids = mat3.questions.flatMap((q) => [q.id, ...q.options.map((o) => o.id)]);
  eq(new Set(mat3ids).size, mat3ids.length, "материал 3: все id вопросов и вариантов уникальны");
  ok(mat3.questions.every((q) => !idsM1.has(q.id) && q.options.every((o) => !idsM1.has(o.id))) && mat3.questions.every((q) => q.id !== q1.id && q.id !== q2.id), "материал 3: id не пересекаются с материалом 1 и банком");

  r = await api("PUT", T(course1.id, n3.id), { cookie: teacherA, body: matBody([M4, { bankQuestionId: q1.id }, M5], { title: "Материал 4 (3 вопроса: manual + bank + manual)" }) }, 200, "PUT материала 4 курса 1: 3 вопроса (ручной, bank q1, ручной)");
  const mat4 = r.body.material;
  eq([mat4.revision, mat4.questionCount, mat4.maxScore, mat4.passScore], [1, 3, 3, 2], "материал 4: revision 1, questionCount=3, maxScore=3, passScore=ceil(60*3/100)=2");
  eq(mat4.questions.map((q) => q.position), [1, 2, 3], "материал 4: позиции 1..3");
  checkManualCopy(mat4.questions[0], M4, "материал 4 / вопрос 1 (manual)");
  checkBankCopy(mat4.questions[1], q1v2, "материал 4 / вопрос 2 (bank q1)", 2);
  checkManualCopy(mat4.questions[2], M5, "материал 4 / вопрос 3 (manual)");
  eq((await req("GET", BANK, { cookie: teacherA })).body, bankSnapshotBefore, "после материалов 3–4 банк не изменился");
  eq((await dbMat(n2.id)).length, 5, "БД материала 3: 5 строк вопросов");
  eq((await dbMat(n2.id)).map((q) => q.source_bank_question_id), [q1.id, null, q2.id, null, null], "БД материала 3: provenance только у bank-копий (q1, null, q2, null, null)");
  eq((await dbMat(n3.id)).length, 3, "БД материала 4: 3 строки вопросов");
  eq((await dbMat(n3.id)).map((q) => q.source_bank_question_id), [null, q1.id, null], "БД материала 4: provenance только у bank-копии (null, q1, null)");
  eq((await dbMat(n1.id)), mat1.questions.map(dtoToDb), "материал 1 не изменился после PUT материалов 3–4");

  // ---- негативные сценарии использования банка в материале
  section("D3. Использование чужого/несуществующего/невалидного bankQuestionId в PUT материала отклоняется атомарно");
  const badPut = (body, status, code, label, cookie = teacherA, cid = course2.id, nid = k3.id) => api("PUT", T(cid, nid), { cookie, body }, status, label, code);
  await badPut(matBody([{ bankQuestionId: qB1.id }]), 404, "BANK_QUESTION_NOT_FOUND", "A использует вопрос из банка B в своём материале → 404");
  await badPut(matBody([{ bankQuestionId: qB2.id }]), 404, "BANK_QUESTION_NOT_FOUND", "A использует второй вопрос банка B → 404");
  await badPut(matBody([{ bankQuestionId: randomUUID() }]), 404, "BANK_QUESTION_NOT_FOUND", "A использует несуществующий bankQuestionId → 404");
  await badPut(matBody([{ bankQuestionId: "not-a-uuid" }]), 400, "VALIDATION_ERROR", "bankQuestionId не UUID → 400");
  await badPut(matBody([{ bankQuestionId: 123 }]), 400, "VALIDATION_ERROR", "bankQuestionId числом → 400");
  await badPut(matBody([{ prompt: "Подмена", explanation: "", options: [{ text: "a", isCorrect: true }, { text: "b" }], bankQuestionId: q1.id }]), 400, "VALIDATION_ERROR", "bankQuestionId вместе с полями вопроса (смешивание) → 400");
  await badPut(matBody([{ bankQuestionId: q1.id, prompt: "Подмена" }]), 400, "VALIDATION_ERROR", "bankQuestionId + только prompt → 400");
  await badPut(matBody([{ bankQuestionId: q1.id, explanation: "Подмена" }]), 400, "VALIDATION_ERROR", "bankQuestionId + explanation → 400");
  await badPut(matBody([{ bankQuestionId: q1.id, options: [{ text: "a", isCorrect: true }, { text: "b" }] }]), 400, "VALIDATION_ERROR", "bankQuestionId + options → 400");
  await badPut(matBody([{ bankQuestionId: q1.id, extra: true }]), 400, "VALIDATION_ERROR", "bankQuestionId + лишнее поле → 400");
  await badPut(matBody([{ bankQuestionId: q1.id, expectedRevision: 0 }]), 400, "VALIDATION_ERROR", "ожидаемые поля bank-ссылка с лишним полем expectedRevision внутри элемента → 400");
  await badPut(matBody(Array.from({ length: 6 }, () => ({ bankQuestionId: q1.id }))), 400, "VALIDATION_ERROR", "6 bank-ссылок в материале → 400 (1–5 вопросов)");
  await badPut(matBody([]), 400, "VALIDATION_ERROR", "пустой questions → 400");
  await badPut(matBody([{ prompt: "x", options: [{ text: "a", isCorrect: true }, { text: "b", isCorrect: true }] }]), 400, "VALIDATION_ERROR", "ручной вопрос с двумя правильными (валидатор 023) → 400");
  await badPut(matBody([{ prompt: "x", options: [{ text: "a" }] }]), 400, "VALIDATION_ERROR", "ручной вопрос с одним вариантом (валидатор 023) → 400");
  await badPut(matBody([{ bankQuestionId: q1.id }, { prompt: "x", options: [{ text: "a", isCorrect: true }, { text: "b", isCorrect: true }] }]), 400, "VALIDATION_ERROR", "bank-ссылка + невалидный ручной вопрос → 400");
  await badPut({ ...matBody([{ bankQuestionId: q1.id }]), blocks: [] }, 400, "VALIDATION_ERROR", "bank-ссылка, но blocks пуст → 400");
  r = await api("GET", T(course2.id, k3.id), { cookie: teacherA }, 200, "GET материала узла k3 после всех отклонённых PUT");
  eq(r.body.material, null, "ни один отклонённый PUT не создал материал в k3");
  eq((await req("GET", BANK, { cookie: teacherA })).body, bankSnapshotBefore, "отклонённые PUT не изменили банк A");

  await badPut(matBody([{ bankQuestionId: q1.id }]), 404, "BANK_QUESTION_NOT_FOUND", "B использует вопрос банка A в своём материале → 404", teacherB, courseB.id, bn1.id);
  r = await api("GET", T(courseB.id, bn1.id), { cookie: teacherB }, 200, "GET материала B после отклонённого PUT");
  eq(r.body.material, null, "у B материал не создан после попытки использовать банк A");
  eq((await dbMat(n1.id)), mat1.questions.map(dtoToDb), "материал A не изменился после попытки B");
  r = await api("PUT", T(courseB.id, bn1.id), { cookie: teacherB, body: matBody([{ bankQuestionId: qB2.id }], { title: "Материал B (из своего банка)" }) }, 200, "B копирует собственный вопрос банка qB2 в свой материал");
  checkBankCopy(r.body.material.questions[0], qB2, "материал B / вопрос 1 (bank qB2)", 1);
  eq((await dbMat(n1.id)), mat1.questions.map(dtoToDb), "материал A не изменился после копирования B своего вопроса");
  await api("PUT", T(course1.id, n1.id), { cookie: s1.cookie, body: matBody([{ bankQuestionId: q1.id }]) }, 403, "ученик не может PUT материала с bankQuestionId → 403", "FORBIDDEN");
  eq((await dbMat(n1.id)), mat1.questions.map(dtoToDb), "материал 1 не изменился после попытки ученика");

  // ---- provenance FK/CHECK в БД
  section("D4. БД: provenance-ссылка — внешний ключ на банк; содержимое материала от неё не зависит");
  const someManualQ = mat3.questions[3].id;
  const beforeProv = (await pool.query("SELECT * FROM learning_theory_questions WHERE id=$1", [someManualQ])).rows[0];
  await dbReject("SQL: provenance на несуществующий вопрос банка → FK", [["UPDATE learning_theory_questions SET source_bank_question_id=$1, source_bank_revision=1 WHERE id=$2", [randomUUID(), someManualQ]]], "23503");
  await dbReject("SQL: source_bank_question_id без source_bank_revision → CHECK", [["UPDATE learning_theory_questions SET source_bank_question_id=$1, source_bank_revision=NULL WHERE id=$2", [q1.id, someManualQ]]], "23514");
  await dbReject("SQL: source_bank_revision без source_bank_question_id → CHECK", [["UPDATE learning_theory_questions SET source_bank_revision=1 WHERE id=$1", [someManualQ]]], "23514");
  await dbReject("SQL: source_bank_revision=0 → CHECK", [["UPDATE learning_theory_questions SET source_bank_question_id=$1, source_bank_revision=0 WHERE id=$2", [q1.id, someManualQ]]], "23514");
  eq((await pool.query("SELECT * FROM learning_theory_questions WHERE id=$1", [someManualQ])).rows[0], beforeProv, "после отклонённых UPDATE строка вопроса материала не изменилась");

  // =========================================================== E. попытки ученика и правка банка
  section("E. Попытки ученика по материалу 1 (копии из банка) до правки банка");
  const m1q = mat1.questions;
  const smokeQuestions = (qs) => qs.map((q) => ({ id: q.id, position: q.position, prompt: q.prompt, options: q.options.map((o) => ({ id: o.id, position: o.position, text: o.text })) }));
  await api("POST", startNode(course1.id, n1.id), { cookie: s1.cookie }, 200, "s1 стартует урок n1 курса 1");
  r = await api("POST", `${S(course1.id, n1.id)}/attempts`, { cookie: s1.cookie }, 201, "s1 старт попытки 1 (2 вопроса из материала 1)");
  eq(r.body.resumed, false, "попытка 1: resumed=false");
  const a1 = r.body.attempt;
  eq([a1.attemptNumber, a1.status, a1.questionCount, a1.passScore, a1.maxScore, a1.thresholdPercent], [1, "in_progress", 2, 2, 2, 60], "попытка 1: номер 1, in_progress, 2 вопроса, passScore 2, порог 60");
  eq(smokeQuestions(a1.questions), smokeQuestions(m1q), "попытка 1: вопросы = сохранённый материал 1 (id/порядок/тексты/варианты)");
  eq(a1.answers, [], "попытка 1: ответов нет");
  assertNoAnswerKeys(a1, "активная попытка 1");
  r = await api("POST", answerUrl(course1.id, n1.id, a1.id), { cookie: s1.cookie, body: { questionId: m1q[0].id, optionId: m1q[0].correctOptionId } }, 200, "попытка 1: верный ответ на вопрос 1");
  eq([r.body.answer.correct, r.body.answer.correctOptionId, r.body.answer.explanation, r.body.answer.selectedOptionId], [true, m1q[0].correctOptionId, q1v2.explanation, m1q[0].correctOptionId], "попытка 1 / вопрос 1: correct=true, раскрыты правильный вариант и объяснение из материала");
  eq(r.body.progress, { answeredCount: 1, questionCount: 2, score: 1, status: "in_progress", finished: false, passed: false, passScore: 2, thresholdPercent: 60 }, "попытка 1 / вопрос 1: progress 1/2, score 1");
  eq(r.body.result, null, "попытка 1 / вопрос 1: result=null");
  r = await api("POST", answerUrl(course1.id, n1.id, a1.id), { cookie: s1.cookie, body: { questionId: m1q[1].id, optionId: m1q[1].correctOptionId } }, 200, "попытка 1: верный ответ на вопрос 2");
  eq([r.body.answer.correct, r.body.answer.explanation], [true, q2.explanation], "попытка 1 / вопрос 2: correct=true, объяснение из копии материала");
  eq(r.body.progress, { answeredCount: 2, questionCount: 2, score: 2, status: "passed", finished: true, passed: true, passScore: 2, thresholdPercent: 60 }, "попытка 1 завершена: passed, score 2/2");
  eq([r.body.result.finished, r.body.result.status, r.body.result.passed, r.body.result.score, r.body.result.maxScore, r.body.result.passScore, r.body.result.thresholdPercent, r.body.result.scorePercent], [true, "passed", true, 2, 2, 2, 60, 100], "попытка 1: result — passed, 2/2, 100 %");

  r = await api("POST", `${S(course1.id, n1.id)}/attempts`, { cookie: s1.cookie }, 201, "s1 старт попытки 2");
  eq(r.body.resumed, false, "попытка 2: resumed=false (новая попытка)");
  const a2 = r.body.attempt;
  eq([a2.id !== a1.id, a2.attemptNumber, a2.status, a2.questionCount], [true, 2, "in_progress", 2], "попытка 2: новый id, номер 2, in_progress, 2 вопроса");
  eq(smokeQuestions(a2.questions), smokeQuestions(m1q), "попытка 2: вопросы = материал 1");
  assertNoAnswerKeys(a2, "активная попытка 2");
  r = await api("POST", answerUrl(course1.id, n1.id, a2.id), { cookie: s1.cookie, body: { questionId: m1q[0].id, optionId: m1q[0].correctOptionId } }, 200, "попытка 2: верный ответ только на вопрос 1 (вопрос 2 остаётся без ответа)");
  eq([r.body.answer.correct, r.body.progress.answeredCount, r.body.progress.score, r.body.progress.finished, r.body.progress.status, r.body.result], [true, 1, 1, false, "in_progress", null], "попытка 2: отвечен 1 из 2, score 1, in_progress, result=null");

  // ---- снимки состояния ДО правки банка
  const cid1 = course1.id, nid1 = n1.id, cid2 = course2.id;
  const t1Before = structuredClone((await api("GET", T(cid1, nid1), { cookie: teacherA }, 200, "GET teacher материала 1 до правки банка")).body.material);
  const t2Before = structuredClone((await api("GET", T(cid2, k1.id), { cookie: teacherA }, 200, "GET teacher материала 2 до правки банка")).body.material);
  const t3Before = structuredClone((await api("GET", T(cid1, n2.id), { cookie: teacherA }, 200, "GET teacher материала 3 до правки банка")).body.material);
  const t4Before = structuredClone((await api("GET", T(cid1, n3.id), { cookie: teacherA }, 200, "GET teacher материала 4 до правки банка")).body.material);
  eq([t1Before.revision, t1Before.questionCount, t1Before.questions.length, t1Before.questions.map((q) => [q.copiedFromBankQuestionId, q.copiedFromBankRevision])], [1, 2, 2, [[q1.id, 2], [q2.id, 1]]], "GET teacher материала 1 перед правкой банка: revision 1, 2 вопроса, provenance (q1, rev 2) и (q2, rev 1)");
  eq([t2Before.revision, t2Before.courseId, t2Before.questions.map((q) => [q.copiedFromBankQuestionId, q.copiedFromBankRevision])], [1, cid2, [[q1.id, 2], [q2.id, 1]]], "GET teacher материала 2 перед правкой банка: revision 1, курс 2, provenance (q1, rev 2) и (q2, rev 1)");
  eq(t1Before.questions.map((q) => q.prompt), ["Столица Германии?", "Сколько будет 2 × 2?"], "материал 1 хранит актуальные на момент копирования тексты банка (rev 2 / rev 1)");

  const sBefore = structuredClone((await api("GET", S(cid1, nid1), { cookie: s1.cookie }, 200, "student GET материала 1 до правки банка")).body);
  eq([sBefore.activeAttempt.id, sBefore.activeAttempt.answeredCount, sBefore.activeAttempt.answers.length], [a2.id, 1, 1], "student GET до правки банка: активная попытка 2, отвечен 1 из 2");
  eq(sBefore.questions.map((q) => q.prompt), ["Столица Германии?", "Сколько будет 2 × 2?"], "student GET до правки банка: текущие вопросы = копии материала 1");
  eq(sBefore.activeAttempt.questions.map((q) => q.prompt), ["Столица Германии?", "Сколько будет 2 × 2?"], "student GET до правки банка: вопросы активной попытки — старые копии материала");
  assertNoAnswerKeys({ questions: sBefore.questions, activeAttemptQuestions: sBefore.activeAttempt.questions, test: sBefore.test, progress: sBefore.progress }, "student GET до правки банка (текущий материал и вопросы активной попытки; раскрытые ответы в activeAttempt.answers — штатное раскрытие уже отвеченного)");
  const hBefore = structuredClone((await api("GET", `${S(cid1, nid1)}/attempts`, { cookie: s1.cookie }, 200, "student GET истории до правки банка")).body);
  eq(hBefore.attempts.map((a) => a.id), [a2.id, a1.id], "история до правки банка: [попытка 2 (in_progress), попытка 1 (passed)]");
  const h1Before = structuredClone(hBefore.attempts.find((a) => a.id === a1.id));
  eq([h1Before.status, h1Before.passed, h1Before.score, h1Before.scorePercent, h1Before.answers.length, h1Before.answers.map((a) => a.correct)], ["passed", true, 2, 100, 2, [true, true]], "история: попытка 1 — passed, score 2, 100 %, 2 верных ответа с раскрытием");
  eq(h1Before.answers.map((a) => a.prompt), ["Столица Германии?", "Сколько будет 2 × 2?"], "история: в ответах попытки 1 сохранены старые тексты вопросов");
  ok(hBefore.attempts.every((a) => !("copiedFromBankQuestionId" in a)), "история: DTO попыток не содержит provenance-полей");
  const thBefore = structuredClone((await api("GET", `${T(cid1, nid1)}/attempts?studentId=${s1.id}`, { cookie: teacherA }, 200, "teacher GET истории ученика до правки банка")).body);
  eq(thBefore.attempts.map((a) => a.id), [a2.id, a1.id], "история учителя до правки банка: [a2, a1]");

  const attemptRows = async () => (await pool.query("SELECT * FROM learning_theory_attempts WHERE id = ANY($1::uuid[]) ORDER BY id", [[a1.id, a2.id]])).rows;
  const answerRows = async () => (await pool.query("SELECT * FROM learning_theory_answers WHERE attempt_id = ANY($1::uuid[]) ORDER BY id", [[a1.id, a2.id]])).rows;
  const matRow = async (id) => (await pool.query("SELECT * FROM learning_theory_materials WHERE id=$1", [id])).rows[0];
  const fullMatRows = async (nodeId) => (await pool.query(`SELECT q.*, COALESCE((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.position, o.id) FROM learning_theory_options o WHERE o.question_id=q.id), '[]'::jsonb) AS options FROM learning_theory_questions q JOIN learning_theory_materials m ON m.id=q.material_id WHERE m.course_node_id=$1 ORDER BY q.position`, [nodeId])).rows;
  const dbBefore = structuredClone({
    attempts: await attemptRows(),
    answers: await answerRows(),
    m1: await matRow(mat1.id),
    m2: await matRow(mat2.id),
    m3: await matRow(mat3.id),
    m4: await matRow(mat4.id),
    fullM1: await fullMatRows(nid1),
    fullM2: await fullMatRows(k1.id),
  });
  eq([dbBefore.attempts.length, dbBefore.answers.length, dbBefore.fullM1.length, dbBefore.fullM2.length], [2, 3, 2, 2], "БД до правки банка: 2 попытки, 3 ответа, по 2 строки вопросов в материалах 1 и 2");
  eq(dbBefore.attempts.map((a) => [a.status, a.score]).sort(), [["in_progress", 1], ["passed", 2]], "БД до правки банка: попытка 1 passed/2, попытка 2 in_progress/1");

  section("F. Правка банка (prompt, варианты, правильный ответ, объяснение) НЕ меняет материалы, попытки, историю и подсчёт");
  const q1v3Body = { prompt: "Столица Испании?", explanation: "Мадрид — столица Испании.", options: [{ text: "Барселона" }, { text: "Мадрид", isCorrect: true }, { text: "Севилья" }, { text: "Валенсия" }], expectedRevision: 2 };
  r = await bankUpdate(q1.id, q1v3Body, "PUT банка q1 rev 2 → 3: новый текст, объяснение, 4 варианта, правильный ответ переехал на позицию 2", 200);
  const q1v3 = r.body.question;
  eq([q1v3.id, q1v3.revision, q1v3.position, q1v3.prompt, q1v3.explanation], [q1.id, 3, 1, "Столица Испании?", "Мадрид — столица Испании."], "q1v3: id/position прежние, revision 3, новые prompt/explanation");
  eq(q1v3.options.map((o) => [o.text, o.isCorrect]), [["Барселона", false], ["Мадрид", true], ["Севилья", false], ["Валенсия", false]], "q1v3: новые варианты, правильный теперь «Мадрид» (позиция 2)");
  eq(q1v3.correctOptionId, q1v3.options[1].id, "q1v3: correctOptionId — «Мадрид»");
  ok(q1v3.correctOptionId !== q1v2.correctOptionId && q1v3.options.every((o) => !q1v2.options.some((old) => old.id === o.id)), "q1v3: правильный вариант получил новый id (не совпадает со старым «Берлин»)");
  eq(q1v3.createdAt, q1v2.createdAt, "q1v3: createdAt не изменился");
  const q2v2Body = { prompt: "Сколько будет 4 × 4?", explanation: "Четырежды четыре — шестнадцать.", options: [{ text: "8" }, { text: "12" }, { text: "16", isCorrect: true }, { text: "20" }], expectedRevision: 1 };
  r = await bankUpdate(q2.id, q2v2Body, "PUT банка q2 rev 1 → 2: новый текст, объяснение, 4 варианта, правильный ответ переехал на позицию 3", 200);
  const q2v2 = r.body.question;
  eq([q2v2.id, q2v2.revision, q2v2.position, q2v2.prompt, q2v2.explanation], [q2.id, 2, 2, "Сколько будет 4 × 4?", "Четырежды четыре — шестнадцать."], "q2v2: id/position прежние, revision 2, новые prompt/explanation");
  eq(q2v2.options.map((o) => [o.text, o.isCorrect]), [["8", false], ["12", false], ["16", true], ["20", false]], "q2v2: новые варианты, правильный теперь «16» (позиция 3)");
  eq(q2v2.correctOptionId, q2v2.options[2].id, "q2v2: correctOptionId — «16»");
  ok(q2v2.correctOptionId !== q2.correctOptionId && q2v2.options.every((o) => !q2.options.some((old) => old.id === o.id)), "q2v2: правильный вариант получил новый id (не совпадает со старым «4»)");
  eq(q2v2.createdAt, q2.createdAt, "q2v2: createdAt не изменился");
  eq([q1v3.prompt !== q1v2.prompt, q1v3.explanation !== q1v2.explanation, q2v2.prompt !== q2.prompt, q2v2.explanation !== q2.explanation], [true, true, true, true], "правка банка изменила prompt и explanation обоих вопросов");
  eq((await req("GET", `${BANK}/${q1.id}`, { cookie: teacherA })).body.question, q1v3, "GET банка q1 = q1v3 (revision 3)");
  eq((await req("GET", `${BANK}/${q2.id}`, { cookie: teacherA })).body.question, q2v2, "GET банка q2 = q2v2 (revision 2)");
  eq((await req("GET", BANK, { cookie: teacherA })).body.items, [q1v3, q2v2, q3], "список банка A после правки: [q1v3, q2v2, q3]");
  const bankRowsAfterEdit = structuredClone(await bankDbRows(userAId));
  await search(teacherA, "мадрид", "поиск: новая версия q1 находится по новому тексту/варианту", [q1.id]);
  await search(teacherA, "испании", "поиск: новая версия q1 находится по новому explanation", [q1.id]);
  await search(teacherA, "берлин", "поиск: старый вариант q1 больше не находится", []);
  await search(teacherA, "шестнадцать", "поиск: новая версия q2 находится по новому explanation", [q2.id]);
  await search(teacherA, "2 × 2", "поиск: старый текст q2 («2 × 2») больше не находится", []);

  // материалы 1–4 не изменились
  eq((await api("GET", T(cid1, nid1), { cookie: teacherA }, 200, "GET teacher материала 1 после правки банка")).body.material, t1Before, "GET teacher материала 1 после правки банка deepEqual t1Before (все поля, включая revision/provenance/updatedAt)");
  eq((await api("GET", T(cid2, k1.id), { cookie: teacherA }, 200, "GET teacher материала 2 после правки банка")).body.material, t2Before, "GET teacher материала 2 после правки банка deepEqual t2Before");
  eq((await api("GET", T(cid1, n2.id), { cookie: teacherA }, 200, "GET teacher материала 3 после правки банка")).body.material, t3Before, "GET teacher материала 3 после правки банка deepEqual t3Before");
  eq((await api("GET", T(cid1, n3.id), { cookie: teacherA }, 200, "GET teacher материала 4 после правки банка")).body.material, t4Before, "GET teacher материала 4 после правки банка deepEqual t4Before");
  // БД
  eq(await attemptRows(), dbBefore.attempts, "БД: строки попыток 1–2 после правки банка deepEqual снимку (questions_snapshot, content_snapshot, status, score, score_percent, updated_at)");
  eq(await answerRows(), dbBefore.answers, "БД: строки ответов попыток 1–2 не изменились после правки банка");
  eq(await matRow(mat1.id), dbBefore.m1, "БД: строка материала 1 не изменилась после правки банка");
  eq(await matRow(mat2.id), dbBefore.m2, "БД: строка материала 2 не изменилась после правки банка");
  eq(await matRow(mat3.id), dbBefore.m3, "БД: строка материала 3 не изменилась после правки банка");
  eq(await matRow(mat4.id), dbBefore.m4, "БД: строка материала 4 не изменилась после правки банка");
  eq(await fullMatRows(nid1), dbBefore.fullM1, "БД: вопросы и варианты материала 1 (тексты, id, source_bank_revision) не изменились после правки банка");
  eq(await fullMatRows(k1.id), dbBefore.fullM2, "БД: вопросы и варианты материала 2 не изменились после правки банка");
  // ученик: активная попытка, материал, история
  const sAfter = structuredClone((await api("GET", S(cid1, nid1), { cookie: s1.cookie }, 200, "student GET материала 1 после правки банка (активная попытка 2)")).body);
  eq(sAfter.activeAttempt, sBefore.activeAttempt, "student GET после правки банка: activeAttempt (вопросы, варианты, уже раскрытый ответ) deepEqual снимку до правки банка");
  eq(sAfter.test, sBefore.test, "student GET: test (state/attemptsCount/bestScore/lastAttempt) не изменился");
  eq(sAfter.progress, sBefore.progress, "student GET: progress не изменился");
  eq(sAfter.questions, sBefore.questions, "student GET: массив questions не изменился");
  eq(sAfter.materialId, sBefore.materialId, "student GET: materialId не изменился");
  ok(!JSON.stringify(sAfter).includes("Мадрид") && !JSON.stringify(sAfter).includes("Севилья") && !JSON.stringify(sAfter).includes("Испании") && !JSON.stringify(sAfter).includes("шестнадцать") && !JSON.stringify(sAfter).includes("4 × 4"), "student GET после правки банка не содержит новых текстов q1/q2 из банка");
  assertNoAnswerKeys({ questions: sAfter.questions, activeAttemptQuestions: sAfter.activeAttempt.questions, test: sAfter.test, progress: sAfter.progress }, "student GET после правки банка (текущий материал и вопросы активной попытки; activeAttempt.answers — штатное раскрытие уже отвеченного)");
  const hAfter = structuredClone((await api("GET", `${S(cid1, nid1)}/attempts`, { cookie: s1.cookie }, 200, "student GET истории после правки банка")).body);
  eq(hAfter.attempts.map((a) => a.id), [a2.id, a1.id], "история ученика после правки банка: те же 2 попытки");
  eq(hAfter.attempts.find((a) => a.id === a1.id), h1Before, "история ученика: попытка 1 deepEqual снимку до правки банка (ответы, explanation, score)");
  const thAfter = structuredClone((await api("GET", `${T(cid1, nid1)}/attempts?studentId=${s1.id}`, { cookie: teacherA }, 200, "teacher GET истории ученика после правки банка")).body);
  eq(thAfter.attempts.find((a) => a.id === a1.id), thBefore.attempts.find((a) => a.id === a1.id), "история учителя: попытка 1 deepEqual снимку до правки банка");
  const s2Before = (await req("GET", S(cid2, k1.id), { cookie: s2.cookie })).body;
  eq([s2Before.activeAttempt, s2Before.questions.map((q) => q.prompt)], [null, ["Столица Германии?", "Сколько будет 2 × 2?"]], "student GET материала 2 (курс 2) после правки банка: копии материала 2 со старыми текстами, попыток нет");
  assertNoAnswerKeys(s2Before, "student GET материала 2 после правки банка");

  // ---- продолжение попытки 2 старым правильным ответом
  r = await api("POST", answerUrl(cid1, nid1, a2.id), { cookie: s1.cookie, body: { questionId: m1q[1].id, optionId: m1q[1].correctOptionId } }, 200, "попытка 2: ответ на вопрос 2 СТАРЫМ правильным вариантом «4» (в новом банке правильный — «16»)");
  eq([r.body.answer.correct, r.body.answer.correctOptionId, r.body.answer.explanation, r.body.answer.selectedOptionId], [true, m1q[1].correctOptionId, q2.explanation, m1q[1].correctOptionId], "оценка активной попытки по её снапшоту: correct=true, правильный вариант и объяснение — старые (из материала/снапшота)");
  ok(!JSON.stringify(r.body).includes("шестнадцать") && !JSON.stringify(r.body).includes("4 × 4"), "ответ попытки 2 не содержит новых данных из банка");
  eq(r.body.progress, { answeredCount: 2, questionCount: 2, score: 2, status: "passed", finished: true, passed: true, passScore: 2, thresholdPercent: 60 }, "попытка 2 завершена по старому снапшоту: passed, score 2/2");
  eq([r.body.result.status, r.body.result.score, r.body.result.scorePercent, r.body.result.passed], ["passed", 2, 100, true], "попытка 2: result — passed, 2/2, 100 %");
  eq((await pool.query("SELECT status, score, score_percent FROM learning_theory_attempts WHERE id=$1", [a2.id])).rows[0], { status: "passed", score: 2, score_percent: 100 }, "БД попытки 2: passed / 2 / 100 % (правка банка не повлияла на подсчёт)");

  // ---- новая попытка 3 использует материал, а не новые правки банка
  section("E2. Новая попытка 3 после правки банка использует сохранённый материал 1, а не новые версии банка");
  const sBefore3 = (await api("GET", S(cid1, nid1), { cookie: s1.cookie }, 200, "student GET материала 1 после завершения попытки 2")).body;
  eq(sBefore3.activeAttempt, null, "после завершения попытки 2 активной попытки нет");
  eq(smokeQuestions(sBefore3.questions), smokeQuestions(m1q), "student GET (current): вопросы = сохранённый материал 1 (id/порядок/тексты/варианты), не новые правки банка");
  eq(sBefore3.questions.map((q) => q.prompt), ["Столица Германии?", "Сколько будет 2 × 2?"], "student GET (current): старые тексты материала 1");
  ok(!JSON.stringify(sBefore3).includes("Мадрид") && !JSON.stringify(sBefore3).includes("4 × 4"), "student GET (current) не содержит новых текстов банка");
  assertNoAnswerKeys(sBefore3, "student GET текущего материала после правки банка");
  r = await api("POST", `${S(cid1, nid1)}/attempts`, { cookie: s1.cookie }, 201, "s1 старт попытки 3 после правки банка");
  const a3 = r.body.attempt;
  eq([a3.attemptNumber, a3.status, a3.questionCount, a3.questions.length], [3, "in_progress", 2, 2], "попытка 3: номер 3, in_progress, 2 вопроса");
  eq(smokeQuestions(a3.questions), smokeQuestions(m1q), "попытка 3: вопросы = сохранённый материал 1 (id/тексты/варианты), а не новые правки банка");
  assertNoAnswerKeys(a3, "активная попытка 3");
  for (let i = 0; i < 2; i++) {
    r = await api("POST", answerUrl(cid1, nid1, a3.id), { cookie: s1.cookie, body: { questionId: m1q[i].id, optionId: m1q[i].correctOptionId } }, 200, `попытка 3: верный ответ на вопрос ${i + 1} по сохранённому материалу (вариант ${JSON.stringify(m1q[i].options.find((o) => o.id === m1q[i].correctOptionId).text)})`);
    eq(r.body.answer.correct, true, `попытка 3 / вопрос ${i + 1}: correct=true`);
  }
  eq([r.body.progress.status, r.body.progress.score, r.body.result.passed, r.body.result.scorePercent], ["passed", 2, true, 100], "попытка 3: passed, 2/2, 100 % — по материалу, не по новому банку");
  const h3 = (await api("GET", `${S(cid1, nid1)}/attempts`, { cookie: s1.cookie }, 200, "student GET истории после попыток 2–3")).body;
  eq(h3.attempts.map((a) => a.id), [a3.id, a2.id, a1.id], "история: 3 попытки [a3, a2, a1] (от новой к старой)");
  eq(h3.attempts.find((a) => a.id === a1.id), h1Before, "история: попытка 1 всё ещё deepEqual снимку до правки банка (и после попыток 2–3)");
  eq([h3.attempts.find((a) => a.id === a2.id).status, h3.attempts.find((a) => a.id === a2.id).answers.map((a) => a.correct)], ["passed", [true, true]], "история: попытка 2 — passed, оба ответа верны по старому снапшоту");
  eq([h3.attempts.find((a) => a.id === a3.id).status, h3.attempts.find((a) => a.id === a3.id).scorePercent], ["passed", 100], "история: попытка 3 — passed, 100 %");
  eq((await attemptRows()).find((a) => a.id === a1.id), dbBefore.attempts.find((a) => a.id === a1.id), "БД: строка попытки 1 не изменилась и после новых попыток 2–3");
  eq((await answerRows()).filter((a) => a.attempt_id === a1.id), dbBefore.answers.filter((a) => a.attempt_id === a1.id), "БД: ответы попытки 1 не изменились");
  eq((await fullMatRows(nid1)), dbBefore.fullM1, "БД: материал 1 не изменился за все попытки");

  // =========================================================== G. правка материала 1
  section("G. Правка скопированного вопроса в материале 1 (полный объект без bankQuestionId) не меняет банк, материал 2 и историю");
  const t1now = (await api("GET", T(cid1, nid1), { cookie: teacherA }, 200, "GET материала 1 перед ручной правкой")).body.material;
  eq(t1now, t1Before, "материал 1 перед ручной правкой всё ещё равен t1Before (попытки не меняют материал)");
  const editQ1 = { prompt: "Столица Германии? (уточнено в материале 1)", explanation: "Объяснение изменено только в материале 1.", options: [{ text: "Берлин", isCorrect: true }, { text: "Гамбург" }, { text: "Мюнхен" }] };
  const copyQ2 = { prompt: t1Before.questions[1].prompt, explanation: t1Before.questions[1].explanation, options: t1Before.questions[1].options.map((o) => ({ text: o.text, isCorrect: o.isCorrect })) };
  const editBody = { title: "Материал 1 (изменён вручную)", blocks: t1Before.blocks, sections: t1Before.sections, questions: [editQ1, copyQ2], thresholdPercent: t1Before.thresholdPercent, requiredForProgression: t1Before.requiredForProgression, isPublished: t1Before.isPublished, rewardCoins: t1Before.rewardCoins, rewardXp: t1Before.rewardXp };
  await api("PUT", T(cid1, nid1), { cookie: teacherA, body: { ...editBody, expectedRevision: 0 } }, 409, "PUT материала 1 с устаревшей expectedRevision 0 → 409", "VERSION_CONFLICT");
  eq((await req("GET", T(cid1, nid1), { cookie: teacherA })).body.material, t1Before, "после 409 материал 1 не изменился");
  r = await api("PUT", T(cid1, nid1), { cookie: teacherA, body: { ...editBody, expectedRevision: 1 } }, 200, "PUT материала 1: полная ручная копия без bankQuestionId (expectedRevision 1)");
  const mat1Edited = r.body.material;
  eq([mat1Edited.revision, mat1Edited.title, mat1Edited.questionCount, mat1Edited.maxScore, mat1Edited.passScore], [2, "Материал 1 (изменён вручную)", 2, 2, 2], "материал 1 после ручной правки: revision 2, новый title, questionCount=2, passScore=2");
  eq([mat1Edited.questions[0].prompt, mat1Edited.questions[0].explanation, mat1Edited.questions[0].options.map((o) => [o.text, o.isCorrect])], [editQ1.prompt, editQ1.explanation, [["Берлин", true], ["Гамбург", false], ["Мюнхен", false]]], "материал 1: вопрос 1 отредактирован (prompt/объяснение/варианты), старые данные банка q1v2 не вернулись");
  eq(mat1Edited.questions[0].correctOptionId, mat1Edited.questions[0].options[0].id, "материал 1: correctOptionId отредактированного вопроса — «Берлин»");
  ok(mat1Edited.questions[0].id !== t1Before.questions[0].id && mat1Edited.questions[0].options.every((o) => !t1Before.questions[0].options.some((old) => old.id === o.id)), "материал 1: у отредактированной копии новые id вопроса и вариантов");
  eq([mat1Edited.questions[0].copiedFromBankQuestionId, mat1Edited.questions[0].copiedFromBankRevision], [null, null], "материал 1: ручное сохранение делает вопрос самостоятельной копией (provenance null/null)");
  eq({ prompt: mat1Edited.questions[1].prompt, explanation: mat1Edited.questions[1].explanation, options: mat1Edited.questions[1].options.map((o) => ({ text: o.text, isCorrect: o.isCorrect })) }, copyQ2, "материал 1: вопрос 2 отправлен полным объектом и сохранён как прислано");
  eq([mat1Edited.questions[1].copiedFromBankQuestionId, mat1Edited.questions[1].copiedFromBankRevision], [null, null], "материал 1: вопрос 2 при ручном сохранении тоже без provenance (copiedFrom* в GET — только информация, не команда копирования)");
  eq((await req("GET", T(cid1, nid1), { cookie: teacherA })).body.material, mat1Edited, "GET материала 1 = mat1Edited (revision 2)");
  eq((await api("GET", T(cid2, k1.id), { cookie: teacherA }, 200, "GET материала 2 после правки материала 1")).body.material, t2Before, "материал 2 не изменился после правки материала 1");
  eq((await fullMatRows(k1.id)), dbBefore.fullM2, "БД материала 2 не изменилась после правки материала 1 (строки вопросов/вариантов/provenance)");
  eq((await api("GET", T(cid1, n2.id), { cookie: teacherA }, 200, "GET материала 3 после правки материала 1")).body.material, t3Before, "материал 3 не изменился после правки материала 1");
  eq((await api("GET", T(cid1, n3.id), { cookie: teacherA }, 200, "GET материала 4 после правки материала 1")).body.material, t4Before, "материал 4 не изменился после правки материала 1");
  eq(await bankDbRows(userAId), bankRowsAfterEdit, "БД банка A не изменилась после правки материала 1 (prompt/explanation/revision/updated_at/варианты)");
  eq((await api("GET", `${BANK}/${q1.id}`, { cookie: teacherA }, 200, "GET банка q1 после правки материала 1")).body.question, q1v3, "GET банка q1 после правки материала 1 = q1v3 (rev 3)");
  eq((await api("GET", `${BANK}/${q2.id}`, { cookie: teacherA }, 200, "GET банка q2 после правки материала 1")).body.question, q2v2, "GET банка q2 после правки материала 1 = q2v2 (rev 2)");
  eq((await req("GET", BANK, { cookie: teacherA })).body.items, [q1v3, q2v2, q3], "список банка A после правки материала 1: [q1v3, q2v2, q3]");
  await api("PUT", `${BANK}/${q1.id}`, { cookie: teacherA, body: q1v2Body }, 409, "PUT банка q1 с устаревшей expectedRevision 1 после правок → 409", "VERSION_CONFLICT");
  eq((await req("GET", `${BANK}/${q1.id}`, { cookie: teacherA })).body.question, q1v3, "после 409 банк q1 не изменился");
  await api("PUT", T(cid1, nid1), { cookie: teacherA, body: { ...editBody, expectedRevision: 1 } }, 409, "повторный PUT материала 1 с устаревшей expectedRevision 1 → 409", "VERSION_CONFLICT");
  eq((await req("GET", T(cid1, nid1), { cookie: teacherA })).body.material, mat1Edited, "после 409 материал 1 не изменился");
  const sAfterEdit = (await api("GET", S(cid1, nid1), { cookie: s1.cookie }, 200, "student GET материала 1 после ручной правки материала")).body;
  eq(sAfterEdit.activeAttempt, null, "student GET после ручной правки материала 1: активной попытки нет");
  eq(sAfterEdit.questions.map((q) => q.prompt), [editQ1.prompt, copyQ2.prompt], "student GET (current): вопросы — отредактированный материал 1");
  eq(sAfterEdit.questions.map((q) => q.id), mat1Edited.questions.map((q) => q.id), "student GET (current): id вопросов = id отредактированного материала 1");
  ok(!JSON.stringify(sAfterEdit).includes("Мадрид") && !JSON.stringify(sAfterEdit).includes("Севилья") && !JSON.stringify(sAfterEdit).includes("Испании") && !JSON.stringify(sAfterEdit).includes("шестнадцать"), "student GET после ручной правки материала 1 не содержит новых данных банка q1/q2");
  assertNoAnswerKeys(sAfterEdit, "student GET после ручной правки материала 1");
  const hAfterEdit = (await api("GET", `${S(cid1, nid1)}/attempts`, { cookie: s1.cookie }, 200, "student GET истории после ручной правки материала 1")).body;
  eq(hAfterEdit.attempts.map((a) => a.id), [a3.id, a2.id, a1.id], "история после правки материала 1: те же 3 попытки");
  eq(hAfterEdit.attempts.find((a) => a.id === a1.id), h1Before, "история: попытка 1 не изменилась после правки материала 1");
  eq((await attemptRows()).find((a) => a.id === a1.id), dbBefore.attempts.find((a) => a.id === a1.id), "БД: попытка 1 не изменилась после правки материала 1");

  // =========================================================== H. повторное использование bank id
  section("H. Повторное использование тех же bank id в новом (пятом) материале даёт актуальную версию банка");
  r = await api("PUT", T(cid2, k2.id), { cookie: teacherA, body: matBody([{ bankQuestionId: q1.id }, { bankQuestionId: q2.id }], { title: "Материал 5 (повторное использование bank id после правок банка)" }) }, 200, "PUT материала 5 курса 2: те же bank id q1 и q2 ПОСЛЕ правки банка");
  const mat5 = r.body.material;
  eq([mat5.revision, mat5.courseId, mat5.nodeId, mat5.questionCount, mat5.maxScore, mat5.passScore], [1, cid2, k2.id, 2, 2, 2], "материал 5: новый узел курса 2, revision 1, questionCount=2, passScore=2");
  checkBankCopy(mat5.questions[0], q1v3, "материал 5 / вопрос 1 (q1, актуальная rev 3)", 3);
  checkBankCopy(mat5.questions[1], q2v2, "материал 5 / вопрос 2 (q2, актуальная rev 2)", 2);
  eq([mat5.questions[0].prompt, mat5.questions[0].correctOptionId === mat5.questions[0].options[1].id, mat5.questions[1].prompt, mat5.questions[1].correctOptionId === mat5.questions[1].options[2].id], ["Столица Испании?", true, "Сколько будет 4 × 4?", true], "материал 5: новые тексты и новые правильные ответы (Мадрид — вариант 2, «16» — вариант 3)");
  eq([mat5.questions[0].explanation, mat5.questions[1].explanation], [q1v3.explanation, q2v2.explanation], "материал 5: новые объяснения из банка");
  eq([mat5.questions[0].options.map((o) => [o.text, o.isCorrect]), mat5.questions[1].options.map((o) => [o.text, o.isCorrect])], [[["Барселона", false], ["Мадрид", true], ["Севилья", false], ["Валенсия", false]], [["8", false], ["12", false], ["16", true], ["20", false]]], "материал 5: новые варианты из банка");
  const oldIds = new Set([...mat1.questions, ...mat2.questions, ...mat3.questions, ...mat4.questions].flatMap((q) => [q.id, ...q.options.map((o) => o.id)]));
  ok(mat5.questions.every((q) => !oldIds.has(q.id) && q.options.every((o) => !oldIds.has(o.id))) && mat5.questions.every((q) => q.id !== q1.id && q.id !== q2.id), "материал 5: собственные новые id (не совпадают с банком и материалами 1–4)");
  eq((await api("GET", T(cid1, nid1), { cookie: teacherA }, 200, "GET отредактированного материала 1 после копирования в материал 5")).body.material, mat1Edited, "новое копирование из банка в материал 5 не изменило отредактированный материал 1");
  eq((await api("GET", T(cid2, k1.id), { cookie: teacherA }, 200, "GET материала 2 после копирования в материал 5")).body.material, t2Before, "материал 2 не изменился и после нового копирования в материал 5");
  eq((await dbMat(k2.id)).map((q) => [q.prompt, q.source_bank_question_id === q1.id ? "q1" : q.source_bank_question_id === q2.id ? "q2" : q.source_bank_question_id, q.source_bank_revision]), [["Столица Испании?", "q1", 3], ["Сколько будет 4 × 4?", "q2", 2]], "БД материала 5: source q1/rev 3 и q2/rev 2, тексты — актуальные из банка");
  eq((await fullMatRows(k1.id)), dbBefore.fullM2, "БД материала 2 не изменилась и после материала 5");
  eq((await req("GET", BANK, { cookie: teacherA })).body.items, [q1v3, q2v2, q3], "копирование в материал 5 не изменило банк A");
  const s5 = (await api("GET", S(cid2, k2.id), { cookie: s2.cookie }, 200, "student GET материала 5 (курс 2)")).body;
  eq([s5.activeAttempt, s5.questions.map((q) => q.prompt)], [null, ["Столица Испании?", "Сколько будет 4 × 4?"]], "student GET материала 5: видит актуальные копии материала 5, попыток нет");
  assertNoAnswerKeys(s5, "student GET материала 5");

  // =========================================================== I. provenance SET NULL
  section("I. Удаление вопроса банка (только прямым SQL; DELETE API нет) обнуляет provenance, но не меняет содержимое материала");
  r = await bankCreate({ prompt: "Временный вопрос для проверки provenance", explanation: "Будет удалён из банка напрямую в БД.", options: [{ text: "Да", isCorrect: true }, { text: "Нет" }] }, "A POST временного вопроса qTmp (position 4)");
  const qTmp = r.body.question;
  eq([qTmp.position, qTmp.revision], [4, 1], "qTmp: position=4, revision=1");
  eq((await req("GET", BANK, { cookie: teacherA })).body.total, 4, "в банке A 4 вопроса (добавлен qTmp)");
  r = await api("PUT", T(cid2, k3.id), { cookie: teacherA, body: matBody([{ bankQuestionId: qTmp.id }, { prompt: "Ручной сосед", explanation: "", options: [{ text: "Ок", isCorrect: true }, { text: "Не ок" }] }], { title: "Материал с временным вопросом" }) }, 200, "PUT материала в k3: bank qTmp + ручной вопрос");
  const matTmp = r.body.material;
  eq([matTmp.revision, matTmp.questionCount], [1, 2], "временный материал: revision 1, questionCount=2");
  checkBankCopy(matTmp.questions[0], qTmp, "временный материал / вопрос 1 (qTmp)", 1);
  const tmpQBefore = structuredClone(matTmp.questions[0]);
  eq((await pool.query("DELETE FROM question_bank_questions WHERE id=$1", [qTmp.id])).rowCount, 1, "SQL: удалён только вопрос банка qTmp");
  await api("GET", `${BANK}/${qTmp.id}`, { cookie: teacherA }, 404, "удалённый qTmp → 404", "BANK_QUESTION_NOT_FOUND");
  eq((await req("GET", BANK, { cookie: teacherA })).body.items.map((q) => q.id), [q1.id, q2.id, q3.id], "банк A снова [q1, q2, q3]");
  r = await api("GET", T(cid2, k3.id), { cookie: teacherA }, 200, "GET материала после удаления вопроса банка");
  const matTmpAfter = r.body.material;
  ok(matTmpAfter !== null, "материал существует после удаления вопроса банка");
  eq([matTmpAfter.revision, matTmpAfter.questionCount, matTmpAfter.maxScore, matTmpAfter.title], [1, 2, 2, "Материал с временным вопросом"], "материал: revision/questionCount/maxScore/title не изменились");
  eq({ id: matTmpAfter.questions[0].id, position: matTmpAfter.questions[0].position, prompt: matTmpAfter.questions[0].prompt, explanation: matTmpAfter.questions[0].explanation, options: matTmpAfter.questions[0].options, correctOptionId: matTmpAfter.questions[0].correctOptionId }, { id: tmpQBefore.id, position: tmpQBefore.position, prompt: tmpQBefore.prompt, explanation: tmpQBefore.explanation, options: tmpQBefore.options, correctOptionId: tmpQBefore.correctOptionId }, "копия вопроса в материале не изменилась: id/prompt/explanation/варианты/correctOptionId те же");
  eq([matTmpAfter.questions[0].copiedFromBankQuestionId, matTmpAfter.questions[0].copiedFromBankRevision], [null, null], "provenance обнулена (SET NULL): copiedFromBankQuestionId/Revision = null");
  eq(matTmpAfter.questions[1], matTmp.questions[1], "ручной сосед не изменился");
  eq([matTmpAfter.blocks, matTmpAfter.sections], [matTmp.blocks, matTmp.sections], "блоки и разделы материала не изменились");
  eq((await pool.query("SELECT source_bank_question_id, source_bank_revision, prompt, explanation FROM learning_theory_questions WHERE id=$1", [tmpQBefore.id])).rows[0], { source_bank_question_id: null, source_bank_revision: null, prompt: tmpQBefore.prompt, explanation: tmpQBefore.explanation }, "БД: provenance NULL, prompt/explanation на месте");
  eq((await pool.query("SELECT count(*)::int AS c FROM learning_theory_options WHERE question_id=$1", [tmpQBefore.id])).rows[0].c, 2, "БД: 2 варианта вопроса материала целы");
  eq((await pool.query("SELECT count(*)::int AS c FROM question_bank_options WHERE question_id=$1", [qTmp.id])).rows[0].c, 0, "БД: варианты удалённого вопроса банка удалены каскадом");
  const sTmp = (await api("GET", S(cid2, k3.id), { cookie: s2.cookie }, 200, "student GET материала с удалённым bank-источником")).body;
  eq([sTmp.questions[0].prompt, sTmp.questions[0].options.map((o) => o.text)], [tmpQBefore.prompt, tmpQBefore.options.map((o) => o.text)], "ученик по-прежнему видит вопрос материала после удаления вопроса банка");
  assertNoAnswerKeys(sTmp, "student GET материала с удалённым bank-источником");

  // =========================================================== J. финал
  section("J. Финальная сверка: банки A и B, количества вопросов материалов 1–5");
  eq((await req("GET", BANK, { cookie: teacherA })).body.items.map((q) => [q.id, q.revision]), [[q1.id, 3], [q2.id, 2], [q3.id, 1]], "финальный список банка A: q1 rev 3, q2 rev 2, q3 rev 1");
  eq((await req("GET", BANK, { cookie: teacherB })).body.items.map((q) => [q.id, q.revision]), [[qB1.id, 1], [qB2.id, 1]], "финальный список банка B: только qB1 rev 1, qB2 rev 1");
  await api("GET", `${BANK}/${q1.id}`, { cookie: teacherB }, 404, "B не может прочитать q1 → 404", "BANK_QUESTION_NOT_FOUND");
  await api("GET", `${BANK}/${qB1.id}`, { cookie: teacherA }, 404, "A не может прочитать qB1 → 404", "BANK_QUESTION_NOT_FOUND");
  eq((await pool.query("SELECT count(*)::int AS c FROM question_bank_questions WHERE teacher_id=$1", [userAId])).rows[0].c, 3, "БД: в банке A ровно 3 вопроса");
  const expectedCounts = [["материал 1", cid1, nid1, 2], ["материал 2", cid2, k1.id, 2], ["материал 3", cid1, n2.id, 5], ["материал 4", cid1, n3.id, 3], ["материал 5", cid2, k2.id, 2]];
  for (const [label, cid, nid, expected] of expectedCounts) {
    const m = (await req("GET", T(cid, nid), { cookie: teacherA })).body.material;
    eq([m.questionCount, m.maxScore, m.questions.length, m.questions.map((q) => q.position).join(",")], [expected, expected, expected, Array.from({ length: expected }, (_, i) => i + 1).join(",")], `${label}: questionCount=maxScore=questions.length=${expected}, позиции 1..${expected}`);
  }
  eq(mat3.questions.length + mat4.questions.length, 8, "смешанные материалы 3 и 4 содержат 8 вопросов (bank+manual) суммарно");
}

try {
  await main();
} catch (e) {
  failures.push(`исключение: ${e?.stack ?? e}`);
  console.error(e);
} finally {
  try { await pool.end(); } catch {}
  try { if (adminPool) await adminPool.end(); } catch {}
  if (serverChild && serverChild.exitCode === null) {
    serverChild.kill();
    await new Promise((resolve) => { const t = setTimeout(resolve, 5000); serverChild.once("exit", () => { clearTimeout(t); resolve(); }); });
  }
  if (logFd !== null) { try { fs.closeSync(logFd); } catch {} }
  try {
    const a = new pg.Pool({ connectionString: ADMIN_URL, max: 1 });
    await a.query(`DROP DATABASE IF EXISTS "${DB_NAME}" WITH (FORCE)`);
    await a.end();
    console.log(`\n[synthetic DB ${DB_NAME} удалена; собственный backend на ${PORT} остановлен]`);
  } catch (e) { console.error(`WARN cleanup DB: ${e?.message ?? e}`); }
  console.log(`ИТОГ: пройдено ${passed}, провалено ${failures.length}, пропущено ${skipped.length}`);
  if (failures.length) { console.error("Проваленные проверки:\n- " + failures.join("\n- ")); process.exitCode = 1; }
}
