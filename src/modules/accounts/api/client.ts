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
  courseNodeId?: string | null;
  courseNodeTitle?: string | null;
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
  courseNodeId?: string | null;
  courseNodeTitle?: string | null;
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
  courseNodeId?: string | null;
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

export interface CloudOverviewLesson {
  id: string; title: string; startsAt: string; durationMin: number; status: CloudOccurrenceStatus;
  source: "series" | "override" | "one-off"; kind: "one-off" | "series"; seriesId: string | null; occurrenceKey: string | null;
  participants: Array<{ studentId: string; studentName: string; finalPrice: number | null }>;
}
export interface CloudOverview {
  currency: "RUB"; timezone: string; generatedAt: string; todayDate: string;
  metrics: {
    lessonsToday: number; completedToday: number; cancelledToday: number; scheduledToday: number; scheduledNext7Days: number;
    activeStudents: number; charged: number; paid: number; outstanding: number;
    chargedKopecks: number; paidKopecks: number; outstandingKopecks: number;
    todayIncome: number; todayIncomeKopecks: number; todayIncomePayments: number;
  };
  today: { date: string; lessons: CloudOverviewLesson[] };
  next7Days: { from: string; to: string; lessons: CloudOverviewLesson[] };
  accountingBasis: string;
}
export type CloudGranularity = "day" | "week" | "month";
export interface CloudAnalyticsBucket { bucketKey: string; label: string; amount: number; amountKopecks: number; paymentsCount: number }
export interface CloudAnalytics {
  currency: "RUB"; timezone: string; generatedAt: string;
  filters: { dateFrom: string; dateTo: string; granularity: CloudGranularity; studentIds: string[] };
  summary: { totalIncome: number; totalIncomeKopecks: number; paymentsCount: number; averagePayment: number; averagePaymentKopecks: number; topStudent: { studentId: string; studentName: string; amount: number; amountKopecks: number; paymentsCount: number } | null };
  timeline: CloudAnalyticsBucket[];
  incomeByStudent: Array<{ studentId: string; studentName: string; amount: number; amountKopecks: number; paymentsCount: number }>;
  accountingBasis: string;
}

export const cloudApi = {
  requestPasswordReset: (email: string) => request<{ ok: true }>("/auth/request-password-reset", { method: "POST", body: { email } }),
  resetPassword: (token: string, password: string) => request<{ ok: true }>("/auth/reset-password", { method: "POST", body: { token, password } }),
  changePassword: (currentPassword: string, newPassword: string) => request<{ ok: true }>("/auth/change-password", { method: "POST", body: { currentPassword, newPassword } }),
  listSessions: () => request<{ sessions: CloudSession[] }>("/auth/sessions"),
  getAudit: (limit = 20) => request<{ events: CloudAuditEvent[] }>(`/auth/me/audit?limit=${limit}`),
  revokeSession: (sessionId: string) => request<{ ok: true }>("/auth/sessions/revoke", { method: "POST", body: { sessionId } }),
  logoutAll: () => request<{ ok: true }>("/auth/logout-all", { method: "POST", body: {} }),
  listCourses: () => request<{courses: CloudCourse[]}>("/courses"),
  importCourseTemplate: (template:"unity-adventure"|"python-foundations"|"roblox-studio",key:string) => request<{course:CloudCourse;nodes:CloudCourseNode[];reused:boolean}>(`/courses/templates/${template}`,{method:"POST",headers:{"x-idempotency-key":key}}),
  listCourseStudents: (courseId:string) => request<{students:Array<{id:string;name:string;view:CloudStudentCourseView}>}>(`/courses/${encodeURIComponent(courseId)}/students`),
  createCourse: (input: {title:string;description?:string;isActive?:boolean}, key: string) => request<{course: CloudCourse}>("/courses",{method:"POST",body:input,headers:{"x-idempotency-key":key}}),
  getCourse: (id:string) => request<{course: CloudCourse; nodes: CloudCourseNode[]}>(`/courses/${encodeURIComponent(id)}`),
  createCourseNode: (courseId:string,input:{title:string;description?:string;kind:CloudNodeKind;position:number;prerequisiteNodeIds?:string[];requiredLevel?:number},key:string) => request<{node: CloudCourseNode}>(`/courses/${encodeURIComponent(courseId)}/nodes`,{method:"POST",body:input,headers:{"x-idempotency-key":key}}),
  updateCourseNode: (courseId:string,nodeId:string,input:{title?:string;description?:string;kind?:CloudNodeKind;position?:number;prerequisiteNodeIds?:string[];requiredLevel?:number;expectedRevision:number},key:string) => request<{node: CloudCourseNode}>(`/courses/${encodeURIComponent(courseId)}/nodes/${encodeURIComponent(nodeId)}`,{method:"PATCH",body:input,headers:{"x-idempotency-key":key}}),
  assignCourse: (courseId:string,studentId:string,input:{expectedRevision:number},key:string) => request<{assignment:{studentId:string;courseId:string}}>(`/courses/${encodeURIComponent(courseId)}/students/${encodeURIComponent(studentId)}`,{method:"PUT",body:input,headers:{"x-idempotency-key":key}}),
  setCourseProgress: (courseId:string,studentId:string,nodeId:string,status:"in_progress"|"completed"|"reset") => request<{view:CloudStudentCourseView}>(`/courses/${encodeURIComponent(courseId)}/students/${encodeURIComponent(studentId)}/progress/${encodeURIComponent(nodeId)}`,{method:"PUT",body:{status}}),
  myCourses: () => request<{current:CloudStudentCourseView|null}>("/me/courses"),
  startCourseNode: (courseId:string,nodeId:string) => request<{node:CloudCourseNode}>(`/me/courses/${encodeURIComponent(courseId)}/nodes/${encodeURIComponent(nodeId)}/start`,{method:"POST"}),
  // Теория и мини-тест: преподаватель
  getTeacherTheory: (courseId:string,nodeId:string) => request<{courseId:string;nodeId:string;material:CloudTeacherTheoryMaterial|null}>(`/courses/${encodeURIComponent(courseId)}/nodes/${encodeURIComponent(nodeId)}/theory`),
  saveTeacherTheory: (courseId:string,nodeId:string,input:CloudTheoryMaterialInput) => request<{material:CloudTeacherTheoryMaterial;replayed:boolean}>(`/courses/${encodeURIComponent(courseId)}/nodes/${encodeURIComponent(nodeId)}/theory`,{method:"PUT",body:input}),
  getTeacherTheoryAttempts: (courseId:string,nodeId:string,studentId?:string) => request<CloudTeacherTheoryAttempts>(`/courses/${encodeURIComponent(courseId)}/nodes/${encodeURIComponent(nodeId)}/theory/attempts${studentId ? `?studentId=${encodeURIComponent(studentId)}` : ""}`),
  // Личный банк вопросов преподавателя (STAGE57_QUESTION_BANK_API): только роль teacher, чужие банки недоступны.
  listBankQuestions: (query?: string) => request<CloudBankQuestionList>(`/question-bank${query && query.trim() ? `?query=${encodeURIComponent(query.trim())}` : ""}`),
  getBankQuestion: (id: string) => request<{ question: BankQuestion }>(`/question-bank/${encodeURIComponent(id)}`),
  createBankQuestion: (input: BankQuestionInput) => request<{ question: BankQuestion }>("/question-bank", { method: "POST", body: input }),
  updateBankQuestion: (id: string, input: BankQuestionUpdateInput) => request<{ question: BankQuestion }>(`/question-bank/${encodeURIComponent(id)}`, { method: "PUT", body: input }),
  // Теория и мини-тест: ученик (только собственные данные)
  getMyTheory: (courseId:string,nodeId:string) => request<CloudStudentTheory>(`/me/courses/${encodeURIComponent(courseId)}/nodes/${encodeURIComponent(nodeId)}/theory`),
  startTheoryAttempt: (courseId:string,nodeId:string) => request<{attempt:CloudTheoryActiveAttempt;resumed:boolean}>(`/me/courses/${encodeURIComponent(courseId)}/nodes/${encodeURIComponent(nodeId)}/theory/attempts`,{method:"POST"}),
  answerTheoryQuestion: (courseId:string,nodeId:string,attemptId:string,input:{questionId:string;optionId:string}) => request<CloudTheoryAnswerResult>(`/me/courses/${encodeURIComponent(courseId)}/nodes/${encodeURIComponent(nodeId)}/theory/attempts/${encodeURIComponent(attemptId)}/answers`,{method:"POST",body:input}),
  markTheoryProgress: (courseId:string,nodeId:string,input:{sectionId:string}|{blockId:string}) => request<{sectionId:string;alreadyStudied:boolean;progress:CloudTheoryProgress}>(`/me/courses/${encodeURIComponent(courseId)}/nodes/${encodeURIComponent(nodeId)}/theory/progress`,{method:"POST",body:input}),
  getMyTheoryAttempts: (courseId:string,nodeId:string) => request<CloudStudentTheoryAttempts>(`/me/courses/${encodeURIComponent(courseId)}/nodes/${encodeURIComponent(nodeId)}/theory/attempts`),
  getSettings: () => request<{ settings: CloudUserSettings; persisted: boolean }>("/me/settings"),
  saveSettings: (input: CloudUserSettingsInput) =>
    request<{ settings: CloudUserSettings; persisted: boolean }>("/me/settings", { method: "PUT", body: input }),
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
  createOneOff: (input: { title: string; startsAt: string; durationMin: number; notes: string; status?: CloudOccurrenceStatus; selfEmploymentRegistered?: boolean; courseNodeId?: string | null; participants: Array<{ studentId: string; finalPrice?: number }> }, key: string) =>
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
  getOverview: (tz = "Europe/Moscow") => request<{ overview: CloudOverview }>(`/overview?tz=${encodeURIComponent(tz)}`),
  getAnalytics: (input: { from: string; to: string; granularity: CloudGranularity; timezone: string; studentIds?: string[] }) => {
    const params = new URLSearchParams({ from: input.from, to: input.to, granularity: input.granularity, tz: input.timezone });
    if (input.studentIds?.length) params.set("studentId", input.studentIds.join(","));
    return request<{ analytics: CloudAnalytics }>(`/analytics?${params.toString()}`);
  },
  getFinance: (studentId: string) => request<{ finance: CloudFinanceSummary }>(`/finance/students/${encodeURIComponent(studentId)}`),
  recordPayment: (input: { occurrenceId: string; studentId: string; amount: number; paidAt?: string; note?: string }, key: string) =>
    request<{ payment: CloudFinancePayment; summary: CloudFinanceSummary }>("/finance/payments", { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  closeDebt: (input: { studentId: string; paidAt?: string; note?: string }, key: string) =>
    request<{ payments: CloudFinancePayment[]; summary: CloudFinanceSummary }>("/finance/close-debt", { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  correctPayment: (paymentId: string, input: { chargeId?: string; amount?: number; reason: string }, key: string) =>
    request<{ correction: CloudFinanceCorrection; summary: CloudFinanceSummary }>(`/finance/payments/${encodeURIComponent(paymentId)}/corrections`, { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  adjustCharge: (chargeId: string, input: { newAmount: number; expectedAmountKopecks: number; reason: string }, key: string) =>
    request<{ adjustment: CloudChargeAdjustment; summary: CloudFinanceSummary }>(`/finance/charges/${encodeURIComponent(chargeId)}/adjustments`, { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  getStudentRewards: (studentId: string) => request<{ student: {id:string;name:string}; balance: CloudRewardBalance; transactions: CloudRewardTransaction[]; achievements: CloudRewardAchievement[]; attendance: Array<{occurrenceId:string;status:string;note:string;updatedAt:string;title:string;startsAt:string}>; scope: {currencies:string;homework:string;boss:string} }>(`/learning/students/${encodeURIComponent(studentId)}/rewards`),
  getMyRewards: () => request<{ balance: CloudRewardBalance; streakDays: number; transactions: CloudRewardTransaction[]; achievements: CloudRewardAchievement[] }>("/me/rewards"),
  listAttendance: (occurrenceId: string) => request<{ occurrence: {id:string;title:string;status:string}; participants: Array<{studentId:string;studentName:string;status:CloudAttendanceStatus|null;note:string;updatedAt:string|null}> }>(`/learning/occurrences/${encodeURIComponent(occurrenceId)}/attendance`),
  setAttendance: (occurrenceId: string, studentId: string, input: {status:CloudAttendanceStatus;note?:string}, key: string) => request<{ attendance: {occurrenceId:string;studentId:string;status:CloudAttendanceStatus;note:string;updatedAt:string} }>(`/learning/occurrences/${encodeURIComponent(occurrenceId)}/attendance/${encodeURIComponent(studentId)}`, { method: "PUT", body: input, headers: { "x-idempotency-key": key } }),
  awardLesson: (occurrenceId: string, studentId: string, tier: "low"|"standard"|"high", key: string) => request<{ balance: CloudRewardBalance; newlyUnlocked: CloudRewardAchievement[]; replayed: boolean }>(`/learning/occurrences/${encodeURIComponent(occurrenceId)}/award/${encodeURIComponent(studentId)}`, { method: "POST", body: { tier }, headers: { "x-idempotency-key": key } }),
  manualReward: (studentId: string, input: {kind:"coins"|"xp";amount:number;reason:string}, key: string) => request<{ balance: CloudRewardBalance; transaction: CloudRewardTransaction; newlyUnlocked: CloudRewardAchievement[] }>(`/learning/students/${encodeURIComponent(studentId)}/rewards/manual`, { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  reverseReward: (studentId: string, transactionId: string, reason: string, key: string) => request<{ balance: CloudRewardBalance; transaction: CloudRewardTransaction }>(`/learning/students/${encodeURIComponent(studentId)}/rewards/${encodeURIComponent(transactionId)}/reverse`, { method: "POST", body: { reason }, headers: { "x-idempotency-key": key } }),
  listHomework: (studentId?: string) => request<{ assignments: CloudHomeworkAssignment[] }>(`/homework/assignments${studentId ? `?studentId=${encodeURIComponent(studentId)}` : ""}`),
  createHomework: (input: { studentId: string; title: string; description?: string; dueAt?: string | null; lessonOccurrenceId?: string | null; courseNodeId?: string | null }, key: string) => request<CloudHomeworkDetail>("/homework/assignments", { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  getHomework: (id: string) => request<CloudHomeworkDetail>(`/homework/assignments/${encodeURIComponent(id)}`),
  returnHomework: (id: string, input: { comment: string; expectedRevision?: number }, key: string) => request<CloudHomeworkDetail>(`/homework/assignments/${encodeURIComponent(id)}/return`, { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  reviewHomework: (id: string, input: { tier: "low" | "standard" | "high"; comment: string; expectedRevision: number }, key: string) => request<CloudHomeworkDetail & { rewardExisting: boolean; newlyUnlocked?: CloudRewardAchievement[] }>(`/homework/assignments/${encodeURIComponent(id)}/review`, { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  myHomework: () => request<{ assignments: CloudHomeworkAssignment[] }>("/me/homework"),
  myHomeworkDetail: (id: string) => request<CloudHomeworkDetail>(`/me/homework/${encodeURIComponent(id)}`),
  submitHomework: (id: string, input: { submissionText?: string; submissionUrl?: string; expectedRevision: number; attachments?: Array<{ name: string; mimeType: string; dataBase64: string }> }, key: string) => request<CloudHomeworkDetail>(`/me/homework/${encodeURIComponent(id)}/submit`, { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  listShopItems: () => request<{ items: CloudShopItem[] }>("/shop/items"),
  createShopItem: (input: { key: string; code?: string; title: string; description?: string; slot: CloudShopSlot; priceCoins: number; isActive?: boolean; icon?: string }, key: string) => request<{ item: CloudShopItem }>("/shop/items", { method: "POST", body: input, headers: { "x-idempotency-key": key } }),
  updateShopItem: (itemKey: string, input: { expectedRevision: number; title?: string; description?: string; priceCoins?: number; isActive?: boolean; icon?: string }, key: string) => request<{ item: CloudShopItem }>(`/shop/items/${encodeURIComponent(itemKey)}`, { method: "PATCH", body: input, headers: { "x-idempotency-key": key } }),
  listBosses: (studentId: string) => request<CloudBossList>(`/boss/students/${encodeURIComponent(studentId)}`),
  recordBossResult: (studentId: string, nodeId: string, result: CloudBossResult, key: string) => request<CloudBossOutcome>(`/boss/students/${encodeURIComponent(studentId)}/nodes/${encodeURIComponent(nodeId)}/attempts`, { method: "POST", body: { result }, headers: { "x-idempotency-key": key } }),
  myBosses: () => request<{ course: { id: string; title: string } | null; bosses: CloudMyBoss[]; note?: string }>("/me/boss"),
  myShop: () => request<CloudMyShop>("/me/shop"),
  purchaseShopItem: (itemKey: string, key: string) => request<{ entry: CloudInventoryEntry; balance: CloudRewardBalance; replayed?: boolean }>(`/me/shop/items/${encodeURIComponent(itemKey)}/purchase`, { method: "POST", headers: { "x-idempotency-key": key } }),
  setShopEquipped: (itemKey: string, equipped: boolean) => request<{ entry: CloudInventoryEntry; inventory: CloudInventoryEntry[]; equipped: CloudInventoryEntry[] }>(`/me/shop/inventory/${encodeURIComponent(itemKey)}/${equipped ? "equip" : "unequip"}`, { method: "POST" }),
};

export type CloudShopSlot = "avatar" | "frame" | "background" | "badge" | "accessory";
export type CloudBossResult = "failed" | "passed" | "passed_with_bonus";
export interface CloudShopItem { key: string; code: string; title: string; description: string; slot: CloudShopSlot; priceCoins: number; isActive: boolean; icon: string; revision: number; updatedAt: string; owned?: boolean; equipped?: boolean }
export interface CloudInventoryEntry { item: CloudShopItem; purchasedAt: string; equipped: boolean; pricePaidCoins: number }
export interface CloudMyShop { balance: CloudRewardBalance; items: CloudShopItem[]; inventory: CloudInventoryEntry[]; equipped: CloudInventoryEntry[] }
export interface CloudBossConfig { attemptsAllowed: number | null; reward: { low: number; standard: number; high: number }; xp: { low: number; standard: number; high: number } }
export interface CloudBossInfo { nodeId: string; courseId: string; title: string; description: string; position: number; bossConfig: CloudBossConfig; attemptsUsed: number; attemptsRemaining: number | null; status: CloudNodeStatus; courseRewardConfig?: CloudCourseRewardConfig }
export interface CloudBossList { studentId: string; course: { id: string; title: string; is_active?: boolean } | null; bosses: CloudBossInfo[]; assigned?: boolean; note?: string }
export interface CloudMyBoss extends Omit<CloudBossInfo, "nodeId"> { nodeId: string; attempts: Array<{ result: CloudBossResult }> }
export interface CloudBossOutcome { attempt: { id: string; result: CloudBossResult; createdAt: string }; attempts: number; attemptsRemaining: number | null; nodeCompleted: boolean; baseReward: { transactions: CloudRewardTransaction[]; existing: boolean } | null; bonusReward: { transactions: CloudRewardTransaction[] } | null; newlyUnlocked: CloudRewardAchievement[]; balance: CloudRewardBalance; node: CloudCourseNode; replayed?: boolean; error?: { code: string; message: string } }

export type CloudAttendanceStatus = "present" | "absent" | "late" | "excused";
export interface CloudRewardBalance { coins:number; xp:number; level:number; xpIntoLevel:number; xpForNextLevel:number; xpToNextLevel:number }
export interface CloudRewardTransaction { id:string; studentId:string; source:string; sourceId:string; rewardKind:"coins"|"xp"; amount:number; tier:string|null; reason:string; reversalOfId:string|null; createdAt:string; creatorEmail?:string|null; correctionKind?:string|null }
export interface CloudRewardAchievement { id:string; code:string; title:string; description:string; iconId:string; rewardCoins:number; rewardXp:number; unlockedAt:string|null }


export type CloudNodeKind = "lesson" | "practice" | "checkpoint" | "boss";
export type CloudNodeStatus = "locked" | "available" | "in_progress" | "completed";
export interface CloudCourseRewardConfig { lesson:{low:number;standard:number;high:number}; homework:{low:number;standard:number;high:number}; boss:{low:number;standard:number;high:number}; xp:{lesson:{low:number;standard:number;high:number}; homework:{low:number;standard:number;high:number}; boss:{low:number;standard:number;high:number}} }
export interface CloudCourse { id:string; title:string; description:string; isActive:boolean; rewardConfig:CloudCourseRewardConfig; revision:number; createdAt:string; updatedAt:string; assignedCount?:number; nodeCount?:number }
/** Сводка о теории узла в карточке курса ученика (присутствует, только если у узла есть материал). */
export interface CloudCourseNodeTheory { materialId:string; isPublished:boolean; requiredForProgression:boolean; testPassed:boolean; passedAt:string|null; attemptsCount:number; gatingActive:boolean }
export interface CloudCourseNode { id:string; courseId:string; title:string; description:string; kind:CloudNodeKind; position:number; prerequisiteNodeIds:string[]; requiredLevel:number; bossConfig?:unknown; revision:number; status?:CloudNodeStatus; progress?:{status:"in_progress"|"completed";startedAt:string|null;completedAt:string|null}|null; theory?:CloudCourseNodeTheory }
export interface CloudStudentCourseView { course:CloudCourse; nodes:CloudCourseNode[]; level:number; completedCount:number; total:number }

/* ===== Теория и мини-тест (STAGE55_THEORY_API) ===== */
export type CloudTheoryBlockType = "heading" | "text" | "callout" | "example" | "code";
export interface CloudTheoryHeadingBlock { id:string; type:"heading"; text:string }
export interface CloudTheoryTextBlock { id:string; type:"text"; text:string }
export interface CloudTheoryCalloutBlock { id:string; type:"callout"; title?:string; text:string }
export interface CloudTheoryExampleBlock { id:string; type:"example"; title?:string; text:string }
export interface CloudTheoryCodeBlock { id:string; type:"code"; title?:string; language:string; code:string }
export type CloudTheoryBlock = CloudTheoryHeadingBlock | CloudTheoryTextBlock | CloudTheoryCalloutBlock | CloudTheoryExampleBlock | CloudTheoryCodeBlock;
export interface CloudTheorySection { id:string; title:string; blockIds:string[] }
/* ===== Личный банк вопросов преподавателя (STAGE57_QUESTION_BANK_API) ===== */
export interface BankOption { id:string; position:number; text:string; isCorrect:boolean }
export interface BankQuestion {
  id:string; position:number; prompt:string; explanation:string; options:BankOption[]; correctOptionId:string|null;
  revision:number; createdAt:string; updatedAt:string;
}
export interface BankOptionInput { text:string; isCorrect?:boolean }
export interface BankQuestionInput { prompt:string; explanation?:string; options:BankOptionInput[] }
export interface BankQuestionUpdateInput extends BankQuestionInput { expectedRevision:number }
export interface CloudBankQuestionList { items:BankQuestion[]; total:number; query:string }

export interface CloudTheoryBankQuestionInput { bankQuestionId:string }
export interface CloudTheoryQuestionOptionInput { text:string; isCorrect?:boolean }
export interface CloudTheoryQuestionInput { prompt:string; explanation?:string; options:CloudTheoryQuestionOptionInput[] }
/** Вопрос мини-теста в PUT: либо команда скопировать актуальную версию из банка, либо полный ручной вопрос (без bankQuestionId). */
export type CloudTheoryQuestionDraftInput = CloudTheoryQuestionInput | CloudTheoryBankQuestionInput;
/** Тело PUT: полная замена материала. expectedRevision=0 — для нового материала. */
export interface CloudTheoryMaterialInput {
  title?:string; blocks:CloudTheoryBlock[]; sections?:CloudTheorySection[]; questions:CloudTheoryQuestionDraftInput[];
  thresholdPercent?:number; requiredForProgression?:boolean; isPublished?:boolean; rewardCoins?:number; rewardXp?:number; expectedRevision?:number;
}
export interface CloudTeacherTheoryOption { id:string; position:number; text:string; isCorrect:boolean }
export interface CloudTeacherTheoryQuestion {
  id:string; position:number; prompt:string; explanation:string; options:CloudTeacherTheoryOption[]; correctOptionId:string|null;
  /** Откуда скопирован вопрос (null у ручных). Информационно: при следующем PUT — только полный ручной объект без bankQuestionId. */
  copiedFromBankQuestionId:string|null; copiedFromBankRevision:number|null;
}
export interface CloudTeacherTheoryMaterial {
  id:string; courseId:string; nodeId:string; title:string; blocks:CloudTheoryBlock[]; sections:CloudTheorySection[];
  questions:CloudTeacherTheoryQuestion[]; thresholdPercent:number; passScore:number; questionCount:number; maxScore:number;
  requiredForProgression:boolean; isPublished:boolean; rewardCoins:number; rewardXp:number; revision:number; createdAt:string; updatedAt:string;
}
export interface CloudStudentTheoryOption { id:string; position:number; text:string }
export interface CloudStudentTheoryQuestion { id:string; position:number; prompt:string; options:CloudStudentTheoryOption[] }
/** Раскрытый ответ: приходит только после серверной проверки (или в завершённой истории). */
export interface CloudRevealedAnswer {
  questionId:string; questionPosition:number; prompt:string; selectedOptionId:string; selectedOptionText:string;
  correctOptionId:string; correctOptionText:string; correct:boolean; explanation:string; answeredAt:string;
}
export interface CloudTheoryProgress {
  studiedSectionIds:string[]; studiedCount:number; totalSections:number; percent:number; complete:boolean;
  sections:Array<{ id:string; title:string; studied:boolean; studiedAt:string|null }>;
}
export type CloudTheoryAttemptStatus = "in_progress" | "passed" | "failed";
export interface CloudTheoryAttemptSummary {
  id:string; materialId:string; courseNodeId:string; studentId:string; attemptNumber:number; status:CloudTheoryAttemptStatus;
  score:number; maxScore:number; passScore:number; thresholdPercent:number; scorePercent:number|null; passed:boolean;
  rewardGranted:boolean; rewardCoins:number; rewardXp:number; startedAt:string; completedAt:string|null; updatedAt:string;
}
export interface CloudTheoryActiveAttempt {
  id:string; attemptNumber:number; status:"in_progress"; startedAt:string; thresholdPercent:number; passScore:number; questionCount:number; maxScore:number;
  rewardCoins:number; rewardXp:number; answeredCount:number; questions:CloudStudentTheoryQuestion[]; answers:CloudRevealedAnswer[];
}
export interface CloudStudentTheory {
  courseId:string; nodeId:string; materialId:string;
  content:{ title:string; blocks:CloudTheoryBlock[]; sections:CloudTheorySection[] };
  questions:CloudStudentTheoryQuestion[];
  material:{ id:string; revision:number; title:string; isPublished:boolean; requiredForProgression:boolean; thresholdPercent:number; passScore:number; questionCount:number; maxScore:number; rewardCoins:number; rewardXp:number; canStart:boolean; updatedAt:string };
  progress:CloudTheoryProgress;
  test:{ requiredForProgression:boolean; isPublished:boolean; gating:boolean; passed:boolean; passedAt:string|null; attemptsCount:number; bestScore:number|null; lastAttempt:CloudTheoryAttemptSummary|null };
  activeAttempt:CloudTheoryActiveAttempt | null;
}
export interface CloudTheoryAnswerResult {
  answer:{ questionId:string; selectedOptionId:string; correct:boolean; correctOptionId:string; explanation:string; answeredAt:string; replayed:boolean };
  progress:{ answeredCount:number; questionCount:number; score:number; status:CloudTheoryAttemptStatus; finished:boolean; passed:boolean|null; passScore:number; thresholdPercent:number };
  result:null | { finished:true; status:"passed"|"failed"; passed:boolean; score:number; maxScore:number; passScore:number; thresholdPercent:number; scorePercent:number; reward:{ coins:number; xp:number; granted:boolean; alreadyGranted:boolean } };
}
export interface CloudTeacherTheoryAttempt extends CloudTheoryAttemptSummary { studentName:string; answers:CloudRevealedAnswer[] }
export interface CloudTeacherTheoryAttempts { courseId:string; nodeId:string; materialId:string|null; attempts:CloudTeacherTheoryAttempt[] }
export interface CloudStudentTheoryAttempts { courseId:string; nodeId:string; materialId:string; attempts:Array<CloudTheoryAttemptSummary & { answers:CloudRevealedAnswer[] }> }

export type CloudReminderMode = "banner-and-browser" | "banner" | "browser";
export interface CloudUserSettingsInput {
  reminderMinutes: number;
  reminderMode: CloudReminderMode;
  timeFormat: "24h" | "12h";
}
export interface CloudUserSettings extends CloudUserSettingsInput {
  updatedAt: string | null;
}
export interface CloudSession { id: string; createdAt: string; expiresAt: string; current: boolean }
export interface CloudAuditEvent { id: string; action: string; targetType: string | null; targetId: string | null; metadata: Record<string, string | number | boolean>; createdAt: string }

export function cloudErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  switch (error.code) {
    case "INVALID_RESET_TOKEN": return "Ссылка восстановления недействительна или уже использована. Запросите новое письмо.";
    case "INVALID_CURRENT_PASSWORD": return "Текущий пароль указан неверно. Пароль не изменён.";
    case "PASSWORD_REUSE": return "Новый пароль должен отличаться от текущего.";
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
      return "Не удалось связаться с приложением. Проверьте соединение и повторите попытку.";
    case "VALIDATION_ERROR":
      return error.message && /[А-Яа-яЁё]/.test(error.message)
        ? `Проверьте заполнение полей: ${error.message}`
        : "Проверьте заполнение полей и повторите.";
    case "VERSION_CONFLICT":
      return error.message || "Данные уже изменены в другом окне. Обновите и повторите.";
    // Личный банк вопросов (STAGE57_QUESTION_BANK_API)
    case "BANK_QUESTION_NOT_FOUND":
      return "Вопрос не найден в вашем личном банке. Возможно, он уже удалён или принадлежит другому преподавателю.";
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
    // Теория и мини-тест (STAGE55_THEORY_API)
    case "THEORY_TEST_REQUIRED":
      return "Сначала пройдите обязательный мини-тест по теории предыдущей темы.";
    case "THEORY_NOT_FOUND":
      return "Теория для этой темы пока не подготовлена преподавателем.";
    case "THEORY_NOT_PUBLISHED":
      return "Материал сейчас недоступен: начать тест нельзя. Историю попыток можно посмотреть ниже.";
    case "THEORY_INVALID":
      return "Материал теории ещё не настроен преподавателем. Попробуйте позже.";
    case "ATTEMPT_FINISHED":
      return "Попытка уже завершена. Обновите данные, чтобы увидеть итог.";
    case "ANSWER_ALREADY_SUBMITTED":
      return "Ответ на этот вопрос уже принят и не изменяется.";
    case "ATTEMPT_NOT_FOUND":
      return "Попытка не найдена. Возможно, она уже завершена или относится к другому узлу.";
    case "QUESTION_NOT_FOUND":
      return "Вопрос не найден в этой попытке. Обновите страницу.";
    case "INVALID_OPTION":
      return "Выбранный вариант не относится к этому вопросу. Обновите страницу.";
    case "SECTION_NOT_FOUND":
      return "Раздел теории не найден. Обновите страницу.";
    case "BLOCK_NOT_FOUND":
      return "Блок теории не найден. Обновите страницу.";
    case "NODE_LOCKED":
      return "Тема пока закрыта: сначала пройдите предыдущие темы.";
    case "NODE_COMPLETED":
      return "Тема уже завершена.";
    case "COURSE_NOT_ASSIGNED":
      return error.message || "Курс ещё не назначен ученику.";
    default:
      return fallback;
  }
}

export type CloudHomeworkStatus = "assigned" | "submitted" | "reviewed" | "returned";
export interface CloudHomeworkAttachment { id: string; name: string; mimeType: string; sizeBytes: number; sha256: string; createdAt: string; downloadUrl: string }
export interface CloudHomeworkSubmission { id: string; revision: number; submissionText: string; submissionUrl: string; submittedAt: string; reviewedAt: string | null; teacherComment: string; rewardTier: string | null; coinsAwarded: number; xpAwarded: number; attachments: CloudHomeworkAttachment[] }
export interface CloudHomeworkAssignment { id: string; studentId: string; studentName?: string; lessonOccurrenceId?: string | null; lessonTitle?: string | null; courseNodeId?: string | null; courseNodeTitle?: string | null; title: string; description: string; dueAt: string | null; status: CloudHomeworkStatus; revision: number; rewardRevision: number | null; rewardTier: string | null; coinsAwarded: number; xpAwarded: number; teacherComment: string; submittedAt: string | null; reviewedAt: string | null; createdAt: string; updatedAt: string }
export interface CloudHomeworkDetail { assignment: CloudHomeworkAssignment; submissions: CloudHomeworkSubmission[] }
