import crypto from "node:crypto";
import type pg from "pg";
import { HttpError } from "../http/httpError.js";
import { idempotent } from "../schedule/service.js";
import { awardPair, achievements } from "../rewards/service.js";
import { storeUploads, MAX_FILES } from "./storage.js";

type Db = pg.Pool | pg.PoolClient;
export type Actor = { id: string; role: string };
export type AttachmentInput = { name: string; mimeType: string; dataBase64: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const iso = (v: any) => new Date(v).toISOString();
async function transaction<T>(pool: pg.Pool, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect(); try { await c.query("BEGIN"); const r = await fn(c); await c.query("COMMIT"); return r; } catch (e) { await c.query("ROLLBACK").catch(() => undefined); throw e; } finally { c.release(); }
}
function teacher(actor: Actor) { if (actor.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Teacher access required"); return actor.id; }
function profileId(c: Db, userId: string) { return c.query<{ id: string; teacher_id: string }>("SELECT p.id,p.teacher_id FROM student_profiles p WHERE p.user_id=$1", [userId]).then(r => { if (!r.rows[0]) throw new HttpError(404, "NOT_FOUND", "Профиль ученика не найден"); return r.rows[0]; }); }
function idOf(v: string, name = "Задание"): string { if (!UUID.test(v)) throw new HttpError(404, "NOT_FOUND", `${name} не найдено`); return v; }

function assignmentDto(a: any) {
  return { id: a.id, studentId: a.student_id, studentName: a.student_name ?? undefined, lessonOccurrenceId: a.lesson_occurrence_id, lessonTitle: a.lesson_title ?? null, courseNodeId: a.course_node_id, courseNodeTitle: a.course_title ?? null, title: a.title, description: a.description, dueAt: a.due_at ? iso(a.due_at) : null, status: a.status, revision: a.revision, rewardRevision: a.reward_revision, rewardTier: a.reward_tier, coinsAwarded: a.coins_awarded, xpAwarded: a.xp_awarded, teacherComment: a.teacher_comment, submittedAt: a.submitted_at ? iso(a.submitted_at) : null, reviewedAt: a.reviewed_at ? iso(a.reviewed_at) : null, createdAt: iso(a.created_at), updatedAt: iso(a.updated_at) };
}
function attachmentDto(x: any) { return { id: x.id, name: x.name, mimeType: x.mime_type, sizeBytes: x.size_bytes, sha256: x.sha256, createdAt: iso(x.created_at), downloadUrl: x.download_url }; }
async function submissionsFor(db: Db, assignmentId: string, role: "teacher" | "student") {
  const subs = (await db.query("SELECT * FROM learning_homework_submissions WHERE assignment_id=$1 ORDER BY revision DESC", [assignmentId])).rows;
  const atts = (await db.query("SELECT * FROM learning_homework_attachments WHERE assignment_id=$1 ORDER BY position,created_at,id", [assignmentId])).rows;
  return subs.map(s => ({ id: s.id, revision: s.revision, submissionText: s.submission_text, submissionUrl: s.submission_url, submittedAt: iso(s.submitted_at), reviewedAt: s.reviewed_at ? iso(s.reviewed_at) : null, teacherComment: s.teacher_comment, rewardTier: s.reward_tier, coinsAwarded: s.coins_awarded, xpAwarded: s.xp_awarded, attachments: atts.filter(a => a.submission_id === s.id).map(a => attachmentDto({ ...a, download_url: `${role === "teacher" ? "/api/v1/homework" : "/api/v1/me/homework"}/attachments/${a.id}/download` })) }));
}
async function detail(db: Db, a: any, role: "teacher" | "student") { return { assignment: assignmentDto(a), submissions: await submissionsFor(db, a.id, role) }; }
const SELECT = `SELECT a.*,sp.name AS student_name,o.title AS lesson_title,c.title AS course_title FROM learning_homework_assignments a
  JOIN student_profiles sp ON sp.id=a.student_id LEFT JOIN schedule_occurrences o ON o.id=a.lesson_occurrence_id
  LEFT JOIN course_nodes c ON c.id=a.course_node_id`;

export async function listTeacher(db: Db, actor: Actor, studentId?: string | null) {
  const t = teacher(actor); const rows = (await db.query(`${SELECT} WHERE a.teacher_id=$1 AND ($2::uuid IS NULL OR a.student_id=$2::uuid) ORDER BY a.created_at DESC,a.id DESC`, [t, studentId || null])).rows;
  return { assignments: rows.map(assignmentDto) };
}
export async function getTeacher(db: Db, actor: Actor, id: string) {
  const t = teacher(actor); const a = (await db.query(`${SELECT} WHERE a.id=$1 AND a.teacher_id=$2`, [idOf(id), t])).rows[0]; if (!a) throw new HttpError(404, "NOT_FOUND", "Задание не найдено"); return detail(db, a, "teacher");
}
export async function createAssignment(pool: pg.Pool, actor: Actor, input: { studentId: string; title: string; description?: string; dueAt?: string | null; lessonOccurrenceId?: string | null; courseNodeId?: string | null }, key: string | null) {
  const t = teacher(actor); let dueAt: string | null = null;
  if (input.dueAt) { const d = new Date(input.dueAt); if (Number.isNaN(d.getTime())) throw new HttpError(400, "VALIDATION_ERROR", "Некорректный срок задания"); dueAt = d.toISOString(); }
  return transaction(pool, async c => {
    const r = await idempotent(c, t, key, "homework-create", input, async () => {
      const s = await c.query("SELECT 1 FROM student_profiles WHERE id=$1 AND teacher_id=$2", [input.studentId, t]); if (!s.rows[0]) throw new HttpError(404, "NOT_FOUND", "Ученик не найден");
      if (input.lessonOccurrenceId) { if (!UUID.test(input.lessonOccurrenceId)) throw new HttpError(404, "NOT_FOUND", "Занятие не найдено"); const l = await c.query("SELECT 1 FROM schedule_occurrences WHERE id=$1 AND teacher_id=$2", [input.lessonOccurrenceId, t]); const p = await c.query("SELECT 1 FROM schedule_occurrence_participants WHERE occurrence_id=$1 AND student_id=$2", [input.lessonOccurrenceId, input.studentId]); if (!l.rows[0] || !p.rows[0]) throw new HttpError(400, "LESSON_PARTICIPANT_MISMATCH", "Ученик не участвует в выбранном занятии"); }
      if (input.courseNodeId) { if (!UUID.test(input.courseNodeId)) throw new HttpError(404, "NOT_FOUND", "Узел курса не найден"); const n = await c.query("SELECT 1 FROM course_nodes n JOIN courses co ON co.id=n.course_id WHERE n.id=$1 AND co.teacher_id=$2", [input.courseNodeId, t]); if (!n.rows[0]) throw new HttpError(404, "NOT_FOUND", "Узел курса не найден"); }
      const row = (await c.query(`INSERT INTO learning_homework_assignments(teacher_id,student_id,lesson_occurrence_id,course_node_id,title,description,due_at) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [t, input.studentId, input.lessonOccurrenceId ?? null, input.courseNodeId ?? null, input.title, input.description ?? "", dueAt])).rows[0];
      return { status: 201, body: await detail(c, row, "teacher") };
    }); return { ...r, replayed: r.replayed };
  });
}
async function lockAssignment(c: pg.PoolClient, id: string) { const a = (await c.query("SELECT * FROM learning_homework_assignments WHERE id=$1 FOR UPDATE", [id])).rows[0]; if (!a) throw new HttpError(404, "NOT_FOUND", "Задание не найдено"); return a; }
export async function returnHomework(pool: pg.Pool, actor: Actor, id: string, input: { comment: string; expectedRevision?: number }, key: string | null) {
  const t = teacher(actor);
  return transaction(pool, async c => {
    const r = await idempotent(c, t, key, "homework-return", { id, ...input }, async () => {
      const a = await lockAssignment(c, idOf(id)); if (a.teacher_id !== t) throw new HttpError(404, "NOT_FOUND", "Задание не найдено");
      if (a.status === "reviewed") throw new HttpError(409, "ALREADY_REVIEWED", "Проверенную работу нельзя вернуть; ученик может отправить новую ревизию после решения преподавателя");
      if (a.status === "returned" && a.teacher_comment === input.comment) return { status: 200, body: await detail(c, a, "teacher") };
      if (a.status !== "submitted" && a.status !== "assigned" && a.status !== "returned") throw new HttpError(409, "INVALID_HOMEWORK_STATUS", "Работу нельзя вернуть в этом статусе");
      if (input.expectedRevision !== undefined && a.revision !== input.expectedRevision) throw new HttpError(409, "VERSION_CONFLICT", "Работа уже изменилась; обновите данные");
      const row = (await c.query("UPDATE learning_homework_assignments SET status='returned',teacher_comment=$2,updated_at=now() WHERE id=$1 RETURNING *", [a.id, input.comment.trim()])).rows[0];
      if (a.revision > 0) await c.query("UPDATE learning_homework_submissions SET teacher_comment=$3 WHERE assignment_id=$1 AND revision=$2", [a.id, a.revision, input.comment.trim()]);
      return { status: 200, body: await detail(c, row, "teacher") };
    }); return { ...r, replayed: r.replayed };
  });
}
export async function reviewHomework(pool: pg.Pool, actor: Actor, id: string, input: { tier: string; comment: string; expectedRevision: number }, key: string | null) {
  const t = teacher(actor);
  return transaction(pool, async c => {
    const r = await idempotent(c, t, key, "homework-review", { id, ...input }, async () => {
      if (!["low", "standard", "high"].includes(input.tier)) throw new HttpError(400, "VALIDATION_ERROR", "Неизвестный уровень награды");
      const a = await lockAssignment(c, idOf(id)); if (a.teacher_id !== t) throw new HttpError(404, "NOT_FOUND", "Задание не найдено");
      if (a.revision !== input.expectedRevision) throw new HttpError(409, "VERSION_CONFLICT", "Работа уже изменилась; обновите данные");
      if (a.status === "reviewed" && a.reward_revision === a.revision) {
        const row = (await c.query("UPDATE learning_homework_assignments SET teacher_comment=$2,updated_at=now() WHERE id=$1 RETURNING *", [a.id, input.comment.trim()])).rows[0];
        if (a.revision > 0) await c.query("UPDATE learning_homework_submissions SET teacher_comment=$3 WHERE assignment_id=$1 AND revision=$2", [a.id, a.revision, input.comment.trim()]);
        return { status: 200, body: { ...(await detail(c, row, "teacher")), rewardExisting: true } };
      }
      if (a.status !== "submitted") throw new HttpError(409, "INVALID_HOMEWORK_STATUS", "Проверить можно только отправленную работу");
      const sub = (await c.query("SELECT * FROM learning_homework_submissions WHERE assignment_id=$1 AND revision=$2", [a.id, a.revision])).rows[0]; if (!sub) throw new HttpError(409, "SUBMISSION_NOT_FOUND", "Не найдена отправленная ревизия работы");
      const course = a.course_node_id
        ? (await c.query("SELECT co.reward_config FROM course_nodes n JOIN courses co ON co.id=n.course_id WHERE n.id=$1 AND co.teacher_id=$2", [a.course_node_id, t])).rows[0]
        : (await c.query("SELECT co.reward_config FROM course_assignments ca JOIN courses co ON co.id=ca.course_id WHERE ca.student_id=$1 AND ca.teacher_id=$2", [a.student_id, t])).rows[0];
      if (!course) throw new HttpError(409, "COURSE_NOT_ASSIGNED", "Назначьте ученику курс, чтобы определить награду за домашнее задание");
      const cfg: any = course.reward_config; const coins = cfg?.homework?.[input.tier], xp = cfg?.xp?.homework?.[input.tier];
      if (!Number.isInteger(coins) || !Number.isInteger(xp)) throw new HttpError(409, "INVALID_REWARD_CONFIG", "В курсе не настроены награды за домашнее задание");
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rewards:${a.student_id}`]);
      const award = await awardPair(c, t, a.student_id, { source: "homework", sourceId: `${a.id}:rev${a.revision}`, tier: input.tier as any, coins, xp, reason: `Награда за домашнее задание «${a.title}»` });
      const newlyUnlocked = await achievements(c, t, a.student_id);
      await c.query("UPDATE learning_homework_submissions SET reviewed_at=now(),teacher_comment=$3,reward_tier=$4,coins_awarded=$5,xp_awarded=$6 WHERE assignment_id=$1 AND revision=$2", [a.id, a.revision, input.comment.trim(), input.tier, coins, xp]);
      const row = (await c.query("UPDATE learning_homework_assignments SET status='reviewed',teacher_comment=$2,reviewed_at=now(),reward_revision=$3,reward_tier=$4,coins_awarded=$5,xp_awarded=$6,updated_at=now() WHERE id=$1 RETURNING *", [a.id, input.comment.trim(), a.revision, input.tier, coins, xp])).rows[0];
      return { status: 201, body: { ...(await detail(c, row, "teacher")), rewardExisting: award.existing, newlyUnlocked } };
    }); return { ...r, replayed: r.replayed };
  });
}

export async function listStudent(db: Db, actor: Actor) {
  if (actor.role !== "student") throw new HttpError(403, "FORBIDDEN", "Student access required"); const p = await profileId(db, actor.id);
  const rows = (await db.query(`${SELECT} WHERE a.student_id=$1 AND a.teacher_id=$2 ORDER BY a.created_at DESC,a.id DESC`, [p.id, p.teacher_id])).rows;
  return { assignments: rows.map(assignmentDto) };
}
export async function getStudent(db: Db, actor: Actor, id: string) {
  if (actor.role !== "student") throw new HttpError(403, "FORBIDDEN", "Student access required"); const p = await profileId(db, actor.id);
  const a = (await db.query(`${SELECT} WHERE a.id=$1 AND a.student_id=$2 AND a.teacher_id=$3`, [idOf(id), p.id, p.teacher_id])).rows[0]; if (!a) throw new HttpError(404, "NOT_FOUND", "Задание не найдено"); return detail(db, a, "student");
}
export async function submitHomework(pool: pg.Pool, actor: Actor, id: string, input: { submissionText?: string; submissionUrl?: string; attachments?: AttachmentInput[]; expectedRevision: number }, key: string | null) {
  if (actor.role !== "student") throw new HttpError(403, "FORBIDDEN", "Student access required"); const assignmentId = idOf(id); const p = await profileId(pool, actor.id);
  const text = (input.submissionText ?? "").trim(), url = (input.submissionUrl ?? "").trim(); const uploads = input.attachments ?? [];
  if (uploads.length > MAX_FILES) throw new HttpError(400, "TOO_MANY_FILES", "Можно прикрепить не больше 3 файлов");
  if (!text && !url && uploads.length === 0) throw new HttpError(400, "EMPTY_SUBMISSION", "Добавьте текст ответа или ссылку либо прикрепите файл");
  if (url) { let u: URL; try { u = new URL(url); } catch { throw new HttpError(400, "INVALID_URL", "Ссылка должна быть абсолютным http(s) URL"); } if (u.protocol !== "https:" && u.protocol !== "http:") throw new HttpError(400, "INVALID_URL", "Ссылка должна быть http(s) URL"); }
  const stored = await storeUploads(uploads);
  try {
    const result = await transaction(pool, async c => {
      const r = await idempotent(c, actor.id, key, "homework-submit", { id: assignmentId, text, url, expectedRevision: input.expectedRevision, attachments: stored.files.map(f => f.sha256) }, async () => {
        const a = await lockAssignment(c, assignmentId); if (a.student_id !== p.id || a.teacher_id !== p.teacher_id) throw new HttpError(404, "NOT_FOUND", "Задание не найдено");
        if (a.revision !== input.expectedRevision) throw new HttpError(409, "VERSION_CONFLICT", "Задание уже изменилось; обновите данные");
        if (a.status === "reviewed") throw new HttpError(409, "ALREADY_REVIEWED", "Проверенную работу нельзя отправить повторно без возврата преподавателем");
        const revision = a.revision + 1;
        const sub = (await c.query("INSERT INTO learning_homework_submissions(assignment_id,revision,submission_text,submission_url) VALUES($1,$2,$3,$4) RETURNING *", [a.id, revision, text, url])).rows[0];
        for (const [position, f] of stored.files.entries()) await c.query("INSERT INTO learning_homework_attachments(teacher_id,student_id,assignment_id,submission_id,position,name,mime_type,size_bytes,storage_key,sha256) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)", [a.teacher_id, a.student_id, a.id, sub.id, position, f.name, f.mimeType, f.sizeBytes, f.key, f.sha256]);
        const row = (await c.query("UPDATE learning_homework_assignments SET status='submitted',revision=$2,submitted_at=now(),reviewed_at=NULL,teacher_comment='',updated_at=now() WHERE id=$1 RETURNING *", [a.id, revision])).rows[0];
        return { status: 201, body: await detail(c, row, "student") };
      });
      if (r.replayed) await stored.cleanup();
      return { ...r, replayed: r.replayed };
    });
    return result;
  } catch (e) { await stored.cleanup(); throw e; }
}
export async function getAttachment(db: Db, actor: Actor, id: string) {
  const attId = idOf(id, "Файл"); let a: any;
  if (actor.role === "teacher") a = (await db.query("SELECT * FROM learning_homework_attachments WHERE id=$1 AND teacher_id=$2", [attId, actor.id])).rows[0];
  else if (actor.role === "student") { const p = await profileId(db, actor.id); a = (await db.query("SELECT * FROM learning_homework_attachments WHERE id=$1 AND student_id=$2 AND teacher_id=$3", [attId, p.id, p.teacher_id])).rows[0]; }
  else throw new HttpError(403, "FORBIDDEN", "Forbidden");
  if (!a) throw new HttpError(404, "NOT_FOUND", "Файл не найден"); return a;
}
