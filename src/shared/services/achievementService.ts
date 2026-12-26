import type { Achievement, StudentAchievement } from "../../entities/learning/model";
import { db } from "../db/appDb";
import { createId } from "../lib/id";
import { awardReward } from "./rewardService";
import { calculateAttendanceStreaks } from "../lib/streak";

type AchievementCatalogEntry = (typeof import("./learningCatalog"))["ACHIEVEMENTS"][number];

async function loadAchievementCatalog(): Promise<AchievementCatalogEntry[]> {
  const { ACHIEVEMENTS } = await import("./learningCatalog");
  return ACHIEVEMENTS;
}

async function ensureAchievementCatalog(achievements: AchievementCatalogEntry[]) {
  for (const achievement of achievements) {
    const existing = await db.achievements.get(achievement.id);
    if (!existing) {
      await db.achievements.put(achievement);
    } else if ((existing.criteriaVersion ?? 1) < achievement.criteriaVersion) {
      // Обновляем только устаревшие записи каталога, сохраняя пользовательские данные.
      await db.achievements.put({ ...existing, ...achievement });
    }
  }
}

export interface HomeworkRewardFact {
  id: string;
  createdAt: string;
  rewarded: boolean;
}

export function calculateHomeworkRewardStreak(items: HomeworkRewardFact[]): number {
  return [...items]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .reduce((streak, item) => (item.rewarded ? streak + 1 : 0), 0);
}

async function loadCriteriaFacts(studentId: string) {
  const [profile, transactions, attempts, attendance, homeworkAssignments] = await Promise.all([
    db.studentProfiles.where("studentId").equals(studentId).first(),
    db.rewardTransactions.where("studentId").equals(studentId).toArray(),
    db.bossAttempts.where("studentId").equals(studentId).toArray(),
    db.lessonAttendances.where("studentId").equals(studentId).toArray(),
    db.homeworkAssignments.where("studentId").equals(studentId).toArray(),
  ]);
  const attendedLessonIds = [...new Set(attendance.map((entry) => entry.lessonOverrideId))];
  const attendedLessons = (await db.lessonOverrides.bulkGet(attendedLessonIds)).filter(
    (lesson): lesson is NonNullable<typeof lesson> => Boolean(lesson),
  );
  const attendedLessonById = new Map(attendedLessons.map((lesson) => [lesson.id, lesson] as const));
  const attendedStarts: string[] = [];
  for (const entry of attendance) {
    if (entry.status !== "present" && entry.status !== "late") continue;
    const lesson = attendedLessonById.get(entry.lessonOverrideId);
    if (lesson?.status === "completed") attendedStarts.push(lesson.startsAt);
  }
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
  const homeworkRewardSources = new Set(homeworkRewards.map((tx) => tx.sourceId));
  const homeworkRewardStreak = calculateHomeworkRewardStreak(
    homeworkAssignments.map((assignment) => ({
      id: assignment.id,
      createdAt: assignment.createdAt,
      rewarded: [...homeworkRewardSources].some((sourceId) =>
        sourceId.startsWith(`${assignment.id}:rev`),
      ),
    })),
  );
  return {
    level: profile?.level ?? 1,
    lessonsAttended: lessonRewards.length,
    longestLessonDayStreak: calculateAttendanceStreaks(attendedStarts).longest,
    homeworkReviewed: new Set(homeworkRewards.map((tx) => tx.sourceId)).size,
    homeworkRewardsStreak: homeworkRewardStreak,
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
      // Историческое имя кода сохранено для совместимости с уже сохранёнными достижениями.
      // Награда «Серия 3 дня» выдаётся за три календарных дня занятий подряд.
      return facts.longestLessonDayStreak >= 3;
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
  const achievementCatalog = await loadAchievementCatalog();
  return db.transaction(
    "rw",
    [
      db.studentProfiles,
      db.achievements,
      db.studentAchievements,
      db.rewardTransactions,
      db.levelUpEvents,
      db.bossAttempts,
      db.lessonAttendances,
      db.lessonOverrides,
      db.homeworkAssignments,
    ],
    async () => {
      const profile = await db.studentProfiles.where("studentId").equals(studentId).first();
      if (!profile) return [];
      await ensureAchievementCatalog(achievementCatalog);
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
  await ensureAchievementCatalog(await loadAchievementCatalog());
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
