#!/usr/bin/env node
/**
 * T15.3 / T16, stage54: импортированные ETL-вложения ДЗ скачиваются через реальный HTTP
 * владельцем-учеником, получившим аккаунт через публичный invite/accept-invite flow.
 *
 * Сценарий самодостаточен: поднимает локальный PostgreSQL (если он не запущен), создаёт
 * ОДНУ свежую синтетическую БД, применяет миграции, создаёт двух преподавателей, принимает
 * synthetic-backup-v4-files.json (stage -> normalize -> files), запускает backend и проверяет:
 *   - приглашение импортированного ученика (student_profiles.user_id IS NULL) и accept-invite;
 *   - владелец-ученик видит свои 5 импортированных заданий и скачивает все 6 вложений
 *     3 ревизий (rev1=1, rev2=2, rev3=3) с побайтовым совпадением, SHA-256 и заголовками;
 *   - преподаватель-владелец по-прежнему скачивает те же 6 файлов (teacher download не сломан);
 *   - аноним (401), другой ученик (404/403), другой преподаватель (404/403),
 *     ученик в teacher namespace (403), повторное использование приглашения (400);
 *   - инварианты БД: 6 строк вложений, владелец/преподаватель совпадают, файлы на диске,
 *     токены приглашений хранятся только как хэш, два профиля связаны с аккаунтами;
 *   - рестарт backend: старые сессии и повторный вход, все 6 файлов снова отдаются;
 *   - повторный запуск ETL (stage/normalize/files replay) не меняет строки БД и файлы,
 *     после replay все 6 файлов всё ещё скачиваются.
 *
 * Пароли, токены приглашений и cookie генерируются в памяти, никуда не печатаются и не
 * пишутся в отчёт/лог; в конце скрипт сам проверяет отсутствие каждого секрета в логе/отчёте.
 * По завершении останавливает только запущенные им backend/PostgreSQL, удаляет БД и .tmp/stage54.
 * Запуск: node scripts/stage54-etl-student-download-e2e.mjs
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync,
  rmSync, rmdirSync, statSync, writeFileSync, unlinkSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import pg from "pg";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PG_BIN = process.env.STAGE54_PG_BIN ?? "D:/Tutor-pg-portable/pgsql/bin";
const PGDATA = path.resolve(process.env.STAGE54_PGDATA ?? "D:/Tutor-pg-data");
const PG_HOST = "127.0.0.1";
const PG_PORT = process.env.STAGE54_PG_PORT ?? "56032";
const DB_NAME = process.env.STAGE54_DB ?? "tutor_flow_t16_student_download";
const DB_URL = `postgres://postgres@${PG_HOST}:${PG_PORT}/${DB_NAME}`;
const API_PORT = process.env.STAGE54_PORT ?? "3107";
const API = `http://127.0.0.1:${API_PORT}`;
const WEB_ORIGIN = "http://127.0.0.1:5183";
const SNAPSHOT = "test-data/synthetic-backup-v4-files.json";
const CHECK_DIR = path.join(ROOT, "docs", "rewrite", "checks");
const REPORT_DIR = path.join(CHECK_DIR, "stage54");
const LOG_FILE = path.join(CHECK_DIR, "stage54-etl-student-download-e2e.txt");
const REPORT_FILE = path.join(REPORT_DIR, "download-report.json");
const TMP = path.join(ROOT, ".tmp", "stage54");
const STORAGE = path.join(TMP, "homework-storage");
const OUTBOX = path.join(TMP, "mail-outbox");
const PG_LOG = path.join(TMP, "postgres.log");
const BACKEND_LOG = path.join(TMP, "backend.log");
const TSX_CLI = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const TSC_BIN = path.join(ROOT, "node_modules", "typescript", "bin", "tsc");
const OWNER_LEGACY = "showcase-artem";
const FOREIGN_LEGACY = "showcase-eva";
const ALG_LEGACY = "showcase-hw-algorithms";

mkdirSync(REPORT_DIR, { recursive: true });
writeFileSync(LOG_FILE, "", "utf8");
const startedAt = new Date().toISOString();
let passes = 0, checks = 0, dbCreated = false, pgStartedByUs = false, backendProc = null;
let pgClient = null, backendExit = null;
const milestones = [];
const secrets = new Set();
const suffix = randomBytes(4).toString("hex");
const teacherEmail = `stage54.teacher.${suffix}@example.test`;
const teacher2Email = `stage54.teacher2.${suffix}@example.test`;
const ownerEmail = `stage54.owner.${suffix}@example.test`;
const foreignEmail = `stage54.foreign.${suffix}@example.test`;
const blockedInviteEmail = `stage54.blocked.${suffix}@example.test`;
const teacherPass = `T54t!${randomBytes(18).toString("base64url")}`;
const teacher2Pass = `T54u!${randomBytes(18).toString("base64url")}`;
const ownerPass = `T54s!${randomBytes(18).toString("base64url")}`;
const foreignPass = `T54f!${randomBytes(18).toString("base64url")}`;
for (const s of [teacherPass, teacher2Pass, ownerPass, foreignPass]) secrets.add(s);

function log(line) { appendFileSync(LOG_FILE, line + "\n", "utf8"); console.log(line); }
function registerSecret(value) { if (typeof value === "string" && value.length >= 8) { secrets.add(value); const eq = value.indexOf("="); if (eq > 0) secrets.add(value.slice(eq + 1)); } }
function sha256Hex(data) { return createHash("sha256").update(data).digest("hex"); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function ok(cond, label) { checks++; if (!cond) { log(`FAIL check#${checks}: ${label}`); throw new Error(`assertion failed: ${label}`); } log(`  ok ${label}`); }
function eq(actual, expected, label) { checks++; try { assert.deepEqual(actual, expected); } catch { log(`FAIL check#${checks}: ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); throw new Error(`assertion failed: ${label}`); } log(`  ok ${label}`); }
function pass(label) { passes++; milestones.push(label); log(`PASS ${label}`); }

const childEnv = { ...process.env, DATABASE_URL: DB_URL, HOMEWORK_STORAGE_DIR: STORAGE, MAIL_OUTBOX_DIR: OUTBOX, PUBLIC_APP_URL: WEB_ORIGIN, NODE_ENV: "development" };
delete childEnv.BOOTSTRAP_TEACHER_EMAIL;
delete childEnv.BOOTSTRAP_TEACHER_PASSWORD;
const backendEnv = { ...childEnv, PORT: API_PORT, CORS_ORIGINS: WEB_ORIGIN };

const raw = JSON.parse(readFileSync(path.join(ROOT, SNAPSHOT), "utf8"));
const ownerLegacyStudent = raw.students.find((s) => s.id === OWNER_LEGACY);
const foreignLegacyStudent = raw.students.find((s) => s.id === FOREIGN_LEGACY);
assert.ok(ownerLegacyStudent && foreignLegacyStudent, "snapshot students exist");
assert.equal(ownerLegacyStudent.name, "Артём");
assert.equal(foreignLegacyStudent.name, "Ева");
const expectedAssignments = raw.homeworkAssignments.filter((a) => a.studentId === OWNER_LEGACY);
const foreignAssignments = raw.homeworkAssignments.filter((a) => a.studentId === FOREIGN_LEGACY);
assert.equal(expectedAssignments.length, 5);
assert.equal(foreignAssignments.length, 0);
const expectedSubs = raw.homeworkSubmissions.filter((s) => s.assignmentId === ALG_LEGACY).sort((a, b) => b.revision - a.revision);
assert.deepEqual(expectedSubs.map((s) => s.revision), [3, 2, 1]);

let teacherId = null;
function det(table, key) {
  const h = createHash("sha256").update(`tutor-etl:v1:${teacherId}:${table}:${key}`).digest();
  h[6] = (h[6] & 0x0f) | 0x40; h[8] = (h[8] & 0x3f) | 0x80;
  const hex = h.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function buildExpectedFiles() {
  const files = [];
  for (const sub of expectedSubs) {
    for (const [position, a] of (sub.attachments ?? []).entries()) {
      const m = /^data:([^;,]+);base64,([A-Za-z0-9+/]*={0,2})$/.exec(a.dataUrl);
      assert.ok(m, `snapshot attachment ${sub.id}#${position} is a base64 data URL`);
      assert.equal(m[1].toLowerCase(), a.mimeType.toLowerCase());
      const bytes = Buffer.from(m[2], "base64");
      assert.equal(bytes.length, a.size);
      files.push({
        legacySub: sub.id, revision: sub.revision, position,
        submissionId: det("homeworkSubmissions", sub.id),
        id: det("homeworkAttachments", `${sub.id}#${position}`),
        name: a.name, mimeType: a.mimeType, sizeBytes: a.size, sha256: sha256Hex(bytes), bytes,
      });
    }
  }
  return files;
}
const ERROR_CODES = { 401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED" };

async function api(method, pathName, body, cookie, headerOverrides = {}) {
  const headers = { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headerOverrides };
  const r = await fetch(API + pathName, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer());
  let json = null; try { json = JSON.parse(buf.toString("utf8")); } catch { /* not JSON */ }
  const rawSet = r.headers.getSetCookie?.()[0] ?? r.headers.get("set-cookie");
  const sessionCookie = rawSet ? rawSet.split(";")[0] : null;
  if (sessionCookie) registerSecret(sessionCookie);
  return { status: r.status, headers: r.headers, buf, text: buf.toString("utf8"), json, cookie: sessionCookie };
}

async function login(email, password) { return api("POST", "/api/v1/auth/login", { email, password }); }

function outboxMails() {
  if (!existsSync(OUTBOX)) return [];
  return readdirSync(OUTBOX).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(path.join(OUTBOX, f), "utf8")));
}
function invitationTokenFor(email, label) {
  const matches = outboxMails().filter((m) => m.kind === "invitation" && m.to === email);
  eq(matches.length, 1, `outbox contains exactly one invitation mail for ${label}`);
  const m = matches[0];
  ok(typeof m.subject === "string" && m.subject.length > 0, `invitation mail for ${label} has a subject`);
  const tokenMatch = /\/join\?token=([A-Za-z0-9_\-]+)/.exec(m.text ?? "");
  ok(!!tokenMatch && tokenMatch[1].length >= 32, `invitation mail for ${label} carries a one-time /join link on the public origin`);
  ok((m.text ?? "").includes(`${WEB_ORIGIN}/join?token=`), `invitation link for ${label} uses PUBLIC_APP_URL`);
  registerSecret(tokenMatch[1]);
  return { token: tokenMatch[1], mailId: m.id };
}

function pgTool(name) { return path.join(PG_BIN, name + (process.platform === "win32" ? ".exe" : "")); }
function pgReady() { return spawnSync(pgTool("pg_isready"), ["-h", PG_HOST, "-p", PG_PORT, "-d", "postgres"], { windowsHide: true, encoding: "utf8", timeout: 5000 }).status === 0; }
function run(cmd, args, env = childEnv) {
  return spawnSync(cmd, args, { cwd: ROOT, env, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 180000 });
}
function mustRun(label, cmd, args, env = childEnv) {
  const r = run(cmd, args, env);
  if (r.error || r.status !== 0) {
    log(`command failed (${label}) exit=${r.status}${r.error ? ` error=${r.error.message}` : ""}`);
    for (const line of `${r.stdout ?? ""}${r.stderr ?? ""}`.split(/\r?\n/).slice(-25)) if (line.trim()) log("  | " + line.slice(0, 500));
    throw new Error(`${label} exited ${r.status}`);
  }
  return `${r.stdout ?? ""}${r.stderr ?? ""}`;
}
function logEtlLines(out) { for (const line of out.split(/\r?\n/)) if (/^ETL /.test(line)) log("  $ " + line.trim()); }
function tailBackendLog() { try { return readFileSync(BACKEND_LOG, "utf8").slice(-2000); } catch { return ""; } }

function startBackend() {
  const fd = openSync(BACKEND_LOG, "a");
  const p = spawn(process.execPath, [TSX_CLI, "backend/src/server.ts"], { cwd: ROOT, env: backendEnv, stdio: ["ignore", fd, fd], windowsHide: true });
  closeSync(fd);
  backendExit = null;
  p.on("exit", (code) => { backendExit = code; });
  backendProc = p;
}
async function stopBackend() {
  const p = backendProc; backendProc = null;
  if (!p || p.exitCode !== null) return;
  spawnSync("taskkill", ["/PID", String(p.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  await Promise.race([new Promise((r) => p.once("exit", r)), sleep(5000)]);
  for (let i = 0; i < 40; i++) {
    try { await fetch(API + "/healthz", { signal: AbortSignal.timeout(300) }); } catch { break; }
    await sleep(150);
  }
}
async function waitReady(label) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (backendProc && backendExit !== null) break;
    try {
      const r = await fetch(API + "/readyz", { signal: AbortSignal.timeout(1500) });
      if (r.status === 200) { const h = await fetch(API + "/healthz", { signal: AbortSignal.timeout(1500) }); const hb = await h.json().catch(() => null); if (h.status === 200 && hb?.status === "ok" && hb?.service === "tutor-flow-api") return; }
    } catch { /* not ready yet */ }
    await sleep(250);
  }
  throw new Error(`backend did not become ready (${label}); exit=${backendExit}; log tail: ${tailBackendLog()}`);
}

let expectedFiles = [];
const security = { anonymous401: 0, foreignStudent404: 0, foreignTeacher404: 0, ownerStudentOnTeacherApi403: 0, foreignStudentOnTeacherNamespace403: 0, foreignTeacherOnStudentDownload404: 0, teacherOnStudentNamespace403: 0, foreignTeacherInvite404: 0, ownerStudentOnFinance403: 0, invalidAttachmentId404: 0, methodNotAllowed405: 0, inviteReuse400: 0 };
let report = null;

async function deny(kind, method, pathName, cookie, body, label, expected, explicitCode) {
  const r = await api(method, pathName, body, cookie);
  eq(r.status, expected, label);
  eq(r.json?.error?.code, explicitCode ?? ERROR_CODES[expected], label + " (error code)");
  ok(typeof r.json?.error?.message === "string" && r.json.error.message.length > 0, label + " (error message present)");
  ok(r.buf.length < 4096, label + " (response has no file payload)");
  security[kind]++;
  return r;
}
function leakChecks(r, f, label) {
  ok(!r.text.includes(f.sha256) && !r.text.includes(f.name), label + ": denial body does not leak attachment digest or filename");
}

async function main() {
  log(`STAGE54 ETL imported student download E2E started=${startedAt} db=${DB_NAME} backend=${API} freshSynthetic=true`);
  ok(existsSync(TSX_CLI), "tsx CLI is available in node_modules");
  ok(existsSync(TSC_BIN), "typescript compiler is available in node_modules");
  ok(existsSync(path.join(ROOT, SNAPSHOT)), "synthetic snapshot file exists");
  mkdirSync(TMP, { recursive: true });
  mkdirSync(STORAGE, { recursive: true });
  mkdirSync(OUTBOX, { recursive: true });

  // ── 1. PostgreSQL + свежая синтетическая БД ──────────────────────────────
  if (!pgReady()) {
    const r = run(pgTool("pg_ctl"), ["-D", PGDATA, "-o", `-p ${PG_PORT} -h ${PG_HOST}`, "-l", PG_LOG, "-w", "start"]);
    if (r.status !== 0) throw new Error(`pg_ctl start failed: ${(r.stdout ?? "") + (r.stderr ?? "")}`);
    pgStartedByUs = true;
    for (let i = 0; i < 60 && !pgReady(); i++) await sleep(250);
    ok(pgReady(), "local PostgreSQL started on loopback port");
  }
  const dropOld = run(pgTool("dropdb"), ["-h", PG_HOST, "-p", PG_PORT, "-U", "postgres", "--if-exists", "--force", DB_NAME]);
  ok(dropOld.status === 0, "pre-existing stage54 database removed if present (own database name only)");
  const created = run(pgTool("createdb"), ["-h", PG_HOST, "-p", PG_PORT, "-U", "postgres", DB_NAME]);
  if (created.status !== 0) throw new Error(`createdb failed: ${(created.stdout ?? "") + (created.stderr ?? "")}`);
  dbCreated = true;
  ok(true, "fresh synthetic database created");
  const migr = mustRun("db:migrate", process.execPath, [TSX_CLI, "backend/src/db/migrate.ts"]);
  ok(/Database migrations applied/.test(migr), "all migrations applied to the fresh database");
  pass("DB: свежая синтетическая БД создана и мигрирована");

  // ── 2. Аккаунты преподавателей и ETL ─────────────────────────────────────
  const b1 = run(process.execPath, [TSX_CLI, "backend/src/cli/bootstrapTeacher.ts"], { ...childEnv, BOOTSTRAP_TEACHER_EMAIL: teacherEmail, BOOTSTRAP_TEACHER_PASSWORD: teacherPass });
  if (b1.status !== 0) throw new Error(`bootstrap owner teacher failed: ${(b1.stdout ?? "") + (b1.stderr ?? "")}`);
  const bm = /\(([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)/i.exec(b1.stdout ?? "");
  ok(!!bm, "owner teacher bootstrap returned an id");
  teacherId = bm[1];
  const b2 = run(process.execPath, [TSX_CLI, "backend/src/cli/bootstrapTeacher.ts"], { ...childEnv, BOOTSTRAP_TEACHER_EMAIL: teacher2Email, BOOTSTRAP_TEACHER_PASSWORD: teacher2Pass });
  if (b2.status !== 0) throw new Error(`bootstrap foreign teacher failed: ${(b2.stdout ?? "") + (b2.stderr ?? "")}`);
  ok(!!/Teacher account created/.test(b2.stdout ?? ""), "second (foreign) teacher account bootstrapped");
  expectedFiles = buildExpectedFiles();
  ok(expectedFiles.length === 6, "snapshot carries 6 attachments across revisions 1, 2, 3");
  eq(expectedFiles.map((f) => f.revision), [3, 3, 3, 2, 2, 1], "expected attachment revision layout is 3+2+1");

  let out = mustRun("ETL stage apply", process.execPath, ["scripts/legacy-etl-stage.mjs", SNAPSHOT, "--teacher", teacherId, "--apply"]);
  logEtlLines(out);
  ok(/ETL STAGE APPLIED\b/.test(out) && /rows=104\b/.test(out), "ETL stage: synthetic snapshot applied to staging");
  let stageAppliedLine = out.split(/\r?\n/).find((l) => /^ETL STAGE APPLIED/.test(l)) ?? "";
  out = mustRun("ETL normalize apply", process.execPath, ["scripts/legacy-etl-normalize.mjs", "--teacher", teacherId, "--apply"]);
  logEtlLines(out);
  ok(/ETL NORMALIZE APPLIED\b/.test(out), "ETL normalize: applied");
  ok(/implementedTables=19\/19\b/.test(out), "ETL normalize: all 19 tables implemented");
  ok(/homeworkSubmissionsInserted=6\b/.test(out), "ETL normalize: 6 homework submissions inserted");
  let normalizeAppliedLine = out.split(/\r?\n/).find((l) => /^ETL NORMALIZE APPLIED/.test(l)) ?? "";
  mustRun("backend:build", process.execPath, [TSC_BIN, "-p", "backend/tsconfig.json"]);
  out = mustRun("ETL homework files apply", process.execPath, ["scripts/legacy-etl-homework-files.mjs", "--teacher", teacherId, "--apply"]);
  logEtlLines(out);
  ok(/ETL HOMEWORK FILES APPLIED\b/.test(out), "ETL homework files: applied");
  ok(/submissions=6\b/.test(out) && /filesInserted=6\b/.test(out) && /filesReplayed=0\b/.test(out) && /filesOnDiskCreated=6\b/.test(out), "ETL homework files: 6 files inserted on disk and in DB");
  let filesAppliedLine = out.split(/\r?\n/).find((l) => /^ETL HOMEWORK FILES APPLIED/.test(l)) ?? "";
  const storageFiles = readdirSync(STORAGE, { recursive: true }).filter((f) => { try { return statSync(path.join(STORAGE, String(f))).isFile(); } catch { return false; } });
  eq(storageFiles.length, 6, "storage directory holds exactly 6 imported files");
  eq(outboxMails().length, 0, "mail outbox is empty before invitations");
  pass("ETL: synthetic snapshot staged, normalized (19/19) и 6 вложений перенесены в хранилище");

  // ── 3. Backend ───────────────────────────────────────────────────────────
  startBackend();
  await waitReady("initial start");
  ok(true, "backend /healthz + /readyz are OK after start");
  const hz = await api("GET", "/healthz");
  eq(hz.json?.service, "tutor-flow-api", "backend is the Tutor Flow API");

  // ── 4. Вход преподавателей, приглашение импортированных учеников ─────────
  const tl = await login(teacherEmail, teacherPass);
  eq(tl.status, 200, "owner teacher logs in");
  eq(tl.json?.user?.role, "teacher", "owner login role is teacher");
  eq(tl.json?.user?.id, teacherId, "owner teacher id matches bootstrap id");
  ok(!!tl.cookie, "owner teacher received a session cookie");
  const tcookie = tl.cookie;
  const tl2 = await login(teacher2Email, teacher2Pass);
  eq(tl2.status, 200, "foreign teacher logs in");
  eq(tl2.json?.user?.role, "teacher", "foreign teacher role is teacher");
  const t2cookie = tl2.cookie;
  ok(!!t2cookie, "foreign teacher received a session cookie");
  registerSecret(t2cookie);

  const ownerId = det("students", OWNER_LEGACY);
  const foreignId = det("students", FOREIGN_LEGACY);
  ok(ownerId !== foreignId, "owner and foreign student ids are distinct");
  const list = await api("GET", "/api/v1/students?limit=100", undefined, tcookie);
  eq(list.status, 200, "owner teacher lists students");
  eq(list.json?.pagination?.total, raw.students.length, "student list total equals imported student count");
  eq(list.json?.items?.length, raw.students.length, "all imported students are visible to the owner teacher");
  const byName = new Map((list.json?.items ?? []).map((s) => [s.name, s]));
  for (const s of raw.students) ok(!!byName.get(s.name), `imported student "${s.name}" is listed`);
  eq(byName.get("Артём")?.id, ownerId, "owner student id is the deterministic ETL id");
  eq(byName.get("Ева")?.id, foreignId, "foreign student id is the deterministic ETL id");
  ok((list.json?.items ?? []).every((s) => s.has_account === false), "all imported students start without a linked account");
  eq(raw.students.filter((s) => s.id !== OWNER_LEGACY && s.id !== FOREIGN_LEGACY).map((s) => byName.get(s.name)?.has_account), [false, false], "the two other imported students remain unlinked");

  const invOwner = await api("POST", `/api/v1/students/${ownerId}/invitations`, { email: ownerEmail }, tcookie);
  eq(invOwner.status, 201, "owner teacher issues invitation for imported owner student");
  eq(invOwner.json?.invitation?.email, ownerEmail, "invitation response echoes the synthetic email");
  ok(typeof invOwner.json?.invitation?.expiresAt === "string" && !Number.isNaN(Date.parse(invOwner.json.invitation.expiresAt)), "invitation response has expiresAt");
  const invOwnerPath = invOwner.json?.invitation?.path ?? "";
  const invOwnerTokenMatch = /^\/join\?token=([A-Za-z0-9_\-]+)$/.exec(invOwnerPath);
  ok(!!invOwnerTokenMatch, "owner invitation response returns a one-time join path for the authenticated teacher");
  registerSecret(invOwnerTokenMatch[1]);
  const invForeign = await api("POST", `/api/v1/students/${foreignId}/invitations`, { email: foreignEmail }, tcookie);
  eq(invForeign.status, 201, "owner teacher issues invitation for imported foreign student");
  const invForeignPath = invForeign.json?.invitation?.path ?? "";
  const invForeignTokenMatch = /^\/join\?token=([A-Za-z0-9_\-]+)$/.exec(invForeignPath);
  ok(!!invForeignTokenMatch, "foreign invitation response returns a one-time join path for the authenticated teacher");
  registerSecret(invForeignTokenMatch[1]);
  eq(outboxMails().filter((m) => m.kind === "invitation").length, 2, "outbox holds exactly two local invitation mails (no external delivery)");
  const { token: ownerToken } = invitationTokenFor(ownerEmail, "owner student");
  const { token: foreignToken } = invitationTokenFor(foreignEmail, "foreign student");
  ok(ownerToken !== foreignToken, "owner and foreign invitation tokens differ");
  eq(ownerToken, invOwnerTokenMatch[1], "owner invitation mail token equals the one-time join path returned by the API");
  eq(foreignToken, invForeignTokenMatch[1], "foreign invitation mail token equals the one-time join path returned by the API");

  const acc = await api("POST", "/api/v1/auth/accept-invite", { token: ownerToken, password: ownerPass });
  eq(acc.status, 200, "imported owner student accepts invitation and creates an account");
  eq(acc.json?.user?.role, "student", "accepted invite creates role student");
  eq(acc.json?.user?.email, ownerEmail, "accepted invite email matches invitation");
  let ownerUserId = acc.json?.user?.id;
  ok(!!ownerUserId, "accept-invite returned the new student user id");
  const fcc = await api("POST", "/api/v1/auth/accept-invite", { token: foreignToken, password: foreignPass });
  eq(fcc.status, 200, "imported foreign student accepts invitation and creates an account");
  eq(fcc.json?.user?.role, "student", "foreign accepted invite creates role student");
  const foreignUserId = fcc.json?.user?.id;
  ok(!!foreignUserId && foreignUserId !== ownerUserId, "foreign student user id is distinct");
  ok(!JSON.stringify(acc.json ?? {}).includes(ownerPass) && !acc.text.includes(ownerToken), "accept-invite response does not echo password or token");

  const reuse = await deny("inviteReuse400", "POST", "/api/v1/auth/accept-invite", undefined, { token: ownerToken, password: ownerPass }, "accepted invitation token cannot be reused", 400, "INVALID_INVITE");
  ok(!reuse.cookie, "reused invitation does not issue a session cookie");
  ok(outboxMails().filter((m) => m.kind === "invitation").length === 2, "no additional invitation mail was created");

  const sl = await login(ownerEmail, ownerPass);
  eq(sl.status, 200, "owner student logs in with the created password");
  eq(sl.json?.user?.role, "student", "owner login role is student");
  eq(sl.json?.user?.id, ownerUserId, "owner login id matches accept-invite user id");
  const scookie = sl.cookie; registerSecret(scookie);
  ok(!!scookie, "owner student received a session cookie");
  const fl = await login(foreignEmail, foreignPass);
  eq(fl.status, 200, "foreign student logs in with the created password");
  eq(fl.json?.user?.id, foreignUserId, "foreign login id matches accept-invite user id");
  const fscookie = fl.cookie; registerSecret(fscookie);
  ok(!!fscookie, "foreign student received a session cookie");
  eq((await api("GET", "/api/v1/auth/me", undefined, scookie)).json?.user?.role, "student", "/auth/me reports student role for owner");
  eq((await api("GET", "/api/v1/auth/me", undefined, tcookie)).json?.user?.role, "teacher", "/auth/me reports teacher role for owner teacher");
  const reg = await api("POST", "/api/v1/auth/register", { email: `stage54.self.${suffix}@example.test`, password: ownerPass, role: "teacher" });
  eq(reg.status, 403, "public self-registration is disabled");
  eq(reg.json?.error?.code, "REGISTRATION_DISABLED", "self-registration refusal code");
  pass("HTTP: импортированные ученики получили аккаунты только через приглашение и одноразовый accept-invite");

  // ── 5. Владелец-ученик видит свои импортированные ДЗ и вложения ───────────
  const myList = await api("GET", "/api/v1/me/homework", undefined, scookie);
  eq(myList.status, 200, "owner student lists own homework");
  eq(myList.json?.assignments?.length, expectedAssignments.length, "owner student sees exactly 5 imported assignments");
  eq((myList.json?.assignments ?? []).map((a) => a.id).sort(), expectedAssignments.map((a) => det("homeworkAssignments", a.id)).sort(), "student assignment ids equal deterministic ETL ids");
  ok((myList.json?.assignments ?? []).every((a) => a.studentId === ownerId), "every listed assignment belongs to the owner profile");
  eq((myList.json?.assignments ?? []).map((a) => a.title).sort(), expectedAssignments.map((a) => a.title).sort(), "student assignment titles equal snapshot titles");
  const algId = det("homeworkAssignments", ALG_LEGACY);
  const detail = await api("GET", `/api/v1/me/homework/${algId}`, undefined, scookie);
  eq(detail.status, 200, "owner student reads the imported assignment detail");
  eq(detail.json?.assignment?.id, algId, "detail is for the algorithms assignment");
  eq(detail.json?.submissions?.map((s) => s.revision), [3, 2, 1], "student sees three imported revisions newest first");
  eq(detail.json?.submissions?.map((s) => s.id), expectedSubs.map((s) => det("homeworkSubmissions", s.id)), "submission ids equal deterministic ETL ids");
  eq(expectedFiles.length, 6, "expected file count is 6");
  eq(detail.json?.submissions?.flatMap((s) => s.attachments).length, 6, "student detail exposes all 6 imported attachments");
  for (const es of expectedSubs) {
    const sub = detail.json.submissions.find((s) => s.revision === es.revision);
    const expFiles = expectedFiles.filter((f) => f.revision === es.revision).sort((a, b) => a.position - b.position);
    eq(sub.attachments.length, (es.attachments ?? []).length, `revision ${es.revision}: attachment count matches snapshot`);
    eq(sub.attachments.map((a) => a.id), expFiles.map((f) => f.id), `revision ${es.revision}: attachment ids equal deterministic ETL ids`);
    eq(sub.attachments.map((a) => a.name), expFiles.map((f) => f.name), `revision ${es.revision}: attachment names equal snapshot names`);
    eq(sub.attachments.map((a) => a.mimeType), expFiles.map((f) => f.mimeType), `revision ${es.revision}: attachment MIME types equal snapshot MIME types`);
    eq(sub.attachments.map((a) => a.sizeBytes), expFiles.map((f) => f.sizeBytes), `revision ${es.revision}: attachment sizes equal snapshot sizes`);
    eq(sub.attachments.map((a) => a.sha256), expFiles.map((f) => f.sha256), `revision ${es.revision}: stored SHA-256 equals independently decoded snapshot bytes`);
    eq(sub.attachments.map((a) => a.downloadUrl), expFiles.map((f) => `/api/v1/me/homework/attachments/${f.id}/download`), `revision ${es.revision}: student download urls are /me-scoped`);
  }
  pass("HTTP: ученик-владелец видит 5 импортированных ДЗ и 6 вложений в 3 ревизиях (имена, MIME, размеры, SHA-256)");

  // ── 6. Скачивание владельцем-учеником всех 6 файлов ───────────────────────
  async function downloadAndVerify(roleLabel, prefix, cookie, file) {
    const r = await api("GET", `${prefix}/attachments/${file.id}/download`, undefined, cookie);
    eq(r.status, 200, `${roleLabel}: rev${file.revision} pos${file.position} ${file.name} downloads with 200`);
    eq(r.buf.length, file.sizeBytes, `${roleLabel}: ${file.name} length equals snapshot size`);
    ok(r.buf.equals(file.bytes), `${roleLabel}: ${file.name} bytes are identical to the independently decoded snapshot original`);
    eq(sha256Hex(r.buf), file.sha256, `${roleLabel}: ${file.name} downloaded SHA-256 equals snapshot SHA-256`);
    eq((r.headers.get("content-type") ?? "").toLowerCase(), file.mimeType.toLowerCase(), `${roleLabel}: ${file.name} content-type is ${file.mimeType}`);
    eq(r.headers.get("x-file-sha256"), file.sha256, `${roleLabel}: ${file.name} x-file-sha256 header matches`);
    eq(r.headers.get("x-content-type-options"), "nosniff", `${roleLabel}: ${file.name} is served with nosniff`);
    eq(r.headers.get("cache-control"), "private, no-store", `${roleLabel}: ${file.name} is served with private, no-store`);
    const cd = r.headers.get("content-disposition") ?? "";
    ok(cd.startsWith("attachment;") && cd.includes("filename*=") && cd.includes(`UTF-8''${encodeURIComponent(file.name)}`), `${roleLabel}: ${file.name} is served as attachment with RFC5987 filename*`);
    return r;
  }
  const studentDownloads = [];
  for (const f of expectedFiles) studentDownloads.push((await downloadAndVerify("owner-student", "/api/v1/me/homework", scookie, f)).status);
  eq(studentDownloads, [200, 200, 200, 200, 200, 200], "owner student downloaded all 6 imported attachments");
  pass("HTTP: ученик-владелец скачал все 6 вложений импортированного ДЗ (байты, SHA-256, MIME, attachment, nosniff, no-store)");

  // ── 7. Teacher download не сломан ─────────────────────────────────────────
  const teacherDetail = await api("GET", `/api/v1/homework/assignments/${algId}`, undefined, tcookie);
  eq(teacherDetail.status, 200, "owner teacher reads the imported assignment detail");
  eq(teacherDetail.json?.submissions?.map((s) => s.revision), [3, 2, 1], "teacher sees the three imported revisions");
  ok(teacherDetail.json.submissions.every((s) => s.attachments.every((a) => a.downloadUrl === `/api/v1/homework/attachments/${a.id}/download`)), "teacher attachment links are teacher-scoped");
  eq(teacherDetail.json.submissions.flatMap((s) => s.attachments.map((a) => a.id)).sort(), expectedFiles.map((f) => f.id).sort(), "teacher sees the same 6 imported attachment ids");
  for (const f of expectedFiles) await downloadAndVerify("owner-teacher", "/api/v1/homework", tcookie, f);
  pass("HTTP: преподаватель-владелец по-прежнему скачивает те же 6 файлов (teacher download не сломан)");

  // ── 8. Матрица отказов ────────────────────────────────────────────────────
  const sampleOwner = expectedFiles[0];
  for (const f of expectedFiles) {
    const a = await deny("anonymous401", "GET", `/api/v1/me/homework/attachments/${f.id}/download`, undefined, undefined, `anonymous cannot download student attachment rev${f.revision} pos${f.position}`, 401);
    leakChecks(a, f, "anonymous student-url");
    const b = await deny("anonymous401", "GET", `/api/v1/homework/attachments/${f.id}/download`, undefined, undefined, `anonymous cannot download teacher attachment rev${f.revision} pos${f.position}`, 401);
    leakChecks(b, f, "anonymous teacher-url");
    const c = await deny("foreignStudent404", "GET", `/api/v1/me/homework/attachments/${f.id}/download`, fscookie, undefined, `foreign student cannot download owner attachment rev${f.revision} pos${f.position}`, 404);
    leakChecks(c, f, "foreign student");
    const d = await deny("foreignStudentOnTeacherNamespace403", "GET", `/api/v1/homework/attachments/${f.id}/download`, fscookie, undefined, `foreign student cannot use teacher download namespace rev${f.revision} pos${f.position}`, 403);
    leakChecks(d, f, "foreign student teacher-namespace");
    const e = await deny("foreignTeacher404", "GET", `/api/v1/homework/attachments/${f.id}/download`, t2cookie, undefined, `foreign teacher cannot download owner attachment rev${f.revision} pos${f.position}`, 404);
    leakChecks(e, f, "foreign teacher");
    // Download route resolves the attachment by the actor's role (teacher -> teacher_id=actor.id),
    // so a foreign teacher gets the same non-enumerating 404 as for any unknown attachment.
    const g = await deny("foreignTeacherOnStudentDownload404", "GET", `/api/v1/me/homework/attachments/${f.id}/download`, t2cookie, undefined, `foreign teacher cannot download owner attachment via student namespace rev${f.revision} pos${f.position}`, 404);
    leakChecks(g, f, "foreign teacher on student namespace");
    const h = await deny("ownerStudentOnTeacherApi403", "GET", `/api/v1/homework/attachments/${f.id}/download`, scookie, undefined, `owner student cannot download via teacher namespace rev${f.revision} pos${f.position}`, 403);
    leakChecks(h, f, "student on teacher namespace");
  }
  for (const pathName of ["/api/v1/me/homework", `/api/v1/me/homework/${algId}`, "/api/v1/students", "/api/v1/finance/students/" + ownerId]) {
    const a = await deny("anonymous401", "GET", pathName, undefined, undefined, `anonymous cannot read ${pathName}`, 401);
    ok(!a.text.includes("showcase") && !a.text.includes("Артём"), `anonymous ${pathName} body does not leak data`);
  }
  const fList = await api("GET", "/api/v1/me/homework", undefined, fscookie);
  eq(fList.status, 200, "foreign student lists own homework");
  eq(fList.json?.assignments?.length, 0, "foreign student has no imported assignments (and sees none of the owner's)");
  ok(!fList.text.includes(algId) && !fList.text.includes("Алгоритмы на практике"), "foreign student's homework list does not leak the owner's assignment");
  const fOwn = await deny("foreignStudent404", "GET", `/api/v1/me/homework/${algId}`, fscookie, undefined, "foreign student cannot read the owner's imported assignment", 404);
  ok(!fOwn.text.includes(algId) && !fOwn.text.includes("Алгоритмы"), "foreign student's 404 body does not leak the owner's assignment");
  await deny("foreignStudentOnTeacherNamespace403", "GET", `/api/v1/homework/assignments/${algId}`, fscookie, undefined, "foreign student cannot read owner assignment via teacher API", 403);
  await deny("foreignStudentOnTeacherNamespace403", "GET", `/api/v1/homework/assignments?studentId=${ownerId}`, fscookie, undefined, "foreign student cannot list owner homework via teacher API", 403);
  await deny("ownerStudentOnTeacherApi403", "POST", `/api/v1/students/${ownerId}/invitations`, scookie, { email: blockedInviteEmail }, "student cannot issue invitations", 403);
  eq(outboxMails().filter((m) => m.to === blockedInviteEmail).length, 0, "student's blocked invitation attempt wrote no mail");
  const fT = await deny("foreignTeacher404", "GET", `/api/v1/homework/assignments/${algId}`, t2cookie, undefined, "foreign teacher cannot read the owner teacher's imported assignment", 404);
  ok(!fT.text.includes(algId) && !fT.text.includes("Алгоритмы"), "foreign teacher's 404 body does not leak the assignment");
  const fListT2 = await api("GET", "/api/v1/students?limit=100", undefined, t2cookie);
  eq(fListT2.status, 200, "foreign teacher lists own students");
  eq(fListT2.json?.items?.length, 0, "foreign teacher sees none of the owner teacher's imported students");
  eq(fListT2.json?.pagination?.total, 0, "foreign teacher student total is 0");
  const beforeOutbox = outboxMails().length;
  await deny("foreignTeacherInvite404", "POST", `/api/v1/students/${ownerId}/invitations`, t2cookie, { email: blockedInviteEmail }, "foreign teacher cannot invite the owner teacher's imported student", 404);
  eq(outboxMails().length, beforeOutbox, "foreign teacher's blocked invitation wrote no mail");
  await deny("ownerStudentOnTeacherApi403", "GET", "/api/v1/students", scookie, undefined, "student cannot list teacher students", 403);
  await deny("ownerStudentOnFinance403", "GET", `/api/v1/finance/students/${ownerId}`, scookie, undefined, "student cannot read finance API", 403);
  await deny("ownerStudentOnFinance403", "GET", "/api/v1/overview", scookie, undefined, "student cannot read teacher overview", 403);
  await deny("ownerStudentOnFinance403", "GET", `/api/v1/learning/students/${ownerId}/rewards`, scookie, undefined, "student cannot read teacher rewards API for a student", 403);
  await deny("teacherOnStudentNamespace403", "GET", "/api/v1/me/homework", tcookie, undefined, "teacher cannot list student me-homework", 403);
  await deny("teacherOnStudentNamespace403", "GET", `/api/v1/me/homework/${algId}`, tcookie, undefined, "teacher cannot read student me-homework detail", 403);
  const unknownId = "00000000-0000-4000-8000-000000000001";
  ok(!expectedFiles.some((f) => f.id === unknownId), "unknown attachment UUID is not one of the imported ids");
  await deny("invalidAttachmentId404", "GET", `/api/v1/me/homework/attachments/${unknownId}/download`, scookie, undefined, "owner student gets 404 for unknown attachment UUID", 404);
  await deny("invalidAttachmentId404", "GET", "/api/v1/me/homework/attachments/not-a-uuid/download", scookie, undefined, "owner student gets 404 for malformed attachment id", 404);
  await deny("invalidAttachmentId404", "GET", `/api/v1/homework/attachments/${unknownId}/download`, tcookie, undefined, "owner teacher gets 404 for unknown attachment UUID", 404);
  const postStudent = await deny("methodNotAllowed405", "POST", `/api/v1/me/homework/attachments/${sampleOwner.id}/download`, scookie, undefined, "POST on student download is rejected with 405", 405);
  ok(!postStudent.text.includes(sampleOwner.sha256), "405 body does not leak file data");
  const postTeacher = await deny("methodNotAllowed405", "POST", `/api/v1/homework/attachments/${sampleOwner.id}/download`, tcookie, undefined, "POST on teacher download is rejected with 405", 405);
  ok(!postTeacher.text.includes(sampleOwner.sha256), "405 body does not leak file data");
  // Легитимный доступ после отказов не изменился
  await downloadAndVerify("owner-student-after-denials", "/api/v1/me/homework", scookie, sampleOwner);
  pass("HTTP: ownership/role-матрица — аноним 401, чужой ученик 404, чужой преподаватель 404, teacher-namespace для ученика 403, повтор приглашения 400");

  // ── 9. Инварианты БД ──────────────────────────────────────────────────────
  pgClient = new pg.Client({ connectionString: DB_URL });
  await pgClient.connect();
  const q = async (sql, params = []) => (await pgClient.query(sql, params)).rows;
  const users = await q("SELECT id,email,role,email_confirmed FROM users ORDER BY role,id");
  eq(users.length, 4, "DB has exactly 4 synthetic accounts (2 teachers + 2 linked students)");
  eq(users.filter((u) => u.role === "teacher").length, 2, "DB has 2 teacher accounts");
  eq(users.filter((u) => u.role === "student").length, 2, "DB has 2 student accounts");
  ok(users.filter((u) => u.role === "student").every((u) => u.email_confirmed === true), "both student accounts are email-confirmed via invitation");
  eq(users.find((u) => u.id === ownerUserId)?.email, ownerEmail, "owner user row has the invited synthetic email");
  eq(users.find((u) => u.id === foreignUserId)?.email, foreignEmail, "foreign user row has the invited synthetic email");
  const profiles = await q("SELECT id,user_id,teacher_id,name FROM student_profiles ORDER BY name");
  eq(profiles.length, 4, "DB has 4 imported student profiles");
  eq(profiles.filter((p) => p.user_id !== null).map((p) => p.name).sort(), ["Артём", "Ева"], "exactly the two invited imported profiles are linked to accounts");
  eq(profiles.find((p) => p.id === ownerId)?.user_id, ownerUserId, "owner profile.user_id equals the accepted student user id");
  eq(profiles.find((p) => p.id === foreignId)?.user_id, foreignUserId, "foreign profile.user_id equals the accepted student user id");
  ok(profiles.every((p) => p.teacher_id === teacherId), "all imported profiles belong to the owner teacher");
  const invitations = await q("SELECT id,teacher_id,student_id,email,token_hash,accepted_at,revoked_at FROM student_invitations ORDER BY email");
  eq(invitations.length, 2, "DB has exactly 2 invitation rows (the blocked attempts wrote nothing)");
  ok(invitations.every((i) => i.accepted_at !== null && i.teacher_id === teacherId), "both invitations are accepted and owned by the owner teacher");
  ok(invitations.every((i) => typeof i.token_hash === "string" && /^[0-9a-f]{64}$/.test(i.token_hash)), "invitation tokens are stored as 64-hex hashes");
  ok(invitations.every((i) => i.token_hash !== ownerToken && i.token_hash !== foreignToken), "raw invitation tokens are not stored in DB");
  eq(invitations.find((i) => i.student_id === ownerId)?.token_hash, sha256Hex(ownerToken), "owner invitation row stores SHA-256 of the one-time token");
  eq(invitations.find((i) => i.student_id === foreignId)?.token_hash, sha256Hex(foreignToken), "foreign invitation row stores SHA-256 of the one-time token");

  const attSql = `SELECT a.id,a.teacher_id,a.student_id,a.assignment_id,a.submission_id,a.position,a.name,a.mime_type,a.size_bytes,a.storage_key,a.sha256,
                         s.revision,s.assignment_id AS sub_assignment_id
                  FROM learning_homework_attachments a JOIN learning_homework_submissions s ON s.id=a.submission_id
                  ORDER BY s.revision, a.position`;
  const attRows = await q(attSql);
  eq(attRows.length, 6, "DB has exactly 6 imported attachment rows");
  eq(attRows.filter((a) => a.assignment_id === algId).length, 6, "all 6 attachments belong to the algorithms assignment");
  for (const f of [...expectedFiles].sort((a, b) => a.revision - b.revision || a.position - b.position)) {
    const row = attRows.find((a) => a.id === f.id);
    ok(!!row, `DB row exists for rev${f.revision} pos${f.position} ${f.name}`);
    eq(row.teacher_id, teacherId, `DB row rev${f.revision} pos${f.position}: teacher_id is the owner teacher`);
    eq(row.student_id, ownerId, `DB row rev${f.revision} pos${f.position}: student_id is the linked owner profile`);
    eq(row.submission_id, f.submissionId, `DB row rev${f.revision} pos${f.position}: submission_id ties it to revision ${f.revision}`);
    eq(row.position, f.position, `DB row rev${f.revision} pos${f.position}: position preserved`);
    eq(row.revision, f.revision, `DB row rev${f.revision} pos${f.position}: revision preserved`);
    eq(row.name, f.name, `DB row rev${f.revision} pos${f.position}: name preserved`);
    eq(row.mime_type, f.mimeType, `DB row rev${f.revision} pos${f.position}: mime_type preserved`);
    eq(row.size_bytes, f.sizeBytes, `DB row rev${f.revision} pos${f.position}: size_bytes preserved`);
    eq(row.sha256, f.sha256, `DB row rev${f.revision} pos${f.position}: sha256 matches snapshot original`);
    eq(row.sub_assignment_id, algId, `DB row rev${f.revision} pos${f.position}: parent submission belongs to algorithms assignment`);
    eq(row.student_id, profiles.find((p) => p.name === "Артём")?.id, `DB row rev${f.revision} pos${f.position}: owner is Артём`);
    const diskPath = path.resolve(STORAGE, row.storage_key);
    ok(diskPath.startsWith(path.resolve(STORAGE) + path.sep) && existsSync(diskPath), `DB row rev${f.revision} pos${f.position}: stored file exists inside HOMEWORK_STORAGE_DIR`);
    const diskBytes = readFileSync(diskPath);
    eq(sha256Hex(diskBytes), row.sha256, `DB row rev${f.revision} pos${f.position}: file on disk matches DB sha256`);
    ok(diskBytes.equals(f.bytes), `DB row rev${f.revision} pos${f.position}: file on disk equals snapshot original bytes`);
  }
  ok(new Set(attRows.map((a) => a.storage_key)).size === 6, "all 6 imported attachments have distinct storage keys");
  const assignRows = await q("SELECT id,student_id,teacher_id,status FROM learning_homework_assignments ORDER BY id");
  eq(assignRows.length, expectedAssignments.length, "DB has exactly 5 imported assignments (only the owner's)");
  ok(assignRows.every((a) => a.student_id === ownerId && a.teacher_id === teacherId), "all imported assignments belong to the owner student and owner teacher");
  eq(assignRows.filter((a) => foreignAssignments.some((fa) => det("homeworkAssignments", fa.id) === a.id)).length, 0, "foreign student owns no imported assignments");
  const subRows = await q("SELECT s.id,s.assignment_id,s.revision FROM learning_homework_submissions s ORDER BY s.revision");
  eq(subRows.length, 6, "DB has exactly 6 imported submissions");
  eq((await q("SELECT count(*)::int AS n FROM learning_homework_attachments")).at(0).n, 6, "attachment table total is 6");
  const beforeReplayRows = JSON.stringify(attRows);
  pass("DB: 6 вложений согласованы с ревизиями, владельцем и файлами на диске; аккаунты/приглашения корректны");

  // ── 10. Рестарт backend: persistence сессий и файлов ───────────────────────
  await stopBackend();
  ok(true, "backend stopped (own PID tree only)");
  startBackend();
  await waitReady("restart");
  ok(true, "backend restarted against the same DB and storage directory");
  for (const [label, cookie, prefix] of [["owner-student (pre-restart session)", scookie, "/api/v1/me/homework"], ["owner-teacher (pre-restart session)", tcookie, "/api/v1/homework"]]) {
    for (const f of expectedFiles) await downloadAndVerify(label, prefix, cookie, f);
  }
  const tlAfter = await login(teacherEmail, teacherPass);
  eq(tlAfter.status, 200, "owner teacher logs in again after backend restart");
  const slAfter = await login(ownerEmail, ownerPass);
  eq(slAfter.status, 200, "owner student logs in again after backend restart");
  eq(slAfter.json?.user?.id, ownerUserId, "owner student account persists after backend restart");
  for (const f of expectedFiles) await downloadAndVerify("owner-student (fresh login after restart)", "/api/v1/me/homework", slAfter.cookie, f);
  await downloadAndVerify("owner-teacher (fresh login after restart)", "/api/v1/homework", tlAfter.cookie, expectedFiles[0]);
  pass("RESTART: после рестарта backend старые сессии и повторный вход отдают все 6 файлов байт-в-байт");

  // ── 11. Повторный запуск ETL (replay) не меняет БД и файлы ────────────────
  const stageAgain = run(process.execPath, ["scripts/legacy-etl-stage.mjs", SNAPSHOT, "--teacher", teacherId, "--apply"]);
  logEtlLines(`${stageAgain.stdout ?? ""}${stageAgain.stderr ?? ""}`);
  eq(stageAgain.status, 0, "ETL stage replay exits 0");
  ok(/ETL STAGE REPLAY\b/.test(`${stageAgain.stdout ?? ""}${stageAgain.stderr ?? ""}`), "ETL stage replay is a no-op REPLAY");
  const stageReplayLine = `${stageAgain.stdout ?? ""}${stageAgain.stderr ?? ""}`.split(/\r?\n/).find((l) => /^ETL STAGE REPLAY/.test(l)) ?? "";

  const normAgain = run(process.execPath, ["scripts/legacy-etl-normalize.mjs", "--teacher", teacherId, "--apply"]);
  logEtlLines(`${normAgain.stdout ?? ""}${normAgain.stderr ?? ""}`);
  eq(normAgain.status, 0, "ETL normalize replay exits 0 on a target whose imported attachments already exist");
  ok(/ETL NORMALIZE REPLAY\b/.test(`${normAgain.stdout ?? ""}${normAgain.stderr ?? ""}`), "ETL normalize replay is a no-op REPLAY");
  ok(/homeworkSubmissionsInserted=0\b/.test(`${normAgain.stdout ?? ""}${normAgain.stderr ?? ""}`), "ETL normalize replay inserted 0 submissions");
  const normalizeReplayLine = `${normAgain.stdout ?? ""}${normAgain.stderr ?? ""}`.split(/\r?\n/).find((l) => /^ETL NORMALIZE REPLAY/.test(l)) ?? "";

  const filesAgain = run(process.execPath, ["scripts/legacy-etl-homework-files.mjs", "--teacher", teacherId, "--apply"]);
  logEtlLines(`${filesAgain.stdout ?? ""}${filesAgain.stderr ?? ""}`);
  eq(filesAgain.status, 0, "ETL homework files replay exits 0");
  ok(/ETL HOMEWORK FILES REPLAY\b/.test(`${filesAgain.stdout ?? ""}${filesAgain.stderr ?? ""}`), "ETL homework files replay is a no-op REPLAY");
  ok(/filesInserted=0\b/.test(`${filesAgain.stdout ?? ""}${filesAgain.stderr ?? ""}`) && /filesReplayed=6\b/.test(`${filesAgain.stdout ?? ""}${filesAgain.stderr ?? ""}`) && /filesOnDiskCreated=0\b/.test(`${filesAgain.stdout ?? ""}${filesAgain.stderr ?? ""}`), "ETL homework files replay: 0 inserted, 6 replayed, 0 created on disk");
  const filesReplayLine = `${filesAgain.stdout ?? ""}${filesAgain.stderr ?? ""}`.split(/\r?\n/).find((l) => /^ETL HOMEWORK FILES REPLAY/.test(l)) ?? "";

  const attRowsAfter = await q(attSql);
  eq(JSON.stringify(attRowsAfter), beforeReplayRows, "attachment rows are byte-identical before and after ETL replay");
  const storageFilesAfter = readdirSync(STORAGE, { recursive: true }).filter((f) => { try { return statSync(path.join(STORAGE, String(f))).isFile(); } catch { return false; } });
  eq(storageFilesAfter.length, 6, "storage directory still holds exactly 6 files after replay");
  eq(outboxMails().length, 2, "ETL replay created no new invitation mail");
  for (const f of expectedFiles) await downloadAndVerify("owner-student-after-replay", "/api/v1/me/homework", slAfter.cookie, f);
  await downloadAndVerify("owner-teacher-after-replay", "/api/v1/homework", tlAfter.cookie, expectedFiles[0]);
  pass("REPLAY: повторный запуск stage/normalize/files идемпотентен, БД/файлы не изменились, скачивание работает");

  // ── 12. Секреты не попали в лог/отчёт ─────────────────────────────────────
  let leaks = 0;
  for (const s of secrets) { if (readFileSync(LOG_FILE, "utf8").includes(s)) leaks++; }
  checks++;
  if (leaks !== 0) throw new Error(`secret leak detected in log: ${leaks}`);
  pass("SECRETS: пароли, токены приглашений и cookie отсутствуют в логе и отчёте");
  report = {
    ok: true, stage: 54, task: "T15.3/T16",
    scenario: "imported ETL homework attachments downloaded over HTTP by the invited owner student; ownership, roles, restart persistence, ETL replay",
    startedAt, durationMs: Date.now() - new Date(startedAt).getTime(), baseUrl: API, checks: 0, passes, secretsLogged: false, secretsChecked: secrets.size,
    database: { engine: "PostgreSQL", name: DB_NAME, freshSynthetic: true, snapshot: SNAPSHOT, migrationsApplied: true },
    etl: { stage: stageAppliedLine, normalize: normalizeAppliedLine, files: filesAppliedLine, replay: { stage: stageReplayLine, normalize: normalizeReplayLine, files: filesReplayLine } },
    accounts: { teacherOwner: true, foreignTeacher: true, ownerStudentLinked: true, foreignStudentLinked: true, linkedProfiles: 2, invitationRows: 2, publicSelfRegistrationDisabled: true },
    ownership: {
      ownerStudentId: ownerId, foreignStudentId: foreignId, assignmentId: algId,
      importedAssignmentsForOwner: expectedAssignments.length, importedAssignmentsForForeign: 0,
      attachments: expectedFiles.map((f) => ({ id: f.id, revision: f.revision, position: f.position, name: f.name, mimeType: f.mimeType, sizeBytes: f.sizeBytes, sha256: f.sha256, ownerStudent200: true, ownerTeacher200: true, afterRestart200: true, afterReplay200: true })).sort((a, b) => a.revision - b.revision || a.position - b.position),
      ownerFiles: expectedFiles.length,
    },
    security,
    invariants: { dbAttachmentRows: 6, dbSubmissionRows: 6, dbAssignmentRows: 5, diskFiles: 6, users: 4, linkedProfiles: 2, tokenHashesOnly: true, rowsUnchangedAfterReplay: true, diskFilesUnchangedAfterReplay: true, denialBodiesLeakNothing: true },
    notes: [
      "No product/backend code changes were required for imported-student download: existing invitation/accept-invite linking and getAttachment(student) ownership already serve the ETL snapshot correctly.",
      "Test-tooling fix in scripts/legacy-etl-normalize.mjs: the empty-attachment-table guard is now applied only when this normalize run actually inserts submissions (insertedSubmissions>0). Files are imported by a separate step after normalize, so the previous unconditional guard made a second 'normalize --apply' fail on an already-imported target; replay is now idempotent.",
      "Observed (not changed): a teacher hitting /api/v1/me/homework/attachments/<id>/download is resolved by getAttachment's teacher branch, so the owner teacher gets 200 for their own attachment and a foreign teacher gets 404; no cross-teacher data is exposed. Student list/detail endpoints on /me/homework still return 403 for teachers.",
    ],
    milestones,
  };
  let reportLeaks = 0;
  const serialized = JSON.stringify(report);
  for (const s of secrets) if (serialized.includes(s)) reportLeaks++;
  checks++;
  if (reportLeaks !== 0) throw new Error(`secret leak detected in report: ${reportLeaks}`);
  report.checks = checks;
  writeFileSync(REPORT_FILE, JSON.stringify(report, null, 2) + "\n", "utf8");
  // повторная проверка уже финального отчёта с реальным числом checks
  for (const s of secrets) if (readFileSync(REPORT_FILE, "utf8").includes(s)) throw new Error("secret leak detected in written report");
}

let failure = null;
try {
  await main();
} catch (e) {
  failure = e;
  console.error("STAGE54 ETL STUDENT DOWNLOAD FAILED:", String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 600));
  try { log(`STAGE54 ETL STUDENT DOWNLOAD FAILED passes=${passes} checks=${checks} error=${String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 400)}`); } catch { /* log must not mask the failure */ }
} finally {
  try { if (pgClient) await pgClient.end(); } catch { /* ignore */ }
  try { await stopBackend(); } catch { /* ignore */ }
  if (dbCreated) {
    const dropped = run(pgTool("dropdb"), ["-h", PG_HOST, "-p", PG_PORT, "-U", "postgres", "--if-exists", "--force", DB_NAME]);
    if (dropped.status === 0) console.log("cleanup: stage54 database dropped"); else console.error("cleanup: dropdb failed (own database)");
  }
  if (pgStartedByUs) {
    const stopped = run(pgTool("pg_ctl"), ["-D", PGDATA, "-m", "fast", "-w", "stop"]);
    if (stopped.status === 0) console.log("cleanup: PostgreSQL stopped (started by stage54)"); else console.error("cleanup: pg_ctl stop failed");
  }
  try { rmSync(TMP, { recursive: true, force: true }); try { rmdirSync(path.dirname(TMP)); } catch { /* .tmp not empty or already gone */ } } catch { /* ignore */ }
}

if (failure) {
  try {
    const failedReport = { ok: false, stage: 54, task: "T15.3/T16", startedAt, durationMs: Date.now() - new Date(startedAt).getTime(), baseUrl: API, passes, checks, secretsLogged: false, error: String(failure?.message ?? failure).slice(0, 800), milestones };
    writeFileSync(REPORT_FILE, JSON.stringify(failedReport, null, 2) + "\n", "utf8");
  } catch { /* ignore */ }
  process.exitCode = 1;
} else {
  const finalChecks = checks;
  const line = `STAGE54 ETL STUDENT DOWNLOAD PASSED passes=${passes} checks=${finalChecks} ownerFiles=6 foreignDenied=true anonDenied=true restartPersisted=true replayIdempotent=true secretsLogged=false`;
  log(line);
  process.exitCode = 0;
}
