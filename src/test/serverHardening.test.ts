import { describe, expect, it } from "vitest";
import { readConfig } from "../../backend/src/config";
import { clientKey } from "../../backend/src/auth/api";
import { serializeSessionCookie, serializeExpiredSessionCookie } from "../../backend/src/auth/cookies";
import { createServer } from "../../backend/src/server";

describe("T15.4 server trust boundary", () => {
  it("ignores a spoofed X-Forwarded-For unless trusted proxies are configured", () => {
    const req = { socket: { remoteAddress: "10.0.0.7" }, headers: { "x-forwarded-for": "198.51.100.9, 10.0.0.2" } } as never;
    expect(clientKey(req, "login", 0)).toBe("10.0.0.7:login");
    expect(clientKey(req, "login", 1)).toBe("10.0.0.2:login");
    expect(clientKey(req, "login", 2)).toBe("198.51.100.9:login");
    const malformed = { socket: { remoteAddress: "10.0.0.7" }, headers: { "x-forwarded-for": "evil\n; drop" } } as never;
    expect(clientKey(malformed, "login", 1)).toBe("10.0.0.7:login");
  });
  it("rejects unsafe or incomplete production configuration", () => {
    expect(() => readConfig({ NODE_ENV: "production", DATABASE_URL: "postgres://db/x" })).toThrow(/CORS_ORIGINS/);
    expect(() => readConfig({ NODE_ENV: "production", DATABASE_URL: "postgres://db/x", CORS_ORIGINS: "http://app.example" })).toThrow(/https/);
    expect(() => readConfig({ CORS_ORIGINS: "http://localhost:5173", TRUST_PROXY_HOPS: "9" })).toThrow(/TRUST_PROXY_HOPS/);
    expect(() => readConfig({ CORS_ORIGINS: "http://localhost:5173", TRUST_PROXY_HOPS: "-1" })).toThrow(/TRUST_PROXY_HOPS/);
    const prod = readConfig({ NODE_ENV: "production", DATABASE_URL: "postgres://db/x", CORS_ORIGINS: "https://app.example", TRUST_PROXY_HOPS: "1" });
    expect(prod.trustProxyHops).toBe(1);
    expect(serializeSessionCookie("raw", prod)).toContain("; Secure");
    expect(serializeExpiredSessionCookie(prod)).toContain("; Secure");
  });
  it("emits API security headers and does not leak database failure details in production", async () => {
    const config = readConfig({ NODE_ENV: "production", DATABASE_URL: "postgres://db/x", CORS_ORIGINS: "https://app.example" });
    const pool = { query: async () => { throw new Error("password=hunter2 secret detail"); } } as never;
    const server = createServer({ config, pool });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address(); if (!address || typeof address === "string") throw new Error("no address");
      const base = `http://127.0.0.1:${address.port}`;
      const health = await fetch(`${base}/healthz`, { headers: { "x-request-id": "ok-id_1" } });
      expect(health.status).toBe(200); expect(health.headers.get("x-request-id")).toBe("ok-id_1");
      expect(health.headers.get("content-security-policy")).toContain("default-src 'none'");
      expect(health.headers.get("x-frame-options")).toBe("DENY");
      expect(health.headers.get("strict-transport-security")).toContain("max-age=");
      expect(health.headers.get("permissions-policy")).toContain("camera=()");
      const ready = await fetch(`${base}/readyz`, { headers: { "x-request-id": "bad/id with spaces" } });
      expect(ready.status).toBe(500); const body = await ready.text();
      expect(body).not.toContain("hunter2"); expect(body).toContain("Internal server error");
      expect(ready.headers.get("x-request-id")).not.toBe("bad/id with spaces");
      const cookie = serializeSessionCookie("raw", config);
      expect(cookie).toContain("HttpOnly"); expect(cookie).toContain("SameSite=Lax"); expect(cookie).toContain("Secure");
      expect(cookie).toContain("Path=/");
    } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
  });
});
