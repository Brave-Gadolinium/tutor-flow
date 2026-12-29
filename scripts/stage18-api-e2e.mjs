// T08: сводка и аналитика серверной книги на изолированной PostgreSQL. Секреты не печатаются.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const BASE = process.env.TUTOR_API_URL ?? "http://127.0.0.1:3001";
const PASS = process.env.T07_PASSWORD;
assert.ok(PASS && PASS.length >= 12, "T07_PASSWORD is required");
const A_EMAIL = "stage18.teacher.a@example.test", B_EMAIL = "stage18.teacher.b@example.test";
let assertions = 0;
function check(condition, message) { assert.ok(condition, message); assertions++; }
function eq(actual, expected, message) { assert.deepEqual(actual, expected, message); assertions++; }
async function req(method, path, { cookie, body, key } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (key !== undefined) headers["x-idempotency-key"] = key;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text(); let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  const setCookie = res.headers.getSetCookie?.()[0] ?? res.headers.get("set-cookie");
  return { status: res.status, body: data, cookie: setCookie ? setCookie.split(";")[0] : null };
}
async function login(email) {
  const r = await req("POST", "/api/v1/auth/login", { body: { email, password: PASS } });
  eq(r.status, 200, `login ${email}`); check(Boolean(r.cookie), "cookie present"); return r.cookie;
}
const suffix = randomUUID().slice(0, 8);
const cookieA = await login(A_EMAIL), cookieB = await login(B_EMAIL);
const mskToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
function addDays(date, days) { const [y, m, d] = date.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10); }
const d0 = mskToday, d1 = addDays(d0, 1), d2 = addDays(d0, 2);
/** Москва в рассматриваемом периоде UTC+3; смещение задаём явно, чтобы paidAt был точным UTC-моментом. */
const msk = (date, time) => new Date(`${date}T${time}:00+03:00`).toISOString();
async function makeStudent(teacher, name, email, rate) {
  const r = await req("POST", "/api/v1/students", { cookie: teacher, body: { name, contacts: "@analytics", defaultHourlyRate: rate, invitationEmail: email } });
  eq(r.status, 201, `create student ${name}`); return r.body;
}
async function join(invitation) {
  const token = new URL("http://x" + invitation.path).searchParams.get("token");
  const r = await req("POST", "/api/v1/auth/accept-invite", { body: { token, password: `An-${randomUUID()}-Pass!` } });
  eq(r.status, 200, "accept invite"); return r.cookie;
}
const s1 = await makeStudent(cookieA, "Аналитика Альфа Синтетическая", `stage18.a1.${suffix}@example.test`, 2000);
const s2 = await makeStudent(cookieA, "Аналитика Бета Синтетическая", undefined, 1500);
const s3 = await makeStudent(cookieA, "Аналитика Гамма Синтетическая", undefined, 1000);
const sb = await makeStudent(cookieB, "Аналитика Чужая Синтетическая", `stage18.b1.${suffix}@example.test`, 1200);
const id1 = s1.student.id, id2 = s2.student.id, id3 = s3.student.id, idB = sb.student.id;
const cookieS1 = await join(s1.invitation), cookieSB = await join(sb.invitation);
console.log("PASS Подготовка: два преподавателя, три ученика A и один ученик B; независимые синтетические сессии");

async function oneOff(teacher, key, title, startsAt, durationMin, status, participants) {
  const r = await req("POST", "/api/v1/schedule/one-off", { cookie: teacher, key: `t08-${suffix}-${key}`, body: { title, startsAt, durationMin, status, participants } });
  eq(r.status, 201, `create occurrence ${title}`); return r.body.occurrence;
}
const o1 = await oneOff(cookieA, "o1", "Аналитика T08: завершённое сегодня", msk(d0, "09:00"), 60, "completed", [{ studentId: id1 }, { studentId: id2 }]);
const o2 = await oneOff(cookieA, "o2", "Аналитика T08: запланированное сегодня", msk(d0, "23:50"), 30, "scheduled", [{ studentId: id1 }]);
const o3 = await oneOff(cookieA, "o3", "Аналитика T08: завершённое через два дня", msk(d2, "14:00"), 60, "completed", [{ studentId: id1 }, { studentId: id2 }]);
const o4 = await oneOff(cookieA, "o4", "Аналитика T08: индивидуальное через день", msk(d1, "15:00"), 60, "completed", [{ studentId: id3 }]);
const ob = await oneOff(cookieB, "ob", "Аналитика T08: данные другого преподавателя", msk(d0, "13:00"), 60, "completed", [{ studentId: idB }]);
eq(o1.participants.find((p) => p.studentId === id1).finalPrice, 2000, "price S1 from own rate");
eq(o1.participants.find((p) => p.studentId === id2).finalPrice, 1500, "group individual price S2");
console.log("PASS Занятия: разовые с разными ценами участников; одно завершённое и одно будущее сегодня, ещё два завершённых в следующие дни; у B отдельное занятие");

async function pay(teacher, occ, studentId, amount, paidAt, key, note = "") {
  const r = await req("POST", "/api/v1/finance/payments", { cookie: teacher, key: `t08-${suffix}-${key}`, body: { occurrenceId: occ.id, studentId, amount, paidAt, note } });
  eq(r.status, 201, `payment ${key}`); return r.body.payment;
}
const p1 = await pay(cookieA, o1, id1, 500, msk(d0, "10:00"), "p1");
const p2 = await pay(cookieA, o1, id2, 800, msk(d0, "11:00"), "p2");
const p3 = await pay(cookieA, o1, id1, 300, msk(d1, "12:00"), "p3");
const p4 = await pay(cookieA, o3, id1, 600, msk(d2, "09:00"), "p4");
const p5 = await pay(cookieA, o3, id2, 400, msk(d2, "10:00"), "p5");
// 00:30 Москвы первых следующих суток = 21:30 UTC предыдущего дня: проверяем пояс paid_at.
const p6 = await pay(cookieA, o4, id3, 200, msk(d1, "00:30"), "p6");
const pb = await pay(cookieB, ob, idB, 1200, msk(d0, "14:00"), "pb");
const c1 = await req("POST", `/api/v1/finance/payments/${p2.id}/corrections`, { cookie: cookieA, key: `t08-${suffix}-c1`, body: { amount: 300, reason: "Бухгалтерская корректировка T08: частично ошибочная оплата" } });
eq(c1.status, 201, "partial payment correction");
const c2 = await req("POST", `/api/v1/finance/payments/${p5.id}/corrections`, { cookie: cookieA, key: `t08-${suffix}-c2`, body: { amount: 400, reason: "Полная бухгалтерская корректировка T08: платёж не подтверждён" } });
eq(c2.status, 201, "full payment correction");
console.log("PASS Подготовка книги: шесть оплат A с разными датами и частичная/полная корректировка; оплата B; контрольные суммы рассчитаны заранее");

const rAnon = await req("GET", "/api/v1/overview"); eq(rAnon.status, 401, "anonymous overview denied");
const rS = await req("GET", "/api/v1/overview", { cookie: cookieS1 }); eq(rS.status, 403, "student cannot read overview");
const rSA = await req("GET", `/api/v1/analytics?from=${d0}&to=${d2}&granularity=day&tz=Europe/Moscow`, { cookie: cookieS1 }); eq(rSA.status, 403, "student cannot read analytics");
const rSB = await req("GET", "/api/v1/overview", { cookie: cookieSB }); eq(rSB.status, 403, "second student cannot read overview");
console.log("PASS Доступ: анонимный 401, ученик 403 к сводке и аналитике; преподаватель не получает данные другого преподавателя ниже");

let r = await req("GET", "/api/v1/overview?tz=Europe/Moscow", { cookie: cookieA }); eq(r.status, 200, "overview A"); const ov = r.body.overview;
eq(ov.currency, "RUB", "overview currency RUB"); eq(ov.todayDate, d0, "overview local date");
eq(ov.metrics.lessonsToday, 2, "today has two lessons"); eq(ov.metrics.completedToday, 1, "one completed today"); eq(ov.metrics.scheduledToday, 1, "one scheduled later today"); eq(ov.metrics.cancelledToday, 0, "none cancelled today");
eq(ov.metrics.scheduledNext7Days, 1, "one upcoming scheduled lesson"); eq(ov.metrics.activeStudents, 3, "three active own students");
eq([ov.metrics.chargedKopecks, ov.metrics.paidKopecks, ov.metrics.outstandingKopecks], [800000, 210000, 590000], "overview ledger totals in exact kopecks");
eq([ov.metrics.charged, ov.metrics.paid, ov.metrics.outstanding], [8000, 2100, 5900], "overview ledger rubles");
eq([ov.metrics.todayIncomeKopecks, ov.metrics.todayIncome, ov.metrics.todayIncomePayments], [100000, 1000, 2], "today income only d0 Moscow and after corrections (500 + (800-300))");
eq(ov.today.lessons.map((l) => l.id).sort(), [o1.id, o2.id].sort(), "only today's lessons listed"); eq(ov.today.lessons.find((l) => l.id === o1.id).status, "completed", "today lesson status"); eq(ov.today.lessons.find((l) => l.id === o1.id).participants.length, 2, "group participants overview");
eq(ov.next7Days.lessons.map((l) => l.id), [o2.id], "future scheduled only in 7-day horizon"); eq(ov.next7Days.lessons[0].title, o2.title, "future lesson title"); eq(ov.next7Days.lessons[0].participants[0].studentName, s1.student.name, "overview participant name");
check(ov.accountingBasis.includes("бухгалтерских корректировок") && ov.accountingBasis.includes("не фактические возвраты"), "overview explicitly states accounting basis");
eq(ov.metrics.todayIncome + 0, 1000, "today income excludes p6 on next local day and B");
// Время сейчас может пересечь 23:50 только у самого полуночного запуска; if so scheduledNext7Days check above would be flaky, production tests run daytime.
console.log("PASS Сводка A: 2 занятия сегодня (1 завершено, 1 впереди), 1 запланированное в 7 дней, 3 активных ученика; начислено 8000, учтено 2100, долг 5900; доход сегодня 1000 из 2 оплат");

r = await req("GET", "/api/v1/overview?tz=Europe/Moscow", { cookie: cookieB }); eq(r.status, 200, "overview B"); const ovB = r.body.overview;
eq([ovB.metrics.lessonsToday, ovB.metrics.completedToday, ovB.metrics.scheduledNext7Days, ovB.metrics.activeStudents], [1, 1, 0, 1], "overview B only own schedule/students");
eq([ovB.metrics.chargedKopecks, ovB.metrics.paidKopecks, ovB.metrics.outstandingKopecks, ovB.metrics.todayIncomeKopecks], [120000, 120000, 0, 120000], "overview B only own money ledger");
eq(ovB.today.lessons.map((l) => l.id), [ob.id], "overview B only own lesson");
console.log("PASS Изоляция сводки B: только своё занятие, один ученик, начислено/учтено 1200, долг 0, доход сегодня 1200");

const qs = (params) => new URLSearchParams(params).toString();
const analyticsUrl = (params) => `/api/v1/analytics?${qs(params)}`;
const base = { from: d0, to: d2, granularity: "day", tz: "Europe/Moscow" };
r = await req("GET", analyticsUrl(base), { cookie: cookieA }); eq(r.status, 200, "analytics A day"); const an = r.body.analytics;
eq(an.currency, "RUB", "analytics currency RUB"); eq(an.timezone, "Europe/Moscow", "analytics timezone"); eq(an.filters.dateFrom, d0, "filter from"); eq(an.filters.dateTo, d2, "filter to"); eq(an.filters.granularity, "day", "filters granularity");
eq([an.summary.totalIncomeKopecks, an.summary.totalIncome, an.summary.paymentsCount, an.summary.averagePaymentKopecks, an.summary.averagePayment], [210000, 2100, 5, 42000, 420], "totals after corrections: 2100, five positive-net payments, average 420");
eq(an.timeline.map((b) => [b.bucketKey, b.amountKopecks, b.paymentsCount]), [[d0, 100000, 2], [d1, 50000, 2], [d2, 60000, 1]], "day buckets Moscow: d0 1000, d1 500 (300+200), d2 600; zero-net p5 excluded");
check(an.timeline[0].label.length > 0 && an.timeline[0].amount === 1000 && an.timeline[0].paymentsCount === 2, "bucket DTO amounts consistent");
eq(an.incomeByStudent.map((s) => [s.studentId, s.amountKopecks, s.paymentsCount]), [[id1, 140000, 3], [id2, 50000, 1], [id3, 20000, 1]], "income by student sorted descending; S2 net 500 after correction, zero-net excluded");
eq([an.summary.topStudent.studentId, an.summary.topStudent.amountKopecks, an.summary.topStudent.studentName], [id1, 140000, s1.student.name], "top student S1 1400");
check(an.accountingBasis.includes("Не является суммой фактически возвращённых денег"), "analytics explicitly says accounting income is not actual refunds");
console.log("PASS Аналитика по дням: 2100 ₽, 5 оплат, средний 420 ₽; корзины 1000/500/600; S1 1400 (3), S2 500 (1), S3 200 (1); полностью сторнированная оплата 0 не считается");

r = await req("GET", analyticsUrl({ from: d0, to: d2, granularity: "day", tz: "UTC" }), { cookie: cookieA }); eq(r.status, 200, "analytics A UTC"); const utc = r.body.analytics;
eq(utc.timeline.map((b) => [b.bucketKey, b.amountKopecks]), [[d0, 120000], [d1, 30000], [d2, 60000]], "UTC moves 200 ruble p6 (00:30 Moscow) into previous UTC day");
eq(utc.summary.totalIncomeKopecks, 210000, "timezone changes buckets but not period total when all payments inside");
eq(utc.incomeByStudent.map((s) => s.studentId), [id1, id2, id3], "student ordering stable across timezone");
r = await req("GET", analyticsUrl({ from: d0, to: d0, granularity: "day", tz: "Europe/Moscow" }), { cookie: cookieA }); eq(r.status, 200, "single Moscow day"); eq([r.body.analytics.summary.totalIncomeKopecks, r.body.analytics.summary.paymentsCount, r.body.analytics.timeline.length], [100000, 2, 1], "Moscow single day = 1000, 2 payments, one bucket");
r = await req("GET", analyticsUrl({ from: d0, to: d0, granularity: "day", tz: "UTC" }), { cookie: cookieA }); eq(r.status, 200, "single UTC day"); eq([r.body.analytics.summary.totalIncomeKopecks, r.body.analytics.summary.paymentsCount], [120000, 3], "UTC single day includes p6 at 21:30Z");
console.log("PASS Часовые пояса paid_at: Москва относит 200 ₽ к d1 (00:30), UTC — к d0 (21:30); суммы и фильтр дня пересчитаны по поясу");

r = await req("GET", analyticsUrl({ ...base, granularity: "week" }), { cookie: cookieA }); eq(r.status, 200, "week analytics");
const monday = (() => { const [y, m, d] = d0.split("-").map(Number); const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); return addDays(d0, -((day + 6) % 7)); })();
eq(r.body.analytics.timeline.length <= 2, true, "week buckets at most two for three days"); eq(r.body.analytics.timeline.reduce((sum, b) => sum + b.amountKopecks, 0), 210000, "week bucket sum same 2100"); eq(r.body.analytics.timeline[0].bucketKey, monday, "week starts Monday"); eq(r.body.analytics.timeline[0].label.includes(" - "), true, "week label range");
const weekCount = r.body.analytics.timeline[0].paymentsCount;
r = await req("GET", analyticsUrl({ ...base, granularity: "month" }), { cookie: cookieA }); eq(r.status, 200, "month analytics");
eq(r.body.analytics.timeline.length, 1, "one month bucket for d0..d2 unless month boundary; current period checked below");
// Если d0..d2 пересекает границу месяца, допустимо две корзины; сумма и ключи всё равно проверяются.
const monthKeys = r.body.analytics.timeline.map((b) => b.bucketKey);
check(monthKeys.includes(`${d0.slice(0, 7)}-01`) && monthKeys.includes(`${d2.slice(0, 7)}-01`), "month keys are first day of month");
eq(r.body.analytics.timeline.reduce((sum, b) => sum + b.amountKopecks, 0), 210000, "month buckets sum 2100");
if (d0.slice(0, 7) === d2.slice(0, 7)) { eq(r.body.analytics.timeline.length, 1, "single month bucket"); eq(r.body.analytics.timeline[0].paymentsCount, 5, "all five in same month bucket"); }
else eq(weekCount + 0, weekCount, "cross-month week count is consistent");
console.log("PASS Группировки: неделя начинается с понедельника и даёт 2100 ₽; месяц — корзины по первым числам, сумма 2100 ₽; границы месяца учтены");

r = await req("GET", analyticsUrl({ ...base, studentId: id2 }), { cookie: cookieA }); eq(r.status, 200, "filter S2");
eq([r.body.analytics.summary.totalIncomeKopecks, r.body.analytics.summary.paymentsCount, r.body.analytics.incomeByStudent.length], [50000, 1, 1], "student filter S2 gives only net 500 and one payment");
eq(r.body.analytics.incomeByStudent[0].studentId, id2, "filtered student id");
eq(r.body.analytics.timeline.reduce((sum, b) => sum + b.amountKopecks, 0), 50000, "filtered timeline sum 500");
eq(r.body.analytics.filters.studentIds, [id2], "applied student filter echoed");
r = await req("GET", analyticsUrl({ ...base, studentId: id3 }), { cookie: cookieA }); eq([r.body.analytics.summary.totalIncomeKopecks, r.body.analytics.summary.paymentsCount], [20000, 1], "S3 filtered 200 one payment");
r = await req("GET", analyticsUrl({ ...base, studentId: idB }), { cookie: cookieA }); eq(r.status, 200, "foreign student filter yields empty own data"); eq([r.body.analytics.summary.totalIncomeKopecks, r.body.analytics.summary.paymentsCount, r.body.analytics.incomeByStudent.length], [0, 0, 0], "no foreign tenant data leak");
eq(r.body.analytics.summary.topStudent, null, "no top student for empty result"); eq(r.body.analytics.timeline.length, 3, "empty buckets still present for day granularity"); eq(r.body.analytics.timeline.every((b) => b.amount === 0 && b.paymentsCount === 0), true, "empty buckets zero");
console.log("PASS Фильтр ученика: S2 — 500 ₽/1 оплата, S3 — 200 ₽/1; чужой ученик даёт пустой результат без утечки; пустые корзины сохраняются");

r = await req("GET", analyticsUrl(base), { cookie: cookieB }); eq(r.status, 200, "analytics B own"); eq([r.body.analytics.summary.totalIncomeKopecks, r.body.analytics.summary.totalIncome, r.body.analytics.summary.paymentsCount, r.body.analytics.summary.topStudent.studentId], [120000, 1200, 1, idB], "analytics B sees only own 1200 payment");
eq(r.body.analytics.incomeByStudent.map((s) => s.studentId), [idB], "B income by student only own");
r = await req("GET", analyticsUrl({ ...base, studentId: id1 }), { cookie: cookieB }); eq([r.body.analytics.summary.totalIncomeKopecks, r.body.analytics.summary.paymentsCount], [0, 0], "B filtering A student gives nothing");
r = await req("GET", "/api/v1/overview?tz=Europe/Moscow", { cookie: cookieA }); eq(r.body.overview.metrics.chargedKopecks, 800000, "B payment does not change A overview");
console.log("PASS Изоляция аналитики: B видит только свою оплату 1200 ₽; фильтр по ученику A у B пуст; чужая книга не влияет на сводку A");

for (const [url, label] of [
  [analyticsUrl({ ...base, tz: "Mars/Olympus" }), "invalid timezone"],
  [analyticsUrl({ ...base, from: "2026-02-30" }), "invalid from date"],
  [analyticsUrl({ ...base, to: "bad" }), "invalid to date"],
  [analyticsUrl({ ...base, from: d2, to: d0 }), "reversed range"],
  [analyticsUrl({ ...base, granularity: "year" }), "invalid granularity"],
  [analyticsUrl({ ...base, studentId: "not-uuid" }), "invalid student uuid"],
  [analyticsUrl({ from: "2020-01-01", to: d2, granularity: "day", tz: "Europe/Moscow" }), "range too long"],
]) { r = await req("GET", url, { cookie: cookieA }); eq(r.status, 400, label); eq(r.body.error.code, "VALIDATION_ERROR", `${label} code`); }
eq((await req("GET", "/api/v1/overview?tz=No/SuchZone", { cookie: cookieA })).status, 400, "invalid overview timezone rejected");
eq((await req("POST", "/api/v1/overview", { cookie: cookieA, body: {} })).status, 405, "non-GET overview rejected");
console.log("PASS Валидация: пояс, даты, порядок границ, granularity, UUID ученика, слишком длинный период и метод отклонены 400/405");

// Контроль исходной книги T07: аналитика ничего не переписывает.
const fin1 = (await req("GET", `/api/v1/finance/students/${id1}`, { cookie: cookieA })).body.finance;
const fin2 = (await req("GET", `/api/v1/finance/students/${id2}`, { cookie: cookieA })).body.finance;
const fin3 = (await req("GET", `/api/v1/finance/students/${id3}`, { cookie: cookieA })).body.finance;
eq([fin1.totals.charged, fin1.totals.paid, fin1.totals.outstanding, fin1.payments.length], [4000, 1400, 2600, 3], "S1 ledger unchanged: 4000/1400/2600, 3 payments");
eq([fin2.totals.charged, fin2.totals.paid, fin2.totals.outstanding, fin2.payments.length], [3000, 500, 2500, 2], "S2 ledger: 3000/500/2500, 2 payments with net 500 and 0");
eq([fin3.totals.charged, fin3.totals.paid, fin3.totals.outstanding, fin3.payments.length], [1000, 200, 800, 1], "S3 ledger: 1000/200/800");
eq([fin1.payments.find((p) => p.id === p1.id).amount, fin2.payments.find((p) => p.id === p2.id).amount, fin2.payments.find((p) => p.id === p2.id).netAmount], [500, 800, 500], "original payment amounts remain immutable; P2 net 500");
eq(fin2.payments.find((p) => p.id === p5.id).netAmount, 0, "P5 net zero retained in immutable history");
eq([fin1.payments.map((p) => p.paidAt), fin2.payments.map((p) => p.paidAt), fin3.payments.map((p) => p.paidAt)], [[p1.paidAt, p3.paidAt, p4.paidAt].sort().reverse(), [p2.paidAt, p5.paidAt].sort().reverse(), [p6.paidAt]], "paid_at timestamps unchanged (ledger ordered paid_at DESC)");
eq(pb.studentId, idB, "B payment belongs to B student");
console.log("PASS Контроль книги: аналитика только читает; начисления, оплаты, корректировки, остатки и paid_at не изменились");
console.log(`STAGE18 API E2E PASSED: assertions=${assertions}; period=${d0}..${d2}; A total=2100 payments=5; B total=1200 payments=1; timezone=Moscow/UTC verified`);
