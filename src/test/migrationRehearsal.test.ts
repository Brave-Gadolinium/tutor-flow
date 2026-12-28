import "fake-indexeddb/auto";
import Dexie from "dexie";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../shared/db/appDb";
import { ensureAppData } from "../shared/db/bootstrap";
import { ensureShowcaseSeed } from "../shared/db/showcaseSeed";
import { closeStudentDebt, getStudentDebt } from "../shared/services/billingService";
import { exportJson, importJson } from "../shared/services/backupService";
import type { HomeworkAttachment, RewardTransaction } from "../entities/learning/model";
import type { LessonOverride, ParticipantCharge, RecurringLesson } from "../entities/lesson/model";
import type { PaymentRecord } from "../entities/payment/model";
import type { Student } from "../entities/student/model";

const DB_NAME = "tutor-flow-db";
const T0 = "2026-01-05T09:00:00.000Z";
const PAID_AT = "2026-01-12T11:00:00.000Z";

const TABLE_NAMES = [
  "students",
  "recurringLessons",
  "lessonOverrides",
  "settings",
  "payments",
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
] as const;

type TableName = (typeof TABLE_NAMES)[number];
type Row = Record<string, any>;
type Snapshot = Record<TableName, Row[]>;

const studentActive: Student = {
  id: "s-active",
  name: "Анна Синтетическая",
  contacts: "anna@example.test",
  notes: "Подготовка к экзамену",
  defaultHourlyRate: 2400,
  isActive: true,
  createdAt: T0,
};

const studentSecond: Student = {
  id: "s-second",
  name: "Борис Синтетический",
  contacts: "",
  notes: "",
  defaultHourlyRate: 1500,
  isActive: true,
  createdAt: T0,
};

const studentArchived: Student = {
  id: "s-archived",
  name: "Вера Архивная",
  contacts: "",
  notes: "Историю нельзя удалять",
  defaultHourlyRate: 1200,
  isActive: false,
  createdAt: T0,
};

const legacySeries: RecurringLesson = {
  id: "series-old",
  title: "Старая серия",
  weekday: 1,
  startTime: "10:00",
  durationMin: 60,
  startDate: "2026-01-05",
  endDate: null,
  participantIds: ["s-active", "s-second"],
  notes: "Создано до v2",
  createdAt: T0,
};

function charge(studentId: string, rate: number, durationMin: number, isPaid = false): ParticipantCharge {
  return {
    studentId,
    hourlyRateSnapshot: rate,
    finalPrice: Math.round((rate * durationMin) / 60),
    isPaid,
    paidAt: isPaid ? PAID_AT : null,
    paymentId: null,
  };
}

const legacyPaidLesson: LessonOverride = {
  id: "lo-paid",
  title: "Оплаченный урок из v1",
  startsAt: "2026-01-12T10:00:00.000Z",
  durationMin: 60,
  status: "completed",
  isRegisteredInSelfEmployment: true,
  notes: "Оплачен до появления таблицы payments",
  participantCharges: [charge("s-active", 2400, 60, true)],
  createdAt: T0,
  updatedAt: PAID_AT,
  seriesId: "series-old",
  occurrenceKey: "2026-01-12T10:00:00.000Z|series-old",
};

const legacyDebtLesson: LessonOverride = {
  id: "lo-debt",
  title: "Долг из v1",
  startsAt: "2026-01-19T10:00:00.000Z",
  durationMin: 60,
  status: "completed",
  isRegisteredInSelfEmployment: false,
  notes: "Два ученика, оплаты ещё не было",
  participantCharges: [charge("s-active", 1800, 60), charge("s-second", 1500, 60)],
  createdAt: T0,
  updatedAt: PAID_AT,
  seriesId: "series-old",
  occurrenceKey: "2026-01-19T10:00:00.000Z|series-old",
};

const legacyCancelledLesson: LessonOverride = {
  id: "lo-cancelled",
  title: "Отменённый урок из v1",
  startsAt: "2026-01-26T10:00:00.000Z",
  durationMin: 60,
  status: "cancelled",
  isRegisteredInSelfEmployment: true,
  notes: "",
  participantCharges: [],
  createdAt: T0,
  updatedAt: PAID_AT,
};

const legacyScheduledLesson: LessonOverride = {
  id: "lo-scheduled",
  title: "Запланированный урок из v1",
  startsAt: "2026-02-02T10:00:00.000Z",
  durationMin: 90,
  status: "scheduled",
  isRegisteredInSelfEmployment: true,
  notes: "",
  participantCharges: [charge("s-active", 2400, 90)],
  createdAt: T0,
  updatedAt: T0,
};

const legacyV1Lessons = [
  legacyPaidLesson,
  legacyDebtLesson,
  legacyCancelledLesson,
  legacyScheduledLesson,
];

const legacyAttendance: LessonOverride = {
  id: "lo-attendance",
  title: "Урок с посещаемостью",
  startsAt: "2026-01-13T10:00:00.000Z",
  durationMin: 60,
  status: "completed",
  isRegisteredInSelfEmployment: true,
  notes: "",
  participantCharges: [charge("s-second", 1500, 60)],
  createdAt: T0,
  updatedAt: PAID_AT,
};

const legacyV3Schema = {
  students: "id, name, isActive, createdAt",
  recurringLessons: "id, weekday, startDate, endDate, createdAt",
  lessonOverrides: "id, seriesId, occurrenceKey, startsAt, status, updatedAt",
  payments:
    "id, studentId, lessonOverrideId, paidAt, createdAt, [lessonOverrideId+studentId]",
  settings: "id",
  studentProfiles: "id, studentId, currentCourseId, currentNodeId",
  courses: "id, isActive, createdAt",
  courseNodes: "id, courseId, position, kind",
  studentNodeProgress: "id, studentId, nodeId, status, [studentId+nodeId]",
  lessonAttendances:
    "id, lessonOverrideId, studentId, status, [lessonOverrideId+studentId]",
  homeworkAssignments: "id, studentId, lessonOverrideId, courseNodeId, status, dueAt",
  homeworkSubmissions: "id, assignmentId, revision, [assignmentId+revision]",
  rewardTransactions:
    "id, studentId, source, sourceId, rewardKind, reversalOfId, createdAt, [source+sourceId], idempotencyKey",
  achievements: "id, code",
  studentAchievements: "id, studentId, achievementId, [studentId+achievementId]",
  characterItems: "id, code, slot, isActive",
  studentInventoryItems: "id, studentId, itemId, equipped, [studentId+itemId]",
  bossAttempts: "id, studentId, nodeId, lessonOverrideId, createdAt",
  levelUpEvents: "id, studentId, xpTransactionId, createdAt",
};

async function freshDb() {
  db.close();
  await db.delete();
  await db.open();
}

async function snapshot(): Promise<Snapshot> {
  const entries = await Promise.all(
    TABLE_NAMES.map(async (name) => [name, await db.table(name).toArray()] as const),
  );
  return Object.fromEntries(entries) as unknown as Snapshot;
}

function canonical(rows: Row[]) {
  return rows
    .slice()
    .sort((a, b) => String(a.id).localeCompare(String(b.id)))
    .map((row) => JSON.stringify(row));
}

function canonicalSnapshot(data: Snapshot) {
  return Object.fromEntries(
    TABLE_NAMES.map((name) => [name, canonical(data[name])]),
  ) as Record<TableName, string[]>;
}

function ids(rows: Row[]) {
  return new Set(rows.map((row) => String(row.id)));
}

/** Проверяет ссылочную целостность и денежные/игровые инварианты снимка. */
function checkInvariants(data: Snapshot) {
  const idSets = Object.fromEntries(
    TABLE_NAMES.map((name) => [name, ids(data[name])]),
  ) as Record<TableName, Set<string>>;

  data.payments.forEach((payment) => {
    expect(idSets.students.has(payment.studentId)).toBe(true);
    expect(idSets.lessonOverrides.has(payment.lessonOverrideId)).toBe(true);
    const lesson = data.lessonOverrides.find((item) => item.id === payment.lessonOverrideId);
    const matchingCharge = lesson?.participantCharges.find(
      (item: ParticipantCharge) =>
        item.studentId === payment.studentId && item.paymentId === payment.id,
    );
    expect(matchingCharge).toBeTruthy();
    expect(matchingCharge?.isPaid).toBe(true);
    expect(matchingCharge?.finalPrice).toBe(payment.amount);
    expect(payment.amount).toBeGreaterThan(0);
  });

  data.lessonOverrides.forEach((lesson) => {
    if (lesson.seriesId) expect(idSets.recurringLessons.has(lesson.seriesId)).toBe(true);
    lesson.participantCharges.forEach((item: ParticipantCharge) => {
      expect(idSets.students.has(item.studentId)).toBe(true);
      if (item.isPaid) {
        const paymentId = item.paymentId;
        expect(paymentId).toBeTruthy();
        if (paymentId) expect(idSets.payments.has(paymentId)).toBe(true);
      } else {
        expect(item.paymentId ?? null).toBeNull();
      }
    });
  });
  data.recurringLessons.forEach((series) => {
    series.participantIds.forEach((studentId: string) => {
      expect(idSets.students.has(studentId)).toBe(true);
    });
  });
  data.homeworkAssignments.forEach((item) => {
    expect(idSets.students.has(item.studentId)).toBe(true);
    if (item.lessonOverrideId) expect(idSets.lessonOverrides.has(item.lessonOverrideId)).toBe(true);
    if (item.courseNodeId) expect(idSets.courseNodes.has(item.courseNodeId)).toBe(true);
  });
  data.homeworkSubmissions.forEach((item) => {
    expect(idSets.homeworkAssignments.has(item.assignmentId)).toBe(true);
  });
  data.lessonAttendances.forEach((item) => {
    expect(idSets.lessonOverrides.has(item.lessonOverrideId)).toBe(true);
    expect(idSets.students.has(item.studentId)).toBe(true);
  });
  data.studentNodeProgress.forEach((item) => {
    expect(idSets.students.has(item.studentId)).toBe(true);
    expect(idSets.courseNodes.has(item.nodeId)).toBe(true);
  });
  data.studentAchievements.forEach((item) => {
    expect(idSets.students.has(item.studentId)).toBe(true);
    expect(idSets.achievements.has(item.achievementId)).toBe(true);
    if (item.rewardTransactionId) {
      expect(idSets.rewardTransactions.has(item.rewardTransactionId)).toBe(true);
    }
  });
  data.studentInventoryItems.forEach((item) => {
    expect(idSets.students.has(item.studentId)).toBe(true);
    expect(idSets.characterItems.has(item.itemId)).toBe(true);
  });
  data.bossAttempts.forEach((item) => {
    expect(idSets.students.has(item.studentId)).toBe(true);
    expect(idSets.courseNodes.has(item.nodeId)).toBe(true);
    if (item.lessonOverrideId) expect(idSets.lessonOverrides.has(item.lessonOverrideId)).toBe(true);
  });
  data.levelUpEvents.forEach((item) => {
    expect(idSets.students.has(item.studentId)).toBe(true);
    expect(idSets.rewardTransactions.has(item.xpTransactionId)).toBe(true);
  });

  data.rewardTransactions.forEach((item) => {
    expect(idSets.students.has(item.studentId)).toBe(true);
    if (item.reversalOfId) expect(idSets.rewardTransactions.has(item.reversalOfId)).toBe(true);
  });
  data.studentProfiles.forEach((profile) => {
    expect(idSets.students.has(profile.studentId)).toBe(true);
    const ledger = data.rewardTransactions.filter((item) => item.studentId === profile.studentId);
    const sum = (kind: "coins" | "xp") =>
      ledger.filter((item) => item.rewardKind === kind).reduce((total, item) => total + item.amount, 0);
    expect(profile.coinsBalance).toBe(sum("coins"));
    expect(profile.xp).toBe(sum("xp"));
  });
}

beforeEach(async () => {
  await freshDb();
});

afterAll(async () => {
  db.close();
  await db.delete();
});

describe("репетиция миграции v1 → v4", () => {
  it("переносит финансы, создаёт активные профили и переживает повторный запуск", async () => {
    db.close();
    await db.delete();
    const legacy = new Dexie(DB_NAME);
    legacy.version(1).stores({
      students: "id, name, isActive, createdAt",
      recurringLessons: "id, weekday, startDate, endDate, createdAt",
      lessonOverrides: "id, seriesId, occurrenceKey, startsAt, status, updatedAt",
      settings: "id",
    });
    await legacy.open();
    await legacy.table("students").bulkPut([studentActive, studentSecond, studentArchived]);
    await legacy.table("recurringLessons").bulkPut([legacySeries]);
    await legacy.table("lessonOverrides").bulkPut(legacyV1Lessons);
    legacy.close();

    await db.open();
    await ensureAppData();

    expect(await db.students.toArray()).toHaveLength(3);
    expect(await db.students.get("s-archived")).toEqual(studentArchived);
    expect(await db.recurringLessons.toArray()).toEqual([legacySeries]);

    const lessons = await db.lessonOverrides.toArray();
    expect(lessons).toHaveLength(4);
    expect(lessons.find((item) => item.id === "lo-debt")).toMatchObject({
      status: "completed",
      participantCharges: [
        expect.objectContaining({ studentId: "s-active", finalPrice: 1800, isPaid: false }),
        expect.objectContaining({ studentId: "s-second", finalPrice: 1500, isPaid: false }),
      ],
    });

    // Старая отметка об оплате получает одну запись payments и ссылку paymentId.
    const paidAfter = lessons.find((item) => item.id === "lo-paid");
    const payments = await db.payments.toArray();
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      studentId: "s-active",
      lessonOverrideId: "lo-paid",
      amount: 2400,
      paidAt: PAID_AT,
    });
    expect(paidAfter?.participantCharges[0]).toMatchObject({
      isPaid: true,
      finalPrice: 2400,
      paymentId: payments[0].id,
    });

    const profiles = await db.studentProfiles.toArray();
    expect(profiles.map((item) => item.studentId).sort()).toEqual(["s-active", "s-second"]);
    expect(profiles.every((item) => item.level === 1 && item.xp === 0 && item.coinsBalance === 0)).toBe(true);
    expect(await db.students.get("s-archived")).toBeDefined();
    expect(await db.studentProfiles.where("studentId").equals("s-archived").count()).toBe(0);
    expect(await db.courses.count()).toBe(0);
    expect(await db.rewardTransactions.count()).toBe(0);
    expect(await db.achievements.count()).toBe(7);
    expect(await db.characterItems.count()).toBe(20);
    expect(await db.settings.get("app")).toMatchObject({ id: "app" });
    expect(await getStudentDebt("s-active")).toBe(1800);
    expect(await getStudentDebt("s-second")).toBe(1500);

    // Повторный запуск bootstrap не создаёт дублей и не меняет ссылки/остатки.
    const beforeRepeat = canonicalSnapshot(await snapshot());
    await ensureAppData();
    expect(canonicalSnapshot(await snapshot())).toEqual(beforeRepeat);

    // Основной сценарий после миграции: закрытие долга старого ученика.
    await closeStudentDebt("s-active");
    expect(await getStudentDebt("s-active")).toBe(0);
    expect(await getStudentDebt("s-second")).toBe(1500);
    const paymentsAfterClose = await db.payments.toArray();
    expect(paymentsAfterClose).toHaveLength(2);
    expect(paymentsAfterClose.map((item) => item.amount).sort((a, b) => a - b)).toEqual([1800, 2400]);
    await closeStudentDebt("s-active");
    expect(await db.payments.count()).toBe(2);
  });
});

describe("репетиция миграции v2 → v4", () => {
  it("сохраняет существующую оплату и её связь, не создавая вторую запись", async () => {
    const payment: PaymentRecord = {
      id: "pay-existing",
      studentId: "s-active",
      lessonOverrideId: "lo-existing",
      amount: 2400,
      paidAt: PAID_AT,
      createdAt: PAID_AT,
    };
    const paidLesson: LessonOverride = {
      ...legacyPaidLesson,
      id: "lo-existing",
      participantCharges: [
        {
          ...charge("s-active", 2400, 60, true),
          paymentId: "pay-existing",
        },
      ],
    };
    db.close();
    await db.delete();
    const legacy = new Dexie(DB_NAME);
    legacy.version(2).stores({
      students: "id, name, isActive, createdAt",
      recurringLessons: "id, weekday, startDate, endDate, createdAt",
      lessonOverrides: "id, seriesId, occurrenceKey, startsAt, status, updatedAt",
      payments:
        "id, studentId, lessonOverrideId, paidAt, createdAt, [lessonOverrideId+studentId]",
      settings: "id",
    });
    await legacy.open();
    await legacy.table("students").bulkPut([studentActive]);
    await legacy.table("lessonOverrides").bulkPut([paidLesson]);
    await legacy.table("payments").bulkPut([payment]);
    legacy.close();

    await db.open();
    await ensureAppData();

    expect(await db.payments.toArray()).toEqual([payment]);
    const storedLesson = await db.lessonOverrides.get("lo-existing");
    expect(storedLesson?.participantCharges[0]).toMatchObject({
      isPaid: true,
      finalPrice: 2400,
      paymentId: "pay-existing",
    });
    const profile = await db.studentProfiles.where("studentId").equals("s-active").first();
    expect(profile).toMatchObject({ displayName: "Анна Синтетическая", level: 1, xp: 0, coinsBalance: 0 });
    await ensureAppData();
    expect(await db.payments.toArray()).toEqual([payment]);
  });
});

describe("репетиция миграции v3 → v4", () => {
  it("добавляет пустые attachments, сохраняя ревизии, тексты, профиль и награды", async () => {
    const assignment = {
      id: "hw-old",
      studentId: "s-active",
      lessonOverrideId: "lo-attendance",
      courseNodeId: null,
      title: "Домашнее задание из v3",
      description: "Без поля attachments",
      dueAt: "2026-01-20T10:00:00.000Z",
      status: "submitted",
      submissionText: "Ответ ученика",
      submissionUrl: "",
      teacherComment: "",
      reviewedAt: null,
      createdAt: T0,
      updatedAt: PAID_AT,
      revision: 2,
      rewardRevision: null,
      coinsAwarded: 0,
      xpAwarded: 0,
      rewardTier: null,
      submittedAt: PAID_AT,
    };
    const submission = {
      id: "sub-old",
      assignmentId: "hw-old",
      revision: 2,
      submissionText: "Ответ ученика",
      submissionUrl: "",
      submittedAt: PAID_AT,
      reviewedAt: null,
      teacherComment: "",
      rewardTier: null,
      coinsAwarded: 0,
      xpAwarded: 0,
    };
    const profile = {
      id: "profile_s-active",
      studentId: "s-active",
      displayName: "Анна Синтетическая",
      avatarId: "avatar-explorer",
      characterClass: "Исследователь",
      level: 3,
      xp: 40,
      coinsBalance: 125,
      currentCourseId: null,
      currentNodeId: null,
      createdAt: T0,
      updatedAt: T0,
    };
    const reward: RewardTransaction = {
      id: "tx-old",
      studentId: "s-active",
      source: "manual_adjustment",
      sourceId: "legacy",
      rewardKind: "coins",
      amount: 125,
      tier: null,
      reason: "Без изменений",
      reversalOfId: null,
      createdBy: "teacher",
      createdAt: T0,
    };
    const xpReward: RewardTransaction = {
      ...reward,
      id: "tx-old-xp",
      rewardKind: "xp",
      amount: 40,
    };

    db.close();
    await db.delete();
    const legacy = new Dexie(DB_NAME);
    legacy.version(3).stores({
      students: "id, name, isActive, createdAt",
      lessonOverrides: "id, seriesId, occurrenceKey, startsAt, status, updatedAt",
      payments:
        "id, studentId, lessonOverrideId, paidAt, createdAt, [lessonOverrideId+studentId]",
      settings: "id",
      studentProfiles: "id, studentId, currentCourseId, currentNodeId",
      homeworkAssignments: "id, studentId, lessonOverrideId, courseNodeId, status, dueAt",
      homeworkSubmissions: "id, assignmentId, revision, [assignmentId+revision]",
      rewardTransactions:
        "id, studentId, source, sourceId, rewardKind, reversalOfId, createdAt, [source+sourceId], idempotencyKey",
    });
    await legacy.open();
    await legacy.table("students").bulkPut([studentActive]);
    await legacy.table("lessonOverrides").bulkPut([legacyAttendance]);
    await legacy.table("studentProfiles").bulkPut([profile]);
    await legacy.table("homeworkAssignments").bulkPut([assignment]);
    await legacy.table("homeworkSubmissions").bulkPut([submission]);
    await legacy.table("rewardTransactions").bulkPut([reward, xpReward]);
    legacy.close();

    await db.open();
    await ensureAppData();

    const assignmentAfter = await db.homeworkAssignments.get("hw-old");
    const submissionAfter = await db.homeworkSubmissions.get("sub-old");
    expect(assignmentAfter).toMatchObject({
      title: "Домашнее задание из v3",
      revision: 2,
      submissionText: "Ответ ученика",
      attachments: [],
    });
    expect(submissionAfter).toMatchObject({
      assignmentId: "hw-old",
      revision: 2,
      submissionText: "Ответ ученика",
      attachments: [],
    });
    expect(await db.studentProfiles.get("profile_s-active")).toEqual(profile);
    expect(await db.rewardTransactions.toArray()).toEqual(
      expect.arrayContaining([reward, xpReward]),
    );
    expect(await db.rewardTransactions.count()).toBe(2);
    expect(await db.homeworkAssignments.count()).toBe(1);
    expect(await db.homeworkSubmissions.count()).toBe(1);

    const beforeRepeat = canonicalSnapshot(await snapshot());
    await ensureAppData();
    expect(canonicalSnapshot(await snapshot())).toEqual(beforeRepeat);
  });
});

describe("репетиция резервного копирования и восстановления", () => {
  it("проходит полный цикл по 19 таблицам, переживает сбой импорта и даёт повторить попытку", async () => {
    await ensureShowcaseSeed();
    await ensureAppData();

    // Заполняем три пустые в showcase таблицы и добавляем вложение v4.
    const firstNode = await db.courseNodes.orderBy("position").first();
    const bossNode = await db.courseNodes.filter((item) => item.kind === "boss").first();
    const firstLesson = await db.lessonOverrides.orderBy("id").first();
    const xpTransaction = await db.rewardTransactions
      .filter((item) => item.studentId === "showcase-artem" && item.rewardKind === "xp")
      .first();
    expect(firstNode).toBeDefined();
    expect(firstLesson).toBeDefined();
    expect(xpTransaction).toBeDefined();

    await db.recurringLessons.put({
      id: "rehearsal-series",
      title: "Синтетическая серия репетиции",
      weekday: 2,
      startTime: "09:00",
      durationMin: 60,
      startDate: "2027-01-05",
      endDate: null,
      participantIds: ["showcase-artem"],
      notes: "",
      createdAt: T0,
    });
    await db.bossAttempts.put({
      id: "rehearsal-boss",
      studentId: "showcase-artem",
      nodeId: bossNode?.id ?? firstNode!.id,
      lessonOverrideId: null,
      result: "passed_with_bonus",
      createdAt: T0,
    });
    await db.levelUpEvents.put({
      id: "rehearsal-level",
      studentId: "showcase-artem",
      fromLevel: 1,
      toLevel: 2,
      xpTransactionId: xpTransaction!.id,
      createdAt: T0,
    });
    const attachment: HomeworkAttachment = {
      name: "synthetic.txt",
      mimeType: "text/plain",
      size: 18,
      dataUrl: "data:text/plain;base64,0KHQuNC90YLQtdGC0LjQutCw",
    };
    const firstAssignment = await db.homeworkAssignments.orderBy("id").first();
    const firstSubmission = await db.homeworkSubmissions.orderBy("id").first();
    expect(firstAssignment).toBeDefined();
    expect(firstSubmission).toBeDefined();
    await db.homeworkAssignments.update(firstAssignment!.id, { attachments: [attachment] });
    await db.homeworkSubmissions.update(firstSubmission!.id, { attachments: [attachment] });

    const before = await snapshot();
    for (const name of TABLE_NAMES) {
      expect(before[name].length, `таблица ${name} должна быть заполнена`).toBeGreaterThan(0);
    }
    expect(before.studentProfiles).toHaveLength(4);
    expect(before.courses).toHaveLength(1);
    expect(before.courseNodes).toHaveLength(7);
    expect(before.students).toHaveLength(4);
    expect(before.payments.reduce((sum, item) => sum + item.amount, 0)).toBe(9331);
    checkInvariants(before);

    const raw = await exportJson();
    const parsed = JSON.parse(raw);
    expect(parsed.version).toBe(4);
    expect(parsed.schemaVersion).toBe(3);
    for (const name of TABLE_NAMES) {
      expect(Array.isArray(parsed[name]), name).toBe(true);
      expect(canonical(parsed[name]), name).toEqual(canonical(before[name]));
    }
    const baseline = canonicalSnapshot(before);

    // Имитируем потерю всей локальной базы.
    await Promise.all(db.tables.map((table) => table.clear()));
    expect((await snapshot()).students).toHaveLength(0);
    await importJson(raw);
    expect(canonicalSnapshot(await snapshot())).toEqual(baseline);

    // Повторный импорт того же файла не создаёт дублей.
    await importJson(raw);
    expect(canonicalSnapshot(await snapshot())).toEqual(baseline);
    checkInvariants(await snapshot());

    // Сбой в середине транзакции: данные прошлого состояния должны уцелеть.
    // Подменяем прототип, потому что внутри транзакции Dexie использует
    // транзакционные обёртки таблиц, а не исходный экземпляр db.studentProfiles.
    const tablePrototype = Object.getPrototypeOf(db.studentProfiles) as {
      bulkPut: (this: { name: string }, ...args: unknown[]) => Promise<unknown>;
    };
    const originalBulkPut = tablePrototype.bulkPut;
    let failNextProfilesWrite = true;
    const bulkPut = vi.spyOn(tablePrototype, "bulkPut").mockImplementation(function (
      this: { name: string },
      ...args: unknown[]
    ) {
      if (failNextProfilesWrite && this.name === "studentProfiles") {
        failNextProfilesWrite = false;
        return Promise.reject(new Error("инъекция сбоя записи"));
      }
      return originalBulkPut.apply(this, args);
    });
    await expect(importJson(raw)).rejects.toThrow("инъекция сбоя записи");
    bulkPut.mockRestore();
    expect(canonicalSnapshot(await snapshot())).toEqual(baseline);

    // Повторная попытка после сбоя проходит без ручного восстановления.
    await importJson(raw);
    expect(canonicalSnapshot(await snapshot())).toEqual(baseline);

    // Повреждённый файл отклоняется до изменения текущих данных.
    const corrupted = JSON.parse(raw);
    corrupted.studentProfiles[0].studentId = "";
    await expect(importJson(JSON.stringify(corrupted))).rejects.toThrow(/Повреждён backup/);
    expect(canonicalSnapshot(await snapshot())).toEqual(baseline);
    await expect(importJson("{")).rejects.toThrow(/не является корректным JSON/);
    expect(canonicalSnapshot(await snapshot())).toEqual(baseline);
  });
});
