import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { readConfig, type AppConfig } from "./config.js";
import { createPool } from "./db/pool.js";
import { sendJson } from "./http/json.js";
import { getAuthenticatedUser, handleAuthRequest, HttpError } from "./auth/api.js";
import { handleStudentRequest } from "./api/students.js";
import { handleRewardRequest } from "./api/rewards.js";
import { logStructured } from "./observability/logger.js";
import { RequestMetrics } from "./observability/metrics.js";
import { buildSecurityHeaders } from "./security/headers.js";

export interface ServerDependencies {
  config?: AppConfig;
  pool?: pg.Pool;
}

function isApiRequest(request: IncomingMessage): boolean {
  return request.url?.startsWith("/api/") ?? false;
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  pool: pg.Pool,
  config: AppConfig,
  requestId: string,
  metrics: RequestMetrics,
): Promise<void> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  response.setHeader("x-request-id", requestId);
  for (const [header, value] of Object.entries(buildSecurityHeaders(config.nodeEnv))) {
    response.setHeader(header, value);
  }

  const origin = request.headers.origin;
  if (origin && config.corsOrigins.includes(origin)) {
    response.setHeader("access-control-allow-origin", origin);
    response.setHeader("access-control-allow-credentials", "true");
    response.setHeader("vary", "Origin");
  }
  if (request.method === "OPTIONS") {
    response.setHeader("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    response.setHeader("access-control-allow-headers", "content-type, x-idempotency-key");
    response.statusCode = 204;
    response.end();
    return;
  }

  if (request.method === "GET" && url.pathname === "/healthz") {
    sendJson(response, 200, { status: "ok", service: "tutor-flow-api" }, requestId);
    return;
  }

  if (request.method === "GET" && url.pathname === "/readyz") {
    await pool.query("SELECT 1");
    sendJson(response, 200, { status: "ready" }, requestId);
    return;
  }

  if (request.method === "GET" && url.pathname === "/metrics") {
    sendJson(response, 200, metrics.snapshot(), requestId);
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/v1/meta") {
    sendJson(response, 200, { apiVersion: "v1", environment: config.nodeEnv }, requestId);
    return;
  }

  if (await handleAuthRequest(request, response, pool, config, requestId)) return;
  if (await handleStudentRequest(
    request,
    response,
    pool,
    await getAuthenticatedUser(pool, request.headers.cookie),
    requestId,
  )) return;
  if (await handleRewardRequest(
    request,
    response,
    pool,
    await getAuthenticatedUser(pool, request.headers.cookie),
    requestId,
  )) return;

  if (isApiRequest(request)) {
    sendJson(response, 404, { error: { code: "NOT_FOUND", message: "Route not found" } }, requestId);
    return;
  }

  sendJson(response, 404, { error: { code: "NOT_FOUND", message: "Route not found" } }, requestId);
}

export function createServer(dependencies: ServerDependencies = {}) {
  const config = dependencies.config ?? readConfig();
  const pool = dependencies.pool ?? createPool(config);
  const metrics = new RequestMetrics();

  return createHttpServer((request, response) => {
    const requestId = request.headers["x-request-id"]?.toString() || randomUUID();
    const startedAt = Date.now();
    response.once("finish", () => {
      const route = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`).pathname;
      metrics.record({ method: request.method ?? "UNKNOWN", route, status: response.statusCode, durationMs: Date.now() - startedAt });
      logStructured({ level: response.statusCode >= 500 ? "error" : "info", event: "request.completed", requestId, method: request.method, route, status: response.statusCode, durationMs: Date.now() - startedAt });
    });
    void handleRequest(request, response, pool, config, requestId, metrics).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "Unexpected server error";
      const status = error instanceof HttpError ? error.status : 500;
      const code = error instanceof HttpError ? error.code : "INTERNAL_ERROR";
      sendJson(
        response,
        status,
        { error: { code, message: status === 500 && config.nodeEnv === "production" ? "Internal server error" : message } },
        requestId,
      );
    });
  });
}

if (process.argv[1]?.endsWith("server.ts") || process.argv[1]?.endsWith("server.js")) {
  const config = readConfig();
  const pool = createPool(config);
  const server = createServer({ config, pool });
  server.listen(config.port, () => console.log(`Tutor Flow API listening on ${config.port}`));
  const shutdown = () => {
    server.close(() => void pool.end());
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
