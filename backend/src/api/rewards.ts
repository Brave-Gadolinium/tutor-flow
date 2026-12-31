import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import { z } from "zod";
import type { AuthUser } from "../auth/authorization.js";
import { HttpError } from "../auth/api.js";
import { readJson, sendJson } from "../http/json.js";
import { withTransaction } from "../db/pool.js";
import { awardReward, normalizeIdempotencyKey } from "../domain/rewards.js";

const rewardSchema = z.object({
  amount: z.number().int().positive().max(100_000),
  kind: z.enum(["lesson", "homework", "bonus", "reversal"]),
  source: z.string().trim().min(1).max(120),
});

export async function handleRewardRequest(
  request: IncomingMessage,
  response: ServerResponse,
  pool: pg.Pool,
  user: AuthUser | null,
  requestId: string,
): Promise<boolean> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  const match = url.pathname.match(/^\/api\/v1\/students\/([^/]+)\/rewards$/);
  if (!match) return false;
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
  if (user.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Teacher access required");
  if (request.method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");

  const parsed = rewardSchema.safeParse(await readJson(request));
  if (!parsed.success) throw new HttpError(400, "VALIDATION_ERROR", parsed.error.issues.map((issue) => issue.message).join("; "));
  let idempotencyKey: string;
  try {
    idempotencyKey = normalizeIdempotencyKey(request.headers["x-idempotency-key"]?.toString());
  } catch (error) {
    throw new HttpError(400, "INVALID_IDEMPOTENCY_KEY", error instanceof Error ? error.message : "Invalid idempotency key");
  }

  try {
    const result = await withTransaction(pool, (client) =>
      awardReward(client, {
        teacherId: user.id,
        studentId: match[1],
        ...parsed.data,
        idempotencyKey,
        requestId,
      }),
    );
    sendJson(response, result.replayed ? 200 : 201, result, requestId);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "STUDENT_NOT_FOUND") {
      throw new HttpError(404, "NOT_FOUND", "Student not found");
    }
    throw error;
  }
  return true;
}
