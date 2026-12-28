import type pg from "pg";
import { z } from "zod";
import { readConfig } from "../config.js";
import { hashPassword } from "../auth/password.js";
import { HttpError } from "../http/httpError.js";
import { createPool } from "../db/pool.js";

const bootstrapSchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  password: z.string().min(12).max(200),
});

/**
 * Единственный способ создать преподавателя без приглашения — доверенный запуск
 * администратора/владельца стенда. Роль задаётся кодом, не принимается из HTTP.
 */
export async function bootstrapTeacher(pool: pg.Pool, input: { email: string; password: string }) {
  const parsed = bootstrapSchema.safeParse(input);
  if (!parsed.success) {
    throw new HttpError(400, "VALIDATION_ERROR", parsed.error.issues.map((issue) => issue.message).join("; "));
  }
  const existing = await pool.query("SELECT 1 FROM users WHERE email = $1", [parsed.data.email]);
  if (existing.rowCount) throw new HttpError(409, "EMAIL_IN_USE", "An account with this email already exists");
  const result = await pool.query<{ id: string; email: string; role: string }>(
    `INSERT INTO users (email, password_hash, role, email_confirmed)
     VALUES ($1, $2, 'teacher', true)
     RETURNING id, email, role`,
    [parsed.data.email, await hashPassword(parsed.data.password)],
  );
  return result.rows[0];
}

if (process.argv[1]?.endsWith("bootstrapTeacher.ts") || process.argv[1]?.endsWith("bootstrapTeacher.js")) {
  const email = process.env.BOOTSTRAP_TEACHER_EMAIL;
  const password = process.env.BOOTSTRAP_TEACHER_PASSWORD;
  if (!email || !password) {
    console.error("Set BOOTSTRAP_TEACHER_EMAIL and BOOTSTRAP_TEACHER_PASSWORD in the trusted process environment.");
    process.exit(1);
  }
  const pool = createPool(readConfig());
  try {
    const user = await bootstrapTeacher(pool, { email, password });
    console.log(`Teacher account created: ${user.email} (${user.id})`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Failed to create teacher");
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
