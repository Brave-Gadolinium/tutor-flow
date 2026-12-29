import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import { z } from "zod";
import type { AuthUser } from "../auth/authorization.js";
import { HttpError } from "../http/httpError.js";
import { readJsonLimited, sendJson } from "../http/json.js";
import * as svc from "../bossShop/service.js";
function keyOf(req: IncomingMessage): string | null {
  const raw = req.headers["x-idempotency-key"];
  if (raw === undefined) return null;
  const k = Array.isArray(raw) ? raw[0] ?? "" : raw;
  if (!k.trim() || k.length > 128 || !/^[\x20-\x7E]+$/.test(k)) throw new HttpError(400, "VALIDATION_ERROR", "x-idempotency-key: до 128 ASCII-символов");
  return k;
}
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new HttpError(400, "VALIDATION_ERROR", r.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}
const uuid = z.string().uuid();
const keyName = z.string().regex(/^[a-z][a-z0-9_]{1,60}$/);
const itemCreate = z.object({ key: keyName, code: z.string().min(1).max(80).optional(), title: z.string().trim().min(1).max(200), description: z.string().max(2000).optional(),
  slot: z.enum(["avatar", "frame", "background", "badge", "accessory"]), priceCoins: z.number().int().min(0).max(1000000), isActive: z.boolean().optional(), icon: z.string().max(16).optional() }).strict();
const itemPatch = z.object({ expectedRevision: z.number().int().positive(), title: z.string().trim().min(1).max(200).optional(), description: z.string().max(2000).optional(),
  priceCoins: z.number().int().min(0).max(1000000).optional(), isActive: z.boolean().optional(), icon: z.string().max(16).optional() }).strict();
const attempt = z.object({ result: z.enum(["failed", "passed", "passed_with_bonus"]) }).strict();
/** T13: босс-попытки и игровой магазин. Ученик управляет только своим инвентарём, преподаватель — своим каталогом. */
export async function handleBossShopRequest(req: IncomingMessage, res: ServerResponse, pool: pg.Pool, user: AuthUser | null, requestId: string): Promise<boolean> {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const p = url.pathname, method = req.method ?? "GET";
  if (!p.startsWith("/api/v1/boss") && !p.startsWith("/api/v1/shop") && !p.startsWith("/api/v1/me/boss") && !p.startsWith("/api/v1/me/shop")) return false;
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
  const isStudentPath = p.startsWith("/api/v1/me/");
  if (isStudentPath && user.role !== "student") throw new HttpError(403, "FORBIDDEN", "Student access required");
  if (!isStudentPath && user.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Teacher access required");
  let m: RegExpExecArray | null;
  if (p === "/api/v1/me/boss") { if (method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); sendJson(res, 200, await svc.getMyBosses(pool, user), requestId); return true; }
  if (p === "/api/v1/me/shop") { if (method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); sendJson(res, 200, await svc.getMyShop(pool, user), requestId); return true; }
  m = /^\/api\/v1\/me\/shop\/items\/([^/]+)\/purchase$/.exec(p);
  if (m) { if (method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); const r = await svc.purchaseItem(pool, user, decodeURIComponent(m[1]), keyOf(req)); sendJson(res, r.replayed ? 200 : r.status, { ...r.body, replayed: r.replayed }, requestId); return true; }
  m = /^\/api\/v1\/me\/shop\/inventory\/([^/]+)\/(equip|unequip)$/.exec(p);
  if (m) { if (method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); sendJson(res, 200, await svc.setEquipped(pool, user, decodeURIComponent(m[1]), m[2] === "equip"), requestId); return true; }
  if (p === "/api/v1/shop/items") {
    if (method === "GET") { sendJson(res, 200, await svc.listShopItems(pool, user), requestId); return true; }
    if (method === "POST") { const r = await svc.createShopItem(pool, user, parse(itemCreate, await readJsonLimited(req)), keyOf(req)); sendJson(res, r.replayed ? 200 : r.status, { ...r.body, replayed: r.replayed }, requestId); return true; }
    throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
  }
  m = /^\/api\/v1\/shop\/items\/([^/]+)$/.exec(p);
  if (m) { if (method !== "PATCH") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); const r = await svc.updateShopItem(pool, user, decodeURIComponent(m[1]), parse(itemPatch, await readJsonLimited(req)), keyOf(req)); sendJson(res, r.replayed ? 200 : r.status, { ...r.body, replayed: r.replayed }, requestId); return true; }
  m = /^\/api\/v1\/boss\/students\/([^/]+)$/.exec(p);
  if (m) { if (method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); if (!uuid.safeParse(m[1]).success) throw new HttpError(400, "VALIDATION_ERROR", "studentId должен быть UUID"); sendJson(res, 200, await svc.listBossesTeacher(pool, user, m[1]), requestId); return true; }
  m = /^\/api\/v1\/boss\/students\/([^/]+)\/nodes\/([^/]+)$/.exec(p);
  if (m) { if (method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); if (!uuid.safeParse(m[1]).success || !uuid.safeParse(m[2]).success) throw new HttpError(400, "VALIDATION_ERROR", "Некорректный идентификатор"); sendJson(res, 200, await svc.getBossTeacher(pool, user, m[2], m[1]), requestId); return true; }
  m = /^\/api\/v1\/boss\/students\/([^/]+)\/nodes\/([^/]+)\/attempts$/.exec(p);
  if (m) { if (method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed"); if (!uuid.safeParse(m[1]).success || !uuid.safeParse(m[2]).success) throw new HttpError(400, "VALIDATION_ERROR", "Некорректный идентификатор"); const r = await svc.recordBossResult(pool, user, m[2], m[1], parse(attempt, await readJsonLimited(req)), keyOf(req)); sendJson(res, r.replayed ? 200 : r.status, { ...r.body, replayed: r.replayed }, requestId); return true; }
  throw new HttpError(404, "NOT_FOUND", "Boss shop route not found");
}
