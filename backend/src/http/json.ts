import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError } from "./httpError.js";

const MAX_BODY_BYTES = 1_048_576;

export function sendJson<T>(response: ServerResponse, status: number, body: T, requestId?: string): void {
  const payload = JSON.stringify(body);
  response.statusCode = status;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("cache-control", "no-store");
  if (requestId) response.setHeader("x-request-id", requestId);
  response.end(payload);
}

export async function readJsonLimited(request: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > maxBytes) throw new HttpError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
    chunks.push(buffer);
  }
  if (total === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "INVALID_JSON", "Request body must be valid JSON");
  }
}

export async function readJson(request: IncomingMessage): Promise<unknown> { return readJsonLimited(request, MAX_BODY_BYTES); }
