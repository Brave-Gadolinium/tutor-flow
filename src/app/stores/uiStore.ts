import { create } from "zustand";
import type { LessonOccurrence } from "../../entities/lesson/model";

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
  openStudentModal: (studentId?: string) => void;
  closeStudentModal: () => void;
  openLessonModal: (payload?: Partial<LessonModalState>) => void;
  closeLessonModal: () => void;
  openOccurrenceModal: (occurrence: LessonOccurrence) => void;
  closeOccurrenceModal: () => void;
  pushReminderBanner: (banner: ReminderBanner) => void;
  dismissReminderBanner: (id: string) => void;
}

export const useUiStore = create<UiState>((set) => ({
  studentModal: { isOpen: false },
  lessonModal: { isOpen: false, defaultKind: "one-off" },
  occurrenceModal: { isOpen: false },
  reminderBanners: [],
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
}));

