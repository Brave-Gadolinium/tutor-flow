import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import { z } from "zod";
import type { AuthUser } from "../auth/authorization.js";
import { HttpError } from "../http/httpError.js";
import { readJsonLimited, sendJson } from "../http/json.js";
import * as svc from "../homework/service.js";
import { readStoredFile, MAX_FILE_BYTES, MAX_FILES } from "../homework/storage.js";
function keyOf(req: IncomingMessage): string | null {
  const raw = req.headers["x-idempotency-key"];
  if (raw === undefined) return null;
  const k = Array.isArray(raw) ? raw[0] ?? "" : raw;
  if (!k.trim() || k.length > 128 || !/^[\x20-\x7E]+$/.test(k)) throw new HttpError(400, "VALIDATION_ERROR", "x-idempotency-key: до 128 ASCII-символов");
  return k;
}
function parse<T>(schema: z.ZodType<T>, value: unknown): T { const r = schema.safeParse(value); if (!r.success) throw new HttpError(400, "VALIDATION_ERROR", r.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ")); return r.data; }
const uuid = z.string().uuid();
const createSchema = z.object({ studentId: uuid, title: z.string().trim().min(1).max(300), description: z.string().max(5000).optional(), dueAt: z.string().datetime({ offset: true }).nullable().optional(), lessonOccurrenceId: uuid.nullable().optional(), courseNodeId: uuid.nullable().optional() }).strict();
const returnSchema = z.object({ comment: z.string().trim().max(2000), expectedRevision: z.number().int().nonnegative().optional() }).strict();
const reviewSchema = z.object({ tier: z.enum(["low", "standard", "high"]), comment: z.string().max(5000), expectedRevision: z.number().int().nonnegative() }).strict();
const submitSchema = z.object({ submissionText: z.string().max(20000).optional(), submissionUrl: z.string().max(2000).optional(), expectedRevision: z.number().int().nonnegative(), attachments: z.array(z.object({ name: z.string().min(1).max(255), mimeType: z.string().min(1).max(200), dataBase64: z.string().max(Math.ceil(MAX_FILE_BYTES / 3) * 4 + 8) }).strict()).max(MAX_FILES).optional() }).strict();
async function sendFile(res: ServerResponse, a: any) {
  const data = await readStoredFile(a.storage_key);
  const fallback = a.name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  res.statusCode = 200; res.setHeader("content-type", a.mime_type); res.setHeader("content-length", String(data.length)); res.setHeader("content-disposition", `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(a.name)}`); res.setHeader("x-content-type-options", "nosniff"); res.setHeader("cache-control", "private, no-store"); res.setHeader("x-file-sha256", a.sha256); res.end(data);
}
/** T11: назначение, ревизии сдач, проверка и авторизованная выдача вложений. */
export async function handleHomeworkRequest(req: IncomingMessage, res: ServerResponse, pool: pg.Pool, user: AuthUser | null, requestId: string): Promise<boolean> {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`); const p = url.pathname, method = req.method ?? "GET";
  if (!p.startsWith("/api/v1/homework/") && p !== "/api/v1/homework" && !p.startsWith("/api/v1/me/homework")) return false;
  if (user && user.role !== "teacher" && !(user.role === "student" && p.startsWith("/api/v1/me/homework"))) throw new HttpError(403, "FORBIDDEN", "Forbidden");
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
  let m: RegExpExecArray | null;
  const dlTeacher = /^\/api\/v1\/homework\/attachments\/([^/]+)\/download$/.exec(p); if (dlTeacher) { if (method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); await sendFile(res, await svc.getAttachment(pool, user, decodeURIComponent(dlTeacher[1]))); return true; }
  const dlStudent = /^\/api\/v1\/me\/homework\/attachments\/([^/]+)\/download$/.exec(p); if (dlStudent) { if (method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); await sendFile(res, await svc.getAttachment(pool, user, decodeURIComponent(dlStudent[1]))); return true; }

  if (p === "/api/v1/homework/assignments") {
    if (method === "GET") { const sid = url.searchParams.get("studentId"); if (sid && !uuid.safeParse(sid).success) throw new HttpError(400, "VALIDATION_ERROR", "studentId должен быть UUID"); sendJson(res, 200, await svc.listTeacher(pool, user, sid), requestId); return true; }
    if (method === "POST") { const input = parse(createSchema, await readJsonLimited(req)); const r = await svc.createAssignment(pool, user, input, keyOf(req)); sendJson(res, r.replayed ? 200 : r.status, { ...r.body, replayed: r.replayed }, requestId); return true; }
    throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
  }
  if (p === "/api/v1/me/homework") { if (method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); sendJson(res, 200, await svc.listStudent(pool, user), requestId); return true; }
  m = /^\/api\/v1\/homework\/assignments\/([^/]+)$/.exec(p); if (m) { if (method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); sendJson(res, 200, await svc.getTeacher(pool, user, decodeURIComponent(m[1])), requestId); return true; }
  m = /^\/api\/v1\/homework\/assignments\/([^/]+)\/return$/.exec(p); if (m) { if (method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); const input = parse(returnSchema, await readJsonLimited(req)); const r = await svc.returnHomework(pool, user, decodeURIComponent(m[1]), input, keyOf(req)); sendJson(res, r.replayed ? 200 : r.status, { ...r.body, replayed: r.replayed }, requestId); return true; }
  m = /^\/api\/v1\/homework\/assignments\/([^/]+)\/review$/.exec(p); if (m) { if (method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); const input = parse(reviewSchema, await readJsonLimited(req)); const r = await svc.reviewHomework(pool, user, decodeURIComponent(m[1]), input, keyOf(req)); sendJson(res, r.replayed ? 200 : r.status, { ...r.body, replayed: r.replayed }, requestId); return true; }
  m = /^\/api\/v1\/me\/homework\/([^/]+)$/.exec(p); if (m) { if (method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); sendJson(res, 200, await svc.getStudent(pool, user, decodeURIComponent(m[1])), requestId); return true; }
  m = /^\/api\/v1\/me\/homework\/([^/]+)\/submit$/.exec(p); if (m) { if (method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); const input = parse(submitSchema, await readJsonLimited(req, 24 * 1024 * 1024)); const r = await svc.submitHomework(pool, user, decodeURIComponent(m[1]), input, keyOf(req)); sendJson(res, r.replayed ? 200 : r.status, { ...r.body, replayed: r.replayed }, requestId); return true; }
  throw new HttpError(404, "NOT_FOUND", "Homework route not found");
}
