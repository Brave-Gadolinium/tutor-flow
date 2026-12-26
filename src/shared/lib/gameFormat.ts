import { levelForXp, xpForLevel } from "../services/progressionService";

export function formatNumber(value: number): string {
  return Math.round(value).toLocaleString("ru-RU");
}

export function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = Math.abs(n) % 10;
  const mod100 = Math.abs(n) % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

export function formatStudentCount(count: number): string {
  const safeCount = Math.max(0, Math.floor(count));
  return `${safeCount} ${plural(safeCount, "ученик", "ученика", "учеников")}`;
}

export function formatDueShort(iso: string | null | undefined): string {
  if (!iso) return "без срока";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "без срока";
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startDue = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startDue - startToday) / 86_400_000);
  if (diffDays === 0) return "сегодня";
  if (diffDays === 1) return "завтра";
  if (diffDays === -1) return "вчера";
  const months = [
    "янв",
    "фев",
    "мар",
    "апр",
    "мая",
    "июн",
    "июл",
    "авг",
    "сен",
    "окт",
    "ноя",
    "дек",
  ];
  return `${date.getDate()} ${months[date.getMonth()]}`;
}

export function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function formatLongDate(date: Date): string {
  return date.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
}

export interface XpViewModel {
  current: number;
  target: number;
  remaining: number;
  percent: number;
  toNextLevel: number;
}

/**
 * Прогресс до следующего уровня по той же формуле, что использует начисление XP.
 * Порог всегда совпадает с реальным повышением уровня, а не приблизительным «тысячным» делением.
 */
export function xpViewModel(xp: number): XpViewModel {
  const safeXp = Math.max(0, Math.floor(xp));
  const level = levelForXp(safeXp);
  const base = xpForLevel(level);
  const target = xpForLevel(level + 1);
  const span = Math.max(1, target - base);
  const percent = Math.max(0, Math.min(100, ((safeXp - base) / span) * 100));
  return { current: safeXp, target, remaining: target - safeXp, percent, toNextLevel: target - safeXp };
}
