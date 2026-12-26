import "fake-indexeddb/auto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../shared/db/appDb";
import { calculateAttendanceStreaks } from "../shared/lib/streak";
import { formatStudentCount, xpViewModel } from "../shared/lib/gameFormat";
import { ensureStudentProfile, getStudentStreak } from "../shared/services/learningService";
import { awardReward, getStudentBalance, reverseReward } from "../shared/services/rewardService";
import { levelForXp, xpForLevel } from "../shared/services/progressionService";
import { checkAchievementCriterion, evaluateAchievements } from "../shared/services/achievementService";

async function createStudent(id = "s1") {
  await db.students.put({
    id,
    name: "Ученик",
    contacts: "",
    notes: "",
    defaultHourlyRate: 2000,
    isActive: true,
    createdAt: "2026-01-01T10:00:00.000Z",
  });
  await ensureStudentProfile(id);
}

describe("Russian count labels", () => {
  it("uses the correct student noun form", () => {
    expect(formatStudentCount(0)).toBe("0 учеников");
    expect(formatStudentCount(1)).toBe("1 ученик");
    expect(formatStudentCount(4)).toBe("4 ученика");
    expect(formatStudentCount(11)).toBe("11 учеников");
  });
});

function localDate(daysAgo: number, hour = 10): Date {
  const date = new Date();
  date.setHours(hour, 0, 0, 0);
  date.setDate(date.getDate() - daysAgo);
  return date;
}

async function addLessonWithAttendance(
  id: string,
  studentId: string,
  startsAt: Date,
  status: "present" | "absent" | "late" | "excused",
  lessonStatus: "completed" | "scheduled" = "completed",
) {
  await db.lessonOverrides.put({
    id,
    title: "Урок",
    startsAt: startsAt.toISOString(),
    durationMin: 45,
    status: lessonStatus,
    isRegisteredInSelfEmployment: false,
    notes: "",
    participantCharges: [
      { studentId, hourlyRateSnapshot: 2000, finalPrice: 2000, isPaid: false, paidAt: null, paymentId: null },
    ],
    createdAt: startsAt.toISOString(),
    updatedAt: startsAt.toISOString(),
    learningNodeId: null,
    lessonKind: "regular",
  });
  await db.lessonAttendances.put({
    id: `att_${id}`,
    lessonOverrideId: id,
    studentId,
    status,
    note: "",
    updatedAt: startsAt.toISOString(),
  });
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

afterAll(async () => {
  await db.delete();
});

describe("серия занятий по календарным дням", () => {
  const now = new Date(2026, 4, 10, 12, 0, 0);

  it("несколько уроков в один день считаются одним днём", () => {
    const dates = [
      new Date(2026, 4, 8, 10),
      new Date(2026, 4, 9, 10),
      new Date(2026, 4, 9, 15),
      new Date(2026, 4, 10, 9),
      new Date(2026, 4, 10, 18),
    ];
    expect(calculateAttendanceStreaks(dates, now)).toEqual({ current: 3, longest: 3 });
  });

  it("сохраняет текущую серию, если сегодня занятие ещё не проведено", () => {
    const dates = [new Date(2026, 4, 7, 10), new Date(2026, 4, 8, 10), new Date(2026, 4, 9, 10)];
    expect(calculateAttendanceStreaks(dates, now)).toEqual({ current: 3, longest: 3 });
  });

  it("прерывает текущую серию после пропущенного дня, но помнит самую длинную", () => {
    const dates = [new Date(2026, 4, 4, 10), new Date(2026, 4, 5, 10), new Date(2026, 4, 6, 10), new Date(2026, 4, 8, 10)];
    expect(calculateAttendanceStreaks(dates, now)).toEqual({ current: 0, longest: 3 });
    expect(calculateAttendanceStreaks([], now)).toEqual({ current: 0, longest: 0 });
    expect(calculateAttendanceStreaks(["не дата"], now)).toEqual({ current: 0, longest: 0 });
  });

  it("getStudentStreak учитывает только completed + present/late", async () => {
    await createStudent();
    await addLessonWithAttendance("l-today-1", "s1", localDate(0, 10), "present");
    await addLessonWithAttendance("l-today-2", "s1", localDate(0, 14), "late");
    await addLessonWithAttendance("l-yesterday", "s1", localDate(1, 10), "present");
    await addLessonWithAttendance("l-two-days", "s1", localDate(2, 10), "absent");
    expect(await getStudentStreak("s1")).toBe(2);
  });
});

describe("XP-прогресс совпадает с порогами уровней", () => {
  it("цель и остаток соответствуют xpForLevel, а не приблизительной тысяче", () => {
    expect(xpViewModel(0)).toMatchObject({ current: 0, target: 100, remaining: 100, percent: 0 });
    expect(xpViewModel(100)).toMatchObject({ current: 100, target: 300, remaining: 200, percent: 0 });
    expect(xpViewModel(7480)).toMatchObject({ target: 7800, remaining: 320 });
    expect(xpViewModel(7480).percent).toBeCloseTo(73.333, 2);
    expect(xpViewModel(7799)).toMatchObject({ target: 7800, remaining: 1 });
    expect(xpViewModel(-50)).toMatchObject({ current: 0, target: 100, remaining: 100 });
    for (const xp of [0, 17, 99, 100, 7480, 7799, 7800, 12345]) {
      const view = xpViewModel(xp);
      expect(view.target).toBe(xpForLevel(levelForXp(xp) + 1));
      expect(view.percent).toBeGreaterThanOrEqual(0);
      expect(view.percent).toBeLessThanOrEqual(100);
    }
  });
});

describe("согласованность наград, уровня и достижений", () => {
  it("параллельные одинаковые начисления создают ровно одну награду", async () => {
    await createStudent();
    const base = {
      studentId: "s1",
      source: "lesson_attendance" as const,
      sourceId: "parallel-1",
      tier: "standard" as const,
      coins: 25,
      xp: 100,
      reason: "Урок",
      createdBy: "teacher",
    };
    const results = await Promise.all([awardReward(base), awardReward(base), awardReward(base)]);
    expect(new Set(results.map((item) => item.coinTransactionId)).size).toBe(1);
    expect(new Set(results.map((item) => item.xpTransactionId)).size).toBe(1);
    const ledger = await db.rewardTransactions.toArray();
    expect(ledger).toHaveLength(2);
    expect(await db.levelUpEvents.count()).toBe(1);
    expect(await getStudentBalance("s1")).toMatchObject({ coins: 25, xp: 100, level: 2 });
  });

  it("сторно XP возвращает уровень и не затрагивает монеты", async () => {
    await createStudent();
    const award = await awardReward({
      studentId: "s1",
      source: "boss",
      sourceId: "boss-edge",
      tier: "high",
      coins: 40,
      xp: 100,
      reason: "Босс",
      createdBy: "teacher",
    });
    expect((await getStudentBalance("s1")).level).toBe(2);
    await reverseReward({ transactionId: award.xpTransactionId, reason: "Ошибка в XP", createdBy: "teacher" });
    expect(await getStudentBalance("s1")).toMatchObject({ coins: 40, xp: 0, level: 1 });
    expect(await db.studentProfiles.get("profile_s1")).toMatchObject({ coinsBalance: 40, xp: 0, level: 1 });
  });

  it("достижение «Серия 3 дня» проверяет календарную серию, а не общее число уроков", () => {
    const facts = {
      level: 1,
      lessonsAttended: 10,
      longestLessonDayStreak: 2,
      homeworkReviewed: 0,
      homeworkRewardsStreak: 0,
      bossesDefeated: 0,
      bossesWithBonus: 0,
    };
    expect(checkAchievementCriterion("five_lessons", facts)).toBe(false);
    expect(checkAchievementCriterion("five_lessons", { ...facts, longestLessonDayStreak: 3, lessonsAttended: 0 })).toBe(true);
    expect(checkAchievementCriterion("unknown", facts)).toBe(false);
  });

  it("выдаёт награду за серию из трёх дней ровно один раз и записывает в ledger", async () => {
    await createStudent();
    await addLessonWithAttendance("d0", "s1", localDate(0), "present");
    await addLessonWithAttendance("d1", "s1", localDate(1), "present");
    await addLessonWithAttendance("d2", "s1", localDate(2), "late");
    const first = await evaluateAchievements("s1");
    expect(first.map((item) => item.achievementId)).toContain("ach_five_lessons");
    expect(await getStudentBalance("s1")).toMatchObject({ coins: 25, xp: 20 });
    const txCount = await db.rewardTransactions.count();
    expect(await evaluateAchievements("s1")).toHaveLength(0);
    expect(await db.rewardTransactions.count()).toBe(txCount);
  });
});
