import {
  addDays,
  addMinutes,
  eachDayOfInterval,
  format,
  isAfter,
  isBefore,
  parseISO,
  startOfDay,
} from "date-fns";
import type {
  CalendarRange,
  LessonOccurrence,
  LessonOverride,
  LessonStatus,
  ParticipantCharge,
  RecurringLesson,
} from "../../entities/lesson/model";
import type { Student } from "../../entities/student/model";
import { db } from "../db/appDb";
import { buildChargePreview, saveLessonOverrideWithPayments } from "./billingService";
import { createId } from "../lib/id";
import { buildIsoFromDateAndTime } from "../lib/date";

export interface OneOffLessonInput {
  id?: string;
  title: string;
  startsAt: string;
  durationMin: number;
  notes: string;
  participantCharges: ParticipantCharge[];
  status?: LessonStatus;
  learningNodeId?: string | null;
  lessonKind?: "regular" | "boss";
}

export interface RecurringLessonInput {
  id?: string;
  title: string;
  weekday: number;
  startTime: string;
  durationMin: number;
  startDate: string;
  endDate?: string | null;
  participantIds: string[];
  notes: string;
}

export interface OccurrenceUpdateInput {
  occurrence: LessonOccurrence;
  title: string;
  startsAt: string;
  durationMin: number;
  notes: string;
  status: LessonStatus;
  isRegisteredInSelfEmployment?: boolean;
  participantCharges: ParticipantCharge[];
  learningNodeId?: string | null;
  lessonKind?: "regular" | "boss";
}

function createOccurrenceId(seriesId: string | null | undefined, occurrenceKey: string | null | undefined, fallbackId: string) {
  if (!seriesId || !occurrenceKey) {
    return fallbackId;
  }

  return `${seriesId}::${occurrenceKey}`;
}

function rangeContains(date: Date, range: CalendarRange) {
  return !isBefore(date, range.start) && isBefore(date, range.end);
}

function lessonOverlapsRange(recurringLesson: RecurringLesson, range: CalendarRange) {
  const seriesStart = startOfDay(parseISO(`${recurringLesson.startDate}T00:00:00`));
  const seriesEnd = recurringLesson.endDate
    ? startOfDay(parseISO(`${recurringLesson.endDate}T00:00:00`))
    : null;

  if (isAfter(seriesStart, range.end)) {
    return false;
  }

  if (seriesEnd && isBefore(seriesEnd, range.start)) {
    return false;
  }

  return true;
}

function findParticipantsFromCharges(charges: ParticipantCharge[]) {
  return charges.map((charge) => charge.studentId);
}

export function normalizeLessonOverride(lesson: LessonOverride): LessonOverride {
  return {
    ...lesson,
    learningNodeId: lesson.learningNodeId ?? null,
    lessonKind: lesson.lessonKind === "boss" ? "boss" : "regular",
    isRegisteredInSelfEmployment:
      lesson.status === "completed" ? Boolean(lesson.isRegisteredInSelfEmployment) : false,
  };
}

export function createOverrideOccurrence(lesson: LessonOverride): LessonOccurrence {
  const normalizedLesson = normalizeLessonOverride(lesson);
  return {
    id: createOccurrenceId(
      normalizedLesson.seriesId,
      normalizedLesson.occurrenceKey,
      normalizedLesson.id,
    ),
    source: normalizedLesson.seriesId ? "override" : "one-off",
    title: normalizedLesson.title,
    startsAt: normalizedLesson.startsAt,
    durationMin: normalizedLesson.durationMin,
    status: normalizedLesson.status,
    isRegisteredInSelfEmployment: normalizedLesson.isRegisteredInSelfEmployment,
    notes: normalizedLesson.notes,
    participantCharges: normalizedLesson.participantCharges,
    learningNodeId: normalizedLesson.learningNodeId ?? null,
    lessonKind: normalizedLesson.lessonKind === "boss" ? "boss" : "regular",
    seriesId: normalizedLesson.seriesId,
    occurrenceKey: normalizedLesson.occurrenceKey,
    recurringLessonId: normalizedLesson.seriesId,
    isRecurring: Boolean(normalizedLesson.seriesId),
    canEditSeries: Boolean(normalizedLesson.seriesId),
  };
}

/** Возвращает фактическую запись override для события календаря. */
export async function getLessonOverrideForOccurrence(
  occurrence: Pick<LessonOccurrence, "id" | "source" | "seriesId" | "occurrenceKey">,
): Promise<LessonOverride | undefined> {
  if (occurrence.source === "one-off") {
    return db.lessonOverrides.get(occurrence.id);
  }
  if (!occurrence.seriesId || !occurrence.occurrenceKey) return undefined;
  return db.lessonOverrides
    .where("seriesId")
    .equals(occurrence.seriesId)
    .filter((lesson) => lesson.occurrenceKey === occurrence.occurrenceKey)
    .first();
}

function createRecurringOccurrence(
  lesson: RecurringLesson,
  startsAt: string,
  students: Student[],
): LessonOccurrence {
  const occurrenceKey = startsAt;
  return {
    id: createOccurrenceId(lesson.id, occurrenceKey, lesson.id),
    source: "recurring",
    title: lesson.title,
    startsAt,
    durationMin: lesson.durationMin,
    status: "scheduled",
    isRegisteredInSelfEmployment: false,
    notes: lesson.notes,
    participantCharges: buildChargePreview(lesson.participantIds, students, lesson.durationMin),
    learningNodeId: null,
    lessonKind: "regular",
    seriesId: lesson.id,
    occurrenceKey,
    recurringLessonId: lesson.id,
    isRecurring: true,
    canEditSeries: true,
  };
}

function getOverrideIndex(overrides: LessonOverride[]) {
  return new Map(
    overrides
      .filter((lesson) => lesson.seriesId && lesson.occurrenceKey)
      .map((lesson) => [`${lesson.seriesId}::${lesson.occurrenceKey}`, lesson]),
  );
}

export function getCalendarEvents(
  range: CalendarRange,
  students: Student[],
  recurringLessons: RecurringLesson[],
  overrides: LessonOverride[],
) {
  const events: LessonOccurrence[] = [];
  const includedOverrideIds = new Set<string>();
  const overridesByOccurrence = getOverrideIndex(overrides);

  recurringLessons.filter((lesson) => lessonOverlapsRange(lesson, range)).forEach((lesson) => {
    const searchStart = startOfDay(range.start);
    const searchEnd = addDays(range.end, 1);

    eachDayOfInterval({ start: searchStart, end: searchEnd }).forEach((date) => {
      if (date.getDay() !== lesson.weekday) {
        return;
      }

      const dateValue = format(date, "yyyy-MM-dd");
      if (dateValue < lesson.startDate) {
        return;
      }

      if (lesson.endDate && dateValue > lesson.endDate) {
        return;
      }

      const startsAt = buildIsoFromDateAndTime(dateValue, lesson.startTime);
      const occurrenceKey = startsAt;
      const override = overridesByOccurrence.get(`${lesson.id}::${occurrenceKey}`);

      if (override) {
        if (rangeContains(parseISO(override.startsAt), range)) {
          events.push(createOverrideOccurrence(override));
          includedOverrideIds.add(override.id);
        }
        return;
      }

      if (rangeContains(parseISO(startsAt), range)) {
        events.push(createRecurringOccurrence(lesson, startsAt, students));
      }
    });
  });

  overrides.forEach((lesson) => {
    if (!rangeContains(parseISO(lesson.startsAt), range)) {
      return;
    }

    if (lesson.seriesId) {
      if (!includedOverrideIds.has(lesson.id)) {
        events.push(createOverrideOccurrence(lesson));
      }
      return;
    }

    events.push(createOverrideOccurrence(lesson));
  });

  return events.sort((left, right) => left.startsAt.localeCompare(right.startsAt));
}

export async function getCalendarEventsForRange(range: CalendarRange) {
  const [students, recurringLessons, overrides] = await Promise.all([
    db.students.toArray(),
    db.recurringLessons.toArray(),
    db.lessonOverrides.toArray(),
  ]);

  return getCalendarEvents(range, students, recurringLessons, overrides);
}

export async function saveRecurringLesson(input: RecurringLessonInput) {
  const now = new Date().toISOString();
  const existing = input.id ? await db.recurringLessons.get(input.id) : undefined;
  const lesson: RecurringLesson = {
    id: input.id ?? createId(),
    title: input.title,
    weekday: input.weekday,
    startTime: input.startTime,
    durationMin: input.durationMin,
    startDate: input.startDate,
    endDate: input.endDate ?? null,
    participantIds: input.participantIds,
    notes: input.notes,
    createdAt: existing?.createdAt ?? now,
  };

  await db.recurringLessons.put(lesson);
  return lesson;
}

export async function saveOneOffLesson(input: OneOffLessonInput) {
  const now = new Date().toISOString();
  const existing = input.id ? await db.lessonOverrides.get(input.id) : undefined;
  const lesson: LessonOverride = {
    id: input.id ?? createId(),
    title: input.title,
    startsAt: input.startsAt,
    durationMin: input.durationMin,
    status: input.status ?? "scheduled",
    isRegisteredInSelfEmployment: false,
    notes: input.notes,
    participantCharges: input.participantCharges,
    learningNodeId: input.learningNodeId ?? existing?.learningNodeId ?? null,
    lessonKind: input.lessonKind ?? existing?.lessonKind ?? "regular",
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    seriesId: null,
    occurrenceKey: null,
  };

  return saveLessonOverrideWithPayments(lesson, existing);
}

export async function saveOccurrenceOverride(input: OccurrenceUpdateInput) {
  const now = new Date().toISOString();

  if (input.occurrence.source === "one-off") {
    const existing = await db.lessonOverrides.get(input.occurrence.id);
    const lesson: LessonOverride = {
      id: input.occurrence.id,
      title: input.title,
      startsAt: input.startsAt,
      durationMin: input.durationMin,
      status: input.status,
      isRegisteredInSelfEmployment:
        input.status === "completed"
          ? (input.isRegisteredInSelfEmployment ??
            input.occurrence.isRegisteredInSelfEmployment)
          : false,
      notes: input.notes,
      participantCharges: input.participantCharges,
      learningNodeId:
        input.learningNodeId !== undefined
          ? input.learningNodeId
          : existing?.learningNodeId ?? input.occurrence.learningNodeId ?? null,
      lessonKind:
        input.lessonKind ?? existing?.lessonKind ?? input.occurrence.lessonKind ?? "regular",
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      seriesId: null,
      occurrenceKey: null,
    };

    return saveLessonOverrideWithPayments(lesson, existing);
  }

  const existing = input.occurrence.seriesId && input.occurrence.occurrenceKey
    ? await db.lessonOverrides
        .where("seriesId")
        .equals(input.occurrence.seriesId)
        .filter((lesson) => lesson.occurrenceKey === input.occurrence.occurrenceKey)
        .first()
    : null;

  const payload: LessonOverride = {
    id: existing?.id ?? createId(),
    title: input.title,
    startsAt: input.startsAt,
    durationMin: input.durationMin,
    status: input.status,
    isRegisteredInSelfEmployment:
      input.status === "completed"
        ? input.isRegisteredInSelfEmployment ??
          existing?.isRegisteredInSelfEmployment ??
          input.occurrence.isRegisteredInSelfEmployment
        : false,
    notes: input.notes,
    participantCharges: input.participantCharges,
    learningNodeId:
      input.learningNodeId !== undefined
        ? input.learningNodeId
        : existing?.learningNodeId ?? input.occurrence.learningNodeId ?? null,
    lessonKind:
      input.lessonKind ?? existing?.lessonKind ?? input.occurrence.lessonKind ?? "regular",
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    seriesId: input.occurrence.seriesId ?? null,
    occurrenceKey: input.occurrence.occurrenceKey ?? null,
  };

  return saveLessonOverrideWithPayments(payload, existing);
}

export async function deleteLesson(occurrence: LessonOccurrence) {
  if (occurrence.source === "one-off") {
    await db.lessonOverrides.delete(occurrence.id);
    return;
  }

  if (!occurrence.canEditSeries || !occurrence.seriesId) {
    return;
  }

  await db.recurringLessons.delete(occurrence.seriesId);
}

export async function getStudentOccurrences(studentId: string) {
  const range = {
    start: addDays(new Date(), -120),
    end: addDays(new Date(), 240),
  };
  const events = await getCalendarEventsForRange(range);
  return events.filter((event) =>
    event.participantCharges.some((charge) => charge.studentId === studentId),
  );
}

export async function duplicateRecurringToOneOff(lesson: RecurringLesson, dateValue: string, students: Student[]) {
  const startsAt = buildIsoFromDateAndTime(dateValue, lesson.startTime);
  return saveOneOffLesson({
    title: lesson.title,
    startsAt,
    durationMin: lesson.durationMin,
    notes: lesson.notes,
    participantCharges: buildChargePreview(lesson.participantIds, students, lesson.durationMin),
    status: "scheduled",
  });
}

export function getLessonEnd(occurrence: LessonOccurrence) {
  return addMinutes(parseISO(occurrence.startsAt), occurrence.durationMin).toISOString();
}
