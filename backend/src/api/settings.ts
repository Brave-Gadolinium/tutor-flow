import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import { z } from "zod";
import type { AuthUser } from "../auth/authorization.js";
import { HttpError } from "../http/httpError.js";
import { readJson, sendJson } from "../http/json.js";

const defaults = { reminderMinutes: 10, reminderMode: "banner-and-browser", timeFormat: "24h" } as const;
const schema = z.object({
  reminderMinutes: z.number().int().min(1).max(60),
  reminderMode: z.enum(["banner-and-browser", "banner", "browser"]),
  timeFormat: z.enum(["24h", "12h"]),
}).strict();
type Settings = z.infer<typeof schema>;
type Row = { reminder_minutes: number; reminder_mode: Settings["reminderMode"]; time_format: Settings["timeFormat"]; updated_at: string };
function dto(row: Row) {
  return { reminderMinutes: row.reminder_minutes, reminderMode: row.reminder_mode, timeFormat: row.time_format, updatedAt: row.updated_at };
}

/** GET/PUT /api/v1/me/settings: только собственные настройки из сессии, без userId в запросе. */
export async function handleSettingsRequest(request: IncomingMessage, response: ServerResponse, pool: pg.Pool, user: AuthUser | null, requestId: string): Promise<boolean> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  if (url.pathname !== "/api/v1/me/settings") return false;
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
  if (request.method === "GET") {
    const result = await pool.query<Row>("SELECT reminder_minutes, reminder_mode, time_format, updated_at FROM user_settings WHERE user_id = $1", [user.id]);
    const row = result.rows[0];
    sendJson(response, 200, { settings: row ? dto(row) : { ...defaults, updatedAt: null }, persisted: Boolean(row) }, requestId);
    return true;
  }
  if (request.method !== "PUT") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
  const parsed = schema.safeParse(await readJson(request));
  if (!parsed.success) throw new HttpError(400, "VALIDATION_ERROR", "Настройки: минуты 1–60, допустимые режим напоминаний и формат времени");
  const value = parsed.data;
  const result = await pool.query<Row>(
    `INSERT INTO user_settings (user_id, reminder_minutes, reminder_mode, time_format, updated_at)
     VALUES ($1,$2,$3,$4,now())
     ON CONFLICT (user_id) DO UPDATE SET reminder_minutes=EXCLUDED.reminder_minutes,
       reminder_mode=EXCLUDED.reminder_mode, time_format=EXCLUDED.time_format, updated_at=now()
     RETURNING reminder_minutes, reminder_mode, time_format, updated_at`,
    [user.id, value.reminderMinutes, value.reminderMode, value.timeFormat],
  );
  sendJson(response, 200, { settings: dto(result.rows[0]), persisted: true }, requestId);
  return true;
}
