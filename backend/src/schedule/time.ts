/** Чистые функции времени для расписания: локальный день/время серии в IANA-поясе ↔ UTC. */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{2}):(\d{2})(?::\d{2})?$/;

export function isValidDate(value: string): boolean {
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const y = Number(match[1]), m = Number(match[2]), d = Number(match[3]);
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}

export function isValidTime(value: string): boolean {
  const match = TIME_RE.exec(value);
  return Boolean(match) && Number(match![1]) <= 23 && Number(match![2]) <= 59;
}

export function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(0);
    return true;
  } catch {
    return false;
  }
}

export function isWeekday(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 6;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** День недели календарной даты: 0 — воскресенье, 1 — понедельник … 6 — суббота. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function zonedParts(utcMs: number, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(utcMs));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${hour}:${get("minute")}:${get("second")}` };
}

/**
 * Возвращает UTC-момент для стенных часов `date time` в поясе `timeZone`.
 * Несуществующее время (перевод часов вперёд) → null: такое занятие серии пропускается.
 * Неоднозначное время (перевод назад) → первое вхождение, единообразно для сервера и клиента.
 */
export function localToUtc(date: string, time: string, timeZone: string): Date | null {
  if (!isValidDate(date) || !isValidTime(time)) return null;
  const [y, m, d] = date.split("-").map(Number);
  const match = TIME_RE.exec(time)!;
  const desired = Date.UTC(y, m - 1, d, Number(match[1]), Number(match[2]), 0);
  let earliest: number | null = null;
  // Смещения часовых поясов мира лежат в пределах −12…+14 часов; шаг 15 минут покрывает все реальные зоны.
  for (let offset = -12 * 60; offset <= 14 * 60; offset += 15) {
    const candidate = desired - offset * 60_000;
    const local = zonedParts(candidate, timeZone);
    const expectedTime = `${match[1]}:${match[2]}:00`;
    if (local.date === date && local.time === expectedTime && (earliest === null || candidate < earliest)) earliest = candidate;
  }
  return earliest === null ? null : new Date(earliest);
}

export function utcToLocalDate(utc: Date | string, timeZone: string): string {
  const at = utc instanceof Date ? utc : new Date(utc);
  return zonedParts(at.getTime(), timeZone).date;
}

/** Приводит деньги к двум знакам по правилам billingService: Math.round(value * 100) / 100. */
export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function lessonPrice(rate: number, durationMin: number): number {
  return roundMoney(rate * durationMin / 60);
}

export function validRange(from: Date, to: Date, maxDays = 370): void {
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to <= from) {
    throw new RangeError("to must be later than from");
  }
  if (to.getTime() - from.getTime() > maxDays * 86_400_000) throw new RangeError(`range must not exceed ${maxDays} days`);
}
