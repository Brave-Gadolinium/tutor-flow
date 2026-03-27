import { describe, expect, it } from "vitest";
import type { LessonOverride } from "../entities/lesson/model";
import type { PaymentRecord } from "../entities/payment/model";
import {
  buildPaymentBackfillPlan,
  reconcileLessonPayments,
} from "../shared/services/billingService";

describe("payment sync", () => {
  it("creates a payment record when a charge becomes paid", () => {
    const nextLesson: LessonOverride = {
      id: "lesson-1",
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
          isPaid: true,
          paidAt: "2026-03-12T11:00:00.000Z",
          paymentId: null,
        },
      ],
    };

    const result = reconcileLessonPayments({
      nextLesson,
      now: "2026-03-12T11:00:00.000Z",
    });

    expect(result.normalizedLesson.participantCharges[0].paymentId).toBeTruthy();
    expect(result.paymentsToUpsert).toHaveLength(1);
    expect(result.paymentsToUpsert[0].lessonOverrideId).toBe("lesson-1");
    expect(result.paymentsToUpsert[0].amount).toBe(1800);
  });

  it("removes a payment record when a charge becomes unpaid", () => {
    const previousLesson: LessonOverride = {
      id: "lesson-1",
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
          isPaid: true,
          paidAt: "2026-03-12T11:00:00.000Z",
          paymentId: "payment-1",
        },
      ],
    };

    const nextLesson: LessonOverride = {
      ...previousLesson,
      participantCharges: [
        {
          ...previousLesson.participantCharges[0],
          isPaid: false,
        },
      ],
    };

    const result = reconcileLessonPayments({
      previousLesson,
      nextLesson,
      now: "2026-03-12T12:00:00.000Z",
    });

    expect(result.paymentIdsToDelete).toEqual(["payment-1"]);
    expect(result.normalizedLesson.participantCharges[0].paymentId).toBeNull();
    expect(result.normalizedLesson.participantCharges[0].paidAt).toBeNull();
  });

  it("updates amount for an already linked paid charge", () => {
    const previousLesson: LessonOverride = {
      id: "lesson-1",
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
          isPaid: true,
          paidAt: "2026-03-12T11:00:00.000Z",
          paymentId: "payment-1",
        },
      ],
    };

    const existingPayments = new Map<string, PaymentRecord>([
      [
        "payment-1",
        {
          id: "payment-1",
          studentId: "s1",
          lessonOverrideId: "lesson-1",
          amount: 1800,
          paidAt: "2026-03-12T11:00:00.000Z",
          createdAt: "2026-03-12T11:00:00.000Z",
        },
      ],
    ]);

    const nextLesson: LessonOverride = {
      ...previousLesson,
      participantCharges: [
        {
          ...previousLesson.participantCharges[0],
          finalPrice: 2200,
        },
      ],
    };

    const result = reconcileLessonPayments({
      previousLesson,
      nextLesson,
      existingPaymentsById: existingPayments,
      now: "2026-03-12T12:00:00.000Z",
    });

    expect(result.paymentsToUpsert[0].id).toBe("payment-1");
    expect(result.paymentsToUpsert[0].amount).toBe(2200);
  });

  it("backfills payments for already paid lesson charges without duplicating existing records", () => {
    const lessons: LessonOverride[] = [
      {
        id: "lesson-1",
        title: "TypeScript",
        startsAt: "2026-03-08T10:00:00.000Z",
        durationMin: 60,
        status: "completed",
        isRegisteredInSelfEmployment: false,
        notes: "",
        createdAt: "2026-03-08T11:00:00.000Z",
        updatedAt: "2026-03-08T12:00:00.000Z",
        seriesId: null,
        occurrenceKey: null,
        participantCharges: [
          {
            studentId: "s1",
            hourlyRateSnapshot: 1800,
            finalPrice: 1800,
            isPaid: true,
            paidAt: "2026-03-08T12:00:00.000Z",
            paymentId: null,
          },
        ],
      },
    ];

    const existingPayments: PaymentRecord[] = [];
    const plan = buildPaymentBackfillPlan(lessons, existingPayments);

    expect(plan.lessonsToUpsert).toHaveLength(1);
    expect(plan.paymentsToUpsert).toHaveLength(1);

    const secondPlan = buildPaymentBackfillPlan(
      plan.lessonsToUpsert,
      plan.paymentsToUpsert,
    );

    expect(secondPlan.lessonsToUpsert).toHaveLength(0);
    expect(secondPlan.paymentsToUpsert).toHaveLength(0);
  });
});
