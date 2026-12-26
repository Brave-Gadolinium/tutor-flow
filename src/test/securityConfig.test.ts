import { describe, expect, it } from "vitest";
import { readConfig } from "../../backend/src/config";
import { serializeSessionCookie } from "../../backend/src/auth/cookies";
import { buildSecurityHeaders } from "../../backend/src/security/headers";

describe("security configuration", () => {
  it("refuses to start production without a database URL", () => {
    expect(() => readConfig({ NODE_ENV: "production" })).toThrow("DATABASE_URL");
  });

  it("parses an explicit CORS allowlist and marks production cookies Secure", () => {
    const config = readConfig({ NODE_ENV: "production", DATABASE_URL: "postgres://db", CORS_ORIGINS: "https://app.example, https://admin.example" });

    expect(config.corsOrigins).toEqual(["https://app.example", "https://admin.example"]);
    expect(serializeSessionCookie("raw-token", config)).toContain("Secure");
    expect(serializeSessionCookie("raw-token", config)).toContain("HttpOnly");
  });

  it("builds strict production security headers", () => {
    expect(buildSecurityHeaders("production")).toMatchObject({
      "strict-transport-security": "max-age=31536000; includeSubDomains",
      "content-security-policy": expect.stringContaining("default-src 'self'"),
    });
  });
});
