// T07: атомарный откат, неизменяемость финансов, самозанятость. Секреты не печатаются.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
const BASE = process.env.TUTOR_API_URL ?? "http://127.0.0.1:3001";
const PASS = process.env.T07_PASSWORD;
const DSN = process.env.T07_DATABASE_URL ?? "postgres://postgres@127.0.0.1:56032/tutor_flow_t07b";
assert.ok(PASS && PASS.length >= 12, "T07_PASSWORD is required");
const A_EMAIL = "stage16.teacher.a@example.test", B_EMAIL = "stage16.teacher.b@example.test";
let assertions = 0;
function check(cond, msg) { assert.ok(cond, msg); assertions++; }
function eq(a, b, msg) { assert.deepEqual(a, b, msg); assertions++; }
async function req(method, path, { cookie, body, key } = {}) {
  const headers = {}; if (cookie) headers.Cookie = cookie; if (body !== undefined) headers["Content-Type"] = "application/json"; if (key !== undefined) headers["x-idempotency-key"] = key;
  const res = await fetch(BASE + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text(); let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  const setCookie = res.headers.getSetCookie?.()[0] ?? res.headers.get("set-cookie");
  return { status: res.status, body: data, cookie: setCookie ? setCookie.split(";")[0] : null };
}
async function login(email) { const r = await req("POST", "/api/v1/auth/login", { body: { email, password: PASS } }); eq(r.status, 200, `login ${email}`); return r.cookie; }
const suffix = randomUUID().slice(0, 8), cookieA = await login(A_EMAIL), cookieB = await login(B_EMAIL);
async function makeStudent(name, rate) {
  const r = await req("POST", "/api/v1/students", { cookie: cookieA, body: { name, contacts: "@integrity", defaultHourlyRate: rate, invitationEmail: `stage16.integrity.${randomUUID().slice(0, 8)}@example.test` } });
  eq(r.status, 201, `create ${name}`); return r.body;
}
async function join(inv) { const token = new URL("http://x" + inv.path).searchParams.get("token"); const r = await req("POST", "/api/v1/auth/accept-invite", { body: { token, password: `Fin-${randomUUID()}-Pass!` } }); eq(r.status, 200, "join"); return r.cookie; }
const a = await makeStudent("Финансы Атомарность Синтетическая", 1000), c = await makeStudent("Финансы Самозанятость Синтетическая", 1200);
const id = a.student.id, idc = c.student.id, cookieA1 = await join(a.invitation), cookieC = await join(c.invitation);
async function oneOff(tag, participants, status = "completed", extra = {}) {
  const r = await req("POST", "/api/v1/schedule/one-off", { cookie: cookieA, key: `t07-int-${suffix}-${randomUUID().slice(0, 8)}`, body: { title: `Финансы: ${tag}`, startsAt: "2027-02-17T09:00:00.000Z", durationMin: 60, status, participants, ...extra } });
  eq(r.status, 201, `create ${tag}`); return r.body.occurrence;
}
async function pay(occ, studentId, amount, key) { return req("POST", "/api/v1/finance/payments", { cookie: cookieA, key: `t07-int-${suffix}-${key}`, body: { occurrenceId: occ.id, studentId, amount } }); }
async function finance(studentId = id) { const r = await req("GET", `/api/v1/finance/students/${studentId}`, { cookie: cookieA }); eq(r.status, 200, "finance readable"); return r.body.finance; }
const occ = await oneOff("откат", [{ studentId: id, finalPrice: 777.77 }]);
const client = new pg.Client({ connectionString: DSN }); await client.connect();
const count = async (table) => Number((await client.query(`SELECT count(*) FROM ${table}`)).rows[0].count);
try {
  // Сбой после вставки платежа, но до распределения: триггер имитирует ошибку внутри транзакции.
  const before = { payments: await count("finance_payments"), alloc: await count("finance_allocations"), idem: await count("schedule_idempotency"), finance: (await finance()).totals };
  await client.query("CREATE OR REPLACE FUNCTION stage16_fail_allocation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.amount_kopecks = 12345 THEN RAISE EXCEPTION 'simulated mid-transaction failure'; END IF; RETURN NEW; END $$");
  await client.query("DROP TRIGGER IF EXISTS stage16_fail_allocation_trg ON finance_allocations");
  await client.query("CREATE TRIGGER stage16_fail_allocation_trg BEFORE INSERT ON finance_allocations FOR EACH ROW EXECUTE FUNCTION stage16_fail_allocation()");
  const failKey = `t07-int-${suffix}-rollback`;
  const failed = await req("POST", "/api/v1/finance/payments", { cookie: cookieA, key: failKey, body: { occurrenceId: occ.id, studentId: id, amount: 123.45 } });
  eq(failed.status, 500, "injected failure returns server error, not success");
  eq(await count("finance_payments"), before.payments, "no payment row survived mid-transaction failure");
  eq(await count("finance_allocations"), before.alloc, "no allocation survived mid-transaction failure");
  eq(await count("schedule_idempotency"), before.idem, "no idempotency success cached for rolled-back request");
  const afterFail = await finance(); eq(afterFail.totals, before.finance, "debt unchanged after rollback"); eq(afterFail.payments.length, 0, "no payment visible after rollback");
  const occAfterFail = (await req("GET", "/api/v1/schedule/occurrences?from=2027-02-16T00:00:00.000Z&to=2027-02-18T00:00:00.000Z", { cookie: cookieA })).body.occurrences.find(o => o.id === occ.id); check(Boolean(occAfterFail), "occurrence still exists"); check(occAfterFail.financeFrozen !== true, "failed payment did not freeze occurrence"); eq((await client.query("SELECT finance_frozen FROM schedule_occurrences WHERE id=$1", [occ.id])).rows[0].finance_frozen, false, "DB occurrence not frozen after rollback");
  await client.query("DROP TRIGGER stage16_fail_allocation_trg ON finance_allocations");
  const retry = await pay(occ, id, 123.45, "rollback");
  eq(retry.status, 201, "same key succeeds after fault removed"); eq(retry.body.summary.totals.outstanding, 654.32, "debt 777.77-123.45 after atomic retry"); eq(retry.body.summary.payments.length, 1, "exactly one payment after retry"); eq(await count("finance_allocations"), before.alloc + 1, "exactly one allocation after retry");
  const paymentId = retry.body.payment.id, allocRows = (await client.query("SELECT id FROM finance_allocations WHERE payment_id=$1", [paymentId])).rows; eq(allocRows.length, 1, "one allocation row");
  const chargeRows = (await client.query("SELECT id FROM finance_charges WHERE occurrence_id=$1 AND student_id=$2", [occ.id, id])).rows; eq(chargeRows.length, 1, "one charge row"); const chargeId = chargeRows[0].id;
  const protectedStatements = [
    ["UPDATE finance_payments SET amount_kopecks=amount_kopecks-1 WHERE id=$1", [paymentId], "payment update"],
    ["DELETE FROM finance_payments WHERE id=$1", [paymentId], "payment delete"],
    ["UPDATE finance_allocations SET amount_kopecks=amount_kopecks-1 WHERE id=$1", [allocRows[0].id], "allocation update"],
    ["DELETE FROM finance_allocations WHERE id=$1", [allocRows[0].id], "allocation delete"],
    ["DELETE FROM finance_charges WHERE id=$1", [chargeId], "charge delete"],
    ["DELETE FROM schedule_occurrences WHERE id=$1", [occ.id], "occurrence delete with charge"],
    ["DELETE FROM schedule_occurrence_participants WHERE occurrence_id=$1 AND student_id=$2", [occ.id, id], "participant delete with charge"],
  ];
  for (const [sql, args, label] of protectedStatements) {
    let rejected = false; await client.query("BEGIN"); try { await client.query(sql, args); } catch { rejected = true; } finally { await client.query("ROLLBACK"); } check(rejected, `DB rejects ${label}`);
  }
  const checkAfter = await finance(); eq([checkAfter.totals.charged, checkAfter.totals.paid, checkAfter.totals.outstanding], [777.77, 123.45, 654.32], "ledger intact after rejected tampering");
  console.log("PASS Атомарность и неизменяемость: сбой в середине оплаты откатил платёж, распределение и ключ повтора; повтор того же ключа после устранения сбоя создал ровно одну оплату; БД отклонила изменение/удаление платежей, распределений, начисления, занятия и участника с начислением");

  // Самозанятость: флаг только у завершённого, pending только у владельца, ученик не видит служебный флаг.
  const sc = await oneOff("самозанятость", [{ studentId: idc }]);
  const pendA = await req("GET", "/api/v1/schedule/self-employment/pending", { cookie: cookieA }); eq(pendA.status, 200, "pending self-employment readable by teacher"); check(pendA.body.lessons.some(l => l.id === sc.id), "new completed lesson is pending");
  const pendB = await req("GET", "/api/v1/schedule/self-employment/pending", { cookie: cookieB }); eq(pendB.status, 200, "teacher B pending"); check(!pendB.body.lessons.some(l => l.id === sc.id), "other teacher does not see pending");
  const pendStudent = await req("GET", "/api/v1/schedule/self-employment/pending", { cookie: cookieC }); eq(pendStudent.status, 403, "student cannot read self-employment register");
  const beforeFin = await finance(idc);
  let r = await req("PATCH", `/api/v1/schedule/occurrences/${sc.id}`, { cookie: cookieA, key: `t07-int-${suffix}-self-true`, body: { title: sc.title, startsAt: sc.startsAt, durationMin: 60, status: "completed", notes: "", selfEmploymentRegistered: true, participants: [{ studentId: idc }], expectedVersion: sc.revision } });
  eq(r.status, 200, "register self-employment"); eq(r.body.occurrence.selfEmploymentRegistered, true, "flag returned true"); const revAfterSelf = r.body.occurrence.revision;
  const pendA2 = await req("GET", "/api/v1/schedule/self-employment/pending", { cookie: cookieA }); check(!pendA2.body.lessons.some(l => l.id === sc.id), "registered lesson leaves pending");
  const ownSchedule = await req("GET", "/api/v1/me/schedule?from=2027-02-16T00:00:00.000Z&to=2027-02-18T00:00:00.000Z", { cookie: cookieA1 }); eq(ownSchedule.status, 200, "student own schedule"); check(ownSchedule.body.occurrences.length > 0, "student schedule has lesson"); check(ownSchedule.body.occurrences.every(o => !("selfEmploymentRegistered" in o)), "student payload hides self-employment flag");
  const stillFin = await finance(idc); eq(stillFin.totals, beforeFin.totals, "self-employment toggle does not change money");
  r = await req("PATCH", `/api/v1/schedule/occurrences/${sc.id}`, { cookie: cookieA, key: `t07-int-${suffix}-self-false`, body: { title: sc.title, startsAt: sc.startsAt, durationMin: 60, status: "completed", notes: "", selfEmploymentRegistered: false, participants: [{ studentId: idc }], expectedVersion: revAfterSelf } }); eq(r.status, 200, "unregister explicitly"); eq(r.body.occurrence.selfEmploymentRegistered, false, "flag cleared");
  const pendA3 = await req("GET", "/api/v1/schedule/self-employment/pending", { cookie: cookieA }); check(pendA3.body.lessons.some(l => l.id === sc.id), "unregistered lesson returns to pending");
  const planned = await oneOff("самозанятость-план", [{ studentId: idc }], "scheduled", { selfEmploymentRegistered: true }); eq(planned.selfEmploymentRegistered, false, "planned lesson cannot be registered");
  const pendA4 = await req("GET", "/api/v1/schedule/self-employment/pending", { cookie: cookieA }); check(!pendA4.body.lessons.some(l => l.id === planned.id), "planned lesson never appears as pending self-employment");
  console.log("PASS Самозанятость: отметка только у завершённого занятия, доступна только владельцу, ученик не получает служебный флаг, финансовая история не меняется; план не попадает в реестр");

  // Отмена проведённого занятия: начисление 777.77, оплата 123.45, долг 654.32 сохраняются.
  const currentFin = await finance(); const beforeCancel = currentFin.totals;
  r = await req("PATCH", `/api/v1/schedule/occurrences/${occ.id}`, { cookie: cookieA, key: `t07-int-${suffix}-cancel-after-pay`, body: { title: occ.title, startsAt: occ.startsAt, durationMin: 60, status: "cancelled", notes: "отмена после оплаты", participants: [{ studentId: id, finalPrice: 777.77 }], expectedVersion: occAfterFail.revision } }); eq(r.status, 200, "cancel completed paid occurrence via PATCH"); eq(r.body.occurrence.status, "cancelled", "status cancelled");
  const afterCancel = await finance(); eq([afterCancel.totals.charged, afterCancel.totals.paid, afterCancel.totals.outstanding], [beforeCancel.charged, beforeCancel.paid, beforeCancel.outstanding], "cancellation preserves charges, payments and debt"); eq([afterCancel.totals.outstanding], [654.32], "debt 654.32 remains after cancellation"); const cancelledCharge = afterCancel.charges.find(c => c.occurrenceId === occ.id); eq([cancelledCharge.status, cancelledCharge.amount, cancelledCharge.paidAmount, cancelledCharge.outstandingAmount], ["cancelled", 777.77, 123.45, 654.32], "cancelled charge still carries amount and debt");
  const finalPay = await pay(occ, id, 654.32, "cancel-final-pay"); eq(finalPay.status, 201, "outstanding debt on cancelled lesson can still be paid"); eq(finalPay.body.summary.totals.outstanding, 0, "debt closed after cancellation by separate payment"); eq(finalPay.body.summary.charges.find(c => c.occurrenceId === occ.id).paid, true, "cancelled charge marked paid via ledger");
  console.log("PASS Отмена после оплаты: начисление 777.77, оплата 123.45 и долг 654.32 остались; отдельная оплата 654.32 закрыла долг; статус не изменил историю");
} finally {
  try { await client.query("DROP TRIGGER IF EXISTS stage16_fail_allocation_trg ON finance_allocations"); await client.query("DROP FUNCTION IF EXISTS stage16_fail_allocation()"); } catch {}
  await client.end();
}
console.log(`\nSTAGE16 INTEGRITY E2E PASSED: assertions=${assertions}`);
