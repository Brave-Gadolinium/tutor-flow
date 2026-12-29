import type { CloudOccurrence } from "../api/client";

export interface CloudReminderCandidate {
  key: string;
  title: string;
  startsAt: string;
  /** Округлённое вверх число минут до начала; 0 — занятие уже началось/идёт. */
  minutesLeft: number;
  participantCount: number;
}

/**
 * Чистый выбор напоминаний для открытой вкладки. Ключ экземпляра стабилен и для
 * материализованного UUID, и для виртуального series:<id>:<date>; повторный тик
 * с тем же ключом ничего не возвращает. Окно в две минуты перекрывает задержку таймера.
 */
export function cloudReminderCandidates(
  lessons: CloudOccurrence[],
  nowMs: number,
  reminderMinutes: number,
  seen: Set<string>,
): CloudReminderCandidate[] {
  const result: CloudReminderCandidate[] = [];
  for (const lesson of lessons) {
    if (lesson.status !== "scheduled" || seen.has(lesson.id)) continue;
    const deltaMs = Date.parse(lesson.startsAt) - nowMs;
    if (!Number.isFinite(deltaMs) || deltaMs < 0) continue;
    // Показываем в замкнутом окне [напоминание−1 мин, напоминание]; для 10 минут это 9..10.
    const inWindow = deltaMs <= reminderMinutes * 60_000 && deltaMs >= (reminderMinutes - 1) * 60_000;
    if (!inWindow) continue;
    result.push({
      key: lesson.id,
      title: lesson.title,
      startsAt: lesson.startsAt,
      minutesLeft: Math.ceil(deltaMs / 60_000),
      participantCount: lesson.participants.length,
    });
  }
  return result;
}

export function formatReminderTime(iso: string, timeFormat: "24h" | "12h"): string {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
    hour12: timeFormat === "12h", timeZone: "Europe/Moscow",
  }).format(new Date(iso));
}
