import { addDays, isAfter, parseISO } from "date-fns";
import { db } from "../../../shared/db/appDb";
import { getStudentChargeForLesson } from "../../../shared/lib/lessonPresentation";
import {
  getStudentDebtFromOverrides,
  getStudentPaidTotal,
  getStudentPaymentHistory,
} from "../../../shared/services/billingService";
import {
  getStudentLearningSummary,
  getStudentProfile,
  getUpcomingStudentLessons,
} from "../../../shared/services/learningService";
import {
  getCalendarEventsForRange,
  getStudentOccurrences,
} from "../../../shared/services/scheduleService";
import type {
  StudentDirectoryRow,
  StudentDirectorySource,
  StudentCard,
  StudentProfileSnapshot,
} from "../application/studentDirectory";

/**
 * T05 read-adapter. Долги, оплаты и история считаются существующими
 * функциями billingService; расписание — scheduleService; учебный профиль —
 * learningService. Здесь только сборка read-модели, без собственных формул.
 */
export function createDexieStudentDirectorySource(): StudentDirectorySource {
  async function readProfile(studentId: string): Promise<StudentProfileSnapshot | null> {
    const existing = await getStudentProfile(studentId);
    // getStudentLearningSummary умеет создавать профиль; для неактивного
    // ученика без профиля карточка не должна менять данные при чтении.
    if (!existing) return null;
    const summary = await getStudentLearningSummary(studentId);
    const completedNodes = Object.values(summary.statuses).filter(
      (status) => status === "completed",
    ).length;
    return {
      level: summary.profile.level,
      xp: summary.profile.xp,
      coins: summary.profile.coinsBalance,
      streak: Math.max(0, summary.streak),
      courseTitle: summary.course?.title ?? null,
      currentNodeTitle: summary.currentNode?.title ?? null,
      nextNodeTitle: summary.nextNode?.title ?? null,
      completedNodes,
      totalNodes: summary.nodes.length,
      activeHomework: summary.activeHomework.length,
    };
  }

  return {
    async listRows(): Promise<StudentDirectoryRow[]> {
      const now = new Date();
      const [students, overrides, payments, events, profiles] = await Promise.all([
        db.students.toArray(),
        db.lessonOverrides.toArray(),
        db.payments.toArray(),
        getCalendarEventsForRange({ start: now, end: addDays(now, 30) }),
        db.studentProfiles.toArray(),
      ]);
      const profileByStudent = new Map<string, (typeof profiles)[number]>();
      for (const profile of profiles) {
        if (!profileByStudent.has(profile.studentId)) {
          profileByStudent.set(profile.studentId, profile);
        }
      }
      return students.map((student) => {
        const profile = profileByStudent.get(student.id);
        const upcomingCount = events.filter(
          (lesson) =>
            lesson.participantCharges.some((charge) => charge.studentId === student.id) &&
            isAfter(parseISO(lesson.startsAt), now),
        ).length;
        return {
          student,
          profile: profile
            ? { level: profile.level, xp: profile.xp, coins: profile.coinsBalance }
            : null,
          debt: getStudentDebtFromOverrides(student.id, overrides),
          paidTotal: getStudentPaidTotal(student.id, payments),
          upcomingCount,
        };
      });
    },

    async getCard(studentId: string): Promise<StudentCard | null> {
      const student = await db.students.get(studentId);
      if (!student) return null;
      const [overrides, payments, occurrences, upcomingCount, profile] = await Promise.all([
        db.lessonOverrides.toArray(),
        db.payments.toArray(),
        getStudentOccurrences(studentId),
        getUpcomingStudentLessons(studentId).then((lessons) => lessons.length),
        readProfile(studentId),
      ]);
      const lessons = [...occurrences]
        .sort((left, right) => right.startsAt.localeCompare(left.startsAt))
        .map((lesson) => {
          const charge = getStudentChargeForLesson(studentId, lesson);
          return {
            id: lesson.id,
            title: lesson.title,
            startsAt: lesson.startsAt,
            durationMin: lesson.durationMin,
            status: lesson.status,
            notes: lesson.notes,
            price: charge?.finalPrice ?? 0,
            isPaid: charge?.isPaid ?? false,
            isRegisteredInSelfEmployment: lesson.isRegisteredInSelfEmployment,
            occurrence: lesson,
          };
        });
      const paymentsHistory = getStudentPaymentHistory(studentId, payments, overrides).map(
        (item) => ({
          paymentId: item.payment.id,
          lessonOverrideId: item.payment.lessonOverrideId,
          lessonTitle: item.lessonTitle,
          lessonStartsAt: item.lessonStartsAt,
          amount: item.payment.amount,
          paidAt: item.payment.paidAt,
        }),
      );
      return {
        student,
        profile,
        debt: getStudentDebtFromOverrides(studentId, overrides),
        paidTotal: getStudentPaidTotal(studentId, payments),
        upcomingCount,
        lessons,
        payments: paymentsHistory,
      };
    },
  };
}
