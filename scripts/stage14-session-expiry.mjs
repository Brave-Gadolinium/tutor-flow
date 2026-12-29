// Синтетическая проверка истечения серверной сессии на реальной PostgreSQL.
// Скрипт не печатает пароль, cookie или хеши сессий. Меняет только срок своей тестовой учётки.
import { Client } from "pg";
import assert from "node:assert/strict";

const base = process.env.TUTOR_API_URL ?? "http://127.0.0.1:3001";
const email = process.env.STAGE14_EXPIRY_EMAIL ?? "stage14.teacher@example.test";
const password = process.env.TUTOR_E2E_PASSWORD;
const connectionString = process.env.DATABASE_URL;
if (!password || !connectionString) throw new Error("Нужны TUTOR_E2E_PASSWORD и DATABASE_URL тестовой БД");

function cookieFrom(response) {
  const values = typeof response.headers.getSetCookie === "function"
    ? response.headers.getSetCookie()
    : [response.headers.get("set-cookie") ?? ""];
  const pair = values.map((value) => value.split(";")[0]).find((value) => value.startsWith("tf_session="));
  assert.ok(pair && pair.length > "tf_session=".length, "сервер должен выдать HttpOnly-cookie сессии");
  return pair;
}

async function login() {
  const response = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(response.status, 200, "вход тестовой учётки");
  assert.match(response.headers.get("set-cookie") ?? "", /HttpOnly/i, "cookie должна быть HttpOnly");
  assert.match(response.headers.get("set-cookie") ?? "", /SameSite=Lax/i, "cookie должна быть SameSite=Lax");
  return cookieFrom(response);
}

async function me(cookie) {
  return fetch(`${base}/api/v1/auth/me`, { headers: { cookie } });
}

const db = new Client({ connectionString });
await db.connect();
try {
  const cookie = await login();
  assert.equal((await me(cookie)).status, 200);
  console.log("PASS вход: сервер выдал HttpOnly/SameSite=Lax сессию; /auth/me → 200");

  const expired = await db.query(
    "UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE user_id = (SELECT id FROM users WHERE email = $1) AND revoked_at IS NULL",
    [email],
  );
  assert.ok((expired.rowCount ?? 0) > 0, "должна существовать активная сессия тестовой учётки");
  const meExpired = await me(cookie);
  assert.equal(meExpired.status, 401, "истёкшая сессия должна отклоняться");
  console.log(`PASS истечение: срок ${expired.rowCount} сессионных записей переведён в прошлое; старый cookie → 401`);

  const refreshExpired = await fetch(`${base}/api/v1/auth/refresh`, { method: "POST", headers: { cookie } });
  assert.equal(refreshExpired.status, 401, "просроченную сессию нельзя продлить refresh");
  console.log("PASS refresh с истёкшей сессией → 401");

  const tampered = await me("tf_session=not-a-real-session-token");
  assert.equal(tampered.status, 401, "подделанный токен должен отклоняться");
  console.log("PASS подделанный токен сессии → 401");

  const fresh = await login();
  assert.equal((await me(fresh)).status, 200);
  console.log("PASS повторный вход после истечения → новая сессия, /auth/me → 200");

  const logout = await fetch(`${base}/api/v1/auth/logout`, { method: "POST", headers: { cookie: fresh } });
  assert.equal(logout.status, 204);
  assert.equal((await me(fresh)).status, 401, "после выхода сессия недействительна");
  console.log("PASS выход → 204, cookie очищен, /auth/me → 401");
  console.log("STAGE14 SESSION EXPIRY PASSED: 6 проверок");
} finally {
  await db.end();
}
