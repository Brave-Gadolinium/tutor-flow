import { describe, expect, it } from "vitest";
import type { LessonOverride } from "../entities/lesson/model";
import type { PaymentRecord } from "../entities/payment/model";
import type { Student } from "../entities/student/model";
import {
  buildChargePreview,
  getAllPaidTotal,
  getStudentDebtFromOverrides,
  getStudentPaidTotal,
  getStudentPaymentHistory,
} from "../shared/services/billingService";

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
  {
    id: "s2",
    name: "РР»СЊСЏ",
    contacts: "",
    notes: "",
    defaultHourlyRate: 2400,
    isActive: true,
    createdAt: "2026-03-01T10:00:00.000Z",
  },
];

const payments: PaymentRecord[] = [
  {
    id: "p1",
    studentId: "s1",
    lessonOverrideId: "l1",
    amount: 1800,
    paidAt: "2026-03-10T12:00:00.000Z",
    createdAt: "2026-03-10T12:00:00.000Z",
  },
  {
    id: "p2",
    studentId: "s2",
    lessonOverrideId: "l1",
    amount: 2400,
    paidAt: "2026-03-10T12:05:00.000Z",
    createdAt: "2026-03-10T12:05:00.000Z",
  },
];

describe("billingService", () => {
  it("builds per-student price previews from hourly rates", () => {
    const charges = buildChargePreview(["s1", "s2"], students, 90);

    expect(charges).toEqual([
      {
        studentId: "s1",
        hourlyRateSnapshot: 1800,
        finalPrice: 2700,
        isPaid: false,
        paidAt: null,
        paymentId: null,
      },
      {
        studentId: "s2",
        hourlyRateSnapshot: 2400,
        finalPrice: 3600,
        isPaid: false,
        paidAt: null,
        paymentId: null,
      },
    ]);
  });

  it("counts debt only for completed unpaid charges", () => {
    const overrides: LessonOverride[] = [
      {
        id: "l1",
        title: "JS",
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
          { studentId: "s1", hourlyRateSnapshot: 1800, finalPrice: 1800, isPaid: false, paidAt: null },
          { studentId: "s2", hourlyRateSnapshot: 2400, finalPrice: 2400, isPaid: true, paidAt: "2026-03-10T12:00:00.000Z" },
        ],
      },
      {
        id: "l2",
        title: "React",
        startsAt: "2026-03-11T10:00:00.000Z",
        durationMin: 60,
        status: "cancelled",
        isRegisteredInSelfEmployment: false,
        notes: "",
        createdAt: "2026-03-11T11:00:00.000Z",
        updatedAt: "2026-03-11T11:00:00.000Z",
        seriesId: null,
        occurrenceKey: null,
        participantCharges: [
          { studentId: "s1", hourlyRateSnapshot: 1800, finalPrice: 1800, isPaid: false, paidAt: null },
        ],
      },
    ];

    expect(getStudentDebtFromOverrides("s1", overrides)).toBe(1800);
    expect(getStudentDebtFromOverrides("s2", overrides)).toBe(0);
  });

  it("calculates paid totals from payment records", () => {
    expect(getStudentPaidTotal("s1", payments)).toBe(1800);
    expect(getStudentPaidTotal("s2", payments)).toBe(2400);
    expect(getAllPaidTotal(payments)).toBe(4200);
  });

  it("builds student payment history with lesson context", () => {
    const overrides: LessonOverride[] = [
      {
        id: "l1",
        title: "JS",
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
            isPaid: true,
            paidAt: "2026-03-10T12:00:00.000Z",
            paymentId: "p1",
          },
        ],
      },
    ];

    const history = getStudentPaymentHistory("s1", payments, overrides);

    expect(history).toHaveLength(1);
    expect(history[0].lessonTitle).toBe("JS");
    expect(history[0].payment.amount).toBe(1800);
    expect(history[0].lessonStatus).toBe("completed");
  });
});
