import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Alert, Button, Card, Field, Icon, Spinner, StateMessage } from "../../../shared/design";
import { formatCurrency } from "../../../shared/lib/currency";
import {
  ApiError, cloudApi, cloudErrorMessage,
  type CloudOccurrence, type CloudOccurrenceInput, type CloudOccurrenceStatus, type CloudParticipant,
  type CloudSeries, type CloudSeriesInput, type CloudSeriesPreview, type CloudStudent,
} from "../api/client";
import "./cloudSchedule.css";

type Tone = "neutral" | "success" | "warning" | "danger" | "info";
const COMMON_ZONES = ["Europe/Moscow", "Europe/Berlin", "Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Almaty", "Asia/Yekaterinburg", "Asia/Tokyo", "UTC"];
const DAY_NAMES = ["Воскресенье", "Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота"];
function browserZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Moscow"; } catch { return "Europe/Moscow"; }
}
const BROWSER_TZ = browserZone();
function zoneOptions(...current: Array<string | null | undefined>): string[] {
  return Array.from(new Set([...current.filter((z): z is string => Boolean(z)), BROWSER_TZ, ...COMMON_ZONES]));
}
function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`tf-badge tf-badge--${tone}`}>{children}</span>;
}
const pad = (n: number) => String(n).padStart(2, "0");
function partsInZone(value: string | Date, timezone: string) {
  const date = typeof value === "string" ? new Date(value) : value;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) if (part.type !== "literal") map[part.type] = part.value;
  return { year: Number(map.year), month: Number(map.month), day: Number(map.day), hour: Number(map.hour) % 24, minute: Number(map.minute), second: Number(map.second) };
}
function dateInZone(value: string | Date, timezone: string): string {
  const p = partsInZone(value, timezone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}
function timeInZone(value: string | Date, timezone: string): string {
  const p = partsInZone(value, timezone);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}
/** Перевод местного времени выбранного часового пояса в UTC. Для несуществующего времени при переходе на летнее время возвращает null. */
function zonedWallToIso(date: string, time: string, timezone: string): string | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const tm = /^(\d{2}):(\d{2})$/.exec(time);
  if (!dm || !tm) return null;
  const [y, m, d, h, min] = [Number(dm[1]), Number(dm[2]), Number(dm[3]), Number(tm[1]), Number(tm[2])];
  if (m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || min > 59) return null;
  const wall = Date.UTC(y, m - 1, d, h, min);
  if (new Date(wall).getUTCDate() !== d) return null;
  const offsetAt = (ms: number) => {
    const p = partsInZone(new Date(ms), timezone);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms;
  };
  let instant = wall - offsetAt(wall);
  instant = wall - offsetAt(instant);
  const check = partsInZone(new Date(instant), timezone);
  if (check.year !== y || check.month !== m || check.day !== d || check.hour !== h || check.minute !== min) return null;
  return new Date(instant).toISOString();
}
function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const value = new Date(Date.UTC(y, m - 1, d + days, 12));
  return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
}
function todayIn(timezone: string): string { return dateInZone(new Date(), timezone); }
function monthBounds(year: number, month: number, timezone: string): { from: string; to: string } {
  const first = `${year}-${pad(month + 1)}-01`;
  const next = month === 11 ? `${year + 1}-01-01` : `${year}-${pad(month + 2)}-01`;
  return { from: zonedWallToIso(first, "00:00", timezone) ?? new Date(year, month, 1).toISOString(), to: zonedWallToIso(next, "00:00", timezone) ?? new Date(year, month + 1, 1).toISOString() };
}
function formatDateLocal(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", day: "numeric", month: "long", weekday: "short" }).format(new Date(Date.UTC(y, m - 1, d, 12)));
}
function formatDateLong(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric", weekday: "long" }).format(new Date(Date.UTC(y, m - 1, d, 12)));
}
function formatMoment(iso: string, timezone: string): string {
  return `${formatDateLocal(dateInZone(iso, timezone))}, ${timeInZone(iso, timezone)}`;
}
function endTime(iso: string, durationMin: number, timezone: string): string {
  return timeInZone(new Date(new Date(iso).getTime() + durationMin * 60_000), timezone);
}
function statusView(status: CloudOccurrenceStatus): { label: string; tone: Tone } {
  if (status === "completed") return { label: "Завершён", tone: "success" };
  if (status === "cancelled") return { label: "Отменён", tone: "neutral" };
  return { label: "Запланирован", tone: "info" };
}
function sourceLabel(item: CloudOccurrence): string {
  if (item.source === "one-off") return "Разовое";
  if (item.source === "override") return "Изменено отдельно";
  return "Серия";
}
function totalPrice(item: CloudOccurrence): number {
  return item.participants.reduce((sum, p) => sum + (p.finalPrice ?? 0), 0);
}
function errorTitle(cause: unknown, fallback: string): string {
  // В разметке хранится уже переведённый текст ошибки, поэтому распознаём сетевой сбой и по нему.
  if (typeof cause === "string") {
    if (cause.includes("Сервер недоступен") || cause.includes("Связь прервалась")) return "Сохранение не подтверждено";
    if (cause.includes("уже измен")) return "Данные уже изменились";
    return fallback;
  }
  if (cause instanceof ApiError && cause.code === "NETWORK_ERROR") return "Сохранение не подтверждено";
  if (cause instanceof ApiError && cause.code === "VERSION_CONFLICT") return "Данные уже изменились";
  if (cause instanceof ApiError && cause.code === "IDEMPOTENCY_CONFLICT") return "Запрос с другим содержимым уже отправлялся";
  if (cause instanceof ApiError && cause.code === "PAID_PARTICIPANT_LOCKED") return "Занятие нельзя изменить";
  return fallback;
}
const money = (value: number) => new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
function newKey(): string { return crypto.randomUUID(); }

function PageHeader({ eyebrow, title, subtitle, action }: { eyebrow: string; title: string; subtitle: string; action?: ReactNode }) {
  return (
    <header className="tf-page-head">
      <div><p className="tf-page-eyebrow">{eyebrow}</p><h1 className="tf-page-title">{title}</h1><p className="tf-page-subtitle">{subtitle}</p></div>
      {action ? <div className="tf-page-actions">{action}</div> : null}
    </header>
  );
}

// ---------- Календарь ----------
function MonthCalendar({ year, month, timezone, occurrences, selectedDay, onDay, onMonth }: {
  year: number; month: number; timezone: string; occurrences: CloudOccurrence[];
  selectedDay: string | null; onDay: (date: string | null) => void; onMonth: (year: number, month: number) => void;
}) {
  const byDay = new Map<string, CloudOccurrence[]>();
  for (const item of occurrences) {
    const day = dateInZone(item.startsAt, timezone);
    byDay.set(day, [...(byDay.get(day) ?? []), item]);
  }
  const firstWeekday = new Date(Date.UTC(year, month, 1, 12)).getUTCDay();
  const leading = (firstWeekday + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0, 12)).getUTCDate();
  const cells: Array<{ date: string; day: number; inMonth: boolean }> = [];
  for (let i = 0; i < leading; i++) {
    const date = addDays(`${year}-${pad(month + 1)}-01`, i - leading);
    cells.push({ date, day: Number(date.slice(-2)), inMonth: false });
  }
  for (let day = 1; day <= daysInMonth; day++) cells.push({ date: `${year}-${pad(month + 1)}-${pad(day)}`, day, inMonth: true });
  while (cells.length % 7 !== 0) {
    const date = addDays(`${year}-${pad(month + 1)}-01`, cells.length - leading);
    cells.push({ date, day: Number(date.slice(-2)), inMonth: false });
  }
  const title = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(Date.UTC(year, month, 1, 12)));
  function shift(delta: number) {
    const next = new Date(Date.UTC(year, month + delta, 1, 12));
    onMonth(next.getUTCFullYear(), next.getUTCMonth());
  }
  const today = todayIn(timezone);
  return (
    <section className="tf-calendar" aria-label={`Календарь занятий, ${title}`}>
      <div className="tf-calendar__head">
        <Button variant="secondary" size="sm" onClick={() => shift(-1)} aria-label="Предыдущий месяц">←</Button>
        <h2 className="tf-calendar__title">{title}</h2>
        <Button variant="secondary" size="sm" onClick={() => shift(1)} aria-label="Следующий месяц">→</Button>
      </div>
      <div className="tf-calendar__weekdays" aria-hidden="true">{["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((d) => <span key={d}>{d}</span>)}</div>
      <div className="tf-calendar__grid">
        {cells.map((cell) => {
          const items = byDay.get(cell.date) ?? [];
          const count = items.length;
          return (
            <button key={cell.date} type="button" disabled={!cell.inMonth} className={`tf-calendar__day${cell.inMonth ? "" : " is-outside"}${selectedDay === cell.date ? " is-selected" : ""}${cell.date === today ? " is-today" : ""}${count > 0 ? " has-items" : ""}`}
              aria-pressed={cell.inMonth ? selectedDay === cell.date : undefined}
              aria-label={cell.inMonth ? `${cell.day}${count > 0 ? ` ${count}` : ""} — ${formatDateLong(cell.date)}: ${count === 0 ? "занятий нет" : `${count} ${count === 1 ? "занятие" : count < 5 ? "занятия" : "занятий"}`}` : undefined}
              onClick={() => cell.inMonth && onDay(selectedDay === cell.date ? null : cell.date)}>
              <span className="tf-calendar__number">{cell.day}</span>
              {count > 0 ? " " : null}
              {count > 0 ? <span className="tf-calendar__count" aria-hidden="true">{count}</span> : null}
              {cell.inMonth && count > 0 ? <span className="tf-calendar__dots" aria-hidden="true">{items.slice(0, 3).map((item) => <i key={item.id} className={`is-${item.status}`} />)}</span> : null}
            </button>
          );
        })}
      </div>
      <p className="tf-calendar__legend"><span><i className="is-scheduled" /> Запланировано</span><span><i className="is-completed" /> Завершено</span><span><i className="is-cancelled" /> Отменено</span></p>
    </section>
  );
}

// ---------- Участники ----------
function ParticipantPicker({ students, selected, onChange, disabled = false }: {
  students: CloudStudent[]; selected: Array<{ id: string; price?: string }>; disabled?: boolean;
  onChange: (next: Array<{ id: string; price?: string }>) => void;
}) {
  const selectedIds = new Set(selected.map((item) => item.id));
  return (
    <div className="tf-participants">
      {students.length === 0 ? <p className="tf-cloud-muted">Сначала создайте ученика в разделе «Мои ученики».</p> : null}
      {students.map((student) => {
        const isSelected = selectedIds.has(student.id);
        const current = selected.find((item) => item.id === student.id);
        const unavailable = !student.is_active && !isSelected;
        return (
          <div key={student.id} className={`tf-participant${isSelected ? " is-selected" : ""}`}>
            <label>
              <input type="checkbox" disabled={disabled || unavailable} checked={isSelected} onChange={(event) => onChange(event.target.checked ? [...selected, { id: student.id }] : selected.filter((item) => item.id !== student.id))} />
              <span><strong>{student.name}</strong><small>{student.is_active ? `Ставка ${formatCurrency(student.default_hourly_rate)} / час` : "На паузе — доступен только в уже созданных занятиях"}</small></span>
            </label>
            {current && current.price !== undefined ? (
              <label className="tf-participant__price">
                <span>Цена участия, ₽</span>
                <input className="tf-input" type="number" inputMode="decimal" min={0} step="0.01" disabled={disabled} value={current.price} onChange={(event) => onChange(selected.map((item) => item.id === student.id ? { ...item, price: event.target.value } : item))} />
              </label>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
function parseDuration(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 15 && n <= 720 ? n : null;
}

// ---------- Предпросмотр серии ----------
const KIND_LABEL: Record<string, { label: string; tone: Tone }> = {
  change: { label: "Изменится", tone: "warning" }, add: { label: "Добавится", tone: "info" },
  remove: { label: "Исчезнет из расписания", tone: "warning" }, cancel: { label: "Будет отменено", tone: "danger" }, keep: { label: "Без изменений", tone: "neutral" },
};
function PreviewPanel({ preview, timezone, busy, onConfirm, onCancel }: { preview: CloudSeriesPreview; timezone: string; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  const visible = preview.changes.filter((item) => item.kind !== "keep");
  const kept = preview.changes.filter((item) => item.kind === "keep");
  return (
    <Card className="tf-series-preview">
      <p className="tf-page-eyebrow">Предварительный просмотр</p>
      <h3 className="tf-section-title">{preview.action === "terminate" ? "Что произойдёт при прекращении серии" : "Что изменится в серии"}</h3>
      <p className="tf-cloud-muted">Это только расчёт: пока ничего не сохранено. Прошедшие, завершённые и отменённые занятия остаются в истории.</p>
      <dl className="tf-preview-summary">
        {Object.entries(preview.summary).filter(([, value]) => value > 0).map(([kind, value]) => <div key={kind}><dt>{KIND_LABEL[kind]?.label ?? kind}</dt><dd>{value}</dd></div>)}
      </dl>
      {visible.length > 0 ? (
        <ul className="tf-preview-list">
          {visible.map((item, index) => {
            const ref = item.after ?? item.before;
            return (
              <li key={index} data-kind={item.kind}>
                <Badge tone={KIND_LABEL[item.kind]?.tone ?? "neutral"}>{KIND_LABEL[item.kind]?.label ?? item.kind}</Badge>
                <div>
                  <strong>{ref ? formatMoment(ref.startsAt, timezone) : ""} · {ref?.title}</strong>
                  {item.kind === "change" && item.before && item.after ? (
                    <p>{formatMoment(item.before.startsAt, timezone)}–{endTime(item.before.startsAt, item.before.durationMin, timezone)} / {item.before.durationMin} мин → {formatMoment(item.after.startsAt, timezone)}–{endTime(item.after.startsAt, item.after.durationMin, timezone)} / {item.after.durationMin} мин. Участники: {item.after.participants.map((p) => p.studentName).join(", ")}.</p>
                  ) : null}
                  {item.kind !== "change" && item.before && item.after && (item.before.startsAt !== item.after.startsAt || item.before.durationMin !== item.after.durationMin) ? <p>Время проведения сохраняется: {formatMoment(item.before.startsAt, timezone)}–{endTime(item.before.startsAt, item.before.durationMin, timezone)}.</p> : null}
                  <p className="tf-cloud-muted">{item.reason}</p>
                </div>
              </li>
            );
          })}
        </ul>
      ) : <p className="tf-cloud-note">Видимых изменений нет — занятия останутся прежними.</p>}
      {kept.length > 0 ? (
        <details className="tf-preview-keep">
          <summary>Останутся без изменений: {kept.length}. Показать список</summary>
          <ul>{kept.map((item, index) => { const ref = item.after ?? item.before; return <li key={index}>{ref ? formatMoment(ref.startsAt, timezone) : ""} · {ref?.title}<span> — {item.reason}</span></li>; })}</ul>
        </details>
      ) : null}
      <div className="tf-cloud-form__actions">
        <Button onClick={onConfirm} loading={busy}>{preview.action === "terminate" ? "Прекратить серию" : "Применить изменения"}</Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>Вернуться к редактированию</Button>
      </div>
    </Card>
  );
}

// ---------- Редактор серии ----------
function SeriesEditor({ editing, students, defaultTz, onSaved, onClose, onRefresh }: {
  editing: CloudSeries | null; students: CloudStudent[]; defaultTz: string;
  onSaved: (message: string) => void; onClose: () => void; onRefresh: () => void;
}) {
  const navigate = useNavigate();
  const [title, setTitle] = useState(editing?.title ?? "");
  const [startDate, setStartDate] = useState(editing?.startDate ?? todayIn(defaultTz));
  const [endDate, setEndDate] = useState(editing?.endDate ?? addDays(todayIn(defaultTz), 30));
  const [weekday, setWeekday] = useState(editing?.weekday ?? new Date(`${todayIn(defaultTz)}T12:00:00Z`).getUTCDay());
  const [startTime, setStartTime] = useState(editing?.startTime.slice(0, 5) ?? "10:00");
  const [timezone, setTimezone] = useState(editing?.timezone ?? defaultTz);
  const [duration, setDuration] = useState(String(editing?.durationMin ?? 60));
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [selected, setSelected] = useState<Array<{ id: string }>>((editing?.participantIds ?? []).map((id) => ({ id })));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<CloudSeriesPreview | null>(null);
  const [cancelMoved, setCancelMoved] = useState(false);
  const busyRef = useRef(false);
  const keyRef = useRef<{ sig: string; key: string } | null>(null);
  const zones = useMemo(() => zoneOptions(editing?.timezone, defaultTz), [editing?.timezone, defaultTz]);
  function changed() { setPreview(null); setError(null); keyRef.current = null; }
  function buildInput(): CloudSeriesInput | null {
    const next: Record<string, string> = {};
    const durationMin = parseDuration(duration);
    if (!title.trim()) next.title = "Введите название серии.";
    if (!startDate) next.startDate = "Укажите дату первого занятия.";
    if (!startTime || !/^\d{2}:\d{2}$/.test(startTime)) next.startTime = "Укажите время начала.";
    else if (!zonedWallToIso(startDate || todayIn(timezone), startTime, timezone)) next.startTime = "В выбранном часовом поясе такого местного времени нет. Выберите другое время.";
    if (endDate && startDate && endDate < startDate) next.endDate = "Дата окончания не может быть раньше начала.";
    if (durationMin === null) next.duration = "Длительность — целое число минут от 15 до 720.";
    if (selected.length === 0) next.participants = "Выберите хотя бы одного ученика.";
    setErrors(next);
    if (Object.keys(next).length > 0) return null;
    return { title: title.trim(), weekday, startTime, startDate, endDate: endDate || null, timezone, durationMin: durationMin!, notes, participantIds: selected.map((item) => item.id) };
  }
  async function create(event: FormEvent) {
    event.preventDefault(); if (busyRef.current) return;
    const input = buildInput(); if (!input) return;
    busyRef.current = true; setBusy(true); setError(null);
    try {
      const result = await cloudApi.createSeries(input, newKey());
      busyRef.current = false; setBusy(false); onSaved(`Серия «${result.series.title}» создана на сервере. Занятия появились в календаре.`);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) { navigate("/login", { replace: true }); return; }
      setError(cloudErrorMessage(cause, "Не удалось создать серию. Проверьте данные и повторите."));
    } finally { busyRef.current = false; setBusy(false); }
  }
  async function askPreview(action: "update" | "terminate", moved = cancelMoved) {
    if (busyRef.current) return;
    if (action === "update") { const input = buildInput(); if (!input) return; }
    busyRef.current = true; setBusy(true); setError(null);
    try {
      if (action === "update") {
        const input = buildInput()!;
        setPreview((await cloudApi.previewSeries(editing!.id, { action: "update", ...input, expectedVersion: editing!.revision })).preview);
      } else {
        setPreview((await cloudApi.previewSeries(editing!.id, { action: "terminate", expectedVersion: editing!.revision, cancelMoved: moved })).preview);
      }
      keyRef.current = null;
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) { navigate("/login", { replace: true }); return; }
      setError(cloudErrorMessage(cause, "Не удалось рассчитать изменения."));
      if (cause instanceof ApiError && cause.code === "VERSION_CONFLICT") onRefresh();
    } finally { busyRef.current = false; setBusy(false); }
  }
  async function apply() {
    if (!preview || busyRef.current || !editing) return;
    const input = buildInput(); if (preview.action === "update" && !input) { setPreview(null); return; }
    const sig = JSON.stringify({ preview: preview.action, input, cancelMoved, revision: editing.revision });
    if (!keyRef.current || keyRef.current.sig !== sig) keyRef.current = { sig, key: newKey() };
    busyRef.current = true; setBusy(true); setError(null);
    try {
      if (preview.action === "terminate") {
        await cloudApi.terminateSeries(editing.id, { expectedVersion: editing.revision, cancelMoved }, keyRef.current.key);
        busyRef.current = false; setBusy(false); onSaved(cancelMoved ? "Серия прекращена, будущие занятия отменены. Отдельно перенесённые будущие занятия также отменены по вашему выбору." : "Серия прекращена. История сохранена, отдельно перенесённые будущие занятия остались в расписании.");
      } else {
        await cloudApi.updateSeries(editing.id, { ...input!, expectedVersion: editing.revision }, keyRef.current.key);
        busyRef.current = false; setBusy(false); onSaved("Серия изменена. Прошедшие занятия и отдельные переносы сохранены.");
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) { navigate("/login", { replace: true }); return; }
      setError(cloudErrorMessage(cause, "Изменения не сохранены."));
      if (cause instanceof ApiError && cause.code === "NETWORK_ERROR") setError(`${cloudErrorMessage(cause, "Связь прервалась.")} Повторная отправка с тем же ключом безопасна: дубль не появится.`);
      if (cause instanceof ApiError && cause.code === "VERSION_CONFLICT") { setPreview(null); onRefresh(); }
    } finally { busyRef.current = false; setBusy(false); }
  }
  return (
    <Card className="tf-schedule-editor">
      <div className="tf-section-head">
        <div><p className="tf-page-eyebrow">{editing ? "Повторяющаяся серия" : "Новая серия"}</p><h2 className="tf-section-title">{editing ? `Редактировать серию «${editing.title}»` : "Расписание на несколько занятий"}</h2></div>
        <Button variant="ghost" size="sm" onClick={onClose}>Закрыть</Button>
      </div>
      {error ? <Alert tone={errorTitle(error, "Ошибка") === "Сохранение не подтверждено" ? "warning" : "danger"} title={errorTitle(error, "Не удалось сохранить серию")}>{error}</Alert> : null}
      {preview ? <PreviewPanel preview={preview} timezone={timezone} busy={busy} onConfirm={() => void apply()} onCancel={() => { setPreview(null); keyRef.current = null; }} /> : (
        <form className="tf-cloud-create-form" noValidate onSubmit={(event) => { if (editing) { event.preventDefault(); void askPreview("update"); } else void create(event); }}>
          <Field id="series-title" label="Название серии" required error={errors.title} className="tf-cloud-form__full">
            {({ id, invalid, describedBy }) => <input id={id} className="tf-input" value={title} disabled={busy} placeholder="Например, Математика: группа по вторникам" aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(event) => { setTitle(event.target.value); changed(); }} />}
          </Field>
          <Field id="series-date" label="Дата начала" required error={errors.startDate}>
            {({ id, invalid, describedBy }) => <input id={id} className="tf-input" type="date" value={startDate} disabled={busy} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(event) => { setStartDate(event.target.value); if (!editing && event.target.value) { const d = new Date(`${event.target.value}T12:00:00Z`); if (!Number.isNaN(d.getTime())) setWeekday(d.getUTCDay()); } changed(); }} />}
          </Field>
          <Field id="series-end" label="Дата окончания" hint="Оставьте пустой для серии без даты окончания." error={errors.endDate}>
            {({ id, describedBy }) => <input id={id} className="tf-input" type="date" value={endDate} disabled={busy} aria-describedby={describedBy} onChange={(event) => { setEndDate(event.target.value); changed(); }} />}
          </Field>
          <Field id="series-weekday" label="День недели" required>
            {({ id }) => <select id={id} className="tf-input" value={weekday} disabled={busy} onChange={(event) => { setWeekday(Number(event.target.value)); changed(); }}>{[1, 2, 3, 4, 5, 6, 0].map((value) => <option key={value} value={value}>{DAY_NAMES[value]}</option>)}</select>}
          </Field>
          <Field id="series-time" label="Время начала" required error={errors.startTime}>
            {({ id, invalid, describedBy }) => <input id={id} className="tf-input" type="time" value={startTime} disabled={busy} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(event) => { setStartTime(event.target.value); changed(); }} />}
          </Field>
          <Field id="series-zone" label="Часовой пояс расписания" required>
            {({ id }) => <select id={id} className="tf-input" value={timezone} disabled={busy} onChange={(event) => { setTimezone(event.target.value); changed(); }}>{zones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}</select>}
          </Field>
          <Field id="series-duration" label="Длительность, минут" required error={errors.duration}>
            {({ id, invalid, describedBy }) => <input id={id} className="tf-input" type="number" min={15} max={720} step={5} value={duration} disabled={busy} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(event) => { setDuration(event.target.value); changed(); }} />}
          </Field>
          <Field id="series-notes" label="Заметка к занятиям" className="tf-cloud-form__full">
            {({ id }) => <textarea id={id} className="tf-textarea" rows={2} value={notes} disabled={busy} onChange={(event) => { setNotes(event.target.value); changed(); }} />}
          </Field>
          <fieldset className="tf-cloud-fieldset tf-cloud-form__full">
            <legend>Участники <span aria-hidden="true">*</span></legend>
            {editing ? <p className="tf-cloud-muted">Уже созданные занятия сохраняют свой снимок состава. Изменение серии влияет на будущие занятия без отдельного переноса.</p> : null}
            <ParticipantPicker students={students.filter((student) => student.is_active || selected.some((item) => item.id === student.id))} selected={selected} onChange={(next) => { setSelected(next); changed(); }} disabled={busy} />
            {errors.participants ? <p className="tf-field__error" role="alert">{errors.participants}</p> : null}
          </fieldset>
          {editing ? <p className="tf-cloud-muted tf-cloud-form__full">При изменении не затрагиваются уже начавшиеся, прошедшие и отменённые занятия, а также отдельно перенесённые занятия. Цены участия рассчитываются сервером по ставке ученика и длительности; история оплат не переписывается.</p> : null}
          <div className="tf-cloud-form__actions tf-cloud-form__full">
            {editing ? <Button type="submit" loading={busy}>Проверить изменения</Button> : <Button type="submit" loading={busy}>Создать серию</Button>}
            <Button variant="secondary" type="button" disabled={busy} onClick={onClose}>Отмена</Button>
          </div>
          {editing ? (
            <div className="tf-terminate tf-cloud-form__full">
              <h3 className="tf-schedule-subtitle">Прекращение серии</h3>
              <p className="tf-cloud-muted">Расписание серии остановится. История, оплаты, посещаемость и награды не удаляются.</p>
              <label className="tf-cloud-check"><input type="checkbox" checked={cancelMoved} disabled={busy} onChange={(event) => { setCancelMoved(event.target.checked); keyRef.current = null; }} /><span>Отменить также будущие отдельно перенесённые занятия</span></label>
              <Button variant="secondary" type="button" disabled={busy} onClick={() => void askPreview("terminate")}>Показать последствия и прекратить серию…</Button>
            </div>
          ) : null}
        </form>
      )}
    </Card>
  );
}

// ---------- Разовое занятие ----------
function OneOffEditor({ students, defaultDate, defaultTz, onSaved, onClose }: { students: CloudStudent[]; defaultDate: string; defaultTz: string; onSaved: (message: string) => void; onClose: () => void }) {
  const navigate = useNavigate();
  const [title, setTitle] = useState(""); const [courses, setCourses] = useState<Array<{id:string;title:string;nodes?:Array<{id:string;title:string}>}>>([]); const [courseNodeId, setCourseNodeId] = useState(""); useEffect(() => { void cloudApi.listCourses().then((r) => setCourses(r.courses)).catch(() => setCourses([])); }, []); const [date, setDate] = useState(defaultDate); const [time, setTime] = useState("10:00"); const [timezone, setTimezone] = useState(defaultTz); const [duration, setDuration] = useState("60"); const [status, setStatus] = useState<CloudOccurrenceStatus>("scheduled"); const [selfRegistered, setSelfRegistered] = useState(false); const [notes, setNotes] = useState(""); const [selected, setSelected] = useState<Array<{ id: string }>>([]); const [errors, setErrors] = useState<Record<string, string>>({}); const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const busyRef = useRef(false); const keyRef = useRef<{ sig: string; key: string } | null>(null);
  const zones = useMemo(() => zoneOptions(defaultTz), [defaultTz]);
  function changed() { setError(null); keyRef.current = null; }
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busyRef.current) return;
    const next: Record<string, string> = {}; const durationMin = parseDuration(duration); const startsAt = zonedWallToIso(date, time, timezone);
    if (!title.trim()) next.title = "Введите название занятия.";
    if (!date) next.date = "Выберите дату."; else if (!startsAt) next.time = "Проверьте дату и время: в выбранном часовом поясе такого момента нет.";
    if (durationMin === null) next.duration = "Длительность — целое число минут от 15 до 720.";
    if (selected.length === 0) next.participants = "Выберите хотя бы одного ученика.";
    setErrors(next); if (Object.keys(next).length > 0 || !startsAt || durationMin === null) return;
    const input = { title: title.trim(), startsAt, durationMin, notes, status, selfEmploymentRegistered: status === "completed" ? selfRegistered : false, courseNodeId: courseNodeId || null, participants: selected.map((item) => ({ studentId: item.id })) };
    const sig = JSON.stringify(input); if (!keyRef.current || keyRef.current.sig !== sig) keyRef.current = { sig, key: newKey() };
    busyRef.current = true; setBusy(true); setError(null);
    try {
      await cloudApi.createOneOff(input, keyRef.current.key);
      busyRef.current = false; setBusy(false); onSaved(`Занятие «${input.title}» сохранено на сервере и видно его участникам.`);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) { navigate("/login", { replace: true }); return; }
      setError(cause instanceof ApiError && cause.code === "NETWORK_ERROR" ? `${cloudErrorMessage(cause, "Связь прервалась.")} Занятие могло сохраниться. Нажмите «Сохранить занятие» ещё раз: повторы с тем же ключом не создают дублей.` : cloudErrorMessage(cause, "Не удалось сохранить занятие. Данные формы сохранены."));
    } finally { busyRef.current = false; setBusy(false); }
  }
  return (
    <Card className="tf-schedule-editor">
      <div className="tf-section-head"><div><p className="tf-page-eyebrow">Разовое занятие</p><h2 className="tf-section-title">Индивидуальное или групповое занятие</h2></div><Button variant="ghost" size="sm" onClick={onClose}>Закрыть</Button></div>
      {error ? <Alert tone={errorTitle(error, "Ошибка") === "Сохранение не подтверждено" ? "warning" : "danger"} title={errorTitle(error, "Не удалось сохранить занятие")}>{error}</Alert> : null}
      <form className="tf-cloud-create-form" noValidate onSubmit={(event) => void submit(event)}>
        <Field id="oneoff-title" label="Название занятия" required error={errors.title} className="tf-cloud-form__full">{({ id, invalid, describedBy }) => <input id={id} className="tf-input" value={title} disabled={busy} placeholder="Например, Дроби: индивидуальная практика" aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(event) => { setTitle(event.target.value); changed(); }} />}</Field>
        <Field id="oneoff-date" label="Дата" required error={errors.date}>{({ id, invalid, describedBy }) => <input id={id} className="tf-input" type="date" value={date} disabled={busy} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(event) => { setDate(event.target.value); changed(); }} />}</Field>
        <Field id="oneoff-time" label="Время начала" required error={errors.time}>{({ id, invalid, describedBy }) => <input id={id} className="tf-input" type="time" value={time} disabled={busy} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(event) => { setTime(event.target.value); changed(); }} />}</Field>
        <Field id="oneoff-zone" label="Часовой пояс" required>{({ id }) => <select id={id} className="tf-input" value={timezone} disabled={busy} onChange={(event) => { setTimezone(event.target.value); changed(); }}>{zones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}</select>}</Field>
        <Field id="oneoff-course-node" label="Узел курса (необязательно)">{({ id }) => <select id={id} className="tf-input" value={courseNodeId} disabled={busy} onChange={(event) => { setCourseNodeId(event.target.value); changed(); }}><option value="">Без привязки к курсу</option>{courses.flatMap((course) => (course.nodes ?? []).map((node) => <option key={node.id} value={node.id}>{course.title} — {node.title}</option>))}</select>}</Field>
<Field id="oneoff-duration" label="Длительность, минут" required error={errors.duration}>{({ id, invalid, describedBy }) => <input id={id} className="tf-input" type="number" min={15} max={720} step={5} value={duration} disabled={busy} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(event) => { setDuration(event.target.value); changed(); }} />}</Field>
        <Field id="oneoff-status" label="Статус">{({ id }) => <select id={id} className="tf-input" value={status} disabled={busy} onChange={(event) => { setStatus(event.target.value as CloudOccurrenceStatus); changed(); }}><option value="scheduled">Запланирован</option><option value="completed">Завершён</option><option value="cancelled">Отменён</option></select>}</Field>
        <label className="tf-cloud-check tf-cloud-form__full"><input type="checkbox" checked={selfRegistered} disabled={busy || status !== "completed"} onChange={(event) => { setSelfRegistered(event.target.checked); changed(); }} /><span>Учитываю в самозанятости (только для завершённого занятия)</span></label>
        <Field id="oneoff-notes" label="Заметка к занятию" className="tf-cloud-form__full">{({ id }) => <textarea id={id} className="tf-textarea" rows={2} value={notes} disabled={busy} onChange={(event) => { setNotes(event.target.value); changed(); }} />}</Field>
        <fieldset className="tf-cloud-fieldset tf-cloud-form__full"><legend>Кому назначено занятие <span aria-hidden="true">*</span></legend><p className="tf-cloud-muted">Один ученик — индивидуальное занятие, несколько — групповое. Каждый участник увидит занятие в своём кабинете; посторонние ученики его не получат.</p><ParticipantPicker students={students.filter((student) => student.is_active)} selected={selected} onChange={(next) => { setSelected(next); changed(); }} disabled={busy} />{errors.participants ? <p className="tf-field__error" role="alert">{errors.participants}</p> : null}</fieldset>
        <p className="tf-cloud-muted tf-cloud-form__full">Сервер сохранит заголовок, время, длительность, состав и цену участия по ставке каждого ученика. После завершения занятия начисление создаётся в серверном финансовом учёте; отмена проведённого занятия не отменяет начисление и не означает возврат денег.</p>
        <div className="tf-cloud-form__actions tf-cloud-form__full"><Button type="submit" loading={busy}>Сохранить занятие</Button><Button variant="secondary" type="button" disabled={busy} onClick={onClose}>Отмена</Button></div>
      </form>
    </Card>
  );
}

// ---------- Редактирование отдельного занятия ----------
function OccurrenceEditor({ occurrence, students, calendarTz, onSaved, onClose, onRefresh }: { occurrence: CloudOccurrence; students: CloudStudent[]; calendarTz: string; onSaved: (message: string) => void; onClose: () => void; onRefresh: () => void }) {
  const navigate = useNavigate();
  const zone = occurrence.timezone ?? calendarTz;
  const [selfRegistered, setSelfRegistered] = useState(Boolean(occurrence.selfEmploymentRegistered)); const [cancelCheck, setCancelCheck] = useState<{ state: "loading" | "ready" | "error"; charged?: number; paid?: number; outstanding?: number; message?: string } | null>(null);
  const [title, setTitle] = useState(occurrence.title); const [date, setDate] = useState(dateInZone(occurrence.startsAt, zone)); const [time, setTime] = useState(timeInZone(occurrence.startsAt, zone)); const [duration, setDuration] = useState(String(occurrence.durationMin)); const [status, setStatus] = useState<CloudOccurrenceStatus>(occurrence.status); const [notes, setNotes] = useState(occurrence.notes ?? "");
  const [selected, setSelected] = useState<Array<{ id: string; price?: string }>>(occurrence.participants.map((p) => ({ id: p.studentId, price: p.finalPrice !== undefined ? String(p.finalPrice) : "" })));
  const [errors, setErrors] = useState<Record<string, string>>({}); const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const busyRef = useRef(false); const keyRef = useRef<{ sig: string; key: string } | null>(null);
  function changed() { setError(null); keyRef.current = null; }
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busyRef.current || cancelCheck?.state === "loading") return;
    const next: Record<string, string> = {}; const durationMin = parseDuration(duration); const startsAt = zonedWallToIso(date, time, zone);
    if (!title.trim()) next.title = "Введите название занятия.";
    if (!startsAt) next.date = "Проверьте дату и время: в этом часовом поясе такого момента нет.";
    if (durationMin === null) next.duration = "Длительность — целое число минут от 15 до 720.";
    if (selected.length === 0) next.participants = "Выберите хотя бы одного участника.";
    for (const item of selected) { if (item.price !== "" && item.price !== undefined && (!Number.isFinite(Number(item.price)) || Number(item.price) < 0)) next.participants = "Цены участия должны быть неотрицательными числами."; }
    setErrors(next); if (Object.keys(next).length > 0 || !startsAt || durationMin === null) return;
    const input: CloudOccurrenceInput = { title: title.trim(), startsAt, durationMin, status, selfEmploymentRegistered: status === "completed" ? selfRegistered : false, notes, expectedVersion: occurrence.revision, participants: selected.map((item) => ({ studentId: item.id, ...(item.price !== "" && item.price !== undefined ? { finalPrice: Number(item.price) } : {}) })) };
    const sig = JSON.stringify(input); if (!keyRef.current || keyRef.current.sig !== sig) keyRef.current = { sig, key: newKey() };
    busyRef.current = true; setBusy(true); setError(null);
    try {
      await cloudApi.updateOccurrence(occurrence.id, input, keyRef.current.key);
      busyRef.current = false; setBusy(false);
      onSaved(occurrence.source === "one-off" ? "Занятие сохранено. Участники увидят изменения после обновления." : "Создан отдельный перенос/изменение занятия. Остальные занятия серии не изменились; участники увидят изменения после обновления.");
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) { navigate("/login", { replace: true }); return; }
      setError(cause instanceof ApiError && cause.code === "NETWORK_ERROR" ? `${cloudErrorMessage(cause, "Связь прервалась.")} Изменение могло сохраниться. Повторите сохранение: тот же ключ защитит от дубля.` : cloudErrorMessage(cause, "Изменение не сохранено. Введённые данные остались в форме."));
      if (cause instanceof ApiError && cause.code === "VERSION_CONFLICT") onRefresh();
    } finally { busyRef.current = false; setBusy(false); }
  }
  useEffect(() => {
    if (occurrence.status !== "completed" || status !== "cancelled") { setCancelCheck(null); return; }
    let active = true; setCancelCheck({ state: "loading" });
    void Promise.all(occurrence.participants.map((p) => cloudApi.getFinance(p.studentId))).then((results) => {
      if (!active) return;
      let charged = 0, paid = 0, outstanding = 0;
      for (const result of results) for (const c of result.finance.charges) if (c.occurrenceId === occurrence.id) { charged += c.amountKopecks; paid += c.paidKopecks; outstanding += c.outstandingKopecks; }
      setCancelCheck({ state: "ready", charged: charged / 100, paid: paid / 100, outstanding: outstanding / 100 });
    }).catch((cause) => { if (active) setCancelCheck({ state: "error", message: cloudErrorMessage(cause, "Не удалось загрузить начисления. Отмена не выполнена.") }); });
    return () => { active = false; };
  }, [occurrence.id, occurrence.status, occurrence.participants, status]);
  return (
    <Card className="tf-schedule-editor">
      <div className="tf-section-head"><div><p className="tf-page-eyebrow">Карточка занятия</p><h2 className="tf-section-title">Изменить или перенести занятие</h2></div><Button variant="ghost" size="sm" onClick={onClose}>Закрыть</Button></div>
      <p className="tf-cloud-muted">{occurrence.kind === "series" ? "Это отдельное занятие серии. Сохранение создаст перенос или переопределение только для него; расписание серии и другие её занятия останутся прежними." : "Это отдельное разовое занятие."} Часовой пояс: {zone}. Цена участия — снимок на момент назначения; её изменение здесь не создаёт оплату и не меняет историю платежей.</p>
      {error ? <Alert tone={errorTitle(error, "Ошибка") === "Сохранение не подтверждено" ? "warning" : "danger"} title={errorTitle(error, "Не удалось сохранить занятие")}>{error}</Alert> : null}
      {cancelCheck?.state === "loading" ? <p className="tf-cloud-muted" role="status">Проверяем начисления и оплаты по занятию…</p> : null}
      {cancelCheck?.state === "error" ? <Alert tone="warning" title="Начисления не загружены">{cancelCheck.message} Без этой проверки отмену лучше не подтверждать.</Alert> : null}
      {cancelCheck?.state === "ready" ? <Alert tone="warning" title="Отмена проведённого занятия не отменяет деньги"><p>Начислено: {money(cancelCheck.charged ?? 0)}. Учтено оплат: {money(cancelCheck.paid ?? 0)}. Остаток долга: {money(cancelCheck.outstanding ?? 0)}.</p><p>После отмены начисление, оплаты и долг сохранятся. Это не возврат денег. Уменьшить начисление можно только отдельной проводкой с причиной в карточке ученика; ниже уже учтённых оплат уменьшение не допускается.</p></Alert> : null}
      <form className="tf-cloud-create-form" noValidate onSubmit={(event) => void submit(event)}>
        <Field id="occ-title" label="Название занятия" required error={errors.title} className="tf-cloud-form__full">{({ id, invalid, describedBy }) => <input id={id} className="tf-input" value={title} disabled={busy} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(event) => { setTitle(event.target.value); changed(); }} />}</Field>
        <Field id="occ-date" label={`Дата (${zone})`} required error={errors.date}>{({ id, invalid, describedBy }) => <input id={id} className="tf-input" type="date" value={date} disabled={busy} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(event) => { setDate(event.target.value); changed(); }} />}</Field>
        <Field id="occ-time" label="Время начала" required>{({ id }) => <input id={id} className="tf-input" type="time" value={time} disabled={busy} onChange={(event) => { setTime(event.target.value); changed(); }} />}</Field>
        <Field id="occ-duration" label="Длительность, минут" required error={errors.duration}>{({ id, invalid, describedBy }) => <input id={id} className="tf-input" type="number" min={15} max={720} step={5} value={duration} disabled={busy} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(event) => { setDuration(event.target.value); changed(); }} />}</Field>
        <Field id="occ-status" label="Статус">{({ id }) => <select id={id} className="tf-input" value={status} disabled={busy} onChange={(event) => { setStatus(event.target.value as CloudOccurrenceStatus); changed(); }}><option value="scheduled">Запланирован</option><option value="completed">Завершён</option><option value="cancelled">Отменён</option></select>}</Field>
        <Field id="occ-notes" label="Заметка к занятию" className="tf-cloud-form__full">{({ id }) => <textarea id={id} className="tf-textarea" rows={2} value={notes} disabled={busy} onChange={(event) => { setNotes(event.target.value); changed(); }} />}</Field>
        <label className="tf-cloud-check tf-cloud-form__full"><input id="occ-self-employed" type="checkbox" checked={status === "completed" && selfRegistered} disabled={busy || status !== "completed"} onChange={(event) => { setSelfRegistered(event.target.checked); changed(); }} /><span>Учитываю в самозанятости (только для завершённого занятия)</span></label>
        <p className="tf-cloud-muted tf-cloud-form__full">Проведённое занятие с начислением защищено: цену участника и его состав изменить нельзя, а отмена статуса сохраняет начисление и оплаты. Для перерасчёта используйте отдельную корректировку начисления в карточке ученика.</p>
        <fieldset className="tf-cloud-fieldset tf-cloud-form__full"><legend>Участники и цены</legend><ParticipantPicker students={students.filter((student) => student.is_active || occurrence.participants.some((p) => p.studentId === student.id))} selected={selected} onChange={(next) => { setSelected(next); changed(); }} disabled={busy} />{errors.participants ? <p className="tf-field__error" role="alert">{errors.participants}</p> : null}</fieldset>
        <div className="tf-cloud-form__actions tf-cloud-form__full"><Button type="submit" loading={busy}>Сохранить занятие</Button><Button variant="secondary" type="button" disabled={busy} onClick={onClose}>Отмена</Button></div>
      </form>
    </Card>
  );
}

// ---------- День и неделя: сетка, перенос и изменение длительности ----------
const GRID_DAY_MINUTES = 1440;
const GRID_HOUR_PX = 56;
function minutesOfTime(value: string): number { const [h, m] = value.split(":").map(Number); return h * 60 + m; }
function mondayOf(date: string): string { const weekday = new Date(`${date}T12:00:00Z`).getUTCDay(); return addDays(date, -((weekday + 6) % 7)); }
function gridDayStart(date: string, timezone: string): string { return zonedWallToIso(date, "00:00", timezone) ?? `${date}T00:00:00.000Z`; }
function canQuickEdit(item: CloudOccurrence): boolean { return item.status === "scheduled" && !item.isMaterialized && new Date(item.startsAt).getTime() > Date.now(); }
type PendingShift = { id: string; startsAt?: string; durationMin?: number };

function TimeGrid({ days, timezone, occurrences, selectedId, pending, onSelect, onMove, onResize, busy }: {
  days: string[]; timezone: string; occurrences: CloudOccurrence[]; selectedId: string | null; pending: PendingShift | null;
  onSelect: (item: CloudOccurrence) => void; onMove: (item: CloudOccurrence, startsAt: string, durationMin: number) => void; onResize: (item: CloudOccurrence, durationMin: number) => void; busy: boolean;
}) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [resizePreview, setResizePreview] = useState<{ id: string; durationMin: number } | null>(null);
  const [dragOverDay, setDragOverDay] = useState<string | null>(null);
  const resizingRef = useRef(false);
  const pxPerMinute = GRID_HOUR_PX / 60;
  function shown(item: CloudOccurrence): CloudOccurrence {
    if (pending?.id === item.id) return { ...item, startsAt: pending.startsAt ?? item.startsAt, durationMin: pending.durationMin ?? item.durationMin };
    if (resizePreview?.id === item.id) return { ...item, durationMin: resizePreview.durationMin };
    return item;
  }
  function drop(event: ReactDragEvent<HTMLDivElement>, day: string) {
    event.preventDefault(); setDragOverDay(null);
    const id = draggingId || event.dataTransfer.getData("text/plain"); setDraggingId(null);
    const item = occurrences.find((entry) => entry.id === id); if (!item || !canQuickEdit(item) || busy) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const rawMinute = ((event.clientY - rect.top) / rect.height) * GRID_DAY_MINUTES;
    const total = Math.max(0, Math.min(GRID_DAY_MINUTES - item.durationMin, Math.round(rawMinute / 15) * 15));
    const time = `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
    const startsAt = zonedWallToIso(day, time, timezone);
    if (!startsAt) { onSelect(item); return; }
    onMove(item, startsAt, item.durationMin);
  }
  function startResize(event: ReactPointerEvent<HTMLButtonElement>, item: CloudOccurrence) {
    event.preventDefault(); event.stopPropagation();
    if (busy || !canQuickEdit(item)) return;
    resizingRef.current = true;
    const column = event.currentTarget.closest(".tf-timegrid__day") as HTMLElement | null; if (!column) { resizingRef.current = false; return; }
    const rect = column.getBoundingClientRect(); const startY = event.clientY; const original = item.durationMin;
    const calculate = (clientY: number) => Math.max(15, Math.min(720, original + Math.round(((clientY - startY) / rect.height * GRID_DAY_MINUTES) / 15) * 15));
    const move = (moveEvent: PointerEvent) => { const next = calculate(moveEvent.clientY); setResizePreview({ id: item.id, durationMin: next }); };
    const finish = (upEvent: PointerEvent) => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointercancel", cancel); resizingRef.current = false;
      const next = calculate(upEvent.clientY); setResizePreview(null);
      if (next !== original) onResize(item, next);
    };
    const cancel = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", finish); resizingRef.current = false; setResizePreview(null); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", finish, { once: true }); window.addEventListener("pointercancel", cancel, { once: true });
  }
  return (
    <div className="tf-timegrid-scroll" tabIndex={0} role="group" aria-label="Сетка занятий: прокручиваемая область по дням и часам">
      <div className={`tf-timegrid tf-timegrid--${days.length === 7 ? "week" : "day"}`} style={{ "--tf-grid-col": `${days.length === 7 ? 116 : 196}px` } as CSSProperties}>
        <div className="tf-timegrid__head" aria-hidden="true"><span />{days.map((day) => <span key={day} className="tf-timegrid__heading"><strong>{formatDateLocal(day)}</strong><small>{DAY_NAMES[new Date(`${day}T12:00:00Z`).getUTCDay()]}</small></span>)}</div>
        <div className="tf-timegrid__body">
          <div className="tf-timegrid__hours" aria-hidden="true">{Array.from({ length: 24 }, (_, hour) => <span key={hour} style={{ top: hour * GRID_HOUR_PX }}>{String(hour).padStart(2, "0")}:00</span>)}</div>
          {days.map((day) => {
            const items = occurrences.map(shown).filter((item) => dateInZone(item.startsAt, timezone) === day);
            return (
              <div key={day} role="group" className={`tf-timegrid__day${dragOverDay === day ? " is-dragover" : ""}`} style={{ height: GRID_DAY_MINUTES * pxPerMinute }} aria-label={`Сетка занятий: ${formatDateLocal(day)}`}
                onDragOver={(event) => { const dragged = draggingId ? occurrences.find((entry) => entry.id === draggingId) : undefined; if (dragged && canQuickEdit(dragged)) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; if (dragOverDay !== day) setDragOverDay(day); } }}
                onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOverDay(null); }}
                onDrop={(event) => drop(event, day)}>
                {items.map((item) => {
                  const minute = minutesOfTime(timeInZone(item.startsAt, timezone)); const top = Math.max(0, Math.min(GRID_DAY_MINUTES - 15, minute)) * pxPerMinute;
                  const height = Math.max(26, item.durationMin * pxPerMinute - 2); const editable = canQuickEdit(item) && !busy; const st = statusView(item.status); const label = `${item.title}, ${timeInZone(item.startsAt, timezone)}–${endTime(item.startsAt, item.durationMin, timezone)}, ${item.durationMin} мин, ${st.label}`;
                  return (
                    <div key={item.id} className={`tf-timegrid__event tf-timegrid__event--${item.status}${selectedId === item.id ? " is-selected" : ""}${pending?.id === item.id ? " is-pending" : ""}${editable ? " has-resize" : ""}`} style={{ top, height }} data-occurrence-id={item.id} role="group" aria-label={label}
                      draggable={editable} onDragStart={(event) => { if (resizingRef.current) { event.preventDefault(); return; } setDraggingId(item.id); event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", item.id); }} onDragEnd={() => { setDraggingId(null); setDragOverDay(null); }}>
                      <button type="button" className="tf-timegrid__event-main" aria-pressed={selectedId === item.id} onClick={() => onSelect(item)}>
                        <strong>{item.title}</strong><small>{timeInZone(item.startsAt, timezone)}–{endTime(item.startsAt, item.durationMin, timezone)} · {item.durationMin} мин</small>
                      </button>
                      {editable ? <button type="button" className="tf-timegrid__resize" aria-label={`Изменить длительность: ${item.title}`} title="Потяните за нижний край, чтобы изменить длительность" onPointerDown={(event) => startResize(event, item)} /> : null}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------- Календарь преподавателя ----------
type Filters = { status: string; kind: string; studentId: string; q: string };
const EMPTY_FILTERS: Filters = { status: "", kind: "", studentId: "", q: "" };
export function CloudScheduleWorkspace() {
  const navigate = useNavigate();
  const defaultTz = BROWSER_TZ;
  const initialToday = todayIn(defaultTz) ?? new Date().toISOString().slice(0, 10);
  const [cursor, setCursor] = useState({ year: Number(initialToday.slice(0, 4)), month: Number(initialToday.slice(5, 7)) - 1 });
  const [calendarTz, setCalendarTz] = useState(defaultTz);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [queryInput, setQueryInput] = useState("");
  const [students, setStudents] = useState<CloudStudent[]>([]);
  const [occurrences, setOccurrences] = useState<CloudOccurrence[]>([]);
  const [series, setSeries] = useState<CloudSeries[]>([]);
  const [pendingSelf, setPendingSelf] = useState<Array<{ id: string; title: string; startsAt: string; participantNames: string[] }>>([]);
  const [loading, setLoading] = useState(true); const [refreshing, setRefreshing] = useState(false); const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null); const [stale, setStale] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panel, setPanel] = useState<"one-off" | "series" | "occurrence" | null>(null);
  const [editingSeries, setEditingSeries] = useState<CloudSeries | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [view, setView] = useState<"month" | "week" | "day">("month");
  const [anchorDate, setAnchorDate] = useState(initialToday);
  const [pendingShift, setPendingShift] = useState<(PendingShift & { previous: CloudOccurrence[] }) | null>(null);
  const seqRef = useRef(0);
  const bounds = useMemo(() => {
    if (view === "month") return monthBounds(cursor.year, cursor.month, calendarTz);
    const start = view === "week" ? mondayOf(anchorDate) : anchorDate;
    return { from: gridDayStart(start, calendarTz), to: gridDayStart(addDays(start, view === "week" ? 7 : 1), calendarTz) };
  }, [view, anchorDate, cursor, calendarTz]);
  const zones = useMemo(() => zoneOptions(calendarTz), [calendarTz]);
  const load = useCallback(async (silent = false) => {
    const seq = ++seqRef.current;
    if (!silent) setLoading(true); setRefreshing(true);
    try {
      const [scheduled, allStudents, allSeries, pending] = await Promise.all([
        cloudApi.listSchedule(bounds.from, bounds.to, { status: filters.status || undefined, kind: filters.kind || undefined, studentId: filters.studentId || undefined, q: filters.q.trim() || undefined }),
        cloudApi.listStudents({ activity: "all" }), cloudApi.listSeries(), cloudApi.listPendingSelfEmployment(),
      ]);
      if (seq !== seqRef.current) return;
      setOccurrences(scheduled.occurrences); setStudents(allStudents.items); setSeries(allSeries.series); setPendingSelf(pending.lessons);
      setError(null); setStale(false); setUpdatedAt(new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })); setLoaded(true);
    } catch (cause) {
      if (seq !== seqRef.current) return;
      if (cause instanceof ApiError && cause.status === 401) { navigate("/login", { replace: true }); return; }
      const message = cloudErrorMessage(cause, "Не удалось загрузить расписание с сервера.");
      if (loaded) { setStale(true); setError(message); } else setError(message);
    } finally { if (seq === seqRef.current) { setLoading(false); setRefreshing(false); } }
  }, [bounds.from, bounds.to, filters.status, filters.kind, filters.studentId, filters.q, loaded, navigate]);
  useEffect(() => { const handle = window.setTimeout(() => { void load(true); }, 220); return () => window.clearTimeout(handle); }, [load]);
  useEffect(() => { if (!queryInput) return; const handle = window.setTimeout(() => setFilters((current) => current.q === queryInput ? current : { ...current, q: queryInput }), 250); return () => window.clearTimeout(handle); }, [queryInput]);
  const filtered = occurrences;
  const visible = selectedDay ? filtered.filter((item) => dateInZone(item.startsAt, calendarTz) === selectedDay) : filtered;
  const selected = occurrences.find((item) => item.id === selectedId) ?? null;
  const hasFilters = Boolean(filters.status || filters.kind || filters.studentId || filters.q.trim());
  const selectedSeries = editingSeries ? series.find((item) => item.id === editingSeries.id) ?? editingSeries : null;
  function resetFilters() { setQueryInput(""); setFilters(EMPTY_FILTERS); }
  function done(message: string) { setNotice(message); setPanel(null); setEditingSeries(null); setSelectedId(null); void load(true); }
  function openEditSeries(item: CloudOccurrence) { const found = series.find((entry) => entry.id === item.seriesId); if (found) { setEditingSeries(found); setPanel("series"); setNotice(null); window.scrollTo({ top: 0, behavior: "smooth" }); } }
  const upcomingCount = filtered.filter((item) => item.status === "scheduled" && new Date(item.startsAt) > new Date()).length;
  const weekDays = useMemo(() => { const start = mondayOf(anchorDate); return Array.from({ length: 7 }, (_, index) => addDays(start, index)); }, [anchorDate]);
  const gridDays = view === "week" ? weekDays : [anchorDate];
  function switchView(next: "month" | "week" | "day") {
    if (next === view) return;
    setNotice(null); if (error) setError(null);
    if (next === "month") { setView("month"); setCursor({ year: Number(anchorDate.slice(0, 4)), month: Number(anchorDate.slice(5, 7)) - 1 }); return; }
    // День и неделя используют общий якорь: переключатель «Неделя ↔ День» сохраняет выбранный день, а не сбрасывает его на первое число месяца.
    if (view === "month") {
      let anchor = selectedDay;
      if (!anchor) anchor = cursor.year === Number(initialToday.slice(0, 4)) && cursor.month === Number(initialToday.slice(5, 7)) - 1 ? initialToday : `${cursor.year}-${String(cursor.month + 1).padStart(2, "0")}-01`;
      setAnchorDate(anchor);
    }
    setSelectedDay(null); setView(next);
  }
  function shiftGrid(days: number) {
    const next = addDays(anchorDate, days); setAnchorDate(next); setCursor({ year: Number(next.slice(0, 4)), month: Number(next.slice(5, 7)) - 1 }); setSelectedDay(null); setNotice(null);
  }
  async function quickEdit(item: CloudOccurrence, change: { startsAt?: string; durationMin?: number }) {
    if (pendingShift) return;
    const startsAt = change.startsAt ?? item.startsAt; const durationMin = change.durationMin ?? item.durationMin;
    if (!canQuickEdit(item)) { setError("Начинавшиеся, завершённые и отменённые занятия не перетаскиваются: их история сохраняется. Откройте карточку для доступных действий."); return; }
    if (new Date(startsAt).getTime() <= Date.now()) { setError("Нельзя перенести занятие в прошлое. Выберите будущее время или откройте форму."); return; }
    if (durationMin < 15 || durationMin > 720) { setError("Длительность занятия — от 15 до 720 минут."); return; }
    if (durationMin === item.durationMin && startsAt === item.startsAt) return;
    const previous = occurrences; const actionKey = newKey();
    setError(null); setNotice(null); setPendingShift({ id: item.id, startsAt, durationMin, previous });
    setOccurrences((current) => current.map((entry) => entry.id === item.id ? { ...entry, startsAt, durationMin } : entry));
    const input: CloudOccurrenceInput = { title: item.title, startsAt, durationMin, status: item.status, notes: item.notes ?? "", participants: item.participants.map((p) => ({ studentId: p.studentId, ...(p.finalPrice !== undefined ? { finalPrice: p.finalPrice } : {}) })), expectedVersion: item.revision };
    try {
      const result = await cloudApi.updateOccurrence(item.id, input, actionKey);
      setOccurrences((current) => current.map((entry) => entry.id === item.id ? result.occurrence : entry));
      if (selectedId === item.id) setSelectedId(result.occurrence.id);
      setNotice(change.startsAt ? (item.kind === "series" ? "Занятие перенесено. Остальные занятия серии не изменились; участники увидят перенос после обновления." : "Занятие перенесено. Участники увидят изменение после обновления.") : "Длительность занятия изменена. Участники увидят изменение после обновления.");
      setPendingShift(null);
      await load(true);
    } catch (cause) {
      setOccurrences(previous);
      if (cause instanceof ApiError && cause.status === 401) { navigate("/login", { replace: true }); return; }
      const message = cause instanceof ApiError && cause.code === "NETWORK_ERROR" ? "Перенос или изменение длительности не подтверждено сервером. Показано прежнее положение; обновите расписание, чтобы проверить, сохранилось ли изменение." : cloudErrorMessage(cause, "Изменение отклонено сервером. Занятие возвращено на прежнее место.");
      setError(message);
      if (cause instanceof ApiError && cause.code === "VERSION_CONFLICT") { await load(true); setError(message); }
    } finally { setPendingShift(null); }
  }
  return (
    <>
      <PageHeader eyebrow="Серверное расписание" title="Занятия" subtitle="Индивидуальные и групповые занятия, разовые уроки и повторяющиеся серии. Авторитетный источник — PostgreSQL; после изменения обновите календарь." action={<><Button variant="secondary" onClick={() => void load(true)} loading={refreshing}>Обновить</Button><Button onClick={() => { setPanel("one-off"); setEditingSeries(null); setNotice(null); }}>Разовое занятие</Button><Button variant="secondary" onClick={() => { setPanel("series"); setEditingSeries(null); setNotice(null); }}>Новая серия</Button></>} />
      <div className="tf-content tf-cloud-content tf-schedule">
        {notice ? <Alert tone="success" title="Сохранено на сервере">{notice}</Alert> : null}
        {pendingSelf.length > 0 ? <Alert tone="warning" title={`Самозанятость: проведённые занятия без отметки — ${pendingSelf.length}`}><p>Отметьте учитываемые занятия в карточке завершённого занятия. Список показывает ближайшие: {pendingSelf.slice(0, 3).map((item) => `${item.title} (${item.participantNames.join(", ")})`).join("; ")}.</p></Alert> : null}
        {error && loaded ? <Alert tone={stale ? "warning" : "danger"} title={stale ? "Расписание могло устареть" : "Не удалось обновить расписание"}>{error} Показанные занятия — последние подтверждённые сервером данные; изменения не считаются сохранёнными, пока сервер не подтвердил их.</Alert> : null}
        {panel === "one-off" ? <OneOffEditor students={students} defaultDate={selectedDay ?? todayIn(calendarTz)} defaultTz={calendarTz} onSaved={done} onClose={() => setPanel(null)} /> : null}
        {panel === "series" ? <SeriesEditor key={editingSeries?.id ?? "new"} editing={editingSeries} students={students} defaultTz={calendarTz} onSaved={done} onClose={() => { setPanel(null); setEditingSeries(null); }} onRefresh={() => void load(true)} /> : null}
        {panel === "occurrence" && selected ? <OccurrenceEditor key={`${selected.id}:${selected.revision}`} occurrence={selected} students={students} calendarTz={calendarTz} onSaved={done} onClose={() => setPanel(null)} onRefresh={() => void load(true)} /> : null}
        <Card className="tf-schedule-filters">
          <div className="tf-schedule-filters__grid">
            <div className="tf-field"><label htmlFor="schedule-q">Поиск по занятиям</label><div className="tf-search"><Icon name="search" size={16} /><input id="schedule-q" className="tf-input tf-search__input" type="search" placeholder="Название, заметка или ученик" value={queryInput} onChange={(event) => setQueryInput(event.target.value)} autoComplete="off" /></div></div>
            <div className="tf-field"><label htmlFor="schedule-status">Статус</label><select id="schedule-status" className="tf-input" value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}><option value="">Все статусы</option><option value="scheduled">Запланированные</option><option value="completed">Завершённые</option><option value="cancelled">Отменённые</option></select></div>
            <div className="tf-field"><label htmlFor="schedule-kind">Тип</label><select id="schedule-kind" className="tf-input" value={filters.kind} onChange={(event) => setFilters((current) => ({ ...current, kind: event.target.value }))}><option value="">Весь тип</option><option value="one-off">Разовые</option><option value="series">Занятия серий</option></select></div>
            <div className="tf-field"><label htmlFor="schedule-student">Участник</label><select id="schedule-student" className="tf-input" value={filters.studentId} onChange={(event) => setFilters((current) => ({ ...current, studentId: event.target.value }))}><option value="">Все ученики</option>{students.map((student) => <option key={student.id} value={student.id}>{student.name}{!student.is_active ? " · пауза" : ""}</option>)}</select></div>
            <div className="tf-field"><label htmlFor="schedule-tz">Часовой пояс календаря</label><select id="schedule-tz" className="tf-input" value={calendarTz} onChange={(event) => { setCalendarTz(event.target.value); setSelectedDay(null); }}>{zones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}</select></div>
            {hasFilters ? <Button variant="ghost" size="sm" onClick={resetFilters}>Сбросить фильтры</Button> : null}
          </div>
          <p className="tf-schedule-freshness" aria-live="polite">{loaded ? `${selectedDay ? formatDateLong(selectedDay) : view === "week" ? "Неделя" : view === "day" ? "Выбранный день" : "Весь месяц"}: занятий ${filtered.length} · впереди ${upcomingCount} · обновлено ${updatedAt ?? "—"}` : "Загружаем расписание…"}</p>
        </Card>
        {!loaded && loading ? <Card><div className="tf-loading" role="status"><Spinner /><span>Загружаем занятия с сервера…</span></div></Card> : null}
        {!loaded && !loading && error ? <Card><StateMessage tone="danger" icon="alert" title="Расписание недоступно" description={error} action={<Button variant="secondary" onClick={() => void load(false)}>Повторить</Button>} /></Card> : null}
        {loaded ? (
          <>
            <div className="tf-schedule-layout">
              <div className="tf-schedule-main">
                <Card>
                  <div className="tf-schedule-viewbar"><div role="group" aria-label="Вид календаря" className="tf-segmented"><Button size="sm" variant={view === "month" ? "primary" : "ghost"} aria-pressed={view === "month"} onClick={() => switchView("month")}>Месяц</Button><Button size="sm" variant={view === "week" ? "primary" : "ghost"} aria-pressed={view === "week"} onClick={() => switchView("week")}>Неделя</Button><Button size="sm" variant={view === "day" ? "primary" : "ghost"} aria-pressed={view === "day"} onClick={() => switchView("day")}>День</Button></div>{view !== "month" ? <div className="tf-timegrid-nav"><Button size="sm" variant="secondary" aria-label={view === "week" ? "Предыдущая неделя" : "Предыдущий день"} onClick={() => shiftGrid(view === "week" ? -7 : -1)}>←</Button><strong>{view === "week" ? `${formatDateLocal(weekDays[0])} — ${formatDateLocal(weekDays[6])}` : formatDateLong(anchorDate)}</strong><Button size="sm" variant="secondary" aria-label={view === "week" ? "Следующая неделя" : "Следующий день"} onClick={() => shiftGrid(view === "week" ? 7 : 1)}>→</Button></div> : null}</div>
                  {view === "month" ? <MonthCalendar year={cursor.year} month={cursor.month} timezone={calendarTz} occurrences={filtered} selectedDay={selectedDay} onDay={(day) => { setSelectedDay(day); if (day) setAnchorDate(day); }} onMonth={(year, month) => { setCursor({ year, month }); setSelectedDay(null); }} /> : <TimeGrid days={gridDays} timezone={calendarTz} occurrences={filtered} selectedId={selectedId} pending={pendingShift ? { id: pendingShift.id, startsAt: pendingShift.startsAt, durationMin: pendingShift.durationMin } : null} onSelect={(item) => { setSelectedId(item.id); setAnchorDate(dateInZone(item.startsAt, calendarTz)); setPanel(null); setNotice(null); }} onMove={(item, startsAt, durationMin) => void quickEdit(item, { startsAt, durationMin })} onResize={(item, durationMin) => void quickEdit(item, { durationMin })} busy={Boolean(pendingShift)} />}
                  <p className="tf-cloud-muted tf-calendar-note">{view === "month" ? `В календаре — занятия выбранного месяца в часовом поясе ${calendarTz}. Повторяющиеся занятия показаны по фактическим датам, включая отдельные переносы.` : `Сетка ${view === "week" ? "недели" : "дня"} в часовом поясе ${calendarTz}. В будущем запланированном занятии перетащите карточку в другую колонку или вверх/вниз, чтобы перенести его; потяните за нижний край, чтобы изменить длительность. Остальные занятия серии не меняются. На телефоне и с клавиатуры используйте кнопки в карточке занятия или форму «Изменить или перенести».`}</p>
                </Card>
                <Card>
                  <div className="tf-section-head"><div><p className="tf-page-eyebrow">Список занятий</p><h2 className="tf-section-title">{selectedDay ? formatDateLong(selectedDay) : "Все занятия месяца"}</h2></div>{selectedDay ? <Button variant="secondary" size="sm" onClick={() => setSelectedDay(null)}>Показать весь месяц</Button> : null}</div>
                  {visible.length === 0 ? <StateMessage icon="calendar" title={hasFilters ? "По фильтрам занятий нет" : "В этом месяце занятий нет"} description={hasFilters ? "Измените фильтры или сбросьте их. Календарь показывает только занятия выбранного месяца." : "Нажмите «Разовое занятие» или «Новая серия», чтобы добавить занятие с учётом дат, длительности и участников."} action={hasFilters ? <Button variant="secondary" onClick={resetFilters}>Сбросить фильтры</Button> : undefined} /> : (
                    <ul className="tf-schedule-list">
                      {visible.map((item) => {
                        const st = statusView(item.status);
                        return (
                          <li key={item.id}>
                            <button type="button" className={`tf-schedule-item${selectedId === item.id ? " is-selected" : ""}${item.status === "cancelled" ? " is-cancelled" : ""}`} aria-pressed={selectedId === item.id} onClick={() => { setSelectedId(item.id); setPanel(null); setNotice(null); }}>
                              <span className="tf-schedule-item__time"><strong>{timeInZone(item.startsAt, calendarTz)}</strong><small>–{endTime(item.startsAt, item.durationMin, calendarTz)}</small></span>
                              <span className="tf-schedule-item__body"><strong>{item.title}</strong><small>{formatDateLocal(dateInZone(item.startsAt, calendarTz))} · {item.durationMin} мин · {item.participants.map((p) => p.studentName).join(", ") || "—"}</small><span className="tf-schedule-item__badges"><Badge tone={st.tone}>{st.label}</Badge><Badge tone={item.kind === "series" ? "info" : "neutral"}>{sourceLabel(item)}</Badge></span></span>
                              <Icon name="chevronRight" size={16} />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </Card>
              </div>
              <aside className="tf-schedule-side" aria-label="Карточка выбранного занятия">
                {selected ? (
                  <Card className="tf-occurrence-card">
                    <div className="tf-section-head"><div><p className="tf-page-eyebrow">Карточка занятия</p><h2 className="tf-section-title">{selected.title}</h2></div></div>
                    <div className="tf-occurrence-card__badges"><Badge tone={statusView(selected.status).tone}>{statusView(selected.status).label}</Badge><Badge tone={selected.kind === "series" ? "info" : "neutral"}>{sourceLabel(selected)}</Badge>{selected.isMaterialized ? <Badge tone="neutral">История серии</Badge> : null}</div>
                    <dl className="tf-occurrence-details">
                      <div><dt>Когда</dt><dd>{formatDateLong(dateInZone(selected.startsAt, calendarTz))}<br />{timeInZone(selected.startsAt, calendarTz)}–{endTime(selected.startsAt, selected.durationMin, calendarTz)} · {selected.durationMin} мин</dd></div>
                      <div><dt>Часовой пояс</dt><dd>{selected.timezone ?? calendarTz}{selected.timezone && selected.timezone !== calendarTz ? ` · показано в ${calendarTz}` : ""}</dd></div>
                      <div><dt>Участники и цена</dt><dd><ul className="tf-occurrence-participants">{selected.participants.map((p) => <li key={p.studentId}><span>{p.studentName}</span><strong>{p.finalPrice !== undefined ? formatCurrency(p.finalPrice) : "рассчитывается сервером"}</strong></li>)}</ul><span className="tf-cloud-muted">Всего по ценам участия: {formatCurrency(totalPrice(selected))}</span></dd></div>
                      {selected.originalStartsAt && selected.originalStartsAt !== selected.startsAt ? <div><dt>Было до переноса</dt><dd>{formatMoment(selected.originalStartsAt, calendarTz)}</dd></div> : null}
                      {selected.notes ? <div><dt>Заметка</dt><dd>{selected.notes}</dd></div> : null}
                      <div><dt>Версия занятия</dt><dd>{selected.revision}</dd></div>
                    </dl>
                    {selected.isMaterialized ? <p className="tf-cloud-note">Это уже начавшееся или сохранённое в истории занятие. Его время, состав и цена зафиксированы; изменения серии его не переписывают. {selected.status === "scheduled" ? "Статус и участников можно изменить отдельно." : "Отдельное изменение параметров отменённого или завершённого занятия может быть ограничено правилами оплат."}</p> : null}
                    <div className="tf-occurrence-actions"><Button onClick={() => { setPanel("occurrence"); setNotice(null); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Изменить или перенести</Button>{selected.seriesId && series.some((s) => s.id === selected.seriesId) ? <Button variant="secondary" onClick={() => openEditSeries(selected)}>Редактировать серию</Button> : null}</div>
                    {canQuickEdit(selected) ? <div className="tf-quick-actions" role="group" aria-label="Быстрое изменение без перетаскивания"><span className="tf-cloud-muted">Без перетаскивания и с клавиатуры:</span><div><Button size="sm" variant="secondary" disabled={Boolean(pendingShift)} onClick={() => void quickEdit(selected, { startsAt: new Date(new Date(selected.startsAt).getTime() - 15 * 60000).toISOString() })}>−15 минут ко времени</Button><Button size="sm" variant="secondary" disabled={Boolean(pendingShift)} onClick={() => void quickEdit(selected, { startsAt: new Date(new Date(selected.startsAt).getTime() + 15 * 60000).toISOString() })}>+15 минут ко времени</Button><Button size="sm" variant="secondary" disabled={Boolean(pendingShift) || selected.durationMin <= 15} onClick={() => void quickEdit(selected, { durationMin: selected.durationMin - 15 })}>−15 минут длительности</Button><Button size="sm" variant="secondary" disabled={Boolean(pendingShift) || selected.durationMin >= 720} onClick={() => void quickEdit(selected, { durationMin: selected.durationMin + 15 })}>+15 минут длительности</Button></div></div> : null}
                    {selected.kind === "series" ? <p className="tf-cloud-muted">Изменение здесь затронет только это занятие. Вся серия изменится только через «Редактировать серию» с предварительным просмотром.</p> : null}
                  </Card>
                ) : <Card className="tf-occurrence-placeholder"><Icon name="calendar" size={24} /><h3 className="tf-section-title">Выберите занятие</h3><p className="tf-cloud-muted">Здесь появятся подробности: дата и время, участники, цены, статус и история переноса. Выбрать занятие можно в календаре или списке.</p></Card>}
                <Card className="tf-series-panel"><div className="tf-section-head"><div><p className="tf-page-eyebrow">Повторяющиеся серии</p><h2 className="tf-section-title">Серии занятий</h2></div></div>
                  {series.length === 0 ? <p className="tf-cloud-muted">Серию повторяющихся занятий ещё не создавали.</p> : <ul className="tf-series-list">{series.map((item) => <li key={item.id}><div><strong>{item.title}</strong><small>{DAY_NAMES[item.weekday]}, {item.startTime.slice(0, 5)} · {item.timezone} · с {formatDateLocal(item.startDate)}{item.endDate ? ` по ${formatDateLocal(item.endDate)}` : ""}</small><small>{item.terminatedAt ? "Прекращена — история сохранена" : `Изменений: ${item.revision}`}</small></div><Button variant="secondary" size="sm" onClick={() => { setEditingSeries(item); setPanel("series"); setSelectedId(null); setNotice(null); window.scrollTo({ top: 0, behavior: "smooth" }); }}>{item.terminatedAt ? "Открыть историю" : "Редактировать"}</Button></li>)}</ul>}
                </Card>
              </aside>
            </div>
          </>
        ) : null}
      </div>
    </>
  );
}

// ---------- Расписание ученика ----------
export function StudentSchedulePanel({ refreshToken = 0, onRefreshProfile }: { refreshToken?: number; onRefreshProfile?: () => void | Promise<void> }) {
  const navigate = useNavigate();
  const tz = BROWSER_TZ; const today = todayIn(tz);
  const [cursor, setCursor] = useState({ year: Number(today.slice(0, 4)), month: Number(today.slice(5, 7)) - 1 });
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [items, setItems] = useState<CloudOccurrence[]>([]); const [loading, setLoading] = useState(true); const [refreshing, setRefreshing] = useState(false); const [loaded, setLoaded] = useState(false); const [error, setError] = useState<string | null>(null); const [stale, setStale] = useState(false); const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const seqRef = useRef(0);
  const bounds = useMemo(() => monthBounds(cursor.year, cursor.month, tz), [cursor, tz]);
  const load = useCallback(async (silent = false) => {
    const seq = ++seqRef.current; if (!silent) setLoading(true); setRefreshing(true);
    try { const result = await cloudApi.mySchedule(bounds.from, bounds.to); if (seq !== seqRef.current) return false; setItems(result.occurrences); setUpdatedAt(new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })); setError(null); setStale(false); setLoaded(true); return true; }
    catch (cause) { if (seq !== seqRef.current) return false; if (cause instanceof ApiError && cause.status === 401) { navigate("/login", { replace: true }); return false; } if (loaded) { setStale(true); setError(cloudErrorMessage(cause, "Не удалось обновить расписание.")); } else setError(cloudErrorMessage(cause, "Не удалось загрузить ваше расписание.")); return false; }
    finally { if (seq === seqRef.current) { setLoading(false); setRefreshing(false); } }
  }, [bounds.from, bounds.to, loaded, navigate]);
  useEffect(() => { void load(true); }, [load, refreshToken]);
  const visible = selectedDay ? items.filter((item) => dateInZone(item.startsAt, tz) === selectedDay) : items;
  return (
    <Card className="tf-student-schedule">
      <div className="tf-section-head"><div><p className="tf-page-eyebrow">Серверное расписание</p><h2 className="tf-section-title">Моё расписание по датам</h2><p className="tf-cloud-muted">Здесь только занятия, где вы участник. Время показано в вашем часовом поясе: {tz}.</p></div><Button variant="secondary" onClick={() => { void load(true).then((success) => { if (success) void onRefreshProfile?.(); }); }} loading={refreshing}>Обновить расписание</Button></div>
      {error ? <Alert tone={stale ? "warning" : "danger"} title={stale ? "Данные расписания могли устареть" : "Расписание недоступно"}>{error}{loaded ? " Показаны последние подтверждённые данные." : ""}</Alert> : null}
      {!loaded && loading ? <div className="tf-loading" role="status"><Spinner /><span>Загружаем ваше расписание…</span></div> : null}
      {!loaded && !loading && error ? <StateMessage tone="danger" icon="alert" title="Не удалось загрузить расписание" description={error} action={<Button variant="secondary" onClick={() => void load(false)}>Повторить</Button>} /> : null}
      {loaded ? (
        <div className="tf-student-schedule__layout">
          <MonthCalendar year={cursor.year} month={cursor.month} timezone={tz} occurrences={items} selectedDay={selectedDay} onDay={setSelectedDay} onMonth={(year, month) => { setCursor({ year, month }); setSelectedDay(null); }} />
          <div>
            <div className="tf-section-head"><h3 className="tf-schedule-subtitle">{selectedDay ? formatDateLong(selectedDay) : "Все занятия месяца"}</h3>{selectedDay ? <Button variant="ghost" size="sm" onClick={() => setSelectedDay(null)}>Весь месяц</Button> : null}</div>
            {visible.length === 0 ? <p className="tf-cloud-note">{selectedDay ? "В этот день занятий нет." : "В этом месяце занятий пока нет."}</p> : <ul className="tf-student-occurrences">{visible.map((item) => { const st = statusView(item.status); return <li key={item.id} className={item.status === "cancelled" ? "is-cancelled" : ""}><div className="tf-student-occurrence__when"><strong>{dateInZone(item.startsAt, tz).slice(8)} {new Intl.DateTimeFormat("ru-RU", { timeZone: tz, month: "short" }).format(new Date(item.startsAt))}</strong><span>{timeInZone(item.startsAt, tz)}–{endTime(item.startsAt, item.durationMin, tz)}</span></div><div><strong>{item.title}</strong><p>{item.durationMin} мин · {item.kind === "series" ? "занятие серии" : "разовое занятие"}</p><div className="tf-occurrence-card__badges"><Badge tone={st.tone}>{st.label}</Badge>{item.notes ? <span className="tf-cloud-muted">{item.notes}</span> : null}</div></div></li>; })}</ul>}
            <p className="tf-cloud-muted tf-calendar-note">Обновлено: {updatedAt ?? "—"}. Расписание меняет преподаватель; чтобы увидеть изменения, нажмите «Обновить» или «Обновить расписание».</p>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
