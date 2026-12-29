// Часть проверки сохранения данных после перезапуска API-сервера.
// Режим snapshot — снять состояние авторизованного преподавателя до остановки процесса.
// Режим verify — после запуска нового процесса снова войти и сверить всё состояние.
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const mode = process.argv[2];
const file = process.argv[3];
const base = process.env.TUTOR_API_URL ?? "http://127.0.0.1:3002";
const email = process.env.TUTOR_E2E_EMAIL ?? "stage14.teacher@example.test";
const password = process.env.TUTOR_E2E_PASSWORD;
if (!password || !file || !["snapshot", "verify"].includes(mode)) {
  throw new Error("Использование: node scripts/stage14-restart-check.mjs snapshot|verify <state.json>; нужен TUTOR_E2E_PASSWORD");
}

const login = await fetch(`${base}/api/v1/auth/login`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email, password }),
});
assert.equal(login.status, 200, "вход преподавателя");
const cookie = (login.headers.getSetCookie?.() ?? [login.headers.get("set-cookie") ?? ""])
  .map((value) => value.split(";")[0])
  .find((value) => value.startsWith("tf_session="));
assert.ok(cookie, "сервер должен установить сессию");
const userId = (await login.json()).user.id;

async function get(path) {
  const response = await fetch(`${base}${path}`, { headers: { cookie } });
  assert.equal(response.status, 200, `GET ${path}`);
  return response.json();
}

const list = await get("/api/v1/students?limit=100");
const state = { userId, students: [] };
for (const item of [...list.items].sort((a, b) => a.id.localeCompare(b.id))) {
  const detail = await get(`/api/v1/students/${item.id}`);
  state.students.push({ student: detail.student, lessons: detail.lessons });
}
assert.ok(state.students.length > 0, "в тестовой БД должны быть созданные преподавателем ученики");
assert.ok(state.students.some((entry) => entry.lessons.length > 0), "должен существовать хотя бы один урок");

if (mode === "snapshot") {
  writeFileSync(file, JSON.stringify(state, null, 2) + "\n", "utf8");
  console.log(`SNAPSHOT: преподаватель ${email}, учеников ${state.students.length}, уроков ${state.students.reduce((n, e) => n + e.lessons.length, 0)}`);
} else {
  const before = readFileSync(file, "utf8");
  const restored = JSON.stringify(state, null, 2) + "\n";
  assert.equal(restored, before, "после перезапуска должны совпасть преподаватель, ученики, владение и все уроки");
  console.log(`PASS ПЕРЕЗАПУСК: тот же преподаватель, учеников ${state.students.length}, уроков ${state.students.reduce((n, e) => n + e.lessons.length, 0)}; данные и связи совпали байт-в-байт`);
}
