export interface AppConfig {
  nodeEnv: "development" | "test" | "production";
  port: number;
  databaseUrl: string;
  corsOrigins: string[];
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

  return {
    nodeEnv,
    port: parsePort(env.PORT),
    databaseUrl: databaseUrl ?? "postgres://tutor:tutor@localhost:5432/tutor_flow",
    corsOrigins: (env.CORS_ORIGINS ?? "http://localhost:5173")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  };
}
