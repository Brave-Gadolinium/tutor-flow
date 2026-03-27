import { describe, expect, it } from "vitest";
import type { LessonOverride } from "../entities/lesson/model";
import type { Student } from "../entities/student/model";
import {
  buildSelfEmploymentBackfillPlan,
  getPendingSelfEmploymentBannerState,
  getPendingSelfEmploymentLessons,
} from "../shared/services/selfEmploymentService";
import { normalizeLessonOverride } from "../shared/services/scheduleService";

const students: Student[] = [
  {
    id: "s1",
    name: "Анна",
    contacts: "",
    notes: "",
    defaultHourlyRate: 1800,
    isActive: true,
    createdAt: "2026-03-01T10:00:00.000Z",
  },
];

describe("selfEmploymentService", () => {
  it("backfills missing self-employment flag to false", () => {
    const lessons = [
      {
        id: "lesson-1",
        title: "JS",
        startsAt: "2026-03-10T10:00:00.000Z",
        durationMin: 60,
        status: "completed",
        notes: "",
        createdAt: "2026-03-10T11:00:00.000Z",
        updatedAt: "2026-03-10T11:00:00.000Z",
        seriesId: null,
        occurrenceKey: null,
        participantCharges: [],
      },
    ] as unknown as LessonOverride[];

    const plan = buildSelfEmploymentBackfillPlan(lessons);

    expect(plan.lessonsToUpsert).toHaveLength(1);
    expect(plan.lessonsToUpsert[0].isRegisteredInSelfEmployment).toBe(false);
  });

  it("builds only completed lessons pending self-employment sorted from older to newer", () => {
    const overrides: LessonOverride[] = [
      {
        id: "lesson-2",
        title: "React",
        startsAt: "2026-03-12T10:00:00.000Z",
        durationMin: 60,
        status: "completed",
        isRegisteredInSelfEmployment: false,
        notes: "",
        createdAt: "2026-03-12T11:00:00.000Z",
        updatedAt: "2026-03-12T11:00:00.000Z",
        seriesId: null,
        occurrenceKey: null,
        participantCharges: [
          {
            studentId: "s1",
            hourlyRateSnapshot: 1800,
            finalPrice: 1800,
            isPaid: false,
            paidAt: null,
            paymentId: null,
          },
        ],
      },
      {
        id: "lesson-1",
        title: "TypeScript",
        startsAt: "2026-03-10T10:00:00.000Z",
        durationMin: 60,
        status: "completed",
        isRegisteredInSelfEmployment: false,
        notes: "",
        createdAt: "2026-03-10T11:00:00.000Z",
        updatedAt: "2026-03-10T11:00:00.000Z",
        seriesId: null,
        occurrenceKey: null,
        participantCharges: [
          {
            studentId: "s1",
            hourlyRateSnapshot: 1800,
            finalPrice: 1800,
            isPaid: false,
            paidAt: null,
            paymentId: null,
          },
        ],
      },
      {
        id: "lesson-3",
        title: "Vue",
        startsAt: "2026-03-14T10:00:00.000Z",
        durationMin: 60,
        status: "cancelled",
        isRegisteredInSelfEmployment: false,
        notes: "",
        createdAt: "2026-03-14T11:00:00.000Z",
        updatedAt: "2026-03-14T11:00:00.000Z",
        seriesId: null,
        occurrenceKey: null,
        participantCharges: [],
      },
      {
        id: "lesson-4",
        title: "Node",
        startsAt: "2026-03-16T10:00:00.000Z",
        durationMin: 60,
        status: "completed",
        isRegisteredInSelfEmployment: true,
        notes: "",
        createdAt: "2026-03-16T11:00:00.000Z",
        updatedAt: "2026-03-16T11:00:00.000Z",
        seriesId: null,
        occurrenceKey: null,
        participantCharges: [],
      },
    ];

    const pendingLessons = getPendingSelfEmploymentLessons(overrides, students);

    expect(pendingLessons.map((item) => item.lesson.id)).toEqual(["lesson-1", "lesson-2"]);
  });

  it("limits banner lessons to three items and reports the hidden count", () => {
    const overrides = Array.from({ length: 5 }, (_, index) => ({
      id: `lesson-${index + 1}`,
      title: `Lesson ${index + 1}`,
      startsAt: `2026-03-0${index + 1}T10:00:00.000Z`,
      durationMin: 60,
      status: "completed" as const,
      isRegisteredInSelfEmployment: false,
      notes: "",
      createdAt: `2026-03-0${index + 1}T11:00:00.000Z`,
      updatedAt: `2026-03-0${index + 1}T11:00:00.000Z`,
      seriesId: null,
      occurrenceKey: null,
      participantCharges: [],
    }));

    const bannerState = getPendingSelfEmploymentBannerState(overrides, students);

    expect(bannerState.visibleLessons).toHaveLength(3);
    expect(bannerState.hiddenCount).toBe(2);
  });

  it("resets self-employment flag for lessons that are no longer completed", () => {
    const lesson: LessonOverride = {
      id: "lesson-1",
      title: "JS",
      startsAt: "2026-03-10T10:00:00.000Z",
      durationMin: 60,
      status: "cancelled",
      isRegisteredInSelfEmployment: true,
      notes: "",
      createdAt: "2026-03-10T11:00:00.000Z",
      updatedAt: "2026-03-10T11:00:00.000Z",
      seriesId: null,
      occurrenceKey: null,
      participantCharges: [],
    };

    expect(normalizeLessonOverride(lesson).isRegisteredInSelfEmployment).toBe(false);
  });
});
