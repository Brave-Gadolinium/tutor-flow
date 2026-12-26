import type pg from "pg";

export class RewardMutationError extends Error {
  constructor(readonly code: "INVALID_AMOUNT" | "STUDENT_NOT_FOUND", message: string) {
    super(message);
  }
}

export function normalizeIdempotencyKey(value: string | undefined): string {
  const normalized = value?.trim() ?? "";
  if (normalized.length < 8 || normalized.length > 128) {
    throw new Error("idempotency key must be between 8 and 128 characters");
  }
  return normalized;
}

export function assertValidRewardAmount(amount: number): void {
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("reward amount must be positive");
}

export interface AwardRewardInput {
  teacherId: string;
  studentId: string;
  amount: number;
  kind: "lesson" | "homework" | "bonus" | "reversal";
  source: string;
  idempotencyKey: string;
  requestId: string;
}

export interface AwardRewardResult {
  transactionId: string;
  balance: number;
  replayed: boolean;
}

export async function awardReward(client: Pick<pg.PoolClient, "query">, input: AwardRewardInput): Promise<AwardRewardResult> {
  assertValidRewardAmount(input.amount);
  const student = await client.query<{ id: string }>(
    "SELECT id FROM student_profiles WHERE id = $1 AND teacher_id = $2 AND is_active = true FOR UPDATE",
    [input.studentId, input.teacherId],
  );
  if (!student.rows[0]) throw new RewardMutationError("STUDENT_NOT_FOUND", "Student not found");

  const existing = await client.query<{ id: string; balance: number }>(
    `SELECT reward_transactions.id, student_wallets.balance
     FROM reward_transactions
     JOIN student_wallets ON student_wallets.student_id = reward_transactions.student_id
     WHERE reward_transactions.teacher_id = $1 AND reward_transactions.idempotency_key = $2`,
    [input.teacherId, input.idempotencyKey],
  );
  if (existing.rows[0]) {
    return { transactionId: existing.rows[0].id, balance: existing.rows[0].balance, replayed: true };
  }

  await client.query(
    `INSERT INTO student_wallets (student_id, balance)
     VALUES ($1, 0) ON CONFLICT (student_id) DO NOTHING`,
    [input.studentId],
  );
  const wallet = await client.query<{ balance: number }>(
    "SELECT balance FROM student_wallets WHERE student_id = $1 FOR UPDATE",
    [input.studentId],
  );
  const balance = (wallet.rows[0]?.balance ?? 0) + input.amount;
  const updated = await client.query(
    "UPDATE student_wallets SET balance = $1, updated_at = now() WHERE student_id = $2 RETURNING balance",
    [balance, input.studentId],
  );
  const transaction = await client.query<{ id: string }>(
    `INSERT INTO reward_transactions (teacher_id, student_id, idempotency_key, amount, kind, source)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [input.teacherId, input.studentId, input.idempotencyKey, input.amount, input.kind, input.source],
  );
  await client.query(
    `INSERT INTO audit_logs (actor_user_id, action, resource_type, resource_id, request_id, metadata)
     VALUES ($1, 'reward.awarded', 'reward_transaction', $2, $3, $4::jsonb)`,
    [input.teacherId, transaction.rows[0].id, input.requestId, JSON.stringify({ amount: input.amount, studentId: input.studentId })],
  );
  return { transactionId: transaction.rows[0].id, balance: Number(updated.rows[0].balance), replayed: false };
}
