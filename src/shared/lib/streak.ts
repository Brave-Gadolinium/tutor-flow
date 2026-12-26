/**
 * Расчёт серии занятий по календарным дням (локальное время пользователя).
 * Несколько уроков в один день считаются одним днём серии.
 */
function localDayNumber(value: string | Date): number | null {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

export interface AttendanceStreaks {
  /** Текущая серия: заканчивается сегодня или вчера (если сегодня занятие ещё не проведено). */
  current: number;
  /** Самая длинная серия за всё время — используется для достижений. */
  longest: number;
}

export function calculateAttendanceStreaks(
  attendedLessonStarts: Iterable<string | Date>,
  now: Date = new Date(),
): AttendanceStreaks {
  const days = new Set<number>();
  for (const value of attendedLessonStarts) {
    const day = localDayNumber(value);
    if (day !== null) days.add(day);
  }
  if (days.size === 0) return { current: 0, longest: 0 };
  const sorted = [...days].sort((a, b) => a - b);
  let longest = 1;
  let run = 1;
  for (let index = 1; index < sorted.length; index += 1) {
    run = sorted[index] - sorted[index - 1] === 1 ? run + 1 : 1;
    longest = Math.max(longest, run);
  }
  const today = localDayNumber(now);
  let cursor = today !== null && days.has(today) ? today : today !== null && days.has(today - 1) ? today - 1 : null;
  let current = 0;
  while (cursor !== null && days.has(cursor)) {
    current += 1;
    cursor -= 1;
  }
  return { current, longest };
}
