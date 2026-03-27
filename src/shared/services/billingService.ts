import type {
  LessonOccurrence,
  LessonOverride,
  LessonStatus,
  ParticipantCharge,
} from "../../entities/lesson/model";
import type { PaymentRecord } from "../../entities/payment/model";
import type { Student } from "../../entities/student/model";
import { db } from "../db/appDb";
import { roundMoney } from "../lib/currency";
import { createId } from "../lib/id";

export interface StudentPaymentHistoryItem {
  payment: PaymentRecord;
  lessonTitle: string;
  lessonStartsAt: string | null;
  lessonStatus: LessonStatus | null;
}

interface ReconcileLessonPaymentsArgs {
  previousLesson?: LessonOverride | null;
  nextLesson: LessonOverride;
  existingPaymentsById?: Map<string, PaymentRecord>;
  existingPaymentsByLessonStudent?: Map<string, PaymentRecord>;
  now?: string;
}

interface ReconcileLessonPaymentsResult {
  normalizedLesson: LessonOverride;
  paymentsToUpsert: PaymentRecord[];
  paymentIdsToDelete: string[];
}

export interface BackfillPaymentPlan {
  lessonsToUpsert: LessonOverride[];
  paymentsToUpsert: PaymentRecord[];
  paymentIdsToDelete: string[];
}

function createLessonStudentKey(lessonOverrideId: string, studentId: string) {
  return `${lessonOverrideId}::${studentId}`;
}

function collectPaymentIds(lesson?: LessonOverride | null) {
  return (lesson?.participantCharges ?? [])
    .map((charge) => charge.paymentId)
    .filter((paymentId): paymentId is string => Boolean(paymentId));
}

export function calculateLessonPrice(hourlyRate: number, durationMin: number) {
  return roundMoney((hourlyRate * durationMin) / 60);
}

export function buildChargePreview(
  participantIds: string[],
  students: Student[],
  durationMin: number,
) {
  const studentsMap = new Map(students.map((student) => [student.id, student]));

  return participantIds
    .map<ParticipantCharge | null>((studentId) => {
      const student = studentsMap.get(studentId);
      if (!student) {
        return null;
      }

      return {
        studentId,
        hourlyRateSnapshot: student.defaultHourlyRate,
        finalPrice: calculateLessonPrice(student.defaultHourlyRate, durationMin),
        isPaid: false,
        paidAt: null,
        paymentId: null,
      };
    })
    .filter((charge): charge is ParticipantCharge => Boolean(charge));
}

export function getOccurrenceTotal(
  occurrence: Pick<LessonOccurrence, "participantCharges">,
) {
  return roundMoney(
    occurrence.participantCharges.reduce((sum, charge) => sum + charge.finalPrice, 0),
  );
}

export function getStudentDebtFromOverrides(
  studentId: string,
  overrides: LessonOverride[],
) {
  return roundMoney(
    overrides.reduce((sum, lesson) => {
      if (lesson.status !== "completed") {
        return sum;
      }

      const unpaid = lesson.participantCharges
        .filter((charge) => charge.studentId === studentId && !charge.isPaid)
        .reduce((chargeSum, charge) => chargeSum + charge.finalPrice, 0);

      return sum + unpaid;
    }, 0),
  );
}

export function getStudentPaidTotal(studentId: string, payments: PaymentRecord[]) {
  return roundMoney(
    payments
      .filter((payment) => payment.studentId === studentId)
      .reduce((sum, payment) => sum + payment.amount, 0),
  );
}

export function getAllPaidTotal(payments: PaymentRecord[]) {
  return roundMoney(
    payments.reduce((sum, payment) => sum + payment.amount, 0),
  );
}

export function getStudentPaymentHistory(
  studentId: string,
  payments: PaymentRecord[],
  overrides: LessonOverride[],
) {
  const lessonsById = new Map(overrides.map((lesson) => [lesson.id, lesson]));

  return payments
    .filter((payment) => payment.studentId === studentId)
    .map<StudentPaymentHistoryItem>((payment) => {
      const lesson = lessonsById.get(payment.lessonOverrideId);

      return {
        payment,
        lessonTitle: lesson?.title ?? "Урок не найден",
        lessonStartsAt: lesson?.startsAt ?? null,
        lessonStatus: lesson?.status ?? null,
      };
    })
    .sort((left, right) => {
      const paidAtDiff = right.payment.paidAt.localeCompare(left.payment.paidAt);
      if (paidAtDiff !== 0) {
        return paidAtDiff;
      }

      return right.payment.createdAt.localeCompare(left.payment.createdAt);
    });
}

export function reconcileLessonPayments({
  previousLesson,
  nextLesson,
  existingPaymentsById = new Map<string, PaymentRecord>(),
  existingPaymentsByLessonStudent = new Map<string, PaymentRecord>(),
  now = new Date().toISOString(),
}: ReconcileLessonPaymentsArgs): ReconcileLessonPaymentsResult {
  const previousChargesByStudent = new Map(
    (previousLesson?.participantCharges ?? []).map((charge) => [charge.studentId, charge]),
  );
  const nextChargesByStudent = new Map(
    nextLesson.participantCharges.map((charge) => [charge.studentId, charge]),
  );
  const paymentIdsToDelete = new Set<string>();
  const paymentsToUpsert: PaymentRecord[] = [];

  previousChargesByStudent.forEach((previousCharge, studentId) => {
    const nextCharge = nextChargesByStudent.get(studentId);
    if ((!nextCharge || !nextCharge.isPaid) && previousCharge.paymentId) {
      paymentIdsToDelete.add(previousCharge.paymentId);
    }
  });

  const normalizedCharges = nextLesson.participantCharges.map((charge) => {
    const previousCharge = previousChargesByStudent.get(charge.studentId);

    if (!charge.isPaid) {
      if (charge.paymentId) {
        paymentIdsToDelete.add(charge.paymentId);
      }

      return {
        ...charge,
        paidAt: null,
        paymentId: null,
      };
    }

    const existingPayment =
      (charge.paymentId ? existingPaymentsById.get(charge.paymentId) : undefined) ??
      (previousCharge?.paymentId
        ? existingPaymentsById.get(previousCharge.paymentId)
        : undefined) ??
      existingPaymentsByLessonStudent.get(
        createLessonStudentKey(nextLesson.id, charge.studentId),
      );

    const paymentId =
      charge.paymentId ??
      previousCharge?.paymentId ??
      existingPayment?.id ??
      createId();

    if (previousCharge?.paymentId && previousCharge.paymentId !== paymentId) {
      paymentIdsToDelete.add(previousCharge.paymentId);
    }

    paymentIdsToDelete.delete(paymentId);

    const paidAt =
      charge.paidAt ??
      previousCharge?.paidAt ??
      existingPayment?.paidAt ??
      now;

    const normalizedPayment: PaymentRecord = {
      id: paymentId,
      studentId: charge.studentId,
      lessonOverrideId: nextLesson.id,
      amount: charge.finalPrice,
      paidAt,
      createdAt: existingPayment?.createdAt ?? paidAt,
    };

    if (
      !existingPayment ||
      existingPayment.lessonOverrideId !== normalizedPayment.lessonOverrideId ||
      existingPayment.studentId !== normalizedPayment.studentId ||
      existingPayment.amount !== normalizedPayment.amount ||
      existingPayment.paidAt !== normalizedPayment.paidAt
    ) {
      paymentsToUpsert.push(normalizedPayment);
    }

    return {
      ...charge,
      isPaid: true,
      paidAt,
      paymentId,
    };
  });

  return {
    normalizedLesson: {
      ...nextLesson,
      participantCharges: normalizedCharges,
    },
    paymentsToUpsert,
    paymentIdsToDelete: [...paymentIdsToDelete],
  };
}

export async function saveLessonOverrideWithPayments(
  nextLesson: LessonOverride,
  previousLesson?: LessonOverride | null,
) {
  let savedLesson = nextLesson;

  await db.transaction("rw", db.lessonOverrides, db.payments, async () => {
    const paymentIds = new Set<string>([
      ...collectPaymentIds(previousLesson),
      ...collectPaymentIds(nextLesson),
    ]);

    const existingPaymentRecords = paymentIds.size
      ? await db.payments.bulkGet([...paymentIds])
      : ([] as Array<PaymentRecord | undefined>);
    const existingLessonPayments = await db.payments
      .where("lessonOverrideId")
      .equals(nextLesson.id)
      .toArray();

    const existingPaymentsById = new Map(
      existingPaymentRecords
        .filter((payment): payment is PaymentRecord => Boolean(payment))
        .map((payment) => [payment.id, payment]),
    );
    const existingPaymentsByLessonStudent = new Map(
      existingLessonPayments.map((payment) => [
        createLessonStudentKey(payment.lessonOverrideId, payment.studentId),
        payment,
      ]),
    );

    const { normalizedLesson, paymentsToUpsert, paymentIdsToDelete } =
      reconcileLessonPayments({
        previousLesson,
        nextLesson,
        existingPaymentsById,
        existingPaymentsByLessonStudent,
        now: nextLesson.updatedAt,
      });

    await db.lessonOverrides.put(normalizedLesson);

    if (paymentIdsToDelete.length) {
      await db.payments.bulkDelete(paymentIdsToDelete);
    }

    if (paymentsToUpsert.length) {
      await db.payments.bulkPut(paymentsToUpsert);
    }

    savedLesson = normalizedLesson;
  });

  return savedLesson;
}

export async function ensurePaymentsBackfilled() {
  await db.transaction("rw", db.lessonOverrides, db.payments, async () => {
    const [lessons, payments] = await Promise.all([
      db.lessonOverrides.toArray(),
      db.payments.toArray(),
    ]);
    const plan = buildPaymentBackfillPlan(lessons, payments);

    if (plan.lessonsToUpsert.length) {
      await db.lessonOverrides.bulkPut(plan.lessonsToUpsert);
    }

    if (plan.paymentIdsToDelete.length) {
      await db.payments.bulkDelete(plan.paymentIdsToDelete);
    }

    if (plan.paymentsToUpsert.length) {
      await db.payments.bulkPut(plan.paymentsToUpsert);
    }
  });
}

export function buildPaymentBackfillPlan(
  lessons: LessonOverride[],
  payments: PaymentRecord[],
): BackfillPaymentPlan {
  const existingPaymentsById = new Map(payments.map((payment) => [payment.id, payment]));
  const existingPaymentsByLessonStudent = new Map(
    payments.map((payment) => [
      createLessonStudentKey(payment.lessonOverrideId, payment.studentId),
      payment,
    ]),
  );

  const lessonsToUpsert: LessonOverride[] = [];
  const paymentsToUpsert = new Map<string, PaymentRecord>();
  const paymentIdsToDelete = new Set<string>();

  lessons.forEach((lesson) => {
    const { normalizedLesson, paymentsToUpsert: nextPayments, paymentIdsToDelete: deleteIds } =
      reconcileLessonPayments({
        previousLesson: lesson,
        nextLesson: lesson,
        existingPaymentsById,
        existingPaymentsByLessonStudent,
        now: lesson.updatedAt,
      });

    if (
      JSON.stringify(normalizedLesson.participantCharges) !==
      JSON.stringify(lesson.participantCharges)
    ) {
      lessonsToUpsert.push(normalizedLesson);
    }

    nextPayments.forEach((payment) => {
      paymentsToUpsert.set(payment.id, payment);
      paymentIdsToDelete.delete(payment.id);
      existingPaymentsById.set(payment.id, payment);
      existingPaymentsByLessonStudent.set(
        createLessonStudentKey(payment.lessonOverrideId, payment.studentId),
        payment,
      );
    });

    deleteIds.forEach((paymentId) => {
      if (!paymentsToUpsert.has(paymentId)) {
        paymentIdsToDelete.add(paymentId);
      }
    });
  });

  return {
    lessonsToUpsert,
    paymentsToUpsert: [...paymentsToUpsert.values()],
    paymentIdsToDelete: [...paymentIdsToDelete],
  };
}

export async function getStudentDebt(studentId: string) {
  const overrides = await db.lessonOverrides.toArray();
  return getStudentDebtFromOverrides(studentId, overrides);
}

export async function closeStudentDebt(studentId: string) {
  const now = new Date().toISOString();

  await db.transaction("rw", db.lessonOverrides, db.payments, async () => {
    const [overrides, payments] = await Promise.all([
      db.lessonOverrides.toArray(),
      db.payments.toArray(),
    ]);

    const existingPaymentsById = new Map(payments.map((payment) => [payment.id, payment]));
    const existingPaymentsByLessonStudent = new Map(
      payments.map((payment) => [
        createLessonStudentKey(payment.lessonOverrideId, payment.studentId),
        payment,
      ]),
    );

    const lessonsToUpsert: LessonOverride[] = [];
    const paymentsToUpsert = new Map<string, PaymentRecord>();
    const paymentIdsToDelete = new Set<string>();

    overrides
      .filter(
        (lesson) =>
          lesson.status === "completed" &&
          lesson.participantCharges.some(
            (charge) => charge.studentId === studentId && !charge.isPaid,
          ),
      )
      .forEach((lesson) => {
        const nextLesson: LessonOverride = {
          ...lesson,
          updatedAt: now,
          participantCharges: lesson.participantCharges.map((charge) =>
            charge.studentId === studentId && !charge.isPaid
              ? {
                  ...charge,
                  isPaid: true,
                  paidAt: now,
                }
              : charge,
          ),
        };

        const { normalizedLesson, paymentsToUpsert: nextPayments, paymentIdsToDelete: deleteIds } =
          reconcileLessonPayments({
            previousLesson: lesson,
            nextLesson,
            existingPaymentsById,
            existingPaymentsByLessonStudent,
            now,
          });

        lessonsToUpsert.push(normalizedLesson);

        nextPayments.forEach((payment) => {
          paymentsToUpsert.set(payment.id, payment);
          paymentIdsToDelete.delete(payment.id);
          existingPaymentsById.set(payment.id, payment);
          existingPaymentsByLessonStudent.set(
            createLessonStudentKey(payment.lessonOverrideId, payment.studentId),
            payment,
          );
        });

        deleteIds.forEach((paymentId) => {
          if (!paymentsToUpsert.has(paymentId)) {
            paymentIdsToDelete.add(paymentId);
          }
        });
      });

    if (lessonsToUpsert.length) {
      await db.lessonOverrides.bulkPut(lessonsToUpsert);
    }

    if (paymentIdsToDelete.size) {
      await db.payments.bulkDelete([...paymentIdsToDelete]);
    }

    if (paymentsToUpsert.size) {
      await db.payments.bulkPut([...paymentsToUpsert.values()]);
    }
  });
}
