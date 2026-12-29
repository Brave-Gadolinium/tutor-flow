import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import type { AuthUser } from "../auth/authorization.js";
import { HttpError } from "../http/httpError.js";
import { readJson, sendJson } from "../http/json.js";
import * as svc from "../questionBank/service.js";

const PREFIX = "/api/v1/question-bank";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /api/v1/question-bank — личный банк вопросов преподавателя (Stage 57).
 * Только teacher; банк строго собственный (teacher_id = user.id). DELETE не предусмотрен.
 */
export async function handleQuestionBankRequest(
  request: IncomingMessage,
  response: ServerResponse,
  pool: pg.Pool,
  user: AuthUser | null,
  requestId: string,
): Promise<boolean> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  const p = url.pathname;
  if (p !== PREFIX && !p.startsWith(`${PREFIX}/`)) return false;
  const method = request.method ?? "GET";
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
  if (user.role !== "teacher") throw new HttpError(403, "FORBIDDEN", "Teacher access required");

  const rest = p.slice(PREFIX.length);
  if (rest === "" || rest === "/") {
    if (method === "GET") {
      const query = url.searchParams.has("query") ? url.searchParams.get("query") ?? "" : undefined;
      sendJson(response, 200, await svc.listBankQuestions(pool, user.id, query), requestId);
      return true;
    }
    if (method === "POST") {
      const created = await svc.createBankQuestion(pool, user.id, await readJson(request));
      sendJson(response, 201, { question: created }, requestId);
      return true;
    }
    throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
  }
  const m = /^\/([^/]+)$/.exec(rest);
  if (!m) throw new HttpError(404, "NOT_FOUND", "Not found");
  const rawId = decodeURIComponent(m[1]);
  if (!UUID.test(rawId)) throw new HttpError(404, "NOT_FOUND", "Not found");
  const id = rawId.toLowerCase();
  if (method === "GET") {
    sendJson(response, 200, { question: await svc.getBankQuestion(pool, user.id, id) }, requestId);
    return true;
  }
  if (method === "PUT") {
    const updated = await svc.updateBankQuestion(pool, user.id, id, await readJson(request));
    sendJson(response, 200, { question: updated }, requestId);
    return true;
  }
  // DELETE намеренно не реализован: удаление вопроса из банка — отдельное продуктовое решение.
  throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
}
