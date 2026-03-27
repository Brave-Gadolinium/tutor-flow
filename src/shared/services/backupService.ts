import type { LessonOverride, RecurringLesson } from "../../entities/lesson/model";
import type { PaymentRecord } from "../../entities/payment/model";
import type { AppSettings } from "../../entities/settings/model";
import type { Student } from "../../entities/student/model";
import { db } from "../db/appDb";
import { ensureAppData } from "../db/bootstrap";
import { normalizeLessonOverride } from "./scheduleService";

export interface BackupPayload {
  version: 3;
  exportedAt: string;
  students: Student[];
  recurringLessons: RecurringLesson[];
  lessonOverrides: LessonOverride[];
  payments: PaymentRecord[];
  settings: AppSettings[];
}

interface LegacyBackupPayload extends Omit<BackupPayload, "version" | "lessonOverrides"> {
  version: 2;
  lessonOverrides: Array<Omit<LessonOverride, "isRegisteredInSelfEmployment">>;
}

export async function exportJson() {
  await ensureAppData();
  const [students, recurringLessons, lessonOverrides, payments, settings] = await Promise.all([
    db.students.toArray(),
    db.recurringLessons.toArray(),
    db.lessonOverrides.toArray(),
    db.payments.toArray(),
    db.settings.toArray(),
  ]);

  const payload: BackupPayload = {
    version: 3,
    exportedAt: new Date().toISOString(),
    students,
    recurringLessons,
    lessonOverrides,
    payments,
    settings,
  };

  return JSON.stringify(payload, null, 2);
}

export async function importJson(raw: string) {
  const payload = JSON.parse(raw) as BackupPayload | LegacyBackupPayload;
  const normalizedLessonOverrides = (payload.lessonOverrides ?? []).map((lesson) =>
    normalizeLessonOverride(lesson as LessonOverride),
  );

  await db.transaction(
    "rw",
    [db.students, db.recurringLessons, db.lessonOverrides, db.payments, db.settings],
    async () => {
      await Promise.all([
        db.students.clear(),
        db.recurringLessons.clear(),
        db.lessonOverrides.clear(),
        db.payments.clear(),
        db.settings.clear(),
      ]);

      await Promise.all([
        db.students.bulkPut(payload.students ?? []),
        db.recurringLessons.bulkPut(payload.recurringLessons ?? []),
        db.lessonOverrides.bulkPut(normalizedLessonOverrides),
        db.payments.bulkPut(payload.payments ?? []),
        db.settings.bulkPut(payload.settings ?? []),
      ]);
    },
  );

  await ensureAppData();
}
