import { create } from "zustand";
import type { LessonOccurrence } from "../../entities/lesson/model";

export type LearningRole = "teacher" | "student";

export interface RewardToastData {
  id: string;
  title: string;
  description: string;
  coins?: number;
  xp?: number;
  tone?: "reward" | "info" | "error";
}

export interface ReminderBanner {
  id: string;
  title: string;
  description: string;
}

interface StudentModalState {
  isOpen: boolean;
  studentId?: string;
}

interface LessonModalState {
  isOpen: boolean;
  recurringLessonId?: string;
  presetDate?: string;
  presetParticipantIds?: string[];
  defaultKind?: "one-off" | "recurring";
}

interface OccurrenceModalState {
  isOpen: boolean;
  occurrence?: LessonOccurrence;
}

interface UiState {
  studentModal: StudentModalState;
  lessonModal: LessonModalState;
  occurrenceModal: OccurrenceModalState;
  reminderBanners: ReminderBanner[];
  /** Демо-роль локального MVP; не является авторизацией. */
  learningRole: LearningRole;
  demoStudentId: string;
  rewardToasts: RewardToastData[];
  openStudentModal: (studentId?: string) => void;
  closeStudentModal: () => void;
  openLessonModal: (payload?: Partial<LessonModalState>) => void;
  closeLessonModal: () => void;
  openOccurrenceModal: (occurrence: LessonOccurrence) => void;
  closeOccurrenceModal: () => void;
  pushReminderBanner: (banner: ReminderBanner) => void;
  dismissReminderBanner: (id: string) => void;
  setLearningRole: (role: LearningRole) => void;
  setDemoStudentId: (studentId: string) => void;
  pushRewardToast: (toast: Omit<RewardToastData, "id"> & { id?: string }) => void;
  dismissRewardToast: (id: string) => void;
}

function readDemoRole(): LearningRole {
  try {
    return localStorage.getItem("tutor-flow:demo-role") === "student" ? "student" : "teacher";
  } catch {
    return "teacher";
  }
}

function readDemoStudentId(): string {
  try {
    return localStorage.getItem("tutor-flow:demo-student") ?? "";
  } catch {
    return "";
  }
}

function persistDemoRole(role: LearningRole) {
  try {
    localStorage.setItem("tutor-flow:demo-role", role);
  } catch {
    // localStorage может быть недоступен в приватном режиме — роль остаётся в памяти.
  }
}

function persistDemoStudent(studentId: string) {
  try {
    localStorage.setItem("tutor-flow:demo-student", studentId);
  } catch {
    // см. выше
  }
}

export const useUiStore = create<UiState>((set) => ({
  studentModal: { isOpen: false },
  lessonModal: { isOpen: false, defaultKind: "one-off" },
  occurrenceModal: { isOpen: false },
  reminderBanners: [],
  learningRole: readDemoRole(),
  demoStudentId: readDemoStudentId(),
  rewardToasts: [],
  openStudentModal: (studentId) => set({ studentModal: { isOpen: true, studentId } }),
  closeStudentModal: () => set({ studentModal: { isOpen: false } }),
  openLessonModal: (payload) =>
    set({
      lessonModal: {
        isOpen: true,
        defaultKind: payload?.defaultKind ?? "one-off",
        recurringLessonId: payload?.recurringLessonId,
        presetDate: payload?.presetDate,
        presetParticipantIds: payload?.presetParticipantIds,
      },
    }),
  closeLessonModal: () =>
    set({
      lessonModal: { isOpen: false, defaultKind: "one-off" },
    }),
  openOccurrenceModal: (occurrence) =>
    set({
      occurrenceModal: {
        isOpen: true,
        occurrence,
      },
    }),
  closeOccurrenceModal: () => set({ occurrenceModal: { isOpen: false } }),
  pushReminderBanner: (banner) =>
    set((state) => ({
      reminderBanners: state.reminderBanners.some((item) => item.id === banner.id)
        ? state.reminderBanners
        : [banner, ...state.reminderBanners],
    })),
  dismissReminderBanner: (id) =>
    set((state) => ({
      reminderBanners: state.reminderBanners.filter((banner) => banner.id !== id),
    })),
  setLearningRole: (role) => {
    persistDemoRole(role);
    set({ learningRole: role });
  },
  setDemoStudentId: (studentId) => {
    persistDemoStudent(studentId);
    set({ demoStudentId: studentId });
  },
  pushRewardToast: (toast) =>
    set((state) => ({
      rewardToasts: [
        ...state.rewardToasts,
        { ...toast, id: toast.id ?? `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}` },
      ].slice(-4),
    })),
  dismissRewardToast: (id) =>
    set((state) => ({ rewardToasts: state.rewardToasts.filter((toast) => toast.id !== id) })),
}));
