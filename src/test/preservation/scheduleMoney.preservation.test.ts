import "fake-indexeddb/auto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { ParticipantCharge } from "../../entities/lesson/model";
import type { Student } from "../../entities/student/model";
import { buildIsoFromDateAndTime } from "../../shared/lib/date";
import { db } from "../../shared/db/appDb";
import { ensureStudentProfile } from "../../shared/services/learningService";
import {
  getCalendarEventsForRange,
  saveOccurrenceOverride,
  saveOneOffLesson,
  saveRecurringLesson,
} from "../../shared/services/scheduleService";
import {
  closeStudentDebt,
  getStudentDebt,
} from "../../shared/services/billingService";

/**
 * Синтетические сквозные проверки C01/C02 на реальных Dexie-сервисах.
 * Основание: PARITY.md C01, C02 и F02, F04, F05, F07; TASKS.md T06-T08, T12.
 * Проверки не импортируют будущую реализацию и не заменяют HTTP/PostgreSQL.
 */

const studentA: Student = {
  id: "student-a",
  name: "Синтетическая Анна",
  contacts: "",
  notes: "",
  defaultHourlyRate: 1800,
  isActive: true,
  createdAt: "2026-02-20T09:00:00.000Z",
};

const studentB: Student = {
  id: "student-b",
  name: "Синтетический Борис",
  contacts: "",
  notes: "",
  defaultHourlyRate: 2400,
  isActive: true,
  createdAt: "2026-02-20T09:05:00.000Z",
};

const marchRange = {
  start: new Date(2026, 2, 2, 0, 0, 0),
  end: new Date(2026, 2, 17, 0, 0, 0),
};

describe("C01: групповая серия сохраняет участников и цены при переносе одного занятия", () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await db.students.bulkPut([studentA, studentB]);
  });

  afterAll(async () => {
    await db.delete();
  });

  it("создаёт цены по индивидуальным ставкам и переносит только выбранное occurrence", async () => {
    const series = await saveRecurringLesson({
      title: "Синтетическая группа",
      weekday: 1,
      startTime: "10:00",
      durationMin: 60,
      startDate: "2026-03-02",
      endDate: "2026-03-16",
      participantIds: [studentA.id, studentB.id],
      notes: "",
    });

    const before = await getCalendarEventsForRange(marchRange);
    expect(before).toHaveLength(3);
    expect(before.map((event) => event.source)).toEqual(["recurring", "recurring", "recurring"]);
    for (const event of before) {
      expect(event.participantCharges.map((charge) => charge.studentId)).toEqual([
        studentA.id,
        studentB.id,
      ]);
      expect(event.participantCharges.map((charge) => charge.finalPrice)).toEqual([1800, 2400]);
      expect(event.participantCharges.map((charge) => charge.hourlyRateSnapshot)).toEqual([1800, 2400]);
      expect(event.participantCharges.every((charge) => !charge.isPaid)).toBe(true);
    }

    const selected = before[0];
    const movedStart = buildIsoFromDateAndTime("2026-03-03", "12:00");
    const originalSeries = await db.recurringLessons.get(series.id);
    expect(originalSeries).toEqual(series);

    const firstOverride = await saveOccurrenceOverride({
      occurrence: selected,
      title: selected.title,
      startsAt: movedStart,
      durationMin: 90,
      notes: "Синтетический перенос",
      status: "scheduled",
      participantCharges: selected.participantCharges,
    });

    const afterMove = await getCalendarEventsForRange(marchRange);
    expect(afterMove).toHaveLength(3);
    expect(afterMove.filter((event) => event.source === "override")).toHaveLength(1);
    expect(afterMove.filter((event) => event.source === "recurring")).toHaveLength(2);

    const moved = afterMove.find((event) => event.source === "override");
    expect(moved).toMatchObject({
      id: `${series.id}::${selected.occurrenceKey}`,
      startsAt: movedStart,
      durationMin: 90,
      notes: "Синтетический перенос",
      seriesId: series.id,
    });
    expect(moved?.participantCharges.map((charge) => charge.finalPrice)).toEqual([1800, 2400]);

    const regularAfterMove = afterMove.filter((event) => event.source === "recurring");
    expect(regularAfterMove.map((event) => event.startsAt)).toEqual([
      buildIsoFromDateAndTime("2026-03-09", "10:00"),
      buildIsoFromDateAndTime("2026-03-16", "10:00"),
    ]);
    expect(regularAfterMove.every((event) => event.durationMin === 60)).toBe(true);
    expect(regularAfterMove.flatMap((event) => event.participantCharges.map((charge) => charge.finalPrice)))
      .toEqual([1800, 2400, 1800, 2400]);
    expect(await db.recurringLessons.get(series.id)).toEqual(series);
    expect(await db.lessonOverrides.count()).toBe(1);

    const secondMovedStart = buildIsoFromDateAndTime("2026-03-04", "11:00");
    const secondOverride = await saveOccurrenceOverride({
      occurrence: moved!,
      title: moved!.title,
      startsAt: secondMovedStart,
      durationMin: 60,
      notes: "Синтетический перенос повторно",
      status: "scheduled",
      participantCharges: moved!.participantCharges,
    });

    expect(secondOverride.id).toBe(firstOverride.id);
    expect(await db.lessonOverrides.count()).toBe(1);
    const afterSecondMove = await getCalendarEventsForRange(marchRange);
    expect(afterSecondMove).toHaveLength(3);
    expect(afterSecondMove.filter((event) => event.source === "override")).toHaveLength(1);
    expect(afterSecondMove.find((event) => event.source === "override")?.startsAt).toBe(secondMovedStart);
    expect(await db.recurringLessons.get(series.id)).toEqual(series);
  });
});

describe("C02: оплата, долг и закрытие остатка согласованы и идемпотентны", () => {
  beforeEach(async () => {
    await db.delete();
    await db.open();
    await db.students.bulkPut([studentA, studentB]);
    await ensureStudentProfile(studentA.id);
    await ensureStudentProfile(studentB.id);
    const profiles = await db.studentProfiles.toArray();
    for (const profile of profiles) {
      await db.studentProfiles.put({ ...profile, coinsBalance: 125 });
    }
  });

  afterAll(async () => {
    await db.delete();
  });

  it("создаёт оплату только отмеченному ученику, закрывает долг другого и не дублирует сумму при повторе", async () => {
    const charges: ParticipantCharge[] = [
      {
        studentId: studentA.id,
        hourlyRateSnapshot: 2000,
        finalPrice: 2000,
        isPaid: false,
        paidAt: null,
        paymentId: null,
      },
      {
        studentId: studentB.id,
        hourlyRateSnapshot: 1500,
        finalPrice: 1500,
        isPaid: true,
        paidAt: "2026-03-10T12:00:00.000Z",
        paymentId: null,
      },
    ];

    const lesson = await saveOneOffLesson({
      title: "Синтетический смешанный урок",
      startsAt: buildIsoFromDateAndTime("2026-03-10", "10:00"),
      durationMin: 60,
      notes: "",
      status: "completed",
      participantCharges: charges,
    });

    let payments = await db.payments.toArray();
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      studentId: studentB.id,
      lessonOverrideId: lesson.id,
      amount: 1500,
      paidAt: "2026-03-10T12:00:00.000Z",
    });
    expect(await getStudentDebt(studentA.id)).toBe(2000);
    expect(await getStudentDebt(studentB.id)).toBe(0);

    await closeStudentDebt(studentA.id);

    let lessons = await db.lessonOverrides.toArray();
    payments = await db.payments.toArray();
    expect(payments).toHaveLength(2);
    expect(payments.map((payment) => payment.amount).sort((a, b) => a - b)).toEqual([1500, 2000]);
    expect(new Set(payments.map((payment) => payment.studentId))).toEqual(
      new Set([studentA.id, studentB.id]),
    );
    expect(payments.every((payment) => payment.lessonOverrideId === lesson.id)).toBe(true);
    expect(payments.every((payment) => typeof payment.paidAt === "string" && payment.paidAt.length > 0))
      .toBe(true);

    expect(lessons).toHaveLength(1);
    expect(lessons[0].participantCharges.map((charge) => charge.isPaid)).toEqual([true, true]);
    expect(lessons[0].participantCharges.every((charge) => Boolean(charge.paymentId))).toBe(true);
    expect(new Set(lessons[0].participantCharges.map((charge) => charge.paymentId))).toEqual(
      new Set(payments.map((payment) => payment.id)),
    );
    expect(await getStudentDebt(studentA.id)).toBe(0);
    expect(await getStudentDebt(studentB.id)).toBe(0);
    expect(payments.reduce((sum, payment) => sum + payment.amount, 0)).toBe(3500);

    const paymentsBeforeRetry = JSON.stringify(payments);
    const lessonBeforeRetry = JSON.stringify(lessons[0]);
    await closeStudentDebt(studentA.id);

    payments = await db.payments.toArray();
    lessons = await db.lessonOverrides.toArray();
    expect(JSON.stringify(payments)).toBe(paymentsBeforeRetry);
    expect(lessons).toHaveLength(1);
    expect(JSON.stringify(lessons[0])).toBe(lessonBeforeRetry);
    expect(payments.reduce((sum, payment) => sum + payment.amount, 0)).toBe(3500);
    expect(await db.rewardTransactions.count()).toBe(0);
    expect((await db.studentProfiles.toArray()).map((profile) => profile.coinsBalance))
      .toEqual([125, 125]);
  });
});
