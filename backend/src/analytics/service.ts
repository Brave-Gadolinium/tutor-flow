import type pg from "pg";
import { addDays, localToUtc, roundMoney, utcToLocalDate, weekdayOf } from "../schedule/time.js";
import { listTeacherOccurrences, type TeacherOccurrence } from "../schedule/service.js";

type Db = pg.Pool | pg.PoolClient;
export type Granularity = "day" | "week" | "month";
export interface AnalyticsQuery {
  from: string;
  to: string;
  timezone: string;
  granularity: Granularity;
  studentIds: string[];
}

const SHORT_MONTHS = ["янв.", "февр.", "мар.", "апр.", "мая", "июн.", "июл.", "авг.", "сент.", "окт.", "нояб.", "дек."];
const LONG_MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
const rub = (kopecks: number) => roundMoney(kopecks / 100);
function shortDate(date: string): string {
  return `${date.slice(8, 10)} ${SHORT_MONTHS[Number(date.slice(5, 7)) - 1]}`;
}
function bucketKey(localDate: string, granularity: Granularity): string {
  if (granularity === "day") return localDate;
  if (granularity === "month") return `${localDate.slice(0, 7)}-01`;
  return addDays(localDate, -((weekdayOf(localDate) + 6) % 7));
}
function bucketLabel(key: string, granularity: Granularity): string {
  if (granularity === "day") return shortDate(key);
  if (granularity === "month") return `${LONG_MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
  const end = addDays(key, 6);
  return `${shortDate(key)} - ${shortDate(end)}`;
}
/** Все календарные корзины диапазона включительно, включая пустые. */
function makeBuckets(from: string, to: string, granularity: Granularity) {
  const buckets: Array<{ bucketKey: string; label: string }> = [];
  let cursor = granularity === "month" ? `${from.slice(0, 7)}-01` : granularity === "week" ? bucketKey(from, "week") : from;
  while (cursor <= to) {
    buckets.push({ bucketKey: cursor, label: bucketLabel(cursor, granularity) });
    cursor = granularity === "day" ? addDays(cursor, 1) : granularity === "week" ? addDays(cursor, 7) : `${cursor.slice(0, 7)}-01` === cursor ? (() => { const y = Number(cursor.slice(0, 4)), m = Number(cursor.slice(5, 7)); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`; })() : to;
  }
  return buckets;
}
function boundaries(from: string, to: string, timezone: string): { fromUtc: string; toUtc: string } {
  const start = localToUtc(from, "00:00", timezone);
  const end = localToUtc(addDays(to, 1), "00:00", timezone);
  if (!start || !end || end <= start) throw new Error("Invalid analytics boundaries");
  return { fromUtc: start.toISOString(), toUtc: end.toISOString() };
}

interface PaymentIncomeRow {
  id: string;
  student_id: string;
  student_name: string;
  paid_at: Date;
  net_kopecks: string;
}
/**
 * Учтённый доход — неизменяемые платежи плюс подписанные бухгалтерские корректировки.
 * Это не сумма фактически возвращённых денег: корректировка лишь уменьшает/восстанавливает учёт.
 */
async function incomeRows(db: Db, teacherId: string, timezone: string, from: string, to: string, studentIds: string[]): Promise<PaymentIncomeRow[]> {
  const { fromUtc, toUtc } = boundaries(from, to, timezone);
  const params: unknown[] = [teacherId, fromUtc, toUtc];
  let studentSql = "";
  if (studentIds.length) {
    params.push(studentIds);
    studentSql = ` AND p.student_id = ANY($${params.length}::uuid[])`;
  }
  const result = await db.query<PaymentIncomeRow>(
    `SELECT p.id, p.student_id, s.name AS student_name, p.paid_at,
       (p.amount_kopecks + COALESCE((SELECT SUM(f.amount_kopecks) FROM finance_corrections f
          WHERE f.payment_id = p.id AND f.teacher_id = p.teacher_id), 0))::text AS net_kopecks
     FROM finance_payments p JOIN student_profiles s ON s.id = p.student_id AND s.teacher_id = p.teacher_id
     WHERE p.teacher_id = $1 AND p.paid_at >= $2 AND p.paid_at < $3${studentSql}
     ORDER BY p.paid_at, p.id`,
    params,
  );
  return result.rows;
}

export async function getAnalytics(db: Db, teacherId: string, query: AnalyticsQuery) {
  const rows = (await incomeRows(db, teacherId, query.timezone, query.from, query.to, query.studentIds))
    .filter((row) => Number(row.net_kopecks) > 0);
  const buckets = makeBuckets(query.from, query.to, query.granularity).map((bucket) => ({
    ...bucket, amount: 0, amountKopecks: 0, paymentsCount: 0,
  }));
  const byKey = new Map(buckets.map((bucket) => [bucket.bucketKey, bucket]));
  const byStudent = new Map<string, { studentId: string; studentName: string; amountKopecks: number; paymentsCount: number }>();
  let totalKopecks = 0;
  for (const row of rows) {
    const kopecks = Number(row.net_kopecks);
    totalKopecks += kopecks;
    const localDate = utcToLocalDate(row.paid_at, query.timezone);
    const bucket = byKey.get(bucketKey(localDate, query.granularity));
    if (bucket) { bucket.amountKopecks += kopecks; bucket.paymentsCount += 1; }
    const student = byStudent.get(row.student_id);
    if (student) { student.amountKopecks += kopecks; student.paymentsCount += 1; }
    else byStudent.set(row.student_id, { studentId: row.student_id, studentName: row.student_name, amountKopecks: kopecks, paymentsCount: 1 });
  }
  for (const bucket of buckets) bucket.amount = rub(bucket.amountKopecks);
  const incomeByStudent = [...byStudent.values()].map((item) => ({ ...item, amount: rub(item.amountKopecks) }))
    .sort((a, b) => b.amountKopecks - a.amountKopecks || a.studentName.localeCompare(b.studentName, "ru"));
  const paymentsCount = rows.length;
  return {
    currency: "RUB" as const,
    timezone: query.timezone,
    filters: { dateFrom: query.from, dateTo: query.to, granularity: query.granularity, studentIds: query.studentIds },
    generatedAt: new Date().toISOString(),
    summary: {
      totalIncomeKopecks: totalKopecks, totalIncome: rub(totalKopecks),
      paymentsCount, averagePaymentKopecks: paymentsCount ? Math.round(totalKopecks / paymentsCount) : 0,
      averagePayment: paymentsCount ? roundMoney(totalKopecks / 100 / paymentsCount) : 0,
      topStudent: incomeByStudent[0] ?? null,
    },
    timeline: buckets,
    incomeByStudent,
    accountingBasis: "Учтённые оплаты за вычетом бухгалтерских корректировок. Не является суммой фактически возвращённых денег; авансы, переплаты и перенос платежа не поддерживаются.",
  };
}

interface ChargeBalanceRow { amount_kopecks: string; net_kopecks: string }
async function financeBalances(db: Db, teacherId: string) {
  const rows = (await db.query<ChargeBalanceRow>(
    `SELECT c.amount_kopecks::text,
       (COALESCE((SELECT SUM(a.amount_kopecks) FROM finance_allocations a WHERE a.charge_id = c.id), 0)
        + COALESCE((SELECT SUM(f.amount_kopecks) FROM finance_corrections f WHERE f.charge_id = c.id), 0))::text AS net_kopecks
     FROM finance_charges c WHERE c.teacher_id = $1`, [teacherId],
  )).rows;
  let charged = 0, paid = 0, outstanding = 0;
  for (const row of rows) {
    const amount = Number(row.amount_kopecks);
    const net = Math.max(0, Number(row.net_kopecks));
    const recognized = Math.min(amount, net);
    charged += amount; paid += recognized; outstanding += Math.max(0, amount - recognized);
  }
  return { chargedKopecks: charged, paidKopecks: paid, outstandingKopecks: outstanding, charged: rub(charged), paid: rub(paid), outstanding: rub(outstanding) };
}

function overviewLesson(item: TeacherOccurrence) {
  return {
    id: item.id, title: item.title, startsAt: item.startsAt, durationMin: item.durationMin, status: item.status,
    source: item.source, kind: item.kind, seriesId: item.seriesId ?? null, occurrenceKey: item.occurrenceKey ?? null,
    participants: item.participants.map((participant) => ({ studentId: participant.studentId, studentName: participant.studentName, finalPrice: participant.finalPrice ?? null })),
  };
}

export async function getOverview(db: Db, teacherId: string, timezone: string, now = new Date()) {
  const today = utcToLocalDate(now, timezone);
  const todayStart = localToUtc(today, "00:00", timezone);
  const tomorrowStart = localToUtc(addDays(today, 1), "00:00", timezone);
  const next7End = localToUtc(addDays(today, 8), "00:00", timezone);
  if (!todayStart || !tomorrowStart || !next7End) throw new Error("Invalid local day boundaries");
  const horizonEnd = new Date(Math.max(tomorrowStart.getTime(), next7End.getTime()));
  // Для горизонта 7 дней берём календарные сутки в TZ преподавателя; DST не ломает границы, потому что они вычислены Intl-помощником.
  const occurrences = await listTeacherOccurrences(db, teacherId, { from: todayStart, to: next7End, maxDays: 9 });
  const todayOccurrences = occurrences.filter((item) => {
    const at = new Date(item.startsAt).getTime();
    return at >= todayStart.getTime() && at < tomorrowStart.getTime();
  });
  const nowMs = now.getTime();
  const upcoming = occurrences.filter((item) => item.status === "scheduled" && new Date(item.startsAt).getTime() >= nowMs);
  const activeResult = await db.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM student_profiles WHERE teacher_id = $1 AND is_active = true", [teacherId]);
  const totals = await financeBalances(db, teacherId);
  const todayIncomeRows = await incomeRows(db, teacherId, timezone, today, today, []);
  const todayIncomeKopecks = todayIncomeRows.reduce((sum, row) => sum + Math.max(0, Number(row.net_kopecks)), 0);
  const todayIncomePayments = todayIncomeRows.filter((row) => Number(row.net_kopecks) > 0).length;
  return {
    currency: "RUB" as const, timezone, generatedAt: now.toISOString(), todayDate: today,
    metrics: {
      lessonsToday: todayOccurrences.length,
      completedToday: todayOccurrences.filter((item) => item.status === "completed").length,
      cancelledToday: todayOccurrences.filter((item) => item.status === "cancelled").length,
      scheduledToday: todayOccurrences.filter((item) => item.status === "scheduled").length,
      scheduledNext7Days: upcoming.length,
      activeStudents: Number(activeResult.rows[0]?.count ?? 0),
      ...totals,
      todayIncomeKopecks, todayIncome: rub(todayIncomeKopecks), todayIncomePayments,
    },
    today: { date: today, lessons: todayOccurrences.map(overviewLesson) },
    next7Days: {
      from: now.toISOString(), to: horizonEnd.toISOString(),
      lessons: upcoming.map(overviewLesson),
    },
    accountingBasis: "Деньги — рубли из серверной книги начислений и оплат. Учтено оплат показано за вычетом бухгалтерских корректировок; это не фактические возвраты. Долг включает начисления отменённых проведённых занятий.",
  };
}
