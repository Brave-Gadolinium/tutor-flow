import {
  type AttendanceStatus,
  type Course,
  type LessonAttendance,
  type RewardTier,
} from "../../entities/learning/model";
import { type LessonOverride } from "../../entities/lesson/model";
import { db } from "../db/appDb";
import { createId } from "../lib/id";
import { evaluateAchievements } from "./achievementService";
import { awardReward, type AwardRewardResult } from "./rewardService";
import { completeNodeForStudent } from "./progressionService";

const ATTENDANCE_STATUSES: AttendanceStatus[] = ["present", "absent", "late", "excused"];

export async function getLessonAttendances(lessonOverrideId: string): Promise<LessonAttendance[]> {
  return db.lessonAttendances.where("lessonOverrideId").equals(lessonOverrideId).toArray();
}

export async function getStudentAttendanceForLesson(
  lessonOverrideId: string,
  studentId: string,
): Promise<LessonAttendance | undefined> {
  const items = await db.lessonAttendances
    .where("lessonOverrideId")
    .equals(lessonOverrideId)
    .toArray();
  return items.find((item) => item.studentId === studentId);
}

export async function setLessonAttendance(input: {
  lessonOverrideId: string;
  studentId: string;
  status: AttendanceStatus;
  note?: string;
  updatedAt?: string;
}): Promise<LessonAttendance> {
  if (!ATTENDANCE_STATUSES.includes(input.status)) throw new Error("Неизвестный статус присутствия.");
  const lesson = await db.lessonOverrides.get(input.lessonOverrideId);
  if (!lesson) throw new Error("Урок не найден.");
  if (!lesson.participantCharges.some((charge) => charge.studentId === input.studentId)) {
    throw new Error("Ученик не участвует в этом уроке.");
  }
  const existing = await getStudentAttendanceForLesson(input.lessonOverrideId, input.studentId);
  const record: LessonAttendance = {
    id: existing?.id ?? createId(),
    lessonOverrideId: input.lessonOverrideId,
    studentId: input.studentId,
    status: input.status,
    note: input.note ?? existing?.note ?? "",
    updatedAt: input.updatedAt ?? new Date().toISOString(),
  };
  await db.lessonAttendances.put(record);
  return record;
}

export async function findLessonForAttendance(
  lessonOverrideId: string,
): Promise<{ lesson: LessonOverride; course: Course | null; isBoss: boolean }> {
  let lesson = await db.lessonOverrides.get(lessonOverrideId);
  if (!lesson && lessonOverrideId.includes("::")) {
    const [seriesId, occurrenceKey] = lessonOverrideId.split("::");
    lesson = (await db.lessonOverrides.where("seriesId").equals(seriesId).toArray()).find(
      (entry) => entry.occurrenceKey === occurrenceKey,
    );
  }
  if (!lesson) throw new Error("Урок не найден.");
  const profile = await db.studentProfiles
    .where("studentId")
    .equals(lesson.participantCharges[0]?.studentId ?? "")
    .first();
  const node = (lesson.learningNodeId ? await db.courseNodes.get(lesson.learningNodeId) : null) ?? null;
  const courseId = node?.courseId ?? profile?.currentCourseId ?? null;
  const course = courseId ? (await db.courses.get(courseId)) ?? null : null;
  const isBoss = lesson.lessonKind === "boss" || node?.kind === "boss";
  return { lesson, course, isBoss };
}

/**
 * Награда за присутствие: только completed + present; босс не получает обычную награду.
 * Значения берутся из конфигурации курса в момент начисления и сохраняются в ledger-снимке.
 */
export async function awardLessonAttendance(input: {
  lessonOverrideId: string;
  studentId: string;
  tier: RewardTier;
  createdBy: string;
}): Promise<AwardRewardResult> {
  const lesson = await db.lessonOverrides.get(input.lessonOverrideId);
  if (!lesson) throw new Error("Урок не найден.");
  if (lesson.status !== "completed") {
    throw new Error("Награду за урок можно выдать только после проведения урока.");
  }
  if (!lesson.participantCharges.some((charge) => charge.studentId === input.studentId)) {
    throw new Error("Ученик не участвует в этом уроке.");
  }
  const attendance = await getStudentAttendanceForLesson(input.lessonOverrideId, input.studentId);
  if (!attendance || attendance.status !== "present") {
    throw new Error("Награду за урок можно выдать только присутствующему ученику.");
  }
  const node = lesson.learningNodeId ? await db.courseNodes.get(lesson.learningNodeId) : undefined;
  if (lesson.lessonKind === "boss" || node?.kind === "boss") {
    throw new Error("Это контрольная-босс: результат фиксируется отдельно, обычная награда не выдается.");
  }
  const profile = await db.studentProfiles.where("studentId").equals(input.studentId).first();
  if (!profile) throw new Error("Профиль ученика не найден.");
  const courseId = node?.courseId ?? profile.currentCourseId;
  if (!courseId) throw new Error("Сначала назначьте ученику курс.");
  if (profile.currentCourseId !== courseId) {
    throw new Error("Узел урока не относится к текущему курсу ученика.");
  }
  const course = await db.courses.get(courseId);
  if (!course) throw new Error("Курс не найден.");

  const result = await awardReward({
    studentId: input.studentId,
    source: "lesson_attendance",
    sourceId: input.lessonOverrideId,
    tier: input.tier,
    coins: course.rewardConfig.lesson[input.tier],
    xp: course.rewardConfig.xp.lesson[input.tier],
    reason: `Награда за урок «${lesson.title}»`,
    createdBy: input.createdBy,
  });

  if (node) {
    await completeNodeForStudent(input.studentId, node.id);
  }
  await evaluateAchievements(input.studentId);
  return result;
}
