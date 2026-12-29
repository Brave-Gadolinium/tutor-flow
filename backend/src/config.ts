export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  port: number;
  databaseUrl: string;
  corsOrigins: string[];
  /** Число доверенных reverse proxy перед приложением. 0 — заголовок X-Forwarded-For игнорируется. */
  trustProxyHops: number;
}

function parsePort(value: string | undefined): number {
  if (!value) return 3001;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }
  return port;
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV === "production" ? "production" : env.NODE_ENV === "test" ? "test" : "development";
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl && nodeEnv === "production") {
    throw new Error("DATABASE_URL is required in production");
  }

  const corsOrigins = (env.CORS_ORIGINS ?? "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (nodeEnv === "production" && !env.CORS_ORIGINS?.trim()) {
    throw new Error("CORS_ORIGINS must be explicitly configured in production");
  }
  if (nodeEnv === "production" && corsOrigins.some((origin) => !origin.startsWith("https://"))) {
    throw new Error("CORS_ORIGINS must use https:// in production");
  }
  const proxyRaw = env.TRUST_PROXY_HOPS?.trim() || "0";
  if (!/^[0-5]$/.test(proxyRaw)) throw new Error("TRUST_PROXY_HOPS must be an integer between 0 and 5");
  return {
    nodeEnv,
    port: parsePort(env.PORT),
    databaseUrl: databaseUrl ?? "postgres://tutor:tutor@localhost:5432/tutor_flow",
    corsOrigins,
    trustProxyHops: Number(proxyRaw),
  };
}
