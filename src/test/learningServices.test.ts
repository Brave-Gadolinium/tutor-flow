import "fake-indexeddb/auto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../shared/db/appDb";
import { ensureStudentProfile } from "../shared/services/learningService";
import {
  applyManualAdjustment,
  awardReward,
  getRewardTransactions,
  getStudentBalance,
  reverseReward,
} from "../shared/services/rewardService";
import {
  assignCourse,
  completeNodeForStudent,
  levelForXp,
  validateCourseGraph,
  xpForLevel,
} from "../shared/services/progressionService";
import { createCourse, getCourseNodes, saveCourseNode, seedDemoCourse } from "../shared/services/courseService";
import {
  awardLessonAttendance,
  setLessonAttendance,
} from "../shared/services/attendanceService";
import {
  createHomework,
  reviewHomework,
  submitHomework,
  updateHomeworkComment,
} from "../shared/services/homeworkService";
import { recordBossResult } from "../shared/services/bossService";
import { evaluateAchievements, getAchievementStates } from "../shared/services/achievementService";
import {
  equipItem,
  getInventoryWithItems,
  purchaseItem,
} from "../shared/services/characterService";

async function createStudent(id: string, name = "Тестовый ученик") {
  await db.students.put({
    id,
    name,
    contacts: "",
    notes: "",
    defaultHourlyRate: 2000,
    isActive: true,
    createdAt: "2026-01-01T10:00:00.000Z",
  });
  await ensureStudentProfile(id);
}

async function createGraph() {
  const course = await createCourse({
    title: "Тестовый курс",
    description: "Линейный старт и ветвление",
  });
  const start = await saveCourseNode({
    courseId: course.id,
    title: "Старт",
    description: "",
    kind: "lesson",
    position: 1,
    requiredLevel: 1,
  });
  const branchA = await saveCourseNode({
    courseId: course.id,
    title: "Ветка А",
    description: "",
    kind: "practice",
    position: 2,
    prerequisiteNodeIds: [start.id],
  });
  const branchB = await saveCourseNode({
    courseId: course.id,
    title: "Ветка Б",
    description: "",
    kind: "practice",
    position: 3,
    prerequisiteNodeIds: [start.id],
  });
  const boss = await saveCourseNode({
    courseId: course.id,
    title: "Босс",
    description: "",
    kind: "boss",
    position: 4,
    prerequisiteNodeIds: [branchA.id, branchB.id],
    bossConfig: {
      attemptsAllowed: 2,
      reward: { low: 50, standard: 100, high: 150 },
      xp: { low: 20, standard: 40, high: 60 },
      topics: ["Тема 1"],
      requirements: ["Обе ветки"],
      preparation: ["Повторить конспект"],
    },
  });
  const finalLesson = await saveCourseNode({
    courseId: course.id,
    title: "Финал",
    description: "",
    kind: "lesson",
    position: 5,
    prerequisiteNodeIds: [boss.id],
  });
  return { course, start, branchA, branchB, boss, finalLesson };
}

async function createCompletedLesson(id: string, studentId: string, nodeId: string | null = null) {
  await db.lessonOverrides.put({
    id,
    title: "Проведённый урок",
    startsAt: "2026-02-01T10:00:00.000Z",
    durationMin: 60,
    status: "completed",
    isRegisteredInSelfEmployment: false,
    notes: "",
    participantCharges: [
      {
        studentId,
        hourlyRateSnapshot: 2000,
        finalPrice: 2000,
        isPaid: false,
        paidAt: null,
        paymentId: null,
      },
    ],
    createdAt: "2026-02-01T09:00:00.000Z",
    updatedAt: "2026-02-01T11:00:00.000Z",
    learningNodeId: nodeId,
    lessonKind: "regular",
  });
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

afterAll(async () => {
  await db.delete();
});

describe("rewardService: ledger, идемпотентность и сторно", () => {
  it("начисляет монеты и XP один раз и возвращает тот же результат при повторе", async () => {
    await createStudent("s1");
    const first = await awardReward({
      studentId: "s1",
      source: "lesson_attendance",
      sourceId: "lesson-1",
      tier: "standard",
      coins: 25,
      xp: 20,
      reason: "Посещение урока",
      createdBy: "teacher",
    });
    const second = await awardReward({
      studentId: "s1",
      source: "lesson_attendance",
      sourceId: "lesson-1",
      tier: "high",
      coins: 999,
      xp: 999,
      reason: "Повторный клик",
      createdBy: "teacher",
    });
    expect(second.coinTransactionId).toBe(first.coinTransactionId);
    expect(second.xpTransactionId).toBe(first.xpTransactionId);
    expect(second.balance).toBe(25);
    expect(second.level).toBe(1);
    const transactions = await db.rewardTransactions.toArray();
    expect(transactions).toHaveLength(2);
    expect(transactions.find((tx) => tx.rewardKind === "coins")?.amount).toBe(25);
    expect(await getStudentBalance("s1")).toMatchObject({ coins: 25, xp: 20, level: 1 });
  });

  it("отклоняет отрицательные, дробные суммы, неизвестный tier и отсутствующего ученика", async () => {
    await createStudent("s1");
    const base = {
      studentId: "s1",
      source: "homework" as const,
      sourceId: "hw-1",
      tier: "standard" as const,
      coins: 10,
      xp: 10,
      reason: "Проверка",
      createdBy: "teacher",
    };
    await expect(awardReward({ ...base, coins: -1 })).rejects.toThrow(/не может быть отрицательной/);
    await expect(awardReward({ ...base, coins: 1.5 })).rejects.toThrow(/целым числом/);
    await expect(awardReward({ ...base, tier: "epic" as "standard" })).rejects.toThrow(/Неизвестный уровень/);
    await expect(awardReward({ ...base, studentId: "missing" })).rejects.toThrow(/Ученик не найден/);
    expect(await db.rewardTransactions.count()).toBe(0);
  });

  it("повышает уровень ровно один раз, создаёт обратную запись и не уводит баланс в минус", async () => {
    await createStudent("s1");
    const award = await awardReward({
      studentId: "s1",
      source: "lesson_attendance",
      sourceId: "lesson-2",
      tier: "high",
      coins: 40,
      xp: 100,
      reason: "Бонусный урок",
      createdBy: "teacher",
    });
    expect(award.level).toBe(2);
    expect(levelForXp(100)).toBe(2);
    expect(xpForLevel(3)).toBe(300);
    await awardReward({
      studentId: "s1",
      source: "lesson_attendance",
      sourceId: "lesson-2",
      tier: "high",
      coins: 40,
      xp: 100,
      reason: "Бонусный урок",
      createdBy: "teacher",
    });
    expect(await db.levelUpEvents.count()).toBe(1);
    expect(await db.studentProfiles.get("profile_s1")).toMatchObject({ coinsBalance: 40, xp: 100, level: 2 });

    const before = (await getRewardTransactions("s1")).length;
    await reverseReward({
      transactionId: award.coinTransactionId,
      reason: "Награда выдана по ошибке",
      createdBy: "teacher",
    });
    const after = await getRewardTransactions("s1");
    expect(after.length).toBe(before + 1);
    expect(after.some((tx) => tx.id === award.coinTransactionId)).toBe(true);
    const reversal = after.find((tx) => tx.reversalOfId === award.coinTransactionId);
    expect(reversal?.amount).toBe(-40);
    expect(reversal?.reason).toContain("ошибке");
    expect((await db.studentProfiles.get("profile_s1"))?.coinsBalance).toBe(0);
    await expect(
      reverseReward({ transactionId: award.coinTransactionId, reason: "Ещё раз", createdBy: "teacher" }),
    ).rejects.toThrow(/уже сторнирована/);

    await expect(
      applyManualAdjustment({
        studentId: "s1",
        rewardKind: "coins",
        amount: -1,
        reason: "Списать лишнее",
        createdBy: "teacher",
      }),
    ).rejects.toThrow(/Недостаточно монет/);
    const manual = await applyManualAdjustment({
      studentId: "s1",
      rewardKind: "coins",
      amount: 15,
      reason: "Ручная поддержка",
      createdBy: "teacher",
    });
    expect(manual.correctionKind).toBe("manual");
    expect((await db.studentProfiles.get("profile_s1"))?.coinsBalance).toBe(15);
  });
});

describe("progressionService и attendanceService", () => {
  it("валидирует граф: линейный, ветвление, цикл, дубли позиций и стартов", async () => {
    const { course, branchA, branchB, start } = await createGraph();
    const nodes = await getCourseNodes(course.id);
    expect(validateCourseGraph(nodes).valid).toBe(true);
    // Делаем цикл: ветка Б начинает зависеть от ветки А, а ветка А — от ветки Б.
    await saveCourseNode({ ...branchA, prerequisiteNodeIds: [branchB.id] });
    await expect(
      saveCourseNode({ ...branchB, prerequisiteNodeIds: [branchA.id] }),
    ).rejects.toThrow(/цикл/i);
    const cyclic = (await getCourseNodes(course.id)).map((node) =>
      node.id === start.id ? { ...node, prerequisiteNodeIds: [branchB.id] } : node,
    );
    expect(validateCourseGraph(cyclic).valid).toBe(false);
    expect(validateCourseGraph(cyclic).errors.join(" ")).toMatch(/цикл/i);
    const duplicatePosition = nodes.map((node, index) =>
      index === 1 ? { ...node, position: 1 } : node,
    );
    expect(validateCourseGraph(duplicatePosition).errors.join(" ")).toMatch(/Позиция 1/);
  });

  it("начисляет награду за присутствие только после completed + present, открывает ветки и не дублирует награду", async () => {
    const { course, start, branchA, branchB, boss, finalLesson } = await createGraph();
    await createStudent("s1");
    await assignCourse("s1", course.id);
    await createCompletedLesson("lesson-1", "s1", start.id);

    await expect(
      awardLessonAttendance({ lessonOverrideId: "lesson-1", studentId: "s1", tier: "standard", createdBy: "teacher" }),
    ).rejects.toThrow(/присутствующему/);
    await setLessonAttendance({ lessonOverrideId: "lesson-1", studentId: "s1", status: "absent" });
    await expect(
      awardLessonAttendance({ lessonOverrideId: "lesson-1", studentId: "s1", tier: "standard", createdBy: "teacher" }),
    ).rejects.toThrow(/присутствующему/);
    await setLessonAttendance({ lessonOverrideId: "lesson-1", studentId: "s1", status: "present" });
    const result = await awardLessonAttendance({
      lessonOverrideId: "lesson-1",
      studentId: "s1",
      tier: "standard",
      createdBy: "teacher",
    });
    expect(result.balance).toBeGreaterThanOrEqual(25);
    const earnedFromLesson = (await db.rewardTransactions.toArray()).filter(
      (tx) => tx.source === "lesson_attendance" && tx.rewardKind === "coins",
    );
    expect(earnedFromLesson).toHaveLength(1);
    expect(earnedFromLesson[0]).toMatchObject({ amount: 25, tier: "standard" });
    const repeat = await awardLessonAttendance({
      lessonOverrideId: "lesson-1",
      studentId: "s1",
      tier: "high",
      createdBy: "teacher",
    });
    expect(repeat.coinTransactionId).toBe(result.coinTransactionId);
    expect(
      (await db.rewardTransactions.toArray()).filter((tx) => tx.source === "lesson_attendance"),
    ).toHaveLength(2);

    const statuses = Object.fromEntries(
      (await db.studentNodeProgress.where("studentId").equals("s1").toArray()).map((item) => [
        item.nodeId,
        item.status,
      ]),
    );
    expect(statuses[start.id]).toBe("completed");
    expect(statuses[branchA.id]).toBe("available");
    expect(statuses[branchB.id]).toBe("available");
    expect(statuses[boss.id]).toBe("locked");
    expect(statuses[finalLesson.id]).toBe("locked");
  });
});

describe("homeworkService", () => {
  it("проходит lifecycle, хранит ревизии и не начисляет награду дважды за одну ревизию", async () => {
    const { course } = await createGraph();
    await createStudent("s1");
    await assignCourse("s1", course.id);
    const homework = await createHomework({
      studentId: "s1",
      lessonOverrideId: null,
      courseNodeId: null,
      title: "Первое задание",
      description: "Решить примеры",
      dueAt: null,
    });
    expect(homework.status).toBe("assigned");
    await expect(submitHomework(homework.id, { submissionText: "   " })).rejects.toThrow(/текст ответа или ссылку/);
    await submitHomework(homework.id, { submissionText: "Решение №1" });
    const reviewed = await reviewHomework({
      assignmentId: homework.id,
      tier: "standard",
      teacherComment: "Отлично",
      createdBy: "teacher",
    });
    expect(reviewed.status).toBe("reviewed");
    expect(reviewed.coinsAwarded).toBe(25);
    const firstRewardTransactions = (await getRewardTransactions("s1")).filter((tx) => tx.source === "homework");
    expect(firstRewardTransactions.map((tx) => tx.rewardKind).sort()).toEqual(["coins", "xp"]);
    const balanceAfterFirstReview = (await db.studentProfiles.get("profile_s1"))?.coinsBalance ?? 0;
    expect(balanceAfterFirstReview).toBeGreaterThanOrEqual(25);

    await reviewHomework({
      assignmentId: homework.id,
      tier: "high",
      teacherComment: "Уточнённый комментарий",
      createdBy: "teacher",
    });
    expect((await getRewardTransactions("s1")).filter((tx) => tx.source === "homework")).toHaveLength(2);
    const commentOnly = await updateHomeworkComment(homework.id, "Ещё один комментарий без начисления");
    expect(commentOnly.teacherComment).toContain("без начисления");
    expect((await db.rewardTransactions.toArray()).filter((tx) => tx.source === "homework")).toHaveLength(2);

    const resubmitted = await submitHomework(homework.id, { submissionText: "Решение №2" });
    expect(resubmitted.status).toBe("submitted");
    expect(resubmitted.revision).toBe(homework.revision + 2);
    await reviewHomework({
      assignmentId: homework.id,
      tier: "low",
      teacherComment: "Работа над ошибками",
      createdBy: "teacher",
    });
    const allHomeworkTransactions = (await db.rewardTransactions.toArray()).filter((tx) => tx.source === "homework");
    expect(allHomeworkTransactions).toHaveLength(4);
    const history = await db.homeworkSubmissions.where("assignmentId").equals(homework.id).toArray();
    expect(history.length).toBeGreaterThanOrEqual(2);
  });
});

describe("bossService и достижения", () => {
  it("не пропускает к боссу без записи прогресса, пока не выполнены предшественники", async () => {
    const { course, boss } = await createGraph();
    await createStudent("s-no-progress");
    await assignCourse("s-no-progress", course.id);
    // Воспроизводим неполный импорт/старую демо-базу: записи по боссу ещё нет.
    await db.studentNodeProgress
      .where("studentId")
      .equals("s-no-progress")
      .filter((p) => p.nodeId === boss.id)
      .delete();

    await expect(
      recordBossResult({ studentId: "s-no-progress", nodeId: boss.id, result: "passed_with_bonus", createdBy: "teacher" }),
    ).rejects.toThrow(/заблокирован/);

    const profile = await db.studentProfiles.get("profile_s-no-progress");
    expect(profile?.coinsBalance).toBe(0);
    expect(profile?.xp).toBe(0);
    expect(await db.bossAttempts.where("studentId").equals("s-no-progress").count()).toBe(0);
    const bossTx = (await db.rewardTransactions.toArray()).filter((tx) => tx.source === "boss");
    expect(bossTx).toHaveLength(0);
    const progress = await db.studentNodeProgress
      .where("studentId").equals("s-no-progress").filter((p) => p.nodeId === boss.id).first();
    expect(progress?.status).toBe("locked");
  });

  it("не позволяет превысить лимит попыток после поражений", async () => {
    const { course, start, branchA, branchB, boss } = await createGraph();
    await saveCourseNode({
      ...boss,
      bossConfig: { ...boss.bossConfig!, attemptsAllowed: 1 },
    });
    await createStudent("s-limit");
    await assignCourse("s-limit", course.id);
    await completeNodeForStudent("s-limit", start.id);
    await completeNodeForStudent("s-limit", branchA.id);
    await completeNodeForStudent("s-limit", branchB.id);
    const first = await recordBossResult({
      studentId: "s-limit",
      nodeId: boss.id,
      result: "failed",
      createdBy: "teacher",
    });
    expect(first.attemptsRemaining).toBe(0);
    await expect(
      recordBossResult({ studentId: "s-limit", nodeId: boss.id, result: "passed", createdBy: "teacher" }),
    ).rejects.toThrow(/Лимит попыток исчерпан/);
    expect((await db.studentProfiles.get("profile_s-limit"))?.coinsBalance).toBe(0);
  });

  it("фиксирует поражение, победу с бонусом, лимит попыток и открывает финальный узел", async () => {
    const { course, start, branchA, branchB, boss, finalLesson } = await createGraph();
    await createStudent("s1");
    await assignCourse("s1", course.id);
    await createCompletedLesson("lesson-1", "s1", start.id);
    await setLessonAttendance({ lessonOverrideId: "lesson-1", studentId: "s1", status: "present" });
    await awardLessonAttendance({ lessonOverrideId: "lesson-1", studentId: "s1", tier: "standard", createdBy: "teacher" });
    await completeNodeForStudent("s1", branchA.id);
    await completeNodeForStudent("s1", branchB.id);

    const before = await db.studentProfiles.get("profile_s1");
    const failed = await recordBossResult({
      studentId: "s1",
      nodeId: boss.id,
      result: "failed",
      createdBy: "teacher",
    });
    expect(failed.nodeCompleted).toBe(false);
    expect(failed.attempts).toBe(1);
    expect(failed.baseReward).toBeNull();
    expect(await db.studentProfiles.get("profile_s1")).toMatchObject({
      coinsBalance: before?.coinsBalance,
      xp: before?.xp,
    });
    let bossProgress = await db.studentNodeProgress
      .where("studentId").equals("s1").filter((p) => p.nodeId === boss.id).first();
    expect(bossProgress?.status).not.toBe("completed");

    const passed = await recordBossResult({
      studentId: "s1",
      nodeId: boss.id,
      result: "passed_with_bonus",
      createdBy: "teacher",
    });
    expect(passed.nodeCompleted).toBe(true);
    expect(passed.attempts).toBe(2);
    expect(passed.baseReward).not.toBeNull();
    expect(passed.bonusReward).not.toBeNull();
    const bossTransactions = (await db.rewardTransactions.toArray())
      .filter((tx) => tx.source === "boss" && tx.rewardKind === "coins")
      .sort((a, b) => a.amount - b.amount);
    expect(bossTransactions.map((tx) => tx.amount)).toEqual([50, 100]);
    expect((await db.studentAchievements.toArray()).map((item) => item.achievementId).sort()).toEqual(
      expect.arrayContaining(["ach_first_lesson", "ach_first_boss", "ach_boss_without_hints"]),
    );
    await expect(
      recordBossResult({ studentId: "s1", nodeId: boss.id, result: "passed", createdBy: "teacher" }),
    ).rejects.toThrow(/уже побежден/i);
    bossProgress = await db.studentNodeProgress
      .where("studentId").equals("s1").filter((p) => p.nodeId === boss.id).first();
    expect(bossProgress?.status).toBe("completed");
    const finalProgress = await db.studentNodeProgress
      .where("studentId").equals("s1").filter((p) => p.nodeId === finalLesson.id).first();
    expect(finalProgress?.status).toBe("available");
  });

  it("повторная проверка критериев достижений идемпотентна", async () => {
    await createStudent("s1");
    await awardReward({
      studentId: "s1",
      source: "lesson_attendance",
      sourceId: "lesson-x",
      tier: "standard",
      coins: 25,
      xp: 20,
      reason: "Урок",
      createdBy: "teacher",
    });
    const first = await evaluateAchievements("s1");
    expect(first.some((item) => item.achievementId === "ach_first_lesson")).toBe(true);
    const txCount = await db.rewardTransactions.count();
    const second = await evaluateAchievements("s1");
    expect(second).toHaveLength(0);
    expect(await db.rewardTransactions.count()).toBe(txCount);
    const states = await getAchievementStates("s1");
    expect(states.find((state) => state.achievement.code === "first_lesson")?.studentAchievement).not.toBeNull();
  });
});

describe("characterService", () => {
  it("покупает косметику, запрещает повторную покупку и переключает экипировку слота", async () => {
    await createStudent("s1");
    await awardReward({
      studentId: "s1",
      source: "lesson_attendance",
      sourceId: "lesson-shop",
      tier: "standard",
      coins: 100,
      xp: 10,
      reason: "Старт",
      createdBy: "teacher",
    });
    const first = await purchaseItem("s1", "item_badge_star");
    expect(first.equipped).toBe(true);
    expect((await db.studentProfiles.get("profile_s1"))?.coinsBalance).toBe(70);
    await expect(purchaseItem("s1", "item_badge_star")).rejects.toThrow(/уже есть/);
    expect((await db.studentProfiles.get("profile_s1"))?.coinsBalance).toBe(70);
    const second = await purchaseItem("s1", "item_badge_flame");
    expect(second.equipped).toBe(false);
    await equipItem("s1", "item_badge_flame");
    const inventory = await db.studentInventoryItems.where("studentId").equals("s1").toArray();
    expect(inventory.find((item) => item.itemId === "item_badge_star")?.equipped).toBe(false);
    expect(inventory.find((item) => item.itemId === "item_badge_flame")?.equipped).toBe(true);
    await expect(purchaseItem("s1", "item_avatar_owl")).rejects.toThrow(/Недостаточно монет/);
    expect((await db.studentProfiles.get("profile_s1"))?.coinsBalance).toBe(25);
    const entries = await getInventoryWithItems("s1");
    expect(entries).toHaveLength(2);

    const debit = await applyManualAdjustment({
      studentId: "s1",
      rewardKind: "coins",
      amount: -25,
      reason: "Тестовое обнуление",
      createdBy: "teacher",
    });
    expect(debit.amount).toBe(-25);
    await expect(purchaseItem("s1", "item_badge_star")).rejects.toThrow(/уже есть/);
  });
});

describe("seedDemoCourse", () => {
  it("создаёт демо-курс только по явному вызову и повторно не дублирует", async () => {
    expect(await db.courses.count()).toBe(0);
    const first = await seedDemoCourse();
    const second = await seedDemoCourse();
    expect(second.id).toBe(first.id);
    expect(await db.courses.count()).toBe(1);
    expect(await db.courseNodes.where("courseId").equals(first.id).count()).toBe(5);
    const nodes = await getCourseNodes(first.id);
    expect(validateCourseGraph(nodes).valid).toBe(true);
  });
});
