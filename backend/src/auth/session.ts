import { createHash, randomBytes } from "node:crypto";

export interface SessionToken {
  raw: string;
  hash: string;
}

export function hashSessionToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export function createSessionToken(): SessionToken {
  const raw = randomBytes(32).toString("hex");
  return { raw, hash: hashSessionToken(raw) };
}
