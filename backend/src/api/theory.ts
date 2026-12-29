import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import { z } from "zod";
import type { AuthUser } from "../auth/authorization.js";
import { HttpError } from "../http/httpError.js";
import { readJson, sendJson } from "../http/json.js";
import * as svc from "../theory/service.js";
import { answerInputSchema, progressInputSchema } from "../theory/validation.js";

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new HttpError(400, "VALIDATION_ERROR", r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

const TEACHER_ROUTE = /^\/api\/v1\/courses\/([^/]+)\/nodes\/([^/]+)\/theory(?:\/(attempts))?$/;
const STUDENT_ROUTE = /^\/api\/v1\/me\/courses\/([^/]+)\/nodes\/([^/]+)\/theory(?:\/(?:(attempts)(?:\/([^/]+)\/answers)?|(progress)))?$/;
const THEORY_LIKE = /^\/api\/v1\/(?:me\/)?courses\/[^/]+\/nodes\/[^/]+\/theory(?:\/|$)/;

function decode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    throw new HttpError(404, "NOT_FOUND", "Ресурс не найден");
  }
}

async function ownStudentProfile(pool: pg.Pool, userId: string): Promise<string> {
  const r = await pool.query<{ id: string }>("SELECT p.id FROM student_profiles p JOIN users u ON u.id=p.user_id WHERE p.user_id=$1", [userId]);
  if (!r.rows[0]) throw new HttpError(404, "NOT_FOUND", "Профиль ученика не найден");
  return r.rows[0].id;
}

function wrongMethod(method: string, allowed: string[]): never {
  if (!allowed.includes(method)) throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
  throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
}

/**
 * F05: теория и мини-тест.
 * Преподаватель: /api/v1/courses/:courseId/nodes/:nodeId/theory (GET, PUT), .../theory/attempts (GET).
 * Ученик: /api/v1/me/courses/:courseId/nodes/:nodeId/theory (GET),
 *   .../theory/attempts (GET, POST), .../theory/attempts/:attemptId/answers (POST), .../theory/progress (POST).
 */
export async function handleTheoryRequest(request: IncomingMessage, response: ServerResponse, pool: pg.Pool, user: AuthUser | null, requestId: string): Promise<boolean> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  const p = url.pathname;
  const method = request.method ?? "GET";
  const tm = TEACHER_ROUTE.exec(p);
  const sm = STUDENT_ROUTE.exec(p);
  if (!tm && !sm) {
    if (THEORY_LIKE.test(p)) throw new HttpError(404, "NOT_FOUND", "Маршрут не найден");
    return false;
  }
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");

  if (tm) {
    if (user.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Teacher access required");
    const courseId = decode(tm[1]);
    const nodeId = decode(tm[2]);
    const tail = tm[3];
    if (!tail) {
      if (method === "GET") {
        sendJson(response, 200, await svc.getTeacherMaterial(pool, user.id, courseId, nodeId), requestId);
        return true;
      }
      if (method === "PUT") {
        const body = await readJson(request);
        sendJson(response, 200, await svc.putTeacherMaterial(pool, user.id, courseId, nodeId, body), requestId);
        return true;
      }
      wrongMethod(method, ["GET", "PUT"]);
    }
    if (tail === "attempts") {
      if (method !== "GET") wrongMethod(method, ["GET"]);
      const studentId = url.searchParams.get("studentId");
      sendJson(response, 200, await svc.getTeacherTheoryHistory(pool, user.id, courseId, nodeId, studentId), requestId);
      return true;
    }
  }

  if (sm) {
    if (user.role !== "student") throw new HttpError(403, "FORBIDDEN", "Student access required");
    const studentId = await ownStudentProfile(pool, user.id);
    const courseId = decode(sm[1]);
    const nodeId = decode(sm[2]);
    const attempts = sm[3];
    const attemptId = sm[4];
    const progress = sm[5];
    if (!attempts && !progress) {
      if (method !== "GET") wrongMethod(method, ["GET"]);
      sendJson(response, 200, await svc.getStudentTheory(pool, studentId, courseId, nodeId), requestId);
      return true;
    }
    if (progress) {
      if (method !== "POST") wrongMethod(method, ["POST"]);
      const body = await readJson(request);
      const input = parse(progressInputSchema, body);
      sendJson(response, 200, await svc.markTheoryProgress(pool, studentId, courseId, nodeId, input), requestId);
      return true;
    }
    if (attempts && attemptId) {
      if (method !== "POST") wrongMethod(method, ["POST"]);
      const body = await readJson(request);
      const input = parse(answerInputSchema, body);
      const r = await svc.submitTheoryAnswer(pool, studentId, courseId, nodeId, decode(attemptId), input);
      sendJson(response, r.status, r.body, requestId);
      return true;
    }
    if (attempts) {
      if (method === "GET") {
        sendJson(response, 200, await svc.getStudentTheoryHistory(pool, studentId, courseId, nodeId), requestId);
        return true;
      }
      if (method === "POST") {
        const r = await svc.startTheoryAttempt(pool, studentId, courseId, nodeId);
        sendJson(response, r.status, r.body, requestId);
        return true;
      }
      wrongMethod(method, ["GET", "POST"]);
    }
  }
  throw new HttpError(404, "NOT_FOUND", "Маршрут не найден");
}
