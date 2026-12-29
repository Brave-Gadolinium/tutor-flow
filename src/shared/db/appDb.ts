import Dexie, { type Table } from "dexie";
import {
  createDefaultStudentProfile,
  type Achievement,
  type BossAttempt,
  type CharacterItem,
  type Course,
  type CourseNode,
  type HomeworkAssignment,
  type HomeworkSubmission,
  type LessonAttendance,
  type LevelUpEvent,
  type RewardTransaction,
  type StudentAchievement,
  type StudentInventoryItem,
  type StudentNodeProgress,
  type StudentProfile,
} from "../../entities/learning/model";
import type { LessonOverride, RecurringLesson } from "../../entities/lesson/model";
import type { PaymentRecord } from "../../entities/payment/model";
import type { AppSettings } from "../../entities/settings/model";
import { defaultSettings } from "../../entities/settings/model";
import type { Student } from "../../entities/student/model";

export class TutorPlannerDb extends Dexie {
  students!: Table<Student, string>;
  recurringLessons!: Table<RecurringLesson, string>;
  lessonOverrides!: Table<LessonOverride, string>;
  payments!: Table<PaymentRecord, string>;
  settings!: Table<AppSettings, string>;
  studentProfiles!: Table<StudentProfile, string>;
  courses!: Table<Course, string>;
  courseNodes!: Table<CourseNode, string>;
  studentNodeProgress!: Table<StudentNodeProgress, string>;
  lessonAttendances!: Table<LessonAttendance, string>;
  homeworkAssignments!: Table<HomeworkAssignment, string>;
  homeworkSubmissions!: Table<HomeworkSubmission, string>;
  rewardTransactions!: Table<RewardTransaction, string>;
  achievements!: Table<Achievement, string>;
  studentAchievements!: Table<StudentAchievement, string>;
  characterItems!: Table<CharacterItem, string>;
  studentInventoryItems!: Table<StudentInventoryItem, string>;
  bossAttempts!: Table<BossAttempt, string>;
  levelUpEvents!: Table<LevelUpEvent, string>;

  constructor(name = "tutor-flow-db") {
    super(name);

    this.version(1).stores({
      students: "id, name, isActive, createdAt",
      recurringLessons: "id, weekday, startDate, endDate, createdAt",
      lessonOverrides: "id, seriesId, occurrenceKey, startsAt, status, updatedAt",
      settings: "id",
    });

    this.version(2).stores({
      students: "id, name, isActive, createdAt",
      recurringLessons: "id, weekday, startDate, endDate, createdAt",
      lessonOverrides: "id, seriesId, occurrenceKey, startsAt, status, updatedAt",
      payments:
        "id, studentId, lessonOverrideId, paidAt, createdAt, [lessonOverrideId+studentId]",
      settings: "id",
    });

    this.version(3)
      .stores({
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
        homeworkAssignments:
          "id, studentId, lessonOverrideId, courseNodeId, status, dueAt",
        homeworkSubmissions: "id, assignmentId, revision, [assignmentId+revision]",
        rewardTransactions:
          "id, studentId, source, sourceId, rewardKind, reversalOfId, createdAt, [source+sourceId], idempotencyKey",
        achievements: "id, code",
        studentAchievements:
          "id, studentId, achievementId, [studentId+achievementId]",
        characterItems: "id, code, slot, isActive",
        studentInventoryItems:
          "id, studentId, itemId, equipped, [studentId+itemId]",
        bossAttempts: "id, studentId, nodeId, lessonOverrideId, createdAt",
        levelUpEvents: "id, studentId, xpTransactionId, createdAt",
      })
      .upgrade(async (tx) => {
        const students = (await tx.table("students").toArray()) as Student[];
        const existing = (await tx.table("studentProfiles").toArray()) as StudentProfile[];
        const existingIds = new Set(existing.map((profile) => profile.studentId));
        const now = new Date().toISOString();
        const toCreate = students
          .filter((student) => student.isActive && !existingIds.has(student.id))
          .map((student) => createDefaultStudentProfile(student.id, student.name, now));
        if (toCreate.length > 0) {
          await tx.table("studentProfiles").bulkPut(toCreate);
        }
      });

    this.version(4)
      .stores({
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
        homeworkAssignments:
          "id, studentId, lessonOverrideId, courseNodeId, status, dueAt",
        homeworkSubmissions: "id, assignmentId, revision, [assignmentId+revision]",
        rewardTransactions:
          "id, studentId, source, sourceId, rewardKind, reversalOfId, createdAt, [source+sourceId], idempotencyKey",
        achievements: "id, code",
        studentAchievements:
          "id, studentId, achievementId, [studentId+achievementId]",
        characterItems: "id, code, slot, isActive",
        studentInventoryItems:
          "id, studentId, itemId, equipped, [studentId+itemId]",
        bossAttempts: "id, studentId, nodeId, lessonOverrideId, createdAt",
        levelUpEvents: "id, studentId, xpTransactionId, createdAt",
      })
      .upgrade(async (tx) => {
        const assignments = await tx.table("homeworkAssignments").toArray();
        const submissions = await tx.table("homeworkSubmissions").toArray();
        await tx.table("homeworkAssignments").bulkPut(
          assignments.map((item) => ({ ...item, attachments: item.attachments ?? [] })),
        );
        await tx.table("homeworkSubmissions").bulkPut(
          submissions.map((item) => ({ ...item, attachments: item.attachments ?? [] })),
        );
      });
  }
}

/** Отдельное имя БД нужно для изолированных тестов; рабочая схема остаётся прежней. */
export function createTutorDb(name = "tutor-flow-db") {
  return new TutorPlannerDb(name);
}

export const db = createTutorDb();

export async function ensureAppSettings() {
  const existing = await db.settings.get("app");
  if (!existing) {
    await db.settings.put(defaultSettings);
  }
}
