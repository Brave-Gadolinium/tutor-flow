export const lessonStatuses = ["scheduled", "completed", "cancelled"] as const;

export type LessonStatus = (typeof lessonStatuses)[number];

export interface ParticipantCharge {
  studentId: string;
  hourlyRateSnapshot: number;
  finalPrice: number;
  isPaid: boolean;
  paidAt?: string | null;
  paymentId?: string | null;
}

export interface RecurringLesson {
  id: string;
  title: string;
  weekday: number;
  startTime: string;
  durationMin: number;
  startDate: string;
  endDate?: string | null;
  participantIds: string[];
  notes: string;
  createdAt: string;
}

export interface LessonOverride {
  id: string;
  title: string;
  startsAt: string;
  durationMin: number;
  status: LessonStatus;
  isRegisteredInSelfEmployment: boolean;
  notes: string;
  participantCharges: ParticipantCharge[];
  createdAt: string;
  updatedAt: string;
  seriesId?: string | null;
  occurrenceKey?: string | null;
  learningNodeId?: string | null;
  lessonKind?: "regular" | "boss";
}

export type LessonSource = "recurring" | "override" | "one-off";

export interface LessonOccurrence {
  id: string;
  source: LessonSource;
  title: string;
  startsAt: string;
  durationMin: number;
  status: LessonStatus;
  isRegisteredInSelfEmployment: boolean;
  notes: string;
  participantCharges: ParticipantCharge[];
  learningNodeId?: string | null;
  lessonKind?: "regular" | "boss";
  seriesId?: string | null;
  occurrenceKey?: string | null;
  recurringLessonId?: string | null;
  isRecurring: boolean;
  canEditSeries: boolean;
}

export interface CalendarRange {
  start: Date;
  end: Date;
}
