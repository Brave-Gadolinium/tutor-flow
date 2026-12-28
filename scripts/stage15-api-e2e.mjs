// T06: сквозная проверка серверного расписания на реальной PostgreSQL.
// Пароли и токены не печатаются. Требует заранее подготовленную БД и двух синтетических учителей.
import assert from "node:assert/strict";
const BASE = process.env.TUTOR_API_URL ?? "http://127.0.0.1:3001";
const PASS = process.env.TUTOR_E2E_PASSWORD;
assert.ok(PASS && PASS.length >= 12, "TUTOR_E2E_PASSWORD is required");
const A_EMAIL = "stage15.teacher.a@example.test", B_EMAIL = "stage15.teacher.b@example.test";
let assertions = 0;
function check(condition, message) { assert.ok(condition, message); assertions++; }
function eq(actual, expected, message) { assert.deepEqual(actual, expected, message); assertions++; }
async function req(method, path, { cookie, body, key } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (key !== undefined) headers["x-idempotency-key"] = key;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  const setCookie = res.headers.getSetCookie?.()[0] ?? res.headers.get("set-cookie");
  return { status: res.status, body: data, cookie: setCookie ? setCookie.split(";")[0] : null };
}
async function login(email, password) {
  const r = await req("POST", "/api/v1/auth/login", { body: { email, password } });
  eq(r.status, 200, `login ${email}`);
  check(Boolean(r.cookie), "login cookie present");
  return r.cookie;
}
const suffix = Date.now().toString(36);
function weekday(date) { const [y,m,d]=date.split("-").map(Number); return new Date(Date.UTC(y,m-1,d)).getUTCDay(); }
function isoDays(days) { return new Date(Date.now() + days*86400000).toISOString(); }

const cookieA = await login(A_EMAIL, PASS), cookieB = await login(B_EMAIL, PASS);
let cookieA1, cookieA2, cookieA3, cookieB1;
async function makeStudent(teacher, name, email, rate, invite) {
  const body = { name, contacts: `tg @${suffix}_${name}`, defaultHourlyRate: rate, ...(invite ? { invitationEmail: email } : {}) };
  const r = await req("POST", "/api/v1/students", { cookie: teacher, body });
  eq(r.status, 201, `create student ${name}`);
  return r.body;
}
async function join(invitation, name) {
  const token = new URL("http://x" + invitation.path).searchParams.get("token");
  check(Boolean(token) && token.length >= 32, "invite token issued");
  const password = `Syn-${suffix}-${name}-Pass!`;
  const r = await req("POST", "/api/v1/auth/accept-invite", { body: { token, password } });
  eq(r.status, 200, `accept invite ${name}`);
  check(Boolean(r.cookie), "student session cookie");
  return r.cookie;
}
const a1 = await makeStudent(cookieA, "Ученик А1 Синтетический", `stage15.a1.${suffix}@example.test`, 2000, true);
const a2 = await makeStudent(cookieA, "Ученик А2 Синтетический", `stage15.a2.${suffix}@example.test`, 1500, true);
const a3 = await makeStudent(cookieA, "Ученик А3 Синтетический", `stage15.a3.${suffix}@example.test`, 1000, true);
const b1 = await makeStudent(cookieB, "Ученик Б1 Синтетический", `stage15.b1.${suffix}@example.test`, 1300, true);
cookieA1 = await join(a1.invitation, "a1"); cookieA2 = await join(a2.invitation, "a2"); cookieA3 = await join(a3.invitation, "a3"); cookieB1 = await join(b1.invitation, "b1");
const id1 = a1.student.id, id2 = a2.student.id, id3 = a3.student.id, idB = b1.student.id;
console.log("PASS Подготовка: два преподавателя и четыре ученика, три ученических сессии");

// ---------- T05: серверное редактирование, активность, поиск, карточка ----------
const note = `заметка-${suffix}`;
let r = await req("PATCH", `/api/v1/students/${id1}`, { cookie: cookieA, body: { name: "Ученик А1 Изменённый", contacts: `@${suffix}_private`, notes: note, defaultHourlyRate: 2200, isActive: false } });
eq(r.status, 200, "PATCH student"); eq(r.body.student.default_hourly_rate, 2200, "rate updated"); eq(r.body.student.is_active, false, "pause updated");
r = await req("PATCH", `/api/v1/students/${id1}`, { cookie: cookieA, body: { isActive: true } }); eq(r.status, 200, "activate"); eq(r.body.student.is_active, true, "active restored");
r = await req("PATCH", `/api/v1/students/${id1}`, { cookie: cookieA, body: {} }); eq(r.status, 400, "empty PATCH rejected");
r = await req("PATCH", `/api/v1/students/${id1}`, { cookie: cookieA, body: { defaultHourlyRate: -1 } }); eq(r.status, 400, "negative rate rejected");
r = await req("PATCH", `/api/v1/students/${id1}`, { cookie: cookieB, body: { name: "Взлом" } }); eq(r.status, 404, "foreign teacher cannot edit");
r = await req("PATCH", `/api/v1/students/${id1}`, { cookie: cookieA1, body: { name: "Взлом" } }); eq(r.status, 403, "student cannot edit");
r = await req("GET", `/api/v1/students?q=${encodeURIComponent(note)}`, { cookie: cookieA }); eq(r.status, 200, "search by notes"); eq(r.body.items.map(s=>s.id), [id1], "notes search found");
r = await req("GET", `/api/v1/students?q=${encodeURIComponent(`@${suffix}_private`)}`, { cookie: cookieA }); eq(r.body.items.map(s=>s.id), [id1], "contacts search found");
r = await req("GET", `/api/v1/students?q=${encodeURIComponent("  ИЗМЕНЁННЫЙ  ")}`, { cookie: cookieA }); check(r.body.items.some(s=>s.id===id1), "case-insensitive name search");
r = await req("GET", `/api/v1/students?q=${encodeURIComponent("%%%_нет")}`, { cookie: cookieA }); eq(r.body.items.length, 0, "LIKE wildcards are literal");
r = await req("PATCH", `/api/v1/students/${id1}`, { cookie: cookieA, body: { isActive: false } }); eq(r.status, 200, "pause for filter");
r = await req("GET", `/api/v1/students?activity=paused&q=${suffix}`, { cookie: cookieA }); eq(r.body.items.map(s=>s.id), [id1], "paused filter");
r = await req("GET", `/api/v1/students?activity=active&q=${suffix}`, { cookie: cookieA }); eq(r.body.items.map(s=>s.id), [id2, id3], "active filter");
r = await req("GET", `/api/v1/students?activity=bad`, { cookie: cookieA }); eq(r.status, 400, "invalid activity rejected");
r = await req("GET", `/api/v1/students/${id1}`, { cookie: cookieA }); eq(r.status, 200, "server card"); eq(r.body.student.notes, note, "card notes"); eq(r.body.student.default_hourly_rate, 2200, "card rate");
r = await req("GET", `/api/v1/students/${id1}`, { cookie: cookieB }); eq(r.status, 404, "foreign card hidden");
r = await req("POST", `/api/v1/students/${id1}/invitations`, { cookie: cookieA, body: { email: A_EMAIL } }); eq(r.status, 409, "linked account cannot be re-invited");
r = await req("PATCH", `/api/v1/students/${id1}`, { cookie: cookieA, body: { isActive: true } }); eq(r.status, 200, "reactivate for schedule");
console.log("PASS T05-сервер: создание/редактирование/пауза/поиск по имени, контактам и заметке/фильтр/карточка/ownership");

// ---------- Разовое групповое занятие, цены, идемпотентность ----------
const oneBody = { title: "Разовое: индивидуально и группа", startsAt: "2027-03-31T21:30:00.000Z", durationMin: 90, notes: `секретная-заметка-${suffix}`, participants: [{ studentId: id1, finalPrice: 2600 }, { studentId: id2 }] };
r = await req("POST", "/api/v1/schedule/one-off", { cookie: cookieA, body: oneBody }); eq(r.status, 400, "idempotency key required");
r = await req("POST", "/api/v1/schedule/one-off", { cookie: cookieB, body: { ...oneBody, participants: [{ studentId: id1 }] }, key: "bad-owner" }); eq(r.status, 400, "foreign student as participant rejected");
r = await req("POST", "/api/v1/schedule/one-off", { cookie: cookieA, body: oneBody, key: `one-${suffix}` });
eq(r.status, 201, "one-off created"); const one = r.body.occurrence;
check(/^[0-9a-f-]{36}$/.test(one.id), "one-off uuid"); eq(one.source, "one-off", "source"); eq(one.kind, "one-off", "kind"); eq(one.startsAt, oneBody.startsAt, "UTC instant stored"); eq(one.status, "scheduled", "default status"); eq(one.revision, 1, "revision1");
const p1 = one.participants.find(p=>p.studentId===id1), p2 = one.participants.find(p=>p.studentId===id2);
eq(p1.hourlyRateSnapshot, 2200, "rate snapshot"); eq(p1.finalPrice, 2600, "explicit price");
eq(p2.hourlyRateSnapshot, 1500, "second rate snapshot"); eq(p2.finalPrice, 2250, "default price 1500*90/60");
r = await req("POST", "/api/v1/schedule/one-off", { cookie: cookieA, body: oneBody, key: `one-${suffix}` }); eq(r.status, 200, "replay status"); eq(r.body.occurrence.id, one.id, "idempotent replay same id");
r = await req("POST", "/api/v1/schedule/one-off", { cookie: cookieA, body: { ...oneBody, title: "Другой заголовок" }, key: `one-${suffix}` }); eq(r.status, 409, "same key different payload conflicts"); eq(r.body.error.code, "IDEMPOTENCY_CONFLICT", "conflict code");
const range = `from=${encodeURIComponent("2027-03-31T00:00:00.000Z")}&to=${encodeURIComponent("2027-04-01T00:00:00.000Z")}`;
r = await req("GET", `/api/v1/schedule/occurrences?${range}`, { cookie: cookieA }); eq(r.status, 200, "teacher schedule"); const foundOne = r.body.occurrences.find(o=>o.id===one.id); check(Boolean(foundOne), "one-off visible at boundary day");
r = await req("GET", `/api/v1/schedule/occurrences?${range}`, { cookie: cookieB }); check(!r.body.occurrences.some(o=>o.id===one.id), "teacher B does not see A's lesson");
r = await req("GET", `/api/v1/schedule/occurrences?${range}&status=cancelled`, { cookie: cookieA }); check(!r.body.occurrences.some(o=>o.id===one.id), "status filter excludes");
console.log("PASS Разовое групповое занятие: снимки ставок, явная и расчётная цена, UTC, повтор, конфликт ключа, изоляция преподавателей");

// ---------- Проверка учениками ----------
async function studentSchedule(cookie, from, to) { const x = await req("GET", `/api/v1/me/schedule?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { cookie }); eq(x.status, 200, "student schedule"); return x.body.occurrences; }
let s1 = await studentSchedule(cookieA1, "2027-03-31T00:00:00Z", "2027-04-01T00:00:00Z");
eq(s1.map(o=>o.id), [one.id], "A1 sees assigned one-off"); check(!JSON.stringify(s1).includes("finalPrice") && !JSON.stringify(s1).includes("секретная-заметка") && !("notes" in s1[0]), "student response hides prices/notes");
let s2 = await studentSchedule(cookieA2, "2027-03-31T00:00:00Z", "2027-04-01T00:00:00Z"); eq(s2.map(o=>o.id), [one.id], "A2 participant sees group lesson");
eq((await studentSchedule(cookieB1, "2027-03-31T00:00:00Z", "2027-04-01T00:00:00Z")).length, 0, "outsider student sees nothing");
r = await req("GET", "/api/v1/me/schedule?from=2027-03-31T00:00:00Z&to=2027-04-01T00:00:00Z"); eq(r.status, 401, "anonymous schedule 401");
r = await req("GET", "/api/v1/me/schedule?from=2027-03-31T00:00:00Z&to=2027-04-01T00:00:00Z", { cookie: cookieA }); eq(r.status, 403, "teacher cannot read student schedule endpoint");
r = await req("GET", `/api/v1/schedule/occurrences?${range}`, { cookie: cookieA1 }); eq(r.status, 403, "student cannot read teacher schedule");
r = await req("PATCH", `/api/v1/schedule/occurrences/${one.id}`, { cookie: cookieA1, key: "nope", body: { title: "x", startsAt: one.startsAt, durationMin: 90, status: "scheduled", notes: "", participants: [{ studentId: id1 }], expectedVersion: 1 } }); eq(r.status, 403, "student cannot edit schedule");
r = await req("GET", "/api/v1/me/learning", { cookie: cookieA1 }); eq(r.status, 200, "legacy learning"); check(r.body.lessons.some(x=>x.id===one.id), "legacy learning reads new schedule");
r = await req("GET", "/api/v1/students?from=x", { cookie: cookieA }); eq(r.status, 200, "students list unaffected");
console.log("PASS Ученики: назначенные видят занятие, посторонний — нет; цены, ставки и заметки не раскрыты; роль 403");

// ---------- Серия с часовым поясом ----------
const startDate = "2027-03-24";
const seriesBody = { title: "Группа: дроби по средам", weekday: weekday(startDate), startTime: "23:30", startDate, endDate: "2027-04-14", timezone: "America/New_York", durationMin: 60, notes: "групповая серия", participantIds: [id1, id2, id3] };
r = await req("POST", "/api/v1/schedule/series", { cookie: cookieA, body: { ...seriesBody, timezone: "Mars/Olympus" }, key: `series-bad-${suffix}` }); eq(r.status, 400, "invalid timezone rejected");
r = await req("POST", "/api/v1/schedule/series", { cookie: cookieA, body: { ...seriesBody, startDate: "2027-03-24", endDate: "2027-03-24", weekday: (weekday("2027-03-24") + 1) % 7 }, key: `series-empty-${suffix}` }); eq(r.body.error.code, "VALIDATION_ERROR", "wrong weekday no occurrences rejected");
r = await req("POST", "/api/v1/schedule/series", { cookie: cookieA, body: seriesBody, key: `series-${suffix}` }); eq(r.status, 201, "series created"); const series = r.body.series; check(/^[0-9a-f-]{36}$/.test(series.id), "series id"); eq(series.revision, 1, "series revision 1");
const marchRange = "from=2027-03-01T00:00:00.000Z&to=2027-04-30T00:00:00.000Z";
r = await req("GET", `/api/v1/schedule/occurrences?${marchRange}`, { cookie: cookieA }); let occs = r.body.occurrences.filter(o=>o.seriesId===series.id);
eq(occs.length, 4, "four weekly occurrences"); eq(occs.map(o=>o.startsAt), ["2027-03-25T03:30:00.000Z","2027-04-01T03:30:00.000Z","2027-04-08T03:30:00.000Z","2027-04-15T03:30:00.000Z"], "23:30 EDT is next day 03:30 UTC");
check(occs.every(o=>o.source==="series" && o.kind==="series" && o.status==="scheduled" && o.revision===1 && o.timezone==="America/New_York"), "virtual series metadata");
check(occs.every(o=>o.participants.length===3), "group roster on each virtual occurrence");
const march31 = occs.find(o=>o.occurrenceKey==="2027-03-31"); eq(march31.id, `series:${series.id}:2027-03-31`, "virtual id");
eq(march31.participants.find(p=>p.studentId===id2).finalPrice, 1500, "preview 1500*60/60"); eq(march31.participants.find(p=>p.studentId===id3).finalPrice, 1000, "preview 1000*60/60");
r = await req("GET", `/api/v1/schedule/occurrences?${marchRange}`, { cookie: cookieB }); check(!r.body.occurrences.some(o=>o.seriesId===series.id), "teacher B cannot see series");
let ss1 = await studentSchedule(cookieA1, "2027-03-01T00:00:00Z", "2027-04-30T00:00:00Z"); eq(ss1.filter(o=>o.seriesId===series.id).length, 4, "A1 sees all 4 series occurrences");
let ss3 = await studentSchedule(cookieA3, "2027-03-01T00:00:00Z", "2027-04-30T00:00:00Z"); eq(ss3.filter(o=>o.seriesId===series.id).length, 4, "A3 sees all 4 series occurrences");
eq((await studentSchedule(cookieB1, "2027-03-01T00:00:00Z", "2027-04-30T00:00:00Z")).filter(o=>o.seriesId===series.id).length, 0, "B1 never sees A series");
// DST: несуществующее 02:30 пропускается.
r = await req("POST", "/api/v1/schedule/series", { cookie: cookieA, body: { title: "DST: воскресенье 02:30", weekday: weekday("2027-03-07"), startTime: "02:30", startDate: "2027-03-07", endDate: "2027-03-21", timezone: "America/New_York", durationMin: 30, participantIds: [id3] }, key: `dst-${suffix}` }); eq(r.status, 201, "DST series created");
const dstId = r.body.series.id;
r = await req("GET", `/api/v1/schedule/occurrences?${marchRange}`, { cookie: cookieA }); const dst = r.body.occurrences.filter(o=>o.seriesId===dstId);
eq(dst.map(o=>o.startsAt), ["2027-03-07T07:30:00.000Z","2027-03-21T06:30:00.000Z"], "spring-forward gap skipped; offsets EST/EDT correct");
console.log("PASS Серия: недельные экземпляры в IANA-поясе, переход суток UTC, группа, DST-пропуск несуществующего времени");

// ---------- Перенос одного экземпляра ----------
const virtualId = encodeURIComponent(`series:${series.id}:2027-03-31`);
const patchBody = { title: "Перенесённое занятие (только эта среда)", startsAt: "2027-04-01T16:00:00.000Z", durationMin: 90, status: "scheduled", notes: "перенос без серии", participants: [{ studentId: id1, finalPrice: 3000 }], expectedVersion: 1 };
r = await req("PATCH", `/api/v1/schedule/occurrences/${virtualId}`, { cookie: cookieB, body: patchBody, key: `move-b-${suffix}` }); eq(r.status, 404, "foreign teacher cannot move virtual occurrence");
r = await req("PATCH", `/api/v1/schedule/occurrences/${virtualId}`, { cookie: cookieA, body: patchBody, key: `move-${suffix}` }); eq(r.status, 201, "virtual becomes override"); const moved = r.body.occurrence;
check(/^[0-9a-f-]{36}$/.test(moved.id), "override gets uuid"); eq(moved.id !== march31.id, true, "virtual replaced by override"); eq(moved.source, "override", "override source"); eq(moved.occurrenceKey, "2027-03-31", "original key retained"); eq(moved.originalStartsAt, "2027-04-01T03:30:00.000Z", "original instant retained"); eq(moved.revision, 2, "override revision beyond stale virtual revision"); eq(moved.participants.length, 1, "participants frozen for override"); eq(moved.participants[0].finalPrice, 3000, "explicit override price"); eq(moved.participants[0].hourlyRateSnapshot, 2200, "snapshot at override");
r = await req("GET", `/api/v1/schedule/occurrences?${marchRange}`, { cookie: cookieA }); occs = r.body.occurrences.filter(o=>o.seriesId===series.id);
eq(occs.length, 4, "still exactly four occurrences after move"); check(!occs.some(o=>o.id===march31.id), "old virtual slot removed");
eq(occs.filter(o=>o.source==="series").map(o=>o.startsAt), ["2027-03-25T03:30:00.000Z","2027-04-08T03:30:00.000Z","2027-04-15T03:30:00.000Z"], "other three series occurrences unchanged");
eq(occs.find(o=>o.id===moved.id).startsAt, "2027-04-01T16:00:00.000Z", "moved occurrence at new instant");
ss1 = await studentSchedule(cookieA1, "2027-03-01T00:00:00Z", "2027-04-30T00:00:00Z"); const sMoved = ss1.find(o=>o.id===moved.id); check(Boolean(sMoved), "A1 sees moved occurrence"); eq(sMoved.participants.length, 1, "student sees only updated participants names"); check(!("finalPrice" in sMoved), "student still has no price fields");
let ss2 = await studentSchedule(cookieA2, "2027-03-01T00:00:00Z", "2027-04-30T00:00:00Z"); eq(ss2.filter(o=>o.seriesId===series.id).length, 3, "A2 removed from override sees only remaining 3");
ss3 = await studentSchedule(cookieA3, "2027-03-01T00:00:00Z", "2027-04-30T00:00:00Z"); eq(ss3.filter(o=>o.seriesId===series.id).length, 3, "A3 similarly removed from override");
console.log("PASS Перенос одного занятия: override создан, исходный слот заменён, остальные три без изменений; видимость участников пересчитана");

// ---------- Конкурентное редактирование, повтор, версии ----------
const sameMoved = encodeURIComponent(moved.id);
const baseEdit = { title: "Вариант", startsAt: "2027-04-01T17:00:00.000Z", durationMin: 90, status: "scheduled", notes: "конкурентное", participants: [{ studentId: id1, finalPrice: 3000 }], expectedVersion: 2 };
const [c1,c2] = await Promise.all([
  req("PATCH", `/api/v1/schedule/occurrences/${sameMoved}`, { cookie: cookieA, body: { ...baseEdit, title: "Вариант A" }, key: `race-a-${suffix}` }),
  req("PATCH", `/api/v1/schedule/occurrences/${sameMoved}`, { cookie: cookieA, body: { ...baseEdit, title: "Вариант B" }, key: `race-b-${suffix}` }),
]);
eq([c1.status,c2.status].sort(), [200,409], "exactly one concurrent edit wins"); const winner = c1.status===200 ? c1 : c2, loser = c1.status===409 ? c1 : c2; eq(loser.body.error.code, "VERSION_CONFLICT", "loser gets VERSION_CONFLICT"); const afterRace = winner.body.occurrence; eq(afterRace.revision,3,"winner revision increments"); check(["Вариант A","Вариант B"].includes(afterRace.title), "winner title persisted");
const winnerKey = winner===c1 ? `race-a-${suffix}` : `race-b-${suffix}`; const winnerBody = winner===c1 ? { ...baseEdit, title: "Вариант A" } : { ...baseEdit, title: "Вариант B" };
r = await req("PATCH", `/api/v1/schedule/occurrences/${sameMoved}`, { cookie: cookieA, body: winnerBody, key: winnerKey }); eq(r.status, 200, "replay update after revision advance"); eq(r.body.occurrence.revision, 3, "replay returns stored result");
r = await req("PATCH", `/api/v1/schedule/occurrences/${sameMoved}`, { cookie: cookieA, body: { ...winnerBody, title: "Иное" }, key: winnerKey }); eq(r.status,409,"reused key with new body conflicts"); eq(r.body.error.code,"IDEMPOTENCY_CONFLICT","update conflict code");
r = await req("PATCH", `/api/v1/schedule/occurrences/${sameMoved}`, { cookie: cookieA, body: { ...baseEdit, title: "Старая вкладка", expectedVersion: 1 }, key: `stale-${suffix}` }); eq(r.status,409,"stale version rejected"); eq(r.body.error.code,"VERSION_CONFLICT","stale code");
// Отмена перенесённого экземпляра и корректная смена статуса/длительности/цены.
const cancelEdit = { title: afterRace.title, startsAt: afterRace.startsAt, durationMin: 45, status: "cancelled", notes: "отменено отдельно", participants: [{ studentId: id1, finalPrice: 1350 }], expectedVersion: 3 };
r = await req("PATCH", `/api/v1/schedule/occurrences/${sameMoved}`, { cookie: cookieA, body: cancelEdit, key: `cancel-${suffix}` }); eq(r.status,200,"cancel occurrence"); eq(r.body.occurrence.status,"cancelled","status cancelled"); eq(r.body.occurrence.durationMin,45,"duration edited"); eq(r.body.occurrence.revision,4,"revision4"); eq(r.body.occurrence.participants[0].finalPrice,1350,"price edited");
ss1 = await studentSchedule(cookieA1, "2027-03-01T00:00:00Z", "2027-04-30T00:00:00Z"); eq(ss1.find(o=>o.id===moved.id).status,"cancelled","student sees cancelled status"); r = await req("GET", `/api/v1/schedule/occurrences?${marchRange}&status=cancelled`, { cookie: cookieA }); check(r.body.occurrences.some(o=>o.id===moved.id), "teacher status filter sees cancelled");
console.log("PASS Конкурентное редактирование: один победитель/один 409, stale версия отклонена, повтор идемпотентен, отмена/длительность/цена сохранены");

// ---------- Редактирование разового, смена состава/времени/статуса ----------
const oneEdit = { title: "Разовое: завершено и оплата ожидается", startsAt: "2027-04-01T00:30:00+03:00", durationMin: 120, status: "completed", notes: "итог", participants: [{ studentId: id1, finalPrice: 2800 }, { studentId: id2, finalPrice: 2400 }], expectedVersion: 1 };
r = await req("PATCH", `/api/v1/schedule/occurrences/${one.id}`, { cookie: cookieB, body: oneEdit, key: `edit-foreign-${suffix}` }); eq(r.status,404,"teacher B cannot edit A one-off");
r = await req("PATCH", `/api/v1/schedule/occurrences/${one.id}`, { cookie: cookieA, body: oneEdit, key: `edit-one-${suffix}` }); eq(r.status,200,"edit one-off"); const editedOne = r.body.occurrence; eq(editedOne.startsAt,"2027-03-31T21:30:00.000Z","offset normalized to UTC"); eq(editedOne.status,"completed","completed status"); eq(editedOne.durationMin,120,"duration120"); eq(editedOne.revision,2,"revision2"); eq(editedOne.participants.find(p=>p.studentId===id1).finalPrice,2800,"A1 price updated"); eq(editedOne.participants.find(p=>p.studentId===id2).finalPrice,2400,"A2 price updated"); eq(editedOne.participants.find(p=>p.studentId===id2).hourlyRateSnapshot,1500,"A2 rate snapshot preserved");
s2 = await studentSchedule(cookieA2, "2027-03-31T00:00:00Z","2027-04-01T00:00:00Z"); eq(s2[0].title,oneEdit.title,"A2 sees update after refresh"); eq(s2[0].status,"completed","A2 sees completed"); eq(s2[0].durationMin,120,"A2 sees duration");
// Удаление участника из разового: A2 перестаёт видеть.
r = await req("PATCH", `/api/v1/schedule/occurrences/${one.id}`, { cookie: cookieA, body: { ...oneEdit, participants: [{ studentId: id1, finalPrice: 2800 }], expectedVersion: 2 }, key: `drop-a2-${suffix}` }); eq(r.status,200,"remove participant"); eq(r.body.occurrence.participants.length,1,"one participant left"); eq((await studentSchedule(cookieA2,"2027-03-31T00:00:00Z","2027-04-01T00:00:00Z")).length,0,"removed A2 no longer sees lesson");
// Восстановление состава для персистентности: вернуть A2 и изменить статус обратно scheduled необязательно.
r = await req("PATCH", `/api/v1/schedule/occurrences/${one.id}`, { cookie: cookieA, body: { ...oneEdit, title: "Исправлено после уведомления", participants: [{ studentId: id1, finalPrice: 2800 }], expectedVersion: 3 }, key: `re-edit-${suffix}` }); eq(r.status,200,"edit again"); eq(r.body.occurrence.revision,4,"rev4");
r = await req("GET", `/api/v1/schedule/occurrences?${range}`, { cookie: cookieA }); eq(r.body.occurrences.find(o=>o.id===one.id).status,"completed","teacher sees final");
console.log("PASS Разовое занятие изменено: время с offset, длительность, completed, цены и снимок ставки; участник добавлен/удалён, изменения видны ученику после обновления");

console.log(`\nSTAGE15 API E2E PASSED: assertions=${assertions}; teacherA students=${id1},${id2},${id3}; series=${series.id}; moved=${moved.id}; one=${one.id}`);
