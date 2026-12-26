import { describe, expect, it } from "vitest";
import type { LessonOccurrence } from "../entities/lesson/model";
import { getReminderCandidates } from "../shared/services/reminderService";

const lesson: LessonOccurrence = {
  id: "lesson-1",
  source: "one-off",
  title: "TypeScript",
  startsAt: "2026-03-26T10:10:00.000Z",
  durationMin: 60,
  status: "scheduled",
  isRegisteredInSelfEmployment: false,
  notes: "",
  participantCharges: [
    { studentId: "s1", hourlyRateSnapshot: 1800, finalPrice: 1800, isPaid: false, paidAt: null },
  ],
  seriesId: null,
  occurrenceKey: null,
  recurringLessonId: null,
  isRecurring: false,
  canEditSeries: false,
};

describe("reminderService", () => {
  it("returns a reminder candidate exactly at the reminder threshold", () => {
    const candidates = getReminderCandidates(
      [lesson],
      new Set<string>(),
      new Date("2026-03-26T10:00:00.000Z"),
      10,
    );

    expect(candidates).toHaveLength(1);
    expect(candidates[0].lesson.id).toBe("lesson-1");
  });

  it("does not repeat reminders already shown in the current session", () => {
    const candidates = getReminderCandidates(
      [lesson],
      new Set<string>(["lesson-1"]),
      new Date("2026-03-26T10:00:00.000Z"),
      10,
    );

    expect(candidates).toHaveLength(0);
  });

  it("does not miss a reminder when the timer fires slightly late", () => {
    const candidates = getReminderCandidates(
      [lesson],
      new Set<string>(),
      new Date("2026-03-26T09:59:30.000Z"),
      10,
    );

    expect(candidates).toHaveLength(1);
  });
});
