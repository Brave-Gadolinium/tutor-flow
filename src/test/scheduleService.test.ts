import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import type { LessonOverride, RecurringLesson } from "../entities/lesson/model";
import type { Student } from "../entities/student/model";
import { buildIsoFromDateAndTime } from "../shared/lib/date";
import { db } from "../shared/db/appDb";
import { getCalendarEvents, getLessonOverrideForOccurrence } from "../shared/services/scheduleService";

const lessonSeries: RecurringLesson = {
  id: "series-1",
  title: "РђР»РіРѕСЂРёС‚РјС‹",
  weekday: 1,
  startTime: "10:00",
  durationMin: 60,
  startDate: "2026-03-02",
  endDate: null,
  participantIds: ["s1"],
  notes: "",
  createdAt: "2026-03-01T10:00:00.000Z",
};

describe("scheduleService", () => {
  const march09OccurrenceKey = buildIsoFromDateAndTime("2026-03-09", "10:00");
  const march10MovedStart = buildIsoFromDateAndTime("2026-03-10", "12:00");
  const march02OccurrenceKey = buildIsoFromDateAndTime("2026-03-02", "10:00");
  const march16OccurrenceKey = buildIsoFromDateAndTime("2026-03-16", "10:00");

  it("projects recurring lessons into a calendar range", () => {
    const students: Student[] = [
      {
        id: "s1",
        name: "РђРЅРЅР°",
        contacts: "",
        notes: "",
        defaultHourlyRate: 1800,
        isActive: true,
        createdAt: "2026-03-01T10:00:00.000Z",
      },
    ];

    const events = getCalendarEvents(
      {
        start: new Date("2026-03-09T00:00:00.000Z"),
        end: new Date("2026-03-16T00:00:00.000Z"),
      },
      students,
      [lessonSeries],
      [],
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      title: "РђР»РіРѕСЂРёС‚РјС‹",
      source: "recurring",
      status: "scheduled",
    });
    expect(events[0].participantCharges[0].finalPrice).toBe(1800);
    expect(events[0].isRegisteredInSelfEmployment).toBe(false);
  });

  it("replaces a single recurring occurrence with an override", () => {
    const students: Student[] = [
      {
        id: "s1",
        name: "РђРЅРЅР°",
        contacts: "",
        notes: "",
        defaultHourlyRate: 1800,
        isActive: true,
        createdAt: "2026-03-01T10:00:00.000Z",
      },
    ];

    const overrides: LessonOverride[] = [
      {
        id: "override-1",
        title: "РђР»РіРѕСЂРёС‚РјС‹",
        startsAt: march10MovedStart,
        durationMin: 90,
        status: "scheduled",
        isRegisteredInSelfEmployment: false,
        notes: "РџРµСЂРµРЅРµСЃРµРЅ",
        createdAt: "2026-03-09T11:00:00.000Z",
        updatedAt: "2026-03-09T11:00:00.000Z",
        seriesId: "series-1",
        occurrenceKey: march09OccurrenceKey,
        participantCharges: [
          { studentId: "s1", hourlyRateSnapshot: 1800, finalPrice: 2700, isPaid: false, paidAt: null },
        ],
      },
    ];

    const events = getCalendarEvents(
      {
        start: new Date("2026-03-09T00:00:00.000Z"),
        end: new Date("2026-03-16T00:00:00.000Z"),
      },
      students,
      [lessonSeries],
      overrides,
    );

    expect(events).toHaveLength(1);
    expect(events[0].startsAt).toBe(march10MovedStart);
    expect(events[0].source).toBe("override");
    expect(events[0].durationMin).toBe(90);
  });

  it("keeps completed override prices frozen while future recurring lessons use the new student rate", () => {
    const studentsWithNewRate: Student[] = [
      {
        id: "s1",
        name: "РђРЅРЅР°",
        contacts: "",
        notes: "",
        defaultHourlyRate: 2200,
        isActive: true,
        createdAt: "2026-03-01T10:00:00.000Z",
      },
    ];

    const overrides: LessonOverride[] = [
      {
        id: "override-2",
        title: "РђР»РіРѕСЂРёС‚РјС‹",
        startsAt: march02OccurrenceKey,
        durationMin: 60,
        status: "completed",
        isRegisteredInSelfEmployment: false,
        notes: "",
        createdAt: "2026-03-02T11:00:00.000Z",
        updatedAt: "2026-03-02T11:00:00.000Z",
        seriesId: "series-1",
        occurrenceKey: march02OccurrenceKey,
        participantCharges: [
          { studentId: "s1", hourlyRateSnapshot: 1800, finalPrice: 1800, isPaid: false, paidAt: null },
        ],
      },
    ];

    const events = getCalendarEvents(
      {
        start: new Date("2026-03-02T00:00:00.000Z"),
        end: new Date("2026-03-17T00:00:00.000Z"),
      },
      studentsWithNewRate,
      [lessonSeries],
      overrides,
    );

    const completedEvent = events.find((event) => event.status === "completed");
    const futureScheduledEvent = events.find(
      (event) => event.status === "scheduled" && event.startsAt === march16OccurrenceKey,
    );

    expect(completedEvent?.participantCharges[0].finalPrice).toBe(1800);
    expect(futureScheduledEvent?.participantCharges[0].finalPrice).toBe(2200);
  });

  it("resolves the persisted override id for a recurring occurrence", async () => {
    await db.lessonOverrides.put({
      id: "override-completed",
      title: "Алгоритмы",
      startsAt: march09OccurrenceKey,
      durationMin: 60,
      status: "completed",
      isRegisteredInSelfEmployment: false,
      notes: "",
      createdAt: march09OccurrenceKey,
      updatedAt: march09OccurrenceKey,
      seriesId: "series-1",
      occurrenceKey: march09OccurrenceKey,
      participantCharges: [
        { studentId: "s1", hourlyRateSnapshot: 1800, finalPrice: 1800, isPaid: false, paidAt: null },
      ],
    });

    const [occurrence] = getCalendarEvents(
      {
        start: new Date("2026-03-09T00:00:00.000Z"),
        end: new Date("2026-03-16T00:00:00.000Z"),
      },
      [],
      [lessonSeries],
      await db.lessonOverrides.toArray(),
    );

    const resolved = await getLessonOverrideForOccurrence(occurrence);
    expect(resolved?.id).toBe("override-completed");
  });
});
