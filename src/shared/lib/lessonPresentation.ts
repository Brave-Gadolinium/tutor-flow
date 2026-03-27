import type { LessonOccurrence, LessonStatus } from "../../entities/lesson/model";
import type { Student } from "../../entities/student/model";
import { formatCurrency } from "./currency";

export function getStudentName(studentId: string, students: Student[]) {
  return students.find((student) => student.id === studentId)?.name ?? "Неизвестный ученик";
}

export function getParticipantNames(occurrence: Pick<LessonOccurrence, "participantCharges">, students: Student[]) {
  return occurrence.participantCharges.map((charge) => getStudentName(charge.studentId, students));
}

export function getStudentChargeForLesson(studentId: string, occurrence: LessonOccurrence) {
  return occurrence.participantCharges.find((charge) => charge.studentId === studentId);
}

export function getStatusTone(status: LessonStatus) {
  if (status === "completed") {
    return "success";
  }

  if (status === "cancelled") {
    return "danger";
  }

  return "warning";
}

export function getLessonColor(status: LessonStatus) {
  if (status === "completed") {
    return "#15803d";
  }

  if (status === "cancelled") {
    return "#c2410c";
  }

  return "#1f8a70";
}

export function formatDebtLabel(value: number) {
  return value > 0 ? formatCurrency(value) : "Без долга";
}

