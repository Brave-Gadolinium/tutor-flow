import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Alert, Button, Card, Spinner, StateMessage } from "../../../shared/design";
import {
  ApiError, cloudApi, cloudErrorMessage, type CloudAnalytics, type CloudAnalyticsBucket, type CloudGranularity,
  type CloudOverview, type CloudOverviewLesson, type CloudStudent,
} from "../api/client";
import { CloudGate } from "./CloudWorkspace";
import "./cloudAnalytics.css";

type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info";
function Badge({ tone = "neutral", children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`tf-badge tf-badge--${tone}`}>{children}</span>;
}
const money = (value: number) => new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
const plural = (n: number, one: string, few: string, many: string) => {
  const mod10 = n % 10, mod100 = n % 100;
  return `${n} ${mod10 === 1 && mod100 !== 11 ? one : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? few : many}`;
};
const localDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const COMMON_ZONES = ["Europe/Moscow", "Europe/Kaliningrad", "Europe/Samara", "Asia/Yekaterinburg", "Asia/Omsk", "Asia/Krasnoyarsk", "Asia/Novosibirsk", "Asia/Vladivostok", "Europe/London", "Europe/Berlin", "America/New_York", "America/Los_Angeles", "Asia/Tokyo", "UTC"];
const BROWSER_TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Moscow"; } catch { return "Europe/Moscow"; } })();
const zones = COMMON_ZONES.includes(BROWSER_TZ) ? COMMON_ZONES : [BROWSER_TZ, ...COMMON_ZONES];
const statusName: Record<string, string> = { scheduled: "Запланировано", completed: "Завершено", cancelled: "Отменено" };
const statusTone: Record<string, BadgeTone> = { scheduled: "info", completed: "success", cancelled: "neutral" };
function errorText(cause: unknown, fallback: string): string { return cause instanceof ApiError ? cloudErrorMessage(cause, fallback) : fallback; }
function when(value: string, timezone: string, withDate = false): string {
  try {
    return new Intl.DateTimeFormat("ru-RU", { timeZone: timezone, ...(withDate ? { day: "numeric", month: "short" } : {}), hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value));
  } catch { return new Date(value).toLocaleString("ru-RU"); }
}
const fullDate = (value: string) => {
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  try { return new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d))); } catch { return value; }
};
function Header({ eyebrow, title, lead, actions }: { eyebrow: string; title: string; lead: string; actions?: ReactNode }) {
  return <div className="tf-page-head tf-analytics-head"><div><p className="tf-page-eyebrow">{eyebrow}</p><h1 className="tf-page-title">{title}</h1><p className="tf-page-lead">{lead}</p></div>{actions ? <div className="tf-page-actions">{actions}</div> : null}</div>;
}
function LessonList({ lessons, timezone, emptyText }: { lessons: CloudOverviewLesson[]; timezone: string; emptyText: string }) {
  if (!lessons.length) return <StateMessage title="Занятий нет" description={emptyText} />;
  return <ul className="tf-overview-lessons">{lessons.map((item) => <li key={item.id} className="tf-overview-lesson"><time dateTime={item.startsAt}>{when(item.startsAt, timezone)}</time><div><strong>{item.title}</strong><small>{item.participants.map((p) => p.studentName).join(", ")} · {item.durationMin} мин</small></div><Badge tone={statusTone[item.status]}>{statusName[item.status]}</Badge></li>)}</ul>;
}

export function CloudOverviewWorkspace() {
  const [overview, setOverview] = useState<CloudOverview | null>(null);
  const [tz, setTz] = useState(BROWSER_TZ);
  const [loading, setLoading] = useState(true); const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null); const [stale, setStale] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const seq = useRef(0);
  const load = useCallback(async (silent = false) => {
    const current = ++seq.current; if (silent) setRefreshing(true); else setLoading(true);
    try {
      const result = await cloudApi.getOverview(tz);
      if (current !== seq.current) return;
      setOverview(result.overview); setError(null); setStale(false); setUpdatedAt(new Date());
    } catch (cause) {
      if (current !== seq.current) return;
      setError(errorText(cause, "Не удалось загрузить сводку. Проверьте соединение и повторите."));
      setStale(true);
    } finally { if (current === seq.current) { setLoading(false); setRefreshing(false); } }
  }, [tz]);
  useEffect(() => { void load(); return () => { seq.current += 1; }; }, [load]);
  return <div className="tf-analytics tf-overview">
    <Header eyebrow="Сводка" title="Обзор занятий и оплат" lead="Сегодняшний день и ближайшие семь дней — из серверного расписания и денежной книги PostgreSQL."
      actions={<Button variant="secondary" onClick={() => void load(true)} disabled={refreshing}>{refreshing ? "Обновляю…" : "Обновить сводку"}</Button>} />
    <div className="tf-analytics-filterbar"><label htmlFor="overview-tz">Часовой пояс сводки</label><select id="overview-tz" className="tf-input" value={tz} onChange={(event) => setTz(event.target.value)} disabled={loading || refreshing}>{zones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}</select></div>
    {error ? <Alert tone={stale && overview ? "warning" : "danger"} title={stale && overview ? "Показаны прежние данные" : "Сводка не загружена"}>{error}{stale && overview ? " Последние подтверждённые данные сохранены на экране." : ""}</Alert> : null}
    {loading && !overview ? <div className="tf-analytics-state"><span role="status" aria-label="Загружаю сводку"><Spinner /></span><span>Загружаю сводку…</span></div> : null}
    {overview ? <>
      <p className="tf-analytics-freshness" role="status">{updatedAt ? `Обновлено ${when(updatedAt.toISOString(), tz)}` : "Данные сервера"} · {overview.timezone}</p>
      <div className="tf-analytics-totals tf-overview-totals">
        <div><span>Занятий сегодня</span><strong>{overview.metrics.lessonsToday}</strong><small>{overview.metrics.completedToday} завершено · {overview.metrics.scheduledToday} впереди</small></div>
        <div><span>Запланировано на 7 дней</span><strong>{overview.metrics.scheduledNext7Days}</strong><small>по расписанию на сервере</small></div>
        <div><span>Активных учеников</span><strong>{overview.metrics.activeStudents}</strong><small>доступных преподавателю</small></div>
        <div className="is-debt"><span>Остаток долга</span><strong>{money(overview.metrics.outstanding)}</strong><small>по всем начислениям книги</small></div>
        <div><span>Учтено оплат</span><strong>{money(overview.metrics.paid)}</strong><small>за вычетом бухгалтерских корректировок</small></div>
        <div><span>Доход сегодня</span><strong>{money(overview.metrics.todayIncome)}</strong><small>{plural(overview.metrics.todayIncomePayments, "платёж", "платежа", "платежей")} с учётом даты paid_at</small></div>
      </div>
      <p className="tf-analytics-note">{overview.accountingBasis}</p>
      <div className="tf-overview-columns">
        <Card><div className="tf-analytics-cardhead"><h2 className="tf-section-title">Сегодня</h2><span>{fullDate(overview.today.date)}</span></div><LessonList lessons={overview.today.lessons} timezone={overview.timezone} emptyText="На сегодня занятий не запланировано." /><p className="tf-analytics-more"><Link to="/app/teacher/schedule">Открыть расписание →</Link></p></Card>
        <Card><div className="tf-analytics-cardhead"><h2 className="tf-section-title">Ближайшие 7 дней</h2><span>запланированные</span></div><LessonList lessons={overview.next7Days.lessons} timezone={overview.timezone} emptyText="На ближайшую неделю запланированных занятий нет." /><p className="tf-analytics-more"><Link to="/app/teacher/schedule">Управлять занятиями →</Link></p></Card>
      </div>
    </> : null}
  </div>;
}

const GRANULARITIES: Array<{ value: CloudGranularity; label: string }> = [{ value: "day", label: "По дням" }, { value: "week", label: "По неделям" }, { value: "month", label: "По месяцам" }];
function Bar({ bucket, max }: { bucket: CloudAnalyticsBucket; max: number }) {
  const width = max > 0 ? Math.max(1, Math.round((bucket.amountKopecks / max) * 100)) : 0;
  return <li className="tf-analytics-bar" data-bucket={bucket.bucketKey}><span className="tf-analytics-bar__label">{bucket.label}</span><span className="tf-analytics-bar__track" aria-hidden="true"><i style={{ width: `${width}%` }} /></span><span className="tf-analytics-bar__value">{money(bucket.amount)}<small>{plural(bucket.paymentsCount, "платёж", "платежа", "платежей")}</small></span></li>;
}
export function CloudAnalyticsWorkspace() {
  const today = useMemo(() => new Date(), []);
  const [from, setFrom] = useState(`${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`);
  const [to, setTo] = useState(localDate(today));
  const [granularity, setGranularity] = useState<CloudGranularity>("day");
  const [tz, setTz] = useState(BROWSER_TZ);
  const [studentId, setStudentId] = useState("");
  const [students, setStudents] = useState<CloudStudent[]>([]);
  const [applied, setApplied] = useState({ from, to, granularity, tz, studentId });
  const [data, setData] = useState<CloudAnalytics | null>(null);
  const [loading, setLoading] = useState(true); const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null); const [inputError, setInputError] = useState<string | null>(null); const [stale, setStale] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async (silent = false) => {
    const current = ++seq.current; if (silent) setRefreshing(true); else setLoading(true);
    try { const result = await cloudApi.getAnalytics({ from: applied.from, to: applied.to, granularity: applied.granularity, timezone: applied.tz, studentIds: applied.studentId ? [applied.studentId] : [] }); if (current !== seq.current) return; setData(result.analytics); setError(null); setStale(false); }
    catch (cause) { if (current !== seq.current) return; setError(errorText(cause, "Не удалось загрузить аналитику. Проверьте соединение и повторите.")); setStale(true); }
    finally { if (current === seq.current) { setLoading(false); setRefreshing(false); } }
  }, [applied]);
  useEffect(() => { void load(); return () => { seq.current += 1; }; }, [load]);
  useEffect(() => { let alive = true; void cloudApi.listStudents().then((result) => { if (alive) setStudents(result.items); }).catch(() => undefined); return () => { alive = false; }; }, []);
  function apply(event: FormEvent) { event.preventDefault(); if (!from || !to) { setInputError("Укажите обе даты периода."); return; } if (from > to) { setInputError("Дата начала не может быть позже даты окончания."); return; } setInputError(null); setApplied({ from, to, granularity, tz, studentId }); }
  const max = data ? Math.max(0, ...data.timeline.map((b) => b.amountKopecks)) : 0;
  const hasPayments = Boolean(data && data.summary.paymentsCount > 0);
  return <div className="tf-analytics">
    <Header eyebrow="Аналитика" title="Оплаты по периодам" lead="Учтённые оплаты в рублях: постоянные суммы платежей, распределения и бухгалтерские корректировки. Без игровых монет и XP."
      actions={<Button variant="secondary" onClick={() => void load(true)} disabled={refreshing || loading}>{refreshing ? "Обновляю…" : "Обновить расчёт"}</Button>} />
    <Card><form className="tf-analytics-form" onSubmit={apply} noValidate>
      <div className="tf-analytics-form__grid">
        <div className="tf-field"><label htmlFor="analytics-from">Начало периода</label><input id="analytics-from" className="tf-input" type="date" value={from} onChange={(event) => setFrom(event.target.value)} disabled={loading && !data} /></div>
        <div className="tf-field"><label htmlFor="analytics-to">Конец периода</label><input id="analytics-to" className="tf-input" type="date" value={to} onChange={(event) => setTo(event.target.value)} disabled={loading && !data} /></div>
        <div className="tf-field"><label htmlFor="analytics-granularity">Группировка</label><select id="analytics-granularity" className="tf-input" value={granularity} onChange={(event) => setGranularity(event.target.value as CloudGranularity)} disabled={loading && !data}>{GRANULARITIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></div>
        <div className="tf-field"><label htmlFor="analytics-tz">Часовой пояс</label><select id="analytics-tz" className="tf-input" value={tz} onChange={(event) => setTz(event.target.value)} disabled={loading && !data}>{zones.map((zone) => <option key={zone} value={zone}>{zone}</option>)}</select></div>
        <div className="tf-field"><label htmlFor="analytics-student">Ученик</label><select id="analytics-student" className="tf-input" value={studentId} onChange={(event) => setStudentId(event.target.value)} disabled={loading && !data}><option value="">Все ученики</option>{students.map((student) => <option key={student.id} value={student.id}>{student.name}</option>)}</select></div>
      </div>
      {inputError ? <p className="tf-analytics-inputerror" role="alert">{inputError}</p> : null}
      <div className="tf-analytics-form__actions"><Button type="submit" disabled={loading && !data}>Построить отчёт</Button><button type="button" className="tf-btn tf-btn--ghost tf-btn--sm" onClick={() => { const f = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`; setFrom(f); setTo(localDate(today)); setGranularity("day"); setStudentId(""); setInputError(null); setApplied({ from: f, to: localDate(today), granularity: "day", tz, studentId: "" }); }} disabled={loading && !data}>Текущий месяц по дням</button><small>Дата оплаты учитывается по выбранному поясу; границы включительно.</small></div>
    </form></Card>
    {error ? <Alert tone={stale && data ? "warning" : "danger"} title={stale && data ? "Показаны прежние данные" : "Отчёт не построен"}>{error}{stale && data ? " Прежний расчёт сохранён на экране; параметры применены не были." : ""}</Alert> : null}
    {loading && !data ? <div className="tf-analytics-state"><span role="status" aria-label="Загружаю аналитику"><Spinner /></span><span>Загружаю аналитику…</span></div> : null}
    {data ? <>
      <p className="tf-analytics-freshness" role="status">{fullDate(data.filters.dateFrom)} — {fullDate(data.filters.dateTo)} · {data.timezone} · {GRANULARITIES.find((item) => item.value === data.filters.granularity)?.label.toLowerCase()}</p>
      <div className="tf-analytics-totals">
        <div><span>Учтённый доход</span><strong data-testid="analytics-total">{money(data.summary.totalIncome)}</strong><small>платежи за вычетом корректировок</small></div>
        <div><span>Оплат в периоде</span><strong data-testid="analytics-count">{data.summary.paymentsCount}</strong><small>по дате зачисления paid_at</small></div>
        <div><span>Средний платёж</span><strong data-testid="analytics-average">{money(data.summary.averagePayment)}</strong><small>учтённый доход ÷ число оплат</small></div>
        <div><span>Ведущий ученик</span><strong data-testid="analytics-top">{data.summary.topStudent?.studentName ?? "—"}</strong><small>{data.summary.topStudent ? money(data.summary.topStudent.amount) : "нет оплат за период"}</small></div>
      </div>
      <p className="tf-analytics-note">{data.accountingBasis}</p>
      {hasPayments ? <>
        <div className="tf-analytics-columns">
          <Card><div className="tf-analytics-cardhead"><h2 className="tf-section-title">Динамика оплат</h2><span>{money(data.summary.totalIncome)}</span></div><ol className="tf-analytics-bars">{data.timeline.map((bucket) => <Bar key={bucket.bucketKey} bucket={bucket} max={max} />)}</ol></Card>
          <Card><div className="tf-analytics-cardhead"><h2 className="tf-section-title">Оплаты по ученикам</h2><span>{plural(data.incomeByStudent.length, "ученик", "ученика", "учеников")}</span></div>
            <div className="tf-analytics-tablewrap"><table className="tf-analytics-table"><thead><tr><th scope="col">Ученик</th><th scope="col">Оплат</th><th scope="col">Учтённый доход</th></tr></thead><tbody>{data.incomeByStudent.map((item) => <tr key={item.studentId} className="tf-analytics-student-row"><th scope="row">{item.studentName}</th><td>{item.paymentsCount}</td><td>{money(item.amount)}</td></tr>)}</tbody></table></div>
          </Card>
        </div>
      </> : <Card><StateMessage title="Оплат за выбранный период нет" description="Выберите другой период, часовой пояс или ученика. Пустые дни и недели остаются на графике с нулевыми значениями, когда оплаты есть в других корзинах." /></Card>}
    </> : null}
  </div>;
}
export function CloudOverviewTeacherPage() { return <CloudGate role="teacher"><CloudOverviewWorkspace /></CloudGate>; }
export function CloudAnalyticsTeacherPage() { return <CloudGate role="teacher"><CloudAnalyticsWorkspace /></CloudGate>; }
