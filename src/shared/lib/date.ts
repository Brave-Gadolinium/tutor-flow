import {
  addMinutes,
  endOfDay,
  endOfWeek,
  format,
  isWithinInterval,
  parseISO,
  startOfDay,
  startOfWeek,
} from "date-fns";
import { ru } from "date-fns/locale";

export function buildIsoFromDateAndTime(dateValue: string, timeValue: string) {
  return new Date(`${dateValue}T${timeValue}:00`).toISOString();
}

export function dateToInputValue(value: Date | string) {
  const date = typeof value === "string" ? parseISO(value) : value;
  return format(date, "yyyy-MM-dd");
}

export function timeToInputValue(value: Date | string) {
  const date = typeof value === "string" ? parseISO(value) : value;
  return format(date, "HH:mm");
}

export function formatDateTime(value: string | Date, timeFormat: "24h" | "12h" = "24h") {
  const date = typeof value === "string" ? parseISO(value) : value;
  return format(date, timeFormat === "24h" ? "d MMMM, HH:mm" : "d MMMM, hh:mm a", {
    locale: ru,
  });
}

export function formatDateOnly(value: string | Date) {
  const date = typeof value === "string" ? parseISO(value) : value;
  return format(date, "d MMMM yyyy", { locale: ru });
}

export function formatTime(value: string | Date, timeFormat: "24h" | "12h" = "24h") {
  const date = typeof value === "string" ? parseISO(value) : value;
  return format(date, timeFormat === "24h" ? "HH:mm" : "hh:mm a", { locale: ru });
}

export function formatWeekday(weekday: number) {
  const base = new Date("2026-03-23T12:00:00");
  const date = new Date(base);
  date.setDate(base.getDate() + weekday);
  return format(date, "EEEE", { locale: ru });
}

export function formatDateShort(value: string | Date) {
  const date = typeof value === "string" ? parseISO(value) : value;
  return format(date, "dd.MM.yyyy", { locale: ru });
}

export function getTodayRange() {
  const now = new Date();
  return {
    start: startOfDay(now),
    end: endOfDay(now),
  };
}

export function getUpcomingWeekRange() {
  const now = new Date();
  return {
    start: startOfDay(now),
    end: endOfDay(addMinutes(now, 7 * 24 * 60)),
  };
}

export function getCurrentCalendarRange() {
  const now = new Date();
  return {
    start: startOfWeek(now, { weekStartsOn: 1 }),
    end: endOfWeek(now, { weekStartsOn: 1 }),
  };
}

export function isIsoWithinRange(value: string, range: { start: Date; end: Date }) {
  return isWithinInterval(parseISO(value), range);
}

