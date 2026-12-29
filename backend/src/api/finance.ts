import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import { z } from "zod";
import type { AuthUser } from "../auth/authorization.js";
import { HttpError } from "../http/httpError.js";
import { readJson, sendJson } from "../http/json.js";
import { adjustCharge, correctPayment, closeStudentDebt, getStudentFinance, recordPayment } from "../finance/service.js";

const uuid = z.string().uuid();
const paidAt = z.string().datetime({ offset: true });
const note = z.string().trim().max(500).default("");
const paymentSchema = z.object({
  occurrenceId: z.string().min(1).max(200), studentId: uuid,
  amount: z.number().finite().positive().max(1_000_000_000), paidAt: paidAt.optional(), note,
}).strict();
const closeSchema = z.object({ studentId: uuid, paidAt: paidAt.optional(), note }).strict();
const correctionSchema = z.object({
  chargeId: uuid.optional(), amount: z.number().finite().positive().max(1_000_000_000).optional(), reason: z.string().trim().min(1).max(500),
}).strict();

const adjustmentSchema = z.object({ newAmount: z.number().finite().nonnegative().max(1_000_000_000), expectedAmountKopecks: z.number().int().nonnegative(), reason: z.string().trim().min(1).max(500) }).strict();

function teacherOnly(user: AuthUser | null): AuthUser {
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
  if (user.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Teacher access required");
  return user;
}
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, "VALIDATION_ERROR", parsed.error.issues.map((issue) => issue.message).join("; "));
  return parsed.data;
}
function key(request: IncomingMessage): string {
  const raw = request.headers["x-idempotency-key"];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string" || !value.trim() || value.length > 128 || value.trim() !== value) {
    throw new HttpError(400, "VALIDATION_ERROR", "x-idempotency-key is required and must be 1..128 characters");
  }
  return value;
}

export async function handleFinanceRequest(request: IncomingMessage, response: ServerResponse, pool: pg.Pool, user: AuthUser | null, requestId: string): Promise<boolean> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] !== "api" || parts[1] !== "v1" || parts[2] !== "finance") return false;
  // Ни один финансовый маршрут не доступен ученику или анонимному пользователю.
  const teacher = teacherOnly(user);
  if (request.method === "GET" && parts.length === 5 && parts[3] === "students" && uuid.safeParse(parts[4]).success) {
    sendJson(response, 200, { finance: await getStudentFinance(pool, teacher.id, parts[4]) }, requestId);
    return true;
  }
  if (request.method === "POST" && parts.length === 4 && parts[3] === "payments") {
    const input = parse(paymentSchema, await readJson(request));
    const result = await recordPayment(pool, teacher.id, input, key(request));
    sendJson(response, result.replayed ? 200 : result.status, result.body, requestId);
    return true;
  }
  if (request.method === "POST" && parts.length === 4 && parts[3] === "close-debt") {
    const input = parse(closeSchema, await readJson(request));
    const result = await closeStudentDebt(pool, teacher.id, input, key(request));
    sendJson(response, 200, result.body, requestId);
    return true;
  }
  if (request.method === "POST" && parts.length === 6 && parts[3] === "payments" && parts[5] === "corrections" && uuid.safeParse(parts[4]).success) {
    const input = parse(correctionSchema, await readJson(request));
    const result = await correctPayment(pool, teacher.id, parts[4], input, key(request));
    sendJson(response, result.replayed ? 200 : result.status, result.body, requestId);
    return true;
  }
  if (request.method === "POST" && parts.length === 6 && parts[3] === "charges" && parts[5] === "adjustments" && uuid.safeParse(parts[4]).success) {
    const input = parse(adjustmentSchema, await readJson(request));
    const result = await adjustCharge(pool, teacher.id, { chargeId: parts[4], ...input }, key(request));
    sendJson(response, result.replayed ? 200 : result.status, result.body, requestId);
    return true;
  }
  return false;
}
