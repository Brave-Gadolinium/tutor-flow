import type pg from "pg";
import { HttpError } from "../http/httpError.js";
import { withTransaction } from "../db/pool.js";
import { idempotent, materializeOccurrence } from "../schedule/service.js";

type Db = pg.Pool | pg.PoolClient;
type Tier = "low" | "standard" | "high";
const iso = (v: Date | string) => new Date(v).toISOString();
const ATT = new Set(["present", "absent", "late", "excused"]);
const TIERS = new Set<Tier>(["low", "standard", "high"]);
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
export function levelForXp(xp: number): number {
  const total = Math.max(0, Math.floor(xp));
  let level = 1;
  while (total >= (100 * level * (level + 1)) / 2) level += 1;
  return level;
}
function xpInfo(xp: number) {
  const level = levelForXp(xp);
  const start = (100 * (level - 1) * level) / 2;
  const next = (100 * level * (level + 1)) / 2;
  return { level, xp, xpIntoLevel: xp - start, xpForNextLevel: next - start, xpToNextLevel: Math.max(0, next - xp) };
}
function actor(user: { id: string; role: string }) {
  if (user.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Teacher access required");
  return user;
}
async function ownStudent(db: Db, teacherId: string, studentId: string) {
  const r = await db.query<{ id: string; name: string }>("SELECT id,name FROM student_profiles WHERE id=$1 AND teacher_id=$2", [studentId, teacherId]);
  if (!r.rows[0]) throw new HttpError(404, "NOT_FOUND", "Ученик не найден");
  return r.rows[0];
}
export async function profileBalance(db: Db, studentId: string) {
  const r = await db.query<{ coins: string; xp: string }>(
    `SELECT COALESCE(sum(amount) FILTER (WHERE reward_kind='coins'),0)::text AS coins,
            COALESCE(sum(amount) FILTER (WHERE reward_kind='xp'),0)::text AS xp
       FROM learning_reward_transactions WHERE student_id=$1`, [studentId]);
  const coins = Number(r.rows[0].coins), xp = Number(r.rows[0].xp);
  return { coins, ...xpInfo(xp) };
}
function txDto(r: any) {
  return { id: r.id, studentId: r.student_id, source: r.source, sourceId: r.source_id, rewardKind: r.reward_kind, amount: r.amount,
    tier: r.tier, reason: r.reason, reversalOfId: r.reversal_of_id, createdBy: r.created_by, creatorEmail: r.creator_email ?? null,
    createdAt: iso(r.created_at), idempotencyKey: r.idempotency_key, correctionKind: r.correction_kind };
}
export async function insertReward(client: pg.PoolClient, teacherId: string, studentId: string, input: {
  source: string; sourceId: string; kind: "coins" | "xp"; amount: number; tier: Tier | null; reason: string; key: string | null;
  reversalOfId?: string | null; correctionKind?: string | null; actorId?: string;
}) {
  if (!Number.isInteger(input.amount) || Math.abs(input.amount) > 1_000_000_000) throw new HttpError(400, "VALIDATION_ERROR", "Сумма должна быть целым числом в допустимых пределах");
  if (!input.reason.trim()) throw new HttpError(400, "VALIDATION_ERROR", "Укажите причину");
  if (input.key) {
    const old = await client.query("SELECT rt.*,u.email AS creator_email FROM learning_reward_transactions rt LEFT JOIN users u ON u.id=rt.created_by WHERE rt.student_id=$1 AND rt.idempotency_key=$2 AND rt.reversal_of_id IS NULL", [studentId, input.key]);
    if (old.rows[0]) return { row: old.rows[0], existing: true };
  }
  try {
    const r = await client.query(
      `INSERT INTO learning_reward_transactions(teacher_id,student_id,source,source_id,reward_kind,amount,tier,reason,reversal_of_id,created_by,idempotency_key,correction_kind)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *, (SELECT email FROM users WHERE id=$10) AS creator_email`,
      [teacherId, studentId, input.source, input.sourceId, input.kind, input.amount, input.tier, input.reason.trim(), input.reversalOfId ?? null, input.actorId ?? teacherId, input.key, input.correctionKind ?? null]);
    return { row: r.rows[0], existing: false };
  } catch (e: any) {
    if (e?.code === "23505") throw new HttpError(409, "REWARD_ALREADY_EXISTS", "Награда уже начислена");
    throw e;
  }
}
export async function awardPair(client: pg.PoolClient, teacherId: string, studentId: string, input: { source: string; sourceId: string; tier: Tier | null; coins: number; xp: number; reason: string; actor?: string }) {
  const out: any[] = []; let existing = false;
  for (const [kind, amount] of [["coins", input.coins], ["xp", input.xp]] as const) {
    if (!Number.isInteger(amount) || amount < 0) throw new HttpError(400, "VALIDATION_ERROR", "Награда должна быть целым неотрицательным числом");
    const key = `${input.source}|${input.sourceId}|${studentId}|${kind}`;
    const r = await insertReward(client, teacherId, studentId, { source: input.source, sourceId: input.sourceId, kind, amount, tier: input.tier, reason: input.reason, key });
    out.push(txDto(r.row)); if (r.existing) existing = true;
  }
  return { transactions: out, existing, balance: await profileBalance(client, studentId) };
}
/** Серия проверенных домашних заданий: незачтённое задание разрывает серию; важен её хвост в хронологии. */
export function trailingHomeworkStreak(rows: Array<{ rewarded: boolean }>): number {
  return rows.reduce((streak, row) => (row.rewarded ? streak + 1 : 0), 0);
}
async function criteria(client: Db, studentId: string) {
  const b = await profileBalance(client, studentId);
  const c = await client.query<{ lesson_rewards: string; streak: number; homework_rewards: number; bosses_defeated: number; bosses_bonus: number }>(
    `WITH rewards AS (
       SELECT count(*) FILTER (WHERE rt.source='lesson_attendance' AND rt.reward_kind='coins' AND rt.reversal_of_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM learning_reward_transactions rv WHERE rv.reversal_of_id=rt.id))::int AS lesson_rewards
       FROM learning_reward_transactions rt WHERE rt.student_id=$1
     ), days AS (
       SELECT DISTINCT (o.starts_at AT TIME ZONE 'Europe/Moscow')::date AS d
       FROM learning_attendance a JOIN schedule_occurrences o ON o.id=a.occurrence_id
       WHERE a.student_id=$1 AND a.status IN ('present','late') AND o.status='completed'
     ), grouped AS (SELECT d, d - (row_number() OVER (ORDER BY d))::int AS grp FROM days),
     runs AS (SELECT count(*)::int AS len FROM grouped GROUP BY grp)
     SELECT (SELECT lesson_rewards FROM rewards)::text AS lesson_rewards, COALESCE(max(len),0)::int AS streak,
       (SELECT count(DISTINCT source_id)::int FROM learning_reward_transactions rt WHERE rt.student_id=$1 AND rt.source='homework' AND rt.reward_kind='coins' AND rt.reversal_of_id IS NULL AND NOT EXISTS (SELECT 1 FROM learning_reward_transactions rv WHERE rv.reversal_of_id=rt.id))::int AS homework_rewards
     FROM runs`, [studentId]);
  const boss = (await client.query("SELECT count(*)::int AS defeated, count(*) FILTER (WHERE result='passed_with_bonus')::int AS bonus FROM boss_attempts WHERE student_id=$1 AND result IN ('passed','passed_with_bonus')", [studentId])).rows[0];
  const homeworkSequence = (await client.query(
    `SELECT EXISTS (
       SELECT 1 FROM learning_reward_transactions rt
       WHERE rt.student_id=a.student_id AND rt.source='homework' AND rt.reward_kind='coins'
         AND rt.reversal_of_id IS NULL AND split_part(rt.source_id, ':rev', 1)=a.id::text
         AND NOT EXISTS (SELECT 1 FROM learning_reward_transactions rv WHERE rv.reversal_of_id=rt.id)
     ) AS rewarded
     FROM learning_homework_assignments a WHERE a.student_id=$1 ORDER BY a.created_at, a.id`, [studentId],
  )).rows;
  return { level: b.level, lessonsAttended: Number(c.rows[0].lesson_rewards), longestDayStreak: c.rows[0].streak, homeworkReviewed: c.rows[0].homework_rewards, homeworkRewardsStreak: trailingHomeworkStreak(homeworkSequence), bossesDefeated: boss.defeated, bossesWithBonus: boss.bonus };
}
function criterion(code: string, f: Awaited<ReturnType<typeof criteria>>) {
  switch (code) {
    case "first_lesson": return f.lessonsAttended >= 1;
    case "five_lessons": return f.longestDayStreak >= 3;
    case "level_5": return f.level >= 5;
    case "first_homework": return f.homeworkReviewed >= 1;
    case "homework_streak_3": return f.homeworkRewardsStreak >= 3;
    case "first_boss": return f.bossesDefeated >= 1;
    case "boss_without_hints": return f.bossesWithBonus >= 1;
    default: return false;
  }
}
export async function achievements(client: pg.PoolClient, teacherId: string, studentId: string) {
  const unlocked: any[] = [];
  for (let pass = 0; pass < 8; pass++) {
    const f = await criteria(client, studentId);
    const defs = (await client.query("SELECT * FROM achievement_definitions ORDER BY code")).rows;
    const have = new Set((await client.query("SELECT achievement_id FROM student_achievements WHERE student_id=$1", [studentId])).rows.map((x: any) => x.achievement_id));
    let changed = false;
    for (const d of defs) {
      if (have.has(d.id) || !criterion(d.code, f)) continue;
      const r = await client.query("INSERT INTO student_achievements(student_id,achievement_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING *", [studentId, d.id]);
      if (!r.rows[0]) continue;
      const award = await awardPair(client, teacherId, studentId, { source: "achievement", sourceId: d.id, tier: "standard", coins: d.reward_coins, xp: d.reward_xp, reason: `Достижение «${d.title}»` });
      const txId = award.transactions.find((t: any) => t.rewardKind === "coins")?.id ?? award.transactions[0]?.id ?? null;
      await client.query("UPDATE student_achievements SET reward_transaction_id=$1 WHERE student_id=$2 AND achievement_id=$3", [txId, studentId, d.id]);
      unlocked.push({ achievementId: d.id, code: d.code, title: d.title, rewardCoins: d.reward_coins, rewardXp: d.reward_xp, unlockedAt: iso(r.rows[0].unlocked_at), rewardTransactionId: txId });
      changed = true;
    }
    if (!changed) break;
  }
  return unlocked;
}
export async function getStudentRewards(db: Db, teacherId: string, studentId: string) {
  const s = await ownStudent(db, teacherId, studentId);
  const balance = await profileBalance(db, studentId);
  const txs = (await db.query("SELECT rt.*,u.email AS creator_email FROM learning_reward_transactions rt LEFT JOIN users u ON u.id=rt.created_by WHERE rt.student_id=$1 ORDER BY rt.created_at DESC,rt.id DESC", [studentId])).rows;
  const defs = (await db.query("SELECT * FROM achievement_definitions ORDER BY code")).rows;
  const unlocked = (await db.query("SELECT * FROM student_achievements WHERE student_id=$1", [studentId])).rows;
  const um = new Map(unlocked.map((u: any) => [u.achievement_id, u]));
  const att = (await db.query(`SELECT a.occurrence_id,a.student_id,a.status,a.note,a.updated_at,o.title,o.starts_at
    FROM learning_attendance a JOIN schedule_occurrences o ON o.id=a.occurrence_id WHERE a.student_id=$1 AND o.teacher_id=$2 ORDER BY o.starts_at DESC`, [studentId, teacherId])).rows;
  return { student: s, balance, transactions: txs.map(txDto),
    achievements: defs.map((d: any) => ({ id: d.id, code: d.code, title: d.title, description: d.description, iconId: d.icon_id, criteriaVersion: d.criteria_version, rewardCoins: d.reward_coins, rewardXp: d.reward_xp, unlockedAt: um.get(d.id) ? iso(um.get(d.id).unlocked_at) : null, rewardTransactionId: um.get(d.id)?.reward_transaction_id ?? null })),
    attendance: att.map((a: any) => ({ occurrenceId: a.occurrence_id, status: a.status, note: a.note, updatedAt: iso(a.updated_at), title: a.title, startsAt: iso(a.starts_at) })),
    scope: { currencies: "Игровые монеты и XP не связаны с рублями и не являются оплатой.", homework: "Достижения за домашние задания начисляются за проверенные ревизии; повторная проверка не создаёт новую награду.", boss: "Победа фиксируется преподавателем; бонусное достижение — за победу с бонусом." } };
}
export async function getMyRewards(profileId: string, db: Db) {
  const balance = await profileBalance(db, profileId);
  const streakDays = (await criteria(db, profileId)).longestDayStreak;
  const txs = (await db.query("SELECT rt.*,u.email AS creator_email FROM learning_reward_transactions rt LEFT JOIN users u ON u.id=rt.created_by WHERE rt.student_id=$1 ORDER BY rt.created_at DESC,rt.id DESC", [profileId])).rows;
  const defs = (await db.query("SELECT * FROM achievement_definitions ORDER BY code")).rows;
  const um = new Map((await db.query("SELECT * FROM student_achievements WHERE student_id=$1", [profileId])).rows.map((u: any) => [u.achievement_id, u]));
  return { balance, streakDays, transactions: txs.map(txDto), achievements: defs.map((d: any) => ({ id: d.id, code: d.code, title: d.title, description: d.description, iconId: d.icon_id, rewardCoins: d.reward_coins, rewardXp: d.reward_xp, unlockedAt: um.get(d.id) ? iso(um.get(d.id).unlocked_at) : null })) };
}
export async function setAttendance(pool: pg.Pool, user: { id: string; role: string }, occurrenceRef: string, studentId: string, input: { status: string; note?: string }, key: string | null) {
  const t = actor(user);
  if (!ATT.has(input.status)) throw new HttpError(400, "VALIDATION_ERROR", "Неизвестный статус посещаемости");
  const note = (input.note ?? "").trim();
  if (note.length > 500) throw new HttpError(400, "VALIDATION_ERROR", "Заметка слишком длинная");
  return withTransaction(pool, async client => {
    const r = await idempotent(client, t.id, key, "t12-attendance", { occurrenceRef, studentId, status: input.status, note }, async () => {
      const id = await materializeOccurrence(client, t.id, occurrenceRef);
      const own = await client.query("SELECT 1 FROM schedule_occurrence_participants WHERE occurrence_id=$1 AND student_id=$2", [id, studentId]);
      if (!own.rows[0]) throw new HttpError(404, "NOT_FOUND", "Ученик не участвует в этом занятии");
      const row = (await client.query(`INSERT INTO learning_attendance(teacher_id,occurrence_id,student_id,status,note) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(occurrence_id,student_id) DO UPDATE SET status=EXCLUDED.status,note=EXCLUDED.note,updated_at=now()
        RETURNING occurrence_id,student_id,status,note,updated_at`, [t.id, id, studentId, input.status, note])).rows[0];
      return { status: 200, body: { attendance: { occurrenceId: row.occurrence_id, studentId: row.student_id, status: row.status, note: row.note, updatedAt: iso(row.updated_at) } } };
    });
    return { ...r, replayed: r.replayed };
  });
}
export async function listAttendance(db: Db, user: { id: string; role: string }, occurrenceRef: string) {
  const t = actor(user);
  let row = await db.query<{ id: string; title: string; status: string }>("SELECT id,title,status FROM schedule_occurrences WHERE id::text=$1 AND teacher_id=$2", [occurrenceRef, t.id]);
  if (!row.rows[0] && occurrenceRef.startsWith("series:")) {
    const parts = occurrenceRef.split(":"); if (parts.length === 3) row = await db.query("SELECT id,title,status FROM schedule_occurrences WHERE series_id::text=$1 AND occurrence_key=$2 AND teacher_id=$3", [parts[1], parts[2], t.id]);
  }
  if (!row.rows[0]) throw new HttpError(404, "NOT_FOUND", "Занятие не найдено");
  const r = await db.query(`SELECT p.student_id,sp.name,sp.default_hourly_rate,a.status,a.note,a.updated_at
    FROM schedule_occurrence_participants p JOIN student_profiles sp ON sp.id=p.student_id
    LEFT JOIN learning_attendance a ON a.occurrence_id=p.occurrence_id AND a.student_id=p.student_id
    WHERE p.occurrence_id=$1 ORDER BY sp.name`, [row.rows[0].id]);
  return { occurrence: { id: row.rows[0].id, title: row.rows[0].title, status: row.rows[0].status }, participants: r.rows.map((p: any) => ({ studentId: p.student_id, studentName: p.name, status: p.status ?? null, note: p.note ?? "", updatedAt: p.updated_at ? iso(p.updated_at) : null })) };
}
export async function awardLesson(pool: pg.Pool, user: { id: string; role: string }, occurrenceRef: string, studentId: string, input: { tier: string }, key: string | null) {
  const t = actor(user);
  if (!TIERS.has(input.tier as Tier)) throw new HttpError(400, "VALIDATION_ERROR", "Неизвестный уровень награды");
  const tier = input.tier as Tier;
  return withTransaction(pool, async client => {
    const r = await idempotent(client, t.id, key, "t12-award-lesson", { occurrenceRef, studentId, tier }, async () => {
      const id = await materializeOccurrence(client, t.id, occurrenceRef);
      await ownStudent(client, t.id, studentId);
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rewards:${studentId}`]);
      const o = (await client.query("SELECT id,title,status FROM schedule_occurrences WHERE id=$1", [id])).rows[0];
      const p = (await client.query("SELECT 1 FROM schedule_occurrence_participants WHERE occurrence_id=$1 AND student_id=$2", [id, studentId])).rows[0];
      if (!p) throw new HttpError(404, "NOT_FOUND", "Ученик не участвует в этом занятии");
      if (o.status !== "completed") throw new HttpError(409, "LESSON_NOT_COMPLETED", "Награду за урок можно выдать только после проведения занятия");
      const a = (await client.query("SELECT status FROM learning_attendance WHERE occurrence_id=$1 AND student_id=$2", [id, studentId])).rows[0];
      if (a?.status !== "present") throw new HttpError(409, "ATTENDANCE_NOT_PRESENT", "Награду за урок можно выдать только присутствующему ученику");
      const c = (await client.query(`SELECT c.title,c.reward_config,a.course_id FROM course_assignments a JOIN courses c ON c.id=a.course_id
        WHERE a.student_id=$1 AND a.teacher_id=$2 AND c.is_active=true`, [studentId, t.id])).rows[0];
      if (!c) throw new HttpError(409, "COURSE_NOT_ASSIGNED", "Сначала назначьте ученику опубликованный курс");
      const cfg: any = c.reward_config; const coins = cfg?.lesson?.[tier], xp = cfg?.xp?.lesson?.[tier];
      if (!Number.isInteger(coins) || !Number.isInteger(xp)) throw new HttpError(409, "INVALID_REWARD_CONFIG", "В курсе не настроены награды за урок");
      const award = await awardPair(client, t.id, studentId, { source: "lesson_attendance", sourceId: id, tier, coins, xp, reason: `Награда за урок «${o.title}»` });
      const newly = await achievements(client, t.id, studentId);
      const active = (await client.query(`SELECT count(*)::int AS n FROM learning_attendance a JOIN schedule_occurrences o ON o.id=a.occurrence_id
        WHERE a.student_id=$1 AND a.status='present' AND o.status='completed'`, [studentId])).rows[0].n;
      return { status: award.existing ? 200 : 201, body: { ...award, balance: await profileBalance(client, studentId), newlyUnlocked: newly, attended: active } };
    });
    return { ...r, replayed: r.replayed };
  });
}
export async function manualAdjustment(pool: pg.Pool, user: { id: string; role: string }, studentId: string, input: { kind: string; amount: number; reason: string }, key: string | null) {
  const t = actor(user);
  if (input.kind !== "coins" && input.kind !== "xp") throw new HttpError(400, "VALIDATION_ERROR", "Неизвестная игровая валюта");
  if (!Number.isInteger(input.amount) || input.amount === 0 || Math.abs(input.amount) > 1_000_000_000) throw new HttpError(400, "VALIDATION_ERROR", "Сумма корректировки должна быть целым ненулевым числом");
  const reason = input.reason.trim(); if (!reason || reason.length > 500) throw new HttpError(400, "VALIDATION_ERROR", "Укажите причину корректировки (до 500 символов)");
  return withTransaction(pool, async client => {
    const r = await idempotent(client, t.id, key, "t12-manual-adjustment", { studentId, kind: input.kind, amount: input.amount, reason }, async () => {
      await ownStudent(client, t.id, studentId);
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rewards:${studentId}`]);
      const b = await profileBalance(client, studentId);
      if (input.amount < 0 && (input.kind === "coins" ? b.coins : b.xp) + input.amount < 0) throw new HttpError(409, "INSUFFICIENT_REWARD_BALANCE", "Недостаточно средств для отрицательной корректировки");
      const row = await insertReward(client, t.id, studentId, { source: "manual_adjustment", sourceId: crypto.randomUUID(), kind: input.kind as "coins" | "xp", amount: input.amount, tier: null, reason, key: null, correctionKind: "manual" });
      const newly = await achievements(client, t.id, studentId);
      return { status: 201, body: { transaction: txDto(row.row), balance: await profileBalance(client, studentId), newlyUnlocked: newly } };
    });
    return { ...r, replayed: r.replayed };
  });
}
export async function reverseReward(pool: pg.Pool, user: { id: string; role: string }, studentId: string, transactionId: string, input: { reason: string }, key: string | null) {
  const t = actor(user);
  const reason = input.reason.trim(); if (!reason || reason.length > 500) throw new HttpError(400, "VALIDATION_ERROR", "Укажите причину сторно (до 500 символов)");
  return withTransaction(pool, async client => {
    const r = await idempotent(client, t.id, key, "t12-reverse-reward", { studentId, transactionId, reason }, async () => {
      await ownStudent(client, t.id, studentId);
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rewards:${studentId}`]);
      const orig = (await client.query("SELECT * FROM learning_reward_transactions WHERE id=$1 AND student_id=$2 AND teacher_id=$3 FOR UPDATE", [transactionId, studentId, t.id])).rows[0];
      if (!orig) throw new HttpError(404, "NOT_FOUND", "Транзакция не найдена");
      if (orig.reversal_of_id || orig.correction_kind) throw new HttpError(409, "CORRECTION_NOT_REVERSIBLE", "Нельзя сторнировать корректировку");
      if (orig.amount < 0) throw new HttpError(409, "CORRECTION_NOT_REVERSIBLE", "Некорректная исходная транзакция");
      if ((await client.query("SELECT 1 FROM learning_reward_transactions WHERE reversal_of_id=$1", [orig.id])).rows[0]) throw new HttpError(409, "ALREADY_REVERSED", "Эта награда уже сторнирована");
      const b = await profileBalance(client, studentId);
      if (orig.reward_kind === "coins" && b.coins < orig.amount) throw new HttpError(409, "INSUFFICIENT_REWARD_BALANCE", "Недостаточно монет для сторно: часть награды уже использована");
      if (orig.reward_kind === "xp" && b.xp < orig.amount) throw new HttpError(409, "INSUFFICIENT_REWARD_BALANCE", "Недостаточно XP для сторно");
      const row = await insertReward(client, t.id, studentId, { source: "manual_adjustment", sourceId: orig.id, kind: orig.reward_kind as "coins" | "xp", amount: -orig.amount, tier: orig.tier, reason, key: null, reversalOfId: orig.id, correctionKind: "reversal" });
      return { status: 201, body: { transaction: txDto(row.row), balance: await profileBalance(client, studentId) } };
    });
    return { ...r, replayed: r.replayed };
  });
}
