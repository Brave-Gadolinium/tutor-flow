import {
  type BossAttempt,
  type BossResult,
  type CourseNode,
  type RewardTier,
  type StudentNodeProgress,
} from "../../entities/learning/model";
import { db } from "../db/appDb";
import { createId } from "../lib/id";
import { evaluateAchievements } from "./achievementService";
import { awardReward, type AwardRewardResult } from "./rewardService";
import {
  completeNodeForStudent,
  computeNodeStatuses,
  recalculateStudentProgress,
} from "./progressionService";

const RESULTS: BossResult[] = ["failed", "passed", "passed_with_bonus"];

export async function getBossAttempts(studentId: string, nodeId: string): Promise<BossAttempt[]> {
  const attempts = await db.bossAttempts.where("studentId").equals(studentId).toArray();
  return attempts
    .filter((attempt) => attempt.nodeId === nodeId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getAttemptsRemaining(node: CourseNode, attemptsUsed: number): number | null {
  const allowed = node.bossConfig?.attemptsAllowed ?? null;
  if (allowed === null) return null;
  return Math.max(0, allowed - attemptsUsed);
}

export interface BossResultInput {
  studentId: string;
  nodeId: string;
  lessonOverrideId?: string | null;
  result: BossResult;
  createdBy: string;
}

export interface BossResultOutcome {
  attempt: BossAttempt;
  attempts: number;
  attemptsRemaining: number | null;
  nodeCompleted: boolean;
  baseReward: AwardRewardResult | null;
  bonusReward: AwardRewardResult | null;
}

/**
 * Фиксирует результат контрольной-босса.
 * failed: +1 попытка, без награды и без завершения узла.
 * passed: базовые low-награда и XP, узел завершается.
 * passed_with_bonus: базовая standard-награда отдельным событием и бонус (high − standard) отдельным событием.
 */
export async function recordBossResult(input: BossResultInput): Promise<BossResultOutcome> {
  if (!RESULTS.includes(input.result)) throw new Error("Неизвестный результат контрольной.");
  if (!input.createdBy?.trim()) throw new Error("Не указан автор результата.");
  // Создаём недостающие записи прогресса до общей транзакции. Это также сохраняет
  // locked-состояние для старых баз, где прогресс босса отсутствовал.
  await recalculateStudentProgress(input.studentId);
  const outcome = await db.transaction(
    "rw",
    [
      db.courseNodes,
      db.courses,
      db.lessonOverrides,
      db.studentProfiles,
      db.studentNodeProgress,
      db.bossAttempts,
      db.rewardTransactions,
      db.levelUpEvents,
    ],
    async () => {
      const node = await db.courseNodes.get(input.nodeId);
      if (!node) throw new Error("Узел курса не найден.");
      if (node.kind !== "boss") throw new Error("Результат можно зафиксировать только для узла-босса.");
      if (input.lessonOverrideId) {
        const lesson = await db.lessonOverrides.get(input.lessonOverrideId);
        if (!lesson) throw new Error("Урок не найден.");
        if (!lesson.participantCharges.some((c) => c.studentId === input.studentId)) {
          throw new Error("Ученик не участвует в этом уроке.");
        }
        if (lesson.learningNodeId && lesson.learningNodeId !== input.nodeId) {
          throw new Error("Урок привязан к другому узлу карты.");
        }
      }
      const profile = await db.studentProfiles.where("studentId").equals(input.studentId).first();
      if (!profile) throw new Error("Профиль ученика не найден.");
      if (profile.currentCourseId !== node.courseId) {
        throw new Error("Ученику не назначен курс этого босса.");
      }
      const course = await db.courses.get(node.courseId);
      if (!course) throw new Error("Курс не найден.");
      const courseNodes = await db.courseNodes.where("courseId").equals(node.courseId).toArray();
      const progressRows = await db.studentNodeProgress.where("studentId").equals(input.studentId).toArray();
      const progressByNodeId = new Map(
        progressRows
          .filter((item) => courseNodes.some((courseNode) => courseNode.id === item.nodeId))
          .map((item) => [item.nodeId, item] as const),
      );
      const status = computeNodeStatuses(courseNodes, progressByNodeId, profile.level).get(node.id);
      if (!status || status === "locked") {
        throw new Error("Босс ещё заблокирован: не выполнены предыдущие узлы или уровень недостаточен.");
      }
      if (status === "completed") {
        throw new Error("Босс уже побежден. Повторный результат не требуется.");
      }
      const progress = progressByNodeId.get(node.id);
      const previousAttempts = progress?.attempts ?? 0;
      const allowed = node.bossConfig?.attemptsAllowed ?? null;
      if (allowed !== null && previousAttempts >= allowed) {
        throw new Error("Лимит попыток исчерпан. Преподаватель может изменить условия босса в настройках курса.");
      }
      const now = new Date().toISOString();
      const attempts = previousAttempts + 1;
      const baseTier: RewardTier | null =
        input.result === "failed" ? null : input.result === "passed" ? "low" : "standard";
      let baseReward: AwardRewardResult | null = null;
      let bonusReward: AwardRewardResult | null = null;
      const lessonKey = input.lessonOverrideId ?? `node:${node.id}`;
      if (baseTier) {
        const bossConfig = node.bossConfig;
        const coins = bossConfig?.reward[baseTier] ?? course.rewardConfig.boss[baseTier];
        const xp = bossConfig?.xp[baseTier] ?? course.rewardConfig.xp.boss[baseTier];
        baseReward = await awardReward({
          studentId: input.studentId,
          source: "boss",
          sourceId: `${lessonKey}:${node.id}:${input.result}:base`,
          tier: baseTier,
          coins,
          xp,
          reason: `Победа над боссом «${node.title}»`,
          createdBy: input.createdBy,
        });
      }
      if (input.result === "passed_with_bonus") {
        const bossConfig = node.bossConfig;
        const highCoins = bossConfig?.reward.high ?? course.rewardConfig.boss.high;
        const highXp = bossConfig?.xp.high ?? course.rewardConfig.xp.boss.high;
        const standardCoins = bossConfig?.reward.standard ?? course.rewardConfig.boss.standard;
        const standardXp = bossConfig?.xp.standard ?? course.rewardConfig.xp.boss.standard;
        const bonusCoins = Math.max(0, highCoins - standardCoins);
        const bonusXp = Math.max(0, highXp - standardXp);
        bonusReward = await awardReward({
          studentId: input.studentId,
          source: "boss",
          sourceId: `${lessonKey}:${node.id}:bonus`,
          tier: "high",
          coins: bonusCoins,
          xp: bonusXp,
          reason: `Бонус за победу над боссом «${node.title}»`,
          createdBy: input.createdBy,
        });
      }
      const attempt: BossAttempt = {
        id: createId(),
        studentId: input.studentId,
        nodeId: node.id,
        lessonOverrideId: input.lessonOverrideId ?? null,
        result: input.result,
        createdAt: now,
      };
      await db.bossAttempts.add(attempt);
      const updatedProgress: StudentNodeProgress = {
        id: progress?.id ?? `progress_${input.studentId}_${node.id}`,
        studentId: input.studentId,
        nodeId: node.id,
        status: "in_progress",
        startedAt: progress?.startedAt ?? now,
        completedAt: null,
        attempts,
        updatedAt: now,
      };
      await db.studentNodeProgress.put(updatedProgress);
      let nodeCompleted = false;
      if (input.result !== "failed") {
        await completeNodeForStudent(input.studentId, node.id, { attempts });
        nodeCompleted = true;
      }
      return {
        attempt,
        attempts,
        attemptsRemaining: allowed === null ? null : Math.max(0, allowed - attempts),
        nodeCompleted,
        baseReward,
        bonusReward,
      } satisfies BossResultOutcome;
    },
  );
  if (outcome.nodeCompleted) await evaluateAchievements(input.studentId);
  return outcome;
}
