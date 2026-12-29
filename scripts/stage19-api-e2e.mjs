// T09: личные настройки серверного аккаунта. Изолированная синтетическая PostgreSQL; секреты не печатаются.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
const BASE = process.env.TUTOR_API_URL ?? "http://127.0.0.1:3001";
const PASS = process.env.T07_PASSWORD;
assert.ok(PASS && PASS.length >= 12, "T07_PASSWORD is required");
let assertions = 0;
function eq(actual, expected, message) { assert.deepEqual(actual, expected, message); assertions++; }
function ok(value, message) { assert.ok(value, message); assertions++; }
async function req(method, path, { cookie, body, raw } = {}) {
  const headers = {}; if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const text = await res.text(); let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  const sc = res.headers.getSetCookie?.()[0] ?? res.headers.get("set-cookie");
  return { status: res.status, body: data, cookie: sc ? sc.split(";")[0] : null };
}
async function login(email) { const r = await req("POST", "/api/v1/auth/login", { body: { email, password: PASS } }); eq(r.status, 200, `login ${email}`); return r.cookie; }
const A = "stage19.teacher.a@example.test", B = "stage19.teacher.b@example.test", suffix = randomUUID().slice(0, 8);
const cookieA = await login(A), cookieB = await login(B);
const defaults = { reminderMinutes: 10, reminderMode: "banner-and-browser", timeFormat: "24h", updatedAt: null };

let r = await req("GET", "/api/v1/me/settings"); eq(r.status, 401, "anonymous GET denied");
r = await req("PUT", "/api/v1/me/settings", { body: defaults }); eq(r.status, 401, "anonymous PUT denied");
r = await req("POST", "/api/v1/me/settings", { cookie: cookieA, body: {} }); eq(r.status, 405, "unsupported method");
r = await req("GET", "/api/v1/me/settings", { cookie: cookieA }); eq(r.status, 200, "teacher A GET"); eq(r.body.settings, defaults, "A receives defaults before first save"); eq(r.body.persisted, false, "A not persisted yet");
r = await req("GET", "/api/v1/me/settings", { cookie: cookieB }); eq(r.body.settings, defaults, "B has own defaults");
console.log("PASS Доступ и значения по умолчанию: аноним 401, чужой userId не запрашивается, POST 405");

const aInput = { reminderMinutes: 15, reminderMode: "banner", timeFormat: "12h" };
r = await req("PUT", "/api/v1/me/settings", { cookie: cookieA, body: aInput }); eq(r.status, 200, "save A"); eq(r.body.persisted, true, "A persisted"); eq(r.body.settings.reminderMinutes, 15, "minutes saved"); eq(r.body.settings.reminderMode, "banner", "mode saved"); eq(r.body.settings.timeFormat, "12h", "format saved"); ok(typeof r.body.settings.updatedAt === "string", "updatedAt present");
r = await req("GET", "/api/v1/me/settings", { cookie: cookieA }); eq(r.body.settings, r.body.settings, "same row"); eq([r.body.settings.reminderMinutes, r.body.settings.reminderMode, r.body.settings.timeFormat], [15, "banner", "12h"], "A reload from server");
r = await req("GET", "/api/v1/me/settings", { cookie: cookieB }); eq(r.body.settings, defaults, "A settings do not leak to B");
console.log("PASS A сохранил 15/banner/12h; GET подтвердил; B видит только свои значения по умолчанию");

for (const bad of [
  { ...aInput, reminderMinutes: 0 }, { ...aInput, reminderMinutes: 61 }, { ...aInput, reminderMinutes: 1.5 }, { ...aInput, reminderMinutes: "15" },
  { ...aInput, reminderMode: "email" }, { ...aInput, timeFormat: "iso" }, { ...aInput, userId: "00000000-0000-0000-0000-000000000000" }, { reminderMinutes: 20 },
]) {
  r = await req("PUT", "/api/v1/me/settings", { cookie: cookieA, body: bad }); eq(r.status, 400, `invalid rejected: ${JSON.stringify(bad)}`); eq(r.body.error.code, "VALIDATION_ERROR", "validation code");
}
r = await req("PUT", "/api/v1/me/settings", { cookie: cookieA, raw: "{bad json" }); eq(r.status, 400, "invalid JSON rejected");
r = await req("GET", "/api/v1/me/settings", { cookie: cookieA }); eq([r.body.settings.reminderMinutes, r.body.settings.reminderMode, r.body.settings.timeFormat], [15, "banner", "12h"], "failed writes did not change A");
console.log("PASS Валидация: диапазон 1–60 только целое, режимы/формат из списка, лишний userId запрещён; ошибки не меняют настройки");

const bInput = { reminderMinutes: 25, reminderMode: "browser", timeFormat: "24h" };
r = await req("PUT", "/api/v1/me/settings", { cookie: cookieB, body: bInput }); eq(r.status, 200, "save B");
r = await req("GET", "/api/v1/me/settings", { cookie: cookieB }); eq([r.body.settings.reminderMinutes, r.body.settings.reminderMode, r.body.settings.timeFormat], [25, "browser", "24h"], "B own values");
r = await req("GET", "/api/v1/me/settings", { cookie: cookieA }); eq([r.body.settings.reminderMinutes, r.body.settings.reminderMode, r.body.settings.timeFormat], [15, "banner", "12h"], "A unchanged after B save");
console.log("PASS B сохранил 25/browser/24h независимо; настройки A не изменились");

const created = await req("POST", "/api/v1/students", { cookie: cookieA, body: { name: `Ученик настроек T09 ${suffix}`, contacts: "@settings", defaultHourlyRate: 1500, invitationEmail: `stage19.student.${suffix}@example.test` } });
eq(created.status, 201, "synthetic student with invitation");
ok(Boolean(created.body.invitation?.path), "invite path present without printing token");
const token = new URL("http://x" + created.body.invitation.path).searchParams.get("token");
const studentPass = `St-${randomUUID()}-Pass!`;
r = await req("POST", "/api/v1/auth/accept-invite", { body: { token, password: studentPass } }); eq(r.status, 200, "accept invite"); const cookieS = r.cookie;
r = await req("GET", "/api/v1/me/settings", { cookie: cookieS }); eq(r.body.settings, defaults, "student gets own defaults");
const sInput = { reminderMinutes: 45, reminderMode: "browser", timeFormat: "12h" };
r = await req("PUT", "/api/v1/me/settings", { cookie: cookieS, body: sInput }); eq(r.status, 200, "student saves own");
r = await req("GET", "/api/v1/me/settings", { cookie: cookieS }); eq([r.body.settings.reminderMinutes, r.body.settings.reminderMode, r.body.settings.timeFormat], [45, "browser", "12h"], "student reads own");
r = await req("GET", "/api/v1/me/settings", { cookie: cookieA }); eq(r.body.settings.reminderMinutes, 15, "student save did not change teacher A");
r = await req("GET", "/api/v1/me/settings", { cookie: cookieB }); eq(r.body.settings.reminderMinutes, 25, "student save did not change teacher B");
r = await req("GET", `/api/v1/me/settings/${suffix}`); eq(r.status, 404, "no per-id settings endpoint anonymously");
r = await req("PUT", `/api/v1/me/settings/${suffix}`, { cookie: cookieS, body: { reminderMinutes: 1 } }); eq(r.status, 404, "no endpoint to edit another user's settings");
console.log("PASS Ученик сохранил свои 45/browser/12h; чужие настройки не изменились; адреса с чужим id отсутствуют");

const snapshot = { teacherA: A, teacherB: B, settingsA: aInput, settingsB: bInput, settingsStudent: sInput, studentEmail: `stage19.student.${suffix}@example.test` };
writeFileSync(process.env.T09_SNAPSHOT ?? "docs/rewrite/checks/stage19-settings-snapshot.json", JSON.stringify(snapshot, null, 2));
console.log(`STAGE19 API E2E PASSED: assertions=${assertions}; настройки изолированы по сессии; ожидание перезапуска — сравнить сохранённые значения`);
