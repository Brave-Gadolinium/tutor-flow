import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import { z } from "zod";
import type { AuthUser } from "../auth/authorization.js";
import { HttpError } from "../http/httpError.js";
import { readJson, sendJson } from "../http/json.js";
import * as svc from "../rewards/service.js";

function keyOf(req: IncomingMessage): string | null {
  const raw = req.headers["x-idempotency-key"];
  if (raw === undefined) return null;
  const k = typeof raw === "string" ? raw : raw[0] ?? "";
  if (!k.trim() || k.length > 128 || !/^[\x20-\x7E]+$/.test(k)) throw new HttpError(400, "VALIDATION_ERROR", "x-idempotency-key: до 128 ASCII-символов");
  return k;
}
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new HttpError(400, "VALIDATION_ERROR", r.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}
async function ownProfile(pool: pg.Pool, userId: string): Promise<string> {
  const r = await pool.query<{ id: string }>("SELECT p.id FROM student_profiles p JOIN users u ON u.id=p.user_id WHERE p.user_id=$1", [userId]);
  if (!r.rows[0]) throw new HttpError(404, "NOT_FOUND", "Профиль ученика не найден");
  return r.rows[0].id;
}
/** T12: учитель отмечает посещаемость и начисляет игровые награды; ученик читает только собственный итог. */
export async function handleLearningRewardsRequest(request: IncomingMessage, response: ServerResponse, pool: pg.Pool, user: AuthUser | null, requestId: string): Promise<boolean> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  const p = url.pathname; const method = request.method ?? "GET";
  if (!p.startsWith("/api/v1/learning/") && p !== "/api/v1/learning" && p !== "/api/v1/me/rewards") return false;
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
  if (p === "/api/v1/me/rewards") {
    if (user.role !== "student") throw new HttpError(403, "FORBIDDEN", "Student access required");
    if (method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
    sendJson(response, 200, await svc.getMyRewards(await ownProfile(pool, user.id), pool), requestId); return true;
  }
  if (user.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Teacher access required");
  let m = /^\/api\/v1\/learning\/students\/([^/]+)\/rewards$/.exec(p);
  if (m) {
    if (method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
    sendJson(response, 200, await svc.getStudentRewards(pool, user.id, decodeURIComponent(m[1])), requestId); return true;
  }
  m = /^\/api\/v1\/learning\/students\/([^/]+)\/rewards\/manual$/.exec(p);
  if (m) {
    if (method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
    const input = parse(z.object({ kind: z.enum(["coins", "xp"]), amount: z.number().int().min(-1_000_000_000).max(1_000_000_000).refine(v => v !== 0), reason: z.string().trim().min(1).max(500) }).strict(), await readJson(request));
    const r = await svc.manualAdjustment(pool, user, decodeURIComponent(m[1]), input, keyOf(request));
    sendJson(response, r.status, { ...r.body, replayed: r.replayed }, requestId); return true;
  }
  m = /^\/api\/v1\/learning\/students\/([^/]+)\/rewards\/([^/]+)\/reverse$/.exec(p);
  if (m) {
    if (method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
    const input = parse(z.object({ reason: z.string().trim().min(1).max(500) }).strict(), await readJson(request));
    const r = await svc.reverseReward(pool, user, decodeURIComponent(m[1]), decodeURIComponent(m[2]), input, keyOf(request));
    sendJson(response, r.status, { ...r.body, replayed: r.replayed }, requestId); return true;
  }
  m = /^\/api\/v1\/learning\/occurrences\/([^/]+)\/attendance$/.exec(p);
  if (m) {
    if (method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
    sendJson(response, 200, await svc.listAttendance(pool, user, decodeURIComponent(m[1])), requestId); return true;
  }
  m = /^\/api\/v1\/learning\/occurrences\/([^/]+)\/attendance\/([^/]+)$/.exec(p);
  if (m) {
    if (method !== "PUT") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
    const input = parse(z.object({ status: z.enum(["present", "absent", "late", "excused"]), note: z.string().max(500).optional() }).strict(), await readJson(request));
    const r = await svc.setAttendance(pool, user, decodeURIComponent(m[1]), decodeURIComponent(m[2]), input, keyOf(request));
    sendJson(response, r.status, { ...r.body, replayed: r.replayed }, requestId); return true;
  }
  m = /^\/api\/v1\/learning\/occurrences\/([^/]+)\/award\/([^/]+)$/.exec(p);
  if (m) {
    if (method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
    const input = parse(z.object({ tier: z.enum(["low", "standard", "high"]) }).strict(), await readJson(request));
    const r = await svc.awardLesson(pool, user, decodeURIComponent(m[1]), decodeURIComponent(m[2]), input, keyOf(request));
    sendJson(response, r.status, { ...r.body, replayed: r.replayed }, requestId); return true;
  }
  throw new HttpError(404, "NOT_FOUND", "Not found");
}
