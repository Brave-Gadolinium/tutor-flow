export type CloudRole = "teacher" | "student" | "admin";

export interface CloudUser {
  id: string;
  email: string;
  role: CloudRole;
  emailConfirmed: boolean;
}

export interface CloudStudent {
  id: string;
  name: string;
  contacts: string;
  notes: string;
  is_active: boolean;
  default_hourly_rate: number;
  has_account: boolean;
  created_at: string;
  updated_at: string;
}

export interface CloudLesson {
  id: string;
  studentId: string;
  title: string;
  startsAt: string;
  durationMin: number;
  status: "scheduled" | "completed" | "cancelled";
  createdAt?: string;
  updatedAt?: string;
}

export interface CloudInvitation {
  email: string;
  path: string;
  expiresAt: string;
}

export interface CloudStudentDetail {
  student: CloudStudent;
  lessons: CloudLesson[];
}


export interface CloudParticipant {
  studentId: string;
  studentName: string;
  hourlyRateSnapshot?: number;
  finalPrice?: number;
  isPaid?: boolean;
  paidAt?: string;
}
export type CloudOccurrenceStatus = "scheduled" | "completed" | "cancelled";
export interface CloudOccurrence {
  id: string;
  source: "series" | "override" | "one-off";
  kind: "one-off" | "series";
  title: string;
  startsAt: string;
  durationMin: number;
  status: CloudOccurrenceStatus;
  notes?: string;
  revision: number;
  seriesId?: string;
  occurrenceKey?: string;
  timezone: string | null;
  originalStartsAt?: string;
  createdAt: string;
  updatedAt: string;
  isMaterialized?: boolean;
  selfEmploymentRegistered?: boolean;
  participants: CloudParticipant[];
}
export interface CloudSeries {
  id: string;
  title: string;
  weekday: number;
  startTime: string;
  startDate: string;
  endDate: string | null;
  timezone: string;
  durationMin: number;
  notes: string;
  revision: number;
  participantIds: string[];
  createdAt: string;
  updatedAt: string;
  terminatedAt: string | null;
}
export interface CloudPreviewChange {
  kind: "change" | "add" | "remove" | "cancel" | "keep";
  reason: string;
  before?: CloudOccurrence;
  after?: CloudOccurrence;
}
export interface CloudSeriesPreview {
  action: "update" | "terminate";
  seriesId: string;
  cancelMoved: boolean;
  changes: CloudPreviewChange[];
  summary: Record<CloudPreviewChange["kind"], number>;
}
export interface CloudSeriesInput {
  title: string;
  weekday: number;
  startTime: string;
  startDate: string;
  endDate: string | null;
  timezone: string;
  durationMin: number;
  notes: string;
  participantIds: string[];
}
export interface CloudOccurrenceInput {
  title: string;
  startsAt: string;
  durationMin: number;
  status: CloudOccurrenceStatus;
  selfEmploymentRegistered?: boolean;
  notes: string;
  participants: Array<{ studentId: string; finalPrice?: number }>;
  expectedVersion: number;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method: options.method ?? "GET",
      credentials: "include",
      headers: {
        accept: "application/json",
        ...(options.body === undefined ? {} : { "content-type": "application/json" }),
        ...options.headers,
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "Сервер недоступен");
  }
  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new ApiError(response.status, "INVALID_RESPONSE", "Сервер вернул неожиданный ответ");
    }
  }
  if (!response.ok) {
    const error = (payload as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(response.status, error?.code ?? "UNKNOWN_ERROR", error?.message ?? "Запрос не выполнен");
  }
  return payload as T;
}


export interface CloudChargeAdjustment {
  id: string; chargeId: string; deltaKopecks: number; previousAmountKopecks: number; newAmountKopecks: number;
  deltaAmount: number; previousAmount: number; newAmount: number; reason: string; authorId: string; authorEmail: string; createdAt: string;
}
export interface CloudFinanceCharge {
  id: string; occurrenceId: string; title: string; startsAt: string; status: CloudOccurrenceStatus;
  amount: number; paidAmount: number; remainingAmount: number; outstandingAmount: number; paid: boolean; paidAt: string | null;
  amountKopecks: number; paidKopecks: number; remainingKopecks: number; outstandingKopecks: number;
  adjustments: CloudChargeAdjustment[];
}
export interface CloudFinancePayment {
  id: string; studentId: string; amount: number; amountKopecks: number; netAmount: number; netKopecks: number;
  paidAt: string; createdAt: string; note: string;
  allocations: Array<{ chargeId: string; occurrenceId?: string; title?: string; startsAt?: string; amount: number; amountKopecks: number }>;
  corrections: Array<{ id: string; chargeId: string; paymentId?: string; amount: number; amountKopecks: number; reason: string; authorId: string; authorEmail: string; createdAt: string }>;
}
export interface CloudFinanceCorrection {
  id: string; paymentId: string; chargeId: string; amount: number; amountKopecks: number; reason: string; authorId: string; authorEmail: string; createdAt: string; note?: string;
}
export interface CloudFinanceSummary {
  studentId: string; studentName: string; currency: "RUB";
  totals: { charged: number; paid: number; outstanding: number; chargedKopecks: number; paidKopecks: number; outstandingKopecks: number };
  charges: CloudFinanceCharge[]; payments: CloudFinancePayment[];
  corrections: CloudFinanceCorrection[]; chargeAdjustments: CloudChargeAdjustment[];
  scope: { advances: boolean; realRefunds: boolean; paymentTransfer: boolean; note: string };
}

export const cloudApi = {
  me: () => request<{ user: CloudUser }>("/auth/me"),
  login: (email: string, password: string) =>
    request<{ user: CloudUser }>("/auth/login", { method: "POST", body: { email, password } }),
  logout: () => request<void>("/auth/logout", { method: "POST" }),
  acceptInvite: (token: string, password: string) =>
    request<{ user: CloudUser }>("/auth/accept-invite", { method: "POST", body: { token, password } }),
  listStudents: (filters: { q?: string; activity?: "all" | "active" | "paused" } = {}) => {
    const params = new URLSearchParams({ limit: "100", offset: "0" });
    if (filters.q?.trim()) params.set("q", filters.q.trim());
    if (filters.activity && filters.activity !== "all") params.set("activity", filters.activity);
    return request<{ items: CloudStudent[]; pagination: { total: number } }>(`/students?${params.toString()}`);
  },
  updateStudent: (id: string, input: { name?: string; contacts?: string; notes?: string; defaultHourlyRate?: number; isActive?: boolean }) =>
    request<{ student: CloudStudent }>(`/students/${encodeURIComponent(id)}`, { method: "PATCH", body: input }),
  getStudent: (id: string) => request<CloudStudentDetail>(`/students/${encodeURIComponent(id)}`),
  createStudent: (input: {
    name: string;
    contacts: string;
    notes: string;
    defaultHourlyRate: number;
    invitationEmail?: string;
  }) => request<{ student: CloudStudent; invitation?: CloudInvitation }>("/students", { method: "POST", body: input }),
  inviteStudent: (id: string, email: string) =>
    request<{ invitation: CloudInvitation }>(`/students/${encodeURIComponent(id)}/invitations`, {
      method: "POST",
      body: { email },
    }),
  createLesson: (
    studentId: string,
    input: { title: string; startsAt: string; durationMin: number },
    idempotencyKey?: string,
  ) =>
    request<{ lesson: CloudLesson }>(`/students/${encodeURIComponent(studentId)}/lessons`, {
      method: "POST",
      body: input,
      headers: idempotencyKey ? { "x-idempotency-key": idempotencyKey } : undefined,
    }),
  myLearning: () =>
    request<{ profile: { studentId: string; name: string; email: string }; lessons: CloudLesson[] }>("/me/learning"),
  listSchedule: (from: string, to: string, filters: { status?: string; kind?: string; studentId?: string; q?: string } = {}) => {
    const params = new URLSearchParams({ from, to });
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
    return request<{ occurrences: CloudOccurrence[] }>(`/schedule/occurrences?${params.toString()}`);
  },
  listPendingSelfEmployment: () => request<{ lessons: Array<{ id: string; title: string; startsAt: string; participantNames: string[] }> }>("/schedule/self-employment/pending"),
  createOneOff: (input: { title: string; startsAt: string; durationMin: number; notes: string; status?: CloudOccurrenceStatus; selfEmploymentRegistered?: boolean; participants: Array<{ studentId: string; finalPrice?: number }> }, key: string) =>
    request<{ occurrence: CloudOccurrence }>("/schedule/one-off", { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  listSeries: () => request<{ series: CloudSeries[] }>("/schedule/series"),
  createSeries: (input: CloudSeriesInput, key: string) =>
    request<{ series: CloudSeries }>("/schedule/series", { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  updateOccurrence: (id: string, input: CloudOccurrenceInput, key: string) =>
    request<{ occurrence: CloudOccurrence }>(`/schedule/occurrences/${encodeURIComponent(id)}`, { method: "PATCH", body: input, headers: { "x-idempotency-key": key } }),
  previewSeries: (id: string, input: ({ action: "update" } & CloudSeriesInput & { expectedVersion: number }) | { action: "terminate"; expectedVersion: number; cancelMoved?: boolean }) =>
    request<{ preview: CloudSeriesPreview }>(`/schedule/series/${encodeURIComponent(id)}/preview`, { method: "POST", body: input }),
  updateSeries: (id: string, input: CloudSeriesInput & { expectedVersion: number }, key: string) =>
    request<{ series: CloudSeries }>(`/schedule/series/${encodeURIComponent(id)}`, { method: "PATCH", body: input, headers: { "x-idempotency-key": key } }),
  terminateSeries: (id: string, input: { expectedVersion: number; cancelMoved: boolean }, key: string) =>
    request<{ series: CloudSeries }>(`/schedule/series/${encodeURIComponent(id)}/terminate`, { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  mySchedule: (from: string, to: string) =>
    request<{ occurrences: CloudOccurrence[] }>(`/me/schedule?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  getFinance: (studentId: string) => request<{ finance: CloudFinanceSummary }>(`/finance/students/${encodeURIComponent(studentId)}`),
  recordPayment: (input: { occurrenceId: string; studentId: string; amount: number; paidAt?: string; note?: string }, key: string) =>
    request<{ payment: CloudFinancePayment; summary: CloudFinanceSummary }>("/finance/payments", { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  closeDebt: (input: { studentId: string; paidAt?: string; note?: string }, key: string) =>
    request<{ payments: CloudFinancePayment[]; summary: CloudFinanceSummary }>("/finance/close-debt", { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  correctPayment: (paymentId: string, input: { chargeId?: string; amount?: number; reason: string }, key: string) =>
    request<{ correction: CloudFinanceCorrection; summary: CloudFinanceSummary }>(`/finance/payments/${encodeURIComponent(paymentId)}/corrections`, { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  adjustCharge: (chargeId: string, input: { newAmount: number; expectedAmountKopecks: number; reason: string }, key: string) =>
    request<{ adjustment: CloudChargeAdjustment; summary: CloudFinanceSummary }>(`/finance/charges/${encodeURIComponent(chargeId)}/adjustments`, { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
};

export function cloudErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  switch (error.code) {
    case "INVALID_CREDENTIALS":
      return "Неверная почта или пароль.";
    case "RATE_LIMITED":
      return "Слишком много попыток. Подождите минуту и повторите.";
    case "EMAIL_NOT_CONFIRMED":
      return "Почта аккаунта не подтверждена. Обратитесь к администратору сервиса.";
    case "INVALID_INVITE":
      return "Ссылка-приглашение недействительна или истекла. Попросите преподавателя создать новую.";
    case "INVITATION_ALREADY_USED":
    case "ACCOUNT_ALREADY_LINKED":
      return "У ученика уже есть связанный аккаунт.";
    case "EMAIL_IN_USE":
      return "Этот адрес уже используется другим аккаунтом. Укажите другую почту или обратитесь к преподавателю.";
    case "NETWORK_ERROR":
      return "Сервер недоступен. Проверьте соединение и повторите — данные формы сохранены.";
    case "VALIDATION_ERROR":
      return "Проверьте заполнение полей и повторите.";
    case "VERSION_CONFLICT":
      return error.message || "Данные уже изменены в другом окне. Обновите и повторите.";
    case "IDEMPOTENCY_CONFLICT":
      return "Этот запрос уже использовался для другого изменения. Обновите форму и повторите.";
    case "SERIES_ENDED":
      return "Серия уже прекращена: её занятия больше не изменяются.";
    case "PAID_PARTICIPANT_LOCKED":
      return "Оплаченного участника нельзя удалить или изменить ему цену.";
    case "INVALID_PARTICIPANT":
      return "В составе занятия есть недоступный ученик. Выберите активных учеников своего кабинета.";
    case "FORBIDDEN":
      return "Недостаточно прав для этого действия.";
    case "NOT_FOUND":
      return error.message || "Запись не найдена или уже недоступна.";
    default:
      return fallback;
  }
}
