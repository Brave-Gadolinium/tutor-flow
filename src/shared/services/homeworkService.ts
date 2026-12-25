import {
  type Course,
  type HomeworkAssignment,
  type HomeworkStatus,
  type HomeworkSubmission,
  type RewardTier,
} from "../../entities/learning/model";
import { db } from "../db/appDb";
import { createId } from "../lib/id";
import { evaluateAchievements } from "./achievementService";
import { awardReward } from "./rewardService";

const TIERS: RewardTier[] = ["low", "standard", "high"];
const STATUSES: HomeworkStatus[] = ["assigned", "submitted", "reviewed", "returned"];

function normalizeDueAt(dueAt: string | null | undefined): string | null {
  if (dueAt === null || dueAt === undefined || dueAt.trim() === "") return null;
  const parsed = new Date(dueAt);
  if (Number.isNaN(parsed.getTime())) throw new Error("Некорректный срок домашнего задания.");
  return parsed.toISOString();
}

export async function getHomeworkAssignments(studentId: string): Promise<HomeworkAssignment[]> {
  const assignments = await db.homeworkAssignments.where("studentId").equals(studentId).toArray();
  return assignments.sort((a, b) => {
    const aDue = a.dueAt ?? "9999";
    const bDue = b.dueAt ?? "9999";
    return aDue.localeCompare(bDue) || a.createdAt.localeCompare(b.createdAt);
  });
}

export async function getHomeworkAssignment(id: string): Promise<HomeworkAssignment | undefined> {
  return db.homeworkAssignments.get(id);
}

export async function getHomeworkForLesson(lessonOverrideId: string): Promise<HomeworkAssignment[]> {
  const items = await db.homeworkAssignments
    .where("lessonOverrideId")
    .equals(lessonOverrideId)
    .toArray();
  return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function getHomeworkSubmissionHistory(
  assignmentId: string,
): Promise<HomeworkSubmission[]> {
  const items = await db.homeworkSubmissions.where("assignmentId").equals(assignmentId).toArray();
  return items.sort((a, b) => b.revision - a.revision);
}

export interface CreateHomeworkInput {
  studentId: string;
  lessonOverrideId?: string | null;
  courseNodeId?: string | null;
  title: string;
  description?: string;
  dueAt?: string | null;
}

export async function createHomework(input: CreateHomeworkInput): Promise<HomeworkAssignment> {
  const title = input.title?.trim();
  if (!title) throw new Error("Укажите название домашнего задания.");
  const student = await db.students.get(input.studentId);
  if (!student) throw new Error("Ученик не найден.");
  if (!(await db.studentProfiles.where("studentId").equals(input.studentId).first())) {
    throw new Error("Профиль обучения ученика не найден.");
  }
  if (input.lessonOverrideId) {
    const lesson = await db.lessonOverrides.get(input.lessonOverrideId);
    if (!lesson) throw new Error("Урок не найден.");
    if (!lesson.participantCharges.some((charge) => charge.studentId === input.studentId)) {
      throw new Error("Ученик не участвует в выбранном уроке.");
    }
  }
  if (input.courseNodeId && !(await db.courseNodes.get(input.courseNodeId))) {
    throw new Error("Узел курса не найден.");
  }
  const now = new Date().toISOString();
  const assignment: HomeworkAssignment = {
    id: createId(),
    studentId: input.studentId,
    lessonOverrideId: input.lessonOverrideId ?? null,
    courseNodeId: input.courseNodeId ?? null,
    title,
    description: input.description?.trim() ?? "",
    dueAt: normalizeDueAt(input.dueAt),
    status: "assigned",
    submissionText: "",
    submissionUrl: "",
    teacherComment: "",
    reviewedAt: null,
    createdAt: now,
    updatedAt: now,
    revision: 0,
    rewardRevision: null,
    coinsAwarded: 0,
    xpAwarded: 0,
    rewardTier: null,
    submittedAt: null,
  };
  await db.homeworkAssignments.add(assignment);
  return assignment;
}

/** Отправка/переотправка создает новую ревизию; история прошлых проверок сохраняется. */
export async function submitHomework(
  assignmentId: string,
  input: { submissionText?: string; submissionUrl?: string },
): Promise<HomeworkAssignment> {
  const submissionText = input.submissionText?.trim() ?? "";
  const submissionUrl = input.submissionUrl?.trim() ?? "";
  if (!submissionText && !submissionUrl) {
    throw new Error("Добавьте текст ответа или ссылку на работу.");
  }
  return db.transaction("rw", [db.homeworkAssignments, db.homeworkSubmissions], async () => {
    const existing = await db.homeworkAssignments.get(assignmentId);
    if (!existing) throw new Error("Домашнее задание не найдено.");
    const now = new Date().toISOString();
    const revision = existing.revision + 1;
    const next: HomeworkAssignment = {
      ...existing,
      status: "submitted",
      submissionText,
      submissionUrl,
      teacherComment: "",
      reviewedAt: null,
      submittedAt: now,
      revision,
      coinsAwarded: 0,
      xpAwarded: 0,
      rewardTier: null,
      updatedAt: now,
    };
    await db.homeworkAssignments.put(next);
    await db.homeworkSubmissions.add({
      id: createId(),
      assignmentId,
      revision,
      submissionText,
      submissionUrl,
      submittedAt: now,
      reviewedAt: null,
      teacherComment: "",
      rewardTier: null,
      coinsAwarded: 0,
      xpAwarded: 0,
    });
    return next;
  });
}

async function resolveCourseForAssignment(
  assignment: HomeworkAssignment,
): Promise<Course | null> {
  if (assignment.courseNodeId) {
    const node = await db.courseNodes.get(assignment.courseNodeId);
    if (node) {
      const course = await db.courses.get(node.courseId);
      if (course) return course;
    }
  }
  const profile = await db.studentProfiles.where("studentId").equals(assignment.studentId).first();
  if (profile?.currentCourseId) {
    return (await db.courses.get(profile.currentCourseId)) ?? null;
  }
  return null;
}

/**
 * Проверка ДЗ и выдача награды одним действием. Награда выдается один раз на ревизию.
 * Повторный вызов для уже проверенной ревизии обновляет только комментарий.
 */
export async function reviewHomework(input: {
  assignmentId: string;
  tier: RewardTier;
  teacherComment: string;
  createdBy: string;
}): Promise<HomeworkAssignment> {
  if (!TIERS.includes(input.tier)) throw new Error("Неизвестный уровень награды.");
  let rewardWasCreated = false;
  const result = await db.transaction(
    "rw",
    [
      db.homeworkAssignments,
      db.homeworkSubmissions,
      db.courses,
      db.courseNodes,
      db.studentProfiles,
      db.rewardTransactions,
      db.levelUpEvents,
    ],
    async () => {
      const existing = await db.homeworkAssignments.get(input.assignmentId);
      if (!existing) throw new Error("Домашнее задание не найдено.");
      const now = new Date().toISOString();
      const comment = input.teacherComment?.trim() ?? "";
      const currentSubmission = await db.homeworkSubmissions
        .where("assignmentId")
        .equals(existing.id)
        .filter((submission) => submission.revision === existing.revision)
        .first();
      if (
        existing.status === "reviewed" &&
        existing.rewardRevision === existing.revision
      ) {
        const next = { ...existing, teacherComment: comment, updatedAt: now };
        await db.homeworkAssignments.put(next);
        if (currentSubmission) {
          await db.homeworkSubmissions.put({ ...currentSubmission, teacherComment: comment });
        }
        return next;
      }
      if (existing.status !== "submitted") {
        throw new Error("Проверить можно только отправленную работу.");
      }
      if (!currentSubmission || existing.revision < 1) {
        throw new Error("Не найдена отправленная ревизия работы.");
      }
      const course = await resolveCourseForAssignment(existing);
      if (!course) throw new Error("Назначьте ученику курс, чтобы определить награду за ДЗ.");
      const coins = course.rewardConfig.homework[input.tier];
      const xp = course.rewardConfig.xp.homework[input.tier];
      const reward = await awardReward({
        studentId: existing.studentId,
        source: "homework",
        sourceId: `${existing.id}:rev${existing.revision}`,
        tier: input.tier,
        coins,
        xp,
        reason: `Награда за домашнее задание «${existing.title}»`,
        createdBy: input.createdBy,
      });
      rewardWasCreated = true;
      const next: HomeworkAssignment = {
        ...existing,
        status: "reviewed",
        teacherComment: comment,
        reviewedAt: now,
        rewardRevision: existing.revision,
        coinsAwarded: coins,
        xpAwarded: xp,
        rewardTier: input.tier,
        updatedAt: now,
      };
      await db.homeworkAssignments.put(next);
      await db.homeworkSubmissions.put({
        ...currentSubmission,
        teacherComment: comment,
        reviewedAt: now,
        rewardTier: input.tier,
        coinsAwarded: coins,
        xpAwarded: xp,
      });
      // rewardTransactionId не хранится в assignment; используем id награды как ссылку для лога.
      void reward;
      return next;
    },
  );
  if (rewardWasCreated) await evaluateAchievements(result.studentId);
  return result;
}

/** Изменить комментарий/статус после проверки без повторного начисления. */
export async function updateHomeworkComment(
  assignmentId: string,
  teacherComment: string,
): Promise<HomeworkAssignment> {
  return db.transaction("rw", [db.homeworkAssignments, db.homeworkSubmissions], async () => {
    const existing = await db.homeworkAssignments.get(assignmentId);
    if (!existing) throw new Error("Домашнее задание не найдено.");
    if (existing.status !== "reviewed") {
      throw new Error("Комментарий проверки доступен только для проверенной работы.");
    }
    const now = new Date().toISOString();
    const comment = teacherComment.trim();
    const next = { ...existing, teacherComment: comment, updatedAt: now };
    await db.homeworkAssignments.put(next);
    const currentSubmission = await db.homeworkSubmissions
      .where("assignmentId")
      .equals(assignmentId)
      .filter((submission) => submission.revision === existing.revision)
      .first();
    if (currentSubmission) {
      await db.homeworkSubmissions.put({ ...currentSubmission, teacherComment: comment });
    }
    return next;
  });
}

/** Вернуть отправленную, но еще не проверенную работу на доработку. */
export async function returnHomework(
  assignmentId: string,
  comment: string,
): Promise<HomeworkAssignment> {
  return db.transaction("rw", [db.homeworkAssignments, db.homeworkSubmissions], async () => {
    const existing = await db.homeworkAssignments.get(assignmentId);
    if (!existing) throw new Error("Домашнее задание не найдено.");
    if (existing.status === "reviewed") {
      throw new Error("Проверенная работа уже имеет решение. Для доработки ученик может отправить новую ревизию.");
    }
    const allowed: HomeworkStatus[] = ["submitted", "assigned", "returned"];
    if (!allowed.includes(existing.status)) throw new Error("Работу нельзя вернуть в этом статусе.");
    const now = new Date().toISOString();
    const next = { ...existing, status: "returned" as const, teacherComment: comment.trim(), updatedAt: now };
    await db.homeworkAssignments.put(next);
    const currentSubmission = await db.homeworkSubmissions
      .where("assignmentId")
      .equals(assignmentId)
      .filter((submission) => submission.revision === existing.revision)
      .first();
    if (currentSubmission) {
      await db.homeworkSubmissions.put({ ...currentSubmission, teacherComment: comment.trim() });
    }
    return next;
  });
}

export async function deleteHomework(assignmentId: string): Promise<void> {
  await db.transaction("rw", [db.homeworkAssignments, db.homeworkSubmissions], async () => {
    await db.homeworkSubmissions.where("assignmentId").equals(assignmentId).delete();
    await db.homeworkAssignments.delete(assignmentId);
  });
}

/** Проверка статуса и просрочки для UI; награда не обнуляется из-за срока. */
export function isHomeworkOverdue(assignment: HomeworkAssignment, now = new Date()): boolean {
  if (!assignment.dueAt) return false;
  if (assignment.status === "reviewed") return false;
  return new Date(assignment.dueAt).getTime() < now.getTime();
}

export function isHomeworkStatus(value: string): value is HomeworkStatus {
  return (STATUSES as string[]).includes(value);
}
