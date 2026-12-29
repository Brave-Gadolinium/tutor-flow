import { createHash } from "node:crypto";
import type pg from "pg";
import { HttpError } from "../http/httpError.js";
import { withTransaction } from "../db/pool.js";
import {
  addDays, isValidDate, isValidTime, isValidTimezone, isWeekday, lessonPrice, localToUtc, roundMoney,
  utcToLocalDate, validRange, weekdayOf,
} from "./time.js";

type Db = pg.Pool | pg.PoolClient;
export type ScheduleSource = "series" | "override" | "one-off";
export type ScheduleStatus = "scheduled" | "completed" | "cancelled";

export interface ParticipantInput { studentId: string; finalPrice?: number }
export interface OneOffInput {
  title: string; startsAt: string; durationMin: number; notes: string; status?: ScheduleStatus; participants: ParticipantInput[]; selfEmploymentRegistered?: boolean; courseNodeId?: string | null;
}
export interface SeriesInput {
  title: string; weekday: number; startTime: string; startDate: string; endDate: string | null;
  timezone: string; durationMin: number; notes: string; participantIds: string[];
}
export interface SeriesUpdateInput extends SeriesInput { expectedVersion: number }
export interface SeriesTerminateInput { expectedVersion: number; cancelMoved?: boolean }
export interface OccurrenceInput {
  title: string; startsAt: string; durationMin: number; status: ScheduleStatus; notes: string; participants: ParticipantInput[]; expectedVersion: number; selfEmploymentRegistered?: boolean; courseNodeId?: string | null;
}

interface SeriesRow {
  id: string; teacher_id: string; title: string; weekday: number; start_time: string; start_date: string; end_date: string | null;
  timezone: string; duration_minutes: number; notes: string; revision: number; created_at: Date | string; updated_at: Date | string;
  terminated_at: Date | string | null;
}
interface ExplicitRow {
  id: string; teacher_id: string; series_id: string | null; occurrence_key: string | null; title: string; starts_at: Date | string;
  duration_minutes: number; status: ScheduleStatus; notes: string; revision: number; created_at: Date | string; updated_at: Date | string;
  series_timezone: string | null; series_start_time: string | null; is_materialized: boolean; finance_frozen: boolean; self_employment_registered: boolean; course_node_id: string | null; course_node_title: string | null;
}
interface ParticipantRow {
  occurrence_id: string; student_id: string; student_name: string; hourly_rate_snapshot: string; final_price: string;
  charge_kopecks: string | null; net_kopecks: string; ledger_count: string; paid_at: Date | string | null;
}

// is_paid/paid_at — только производные значения ledger. Отдельного флага оплаты в БД нет.
const NET_KOPECKS = `(COALESCE((SELECT sum(a.amount_kopecks) FROM finance_allocations a WHERE a.charge_id = c.id), 0) +
  COALESCE((SELECT sum(fc.amount_kopecks) FROM finance_corrections fc WHERE fc.charge_id = c.id), 0))::bigint`;
const PARTICIPANT_MONEY = `p.occurrence_id, p.student_id, s.name AS student_name, p.hourly_rate_snapshot::text,
  p.final_price::text, c.amount_kopecks::text AS charge_kopecks,
  ${NET_KOPECKS}::text AS net_kopecks,
  ((SELECT count(*) FROM finance_allocations a WHERE a.charge_id = c.id) +
   (SELECT count(*) FROM finance_corrections fc WHERE fc.charge_id = c.id))::text AS ledger_count,
  CASE WHEN c.id IS NOT NULL AND ${NET_KOPECKS} >= c.amount_kopecks AND c.amount_kopecks > 0 THEN
    (SELECT max(events.at) FROM (
      SELECT fp.paid_at AS at FROM finance_allocations a JOIN finance_payments fp ON fp.id = a.payment_id WHERE a.charge_id = c.id
      UNION ALL SELECT fc.created_at FROM finance_corrections fc WHERE fc.charge_id = c.id
    ) events)
  ELSE NULL END AS paid_at`;

const SERIES_COLUMNS = `id, teacher_id, title, weekday, start_time::text AS start_time, start_date::text AS start_date,
  end_date::text AS end_date, timezone, duration_minutes, notes, revision, created_at, updated_at, terminated_at`;
const EXPLICIT_SELECT = `SELECT o.id, o.teacher_id, o.series_id, o.occurrence_key::text AS occurrence_key, o.title, o.starts_at,
  o.duration_minutes, o.status, o.notes, o.revision, o.created_at, o.updated_at, o.is_materialized, o.finance_frozen, o.self_employment_registered, o.course_node_id, cn.title AS course_node_title,
  s.timezone AS series_timezone, to_char(s.start_time, 'HH24:MI') AS series_start_time
  FROM schedule_occurrences o LEFT JOIN lesson_series s ON s.id = o.series_id LEFT JOIN course_nodes cn ON cn.id = o.course_node_id`;
const EXPLICIT_COLUMNS = "id, teacher_id, series_id, occurrence_key, title, starts_at, duration_minutes, status, notes, revision, created_at, updated_at, is_materialized, finance_frozen, self_employment_registered";

function iso(value: Date | string): string { return value instanceof Date ? value.toISOString() : new Date(value).toISOString(); }
function num(value: unknown): number { return Number(value); }
function virtualId(seriesId: string, date: string): string { return `series:${seriesId}:${date}`; }

interface TeacherParticipant { studentId: string; studentName: string; hourlyRateSnapshot: number; finalPrice: number; isPaid: boolean; paidAt?: string }
interface BaseOccurrence {
  id: string; source: ScheduleSource; kind: "one-off" | "series"; title: string; startsAt: string; durationMin: number;
  status: ScheduleStatus; notes: string; revision: number; seriesId?: string; occurrenceKey?: string; timezone: string | null;
  originalStartsAt?: string; createdAt: string; updatedAt: string; isMaterialized?: boolean;
  financeFrozen?: boolean; selfEmploymentRegistered: boolean; courseNodeId?: string | null; courseNodeTitle?: string | null;
}
export interface TeacherOccurrence extends BaseOccurrence { participants: TeacherParticipant[] }
export interface StudentOccurrence extends Omit<BaseOccurrence, "notes" | "selfEmploymentRegistered"> { participants: { studentId: string; studentName: string }[] }

async function loadParticipants(db: Db, occurrenceIds: string[]): Promise<Map<string, ParticipantRow[]>> {
  const map = new Map<string, ParticipantRow[]>();
  if (occurrenceIds.length === 0) return map;
  const result = await db.query<ParticipantRow>(
    `SELECT ${PARTICIPANT_MONEY}
     FROM schedule_occurrence_participants p JOIN student_profiles s ON s.id = p.student_id
     LEFT JOIN finance_charges c ON c.occurrence_id = p.occurrence_id AND c.student_id = p.student_id
     WHERE p.occurrence_id = ANY($1::uuid[]) ORDER BY s.name`, [occurrenceIds]);
  for (const row of result.rows) {
    const list = map.get(row.occurrence_id) ?? [];
    list.push(row); map.set(row.occurrence_id, list);
  }
  return map;
}

function explicitBase(row: ExplicitRow): BaseOccurrence {
  const base: BaseOccurrence = {
    id: row.id, source: row.is_materialized ? "series" : row.series_id ? "override" : "one-off", kind: row.series_id ? "series" : "one-off",
    title: row.title, startsAt: iso(row.starts_at), durationMin: row.duration_minutes, status: row.status, notes: row.notes,
    revision: row.revision, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at), timezone: row.series_timezone, selfEmploymentRegistered: row.self_employment_registered,
    ...(row.course_node_id ? { courseNodeId: row.course_node_id, courseNodeTitle: row.course_node_title ?? null } : {}),
  };
  if (row.is_materialized) base.isMaterialized = true;
  if (row.finance_frozen) base.financeFrozen = true;
  if (row.series_id && row.occurrence_key) {
    base.seriesId = row.series_id;
    base.occurrenceKey = row.occurrence_key;
    if (row.series_timezone && row.series_start_time) {
      const original = localToUtc(row.occurrence_key, row.series_start_time, row.series_timezone);
      if (original) base.originalStartsAt = original.toISOString();
    }
  }
  return base;
}

function teacherOccurrence(row: ExplicitRow, rows: ParticipantRow[]): TeacherOccurrence {
  return { ...explicitBase(row), participants: rows.map((p) => ({
    studentId: p.student_id, studentName: p.student_name, hourlyRateSnapshot: num(p.hourly_rate_snapshot),
    finalPrice: num(p.final_price),
    isPaid: p.charge_kopecks !== null && num(p.charge_kopecks) > 0 && num(p.net_kopecks) >= num(p.charge_kopecks),
    ...(p.paid_at ? { paidAt: iso(p.paid_at) } : {}),
  })) };
}

function studentOccurrence(base: BaseOccurrence, rows: Array<{ studentId: string; studentName: string }>): StudentOccurrence {
  const { notes: _privateNotes, selfEmploymentRegistered: _selfEmployment, ...safe } = base;
  return { ...safe, participants: rows.map((p) => ({ studentId: p.studentId, studentName: p.studentName })) };
}

async function expandSeries(db: Db, series: SeriesRow, rows: ParticipantRow[] | undefined, overrides: Set<string>, from: Date, to: Date): Promise<TeacherOccurrence[]> {
  const list: TeacherOccurrence[] = [];
  if (series.terminated_at) return list;
  const zone = series.timezone;
  const firstPossible = addDays(utcToLocalDate(from, zone), -1);
  const lastPossible = addDays(utcToLocalDate(to, zone), 1);
  let cursor = series.start_date > firstPossible ? series.start_date : firstPossible;
  const last = series.end_date && series.end_date < lastPossible ? series.end_date : lastPossible;
  if (!isValidTime(series.start_time.slice(0, 5))) return list;
  while (cursor <= last) {
    if (weekdayOf(cursor) === series.weekday) {
      const key = `${series.id}|${cursor}`;
      if (!overrides.has(key)) {
        const at = localToUtc(cursor, series.start_time.slice(0, 5), zone);
        if (at && at >= from && at < to) {
          const roster = rosterParticipants(rows ?? [], series.duration_minutes);
          list.push({
            id: virtualId(series.id, cursor), source: "series", kind: "series", title: series.title, startsAt: at.toISOString(),
            durationMin: series.duration_minutes, status: "scheduled", notes: series.notes, revision: series.revision,
            seriesId: series.id, occurrenceKey: cursor, timezone: zone, createdAt: iso(series.created_at), updatedAt: iso(series.updated_at), selfEmploymentRegistered: false,
            participants: roster,
          });
        }
      }
    }
    cursor = addDays(cursor, 1);
  }
  return list;
}

function rosterParticipants(rows: ParticipantRow[], durationMin: number): TeacherParticipant[] {
  return rows.map((p) => {
    const rate = num(p.hourly_rate_snapshot);
    return { studentId: p.student_id, studentName: p.student_name, hourlyRateSnapshot: rate, finalPrice: lessonPrice(rate, durationMin), isPaid: false };
  });
}

async function seriesRoster(db: Db, seriesIds: string[]): Promise<Map<string, ParticipantRow[]>> {
  const map = new Map<string, ParticipantRow[]>();
  if (seriesIds.length === 0) return map;
  const result = await db.query(
    `SELECT p.series_id, p.student_id, s.name AS student_name, s.default_hourly_rate::text AS hourly_rate_snapshot,
            0::text AS final_price, NULL::text AS charge_kopecks, '0'::text AS net_kopecks,
            '0'::text AS ledger_count, NULL::timestamptz AS paid_at
     FROM lesson_series_participants p JOIN student_profiles s ON s.id = p.student_id
     WHERE p.series_id = ANY($1::uuid[]) ORDER BY s.name`, [seriesIds]);
  for (const row of result.rows as unknown as Array<{ series_id: string } & ParticipantRow>) {
    const list = map.get(row.series_id) ?? []; list.push(row); map.set(row.series_id, list);
  }
  return map;
}

export interface OccurrenceFilters { from: Date; to: Date; studentId?: string; status?: ScheduleStatus; kind?: "one-off" | "series"; query?: string; maxDays?: number }

/** Все действующие занятия преподавателя: разовые, исключения серий и виртуальные экземпляры серий. */
export async function listTeacherOccurrences(db: Db, teacherId: string, filters: OccurrenceFilters): Promise<TeacherOccurrence[]> {
  validRange(filters.from, filters.to, filters.maxDays);
  const explicit = await db.query<ExplicitRow>(
    `${EXPLICIT_SELECT} WHERE o.teacher_id = $1 AND o.starts_at >= $2 AND o.starts_at < $3 ORDER BY o.starts_at`, [teacherId, filters.from, filters.to]);
  const participants = await loadParticipants(db, explicit.rows.map((row) => row.id));
  const result: TeacherOccurrence[] = explicit.rows.map((row) => teacherOccurrence(row, participants.get(row.id) ?? []));
  const series = await db.query<SeriesRow>(`SELECT ${SERIES_COLUMNS} FROM lesson_series WHERE teacher_id = $1`, [teacherId]);
  const roster = await seriesRoster(db, series.rows.map((item) => item.id));
  const overridden = await db.query<{ series_id: string; occurrence_key: string }>(
    `SELECT series_id, occurrence_key::text AS occurrence_key FROM schedule_occurrences WHERE teacher_id = $1 AND series_id IS NOT NULL`, [teacherId]);
  const keys = new Set(overridden.rows.map((row) => `${row.series_id}|${row.occurrence_key}`));
  for (const item of series.rows) {
    result.push(...await expandSeries(db, item, roster.get(item.id), keys, filters.from, filters.to));
  }
  result.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.title.localeCompare(b.title, "ru"));
  return result.filter((item) => {
    if (filters.studentId && !item.participants.some((p) => p.studentId === filters.studentId)) return false;
    if (filters.status && item.status !== filters.status) return false;
    if (filters.kind && item.kind !== filters.kind) return false;
    if (filters.query) {
      const needle = filters.query.trim().toLocaleLowerCase("ru");
      if (needle && !`${item.title} ${item.notes} ${item.participants.map((p) => p.studentName).join(" ")}`.toLocaleLowerCase("ru").includes(needle)) return false;
    }
    return true;
  });
}

/** Занятия, в которых ученик реально назначен участником. Цены, ставки и личные заметки не покидают сервер. */
export async function listStudentOccurrences(db: Db, userId: string, from: Date, to: Date, maxDays = 370): Promise<StudentOccurrence[]> {
  validRange(from, to, maxDays);
  const explicit = await db.query<ExplicitRow>(
    `${EXPLICIT_SELECT} JOIN schedule_occurrence_participants mine ON mine.occurrence_id = o.id
     JOIN student_profiles profile ON profile.id = mine.student_id AND profile.teacher_id = o.teacher_id
     WHERE profile.user_id = $1 AND o.starts_at >= $2 AND o.starts_at < $3 ORDER BY o.starts_at`, [userId, from, to]);
  const ids = explicit.rows.map((row) => row.id);
  const allParticipants = ids.length ? await db.query<ParticipantRow>(
    `SELECT ${PARTICIPANT_MONEY}
     FROM schedule_occurrence_participants p JOIN student_profiles s ON s.id = p.student_id
     LEFT JOIN finance_charges c ON c.occurrence_id = p.occurrence_id AND c.student_id = p.student_id
     WHERE p.occurrence_id = ANY($1::uuid[]) ORDER BY s.name`, [ids]) : { rows: [] as ParticipantRow[] };
  const byOccurrence = new Map<string, ParticipantRow[]>();
  for (const row of allParticipants.rows) { const list = byOccurrence.get(row.occurrence_id) ?? []; list.push(row); byOccurrence.set(row.occurrence_id, list); }
  const result: StudentOccurrence[] = explicit.rows.map((row) => studentOccurrence(explicitBase(row), (byOccurrence.get(row.id) ?? []).map((p) => ({ studentId: p.student_id, studentName: p.student_name }))));
  const seriesResult = await db.query<SeriesRow & { roster_student_id: string; roster_student_name: string }>(
    `SELECT ${SERIES_COLUMNS.split(", ").map((col) => `s.${col}`).join(", ")}, p.student_id AS roster_student_id, p.student_name AS roster_student_name
     FROM lesson_series s JOIN (
       SELECT sp.series_id, sp.student_id, profile.name AS student_name FROM lesson_series_participants sp
       JOIN student_profiles profile ON profile.id = sp.student_id
       JOIN users account ON account.id = profile.user_id WHERE account.id = $1
     ) p ON p.series_id = s.id WHERE s.teacher_id IN (SELECT teacher_id FROM student_profiles WHERE user_id = $1)`, [userId]);
  const seriesIds = [...new Set(seriesResult.rows.map((row) => row.id))];
  if (seriesIds.length) {
    const overridden = await db.query<{ series_id: string; occurrence_key: string }>(
      `SELECT series_id, occurrence_key::text AS occurrence_key FROM schedule_occurrences WHERE series_id = ANY($1::uuid[])`, [seriesIds]);
    const keys = new Set(overridden.rows.map((row) => `${row.series_id}|${row.occurrence_key}`));
    const participantsBySeries = new Map<string, Array<{ studentId: string; studentName: string }>>();
    for (const item of seriesResult.rows) {
      const list = participantsBySeries.get(item.id) ?? [];
      list.push({ studentId: item.roster_student_id, studentName: item.roster_student_name });
      participantsBySeries.set(item.id, list);
    }
    for (const id of seriesIds) {
      const item = seriesResult.rows.find((row) => row.id === id)!;
      const roster = participantsBySeries.get(id) ?? [];
      const virtual = await expandSeries(db, item, [], keys, from, to);
      for (const occurrence of virtual) {
        result.push(studentOccurrence({ ...occurrence, notes: item.notes }, roster));
      }
    }
  }
  result.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.title.localeCompare(b.title, "ru"));
  return result;
}

/** Совместимый плоский вид T15.1 для существующих клиентов и /me/learning. */
export function flattenForStudent(item: StudentOccurrence) {
  return { id: item.id, title: item.title, startsAt: item.startsAt, durationMin: item.durationMin, status: item.status, revision: item.revision, source: item.source };
}

export async function idempotent<T>(client: pg.PoolClient, teacherId: string, key: string | null, operation: string, request: unknown, fn: () => Promise<{ status: number; body: T }>): Promise<{ replayed: boolean; status: number; body: T }> {
  if (!key) return { replayed: false, ...(await fn()) };
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`${teacherId}:${key}`]);
  const hash = createHash("sha256").update(JSON.stringify(request)).digest("hex");
  const existing = await client.query<{ operation: string; request_hash: string; response_status: number; response_body: T }>(
    "SELECT operation, request_hash, response_status, response_body FROM schedule_idempotency WHERE teacher_id = $1 AND key = $2", [teacherId, key]);
  if (existing.rows[0]) {
    if (existing.rows[0].operation !== operation || existing.rows[0].request_hash !== hash) {
      throw new HttpError(409, "IDEMPOTENCY_CONFLICT", "This idempotency key was already used for a different request");
    }
    return { replayed: true, status: existing.rows[0].response_status, body: existing.rows[0].response_body };
  }
  const result = await fn();
  await client.query(
    `INSERT INTO schedule_idempotency (teacher_id, key, operation, request_hash, response_status, response_body)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`, [teacherId, key, operation, hash, result.status, JSON.stringify(result.body)]);
  return { replayed: false, ...result };
}

interface StudentRow { id: string; name: string; default_hourly_rate: string | number; is_active: boolean }

async function resolveParticipants(client: pg.PoolClient, teacherId: string, inputs: ParticipantInput[], existing: Map<string, ParticipantRow>, allowRosterIds: Set<string>, durationMin: number) {
  const ids = inputs.map((p) => p.studentId);
  const rows = ids.length ? (await client.query<StudentRow>(
    "SELECT id, name, default_hourly_rate, is_active FROM student_profiles WHERE id = ANY($1::uuid[]) AND teacher_id = $2", [ids, teacherId])).rows : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const resolved = inputs.map((input) => {
    const student = byId.get(input.studentId);
    const old = existing.get(input.studentId);
    if (!student || !(student.is_active || old || allowRosterIds.has(input.studentId))) {
      throw new HttpError(400, "INVALID_PARTICIPANT", "Participant must be an active student of this teacher");
    }
    const snapshot = old ? num(old.hourly_rate_snapshot) : num(student.default_hourly_rate);
    // Цена участия в занятии и начисление — разные снимки. После появления
    // начисления цену нельзя менять в обход его явной корректировки.
    if (old && old.charge_kopecks !== null) {
      if (input.finalPrice !== undefined && roundMoney(input.finalPrice) !== num(old.final_price)) {
        throw new HttpError(409, "PAID_PARTICIPANT_LOCKED", "Начисление уже создано: измените его отдельной финансовой операцией, а не ценой занятия");
      }
    }
    let finalPrice: number;
    if (input.finalPrice !== undefined) finalPrice = roundMoney(input.finalPrice);
    else if (old) finalPrice = num(old.final_price);
    else finalPrice = lessonPrice(snapshot, durationMin);
    return { studentId: input.studentId, snapshot: roundMoney(snapshot), finalPrice, old };
  });
  for (const row of existing.values()) {
    if (row.charge_kopecks !== null && !ids.includes(row.student_id)) throw new HttpError(409, "PAID_PARTICIPANT_LOCKED", "Участника с начислением нельзя удалить из занятия: его финансовую историю нужно сохранить");
  }
  return resolved;
}

/** Создаёт начисления при переходе занятия в completed. Существующие начисления, платежи, корректировки и их суммы неприкосновенны; отмена/возврат статуса их не удаляет и не меняет. */
async function syncCharges(client: pg.PoolClient, occurrenceId: string, teacherId: string, status: ScheduleStatus, resolved: Array<{ studentId: string; finalPrice: number }>, existing: Map<string, ParticipantRow>): Promise<void> {
  if (status !== "completed") return;
  for (const p of resolved) {
    const old = existing.get(p.studentId);
    if (old && old.charge_kopecks !== null) continue;
    const amount = Math.round(p.finalPrice * 100);
    if (amount <= 0) continue;
    await client.query("INSERT INTO finance_charges (teacher_id, occurrence_id, student_id, amount_kopecks) VALUES ($1, $2, $3, $4) ON CONFLICT (occurrence_id, student_id) DO NOTHING",
      [teacherId, occurrenceId, p.studentId, amount]);
  }
}
async function checkedCourseNode(client: Db, teacherId: string, nodeId: string | null | undefined): Promise<string | null> {
  if (!nodeId) return null;
  const found = await client.query("SELECT n.id FROM course_nodes n JOIN courses c ON c.id = n.course_id WHERE n.id = $1 AND c.teacher_id = $2", [nodeId, teacherId]);
  if (!found.rows[0]) throw new HttpError(400, "INVALID_COURSE_NODE", "Узел курса не найден среди курсов преподавателя");
  return nodeId;
}
async function saveExplicit(client: pg.PoolClient, input: InternalOneOff, resolved: Array<{ studentId: string; snapshot: number; finalPrice: number }>): Promise<TeacherOccurrence> {
  const courseNodeId = await checkedCourseNode(client, input.teacherId, input.courseNodeId);
  const inserted = await client.query<ExplicitRow>(
    `INSERT INTO schedule_occurrences (teacher_id, title, starts_at, duration_minutes, status, notes, self_employment_registered, course_node_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING ${EXPLICIT_COLUMNS}`,
    [input.teacherId, input.title, new Date(input.startsAt).toISOString(), input.durationMin, input.status ?? "scheduled", input.notes, (input.status ?? "scheduled") === "completed" && Boolean(input.selfEmploymentRegistered), courseNodeId]);
  const row = inserted.rows[0];
  for (const p of resolved) {
    await client.query(
      `INSERT INTO schedule_occurrence_participants (occurrence_id, student_id, hourly_rate_snapshot, final_price) VALUES ($1, $2, $3, $4)`,
      [row.id, p.studentId, p.snapshot, p.finalPrice]);
  }
  if ((input.status ?? "scheduled") === "completed") {
    for (const p of resolved) await client.query("INSERT INTO finance_charges (teacher_id, occurrence_id, student_id, amount_kopecks) VALUES ($1, $2, $3, $4) ON CONFLICT (occurrence_id, student_id) DO NOTHING", [input.teacherId, row.id, p.studentId, Math.round(p.finalPrice * 100)]);
  }
  const loaded = await loadExplicit(client, input.teacherId, row.id);
  if (!loaded) throw new HttpError(500, "INTERNAL_ERROR", "Occurrence was not saved");
  return loaded;
}

type InternalOneOff = OneOffInput & { teacherId: string };
type InternalSeries = SeriesInput & { teacherId: string };

export async function createOneOff(pool: pg.Pool, teacherId: string, input: OneOffInput, key: string | null): Promise<{ replayed: boolean; status: number; body: { occurrence: TeacherOccurrence } }> {
  return withTransaction(pool, async (client) => idempotent(client, teacherId, key, "create-one-off", { kind: "one-off", ...input }, async () => {
    const internal: InternalOneOff = { ...input, teacherId };
    const resolved = await resolveParticipants(client, teacherId, internal.participants, new Map(), new Set(), internal.durationMin);
    const occurrence = await saveExplicit(client, internal, resolved);
    return { status: 201, body: { occurrence } };
  }));
}

export async function createSeries(pool: pg.Pool, teacherId: string, input: SeriesInput, key: string | null): Promise<{ replayed: boolean; status: number; body: { series: Record<string, unknown> } }> {
  return withTransaction(pool, async (client) => idempotent(client, teacherId, key, "create-series", { kind: "series", ...input }, async () => {
    const internal: InternalSeries = { ...input, teacherId };
    // Проверяем, что в серии есть хотя бы одно реально существующее занятие.
    let found = false;
    const end = internal.endDate ?? addDays(internal.startDate, 366);
    for (let cursor = internal.startDate; cursor <= end; cursor = addDays(cursor, 1)) {
      if (weekdayOf(cursor) === internal.weekday && localToUtc(cursor, internal.startTime, internal.timezone)) { found = true; break; }
    }
    if (!found) throw new HttpError(400, "VALIDATION_ERROR", "В серии нет ни одного занятия: проверьте день недели и даты");
    const ids = internal.participantIds;
    const rows = (await client.query<StudentRow>("SELECT id, name, default_hourly_rate, is_active FROM student_profiles WHERE id = ANY($1::uuid[]) AND teacher_id = $2", [ids, teacherId])).rows;
    if (rows.length !== ids.length || rows.some((row) => !row.is_active)) throw new HttpError(400, "INVALID_PARTICIPANT", "All participants must be active students of this teacher");
    const inserted = await client.query<SeriesRow>(
      `INSERT INTO lesson_series (teacher_id, title, weekday, start_time, start_date, end_date, timezone, duration_minutes, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${SERIES_COLUMNS}`,
      [teacherId, internal.title, internal.weekday, internal.startTime, internal.startDate, internal.endDate, internal.timezone, internal.durationMin, internal.notes]);
    const series = inserted.rows[0];
    for (const id of ids) await client.query("INSERT INTO lesson_series_participants (series_id, student_id) VALUES ($1, $2)", [series.id, id]);
    return { status: 201, body: { series: seriesDto(series, ids) } };
  }));
}

function seriesDto(series: SeriesRow, participantIds: string[]) {
  return { id: series.id, title: series.title, weekday: series.weekday, startTime: series.start_time.slice(0, 5), startDate: series.start_date, endDate: series.end_date, timezone: series.timezone, durationMin: series.duration_minutes, notes: series.notes, revision: series.revision, participantIds, createdAt: iso(series.created_at), updatedAt: iso(series.updated_at), terminatedAt: series.terminated_at ? iso(series.terminated_at) : null };
}


async function loadExplicit(db: Db, teacherId: string, id: string): Promise<TeacherOccurrence | null> {
  const result = await db.query<ExplicitRow>(`${EXPLICIT_SELECT} WHERE o.id = $1 AND o.teacher_id = $2`, [id, teacherId]);
  if (!result.rows[0]) return null;
  const participants = await loadParticipants(db, [id]);
  return teacherOccurrence(result.rows[0], participants.get(id) ?? []);
}

export async function updateOccurrence(pool: pg.Pool, teacherId: string, idOrVirtual: string, input: OccurrenceInput, key: string | null): Promise<{ replayed: boolean; status: number; body: { occurrence: TeacherOccurrence } }> {
  return withTransaction(pool, async (client) => idempotent(client, teacherId, key, "update-occurrence", { id: idOrVirtual, ...input }, async () => {
    const virtual = /^series:([0-9a-f-]{36}):(\d{4}-\d{2}-\d{2})$/i.exec(idOrVirtual);
    let row: ExplicitRow | undefined;
    let rosters: Set<string> = new Set();
    if (virtual) {
      const series = (await client.query<SeriesRow>(`SELECT ${SERIES_COLUMNS} FROM lesson_series WHERE id = $1 AND teacher_id = $2 FOR UPDATE`, [virtual[1], teacherId])).rows[0];
      if (!series) throw new HttpError(404, "NOT_FOUND", "Lesson not found");
      const keyDate = virtual[2];
      const belongs = isValidDate(keyDate) && weekdayOf(keyDate) === series.weekday && keyDate >= series.start_date
        && (!series.end_date || keyDate <= series.end_date) && localToUtc(keyDate, series.start_time.slice(0, 5), series.timezone) !== null;
      if (!belongs) throw new HttpError(404, "NOT_FOUND", "Lesson not found in this series");
      const existing = await client.query<{ id: string }>("SELECT id FROM schedule_occurrences WHERE series_id = $1 AND occurrence_key = $2", [series.id, keyDate]);
      if (existing.rows[0]) {
        row = (await client.query<ExplicitRow>(`${EXPLICIT_SELECT} WHERE o.id = $1 FOR UPDATE OF o`, [existing.rows[0].id])).rows[0];
      } else {
        if (series.revision !== input.expectedVersion) throw new HttpError(409, "VERSION_CONFLICT", "Занятие уже изменено в другом окне. Обновите расписание.");
        const roster = (await seriesRoster(client, [series.id])).get(series.id) ?? [];
        rosters = new Set(roster.map((item) => item.student_id));
        const resolved = await resolveParticipants(client, teacherId, input.participants, new Map(), rosters, input.durationMin);
        const inserted = await client.query<ExplicitRow>(
          `INSERT INTO schedule_occurrences (teacher_id, series_id, occurrence_key, title, starts_at, duration_minutes, status, notes, revision, self_employment_registered)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${EXPLICIT_COLUMNS}`,
          [teacherId, series.id, keyDate, input.title, new Date(input.startsAt).toISOString(), input.durationMin, input.status, input.notes, series.revision + 1, input.status === "completed" && Boolean(input.selfEmploymentRegistered)]);
        for (const p of resolved) {
          await client.query("INSERT INTO schedule_occurrence_participants (occurrence_id, student_id, hourly_rate_snapshot, final_price) VALUES ($1, $2, $3, $4)", [inserted.rows[0].id, p.studentId, p.snapshot, p.finalPrice]);
        }
        await syncCharges(client, inserted.rows[0].id, teacherId, input.status, resolved, new Map());
        const loaded = await loadExplicit(client, teacherId, inserted.rows[0].id);
        return { status: 201, body: { occurrence: loaded! } };
      }
    } else {
      if (!/^[0-9a-f-]{36}$/i.test(idOrVirtual)) throw new HttpError(404, "NOT_FOUND", "Lesson not found");
      row = (await client.query<ExplicitRow>(`${EXPLICIT_SELECT} WHERE o.id = $1 AND o.teacher_id = $2 FOR UPDATE OF o`, [idOrVirtual, teacherId])).rows[0];
      if (!row) throw new HttpError(404, "NOT_FOUND", "Lesson not found");
    }
    if (row!.revision !== input.expectedVersion) throw new HttpError(409, "VERSION_CONFLICT", "Занятие уже изменено в другом окне. Обновите расписание и повторите изменение.");
    const oldRows = (await loadParticipants(client, [row!.id])).get(row!.id) ?? [];
    const existing = new Map(oldRows.map((item) => [item.student_id, item]));
    const resolved = await resolveParticipants(client, teacherId, input.participants, existing, rosters, input.durationMin);
    const selfRegistered = input.status === "completed" ? (input.selfEmploymentRegistered ?? row!.self_employment_registered) : false;
    const courseNodeId = input.courseNodeId === undefined ? row!.course_node_id : await checkedCourseNode(client, teacherId, input.courseNodeId);
    await client.query(
      `UPDATE schedule_occurrences SET title = $3, starts_at = $4, duration_minutes = $5, status = $6, notes = $7, revision = revision + 1, self_employment_registered = $8, course_node_id = $9, updated_at = now()
       WHERE id = $1 AND teacher_id = $2`, [row!.id, teacherId, input.title, new Date(input.startsAt).toISOString(), input.durationMin, input.status, input.notes, selfRegistered, courseNodeId]);
    const keep = resolved.map((item) => item.studentId);
    await client.query("DELETE FROM schedule_occurrence_participants WHERE occurrence_id = $1 AND NOT (student_id = ANY($2::uuid[]))", [row!.id, keep]);
    for (const p of resolved) {
      if (p.old) await client.query("UPDATE schedule_occurrence_participants SET final_price = $3 WHERE occurrence_id = $1 AND student_id = $2", [row!.id, p.studentId, p.finalPrice]);
      else await client.query("INSERT INTO schedule_occurrence_participants (occurrence_id, student_id, hourly_rate_snapshot, final_price) VALUES ($1, $2, $3, $4)", [row!.id, p.studentId, p.snapshot, p.finalPrice]);
    }
    await syncCharges(client, row!.id, teacherId, input.status, resolved, existing);
    const loaded = await loadExplicit(client, teacherId, row!.id);
    return { status: 200, body: { occurrence: loaded! } };
  }));
}

/**
 * Возвращает устойчивый UUID занятия. Виртуальный экземпляр серии перед первой
 * финансовой записью материализуется и замораживается: последующие изменения
 * шаблона серии не меняют его дату, состав и цену.
 */
export async function materializeOccurrence(client: pg.PoolClient, teacherId: string, idOrVirtual: string): Promise<string> {
  if (/^[0-9a-f-]{36}$/i.test(idOrVirtual)) {
    const found = await client.query<{ id: string }>("SELECT id FROM schedule_occurrences WHERE id = $1 AND teacher_id = $2 FOR UPDATE", [idOrVirtual, teacherId]);
    if (!found.rows[0]) throw new HttpError(404, "NOT_FOUND", "Lesson not found");
    return found.rows[0].id;
  }
  const virtual = /^series:([0-9a-f-]{36}):(\d{4}-\d{2}-\d{2})$/i.exec(idOrVirtual);
  if (!virtual) throw new HttpError(404, "NOT_FOUND", "Lesson not found");
  const series = await lockSeries(client, teacherId, virtual[1]);
  if (!series) throw new HttpError(404, "NOT_FOUND", "Lesson not found");
  const keyDate = virtual[2];
  const belongs = isValidDate(keyDate) && weekdayOf(keyDate) === series.weekday && keyDate >= series.start_date
    && (!series.end_date || keyDate <= series.end_date) && localToUtc(keyDate, series.start_time.slice(0, 5), series.timezone) !== null;
  if (!belongs) throw new HttpError(404, "NOT_FOUND", "Lesson not found in this series");
  const existing = await client.query<{ id: string }>("SELECT id FROM schedule_occurrences WHERE series_id = $1 AND occurrence_key = $2", [series.id, keyDate]);
  if (existing.rows[0]) return existing.rows[0].id;
  if (series.terminated_at) throw new HttpError(409, "SERIES_ENDED", "Серия прекращена");
  const startsAt = localToUtc(keyDate, series.start_time.slice(0, 5), series.timezone)!;
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO schedule_occurrences (teacher_id, series_id, occurrence_key, title, starts_at, duration_minutes, status, notes, revision, is_materialized, finance_frozen)
     VALUES ($1, $2, $3, $4, $5, $6, 'scheduled', $7, $8, true, true) RETURNING id`,
    [teacherId, series.id, keyDate, series.title, startsAt.toISOString(), series.duration_minutes, series.notes, series.revision]);
  const roster = (await seriesRoster(client, [series.id])).get(series.id) ?? [];
  for (const p of rosterParticipants(roster, series.duration_minutes)) {
    await client.query("INSERT INTO schedule_occurrence_participants (occurrence_id, student_id, hourly_rate_snapshot, final_price) VALUES ($1, $2, $3, $4)",
      [inserted.rows[0].id, p.studentId, p.hourlyRateSnapshot, p.finalPrice]);
  }
  return inserted.rows[0].id;
}

// ---------- T06: изменение и прекращение серии (правила согласованы владельцем) ----------
export type SeriesPreviewKind = "change" | "add" | "remove" | "cancel" | "keep";
export interface SeriesPreviewChange { kind: SeriesPreviewKind; reason: string; before?: TeacherOccurrence; after?: TeacherOccurrence }
export interface SeriesPreview { action: "update" | "terminate"; seriesId: string; cancelMoved: boolean; changes: SeriesPreviewChange[]; summary: Record<SeriesPreviewKind, number> }

const HORIZON_MS = 370 * 86_400_000;
const EPOCH = new Date("2000-01-01T00:00:00.000Z");

async function lockSeries(client: pg.PoolClient, teacherId: string, seriesId: string): Promise<SeriesRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(seriesId)) return null;
  return (await client.query<SeriesRow>(`SELECT ${SERIES_COLUMNS} FROM lesson_series WHERE id = $1 AND teacher_id = $2 FOR UPDATE`, [seriesId, teacherId])).rows[0] ?? null;
}

async function validateSeriesDefinition(client: pg.PoolClient, teacherId: string, input: SeriesInput, existingRoster?: Set<string>): Promise<Array<{ id: string; name: string; default_hourly_rate: string; is_active: boolean }>> {
  let found = false;
  const end = input.endDate ?? addDays(input.startDate, 366);
  for (let cursor = input.startDate; cursor <= end; cursor = addDays(cursor, 1)) {
    if (weekdayOf(cursor) === input.weekday && localToUtc(cursor, input.startTime, input.timezone)) { found = true; break; }
  }
  if (!found) throw new HttpError(400, "VALIDATION_ERROR", "В серии нет ни одного занятия: проверьте день недели и даты");
  const ids = input.participantIds;
  const rows = (await client.query<StudentRow>("SELECT id, name, default_hourly_rate, is_active FROM student_profiles WHERE id = ANY($1::uuid[]) AND teacher_id = $2", [ids, teacherId])).rows;
  if (rows.length !== ids.length || rows.some((row) => !row.is_active && !existingRoster?.has(row.id))) {
    throw new HttpError(400, "INVALID_PARTICIPANT", "All participants must be active students of this teacher");
  }
  return rows.map((row) => ({ ...row, default_hourly_rate: String(row.default_hourly_rate) }));
}

function proposedSeries(series: SeriesRow, input: SeriesInput): SeriesRow {
  return { ...series, title: input.title, weekday: input.weekday, start_time: `${input.startTime}:00`, start_date: input.startDate, end_date: input.endDate, timezone: input.timezone, duration_minutes: input.durationMin, notes: input.notes };
}

function proposalRoster(ids: string[], students: Array<{ id: string; name: string; default_hourly_rate: string }>): ParticipantRow[] {
  const byId = new Map(students.map((s) => [s.id, s]));
  return ids.map((id) => {
    const s = byId.get(id)!;
    return { occurrence_id: "", series_id: "", student_id: id, student_name: s.name, hourly_rate_snapshot: s.default_hourly_rate, final_price: "", is_paid: false, paid_at: null } as unknown as ParticipantRow;
  }).sort((a, b) => a.student_name.localeCompare(b.student_name, "ru"));
}

function occurrenceSignature(item: TeacherOccurrence): string {
  return JSON.stringify([item.title, item.startsAt, item.durationMin, item.timezone, item.notes,
    item.participants.map((p) => [p.studentId, p.hourlyRateSnapshot, p.finalPrice]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))]);
}

async function explicitSeriesRows(db: Db, teacherId: string, seriesId: string): Promise<TeacherOccurrence[]> {
  const rows = await db.query<ExplicitRow>(`${EXPLICIT_SELECT} WHERE o.teacher_id = $1 AND o.series_id = $2 ORDER BY o.starts_at`, [teacherId, seriesId]);
  const participants = await loadParticipants(db, rows.rows.map((r) => r.id));
  return rows.rows.map((row) => teacherOccurrence(row, participants.get(row.id) ?? []));
}

/** Материализует только уже начавшиеся виртуальные занятия, чтобы история не зависела от будущих правок серии. */
async function materializeStarted(client: pg.PoolClient, series: SeriesRow, keys: Set<string>, now: Date): Promise<void> {
  const roster = (await seriesRoster(client, [series.id])).get(series.id) ?? [];
  const started = await expandSeries(client, series, roster, keys, EPOCH, new Date(now.getTime() + 1));
  for (const item of started) {
    if (new Date(item.startsAt).getTime() > now.getTime()) continue;
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO schedule_occurrences (teacher_id, series_id, occurrence_key, title, starts_at, duration_minutes, status, notes, revision, is_materialized, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, $10, $10) ON CONFLICT DO NOTHING RETURNING id`,
      [series.teacher_id, series.id, item.occurrenceKey, item.title, item.startsAt, item.durationMin, item.status, item.notes, item.revision, now.toISOString()]);
    const id = inserted.rows[0]?.id;
    if (!id) continue;
    for (const p of item.participants) {
      await client.query(`INSERT INTO schedule_occurrence_participants (occurrence_id, student_id, hourly_rate_snapshot, final_price) VALUES ($1, $2, $3, $4)`,
        [id, p.studentId, p.hourlyRateSnapshot, p.finalPrice]);
    }
  }
}

async function seriesKeys(db: Db, seriesId: string): Promise<Set<string>> {
  const rows = await db.query<{ series_id: string; occurrence_key: string }>(
    "SELECT series_id, occurrence_key::text AS occurrence_key FROM schedule_occurrences WHERE series_id = $1 AND occurrence_key IS NOT NULL", [seriesId]);
  return new Set(rows.rows.map((r) => `${r.series_id}|${r.occurrence_key}`));
}

async function buildPreview(client: pg.PoolClient, series: SeriesRow, action: "update" | "terminate", input: SeriesInput | null, cancelMoved: boolean, now: Date): Promise<SeriesPreview> {
  const oldRoster = (await seriesRoster(client, [series.id])).get(series.id) ?? [];
  const keys = await seriesKeys(client, series.id);
  const future = new Date(now.getTime() + 1);
  const oldEnd = series.end_date ? new Date(`${series.end_date}T23:59:59.999Z`) : new Date(now.getTime() + HORIZON_MS);
  const horizon = new Date(Math.max(oldEnd.getTime(), now.getTime() + HORIZON_MS));
  const changes: SeriesPreviewChange[] = [];
  let proposed: SeriesRow | null = null;
  let newVirtual: TeacherOccurrence[] = [];
  // Уже начавшиеся виртуальные занятия будут зафиксированы перед изменением и не должны породить новый слот на ту же дату.
  const oldStarted = await expandSeries(client, series, oldRoster, keys, EPOCH, future);
  const blockedForNew = new Set(keys);
  for (const item of oldStarted) blockedForNew.add(`${series.id}|${item.occurrenceKey}`);
  if (action === "update") {
    const students = await validateSeriesDefinition(client, series.teacher_id, input!, new Set(oldRoster.map((p) => p.student_id)));
    proposed = proposedSeries(series, input!);
    const newEnd = proposed.end_date ? new Date(`${proposed.end_date}T23:59:59.999Z`) : new Date(now.getTime() + HORIZON_MS);
    newVirtual = await expandSeries(client, proposed, proposalRoster(input!.participantIds, students), blockedForNew, future, new Date(Math.max(newEnd.getTime(), now.getTime() + HORIZON_MS)));
  }
  for (const item of oldStarted) {
    if (new Date(item.startsAt).getTime() <= now.getTime()) changes.push({ kind: "keep", reason: "Прошедшее или уже начавшееся занятие не изменится", before: item });
  }
  const oldFuture = await expandSeries(client, series, oldRoster, keys, future, horizon);
  if (action === "terminate") {
    for (const item of oldFuture) {
      const after: TeacherOccurrence = { ...item, status: "cancelled", revision: series.revision + 1, updatedAt: now.toISOString() };
      changes.push({ kind: "cancel", reason: "Будущее занятие серии будет отменено", before: item, after });
    }
  } else {
    const newByKey = new Map(newVirtual.map((item) => [item.occurrenceKey!, item]));
    const oldKeys = new Set<string>();
    for (const item of oldFuture) {
      oldKeys.add(item.occurrenceKey!);
      const next = newByKey.get(item.occurrenceKey!);
      if (!next) changes.push({ kind: "remove", reason: "Слот больше не входит в новое расписание серии", before: item });
      else if (occurrenceSignature(item) === occurrenceSignature(next)) changes.push({ kind: "keep", reason: "Занятие не изменится", before: item, after: next });
      else changes.push({ kind: "change", reason: "Применится новое расписание, длительность или состав серии", before: item, after: next });
    }
    for (const next of newVirtual) {
      if (!oldKeys.has(next.occurrenceKey!)) changes.push({ kind: "add", reason: "Новый слот появится в расписании серии", after: next });
    }
  }
  for (const explicit of await explicitSeriesRows(client, series.teacher_id, series.id)) {
    const futureScheduled = new Date(explicit.startsAt).getTime() > now.getTime() && explicit.status === "scheduled";
    if (action === "terminate" && explicit.source === "override" && futureScheduled && !explicit.financeFrozen) {
      if (cancelMoved) changes.push({ kind: "cancel", reason: "Отдельно перенесённое будущее занятие будет отменено по вашему выбору", before: explicit, after: { ...explicit, status: "cancelled", revision: explicit.revision + 1, updatedAt: now.toISOString() } });
      else changes.push({ kind: "keep", reason: "Отдельно перенесённое занятие сохраняет дату, время и изменения", before: explicit });
    } else {
      const reason = explicit.status === "cancelled" ? "Отменённое занятие не восстанавливается" : explicit.isMaterialized || !futureScheduled ? "Прошедшее, завершённое или уже начавшееся занятие не изменится" : "Индивидуальное изменение сохраняется";
      changes.push({ kind: "keep", reason, before: explicit });
    }
  }
  changes.sort((a, b) => (a.before?.startsAt ?? a.after!.startsAt).localeCompare(b.before?.startsAt ?? b.after!.startsAt));
  const summary: Record<SeriesPreviewKind, number> = { change: 0, add: 0, remove: 0, cancel: 0, keep: 0 };
  for (const c of changes) summary[c.kind]++;
  return { action, seriesId: series.id, cancelMoved: action === "terminate" && cancelMoved, changes, summary };
}

export async function previewSeriesChange(pool: pg.Pool, teacherId: string, seriesId: string, input: { action: "update"; expectedVersion: number } & SeriesInput | { action: "terminate"; expectedVersion: number; cancelMoved?: boolean }): Promise<SeriesPreview> {
  return withTransaction(pool, async (client) => {
    const now = new Date();
    const series = await lockSeries(client, teacherId, seriesId);
    if (!series) throw new HttpError(404, "NOT_FOUND", "Series not found");
    if (series.terminated_at) throw new HttpError(409, "SERIES_ENDED", "Серия уже прекращена — занятия не изменяются повторно");
    if (series.revision !== input.expectedVersion) throw new HttpError(409, "VERSION_CONFLICT", "Серия уже изменена в другом окне. Обновите расписание.");
    if (input.action === "update") {
      const { action: _a, expectedVersion: _v, ...fields } = input;
      return buildPreview(client, series, "update", fields as SeriesInput, false, now);
    }
    return buildPreview(client, series, "terminate", null, Boolean(input.cancelMoved), now);
  });
}

export async function updateSeries(pool: pg.Pool, teacherId: string, seriesId: string, input: SeriesUpdateInput, key: string | null): Promise<{ replayed: boolean; status: number; body: { series: Record<string, unknown> } }> {
  return withTransaction(pool, async (client) => idempotent(client, teacherId, key, "update-series", { seriesId, ...input }, async () => {
    const now = new Date();
    const series = await lockSeries(client, teacherId, seriesId);
    if (!series) throw new HttpError(404, "NOT_FOUND", "Series not found");
    if (series.terminated_at) throw new HttpError(409, "SERIES_ENDED", "Прекращённую серию нельзя изменить");
    if (series.revision !== input.expectedVersion) throw new HttpError(409, "VERSION_CONFLICT", "Серия уже изменена в другом окне. Обновите расписание и повторите.");
    const oldRoster = (await seriesRoster(client, [series.id])).get(series.id) ?? [];
    await validateSeriesDefinition(client, teacherId, input, new Set(oldRoster.map((p) => p.student_id)));
    await materializeStarted(client, series, await seriesKeys(client, series.id), now);
    const updated = (await client.query<SeriesRow>(
      `UPDATE lesson_series SET title = $3, weekday = $4, start_time = $5, start_date = $6, end_date = $7, timezone = $8, duration_minutes = $9, notes = $10, revision = revision + 1, updated_at = now()
       WHERE id = $1 AND teacher_id = $2 RETURNING ${SERIES_COLUMNS}`,
      [seriesId, teacherId, input.title, input.weekday, input.startTime, input.startDate, input.endDate, input.timezone, input.durationMin, input.notes])).rows[0];
    await client.query("DELETE FROM lesson_series_participants WHERE series_id = $1", [seriesId]);
    for (const id of input.participantIds) await client.query("INSERT INTO lesson_series_participants (series_id, student_id) VALUES ($1, $2)", [seriesId, id]);
    return { status: 200, body: { series: seriesDto(updated, input.participantIds) } };
  }));
}

export async function terminateSeries(pool: pg.Pool, teacherId: string, seriesId: string, input: SeriesTerminateInput, key: string | null): Promise<{ replayed: boolean; status: number; body: { series: Record<string, unknown> } }> {
  const cancelMoved = Boolean(input.cancelMoved);
  return withTransaction(pool, async (client) => idempotent(client, teacherId, key, "terminate-series", { seriesId, expectedVersion: input.expectedVersion, cancelMoved }, async () => {
    const now = new Date();
    const series = await lockSeries(client, teacherId, seriesId);
    if (!series) throw new HttpError(404, "NOT_FOUND", "Series not found");
    if (series.terminated_at) throw new HttpError(409, "SERIES_ENDED", "Серия уже прекращена");
    if (series.revision !== input.expectedVersion) throw new HttpError(409, "VERSION_CONFLICT", "Серия уже изменена в другом окне. Обновите расписание и повторите.");
    const roster = (await seriesRoster(client, [series.id])).get(series.id) ?? [];
    const keys = await seriesKeys(client, series.id);
    await materializeStarted(client, series, keys, now);
    const horizon = series.end_date ? new Date(`${series.end_date}T23:59:59.999Z`) : new Date(now.getTime() + HORIZON_MS);
    const futureVirtual = await expandSeries(client, series, roster, keys, new Date(now.getTime() + 1), horizon);
    const updated = (await client.query<SeriesRow>(
      `UPDATE lesson_series SET terminated_at = now(), revision = revision + 1, updated_at = now() WHERE id = $1 AND teacher_id = $2 RETURNING ${SERIES_COLUMNS}`, [seriesId, teacherId])).rows[0];
    for (const item of futureVirtual) {
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO schedule_occurrences (teacher_id, series_id, occurrence_key, title, starts_at, duration_minutes, status, notes, revision, is_materialized, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'cancelled', $7, $8, true, $9, $9) ON CONFLICT DO NOTHING RETURNING id`,
        [teacherId, seriesId, item.occurrenceKey, item.title, item.startsAt, item.durationMin, item.notes, updated.revision, now.toISOString()]);
      const id = inserted.rows[0]?.id;
      if (id) for (const p of item.participants) {
        await client.query(`INSERT INTO schedule_occurrence_participants (occurrence_id, student_id, hourly_rate_snapshot, final_price) VALUES ($1, $2, $3, $4)`, [id, p.studentId, p.hourlyRateSnapshot, p.finalPrice]);
      }
    }
    if (cancelMoved) {
      await client.query(
        `UPDATE schedule_occurrences SET status = 'cancelled', revision = revision + 1, updated_at = now()
         WHERE teacher_id = $1 AND series_id = $2 AND is_materialized = false AND finance_frozen = false AND status = 'scheduled' AND starts_at > $3`, [teacherId, seriesId, now.toISOString()]);
    }
    return { status: 200, body: { series: seriesDto(updated, roster.map((p) => p.student_id)) } };
  }));
}

export async function listSeries(pool: pg.Pool, teacherId: string): Promise<Array<Record<string, unknown>>> {
  const rows = (await pool.query<SeriesRow>(`SELECT ${SERIES_COLUMNS} FROM lesson_series WHERE teacher_id = $1 ORDER BY created_at DESC`, [teacherId])).rows;
  const result = [] as Array<Record<string, unknown>>;
  for (const series of rows) {
    const roster = (await seriesRoster(pool, [series.id])).get(series.id) ?? [];
    result.push(seriesDto(series, roster.map((p) => p.student_id)));
  }
  return result;
}

export interface PendingSelfEmployment { id: string; title: string; startsAt: string; participantNames: string[] }
/** Проведённые занятия, ещё не отмеченные «внесено в Самозанятость». Только для преподавателя-владельца. */
export async function listPendingSelfEmployment(db: Db, teacherId: string): Promise<PendingSelfEmployment[]> {
  const rows = await db.query<{ id: string; title: string; starts_at: string }>(
    "SELECT id, title, starts_at FROM schedule_occurrences WHERE teacher_id = $1 AND status = 'completed' AND self_employment_registered = false ORDER BY starts_at, id", [teacherId]);
  const participants = await loadParticipants(db, rows.rows.map((r) => r.id));
  return rows.rows.map((r) => ({ id: r.id, title: r.title, startsAt: iso(r.starts_at), participantNames: (participants.get(r.id) ?? []).map((p) => p.student_name) }));
}
