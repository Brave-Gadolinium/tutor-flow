import type { LessonOccurrence, LessonOverride } from "../../entities/lesson/model";
import type { Student } from "../../entities/student/model";
import { db } from "../db/appDb";
import { getParticipantNames } from "../lib/lessonPresentation";
import { createOverrideOccurrence, normalizeLessonOverride } from "./scheduleService";

export interface SelfEmploymentBackfillPlan {
  lessonsToUpsert: LessonOverride[];
}

export interface PendingSelfEmploymentLesson {
  lesson: LessonOccurrence;
  participantNames: string[];
}

export interface PendingSelfEmploymentBannerState {
  visibleLessons: PendingSelfEmploymentLesson[];
  hiddenCount: number;
}

export function buildSelfEmploymentBackfillPlan(
  lessons: LessonOverride[],
): SelfEmploymentBackfillPlan {
  return {
    lessonsToUpsert: lessons.filter((lesson) => {
      const normalized = normalizeLessonOverride(lesson);
      return (
        normalized.isRegisteredInSelfEmployment !== lesson.isRegisteredInSelfEmployment
      );
    }).map((lesson) => normalizeLessonOverride(lesson)),
  };
}

export async function ensureSelfEmploymentBackfilled() {
  const lessons = await db.lessonOverrides.toArray();
  const plan = buildSelfEmploymentBackfillPlan(lessons);

  if (plan.lessonsToUpsert.length) {
    await db.lessonOverrides.bulkPut(plan.lessonsToUpsert);
  }
}

export function getPendingSelfEmploymentLessons(
  lessons: LessonOverride[],
  students: Student[],
): PendingSelfEmploymentLesson[] {
  return lessons
    .map((lesson) => normalizeLessonOverride(lesson))
    .filter(
      (lesson) =>
        lesson.status === "completed" && !lesson.isRegisteredInSelfEmployment,
    )
    .sort((left, right) => left.startsAt.localeCompare(right.startsAt))
    .map((lesson) => {
      const occurrence = createOverrideOccurrence(lesson);
      return {
        lesson: occurrence,
        participantNames: getParticipantNames(occurrence, students),
      };
    });
}

export function getPendingSelfEmploymentBannerState(
  lessons: LessonOverride[],
  students: Student[],
  visibleCount = 3,
): PendingSelfEmploymentBannerState {
  const pendingLessons = getPendingSelfEmploymentLessons(lessons, students);
  return {
    visibleLessons: pendingLessons.slice(0, visibleCount),
    hiddenCount: Math.max(pendingLessons.length - visibleCount, 0),
  };
}
