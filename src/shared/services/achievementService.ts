import type { Achievement, StudentAchievement } from "../../entities/learning/model";
import { db } from "../db/appDb";
import { createId } from "../lib/id";
import { ACHIEVEMENTS } from "./learningCatalog";
import { awardReward } from "./rewardService";

async function ensureAchievementCatalog() {
  for (const achievement of ACHIEVEMENTS) {
    if (!(await db.achievements.get(achievement.id))) {
      await db.achievements.put(achievement);
    }
  }
}

async function loadCriteriaFacts(studentId: string) {
  const [profile, transactions, attempts] = await Promise.all([
    db.studentProfiles.where("studentId").equals(studentId).first(),
    db.rewardTransactions.where("studentId").equals(studentId).toArray(),
    db.bossAttempts.where("studentId").equals(studentId).toArray(),
  ]);
  const reversals = new Set(
    transactions.filter((tx) => tx.reversalOfId).map((tx) => tx.reversalOfId as string),
  );
  const active = transactions.filter(
    (tx) => tx.reversalOfId === null && !reversals.has(tx.id),
  );
  const lessonRewards = active.filter(
    (tx) => tx.source === "lesson_attendance" && tx.rewardKind === "coins",
  );
  const homeworkRewards = active.filter(
    (tx) => tx.source === "homework" && tx.rewardKind === "coins",
  );
  return {
    level: profile?.level ?? 1,
    lessonsAttended: lessonRewards.length,
    homeworkReviewed: new Set(homeworkRewards.map((tx) => tx.sourceId)).size,
    homeworkRewardsStreak: homeworkRewards.length,
    bossesDefeated: attempts.filter((a) => a.result === "passed" || a.result === "passed_with_bonus").length,
    bossesWithBonus: attempts.filter((a) => a.result === "passed_with_bonus").length,
  };
}

/** Чистая проверка критериев по фактам (удобно тестировать отдельно от ledger). */
export function checkAchievementCriterion(
  code: string,
  facts: Awaited<ReturnType<typeof loadCriteriaFacts>>,
): boolean {
  switch (code) {
    case "first_lesson":
      return facts.lessonsAttended >= 1;
    case "five_lessons":
      return facts.lessonsAttended >= 5;
    case "first_homework":
      return facts.homeworkReviewed >= 1;
    case "homework_streak_3":
      return facts.homeworkRewardsStreak >= 3;
    case "first_boss":
      return facts.bossesDefeated >= 1;
    case "boss_without_hints":
      return facts.bossesWithBonus >= 1;
    case "level_5":
      return facts.level >= 5;
    default:
      return false;
  }
}

/**
 * Идемпотентно проверяет достижения и выдает награды через ledger.
 * Повторная проверка не создает новые StudentAchievement и не начисляет reward повторно.
 */
export async function evaluateAchievements(studentId: string): Promise<StudentAchievement[]> {
  return db.transaction(
    "rw",
    [
      db.studentProfiles,
      db.achievements,
      db.studentAchievements,
      db.rewardTransactions,
      db.levelUpEvents,
      db.bossAttempts,
    ],
    async () => {
      const profile = await db.studentProfiles.where("studentId").equals(studentId).first();
      if (!profile) return [];
      await ensureAchievementCatalog();
      const facts = await loadCriteriaFacts(studentId);
      const achievements = await db.achievements.toArray();
      const unlocked = await db.studentAchievements.where("studentId").equals(studentId).toArray();
      const unlockedIds = new Set(unlocked.map((item) => item.achievementId));
      const newlyUnlocked: StudentAchievement[] = [];
      for (const achievement of achievements.sort((a, b) => a.code.localeCompare(b.code))) {
        if (unlockedIds.has(achievement.id)) continue;
        if (!checkAchievementCriterion(achievement.code, facts)) continue;
        const reward = await awardReward({
          studentId,
          source: "achievement",
          sourceId: achievement.id,
          tier: "standard",
          coins: achievement.rewardCoins ?? 0,
          xp: achievement.rewardXp ?? 0,
          reason: `Достижение «${achievement.title}»`,
          createdBy: "achievementService",
        });
        const studentAchievement: StudentAchievement = {
          id: createId(),
          studentId,
          achievementId: achievement.id,
          unlockedAt: new Date().toISOString(),
          rewardTransactionId: reward.coinTransactionId || reward.xpTransactionId || null,
        };
        await db.studentAchievements.add(studentAchievement);
        newlyUnlocked.push(studentAchievement);
      }
      return newlyUnlocked;
    },
  );
}

export interface AchievementState {
  achievement: Achievement;
  studentAchievement: StudentAchievement | null;
}

export async function getAchievementStates(studentId: string): Promise<AchievementState[]> {
  await ensureAchievementCatalog();
  const [achievements, unlocked] = await Promise.all([
    db.achievements.toArray(),
    db.studentAchievements.where("studentId").equals(studentId).toArray(),
  ]);
  const unlockedByAchievement = new Map(unlocked.map((item) => [item.achievementId, item]));
  return achievements
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((achievement) => ({
      achievement,
      studentAchievement: unlockedByAchievement.get(achievement.id) ?? null,
    }));
}
