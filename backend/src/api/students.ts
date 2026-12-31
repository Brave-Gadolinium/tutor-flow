import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import { z } from "zod";
import { parsePagination } from "../pagination.js";
import type { AuthUser } from "../auth/authorization.js";
import { HttpError } from "../http/httpError.js";
import { readJson, sendJson } from "../http/json.js";
import { createSessionToken } from "../auth/session.js";
import { deliverInvitation } from "../auth/mail.js";
import { withTransaction } from "../db/pool.js";
import { createOneOff, listTeacherOccurrences } from "../schedule/service.js";

const emailSchema = z.string().trim().email().transform((value) => value.toLowerCase());
const createStudentSchema = z.object({
  name: z.string().trim().min(1).max(160),
  contacts: z.string().max(2_000).default(""),
  notes: z.string().max(10_000).default(""),
  defaultHourlyRate: z.number().finite().min(0).max(1_000_000_000).default(1500),
  invitationEmail: emailSchema.optional(),
});
const updateStudentSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  contacts: z.string().max(2_000).optional(),
  notes: z.string().max(10_000).optional(),
  defaultHourlyRate: z.number().finite().min(0).max(1_000_000_000).optional(),
  isActive: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "At least one field is required");
const inviteSchema = z.object({ email: emailSchema });
const lessonSchema = z.object({
  title: z.string().trim().min(1).max(160),
  startsAt: z.string().datetime({ offset: true }),
  durationMin: z.number().int().min(15).max(720),
});
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STUDENT_COLUMNS = `id, name, contacts, notes, is_active, default_hourly_rate,
  (user_id IS NOT NULL) AS has_account, created_at, updated_at`;

function requireTeacher(user: AuthUser | null): AuthUser {
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
  if (user.role !== "teacher" && user.role !== "admin") throw new HttpError(403, "FORBIDDEN", "Teacher access required");
  return user;
}

export function isStudentRoute(pathname: string): boolean {
  return /^\/api\/v1\/students(?:\/[^/]+)?$/.test(pathname);
}

export function ownershipClause(user: AuthUser, parameterIndex: number): { sql: string; params: string[] } {
  return user.role === "admin"
    ? { sql: "", params: [] }
    : { sql: ` AND teacher_id = $${parameterIndex}`, params: [user.id] };
}

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new HttpError(400, "VALIDATION_ERROR", parsed.error.issues.map((issue) => issue.message).join("; "));
  }
  return parsed.data;
}

function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

type Queryable = Pick<pg.PoolClient, "query">;

async function issueInvitation(db: Queryable, teacherId: string, studentId: string, email: string) {
  const student = await db.query<{ user_id: string | null }>(
    "SELECT user_id FROM student_profiles WHERE id = $1 AND teacher_id = $2",
    [studentId, teacherId],
  );
  if (!student.rows[0]) throw new HttpError(404, "NOT_FOUND", "Student not found");
  if (student.rows[0].user_id) {
    throw new HttpError(409, "ACCOUNT_ALREADY_LINKED", "Student account is already linked");
  }
  const existingUser = await db.query("SELECT 1 FROM users WHERE email = $1", [email]);
  if (existingUser.rowCount) throw new HttpError(409, "EMAIL_IN_USE", "An account with this email already exists");
  await db.query(
    `UPDATE student_invitations SET revoked_at = now()
     WHERE student_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL`,
    [studentId],
  );
  await db.query(
    `UPDATE student_invitations SET revoked_at = now()
     WHERE email = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at <= now()`,
    [email],
  );
  const pending = await db.query(
    `SELECT 1 FROM student_invitations
     WHERE email = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() LIMIT 1`,
    [email],
  );
  if (pending.rowCount) throw new HttpError(409, "EMAIL_IN_USE", "An account or active invitation with this email already exists");
  const token = createSessionToken();
  let inserted;
  try {
    inserted = await db.query<{ expires_at: Date | string }>(
      `INSERT INTO student_invitations (teacher_id, student_id, email, token_hash, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '7 days')
       RETURNING expires_at`,
      [teacherId, studentId, email, token.hash],
    );
  } catch (error) {
    // Гонка двух приглашений на одну почту: частичный уникальный индекс 004.
    if ((error as { code?: string }).code === "23505") {
      throw new HttpError(409, "EMAIL_IN_USE", "An account or active invitation with this email already exists");
    }
    throw error;
  }
  await deliverInvitation(email, token.raw, iso(inserted.rows[0].expires_at));
  return {
    email,
    path: `/join?token=${token.raw}`,
    expiresAt: iso(inserted.rows[0].expires_at),
  };
}

async function listLessons(db: pg.Pool, teacherId: string, studentId: string) {
  const now = Date.now();
  const from = new Date(now - 180 * 86_400_000);
  const to = new Date(now + 190 * 86_400_000);
  const occurrences = await listTeacherOccurrences(db, teacherId, {
    from, to, studentId, maxDays: 370,
  });
  return occurrences.reverse().map((item) => ({
    id: item.id, studentId, title: item.title, startsAt: item.startsAt, durationMin: item.durationMin,
    status: item.status, createdAt: item.createdAt, updatedAt: item.updatedAt,
  }));
}

/**
 * Авторизация выполняется здесь для каждого запроса и каждого объекта.
 * Преподаватель видит только строки со своим teacher_id; ученик сюда не допускается
 * (его собственные данные отдаёт /api/v1/me/learning только по серверной сессии).
 */
export async function handleStudentRequest(
  request: IncomingMessage,
  response: ServerResponse,
  pool: pg.Pool,
  user: AuthUser | null,
  requestId: string,
): Promise<boolean> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  if (!isStudentRoute(url.pathname)) return false;
  const teacher = requireTeacher(user);
  const segments = url.pathname.split("/").filter(Boolean);
  // api / v1 / students / :id / invitations|lessons
  const studentId = segments[3];
  const action = segments[4];
  if (studentId && !UUID_RE.test(studentId)) throw new HttpError(404, "NOT_FOUND", "Student not found");

  if (request.method === "GET" && !studentId) {
    const pagination = parsePagination(url.searchParams);
    const query = (url.searchParams.get("q") ?? "").trim();
    if (query.length > 100) throw new HttpError(400, "VALIDATION_ERROR", "Search query is too long");
    const activity = url.searchParams.get("activity") ?? "all";
    if (!["all", "active", "paused"].includes(activity)) throw new HttpError(400, "VALIDATION_ERROR", "Invalid activity filter");
    const params: unknown[] = [];
    const conditions: string[] = [];
    if (teacher.role !== "admin") { params.push(teacher.id); conditions.push(`teacher_id = $${params.length}`); }
    if (query) {
      const escaped = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
      params.push(escaped);
      const p = `$${params.length}`;
      conditions.push(`(lower(name COLLATE "und-x-icu") LIKE lower(${p} COLLATE "und-x-icu") ESCAPE '\\' OR lower(contacts COLLATE "und-x-icu") LIKE lower(${p} COLLATE "und-x-icu") ESCAPE '\\' OR lower(notes COLLATE "und-x-icu") LIKE lower(${p} COLLATE "und-x-icu") ESCAPE '\\')`);
    }
    if (activity === "active") conditions.push("is_active = true");
    if (activity === "paused") conditions.push("is_active = false");
    const whereSql = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const countResult = await pool.query<{ count: string }>(`SELECT count(*)::text AS count FROM student_profiles ${whereSql}`, params);
    const result = await pool.query(
      `SELECT ${STUDENT_COLUMNS} FROM student_profiles ${whereSql}
       ORDER BY is_active DESC, lower(name COLLATE "und-x-icu") ASC, created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pagination.limit, pagination.offset],
    );
    sendJson(response, 200, {
      items: result.rows,
      pagination: { ...pagination, total: Number(countResult.rows[0]?.count ?? 0) },
    }, requestId);
    return true;
  }

  if (request.method === "GET" && studentId && !action) {
    const clause = ownershipClause(teacher, 2);
    const result = await pool.query(
      `SELECT ${STUDENT_COLUMNS} FROM student_profiles WHERE id = $1${clause.sql}`,
      [studentId, ...clause.params],
    );
    if (!result.rows[0]) throw new HttpError(404, "NOT_FOUND", "Student not found");
    sendJson(response, 200, { student: result.rows[0], lessons: await listLessons(pool, teacher.id, studentId) }, requestId);
    return true;
  }

  if (request.method === "GET" && studentId && action === "lessons") {
    const clause = ownershipClause(teacher, 2);
    const owned = await pool.query(`SELECT id FROM student_profiles WHERE id = $1${clause.sql}`, [studentId, ...clause.params]);
    if (!owned.rows[0]) throw new HttpError(404, "NOT_FOUND", "Student not found");
    sendJson(response, 200, { lessons: await listLessons(pool, teacher.id, studentId) }, requestId);
    return true;
  }

  if (request.method === "PATCH" && studentId && !action) {
    if (teacher.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Only a teacher can edit students");
    const input = parseOrThrow(updateStudentSchema, await readJson(request));
    const entries = Object.entries(input);
    const params: unknown[] = [];
    const assignments = entries.map(([key, value]) => {
      params.push(value);
      const column = { name: "name", contacts: "contacts", notes: "notes", defaultHourlyRate: "default_hourly_rate", isActive: "is_active" }[key];
      return `${column} = $${params.length}`;
    });
    params.push(studentId, teacher.id);
    const result = await pool.query(
      `UPDATE student_profiles SET ${assignments.join(", ")}, updated_at = now()
       WHERE id = $${params.length - 1} AND teacher_id = $${params.length} RETURNING ${STUDENT_COLUMNS}`,
      params,
    );
    if (!result.rows[0]) throw new HttpError(404, "NOT_FOUND", "Student not found");
    sendJson(response, 200, { student: result.rows[0] }, requestId);
    return true;
  }

  if (request.method === "POST" && !studentId) {
    if (teacher.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Only a teacher can create students");
    const input = parseOrThrow(createStudentSchema, await readJson(request));
    if (input.invitationEmail) {
      const created = await withTransaction(pool, async (client) => {
        const inserted = await client.query(
          `INSERT INTO student_profiles (teacher_id, name, contacts, notes, default_hourly_rate)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING ${STUDENT_COLUMNS}`,
          [teacher.id, input.name, input.contacts, input.notes, input.defaultHourlyRate],
        );
        const student = inserted.rows[0];
        const invitation = await issueInvitation(client, teacher.id, String(student.id), input.invitationEmail!);
        return { student, invitation };
      });
      sendJson(response, 201, created, requestId);
      return true;
    }
    const result = await pool.query(
      `INSERT INTO student_profiles (teacher_id, name, contacts, notes, default_hourly_rate)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${STUDENT_COLUMNS}`,
      [teacher.id, input.name, input.contacts, input.notes, input.defaultHourlyRate],
    );
    sendJson(response, 201, { student: result.rows[0] }, requestId);
    return true;
  }

  if (request.method === "POST" && studentId && action === "invitations") {
    if (teacher.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Only a teacher can invite students");
    const input = parseOrThrow(inviteSchema, await readJson(request));
    const invitation = await withTransaction(pool, (client) => issueInvitation(client, teacher.id, studentId, input.email));
    sendJson(response, 201, { invitation }, requestId);
    return true;
  }

  if (request.method === "POST" && studentId && action === "lessons") {
    if (teacher.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Only a teacher can create lessons");
    const input = parseOrThrow(lessonSchema, await readJson(request));
    const rawKey = request.headers["x-idempotency-key"];
    const key = Array.isArray(rawKey) ? rawKey[0] : rawKey;
    if (key !== undefined && (!key.trim() || key.length > 128)) {
      throw new HttpError(400, "VALIDATION_ERROR", "x-idempotency-key must be 1..128 characters");
    }
    const owned = await pool.query("SELECT id FROM student_profiles WHERE id = $1 AND teacher_id = $2", [studentId, teacher.id]);
    if (!owned.rows[0]) throw new HttpError(404, "NOT_FOUND", "Student not found");
    const created = await createOneOff(pool, teacher.id, {
      title: input.title, startsAt: new Date(input.startsAt).toISOString(), durationMin: input.durationMin, notes: "",
      status: "scheduled", participants: [{ studentId }],
    }, key ?? null);
    const occurrence = created.body.occurrence;
    sendJson(response, created.replayed ? 200 : 201, { lesson: {
      id: occurrence.id, studentId, title: occurrence.title, startsAt: occurrence.startsAt, durationMin: occurrence.durationMin,
      status: occurrence.status, createdAt: occurrence.createdAt, updatedAt: occurrence.updatedAt,
    } }, requestId);
    return true;
  }

  throw new HttpError(404, "NOT_FOUND", "Student route not found");
}
