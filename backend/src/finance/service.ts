import type pg from "pg";
import { HttpError } from "../http/httpError.js";
import { withTransaction } from "../db/pool.js";
import { idempotent, materializeOccurrence } from "../schedule/service.js";

type Db = pg.Pool | pg.PoolClient;
/** Все расчёты в целых копейках. Рубли преобразуются только на границе API. */
export function rublesToKopecks(value: number): number {
  const scaled = value * 100;
  const rounded = Math.round(scaled);
  if (!Number.isSafeInteger(rounded) || Math.abs(scaled - rounded) > 1e-6) {
    throw new HttpError(400, "VALIDATION_ERROR", "Сумма указывается в рублях не более чем с двумя знаками после запятой");
  }
  return rounded;
}
export function decimalKopecks(value: string): number {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) throw new HttpError(500, "INTERNAL_ERROR", "Некорректная денежная сумма в базе");
  return (match[1] ? -1 : 1) * (Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0") || "0"));
}
const rub = (kopecks: number) => kopecks / 100;
const iso = (value: Date | string | null) => value ? new Date(value).toISOString() : null;

interface ChargeRow {
  id: string; occurrence_id: string; title: string; starts_at: Date | string; status: string; amount_kopecks: string; created_at: Date | string;
}
interface PaymentRow { id: string; student_id: string; amount_kopecks: string; paid_at: Date | string; created_at: Date | string; note: string }
interface AllocationRow { id: string; payment_id: string; charge_id: string; amount_kopecks: string; created_at: Date | string }
interface CorrectionRow { id: string; payment_id: string; charge_id: string; amount_kopecks: string; reason: string; created_at: Date | string; teacher_id: string; author_email: string }
interface ChargeAdjustmentRow { id: string; charge_id: string; delta_kopecks: string; previous_amount_kopecks: string; new_amount_kopecks: string; reason: string; created_at: Date | string; teacher_id: string; author_email: string }

async function chargeNet(db: Db, chargeId: string): Promise<{ amount: number; net: number; ledgerCount: number }> {
  const result = await db.query<{ amount: string; net: string; ledger: string }>(
    `SELECT c.amount_kopecks::text AS amount,
       (COALESCE((SELECT sum(a.amount_kopecks) FROM finance_allocations a WHERE a.charge_id = c.id), 0) +
        COALESCE((SELECT sum(f.amount_kopecks) FROM finance_corrections f WHERE f.charge_id = c.id), 0))::text AS net,
       ((SELECT count(*) FROM finance_allocations a WHERE a.charge_id = c.id) +
        (SELECT count(*) FROM finance_corrections f WHERE f.charge_id = c.id))::text AS ledger
     FROM finance_charges c WHERE c.id = $1`, [chargeId]);
  const row = result.rows[0];
  if (!row) throw new HttpError(404, "NOT_FOUND", "Начисление не найдено");
  return { amount: Number(row.amount), net: Number(row.net), ledgerCount: Number(row.ledger) };
}

/** Сводка только по своим ученикам. Статус занятия не обнуляет долг: отмена не отменяет начисление. */
export async function getStudentFinance(db: Db, teacherId: string, studentId: string) {
  const own = await db.query<{ id: string; name: string }>("SELECT id, name FROM student_profiles WHERE id = $1 AND teacher_id = $2", [studentId, teacherId]);
  if (!own.rows[0]) throw new HttpError(404, "NOT_FOUND", "Student not found");
  const charges = await db.query<ChargeRow>(
    `SELECT c.id, c.occurrence_id, o.title, o.starts_at, o.status, c.amount_kopecks::text AS amount_kopecks, c.created_at
     FROM finance_charges c JOIN schedule_occurrences o ON o.id = c.occurrence_id
     WHERE c.teacher_id = $1 AND c.student_id = $2 ORDER BY o.starts_at DESC, c.created_at`, [teacherId, studentId]);
  const allocations = await db.query<AllocationRow & { paid_at: Date | string }>(
    `SELECT a.id, a.payment_id, a.charge_id, a.amount_kopecks::text AS amount_kopecks, a.created_at, p.paid_at
     FROM finance_allocations a JOIN finance_payments p ON p.id = a.payment_id
     JOIN finance_charges c ON c.id = a.charge_id WHERE c.teacher_id = $1 AND c.student_id = $2`, [teacherId, studentId]);
  const corrections = await db.query<CorrectionRow>(
    `SELECT f.id, f.payment_id, f.charge_id, f.amount_kopecks::text AS amount_kopecks, f.reason, f.created_at,
            f.teacher_id, u.email AS author_email
     FROM finance_corrections f JOIN finance_charges c ON c.id = f.charge_id JOIN users u ON u.id = f.teacher_id
     WHERE c.teacher_id = $1 AND c.student_id = $2 ORDER BY f.created_at, f.id`, [teacherId, studentId]);
  const adjustments = await db.query<ChargeAdjustmentRow>(
    `SELECT a.id, a.charge_id, a.delta_kopecks::text, a.previous_amount_kopecks::text, a.new_amount_kopecks::text,
            a.reason, a.created_at, a.teacher_id, u.email AS author_email
     FROM finance_charge_adjustments a JOIN finance_charges c ON c.id = a.charge_id JOIN users u ON u.id = a.teacher_id
     WHERE c.teacher_id = $1 AND c.student_id = $2 ORDER BY a.created_at, a.id`, [teacherId, studentId]);
  const adjustmentsByCharge = new Map<string, ChargeAdjustmentRow[]>();
  for (const a of adjustments.rows) adjustmentsByCharge.set(a.charge_id, [...(adjustmentsByCharge.get(a.charge_id) ?? []), a]);
  const adjustmentDto = (a: ChargeAdjustmentRow) => ({
    id: a.id, chargeId: a.charge_id, deltaKopecks: Number(a.delta_kopecks), deltaAmount: rub(Number(a.delta_kopecks)),
    previousAmountKopecks: Number(a.previous_amount_kopecks), newAmountKopecks: Number(a.new_amount_kopecks),
    previousAmount: rub(Number(a.previous_amount_kopecks)), newAmount: rub(Number(a.new_amount_kopecks)),
    reason: a.reason, authorId: a.teacher_id, authorEmail: a.author_email, createdAt: iso(a.created_at),
  });
  const payments = await db.query<PaymentRow>(
    `SELECT id, student_id, amount_kopecks::text AS amount_kopecks, paid_at, created_at, note
     FROM finance_payments WHERE teacher_id = $1 AND student_id = $2 ORDER BY paid_at DESC, created_at DESC`, [teacherId, studentId]);

  const netByCharge = new Map<string, number>();
  const chargePaidAt = new Map<string, string>();
  for (const a of allocations.rows) {
    netByCharge.set(a.charge_id, (netByCharge.get(a.charge_id) ?? 0) + Number(a.amount_kopecks));
    const at = iso(a.paid_at)!;
    if (!chargePaidAt.has(a.charge_id) || at > chargePaidAt.get(a.charge_id)!) chargePaidAt.set(a.charge_id, at);
  }
  for (const f of corrections.rows) {
    netByCharge.set(f.charge_id, (netByCharge.get(f.charge_id) ?? 0) + Number(f.amount_kopecks));
    const at = iso(f.created_at)!;
    if (!chargePaidAt.has(f.charge_id) || at > chargePaidAt.get(f.charge_id)!) chargePaidAt.set(f.charge_id, at);
  }
  let chargedKopecks = 0, paidKopecks = 0, outstandingKopecks = 0;
  const chargeDtos = charges.rows.map((c) => {
    const amount = Number(c.amount_kopecks);
    const paidAmount = Math.max(0, Math.min(amount, netByCharge.get(c.id) ?? 0));
    const remainingAmount = Math.max(0, amount - paidAmount);
    // Долг существует независимо от статуса: отмена занятия не отменяет начисление.
    const outstandingAmount = remainingAmount;
    const paid = amount > 0 && paidAmount >= amount;
    chargedKopecks += amount; paidKopecks += paidAmount; outstandingKopecks += outstandingAmount;
    return {
      id: c.id, occurrenceId: c.occurrence_id, title: c.title, startsAt: iso(c.starts_at), status: c.status,
      amount: rub(amount), paidAmount: rub(paidAmount), remainingAmount: rub(remainingAmount), outstandingAmount: rub(outstandingAmount),
      paid, paidAt: paid ? chargePaidAt.get(c.id) ?? null : null,
      amountKopecks: amount, paidKopecks: paidAmount, remainingKopecks: remainingAmount, outstandingKopecks: outstandingAmount,
      adjustments: (adjustmentsByCharge.get(c.id) ?? []).map(adjustmentDto),
    };
  });
  const allocationsByPayment = new Map<string, AllocationRow[]>();
  for (const a of allocations.rows) allocationsByPayment.set(a.payment_id, [...(allocationsByPayment.get(a.payment_id) ?? []), a]);
  const correctionsByPayment = new Map<string, CorrectionRow[]>();
  for (const f of corrections.rows) correctionsByPayment.set(f.payment_id, [...(correctionsByPayment.get(f.payment_id) ?? []), f]);
  const chargeTitle = new Map(chargeDtos.map((c) => [c.id, c]));
  const paymentDtos = payments.rows.map((p) => {
    const gross = Number(p.amount_kopecks);
    const ownCorrections = correctionsByPayment.get(p.id) ?? [];
    const net = gross + ownCorrections.reduce((sum, f) => sum + Number(f.amount_kopecks), 0);
    return {
      id: p.id, studentId: p.student_id, amount: rub(gross), amountKopecks: gross, netAmount: rub(net), netKopecks: net,
      paidAt: iso(p.paid_at), createdAt: iso(p.created_at), note: p.note,
      allocations: (allocationsByPayment.get(p.id) ?? []).map((a) => {
        const charge = chargeTitle.get(a.charge_id);
        return { chargeId: a.charge_id, occurrenceId: charge?.occurrenceId, title: charge?.title, startsAt: charge?.startsAt, amount: rub(Number(a.amount_kopecks)), amountKopecks: Number(a.amount_kopecks) };
      }),
      corrections: ownCorrections.map((f) => ({ id: f.id, chargeId: f.charge_id, paymentId: f.payment_id, amount: rub(Number(f.amount_kopecks)), amountKopecks: Number(f.amount_kopecks), reason: f.reason, authorId: f.teacher_id, authorEmail: f.author_email, createdAt: iso(f.created_at) })),
    };
  });
  return {
    studentId, studentName: own.rows[0].name, currency: "RUB" as const,
    totals: { charged: rub(chargedKopecks), paid: rub(paidKopecks), outstanding: rub(outstandingKopecks), chargedKopecks, paidKopecks, outstandingKopecks },
    charges: chargeDtos, payments: paymentDtos,
    corrections: corrections.rows.map((f) => ({ id: f.id, paymentId: f.payment_id, chargeId: f.charge_id, amount: rub(Number(f.amount_kopecks)), amountKopecks: Number(f.amount_kopecks), reason: f.reason, authorId: f.teacher_id, authorEmail: f.author_email, createdAt: iso(f.created_at) })),
    chargeAdjustments: adjustments.rows.map(adjustmentDto),
    scope: { advances: false, realRefunds: false, paymentTransfer: false, note: "Учётные корректировки не являются фактическим возвратом денег. Авансы, возвраты реальных денег и перенос платежа между занятиями или участниками не поддерживаются." },
  };
}

async function insertPayment(client: pg.PoolClient, teacherId: string, studentId: string, occurrenceId: string, chargeId: string, amountKopecks: number, paidAt: Date, note: string) {
  const payment = (await client.query<PaymentRow>(
    `INSERT INTO finance_payments (teacher_id, student_id, amount_kopecks, paid_at, note) VALUES ($1, $2, $3, $4, $5)
     RETURNING id, student_id, amount_kopecks::text AS amount_kopecks, paid_at, created_at, note`,
    [teacherId, studentId, amountKopecks, paidAt.toISOString(), note])).rows[0];
  const allocation = await client.query<AllocationRow>(
    "INSERT INTO finance_allocations (payment_id, charge_id, amount_kopecks) VALUES ($1, $2, $3) RETURNING id, payment_id, charge_id, amount_kopecks::text AS amount_kopecks, created_at",
    [payment.id, chargeId, amountKopecks]);
  await client.query("UPDATE schedule_occurrences SET finance_frozen = true WHERE id = $1 AND teacher_id = $2", [occurrenceId, teacherId]);
  return {
    id: payment.id, studentId: payment.student_id, occurrenceId, chargeId, allocationId: allocation.rows[0].id,
    amount: rub(amountKopecks), amountKopecks, netAmount: rub(amountKopecks), netKopecks: amountKopecks, paidAt: iso(payment.paid_at), createdAt: iso(payment.created_at), note: payment.note,
  };
}

async function financeLock(client: pg.PoolClient, studentId: string): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`finance:${studentId}`]);
}

export interface PaymentInput { occurrenceId: string; studentId: string; amount: number; paidAt?: string; note?: string }

export async function recordPayment(pool: pg.Pool, teacherId: string, input: PaymentInput, key: string) {
  return withTransaction(pool, async (client) => idempotent(client, teacherId, key, "finance-payment", { kind: "payment", ...input }, async () => {
    await financeLock(client, input.studentId);
    const occurrenceId = await materializeOccurrence(client, teacherId, input.occurrenceId);
    const occurrence = (await client.query<{ status: string; title: string }>("SELECT status, title FROM schedule_occurrences WHERE id = $1 AND teacher_id = $2 FOR UPDATE", [occurrenceId, teacherId])).rows[0];
    if (!occurrence) throw new HttpError(404, "NOT_FOUND", "Lesson not found");
    const participant = (await client.query<{ final_price: string; charge_id: string | null }>(
      `SELECT p.final_price::text, c.id AS charge_id FROM schedule_occurrence_participants p
       LEFT JOIN finance_charges c ON c.occurrence_id = p.occurrence_id AND c.student_id = p.student_id
       WHERE p.occurrence_id = $1 AND p.student_id = $2 AND EXISTS (SELECT 1 FROM student_profiles s WHERE s.id = p.student_id AND s.teacher_id = $3)`,
      [occurrenceId, input.studentId, teacherId])).rows[0];
    if (!participant) throw new HttpError(404, "NOT_FOUND", "Участник не найден в этом занятии");
    // Начисление возникает только у проведённого занятия; уже возникшее начисление
    // (в том числе у отменённого занятия) сохраняет долг и допускает его погашение.
    if (occurrence.status !== "completed" && !participant.charge_id) {
      throw new HttpError(409, "LESSON_NOT_CHARGED", "Оплата возможна по начислению проведённого занятия; у этого занятия начисления ещё нет");
    }
    let chargeId = participant.charge_id;
    if (!chargeId) {
      const inserted = await client.query<{ id: string }>(
        "INSERT INTO finance_charges (teacher_id, occurrence_id, student_id, amount_kopecks) VALUES ($1, $2, $3, $4) RETURNING id",
        [teacherId, occurrenceId, input.studentId, decimalKopecks(participant.final_price)]);
      chargeId = inserted.rows[0].id;
    }
    await client.query("SELECT id FROM finance_charges WHERE id = $1 FOR UPDATE", [chargeId]);
    const state = await chargeNet(client, chargeId);
    const due = state.amount - state.net;
    const requested = rublesToKopecks(input.amount);
    if (requested <= 0) throw new HttpError(400, "VALIDATION_ERROR", "Сумма оплаты должна быть больше нуля");
    if (due <= 0) throw new HttpError(409, "ALREADY_PAID", "Начисление уже оплачено");
    if (requested > due) throw new HttpError(409, "PAYMENT_EXCEEDS_DEBT", `Сумма оплаты превышает остаток долга. Допустимая сумма: ${(due / 100).toFixed(2)} ₽. Авансы и переплаты не принимаются`);
    const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();
    if (!Number.isFinite(paidAt.getTime())) throw new HttpError(400, "VALIDATION_ERROR", "Некорректная дата оплаты");
    const payment = await insertPayment(client, teacherId, input.studentId, occurrenceId, chargeId, requested, paidAt, (input.note ?? "").trim());
    return { status: 201, body: { payment, summary: await getStudentFinance(client, teacherId, input.studentId) } };
  }));
}

export interface CloseDebtInput { studentId: string; paidAt?: string; note?: string }

/** Закрывает весь подтверждённый остаток долга, включая начисления отменённых занятий. Повтор ключа не создаёт оплат. */
export async function closeStudentDebt(pool: pg.Pool, teacherId: string, input: CloseDebtInput, key: string) {
  return withTransaction(pool, async (client) => idempotent(client, teacherId, key, "finance-close-debt", { kind: "close-debt", ...input }, async () => {
    const own = await client.query("SELECT id FROM student_profiles WHERE id = $1 AND teacher_id = $2", [input.studentId, teacherId]);
    if (!own.rows[0]) throw new HttpError(404, "NOT_FOUND", "Student not found");
    await financeLock(client, input.studentId);
    const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();
    if (!Number.isFinite(paidAt.getTime())) throw new HttpError(400, "VALIDATION_ERROR", "Некорректная дата оплаты");
    const candidates = await client.query<{ id: string; occurrence_id: string; title: string }>(
      `SELECT c.id, c.occurrence_id, o.title FROM finance_charges c JOIN schedule_occurrences o ON o.id = c.occurrence_id
       WHERE c.teacher_id = $1 AND c.student_id = $2
       ORDER BY o.starts_at, c.id FOR UPDATE OF c`, [teacherId, input.studentId]);
    const payments = [];
    for (const charge of candidates.rows) {
      const state = await chargeNet(client, charge.id);
      const due = state.amount - state.net;
      if (due <= 0) continue;
      payments.push(await insertPayment(client, teacherId, input.studentId, charge.occurrence_id, charge.id, due, paidAt, (input.note ?? "").trim()));
    }
    return { status: 200, body: { payments, summary: await getStudentFinance(client, teacherId, input.studentId) } };
  }));
}

export interface CorrectionInput { chargeId?: string; amount?: number; reason: string }

/** Исправление уменьшает зачтённую сумму конкретного платежа. Исходный платёж и другие суммы не переписываются. */
export async function correctPayment(pool: pg.Pool, teacherId: string, paymentId: string, input: CorrectionInput, key: string) {
  return withTransaction(pool, async (client) => idempotent(client, teacherId, key, "finance-correction", { kind: "correction", paymentId, ...input }, async () => {
    const payment = (await client.query<PaymentRow>("SELECT id, student_id, amount_kopecks::text AS amount_kopecks, paid_at, created_at, note FROM finance_payments WHERE id = $1 AND teacher_id = $2", [paymentId, teacherId])).rows[0];
    if (!payment) throw new HttpError(404, "NOT_FOUND", "Платёж не найден");
    await financeLock(client, payment.student_id);
    const allocations = (await client.query<AllocationRow>("SELECT id, payment_id, charge_id, amount_kopecks::text AS amount_kopecks, created_at FROM finance_allocations WHERE payment_id = $1 ORDER BY created_at, id", [paymentId])).rows;
    let allocation = allocations[0];
    if (input.chargeId) {
      allocation = allocations.find((a) => a.charge_id === input.chargeId)!;
      if (!allocation) throw new HttpError(404, "NOT_FOUND", "Этот платёж не относится к указанному начислению");
    } else if (allocations.length !== 1) {
      throw new HttpError(400, "CHARGE_REQUIRED", "Платёж распределён на несколько занятий — укажите chargeId");
    }
    await client.query("SELECT id FROM finance_charges WHERE id = $1 FOR UPDATE", [allocation.charge_id]);
    const corrected = await client.query<{ total: string }>(
      "SELECT COALESCE(sum(amount_kopecks), 0)::text AS total FROM finance_corrections WHERE payment_id = $1 AND charge_id = $2", [paymentId, allocation.charge_id]);
    const reversible = Number(allocation.amount_kopecks) + Number(corrected.rows[0].total);
    if (reversible <= 0) throw new HttpError(409, "PAYMENT_ALREADY_CORRECTED", "Это распределение уже полностью исправлено");
    const reversal = input.amount === undefined ? reversible : rublesToKopecks(input.amount);
    if (reversal <= 0) throw new HttpError(400, "VALIDATION_ERROR", "Сумма исправления должна быть больше нуля");
    if (reversal > reversible) throw new HttpError(409, "CORRECTION_EXCEEDS_PAYMENT", "Исправление превышает ещё не исправленную сумму платежа");
    const reason = input.reason.trim();
    const row = (await client.query<Omit<CorrectionRow, "author_email">>(
      `INSERT INTO finance_corrections (teacher_id, payment_id, charge_id, amount_kopecks, reason)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, payment_id, charge_id, amount_kopecks::text AS amount_kopecks, reason, created_at, teacher_id`,
      [teacherId, paymentId, allocation.charge_id, -reversal, reason])).rows[0];
    const author = (await client.query<{ email: string }>("SELECT email FROM users WHERE id = $1", [teacherId])).rows[0];
    const correction = { id: row.id, paymentId: row.payment_id, chargeId: row.charge_id, amount: rub(Number(row.amount_kopecks)), amountKopecks: Number(row.amount_kopecks), reason: row.reason, authorId: row.teacher_id, authorEmail: author.email, createdAt: iso(row.created_at), note: "Учётная корректировка ошибочно учтённой оплаты; это не фактический возврат денег" };
    return { status: 201, body: { correction, summary: await getStudentFinance(client, teacherId, payment.student_id) } };
  }));
}


export interface ChargeAdjustmentInput { chargeId: string; newAmount: number; expectedAmountKopecks: number; reason: string }

/** Явное изменение начисления. Уменьшение ниже уже учтённых оплат запрещено: возврат/зачёт не входит в T07. */
export async function adjustCharge(pool: pg.Pool, teacherId: string, input: ChargeAdjustmentInput, key: string) {
  return withTransaction(pool, async (client) => idempotent(client, teacherId, key, "finance-charge-adjustment", { kind: "charge-adjustment", ...input }, async () => {
    const reason = input.reason.trim();
    if (!reason) throw new HttpError(400, "VALIDATION_ERROR", "Причина изменения начисления обязательна");
    const owner = (await client.query<{ student_id: string }>("SELECT student_id FROM finance_charges WHERE id = $1 AND teacher_id = $2", [input.chargeId, teacherId])).rows[0];
    if (!owner) throw new HttpError(404, "NOT_FOUND", "Начисление не найдено");
    await financeLock(client, owner.student_id);
    const locked = (await client.query<{ student_id: string; amount_kopecks: string; title: string; status: string }>(
      `SELECT c.student_id, c.amount_kopecks::text, o.title, o.status FROM finance_charges c JOIN schedule_occurrences o ON o.id = c.occurrence_id
       WHERE c.id = $1 AND c.teacher_id = $2 FOR UPDATE OF c`, [input.chargeId, teacherId])).rows[0];
    if (!locked) throw new HttpError(404, "NOT_FOUND", "Начисление не найдено");
    const requested = rublesToKopecks(input.newAmount);
    if (requested < 0) throw new HttpError(400, "VALIDATION_ERROR", "Начисление не может быть отрицательным");
    const previous = Number(locked.amount_kopecks);
    if (previous !== input.expectedAmountKopecks) throw new HttpError(409, "VERSION_CONFLICT", "Начисление уже изменено в другом окне. Обновите карточку и повторите действие.");
    if (requested === previous) throw new HttpError(409, "CHARGE_ALREADY_SET", "Начисление уже имеет указанную сумму");
    const state = await chargeNet(client, input.chargeId);
    if (requested < state.net) {
      throw new HttpError(409, "CHARGE_ADJUSTMENT_BELOW_PAID", `Нельзя уменьшить начисление до ${(requested / 100).toFixed(2)} ₽: уже учтено оплат на ${(state.net / 100).toFixed(2)} ₽. Переплата, возврат или зачёт пока не поддерживаются`);
    }
    const row = (await client.query<Omit<ChargeAdjustmentRow, "author_email">>(
      `INSERT INTO finance_charge_adjustments (teacher_id, charge_id, delta_kopecks, previous_amount_kopecks, new_amount_kopecks, reason)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, charge_id, delta_kopecks::text, previous_amount_kopecks::text, new_amount_kopecks::text, reason, created_at, teacher_id`,
      [teacherId, input.chargeId, requested - previous, previous, requested, reason])).rows[0];
    await client.query("UPDATE finance_charges SET amount_kopecks = $2 WHERE id = $1", [input.chargeId, requested]);
    const author = (await client.query<{ email: string }>("SELECT email FROM users WHERE id = $1", [teacherId])).rows[0];
    const adjustment = {
      id: row.id, chargeId: row.charge_id, deltaKopecks: Number(row.delta_kopecks), deltaAmount: rub(Number(row.delta_kopecks)),
      previousAmountKopecks: Number(row.previous_amount_kopecks), newAmountKopecks: Number(row.new_amount_kopecks),
      previousAmount: rub(Number(row.previous_amount_kopecks)), newAmount: rub(Number(row.new_amount_kopecks)),
      reason: row.reason, authorId: row.teacher_id, authorEmail: author.email, createdAt: iso(row.created_at),
    };
    return { status: 201, body: { adjustment, summary: await getStudentFinance(client, teacherId, locked.student_id) } };
  }));
}
