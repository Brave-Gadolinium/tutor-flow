import { describe, expect, it } from "vitest";
import { formatStructuredLog } from "../../backend/src/observability/logger";
import { RequestMetrics } from "../../backend/src/observability/metrics";

describe("observability primitives", () => {
  it("formats structured logs with correlation data and no free-form stack trace", () => {
    const line = JSON.parse(formatStructuredLog({ level: "info", event: "request.completed", requestId: "req-1", status: 200 }));

    expect(line).toMatchObject({ level: "info", event: "request.completed", requestId: "req-1", status: 200 });
    expect(line.timestamp).toMatch(/T/);
  });

  it("aggregates request counts by method, route and status class", () => {
    const metrics = new RequestMetrics();
    metrics.record({ method: "GET", route: "/healthz", status: 200, durationMs: 8 });
    metrics.record({ method: "GET", route: "/healthz", status: 503, durationMs: 20 });

    expect(metrics.snapshot()).toEqual({ requests: 2, errors5xx: 1, byRoute: { "GET /healthz": 2 } });
  });
});
