import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../shared/db/appDb";
import { ensureLearningProfiles } from "../shared/db/bootstrap";
import { exportJson, importJson } from "../shared/services/backupService";
import { awardReward, getRewardTransactions } from "../shared/services/rewardService";
import { createHomework } from "../shared/services/homeworkService";
import type { LessonOverride, RecurringLesson } from "../entities/lesson/model";
import type { PaymentRecord } from "../entities/payment/model";
import type { Student } from "../entities/student/model";
import { defaultSettings } from "../entities/settings/model";

const studentActive: Student = {
  id: "s-active",
  name: "Активная ученица",
  contacts: "+7 900 000-00-01",
  notes: "Готовится к экзамену",
  defaultHourlyRate: 2500,
  isActive: true,
  createdAt: "2026-01-05T10:00:00.000Z",
};
const studentArchived: Student = {
  id: "s-archived",
  name: "Архивный ученик",
  contacts: "",
  notes: "",
  defaultHourlyRate: 1800,
  isActive: false,
  createdAt: "2025-09-01T10:00:00.000Z",
};
const payment: PaymentRecord = {
  id: "pay-1",
  studentId: "s-active",
  lessonOverrideId: "lesson-paid",
  amount: 2500,
  paidAt: "2026-02-01T12:00:00.000Z",
  createdAt: "2026-02-01T12:00:00.000Z",
};
const lessonPaid: LessonOverride = {
  id: "lesson-paid",
  title: "Проведённый урок",
  startsAt: "2026-02-01T10:00:00.000Z",
  durationMin: 60,
  status: "completed",
  isRegisteredInSelfEmployment: true,
  notes: "Разобрали задачи",
  participantCharges: [
    {
      studentId: "s-active",
      hourlyRateSnapshot: 2500,
      finalPrice: 2500,
      isPaid: true,
      paidAt: "2026-02-01T12:00:00.000Z",
      paymentId: "pay-1",
    },
  ],
  createdAt: "2026-02-01T09:00:00.000Z",
  updatedAt: "2026-02-01T12:00:00.000Z",
};
const lessonScheduled: LessonOverride = {
  id: "lesson-scheduled",
  title: "Будущий урок",
  startsAt: "2026-03-01T10:00:00.000Z",
  durationMin: 90,
  status: "scheduled",
  isRegisteredInSelfEmployment: true,
  notes: "",
  participantCharges: [
    {
      studentId: "s-active",
      hourlyRateSnapshot: 2500,
      finalPrice: 3750,
      isPaid: false,
      paidAt: null,
      paymentId: null,
    },
  ],
  createdAt: "2026-02-10T09:00:00.000Z",
  updatedAt: "2026-02-10T09:00:00.000Z",
};

function makeLegacyBackup(): string {
  return JSON.stringify({
    version: 3,
    exportedAt: "2026-02-15T09:00:00.000Z",
    students: [studentActive, studentArchived],
    recurringLessons: [] as RecurringLesson[],
    lessonOverrides: [lessonPaid, lessonScheduled],
    payments: [payment],
    settings: [defaultSettings],
  });
}

beforeEach(async () => {
  await db.delete();
  await db.open();
});

afterAll(async () => {
  await db.delete();
});

describe("миграция Dexie v2 → v3", () => {
  it("создаёт ровно один профиль на активного ученика и не меняет финансы", async () => {
    db.close();
    await db.delete();
    const legacy = new Dexie("tutor-flow-db");
    legacy.version(2).stores({
      students: "id, name, isActive, createdAt",
      recurringLessons: "id, weekday, startDate, endDate, createdAt",
      lessonOverrides: "id, seriesId, occurrenceKey, startsAt, status, updatedAt",
      payments: "id, studentId, lessonOverrideId, paidAt, createdAt, [lessonOverrideId+studentId]",
      settings: "id",
    });
    await legacy.open();
    await legacy.table("students").bulkPut([studentActive, studentArchived]);
    await legacy.table("payments").bulkPut([payment]);
    await legacy.table("lessonOverrides").bulkPut([lessonPaid, lessonScheduled]);
    legacy.close();

    await db.open();
    const profiles = await db.studentProfiles.toArray();
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toMatchObject({
      studentId: "s-active",
      displayName: "Активная ученица",
      level: 1,
      xp: 0,
      coinsBalance: 0,
    });
    expect(await db.rewardTransactions.count()).toBe(0);
    expect(await db.payments.toArray()).toEqual([payment]);
    expect(await db.lessonOverrides.toArray()).toEqual([lessonPaid, lessonScheduled]);

    // Повторный bootstrap не дублирует профиль и не трогает накопленные значения.
    const first = profiles[0];
    await db.studentProfiles.put({ ...first, coinsBalance: 25, xp: 20 });
    await ensureLearningProfiles();
    await ensureLearningProfiles();
    const afterRepeat = await db.studentProfiles.toArray();
    expect(afterRepeat).toHaveLength(1);
    expect(afterRepeat[0]).toMatchObject({ coinsBalance: 25, xp: 20 });
  });
});

describe("backup: старые и новые форматы", () => {
  it("импортирует старый backup без learning-таблиц, сохраняет оплаты/уроки и не создаёт курсы", async () => {
    await db.rewardTransactions.add({
      id: "old-tx",
      studentId: "s-active",
      source: "manual_adjustment",
      sourceId: "old",
      rewardKind: "coins",
      amount: 5,
      tier: null,
      reason: "Старые данные не должны пережить восстановление",
      reversalOfId: null,
      createdBy: "teacher",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    await importJson(makeLegacyBackup());

    expect(await db.payments.toArray()).toEqual([payment]);
    const lessons = await db.lessonOverrides.toArray();
    expect(lessons).toHaveLength(2);
    const paid = lessons.find((lesson) => lesson.id === "lesson-paid");
    expect(paid?.status).toBe("completed");
    expect(paid?.isRegisteredInSelfEmployment).toBe(true);
    expect(paid?.participantCharges[0]).toMatchObject({
      studentId: "s-active",
      finalPrice: 2500,
      isPaid: true,
      paymentId: "pay-1",
    });
    const scheduled = lessons.find((lesson) => lesson.id === "lesson-scheduled");
    expect(scheduled?.status).toBe("scheduled");
    expect(scheduled?.participantCharges[0]).toMatchObject({ finalPrice: 3750, isPaid: false });

    expect(await db.rewardTransactions.count()).toBe(0);
    expect(await db.courses.count()).toBe(0);
    expect(await db.homeworkAssignments.count()).toBe(0);
    expect(await db.levelUpEvents.count()).toBe(0);
    const profiles = await db.studentProfiles.toArray();
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toMatchObject({ studentId: "s-active", coinsBalance: 0, xp: 0, level: 1 });
    // Каталоги достижений и косметики созданы, но наград за них нет.
    expect(await db.achievements.count()).toBeGreaterThan(0);
    expect(await db.characterItems.count()).toBeGreaterThan(0);
    expect(await db.studentAchievements.count()).toBe(0);
  });

  it("экспортирует schemaVersion 3 и переносит ledger без дублей при повторном импорте", async () => {
    await importJson(makeLegacyBackup());
    await awardReward({
      studentId: "s-active",
      source: "lesson_attendance",
      sourceId: "lesson-paid",
      tier: "standard",
      coins: 25,
      xp: 20,
      reason: "Посещение урока",
      createdBy: "teacher",
    });
    const raw = await exportJson();
    const exported = JSON.parse(raw) as Record<string, unknown>;
    expect(exported.version).toBe(4);
    expect(exported.schemaVersion).toBe(3);
    for (const table of [
      "studentProfiles",
      "courses",
      "courseNodes",
      "studentNodeProgress",
      "lessonAttendances",
      "homeworkAssignments",
      "homeworkSubmissions",
      "rewardTransactions",
      "achievements",
      "studentAchievements",
      "characterItems",
      "studentInventoryItems",
      "bossAttempts",
      "levelUpEvents",
    ]) {
      expect(Array.isArray(exported[table])).toBe(true);
    }
    expect((exported.studentProfiles as Array<{ studentId: string; coinsBalance: number }>)[0]).toMatchObject({
      studentId: "s-active",
      coinsBalance: 25,
    });
    expect((exported.payments as PaymentRecord[])[0]).toEqual(payment);

    // Повторный импорт того же файла не удваивает ledger и не сбрасывает профиль.
    await importJson(raw);
    expect(await db.rewardTransactions.count()).toBe(2);
    expect(await db.payments.count()).toBe(1);
    expect((await db.studentProfiles.toArray())[0]).toMatchObject({
      studentId: "s-active",
      coinsBalance: 25,
      xp: 20,
    });
    // После импорта backup с наградой за урок достижение first_lesson не выдаётся задним числом.
    expect(await db.studentAchievements.count()).toBe(0);
    const balanceEvents = (await getRewardTransactions("s-active")).filter((tx) => tx.rewardKind === "coins");
    expect(balanceEvents).toHaveLength(1);
  });

  it("отклоняет повреждённые learning-записи и неподдерживаемую версию схемы, не меняя текущие данные", async () => {
    await createCurrentData();
    const bad = JSON.parse(makeLegacyBackup());
    bad.version = 4;
    bad.schemaVersion = 3;
    bad.studentProfiles = [{ id: "broken" }];
    await expect(importJson(JSON.stringify(bad))).rejects.toThrow(/studentProfiles/);
    const wrongSchema = JSON.parse(makeLegacyBackup());
    wrongSchema.version = 3;
    wrongSchema.schemaVersion = 3;
    await expect(importJson(JSON.stringify(wrongSchema))).rejects.toThrow(/schemaVersion 3 требует версию файла 4/);
    const tooNew = JSON.parse(makeLegacyBackup());
    tooNew.version = 4;
    tooNew.schemaVersion = 99;
    await expect(importJson(JSON.stringify(tooNew))).rejects.toThrow(/Неподдерживаемая версия схемы/);
    await expect(importJson("{not json")).rejects.toThrow(/корректным JSON/);
    expect(await db.students.count()).toBe(1);
    expect(await db.studentProfiles.count()).toBe(1);
  });

  it("экспортирует и импортирует ещё не отправленное ДЗ с ревизией 0", async () => {
    await importJson(makeLegacyBackup());
    const assignment = await createHomework({
      studentId: "s-active",
      title: "Черновое ДЗ",
      description: "Пока без ответа",
    });
    expect(assignment.revision).toBe(0);

    const raw = await exportJson();
    await importJson(raw);

    const restored = await db.homeworkAssignments.get(assignment.id);
    expect(restored).toMatchObject({ id: assignment.id, revision: 0, status: "assigned" });
  });
});

async function createCurrentData() {
  await db.students.put(studentActive);
  await ensureLearningProfiles();
}
