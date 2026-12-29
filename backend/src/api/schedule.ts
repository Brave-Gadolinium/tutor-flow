import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import { z } from "zod";
import type { AuthUser } from "../auth/authorization.js";
import { HttpError } from "../http/httpError.js";
import { readJson, sendJson } from "../http/json.js";
import { createOneOff, createSeries, listStudentOccurrences, listTeacherOccurrences, updateOccurrence, updateSeries, terminateSeries, previewSeriesChange, listSeries, listPendingSelfEmployment } from "../schedule/service.js";
import { isValidDate, isValidTime, isValidTimezone, isWeekday } from "../schedule/time.js";

const uuid = z.string().uuid();
const title = z.string().trim().min(1).max(160);
const notes = z.string().max(10_000).default("");
const startsAt = z.string().datetime({ offset: true });
const durationMin = z.number().int().min(15).max(720);
const finalPrice = z.number().finite().min(0).max(1_000_000_000);
const status = z.enum(["scheduled", "completed", "cancelled"]);
const participants = z.array(z.object({ studentId: uuid, finalPrice: finalPrice.optional() }).strict()).min(1).max(100)
  .refine((list) => new Set(list.map((item) => item.studentId)).size === list.length, "Participants must be unique");
const oneOffSchema = z.object({ title, startsAt, durationMin, notes, status: status.default("scheduled"), participants, selfEmploymentRegistered: z.boolean().optional().default(false), courseNodeId: uuid.nullable().optional() }).strict();
const seriesSchema = z.object({
  title, weekday: z.number().int().min(0).max(6), startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "startTime must be HH:MM"),
  startDate: z.string().refine(isValidDate, "Invalid startDate"), endDate: z.string().refine(isValidDate, "Invalid endDate").nullable().optional().transform((value) => value ?? null),
  timezone: z.string().min(1).max(100).refine(isValidTimezone, "Unknown IANA timezone"), durationMin, notes,
  participantIds: z.array(uuid).min(1).max(100).refine((list) => new Set(list).size === list.length, "Participants must be unique"),
}).strict();
const patchSchema = z.object({ title, startsAt, durationMin, status, notes, participants, expectedVersion: z.number().int().min(1).max(1_000_000_000), selfEmploymentRegistered: z.boolean().optional(), courseNodeId: uuid.nullable().optional() }).strict();
const version = z.number().int().min(1).max(1_000_000_000);
const seriesUpdateSchema = seriesSchema.extend({ expectedVersion: version }).strict();
const terminateSchema = z.object({ expectedVersion: version, cancelMoved: z.boolean().optional().default(false) }).strict();
const seriesPreviewSchema = z.union([
  seriesSchema.extend({ action: z.literal("update"), expectedVersion: version }).strict(),
  z.object({ action: z.literal("terminate"), expectedVersion: version, cancelMoved: z.boolean().optional().default(false) }).strict(),
]);
function ensureOrder(input: { startDate: string; endDate: string | null }) {
  if (input.endDate && input.endDate < input.startDate) throw new HttpError(400, "VALIDATION_ERROR", "endDate must not be earlier than startDate");
}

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

function idempotencyKey(request: IncomingMessage): string {
  const raw = request.headers["x-idempotency-key"];
  const key = Array.isArray(raw) ? raw[0] : raw;
  if (typeof key !== "string" || !key.trim() || key.length > 128 || key.trim() !== key) {
    throw new HttpError(400, "VALIDATION_ERROR", "x-idempotency-key is required and must be 1..128 characters");
  }
  return key;
}

function range(url: URL): { from: Date; to: Date } {
  const fromRaw = url.searchParams.get("from"), toRaw = url.searchParams.get("to");
  const from = fromRaw ? new Date(fromRaw) : new Date(NaN), to = toRaw ? new Date(toRaw) : new Date(NaN);
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime())) throw new HttpError(400, "VALIDATION_ERROR", "from and to must be ISO instants with offset");
  if (to <= from) throw new HttpError(400, "VALIDATION_ERROR", "to must be later than from");
  if (to.getTime() - from.getTime() > 370 * 86_400_000) throw new HttpError(400, "VALIDATION_ERROR", "Range must not exceed 370 days");
  return { from, to };
}

export async function handleScheduleRequest(request: IncomingMessage, response: ServerResponse, pool: pg.Pool, user: AuthUser | null, requestId: string): Promise<boolean> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  const parts = url.pathname.split("/").filter(Boolean);
  if (url.pathname === "/api/v1/me/schedule" && request.method === "GET") {
    if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
    if (user.role !== "student") throw new HttpError(403, "FORBIDDEN", "Student access required");
    const { from, to } = range(url);
    sendJson(response, 200, { occurrences: await listStudentOccurrences(pool, user.id, from, to) }, requestId);
    return true;
  }
  if (parts[0] !== "api" || parts[1] !== "v1" || parts[2] !== "schedule") return false;
  const teacher = teacherOnly(user);
  if (request.method === "GET" && parts.length === 4 && parts[3] === "occurrences") {
    const { from, to } = range(url);
    const statusRaw = url.searchParams.get("status"), kindRaw = url.searchParams.get("kind"), studentRaw = url.searchParams.get("studentId");
    if (statusRaw && !["scheduled", "completed", "cancelled"].includes(statusRaw)) throw new HttpError(400, "VALIDATION_ERROR", "Invalid status filter");
    if (kindRaw && !["one-off", "series"].includes(kindRaw)) throw new HttpError(400, "VALIDATION_ERROR", "Invalid kind filter");
    if (studentRaw && !uuid.safeParse(studentRaw).success) throw new HttpError(400, "VALIDATION_ERROR", "Invalid studentId filter");
    const query = url.searchParams.get("q") ?? undefined;
    if (query !== undefined && query.length > 100) throw new HttpError(400, "VALIDATION_ERROR", "Search query is too long");
    const occurrences = await listTeacherOccurrences(pool, teacher.id, { from, to, status: statusRaw as "scheduled" | "completed" | "cancelled" | undefined, kind: kindRaw as "one-off" | "series" | undefined, studentId: studentRaw ?? undefined, query });
    sendJson(response, 200, { occurrences }, requestId);
    return true;
  }
  if (request.method === "POST" && parts.length === 4 && parts[3] === "one-off") {
    const input = parse(oneOffSchema, await readJson(request));
    const result = await createOneOff(pool, teacher.id, input, idempotencyKey(request));
    sendJson(response, result.replayed ? 200 : result.status, result.body, requestId);
    return true;
  }
  if (request.method === "POST" && parts.length === 4 && parts[3] === "series") {
    const input = parse(seriesSchema, await readJson(request));
    if (input.endDate && input.endDate < input.startDate) throw new HttpError(400, "VALIDATION_ERROR", "endDate must not be earlier than startDate");
    const result = await createSeries(pool, teacher.id, input, idempotencyKey(request));
    sendJson(response, result.replayed ? 200 : result.status, result.body, requestId);
    return true;
  }
  if (request.method === "GET" && parts.length === 5 && parts[3] === "self-employment" && parts[4] === "pending") {
    sendJson(response, 200, { lessons: await listPendingSelfEmployment(pool, teacher.id) }, requestId);
    return true;
  }
  if (request.method === "GET" && parts.length === 4 && parts[3] === "series") {
    sendJson(response, 200, { series: await listSeries(pool, teacher.id) }, requestId);
    return true;
  }
  if (request.method === "POST" && parts.length === 6 && parts[3] === "series" && parts[5] === "preview") {
    const input = parse(seriesPreviewSchema, await readJson(request));
    if (input.action === "update") ensureOrder(input);
    const preview = await previewSeriesChange(pool, teacher.id, decodeURIComponent(parts[4]), input as Parameters<typeof previewSeriesChange>[3]);
    sendJson(response, 200, { preview }, requestId);
    return true;
  }
  if (request.method === "PATCH" && parts.length === 5 && parts[3] === "series") {
    const input = parse(seriesUpdateSchema, await readJson(request));
    ensureOrder(input);
    const result = await updateSeries(pool, teacher.id, decodeURIComponent(parts[4]), input, idempotencyKey(request));
    sendJson(response, result.replayed ? 200 : result.status, result.body, requestId);
    return true;
  }
  if (request.method === "POST" && parts.length === 6 && parts[3] === "series" && parts[5] === "terminate") {
    const input = parse(terminateSchema, await readJson(request));
    const result = await terminateSeries(pool, teacher.id, decodeURIComponent(parts[4]), input, idempotencyKey(request));
    sendJson(response, result.replayed ? 200 : result.status, result.body, requestId);
    return true;
  }
  if (request.method === "PATCH" && parts.length === 5 && parts[3] === "occurrences") {
    const input = parse(patchSchema, await readJson(request));
    const id = decodeURIComponent(parts[4]);
    const result = await updateOccurrence(pool, teacher.id, id, input, idempotencyKey(request));
    sendJson(response, result.replayed ? 200 : result.status, result.body, requestId);
    return true;
  }
  throw new HttpError(404, "NOT_FOUND", "Schedule route not found");
}
