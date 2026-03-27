import {
  eachDayOfInterval,
  eachMonthOfInterval,
  eachWeekOfInterval,
  endOfDay,
  endOfWeek,
  format,
  isWithinInterval,
  parseISO,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns";
import { ru } from "date-fns/locale";
import type {
  AnalyticsFilters,
  AnalyticsSummary,
  IncomeTimelinePoint,
  StudentIncomePoint,
} from "../../entities/analytics/model";
import type { PaymentRecord } from "../../entities/payment/model";
import type { Student } from "../../entities/student/model";
import { roundMoney } from "../lib/currency";
import { dateToInputValue } from "../lib/date";

function parseRangeStart(dateValue: string) {
  return startOfDay(new Date(`${dateValue}T00:00:00`));
}

function parseRangeEnd(dateValue: string) {
  return endOfDay(new Date(`${dateValue}T00:00:00`));
}

function buildBucketDate(paymentDate: Date, granularity: AnalyticsFilters["granularity"]) {
  if (granularity === "day") {
    return startOfDay(paymentDate);
  }

  if (granularity === "week") {
    return startOfWeek(paymentDate, { weekStartsOn: 1 });
  }

  return startOfMonth(paymentDate);
}

function buildBucketKey(date: Date) {
  return format(date, "yyyy-MM-dd");
}

function buildBucketLabel(date: Date, granularity: AnalyticsFilters["granularity"]) {
  if (granularity === "day") {
    return format(date, "dd MMM", { locale: ru });
  }

  if (granularity === "week") {
    const weekEnd = endOfWeek(date, { weekStartsOn: 1 });
    return `${format(date, "dd MMM", { locale: ru })} - ${format(weekEnd, "dd MMM", {
      locale: ru,
    })}`;
  }

  return format(date, "LLLL yyyy", { locale: ru });
}

function buildBuckets(filters: AnalyticsFilters) {
  const start = parseRangeStart(filters.dateFrom);
  const end = parseRangeEnd(filters.dateTo);

  if (filters.granularity === "day") {
    return eachDayOfInterval({ start, end });
  }

  if (filters.granularity === "week") {
    return eachWeekOfInterval({ start, end }, { weekStartsOn: 1 });
  }

  return eachMonthOfInterval({ start, end });
}

export function getDefaultAnalyticsFilters(now = new Date()): AnalyticsFilters {
  return {
    dateFrom: dateToInputValue(startOfMonth(subMonths(now, 5))),
    dateTo: dateToInputValue(now),
    studentIds: [],
    granularity: "month",
  };
}

export function getFilteredPayments(payments: PaymentRecord[], filters: AnalyticsFilters) {
  const start = parseRangeStart(filters.dateFrom);
  const end = parseRangeEnd(filters.dateTo);
  const hasStudentFilter = filters.studentIds.length > 0;

  return payments
    .filter((payment) => {
      const paymentDate = parseISO(payment.paidAt);
      if (!isWithinInterval(paymentDate, { start, end })) {
        return false;
      }

      if (hasStudentFilter && !filters.studentIds.includes(payment.studentId)) {
        return false;
      }

      return true;
    })
    .sort((left, right) => left.paidAt.localeCompare(right.paidAt));
}

export function buildIncomeTimeline(
  payments: PaymentRecord[],
  _students: Student[],
  filters: AnalyticsFilters,
) {
  const filteredPayments = getFilteredPayments(payments, filters);
  const bucketMap = new Map<string, IncomeTimelinePoint>(
    buildBuckets(filters).map((bucketDate) => {
      const bucketKey = buildBucketKey(bucketDate);
      return [
        bucketKey,
        {
          bucketKey,
          label: buildBucketLabel(bucketDate, filters.granularity),
          amount: 0,
          paymentsCount: 0,
        },
      ];
    }),
  );

  filteredPayments.forEach((payment) => {
    const bucketDate = buildBucketDate(parseISO(payment.paidAt), filters.granularity);
    const bucketKey = buildBucketKey(bucketDate);
    const current = bucketMap.get(bucketKey);

    if (!current) {
      return;
    }

    current.amount = roundMoney(current.amount + payment.amount);
    current.paymentsCount += 1;
  });

  return [...bucketMap.values()];
}

export function buildIncomeByStudent(
  payments: PaymentRecord[],
  students: Student[],
  filters: AnalyticsFilters,
) {
  const filteredPayments = getFilteredPayments(payments, filters);
  const studentsById = new Map(students.map((student) => [student.id, student]));
  const grouped = new Map<string, StudentIncomePoint>();

  filteredPayments.forEach((payment) => {
    const current = grouped.get(payment.studentId);
    const studentName = studentsById.get(payment.studentId)?.name ?? "Неизвестный ученик";

    if (current) {
      current.amount = roundMoney(current.amount + payment.amount);
      current.paymentsCount += 1;
      return;
    }

    grouped.set(payment.studentId, {
      studentId: payment.studentId,
      studentName,
      amount: payment.amount,
      paymentsCount: 1,
    });
  });

  return [...grouped.values()].sort((left, right) => {
    if (right.amount !== left.amount) {
      return right.amount - left.amount;
    }

    return left.studentName.localeCompare(right.studentName, "ru");
  });
}

export function buildIncomeSummary(
  payments: PaymentRecord[],
  students: Student[],
  filters: AnalyticsFilters,
): AnalyticsSummary {
  const filteredPayments = getFilteredPayments(payments, filters);
  const incomeByStudent = buildIncomeByStudent(payments, students, filters);
  const totalIncome = roundMoney(
    filteredPayments.reduce((sum, payment) => sum + payment.amount, 0),
  );
  const paymentsCount = filteredPayments.length;

  return {
    totalIncome,
    paymentsCount,
    averagePayment: paymentsCount ? roundMoney(totalIncome / paymentsCount) : 0,
    topStudent: incomeByStudent[0] ?? null,
  };
}
