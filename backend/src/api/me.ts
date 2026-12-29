import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import type { AuthUser } from "../auth/authorization.js";
import { HttpError } from "../http/httpError.js";
import { sendJson } from "../http/json.js";
import { listStudentOccurrences } from "../schedule/service.js";

/** Только собственные разрешённые данные ученика. Идентификатор берётся из сессии. */
export async function handleMeRequest(
  request: IncomingMessage,
  response: ServerResponse,
  pool: pg.Pool,
  user: AuthUser | null,
  requestId: string,
): Promise<boolean> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  if (url.pathname !== "/api/v1/me/learning") return false;
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
  if (user.role !== "student") throw new HttpError(403, "FORBIDDEN", "Student access required");
  if (request.method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
  const profile = await pool.query<{ student_id: string; name: string; email: string }>(
    `SELECT p.id AS student_id, p.name, u.email
     FROM student_profiles p JOIN users u ON u.id = p.user_id
     WHERE p.user_id = $1`,
    [user.id],
  );
  const row = profile.rows[0];
  if (!row) throw new HttpError(404, "NOT_FOUND", "Student profile not found");
  const now = Date.now();
  const from = new Date(now - 180 * 86_400_000);
  const to = new Date(now + 190 * 86_400_000);
  const occurrences = await listStudentOccurrences(pool, user.id, from, to, 370);
  sendJson(response, 200, {
    profile: { studentId: row.student_id, name: row.name, email: row.email },
    lessons: occurrences.map((lesson) => ({
      id: lesson.id, studentId: row.student_id, title: lesson.title, startsAt: lesson.startsAt,
      durationMin: lesson.durationMin, status: lesson.status, createdAt: lesson.createdAt,
      ...(lesson.courseNodeId ? { courseNodeId: lesson.courseNodeId, courseNodeTitle: lesson.courseNodeTitle ?? null } : {}),
    })),
  }, requestId);
  return true;
}
