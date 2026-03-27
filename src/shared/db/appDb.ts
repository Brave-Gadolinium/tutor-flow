import Dexie, { type Table } from "dexie";
import type { LessonOverride, RecurringLesson } from "../../entities/lesson/model";
import type { PaymentRecord } from "../../entities/payment/model";
import type { AppSettings } from "../../entities/settings/model";
import { defaultSettings } from "../../entities/settings/model";
import type { Student } from "../../entities/student/model";

class TutorPlannerDb extends Dexie {
  students!: Table<Student, string>;
  recurringLessons!: Table<RecurringLesson, string>;
  lessonOverrides!: Table<LessonOverride, string>;
  payments!: Table<PaymentRecord, string>;
  settings!: Table<AppSettings, string>;

  constructor() {
    super("tutor-flow-db");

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
  }
}

export const db = new TutorPlannerDb();

export async function ensureAppSettings() {
  const existing = await db.settings.get("app");
  if (!existing) {
    await db.settings.put(defaultSettings);
  }
}

