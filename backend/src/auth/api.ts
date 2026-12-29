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
import { deliverPasswordReset } from "./mail.js";
import { listOwnAudit, recordAudit } from "../audit/service.js";

export { HttpError } from "../http/httpError.js";

const credentialsSchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  password: z.string().min(12).max(200),
});

const confirmEmailSchema = z.object({ token: z.string().min(32).max(256) });
const resetPasswordSchema = confirmEmailSchema.extend({ password: z.string().min(12).max(200) });
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(12).max(200),
}).strict();
const acceptInviteSchema = z.object({
  token: z.string().min(32).max(256),
  password: z.string().min(12).max(200),
});

export function clientKey(request: IncomingMessage, path: string, trustProxyHops = 0): string {
  let address = request.socket.remoteAddress ?? "unknown";
  if (trustProxyHops > 0 && typeof request.headers["x-forwarded-for"] === "string") {
    // Берём адрес, добавленный доверенным ближайшим прокси, а не левую часть,
    // которую клиент может подделать. Справа находятся наши прокси.
    const parts = request.headers["x-forwarded-for"].split(",").map((s) => s.trim()).filter(Boolean);
    const candidate = parts[Math.max(0, parts.length - trustProxyHops)];
    if (candidate && /^[0-9a-fA-F:.]{2,64}$/.test(candidate)) address = candidate;
  }
  return `${address}:${path}`;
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

  if (request.method === "GET" && path === "me/audit") {
    const user = requireUser(await getAuthenticatedUser(pool, request.headers.cookie));
    const url = new URL(request.url ?? "/", "http://localhost");
    const rawLimit = url.searchParams.get("limit");
    const limit = rawLimit === null ? 50 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new HttpError(400, "VALIDATION_ERROR", "limit должен быть целым числом от 1 до 100");
    const audit = await listOwnAudit(pool, user, String(limit));
    sendJson(response, 200, audit, requestId);
    return true;
  }

  if (request.method === "GET" && path === "sessions") {
    const user = requireUser(await getAuthenticatedUser(pool, request.headers.cookie));
    const raw = readSessionCookie(request.headers.cookie);
    const result = await pool.query(
      `SELECT id, created_at, expires_at, (token_hash = $2) AS current
       FROM sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
       ORDER BY created_at DESC`,
      [user.id, raw ? hashSessionToken(raw) : ""],
    );
    sendJson(response, 200, { sessions: result.rows.map((row) => ({
      id: row.id, createdAt: row.created_at, expiresAt: row.expires_at, current: row.current,
    })) }, requestId);
    return true;
  }

  if (request.method !== "POST") return false;
  if (["login", "accept-invite", "request-password-reset", "reset-password", "change-password", "register"].includes(path) && !consumeRateLimit(clientKey(request, path, config.trustProxyHops))) {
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
      await recordAudit(pool, accepted, "account.invitation_accepted", requestId);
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
    await recordAudit(pool, user, "session.login", requestId, { metadata: { result: "ok" } });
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

  if (path === "change-password") {
    const user = requireUser(await getAuthenticatedUser(pool, request.headers.cookie));
    const parsed = changePasswordSchema.safeParse(await readJson(request));
    if (!parsed.success) bodyError(parsed);
    const raw = readSessionCookie(request.headers.cookie);
    if (!raw) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
    const result = await withTransaction(pool, async (client) => {
      const current = await client.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1 FOR UPDATE", [user.id]);
      if (!current.rows[0] || !(await verifyPassword(parsed.data.currentPassword, current.rows[0].password_hash))) {
        throw new HttpError(400, "INVALID_CURRENT_PASSWORD", "Current password is incorrect");
      }
      if (await verifyPassword(parsed.data.newPassword, current.rows[0].password_hash)) {
        throw new HttpError(400, "PASSWORD_REUSE", "New password must differ from the current password");
      }
      const updated = await client.query("UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2 RETURNING id", [await hashPassword(parsed.data.newPassword), user.id]);
      return updated.rows[0];
    });
    if (!result) throw new HttpError(401, "UNAUTHENTICATED", "Authentication required");
    // Оставляем только текущую сессию; все остальные входы требуют пароль заново.
    await pool.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND token_hash <> $2", [user.id, hashSessionToken(raw)]);
    await recordAudit(pool, user, "security.password_changed", requestId);
    sendJson(response, 200, { ok: true }, requestId);
    return true;
  }

  if (path === "logout-all") {
    const user = requireUser(await getAuthenticatedUser(pool, request.headers.cookie));
    await pool.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [user.id]);
    await recordAudit(pool, user, "session.all_revoked", requestId);
    response.setHeader("set-cookie", serializeExpiredSessionCookie(config));
    sendJson(response, 200, { ok: true }, requestId);
    return true;
  }

  if (path === "sessions/revoke") {
    const user = requireUser(await getAuthenticatedUser(pool, request.headers.cookie));
    const parsed = z.object({ sessionId: z.string().uuid() }).strict().safeParse(await readJson(request));
    if (!parsed.success) bodyError(parsed);
    const raw = readSessionCookie(request.headers.cookie);
    const result = await pool.query(
      "UPDATE sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING token_hash",
      [parsed.data.sessionId, user.id],
    );
    if (!result.rows[0]) throw new HttpError(404, "NOT_FOUND", "Session not found");
    if (raw && result.rows[0].token_hash === hashSessionToken(raw)) response.setHeader("set-cookie", serializeExpiredSessionCookie(config));
    await recordAudit(pool, user, "session.revoked", requestId, { targetType: "session", targetId: parsed.data.sessionId, metadata: { revokedCurrent: Boolean(raw && result.rows[0].token_hash === hashSessionToken(raw)) } });
    sendJson(response, 200, { ok: true }, requestId);
    return true;
  }

  if (path === "confirm-email") {
    const parsed = confirmEmailSchema.safeParse(await readJson(request));
    if (!parsed.success) bodyError(parsed);
    await withTransaction(pool, async (client) => {
      const result = await client.query<{ user_id: string }>(
        `SELECT user_id FROM email_confirmation_tokens WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() FOR UPDATE`,
        [hashSessionToken(parsed.data.token)],
      );
      if (!result.rows[0]) throw new HttpError(400, "INVALID_CONFIRMATION_TOKEN", "Confirmation token is invalid or expired");
      await client.query("UPDATE email_confirmation_tokens SET used_at = now() WHERE token_hash = $1", [hashSessionToken(parsed.data.token)]);
      await client.query("UPDATE users SET email_confirmed = true, updated_at = now() WHERE id = $1", [result.rows[0].user_id]);
    });
    sendJson(response, 200, { ok: true }, requestId);
    return true;
  }

  if (path === "request-password-reset") {
    const parsed = z.object({ email: credentialsSchema.shape.email }).safeParse(await readJson(request));
    if (!parsed.success) bodyError(parsed);
    const token = createSessionToken();
    const target = await withTransaction(pool, async (client) => {
      const result = await client.query<{ id: string }>("SELECT id FROM users WHERE email = $1 FOR UPDATE", [parsed.data.email]);
      if (!result.rows[0]) return null;
      // Новая ссылка отзывает все прежние активные; письма старше этого запроса бесполезны.
      await client.query("UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [result.rows[0].id]);
      await client.query(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, now() + interval '1 hour')`,
        [result.rows[0].id, token.hash],
      );
      return result.rows[0].id;
    });
    if (target) await deliverPasswordReset(parsed.data.email, token.raw);
    sendJson(response, 202, { ok: true }, requestId);
    return true;
  }

  if (path === "reset-password") {
    const parsed = resetPasswordSchema.safeParse(await readJson(request));
    if (!parsed.success) bodyError(parsed);
    const resetUser = await withTransaction(pool, async (client) => {
      const result = await client.query<{ user_id: string }>(
        `SELECT user_id FROM password_reset_tokens
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() FOR UPDATE`,
        [hashSessionToken(parsed.data.token)],
      );
      const row = result.rows[0];
      if (!row) throw new HttpError(400, "INVALID_RESET_TOKEN", "Reset token is invalid or expired");
      await client.query("UPDATE password_reset_tokens SET used_at = now() WHERE user_id = $1 AND used_at IS NULL", [row.user_id]);
      await client.query("UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2", [
        await hashPassword(parsed.data.password), row.user_id,
      ]);
      await client.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [row.user_id]);
      return client.query<{ id: string; email: string; role: Role }>("SELECT id, email, role FROM users WHERE id = $1", [row.user_id]).then((r) => r.rows[0] ?? null);
    });
    await recordAudit(pool, resetUser, "security.password_reset", requestId, { targetType: "user", targetId: resetUser?.id });
    response.setHeader("set-cookie", serializeExpiredSessionCookie(config));
    sendJson(response, 200, { ok: true }, requestId);
    return true;
  }

  throw new HttpError(404, "NOT_FOUND", "Auth route not found");
}
