export type AnalyticsGranularity = "day" | "week" | "month";

export interface AnalyticsFilters {
  dateFrom: string;
  dateTo: string;
  studentIds: string[];
  granularity: AnalyticsGranularity;
}

export interface IncomeTimelinePoint {
  bucketKey: string;
  label: string;
  amount: number;
  paymentsCount: number;
}

export interface StudentIncomePoint {
  studentId: string;
  studentName: string;
  amount: number;
  paymentsCount: number;
}

export interface AnalyticsSummary {
  totalIncome: number;
  paymentsCount: number;
  averagePayment: number;
  topStudent: StudentIncomePoint | null;
}

