import type { LessonOverride, RecurringLesson } from "../../entities/lesson/model";
import type { PaymentRecord } from "../../entities/payment/model";
import type { AppSettings } from "../../entities/settings/model";
import type { Student } from "../../entities/student/model";
import { db } from "../db/appDb";
import { ensureAppData } from "../db/bootstrap";
import { normalizeLessonOverride } from "./scheduleService";
import {
  achievementSchema,
  bossAttemptSchema,
  characterItemSchema,
  courseNodeSchema,
  courseSchema,
  homeworkAssignmentSchema,
  homeworkSubmissionSchema,
  lessonAttendanceSchema,
  levelUpEventSchema,
  rewardTransactionSchema,
  studentAchievementSchema,
  studentInventoryItemSchema,
  studentNodeProgressSchema,
  studentProfileSchema,
} from "../../entities/learning/schemas";
import type { z } from "zod";

const learningTables = [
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

type LearningTableName = (typeof learningTables)[number];
type LearningBackup = Partial<Record<LearningTableName, unknown[]>>;

export interface BackupPayload extends LearningBackup {
  /** Версия формата файла. v4 = финансы + учебный домен. */
  version: 4;
  /** Версия схемы учебного домена; старые backup без неё считаются v2. */
  schemaVersion: 3;
  exportedAt: string;
  students: Student[];
  recurringLessons: RecurringLesson[];
  lessonOverrides: LessonOverride[];
  payments: PaymentRecord[];
  settings: AppSettings[];
  studentProfiles: unknown[];
  courses: unknown[];
  courseNodes: unknown[];
  studentNodeProgress: unknown[];
  lessonAttendances: unknown[];
  homeworkAssignments: unknown[];
  homeworkSubmissions: unknown[];
  rewardTransactions: unknown[];
  achievements: unknown[];
  studentAchievements: unknown[];
  characterItems: unknown[];
  studentInventoryItems: unknown[];
  bossAttempts: unknown[];
  levelUpEvents: unknown[];
}

interface LegacyBackupPayload {
  version: 2 | 3 | 4;
  schemaVersion?: number;
  exportedAt?: string;
  students?: Student[];
  recurringLessons?: RecurringLesson[];
  lessonOverrides?: Array<Partial<LessonOverride>>;
  payments?: PaymentRecord[];
  settings?: AppSettings[];
  [key: string]: unknown;
}

const learningSchemas: Record<LearningTableName, z.ZodTypeAny> = {
  studentProfiles: studentProfileSchema,
  courses: courseSchema,
  courseNodes: courseNodeSchema,
  studentNodeProgress: studentNodeProgressSchema,
  lessonAttendances: lessonAttendanceSchema,
  homeworkAssignments: homeworkAssignmentSchema,
  homeworkSubmissions: homeworkSubmissionSchema,
  rewardTransactions: rewardTransactionSchema,
  achievements: achievementSchema,
  studentAchievements: studentAchievementSchema,
  characterItems: characterItemSchema,
  studentInventoryItems: studentInventoryItemSchema,
  bossAttempts: bossAttemptSchema,
  levelUpEvents: levelUpEventSchema,
};

export async function exportJson() {
  await ensureAppData();
  const [students, recurringLessons, lessonOverrides, payments, settings] = await Promise.all([
    db.students.toArray(),
    db.recurringLessons.toArray(),
    db.lessonOverrides.toArray(),
    db.payments.toArray(),
    db.settings.toArray(),
  ]);

  const payload = {
    version: 4,
    schemaVersion: 3,
    exportedAt: new Date().toISOString(),
    students,
    recurringLessons,
    lessonOverrides,
    payments,
    settings,
  } as BackupPayload;
  for (const table of learningTables) {
    (payload as unknown as Record<string, unknown[]>)[table] = await db.table(table).toArray();
  }
  return JSON.stringify(payload, null, 2);
}

function validateLearningPayload(payload: LegacyBackupPayload): LearningBackup {
  const result: LearningBackup = {};
  for (const table of learningTables) {
    const records = payload[table];
    if (records === undefined || records === null) {
      result[table] = [];
      continue;
    }
    if (!Array.isArray(records)) {
      throw new Error(`Повреждён backup: поле «${table}» должно быть массивом.`);
    }
    records.forEach((record, index) => {
      const parsed = learningSchemas[table].safeParse(record);
      if (!parsed.success) {
        throw new Error(
          `Повреждён backup: запись ${index + 1} в «${table}» не прошла проверку (${parsed.error.issues[0]?.message ?? "неизвестная ошибка"}).`,
        );
      }
    });
    // Валидируем, но сохраняем исходные записи целиком, включая поля-расширения
    // (ревизии ДЗ, снимки наград, idempotencyKey), которые schema не перечисляет.
    result[table] = records.map((record) => ({ ...(record as Record<string, unknown>) }));
  }
  return result;
}

export async function importJson(raw: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Не удалось прочитать backup: файл не является корректным JSON.");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Повреждён backup: ожидался объект.");
  }
  const payload = parsed as LegacyBackupPayload;
  if (![2, 3, 4].includes(payload.version)) {
    throw new Error(`Неподдерживаемая версия backup: ${String(payload.version)}.`);
  }
  if (payload.schemaVersion !== undefined && (payload.schemaVersion < 1 || payload.schemaVersion > 3)) {
    throw new Error(`Неподдерживаемая версия схемы backup: ${String(payload.schemaVersion)}.`);
  }
  if (payload.schemaVersion === 3 && payload.version !== 4) {
    throw new Error("Повреждён backup: schemaVersion 3 требует версию файла 4.");
  }
  const normalizedLessonOverrides = (payload.lessonOverrides ?? []).map((lesson) =>
    normalizeLessonOverride({
      ...(lesson as LessonOverride),
      isRegisteredInSelfEmployment: Boolean(lesson.isRegisteredInSelfEmployment),
    }),
  );
  const learning = payload.schemaVersion === 3 ? validateLearningPayload(payload) : emptyLearning();
  // Старый backup (v2/v3 без schemaVersion) импортируется с пустыми учебными таблицами.
  const financeTables = [
    db.students,
    db.recurringLessons,
    db.lessonOverrides,
    db.payments,
    db.settings,
  ];
  const learningDbTables = learningTables.map((table) => db.table(table));

  await db.transaction("rw", [...financeTables, ...learningDbTables], async () => {
    await Promise.all([...financeTables, ...learningDbTables].map((table) => table.clear()));
    await Promise.all([
      db.students.bulkPut(payload.students ?? []),
      db.recurringLessons.bulkPut(payload.recurringLessons ?? []),
      db.lessonOverrides.bulkPut(normalizedLessonOverrides),
      db.payments.bulkPut(payload.payments ?? []),
      db.settings.bulkPut(payload.settings ?? []),
    ]);
    for (const table of learningTables) {
      const records = learning[table] ?? [];
      if (records.length > 0) {
        await db.table(table).bulkPut(records as never[]);
      }
    }
  });

  // Профили для учеников, которых не было в старом backup, и каталоги достижений/косметики.
  await ensureAppData();
  // Если в новом backup профили уже есть, ensureAppData не перезапишет их и не создаст дубли.
}

function emptyLearning(): LearningBackup {
  return Object.fromEntries(learningTables.map((table) => [table, [] as unknown[]]));
}
