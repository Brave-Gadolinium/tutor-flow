import { describe, expect, it } from "vitest";
import type { PaymentRecord } from "../entities/payment/model";
import type { Student } from "../entities/student/model";
import { buildIsoFromDateAndTime } from "../shared/lib/date";
import {
  buildIncomeByStudent,
  buildIncomeSummary,
  buildIncomeTimeline,
  getFilteredPayments,
} from "../shared/services/analyticsService";

const students: Student[] = [
  {
    id: "s1",
    name: "Анна",
    contacts: "",
    notes: "",
    defaultHourlyRate: 1800,
    isActive: true,
    createdAt: buildIsoFromDateAndTime("2026-01-10", "10:00"),
  },
  {
    id: "s2",
    name: "Илья",
    contacts: "",
    notes: "",
    defaultHourlyRate: 2200,
    isActive: true,
    createdAt: buildIsoFromDateAndTime("2026-01-12", "12:00"),
  },
];

const payments: PaymentRecord[] = [
  {
    id: "p1",
    studentId: "s1",
    lessonOverrideId: "l1",
    amount: 2000,
    paidAt: buildIsoFromDateAndTime("2026-03-02", "10:00"),
    createdAt: buildIsoFromDateAndTime("2026-03-02", "10:00"),
  },
  {
    id: "p2",
    studentId: "s1",
    lessonOverrideId: "l2",
    amount: 2500,
    paidAt: buildIsoFromDateAndTime("2026-03-03", "11:00"),
    createdAt: buildIsoFromDateAndTime("2026-03-03", "11:00"),
  },
  {
    id: "p3",
    studentId: "s2",
    lessonOverrideId: "l3",
    amount: 3000,
    paidAt: buildIsoFromDateAndTime("2026-03-09", "12:00"),
    createdAt: buildIsoFromDateAndTime("2026-03-09", "12:00"),
  },
  {
    id: "p4",
    studentId: "s2",
    lessonOverrideId: "l4",
    amount: 3500,
    paidAt: buildIsoFromDateAndTime("2026-04-15", "13:00"),
    createdAt: buildIsoFromDateAndTime("2026-04-15", "13:00"),
  },
];

describe("analyticsService", () => {
  it("filters payments by date range", () => {
    const filtered = getFilteredPayments(payments, {
      dateFrom: "2026-03-03",
      dateTo: "2026-03-31",
      studentIds: [],
      granularity: "day",
    });

    expect(filtered.map((payment) => payment.id)).toEqual(["p2", "p3"]);
  });

  it("filters payments by several students", () => {
    const filtered = getFilteredPayments(payments, {
      dateFrom: "2026-03-01",
      dateTo: "2026-04-30",
      studentIds: ["s2"],
      granularity: "month",
    });

    expect(filtered.map((payment) => payment.id)).toEqual(["p3", "p4"]);
  });

  it("aggregates income by day", () => {
    const timeline = buildIncomeTimeline(payments, students, {
      dateFrom: "2026-03-02",
      dateTo: "2026-03-03",
      studentIds: [],
      granularity: "day",
    });

    expect(timeline).toHaveLength(2);
    expect(timeline.map((point) => point.amount)).toEqual([2000, 2500]);
    expect(timeline.map((point) => point.paymentsCount)).toEqual([1, 1]);
  });

  it("aggregates income by week", () => {
    const timeline = buildIncomeTimeline(payments, students, {
      dateFrom: "2026-03-02",
      dateTo: "2026-03-15",
      studentIds: [],
      granularity: "week",
    });

    expect(timeline).toHaveLength(2);
    expect(timeline[0].amount).toBe(4500);
    expect(timeline[0].paymentsCount).toBe(2);
    expect(timeline[1].amount).toBe(3000);
    expect(timeline[1].paymentsCount).toBe(1);
  });

  it("aggregates income by month", () => {
    const timeline = buildIncomeTimeline(payments, students, {
      dateFrom: "2026-03-01",
      dateTo: "2026-04-30",
      studentIds: [],
      granularity: "month",
    });

    expect(timeline).toHaveLength(2);
    expect(timeline[0].amount).toBe(7500);
    expect(timeline[1].amount).toBe(3500);
  });

  it("builds a descending student income ranking", () => {
    const ranking = buildIncomeByStudent(payments, students, {
      dateFrom: "2026-03-01",
      dateTo: "2026-04-30",
      studentIds: [],
      granularity: "month",
    });

    expect(ranking).toEqual([
      {
        studentId: "s2",
        studentName: "Илья",
        amount: 6500,
        paymentsCount: 2,
      },
      {
        studentId: "s1",
        studentName: "Анна",
        amount: 4500,
        paymentsCount: 2,
      },
    ]);
  });

  it("keeps summary totals aligned with timeline and student breakdown", () => {
    const filters = {
      dateFrom: "2026-03-01",
      dateTo: "2026-04-30",
      studentIds: [],
      granularity: "month" as const,
    };
    const timeline = buildIncomeTimeline(payments, students, filters);
    const ranking = buildIncomeByStudent(payments, students, filters);
    const summary = buildIncomeSummary(payments, students, filters);

    expect(summary.totalIncome).toBe(
      timeline.reduce((sum, point) => sum + point.amount, 0),
    );
    expect(summary.totalIncome).toBe(
      ranking.reduce((sum, point) => sum + point.amount, 0),
    );
    expect(summary.paymentsCount).toBe(4);
    expect(summary.averagePayment).toBe(2750);
    expect(summary.topStudent?.studentId).toBe("s2");
  });
});
