import {
  type LevelUpEvent,
  type RewardKind,
  type RewardSource,
  type RewardTier,
  type RewardTransaction,
  type StudentProfile,
} from "../../entities/learning/model";
import { db } from "../db/appDb";
import { createId } from "../lib/id";
import { levelForXp } from "./progressionService";

const REWARD_TIERS: RewardTier[] = ["low", "standard", "high"];

export interface AwardRewardInput {
  studentId: string;
  source: RewardSource;
  sourceId: string;
  tier: RewardTier;
  coins: number;
  xp: number;
  reason: string;
  createdBy: string;
}

export interface AwardRewardResult {
  coinTransactionId: string;
  xpTransactionId: string;
  balance: number;
  level: number;
}

async function findProfile(studentId: string): Promise<StudentProfile | undefined> {
  const direct = await db.studentProfiles.get(`profile_${studentId}`);
  if (direct) return direct;
  return db.studentProfiles.where("studentId").equals(studentId).first();
}

export function buildIdempotencyKey(
  source: RewardSource,
  sourceId: string,
  studentId: string,
  rewardKind: RewardKind,
): string {
  return `${source}|${sourceId}|${studentId}|${rewardKind}`;
}

function assertNonNegativeInteger(value: number, label: string) {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) {
    throw new Error(`${label}: сумма должна быть целым числом.`);
  }
  if (value < 0) throw new Error(`${label}: сумма не может быть отрицательной.`);
}

function validateAwardInput(input: AwardRewardInput) {
  if (!input || typeof input !== "object") throw new Error("Некорректные данные награды.");
  assertNonNegativeInteger(input.coins, "Монеты");
  assertNonNegativeInteger(input.xp, "XP");
  if (!REWARD_TIERS.includes(input.tier)) throw new Error("Неизвестный уровень награды.");
  if (!input.studentId) throw new Error("Не указан ученик.");
  if (!input.source || !input.sourceId) throw new Error("Не указан источник награды.");
  if (!input.reason || !input.reason.trim()) throw new Error("Укажите причину награды.");
  if (!input.createdBy || !input.createdBy.trim()) throw new Error("Не указан автор награды.");
}

/** Пересчитывает баланс и XP из ledger и обновляет профиль. Вызывать внутри транзакции. */
async function syncProfileFromLedger(studentId: string, now: string): Promise<StudentProfile> {
  const profile = await findProfile(studentId);
  if (!profile) throw new Error("Профиль ученика не найден.");
  const transactions = await db.rewardTransactions.where("studentId").equals(studentId).toArray();
  const coinsBalance = transactions
    .filter((tx) => tx.rewardKind === "coins")
    .reduce((sum, tx) => sum + tx.amount, 0);
  const totalXp = transactions
    .filter((tx) => tx.rewardKind === "xp")
    .reduce((sum, tx) => sum + tx.amount, 0);
  if (coinsBalance < 0) throw new Error("Баланс монет не может стать отрицательным.");
  if (totalXp < 0) throw new Error("XP не может стать отрицательным.");
  const level = levelForXp(totalXp);
  const next: StudentProfile = { ...profile, coinsBalance, xp: totalXp, level, updatedAt: now };
  await db.studentProfiles.put(next);
  return next;
}

async function findActiveByKey(idempotencyKey: string, rewardKind: RewardKind) {
  const candidates = await db.rewardTransactions
    .where("idempotencyKey")
    .equals(idempotencyKey)
    .toArray();
  const active = candidates.find(
    (tx) => tx.rewardKind === rewardKind && tx.reversalOfId === null,
  );
  if (!active) return null;
  // Проверяем, что активная транзакция не была сторнирована.
  const reversals = await db.rewardTransactions
    .where("reversalOfId")
    .equals(active.id)
    .toArray();
  if (reversals.length > 0) return null;
  return active;
}

/**
 * Ledger-first начисление. Создает до одной активной coin- и одной XP-транзакции на source event.
 * Повторный вызов с тем же ключом возвращает существующие идентификаторы и не меняет баланс.
 */
export async function awardReward(input: AwardRewardInput): Promise<AwardRewardResult> {
  validateAwardInput(input);
  return db.transaction(
    "rw",
    [db.studentProfiles, db.rewardTransactions, db.levelUpEvents],
    async () => {
      const profile = await findProfile(input.studentId);
      if (!profile) throw new Error("Ученик не найден.");
      const now = new Date().toISOString();
      const result: AwardRewardResult = {
        coinTransactionId: "",
        xpTransactionId: "",
        balance: profile.coinsBalance,
        level: profile.level,
      };
      const entries: Array<{ kind: RewardKind; amount: number }> = [
        { kind: "coins", amount: input.coins },
        { kind: "xp", amount: input.xp },
      ];
      for (const entry of entries) {
        const key = buildIdempotencyKey(
          input.source,
          input.sourceId,
          input.studentId,
          entry.kind,
        );
        let transaction = await findActiveByKey(key, entry.kind);
        if (!transaction) {
          transaction = {
            id: createId(),
            studentId: input.studentId,
            source: input.source,
            sourceId: input.sourceId,
            rewardKind: entry.kind,
            amount: entry.amount,
            tier: input.tier,
            reason: input.reason.trim(),
            reversalOfId: null,
            createdBy: input.createdBy,
            createdAt: now,
            idempotencyKey: key,
          };
          await db.rewardTransactions.add(transaction);
        }
        if (entry.kind === "coins") result.coinTransactionId = transaction.id;
        else result.xpTransactionId = transaction.id;
      }
      const nextProfile = await syncProfileFromLedger(input.studentId, now);
      result.balance = nextProfile.coinsBalance;
      result.level = nextProfile.level;

      const xpTx = await db.rewardTransactions.get(result.xpTransactionId);
      if (xpTx) {
        const before = profile.xp;
        const after = nextProfile.xp;
        const fromLevel = levelForXp(before);
        const toLevel = nextProfile.level;
        // Одно событие повышения на каждый XP-перевод; id фиксирован от транзакции.
        const eventId = `levelup_${xpTx.id}`;
        if (toLevel > fromLevel && !(await db.levelUpEvents.get(eventId))) {
          const event: LevelUpEvent = {
            id: eventId,
            studentId: input.studentId,
            fromLevel,
            toLevel,
            xpTransactionId: xpTx.id,
            createdAt: now,
          };
          await db.levelUpEvents.put(event);
          await db.rewardTransactions.put({
            ...xpTx,
            levelBefore: fromLevel,
            levelAfter: toLevel,
          });
        }
      }
      return result;
    },
  );
}

export interface ReverseRewardInput {
  transactionId: string;
  reason: string;
  createdBy: string;
}

/** Сторно не удаляет исходную запись, а добавляет обратную транзакцию с причиной. */
export async function reverseReward(input: ReverseRewardInput): Promise<void> {
  if (!input.transactionId) throw new Error("Не указана транзакция для сторно.");
  if (!input.reason || !input.reason.trim()) throw new Error("Укажите причину сторно.");
  if (!input.createdBy || !input.createdBy.trim()) throw new Error("Не указан автор сторно.");
  await db.transaction(
    "rw",
    [db.studentProfiles, db.rewardTransactions, db.levelUpEvents],
    async () => {
      const original = await db.rewardTransactions.get(input.transactionId);
      if (!original) throw new Error("Транзакция не найдена.");
      if (original.reversalOfId) throw new Error("Нельзя сторнировать корректировку.");
      if (original.amount < 0) throw new Error("Некорректная исходная транзакция.");
      const already = await db.rewardTransactions
        .where("reversalOfId")
        .equals(original.id)
        .first();
      if (already) throw new Error("Эта награда уже сторнирована.");
      const profile = await findProfile(original.studentId);
      if (!profile) throw new Error("Профиль ученика не найден.");
      if (original.rewardKind === "coins" && profile.coinsBalance < original.amount) {
        throw new Error("Недостаточно монет для сторно: часть награды уже потрачена.");
      }
      if (original.rewardKind === "xp" && profile.xp < original.amount) {
        throw new Error("Недостаточно XP для сторно.");
      }
      const now = new Date().toISOString();
      const reversal: RewardTransaction = {
        id: createId(),
        studentId: original.studentId,
        source: "manual_adjustment",
        sourceId: original.id,
        rewardKind: original.rewardKind,
        amount: -original.amount,
        tier: original.tier,
        reason: input.reason.trim(),
        reversalOfId: original.id,
        createdBy: input.createdBy,
        createdAt: now,
        idempotencyKey: null,
        correctionKind: "reversal",
      };
      await db.rewardTransactions.add(reversal);
      await syncProfileFromLedger(original.studentId, now);
    },
  );
}

export interface ManualAdjustmentInput {
  studentId: string;
  rewardKind: RewardKind;
  /** Положительная или отрицательная целая сумма. */
  amount: number;
  reason: string;
  createdBy: string;
}

/** Ручная корректировка награды: всегда отдельная запись журнала. */
export async function applyManualAdjustment(input: ManualAdjustmentInput): Promise<RewardTransaction> {
  if (!Number.isInteger(input.amount) || input.amount === 0) {
    throw new Error("Сумма корректировки должна быть целым ненулевым числом.");
  }
  if (!input.reason.trim()) throw new Error("Укажите причину корректировки.");
  if (!input.createdBy.trim()) throw new Error("Не указан автор корректировки.");
  return db.transaction(
    "rw",
    [db.studentProfiles, db.rewardTransactions, db.levelUpEvents],
    async () => {
      const profile = await findProfile(input.studentId);
      if (!profile) throw new Error("Ученик не найден.");
      if (input.amount < 0) {
        if (input.rewardKind === "coins" && profile.coinsBalance + input.amount < 0) {
          throw new Error("Недостаточно монет для корректировки.");
        }
        if (input.rewardKind === "xp" && profile.xp + input.amount < 0) {
          throw new Error("Недостаточно XP для корректировки.");
        }
      }
      const now = new Date().toISOString();
      const transaction: RewardTransaction = {
        id: createId(),
        studentId: input.studentId,
        source: "manual_adjustment",
        sourceId: createId(),
        rewardKind: input.rewardKind,
        amount: input.amount,
        tier: null,
        reason: input.reason.trim(),
        reversalOfId: null,
        createdBy: input.createdBy,
        createdAt: now,
        idempotencyKey: null,
        correctionKind: "manual",
      };
      await db.rewardTransactions.add(transaction);
      await syncProfileFromLedger(input.studentId, now);
      return transaction;
    },
  );
}

export async function getStudentBalance(studentId: string) {
  const transactions = await db.rewardTransactions.where("studentId").equals(studentId).toArray();
  const coins = transactions
    .filter((tx) => tx.rewardKind === "coins")
    .reduce((sum, tx) => sum + tx.amount, 0);
  const xp = transactions
    .filter((tx) => tx.rewardKind === "xp")
    .reduce((sum, tx) => sum + tx.amount, 0);
  return { coins, xp, level: levelForXp(xp) };
}

export async function getRewardTransactions(studentId: string): Promise<RewardTransaction[]> {
  const transactions = await db.rewardTransactions.where("studentId").equals(studentId).toArray();
  return transactions.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getLevelUpEvents(studentId: string): Promise<LevelUpEvent[]> {
  const events = await db.levelUpEvents.where("studentId").equals(studentId).toArray();
  return events.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
