import type { AppConfig } from "../config.js";

const COOKIE_NAME = "tf_session";
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export function readSessionCookie(header: string | undefined): string | null {
  if (!header) return null;
  const pair = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE_NAME}=`));
  return pair ? decodeURIComponent(pair.slice(COOKIE_NAME.length + 1)) || null : null;
}

export function serializeSessionCookie(raw: string, config: AppConfig): string {
  const secure = config.nodeEnv === "production" ? "; Secure" : "";
  return `${COOKIE_NAME}=${encodeURIComponent(raw)}; Max-Age=${MAX_AGE_SECONDS}; Path=/; HttpOnly; SameSite=Lax${secure}`;
}

export function serializeExpiredSessionCookie(config: AppConfig): string {
  const secure = config.nodeEnv === "production" ? "; Secure" : "";
  return `${COOKIE_NAME}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secure}`;
}
