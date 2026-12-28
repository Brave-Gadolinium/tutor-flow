import {
  fail,
  isAppError,
  ok,
  type AppError,
  type Result,
} from "../../../shared/kernel/result";
import type { Student } from "../domain/student";
import type { LessonOccurrence } from "../../../entities/lesson/model";

export type StudentLessonStatus = "scheduled" | "completed" | "cancelled";

export interface StudentProfileSnapshot {
  level: number;
  xp: number;
  coins: number;
  streak: number;
  courseTitle: string | null;
  currentNodeTitle: string | null;
  nextNodeTitle: string | null;
  completedNodes: number;
  totalNodes: number;
  activeHomework: number;
}

export interface StudentLearningBadge {
  level: number;
  xp: number;
  coins: number;
}

export interface StudentDirectoryRow {
  student: Student;
  profile: StudentLearningBadge | null;
  debt: number;
  paidTotal: number;
  upcomingCount: number;
}

export interface StudentLessonEntry {
  id: string;
  title: string;
  startsAt: string;
  durationMin: number;
  status: StudentLessonStatus;
  notes: string;
  price: number;
  isPaid: boolean;
  isRegisteredInSelfEmployment: boolean;
  /** Исходная запись расписания — нужна существующей карточке урока без восстановления по частям. */
  occurrence: LessonOccurrence;
}

export interface StudentPaymentEntry {
  paymentId: string;
  lessonOverrideId: string;
  lessonTitle: string;
  lessonStartsAt: string | null;
  amount: number;
  paidAt: string;
}

export interface StudentCard {
  student: Student;
  profile: StudentProfileSnapshot | null;
  debt: number;
  paidTotal: number;
  upcomingCount: number;
  lessons: StudentLessonEntry[];
  payments: StudentPaymentEntry[];
}

/** Источник только читает существующие таблицы и проверенные legacy-расчёты. */
export interface StudentDirectorySource {
  listRows(): Promise<StudentDirectoryRow[]>;
  getCard(studentId: string): Promise<StudentCard | null>;
}

export interface StudentDirectoryQueries {
  list(query?: string): Promise<Result<StudentDirectoryRow[]>>;
  getCard(studentId: string): Promise<Result<StudentCard | null>>;
}

const RETRYABLE_ERROR: AppError = {
  code: "storage_unavailable",
  messageKey: "students.directory_unavailable",
  retryable: true,
};

function failure(cause: unknown): Result<never> {
  if (isAppError(cause)) return fail(cause);
  return fail({ ...RETRYABLE_ERROR, cause });
}

/** То же правило поиска F01, что и в listStudents: имя, контакты, заметки. */
export function matchesStudentQuery(student: Student, rawQuery = ""): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (query.length === 0) return true;
  return (
    student.name.toLowerCase().includes(query) ||
    student.contacts.toLowerCase().includes(query) ||
    student.notes.toLowerCase().includes(query)
  );
}

/**
 * T05: поиск и чтение карточки. Деньги и учебные показатели приходят из
 * существующих проверенных запросов через StudentDirectorySource; здесь
 * нет пересчёта долгов, оплат, XP или наград.
 */
export function createStudentDirectoryQueries(
  source: StudentDirectorySource,
): StudentDirectoryQueries {
  return {
    async list(query = ""): Promise<Result<StudentDirectoryRow[]>> {
      try {
        const rows = await source.listRows();
        const filtered = rows.filter((row) => matchesStudentQuery(row.student, query));
        // Активные ученики всегда выше паузы; внутри группы — по имени.
        // Сортируется копия, исходные данные и порядок БД не меняются.
        filtered.sort(
          (left, right) =>
            Number(right.student.isActive) - Number(left.student.isActive) ||
            left.student.name.localeCompare(right.student.name, "ru"),
        );
        return ok(filtered);
      } catch (cause) {
        return failure(cause);
      }
    },
    async getCard(studentId: string): Promise<Result<StudentCard | null>> {
      try {
        return ok(await source.getCard(studentId));
      } catch (cause) {
        return failure(cause);
      }
    },
  };
}
