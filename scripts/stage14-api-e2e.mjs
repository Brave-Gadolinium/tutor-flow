/**
 * Реальный HTTP-сценарий многопользовательского контура против PostgreSQL.
 * Секреты и cookie не печатаются. Запускается только против локальной
 * синтетической БД; создаёт новые записи и не удаляет существующие.
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";

const BASE = (process.env.TUTOR_API_URL ?? "http://127.0.0.1:3001").replace(/\/$/, "");
const emailA = process.env.TUTOR_TEACHER_EMAIL ?? "stage14.teacher@example.test";
const passwordA = process.env.TUTOR_TEACHER_PASSWORD ?? process.env.TUTOR_E2E_PASSWORD;
const emailB = process.env.TUTOR_TEACHER_B_EMAIL ?? "stage14.teacher.b@example.test";
const passwordB = process.env.TUTOR_TEACHER_B_PASSWORD ?? process.env.TUTOR_E2E_PASSWORD_B;
if (!passwordA || !passwordB) throw new Error("TUTOR_TEACHER_*_PASSWORD env is required");

const results = [];
let checks = 0;
function expect(value, message) {
  assert.ok(value, message);
  checks += 1;
}
function pass(step) {
  results.push(step);
  console.log(`PASS ${step}`);
}

class Session {
  constructor(label) {
    this.label = label;
    this.cookie = "";
  }
  async call(method, path, body, headers = {}) {
    const response = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(this.cookie ? { cookie: this.cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const setCookies = response.headers.getSetCookie?.() ?? [];
    for (const value of setCookies) {
      const pair = value.split(";")[0];
      if (pair.startsWith("tf_session=")) this.cookie = pair.endsWith("=") ? "" : pair;
    }
    let payload = null;
    const text = await response.text();
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = { raw: text };
      }
    }
    return { status: response.status, payload, headers: response.headers };
  }
}

function errorCode(response) {
  return response.payload?.error?.code;
}
async function expectStatus(response, status, code, label) {
  expect(response.status === status, `${label}: HTTP ${response.status}, expected ${status} (${response.payload?.error?.message ?? response.payload?.raw ?? "no body"})`);
  if (code) expect(errorCode(response) === code, `${label}: expected error code ${code}, got ${errorCode(response)}`);
}

const server = { call: (method, path, body, headers) => new Session("anon").call(method, path, body, headers) };
const teacherA = new Session("teacherA");
const teacherB = new Session("teacherB");

// 0. Доступность сервера и БД.
await expectStatus(await server.call("GET", "/healthz"), 200, undefined, "healthz");
await expectStatus(await server.call("GET", "/readyz"), 200, undefined, "readyz");
pass("API и PostgreSQL отвечают: /healthz, /readyz");

// 1. Публичная регистрация и произвольная роль отключены.
const register = await server.call("POST", "/api/v1/auth/register", { email: "self.registered@example.test", password: "synthetic-password-123", role: "teacher" });
await expectStatus(register, 403, "REGISTRATION_DISABLED", "public register");
await expectStatus(await server.call("GET", "/api/v1/auth/me"), 401, "UNAUTHENTICATED", "anonymous me");
await expectStatus(await server.call("GET", "/api/v1/students?limit=10"), 401, "UNAUTHENTICATED", "anonymous students");
pass("Публичная регистрация и роль из тела запроса отклонены; аноним не читает данные");

// 2. Вход преподавателей. Второй преподаватель нужен для проверки изоляции.
await expectStatus(await server.call("POST", "/api/v1/auth/login", { email: emailA, password: "wrong-password-123" }), 401, "INVALID_CREDENTIALS", "wrong password");
let response = await teacherA.call("POST", "/api/v1/auth/login", { email: emailA, password: passwordA });
await expectStatus(response, 200, undefined, "teacherA login");
expect(response.payload.user.role === "teacher", "teacher A role");
expect(teacherA.cookie.startsWith("tf_session="), "HttpOnly session cookie set for teacher A");
response = await teacherB.call("POST", "/api/v1/auth/login", { email: emailB, password: passwordB });
await expectStatus(response, 200, undefined, "teacherB login");
expect(response.payload.user.role === "teacher", "teacher B role");
expect(teacherB.cookie && teacherB.cookie !== teacherA.cookie, "separate sessions for teachers");
expect(!JSON.stringify(response.payload).includes(passwordB), "login response does not contain password");
pass("Вход преподавателей по паролю; неверный пароль → 401; сессии независимы");

// 3. Преподаватель A создаёт двух учеников с приглашениями.
const suffix = `${Date.now()}-${randomBytes(3).toString("hex")}`;
const studentEmailA = `stage14.student.a.${suffix}@example.test`;
const studentEmailB = `stage14.student.b.${suffix}@example.test`;
const studentEmailOther = `stage14.student.other.${suffix}@example.test`;
const studentPasswordA = randomBytes(18).toString("base64url");
const studentPasswordB = randomBytes(18).toString("base64url");

response = await teacherA.call("POST", "/api/v1/students", {
  name: "  Ученик Серверный Альфа  ",
  contacts: "alpha@example.test",
  notes: "Синтетическая запись этапа 14",
  defaultHourlyRate: 2250,
  invitationEmail: studentEmailA.toUpperCase(),
});
await expectStatus(response, 201, undefined, "create student A");
const studentA = response.payload.student;
const inviteA = response.payload.invitation;
expect(studentA.name === "Ученик Серверный Альфа" && studentA.default_hourly_rate === 2250 && studentA.has_account === false, "normalized student A");
expect(inviteA.email === studentEmailA && inviteA.path.startsWith("/join?token="), "invite path returned for student A");
expect(!JSON.stringify(response.payload).includes("password"), "no password leak on create");

response = await teacherA.call("POST", "/api/v1/students", {
  name: "Ученик Серверный Бета",
  defaultHourlyRate: 1800,
  invitationEmail: studentEmailB,
});
await expectStatus(response, 201, undefined, "create student B");
const studentB = response.payload.student;
const inviteB = response.payload.invitation;

response = await teacherA.call("POST", "/api/v1/students", {
  name: "Ученик Серверный Без Входа",
  invitationEmail: studentEmailOther,
});
await expectStatus(response, 201, undefined, "create student without direct account");
const studentOther = response.payload.student;
const inviteOther = response.payload.invitation;
pass("Создание учеников с приглашением: имя нормализовано, ставка сохранена, ссылка выдана один раз");

// 4. Ошибки валидации и защиты до записи.
await expectStatus(await teacherA.call("POST", "/api/v1/students", { name: "   " }), 400, "VALIDATION_ERROR", "blank name");
await expectStatus(await teacherA.call("POST", "/api/v1/students", { name: "Ставка", defaultHourlyRate: -10 }), 400, "VALIDATION_ERROR", "negative rate");
await expectStatus(await teacherA.call("POST", "/api/v1/students", { name: "Почта", invitationEmail: "не почта" }), 400, "VALIDATION_ERROR", "invalid email");
await expectStatus(await teacherA.call("POST", "/api/v1/students", { name: "Дубликат", invitationEmail: studentEmailA }), 409, "EMAIL_IN_USE", "duplicate email");
await expectStatus(await teacherA.call("POST", "/api/v1/students", "{bad json"), 400, "INVALID_JSON", "malformed JSON");
pass("Валидация API: пустое имя, отрицательная ставка, плохая почта, дубль почты и битый JSON отклонены");

// 5. Изоляция преподавателей и учеников.
response = await teacherB.call("GET", "/api/v1/students?limit=100");
await expectStatus(response, 200, undefined, "teacher B list");
expect(response.payload.items.every((item) => item.id !== studentA.id && item.id !== studentB.id), "teacher B list excludes teacher A students");
await expectStatus(await teacherB.call("GET", `/api/v1/students/${studentA.id}`), 404, "NOT_FOUND", "foreign student get");
await expectStatus(await teacherB.call("GET", `/api/v1/students/${studentA.id}/lessons`), 404, "NOT_FOUND", "foreign lessons");
await expectStatus(await teacherB.call("POST", `/api/v1/students/${studentA.id}/invitations`, { email: `evil.${suffix}@example.test` }), 404, "NOT_FOUND", "foreign invitation");
await expectStatus(await teacherB.call("POST", `/api/v1/students/${studentA.id}/lessons`, { title: "Чужой урок", startsAt: "2027-02-01T10:00:00+03:00", durationMin: 60 }), 404, "NOT_FOUND", "foreign lesson create");
pass("Преподаватель B не видит, не приглашает и не создаёт уроки для учеников преподавателя A (404)");

// 6. Приглашение → собственный аккаунт ученика A; cookie ставится в отдельной сессии.
const tokenA = new URL(inviteA.path, BASE).searchParams.get("token");
const studentSessionA = new Session("studentA");
await expectStatus(await studentSessionA.call("POST", "/api/v1/auth/accept-invite", { token: "0".repeat(64), password: studentPasswordA }), 400, "INVALID_INVITE", "invalid invite");
await expectStatus(await studentSessionA.call("POST", "/api/v1/auth/accept-invite", { token: tokenA, password: "short" }), 400, "VALIDATION_ERROR", "short password");
response = await studentSessionA.call("POST", "/api/v1/auth/accept-invite", { token: tokenA, password: studentPasswordA, role: "teacher" });
await expectStatus(response, 200, undefined, "accept invite A");
expect(response.payload.user.role === "student" && response.payload.user.email === studentEmailA, "accepted user is student with invited email");
expect(studentSessionA.cookie.startsWith("tf_session=") && studentSessionA.cookie !== teacherA.cookie, "separate student cookie");
await expectStatus(await studentSessionA.call("POST", "/api/v1/auth/accept-invite", { token: tokenA, password: studentPasswordA }), 400, "INVALID_INVITE", "reused invite");
pass("Приглашение: ученик создан с ролью student; неверный/повторный токен и короткий пароль отклонены");

// 7. Ученик A читает только свой профиль и занятия. Учительские API закрыты.
response = await studentSessionA.call("GET", "/api/v1/me/learning");
await expectStatus(response, 200, undefined, "student A me/learning");
expect(response.payload.profile.studentId === studentA.id && response.payload.profile.email === studentEmailA, "student A own profile");
expect(Array.isArray(response.payload.lessons) && response.payload.lessons.length === 0, "student A no lessons initially");
await expectStatus(await studentSessionA.call("GET", "/api/v1/students"), 403, "FORBIDDEN", "student list students");
await expectStatus(await studentSessionA.call("POST", "/api/v1/students", { name: "Нельзя" }), 403, "FORBIDDEN", "student create student");
await expectStatus(await studentSessionA.call("POST", `/api/v1/students/${studentA.id}/lessons`, { title: "Нельзя", startsAt: "2027-02-01T10:00:00+03:00", durationMin: 60 }), 403, "FORBIDDEN", "student create lesson");
await expectStatus(await teacherA.call("GET", "/api/v1/me/learning"), 403, "FORBIDDEN", "teacher me learning");
pass("Ученик читает только собственные данные через /me/learning; учительские API отвечают 403");

// 8. Ученик B принимает отдельное приглашение; данные двух учеников не смешиваются.
const tokenB = new URL(inviteB.path, BASE).searchParams.get("token");
const studentSessionB = new Session("studentB");
response = await studentSessionB.call("POST", "/api/v1/auth/accept-invite", { token: tokenB, password: studentPasswordB });
await expectStatus(response, 200, undefined, "accept invite B");
// Повторное приглашение уже привязанному ученику запрещено.
await expectStatus(await teacherA.call("POST", `/api/v1/students/${studentA.id}/invitations`, { email: `again.${suffix}@example.test` }), 409, "ACCOUNT_ALREADY_LINKED", "invite linked student");
await expectStatus(await teacherA.call("POST", `/api/v1/students/${studentOther.id}/invitations`, { email: "not-an-email" }), 400, "VALIDATION_ERROR", "invite bad email");
pass("Второе приглашение для уже привязанного ученика отклонено (409); ученик B подключён отдельно");

// 9. Урок: ownership, идемпотентность, видимость в расписании ученика.
const startsAt = "2027-02-03T10:00:00+03:00";
const lessonBody = { title: "  Серверный урок: пропорции  ", startsAt, durationMin: 60 };
const idemKey = `stage14-${suffix}`;
response = await teacherA.call("POST", `/api/v1/students/${studentA.id}/lessons`, lessonBody, { "x-idempotency-key": idemKey });
await expectStatus(response, 201, undefined, "create lesson first");
const lesson = response.payload.lesson;
expect(lesson.title === "Серверный урок: пропорции" && lesson.studentId === studentA.id && lesson.status === "scheduled" && lesson.durationMin === 60, "lesson normalized");
expect(lesson.startsAt === new Date(startsAt).toISOString(), "startsAt normalized to UTC ISO");
const replay = await teacherA.call("POST", `/api/v1/students/${studentA.id}/lessons`, lessonBody, { "x-idempotency-key": idemKey });
await expectStatus(replay, 200, undefined, "idempotent replay");
expect(replay.payload.lesson.id === lesson.id, "replay returns same lesson id");
const concurrentKey = `stage14-concurrent-${suffix}`;
const concurrent = await Promise.all([0, 1, 2].map(() => teacherA.call("POST", `/api/v1/students/${studentA.id}/lessons`, { title: "Параллельный повтор", startsAt: "2027-02-04T11:00:00+03:00", durationMin: 45 }, { "x-idempotency-key": concurrentKey })));
expect(concurrent.every((r) => r.status === 201 || r.status === 200), "concurrent idempotent statuses");
const concurrentIds = new Set(concurrent.map((r) => r.payload?.lesson?.id));
expect(concurrentIds.size === 1 && !concurrentIds.has(undefined), "concurrent retries produce one lesson id");
await expectStatus(await teacherA.call("POST", `/api/v1/students/${studentA.id}/lessons`, { title: "Без даты", startsAt: "not-a-date", durationMin: 60 }, { "x-idempotency-key": `bad-${suffix}` }), 400, "VALIDATION_ERROR", "invalid startsAt");
await expectStatus(await teacherA.call("POST", `/api/v1/students/${studentA.id}/lessons`, { title: "Слишком коротко", startsAt: "2027-02-03T10:00:00+03:00", durationMin: 5 }, { "x-idempotency-key": `bad-duration-${suffix}` }), 400, "VALIDATION_ERROR", "invalid duration");
await expectStatus(await teacherA.call("POST", `/api/v1/students/${studentA.id}/lessons`, lessonBody, { "x-idempotency-key": "k".repeat(129) }), 400, "VALIDATION_ERROR", "too long idempotency key");
pass("Урок создан; повтор с тем же ключом и три параллельных запроса вернули один id; ошибки валидации отклонены");

response = await teacherA.call("GET", `/api/v1/students/${studentA.id}`);
await expectStatus(response, 200, undefined, "teacher student detail after lessons");
const detailLessons = response.payload.lessons;
expect(detailLessons.length === 2 && detailLessons.some((item) => item.id === lesson.id) && detailLessons.some((item) => item.title === "Параллельный повтор"), "teacher detail shows student A lessons");
response = await teacherA.call("GET", "/api/v1/students?limit=100");
expect(response.payload.items.some((item) => item.id === studentA.id && item.has_account === true && item.default_hourly_rate === 2250), "list reflects linked account with rate");
response = await studentSessionA.call("GET", "/api/v1/me/learning");
await expectStatus(response, 200, undefined, "student A me after lessons");
expect(response.payload.lessons.length === 2 && response.payload.lessons.every((item) => item.studentId === studentA.id), "student A sees only own two lessons");
response = await studentSessionB.call("GET", "/api/v1/me/learning");
await expectStatus(response, 200, undefined, "student B me");
expect(response.payload.profile.studentId === studentB.id && response.payload.profile.email === studentEmailB && response.payload.lessons.length === 0, "student B sees only own empty schedule");
const otherId = new URL(inviteOther.path, BASE); // ссылка не должна попадать в вывод
expect(otherId.searchParams.get("token")?.length > 20, "third invite token was generated");
pass("Изоляция чтения: преподаватель A видит уроки своего ученика; ученики A и B видят каждый только свой профиль и своё расписание");

// 10. Выход завершает серверную сессию. Пароль/почта не в журнале.
await expectStatus(await studentSessionA.call("POST", "/api/v1/auth/logout", {}), 204, undefined, "student A logout");
await expectStatus(await studentSessionA.call("GET", "/api/v1/me/learning"), 401, "UNAUTHENTICATED", "student A after logout");
response = await studentSessionB.call("GET", "/api/v1/me/learning");
await expectStatus(response, 200, undefined, "student B still authenticated");
const relogin = new Session("studentAgain");
await expectStatus(await relogin.call("POST", "/api/v1/auth/login", { email: studentEmailA, password: "wrong-password-123" }), 401, "INVALID_CREDENTIALS", "student wrong password");
response = await relogin.call("POST", "/api/v1/auth/login", { email: studentEmailA, password: studentPasswordA });
await expectStatus(response, 200, undefined, "student login with password");
expect(response.payload.user.role === "student", "login returns student role");
pass("Выход инвалидирует только свою сессию; ученик может войти по заданному паролю");

console.log(`\nSTAGE14 API E2E PASSED: ${results.length} groups, ${checks} assertions; new student ${studentA.id}; lesson ${lesson.id}`);
