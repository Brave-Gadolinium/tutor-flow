import { differenceInMinutes, parseISO } from "date-fns";
import type { LessonOccurrence } from "../../entities/lesson/model";

export interface ReminderCandidate {
  key: string;
  lesson: LessonOccurrence;
  minutesLeft: number;
}

export function getReminderKey(lesson: LessonOccurrence) {
  return lesson.occurrenceKey && lesson.seriesId
    ? `${lesson.seriesId}::${lesson.occurrenceKey}`
    : lesson.id;
}

export function getReminderCandidates(
  lessons: LessonOccurrence[],
  shownKeys: Set<string>,
  now: Date,
  reminderMinutes: number,
) {
  return lessons
    .filter((lesson) => lesson.status === "scheduled")
    .map<ReminderCandidate | null>((lesson) => {
      const key = getReminderKey(lesson);
      if (shownKeys.has(key)) {
        return null;
      }

      const minutesLeft = differenceInMinutes(parseISO(lesson.startsAt), now);

      if (minutesLeft !== reminderMinutes) {
        return null;
      }

      return {
        key,
        lesson,
        minutesLeft,
      };
    })
    .filter((candidate): candidate is ReminderCandidate => Boolean(candidate));
}

