export const STUDENT_WEEK_DAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"] as const;

export function checkedStudentWeekDays(streak: number, now = new Date()): boolean[] {
  const count = Math.min(7, Math.max(0, Math.floor(streak)));
  const todayIndex = (now.getDay() + 6) % 7;
  return STUDENT_WEEK_DAYS.map((_, index) => index >= Math.max(0, todayIndex - count + 1) && index <= todayIndex);
}

export function courseProgressPercent(completedCount: number, totalCount: number): number {
  const total = Math.max(1, Math.floor(totalCount));
  const completed = Math.min(total, Math.max(0, Math.floor(completedCount)));
  return Math.round((completed / total) * 100);
}
