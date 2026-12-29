import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import { z } from "zod";
import type { AuthUser } from "../auth/authorization.js";
import { HttpError } from "../http/httpError.js";
import { sendJson } from "../http/json.js";
import { getAnalytics, getOverview, type Granularity } from "../analytics/service.js";
import { addDays, isValidDate, isValidTimezone } from "../schedule/time.js";

function teacherOnly(user: AuthUser | null): AuthUser {
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
  if (user.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Teacher access required");
  return user;
}
function timezoneOf(url: URL): string {
  const timezone = url.searchParams.get("tz") ?? "Europe/Moscow";
  if (!isValidTimezone(timezone)) throw new HttpError(400, "VALIDATION_ERROR", "Неизвестный часовой пояс tz");
  return timezone;
}
const granularitySchema = z.enum(["day", "week", "month"]);
const uuid = z.string().uuid();

export async function handleAnalyticsRequest(request: IncomingMessage, response: ServerResponse, pool: pg.Pool, user: AuthUser | null, requestId: string): Promise<boolean> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  const isOverview = url.pathname === "/api/v1/overview";
  const isAnalytics = url.pathname === "/api/v1/analytics";
  if (!isOverview && !isAnalytics) return false;
  const teacher = teacherOnly(user);
  if (request.method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Метод не поддерживается");
  const timezone = timezoneOf(url);
  if (isOverview) {
    sendJson(response, 200, { overview: await getOverview(pool, teacher.id, timezone) }, requestId);
    return true;
  }
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  if (!isValidDate(from) || !isValidDate(to)) throw new HttpError(400, "VALIDATION_ERROR", "Укажите даты from и to в формате YYYY-MM-DD");
  if (from > to) throw new HttpError(400, "VALIDATION_ERROR", "Дата начала периода позже даты окончания");
  // Ограничение не даёт одному запросу построить неограниченное число дневных корзин.
  let days = 0;
  for (let cursor = from; cursor <= to && days <= 1100; cursor = addDays(cursor, 1)) days += 1;
  if (days > 1100) throw new HttpError(400, "VALIDATION_ERROR", "Период аналитики не может превышать 1100 дней");
  const granularity = granularitySchema.safeParse(url.searchParams.get("granularity") ?? "month");
  if (!granularity.success) throw new HttpError(400, "VALIDATION_ERROR", "granularity: допустимо day, week или month");
  const rawStudents = url.searchParams.get("studentId")?.split(",").map((value) => value.trim()).filter(Boolean) ?? [];
  const parsedStudents = rawStudents.map((value) => uuid.safeParse(value));
  if (parsedStudents.some((item) => !item.success)) throw new HttpError(400, "VALIDATION_ERROR", "studentId должен быть UUID");
  const studentIds = [...new Set(parsedStudents.map((item) => item.success ? item.data : ""))].filter(Boolean);
  const analytics = await getAnalytics(pool, teacher.id, { from, to, timezone, granularity: granularity.data as Granularity, studentIds });
  sendJson(response, 200, { analytics }, requestId);
  return true;
}
