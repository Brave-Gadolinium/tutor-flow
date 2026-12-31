export function buildSecurityHeaders(nodeEnv: "development" | "test" | "production"): Record<string, string> {
  return {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "content-security-policy": "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    ...(nodeEnv === "production" ? { "strict-transport-security": "max-age=31536000; includeSubDomains" } : {}),
  };
}
