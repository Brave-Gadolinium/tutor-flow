import type pg from "pg";

export interface AuditActor {
  id: string;
  email?: string;
  role: string;
}

const ALLOWED_METADATA_KEYS = new Set(["method", "result", "revokedCurrent", "scope", "reason"]);

/**
 * Приватный журнал безопасности. Никогда не бросает наружу ошибку записи и
 * принимает только перечисленные скалярные поля метаданных — без токенов,
 * паролей, cookie и произвольных тел запросов.
 */
export async function recordAudit(db: Pick<pg.Pool, "query">, actor: AuditActor | null, action: string, requestId: string, extras: { targetType?: string; targetId?: string; metadata?: Record<string, string | number | boolean> } = {}): Promise<void> {
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(extras.metadata ?? {})) if (ALLOWED_METADATA_KEYS.has(key) && ["string", "number", "boolean"].includes(typeof value)) safe[key] = value;
  try {
    let email = actor?.email ?? null;
    if (actor && !email) {
      const owner = await db.query<{ email: string }>("SELECT email FROM users WHERE id = $1", [actor.id]);
      email = owner.rows[0]?.email ?? null;
    }
    await db.query(
      `INSERT INTO audit_events (actor_user_id, actor_email, actor_role, action, target_type, target_id, metadata, request_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)`,
      [actor?.id ?? null, email, actor?.role ?? null, action, extras.targetType ?? null, extras.targetId ?? null, JSON.stringify(safe), requestId.slice(0, 64)],
    );
  } catch (error) {
    // Доступность входа не должна зависеть от журнала, но факт сбоя виден оператору без секретов.
    console.error(`audit write failed: action=${action} error=${(error as { code?: string }).code ?? "unknown"}`);
  }
}

export async function listOwnAudit(pool: pg.Pool, user: AuditActor, rawLimit: string | null): Promise<{ events: Array<{ id: string; action: string; targetType: string | null; targetId: string | null; metadata: Record<string, unknown>; createdAt: string }> }> {
  const limit = rawLimit === null ? 50 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw Object.assign(new Error("limit must be an integer between 1 and 100"), { statusCode: 400 });
  }
  const result = await pool.query(
    `SELECT id, action, target_type AS "targetType", target_id AS "targetId", metadata, created_at AS "createdAt"
     FROM audit_events WHERE actor_user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`,
    [user.id, limit],
  );
  return { events: result.rows };
}
