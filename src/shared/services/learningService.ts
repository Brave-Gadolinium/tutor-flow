import {
  createDefaultStudentProfile,
  type Course,
  type CourseNode,
  type HomeworkAssignment,
  type LevelUpEvent,
  type RewardTransaction,
  type StudentNodeProgress,
  type StudentProfile,
} from "../../entities/learning/model";
import type { LessonOccurrence } from "../../entities/lesson/model";
import { db } from "../db/appDb";
import { computeNodeStatuses, getAvailableNodes } from "./progressionService";
import { getStudentOccurrences } from "./scheduleService";

/**
 * Возвращает профиль обучения, создавая его для активного ученика при необходимости.
 * Повторный вызов безопасен и не дублирует профиль.
 */
export async function ensureStudentProfile(studentId: string): Promise<StudentProfile> {
  const existing = await db.studentProfiles.where("studentId").equals(studentId).first();
  const student = await db.students.get(studentId);
  if (existing) {
    if (student && student.name !== existing.displayName) {
      const next = { ...existing, displayName: student.name, updatedAt: new Date().toISOString() };
      await db.studentProfiles.put(next);
      return next;
    }
    return existing;
  }
  if (!student) throw new Error("Ученик не найден.");
  if (!student.isActive) throw new Error("Нельзя создать учебный профиль для неактивного ученика.");
  const profile = createDefaultStudentProfile(student.id, student.name);
  try {
    await db.studentProfiles.put(profile);
  } catch {
    // Параллельный вызов мог создать профиль первым — перечитываем.
    const raced = await db.studentProfiles.where("studentId").equals(studentId).first();
    if (raced) return raced;
    throw new Error("Не удалось создать профиль обучения.");
  }
  return profile;
}

export async function getStudentProfile(studentId: string): Promise<StudentProfile | undefined> {
  const profile = await db.studentProfiles.where("studentId").equals(studentId).first();
  if (!profile) return undefined;
  return profile;
}

export async function getStudentStreak(studentId: string): Promise<number> {
  const attendance = await db.lessonAttendances.where("studentId").equals(studentId).toArray();
  if (attendance.length === 0) return 0;
  const lessons = await db.lessonOverrides.toArray();
  const lessonById = new Map(lessons.map((lesson) => [lesson.id, lesson] as const));
  const sorted = attendance
    .filter((entry) => lessonById.has(entry.lessonOverrideId))
    .sort((a, b) => {
      const aStart = lessonById.get(a.lessonOverrideId)?.startsAt ?? "";
      const bStart = lessonById.get(b.lessonOverrideId)?.startsAt ?? "";
      return bStart.localeCompare(aStart);
    });
  let streak = 0;
  for (const entry of sorted) {
    const lesson = lessonById.get(entry.lessonOverrideId);
    if (!lesson || lesson.status !== "completed") continue;
    if (entry.status === "present" || entry.status === "late") streak += 1;
    else break;
  }
  return streak;
}

export async function getUpcomingStudentLessons(studentId: string): Promise<LessonOccurrence[]> {
  const now = Date.now();
  const lessons = await getStudentOccurrences(studentId);
  return lessons
    .filter((lesson) => lesson.status === "scheduled" && new Date(lesson.startsAt).getTime() >= now)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

export interface StudentLearningSummary {
  profile: StudentProfile;
  course: Course | null;
  currentNode: CourseNode | null;
  nextNode: CourseNode | null;
  currentProgress: StudentNodeProgress | null;
  activeHomework: HomeworkAssignment[];
  recentRewards: RewardTransaction[];
  streak: number;
  levelUpEvents: LevelUpEvent[];
  nodes: CourseNode[];
  statuses: Record<string, "locked" | "available" | "in_progress" | "completed">;
}

export async function getStudentLearningSummary(
  studentId: string,
): Promise<StudentLearningSummary> {
  let profile = await getStudentProfile(studentId);
  if (!profile) profile = await ensureStudentProfile(studentId);
  const [course, allHomework, rewards, streak, levelUps] = await Promise.all([
    profile.currentCourseId ? db.courses.get(profile.currentCourseId) : Promise.resolve(null),
    db.homeworkAssignments.where("studentId").equals(studentId).toArray(),
    db.rewardTransactions.where("studentId").equals(studentId).toArray(),
    getStudentStreak(studentId),
    db.levelUpEvents.where("studentId").equals(studentId).toArray(),
  ]);
  let nodes: CourseNode[] = [];
  let progressByNodeId = new Map<string, StudentNodeProgress>();
  let statuses: Record<string, "locked" | "available" | "in_progress" | "completed"> = {};
  let currentNode: CourseNode | null = null;
  let currentProgress: StudentNodeProgress | null = null;
  let nextNode: CourseNode | null = null;
  if (profile.currentCourseId) {
    const [courseNodes, progress] = await Promise.all([
      db.courseNodes.where("courseId").equals(profile.currentCourseId).toArray(),
      db.studentNodeProgress.where("studentId").equals(studentId).toArray(),
    ]);
    nodes = courseNodes.sort((a, b) => a.position - b.position);
    const nodeIds = new Set(nodes.map((node) => node.id));
    progressByNodeId = new Map(
      progress.filter((entry) => nodeIds.has(entry.nodeId)).map((entry) => [entry.nodeId, entry] as const),
    );
    const computed = computeNodeStatuses(nodes, progressByNodeId, profile.level);
    statuses = Object.fromEntries(computed);
    const available = getAvailableNodes(nodes, progressByNodeId, profile.level);
    nextNode = available[0] ?? null;
    currentNode =
      (profile.currentNodeId ? nodes.find((node) => node.id === profile.currentNodeId) : null) ??
      nextNode ??
      null;
    currentProgress = currentNode ? progressByNodeId.get(currentNode.id) ?? null : null;
  }
  return {
    profile,
    course: course ?? null,
    currentNode,
    nextNode,
    currentProgress,
    activeHomework: allHomework
      .filter((assignment) => assignment.status !== "reviewed")
      .sort((a, b) => (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999")),
    recentRewards: rewards
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 40),
    streak,
    levelUpEvents: levelUps.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    nodes,
    statuses,
  };
}

export async function getActiveStudentProfiles(): Promise<
  Array<{ profile: StudentProfile; course: Course | null }>
> {
  const profiles = await db.studentProfiles.toArray();
  const students = await db.students.toArray();
  const activeIds = new Set(students.filter((student) => student.isActive).map((student) => student.id));
  const courses = await db.courses.toArray();
  const courseById = new Map(courses.map((course) => [course.id, course] as const));
  return profiles
    .filter((profile) => activeIds.has(profile.studentId))
    .sort((a, b) => a.displayName.localeCompare(b.displayName, "ru"))
    .map((profile) => ({
      profile,
      course: profile.currentCourseId ? courseById.get(profile.currentCourseId) ?? null : null,
    }));
}
