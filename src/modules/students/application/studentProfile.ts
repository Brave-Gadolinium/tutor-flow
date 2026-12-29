import {
  fail,
  isAppError,
  ok,
  type AppError,
  type Result,
} from "../../../shared/kernel/result";

export type StudentHomeworkStatus = "assigned" | "submitted" | "returned" | "reviewed";

export interface StudentHomeworkPreview {
  id: string;
  title: string;
  status: StudentHomeworkStatus;
  dueAt: string | null;
}

export interface StudentAchievementPreview {
  id: string;
  title: string;
  unlocked: boolean;
}

export interface StudentProfileOverview {
  studentId: string;
  displayName: string;
  level: number;
  xp: number;
  coins: number;
  streak: number;
  course: { id: string; title: string } | null;
  currentNodeTitle: string | null;
  nextNodeTitle: string | null;
  completedNodes: number;
  totalNodes: number;
  nextLesson: {
    id: string;
    title: string;
    startsAt: string;
    durationMin: number;
  } | null;
  activeHomework: StudentHomeworkPreview[];
  achievements: {
    unlocked: number;
    total: number;
    preview: StudentAchievementPreview[];
  };
}

/**
 * T05 / F13. Чтение профиля ученика через существующие learning/achievement
 * сервисы. Никаких выдуманных уроков, предметов или «текущей цели» при
 * отсутствии курса: UI получает честные null/пустые коллекции.
 */
export interface StudentProfileSource {
  getOverview(studentId: string): Promise<StudentProfileOverview | null>;
}

export interface StudentProfileQueries {
  getProfile(studentId: string): Promise<Result<StudentProfileOverview | null>>;
}

const FAILURE: AppError = {
  code: "storage_unavailable",
  messageKey: "students.profile_unavailable",
  retryable: true,
};

export function createStudentProfileQueries(
  source: StudentProfileSource,
): StudentProfileQueries {
  return {
    async getProfile(studentId: string): Promise<Result<StudentProfileOverview | null>> {
      if (!studentId.trim()) return ok(null);
      try {
        return ok(await source.getOverview(studentId));
      } catch (cause) {
        if (isAppError(cause)) return fail(cause);
        return fail({ ...FAILURE, cause });
      }
    },
  };
}
