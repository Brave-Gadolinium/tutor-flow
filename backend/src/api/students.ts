import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import { z } from "zod";
import { parsePagination } from "../pagination.js";
import type { AuthUser } from "../auth/authorization.js";
import { HttpError } from "../auth/api.js";
import { readJson, sendJson } from "../http/json.js";

const createStudentSchema = z.object({
  name: z.string().trim().min(1).max(160),
  contacts: z.string().max(2_000).default(""),
  notes: z.string().max(10_000).default(""),
});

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
  const studentId = url.pathname.split("/")[4];

  if (request.method === "GET" && !studentId) {
    const pagination = parsePagination(url.searchParams);
    const countClause = ownershipClause(teacher, 1);
    const listClause = ownershipClause(teacher, 3);
    const countResult = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM student_profiles WHERE is_active = true${countClause.sql}`,
      countClause.params,
    );
    const result = await pool.query(
      `SELECT id, name, contacts, notes, is_active, created_at, updated_at
       FROM student_profiles
       WHERE is_active = true${listClause.sql}
       ORDER BY created_at DESC
       LIMIT $1 OFFSET $2`,
      [pagination.limit, pagination.offset, ...listClause.params],
    );
    sendJson(response, 200, {
      items: result.rows,
      pagination: { ...pagination, total: Number(countResult.rows[0]?.count ?? 0) },
    }, requestId);
    return true;
  }

  if (request.method === "GET" && studentId) {
    const clause = ownershipClause(teacher, 2);
    const result = await pool.query(
      `SELECT id, name, contacts, notes, is_active, created_at, updated_at
       FROM student_profiles WHERE id = $1${clause.sql}`,
      [studentId, ...clause.params],
    );
    if (!result.rows[0]) throw new HttpError(404, "NOT_FOUND", "Student not found");
    sendJson(response, 200, { student: result.rows[0] }, requestId);
    return true;
  }

  if (request.method === "POST" && !studentId) {
    if (teacher.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Only a teacher can create students");
    const parsed = createStudentSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new HttpError(400, "VALIDATION_ERROR", parsed.error.issues.map((issue) => issue.message).join("; "));
    const result = await pool.query(
      `INSERT INTO student_profiles (teacher_id, name, contacts, notes)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, contacts, notes, is_active, created_at, updated_at`,
      [teacher.id, parsed.data.name, parsed.data.contacts, parsed.data.notes],
    );
    sendJson(response, 201, { student: result.rows[0] }, requestId);
    return true;
  }

  throw new HttpError(404, "NOT_FOUND", "Student route not found");
}
