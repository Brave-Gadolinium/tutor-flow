import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { readJson, sendJson } from "../http/json.js";
import { hashPassword, verifyPassword } from "./password.js";
import { createSessionToken, hashSessionToken } from "./session.js";
import { readSessionCookie, serializeExpiredSessionCookie, serializeSessionCookie } from "./cookies.js";
import { consumeRateLimit } from "./rateLimit.js";
import type { AuthUser, Role } from "./authorization.js";
import { HttpError } from "../http/httpError.js";
import { withTransaction } from "../db/pool.js";

export { HttpError } from "../http/httpError.js";

const credentialsSchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  password: z.string().min(12).max(200),
});

const confirmEmailSchema = z.object({ token: z.string().min(32).max(256) });
const resetPasswordSchema = confirmEmailSchema.extend({ password: z.string().min(12).max(200) });
const acceptInviteSchema = z.object({
  token: z.string().min(32).max(256),
  password: z.string().min(12).max(200),
});

function clientKey(request: IncomingMessage, path: string): string {
  return `${request.headers["x-forwarded-for"] ?? request.socket.remoteAddress ?? "unknown"}:${path}`;
}

function bodyError(result: { success: boolean; error?: { issues: Array<{ message: string }> } }): never {
  if (result.success) throw new Error("unreachable");
  throw new HttpError(400, "VALIDATION_ERROR", result.error?.issues.map((issue) => issue.message).join("; ") ?? "Invalid request");
}

function publicUser(row: { id: string; email: string; role: Role; email_confirmed: boolean }) {
  return { id: row.id, email: row.email, role: row.role, emailConfirmed: row.email_confirmed };
}

type Queryable = Pick<pg.Pool, "query">;

async function createSession(pool: Queryable, userId: string, response: ServerResponse, config: AppConfig): Promise<void> {
  const token = createSessionToken();
  await pool.query(
    `INSERT INTO sessions (user_id, token_hash, expires_at)
     VALUES ($1, $2, now() + interval '30 days')`,
    [userId, token.hash],
  );
  response.setHeader("set-cookie", serializeSessionCookie(token.raw, config));
}

export async function getAuthenticatedUser(pool: pg.Pool, cookieHeader: string | undefined): Promise<AuthUser | null> {
  const rawToken = readSessionCookie(cookieHeader);
  if (!rawToken) return null;
  const result = await pool.query<{ id: string; role: Role }>(
    `SELECT users.id, users.role
     FROM sessions JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = $1
       AND sessions.revoked_at IS NULL
       AND sessions.expires_at > now()`,
    [hashSessionToken(rawToken)],
  );
  return result.rows[0] ?? null;
}

function requireUser(user: AuthUser | null): AuthUser {
  if (!user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
  return user;
}

export async function handleAuthRequest(
  request: IncomingMessage,
  response: ServerResponse,
  pool: pg.Pool,
  config: AppConfig,
  requestId: string,
): Promise<boolean> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  if (!url.pathname.startsWith("/api/v1/auth/")) return false;
  const path = url.pathname.slice("/api/v1/auth/".length);

  if (request.method === "GET" && path === "me") {
    const user = requireUser(await getAuthenticatedUser(pool, request.headers.cookie));
    const result = await pool.query("SELECT id, email, role, email_confirmed FROM users WHERE id = $1", [user.id]);
    sendJson(response, 200, { user: publicUser(result.rows[0]) }, requestId);
    return true;
  }

  if (request.method !== "POST") return false;
  if (["login", "accept-invite", "request-password-reset", "register"].includes(path) && !consumeRateLimit(clientKey(request, path))) {
    throw new HttpError(429, "RATE_LIMITED", "Too many attempts, try again later");
  }

  if (path === "register") {
    // Публичной самостоятельной регистрации нет: роль никогда не принимается из тела запроса.
    throw new HttpError(403, "REGISTRATION_DISABLED", "Public registration is disabled; use an invitation from a teacher");
  }

  if (path === "accept-invite") {
    const parsed = acceptInviteSchema.safeParse(await readJson(request));
    if (!parsed.success) bodyError(parsed);
    try {
      const accepted = await withTransaction(pool, async (client) => {
        const inviteResult = await client.query<{ id: string; teacher_id: string; student_id: string; email: string }>(
          `SELECT id, teacher_id, student_id, email
           FROM student_invitations
           WHERE token_hash = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
           FOR UPDATE`,
          [hashSessionToken(parsed.data.token)],
        );
        const invite = inviteResult.rows[0];
        if (!invite) throw new HttpError(400, "INVALID_INVITE", "Invitation token is invalid or expired");
        const profileResult = await client.query<{ user_id: string | null }>(
          "SELECT user_id FROM student_profiles WHERE id = $1 FOR UPDATE",
          [invite.student_id],
        );
        if (!profileResult.rows[0]) throw new HttpError(400, "INVALID_INVITE", "Invitation token is invalid or expired");
        if (profileResult.rows[0].user_id) throw new HttpError(409, "INVITATION_ALREADY_USED", "Student account is already linked");
        const existingUser = await client.query("SELECT 1 FROM users WHERE email = $1", [invite.email]);
        if (existingUser.rowCount) throw new HttpError(409, "EMAIL_IN_USE", "An account with this email already exists");
        const inserted = await client.query<{ id: string; email: string; role: Role; email_confirmed: boolean }>(
          `INSERT INTO users (email, password_hash, role, email_confirmed)
           VALUES ($1, $2, 'student', true)
           RETURNING id, email, role, email_confirmed`,
          [invite.email, await hashPassword(parsed.data.password)],
        );
        const user = inserted.rows[0];
        await client.query("UPDATE student_profiles SET user_id = $1, updated_at = now() WHERE id = $2", [user.id, invite.student_id]);
        await client.query("UPDATE student_invitations SET accepted_at = now() WHERE id = $1", [invite.id]);
        await client.query(
          "UPDATE student_invitations SET revoked_at = now() WHERE student_id = $1 AND id <> $2 AND accepted_at IS NULL AND revoked_at IS NULL",
          [invite.student_id, invite.id],
        );
        await createSession(client, user.id, response, config);
        return user;
      });
      sendJson(response, 200, { user: publicUser(accepted) }, requestId);
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        throw new HttpError(409, "EMAIL_IN_USE", "An account with this email already exists");
      }
      throw error;
    }
    return true;
  }

  if (path === "login") {
    const parsed = credentialsSchema.safeParse(await readJson(request));
    if (!parsed.success) bodyError(parsed);
    const result = await pool.query<{ id: string; email: string; role: Role; email_confirmed: boolean; password_hash: string }>(
      "SELECT id, email, role, email_confirmed, password_hash FROM users WHERE email = $1",
      [parsed.data.email],
    );
    const user = result.rows[0];
    if (!user || !(await verifyPassword(parsed.data.password, user.password_hash))) {
      throw new HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }
    if (!user.email_confirmed) throw new HttpError(403, "EMAIL_NOT_CONFIRMED", "Confirm your email before signing in");
    await createSession(pool, user.id, response, config);
    sendJson(response, 200, { user: publicUser(user) }, requestId);
    return true;
  }

  if (path === "logout") {
    const rawToken = readSessionCookie(request.headers.cookie);
    if (rawToken) await pool.query("UPDATE sessions SET revoked_at = now() WHERE token_hash = $1", [hashSessionToken(rawToken)]);
    response.setHeader("set-cookie", serializeExpiredSessionCookie(config));
    sendJson(response, 204, null, requestId);
    return true;
  }

  if (path === "refresh") {
    const user = requireUser(await getAuthenticatedUser(pool, request.headers.cookie));
    const rawToken = readSessionCookie(request.headers.cookie);
    if (!rawToken) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
    await pool.query("UPDATE sessions SET expires_at = now() + interval '30 days' WHERE user_id = $1 AND token_hash = $2", [
      user.id,
      hashSessionToken(rawToken),
    ]);
    response.setHeader("set-cookie", serializeSessionCookie(rawToken, config));
    sendJson(response, 200, { ok: true }, requestId);
    return true;
  }

  if (path === "confirm-email") {
    const parsed = confirmEmailSchema.safeParse(await readJson(request));
    if (!parsed.success) bodyError(parsed);
    const result = await pool.query<{ user_id: string }>(
      `UPDATE email_confirmation_tokens SET used_at = now()
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
       RETURNING user_id`,
      [hashSessionToken(parsed.data.token)],
    );
    if (!result.rows[0]) throw new HttpError(400, "INVALID_CONFIRMATION_TOKEN", "Confirmation token is invalid or expired");
    await pool.query("UPDATE users SET email_confirmed = true, updated_at = now() WHERE id = $1", [result.rows[0].user_id]);
    sendJson(response, 200, { ok: true }, requestId);
    return true;
  }

  if (path === "request-password-reset") {
    const parsed = z.object({ email: credentialsSchema.shape.email }).safeParse(await readJson(request));
    if (!parsed.success) bodyError(parsed);
    const result = await pool.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [parsed.data.email]);
    if (result.rows[0]) {
      const token = createSessionToken();
      await pool.query(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, now() + interval '1 hour')`,
        [result.rows[0].id, token.hash],
      );
    }
    sendJson(response, 202, { ok: true }, requestId);
    return true;
  }

  if (path === "reset-password") {
    const parsed = resetPasswordSchema.safeParse(await readJson(request));
    if (!parsed.success) bodyError(parsed);
    const result = await pool.query<{ user_id: string }>(
      `UPDATE password_reset_tokens SET used_at = now()
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
       RETURNING user_id`,
      [hashSessionToken(parsed.data.token)],
    );
    if (!result.rows[0]) throw new HttpError(400, "INVALID_RESET_TOKEN", "Reset token is invalid or expired");
    await pool.query("UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2", [
      await hashPassword(parsed.data.password),
      result.rows[0].user_id,
    ]);
    await pool.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1", [result.rows[0].user_id]);
    sendJson(response, 200, { ok: true }, requestId);
    return true;
  }

  throw new HttpError(404, "NOT_FOUND", "Auth route not found");
}
