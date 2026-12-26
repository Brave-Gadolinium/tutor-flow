import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { db } from "../../shared/db/appDb";
import type {
  IncomeTimelinePoint,
  StudentIncomePoint,
} from "../../entities/analytics/model";
import {
  buildIncomeByStudent,
  buildIncomeSummary,
  buildIncomeTimeline,
  getDefaultAnalyticsFilters,
} from "../../shared/services/analyticsService";
import { formatCompactCurrency, formatCurrency } from "../../shared/lib/currency";
import { EmptyState, PanelCard, SurfaceCard } from "../../shared/ui/components";

function ChartTooltipShell({ children }: { children: ReactNode }) {
  return <div className="chart-tooltip">{children}</div>;
}

function TimelineTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: IncomeTimelinePoint }>;
}) {
  if (!active || !payload?.length) {
    return null;
  }

  const point = payload[0].payload;

  return (
    <ChartTooltipShell>
      <strong>{point.label}</strong>
      <div className="chart-tooltip-copy">{formatCurrency(point.amount)}</div>
      <div className="chart-tooltip-copy">Оплат: {point.paymentsCount}</div>
    </ChartTooltipShell>
  );
}

function StudentTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: StudentIncomePoint }>;
}) {
  if (!active || !payload?.length) {
    return null;
  }

  const point = payload[0].payload;

  return (
    <ChartTooltipShell>
      <strong>{point.studentName}</strong>
      <div className="chart-tooltip-copy">{formatCurrency(point.amount)}</div>
      <div className="chart-tooltip-copy">Оплат: {point.paymentsCount}</div>
    </ChartTooltipShell>
  );
}

function ChartFrame({
  height,
  render,
}: {
  height: number;
  render: (width: number) => ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    const updateSize = () => setWidth(container.clientWidth);
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={containerRef} className="chart-container" style={{ height }}>
      {width > 0 ? render(width) : <span className="sr-only">График загружается</span>}
    </div>
  );
}

export function AnalyticsPage() {
  const students = useLiveQuery(() => db.students.toArray(), []);
  const payments = useLiveQuery(() => db.payments.toArray(), []);
  const [filters, setFilters] = useState(() => getDefaultAnalyticsFilters());

  const studentList = students ?? [];
  const paymentList = payments ?? [];

  const timeline = useMemo(
    () => buildIncomeTimeline(paymentList, studentList, filters),
    [filters, paymentList, studentList],
  );
  const incomeByStudent = useMemo(
    () => buildIncomeByStudent(paymentList, studentList, filters),
    [filters, paymentList, studentList],
  );
  const summary = useMemo(
    () => buildIncomeSummary(paymentList, studentList, filters),
    [filters, paymentList, studentList],
  );

  const hasFilteredPayments = summary.paymentsCount > 0;
  const isAllStudentsSelected = filters.studentIds.length === 0;
  const studentChartHeight = Math.max(260, incomeByStudent.length * 58);

  function updateDate(field: "dateFrom" | "dateTo", value: string) {
    setFilters((current) => {
      if (field === "dateFrom") {
        return {
          ...current,
          dateFrom: value,
          dateTo: value > current.dateTo ? value : current.dateTo,
        };
      }

      return {
        ...current,
        dateFrom: value < current.dateFrom ? value : current.dateFrom,
        dateTo: value,
      };
    });
  }

  function updateGranularity(granularity: "day" | "week" | "month") {
    setFilters((current) => ({
      ...current,
      granularity,
    }));
  }

  function toggleStudent(studentId: string) {
    setFilters((current) => {
      if (current.studentIds.length === 0) {
        return {
          ...current,
          studentIds: [studentId],
        };
      }

      if (current.studentIds.includes(studentId)) {
        const nextIds = current.studentIds.filter((id) => id !== studentId);
        return {
          ...current,
          studentIds: nextIds,
        };
      }

      return {
        ...current,
        studentIds: [...current.studentIds, studentId],
      };
    });
  }

  function resetFilters() {
    setFilters(getDefaultAnalyticsFilters());
  }

  return (
    <div className="grid-cards">
      <PanelCard className="analytics-filter-panel">
        <div className="section-header">
          <div>
            <h3 className="section-title">Фильтры дохода</h3>
            <p className="section-copy">
              Смотрите реальные поступления по периоду, ученикам и уровню группировки.
            </p>
          </div>
          <div className="button-row">
            <button type="button" className="ghost-button" onClick={resetFilters}>
              Сбросить фильтры
            </button>
          </div>
        </div>

        <div className="analytics-filter-grid">
          <div className="field">
            <label htmlFor="analytics-date-from">Период с</label>
            <input
              id="analytics-date-from"
              className="input"
              type="date"
              value={filters.dateFrom}
              onChange={(event) => updateDate("dateFrom", event.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="analytics-date-to">Период по</label>
            <input
              id="analytics-date-to"
              className="input"
              type="date"
              value={filters.dateTo}
              onChange={(event) => updateDate("dateTo", event.target.value)}
            />
          </div>

          <div className="field analytics-segmented-field">
            <label>Группировка</label>
            <div className="segmented" role="tablist" aria-label="Группировка дохода">
              {(
                [
                  { value: "day", label: "День" },
                  { value: "week", label: "Неделя" },
                  { value: "month", label: "Месяц" },
                ] as const
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`segmented-button${
                    filters.granularity === option.value ? " active" : ""
                  }`}
                  onClick={() => updateGranularity(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>Выбор учеников</label>
            <div className="cluster">
              <span className="tag">
                {isAllStudentsSelected
                  ? "Все ученики"
                  : `Выбрано: ${filters.studentIds.length}`}
              </span>
              <span className="tag">{summary.paymentsCount} оплат в периоде</span>
            </div>
          </div>
        </div>

        <div className="filter-chip-group">
          <button
            type="button"
            className={`filter-chip${isAllStudentsSelected ? " active" : ""}`}
            onClick={() =>
              setFilters((current) => ({
                ...current,
                studentIds: [],
              }))
            }
          >
            Все ученики
          </button>

          {studentList.map((student) => {
            const isSelected =
              isAllStudentsSelected || filters.studentIds.includes(student.id);

            return (
              <button
                key={student.id}
                type="button"
                className={`filter-chip${isSelected ? " active" : ""}`}
                onClick={() => toggleStudent(student.id)}
              >
                {student.name}
              </button>
            );
          })}
        </div>
      </PanelCard>

      {!hasFilteredPayments ? (
        <PanelCard>
          <EmptyState
            title="За выбранный период оплат не найдено"
            description="Измените диапазон дат или выбор учеников, чтобы увидеть динамику дохода."
            action={
              <button type="button" className="button" onClick={resetFilters}>
                Вернуть значения по умолчанию
              </button>
            }
          />
        </PanelCard>
      ) : (
        <>
          <div className="grid-cards cols-4">
            <div className="metric-card">
              <span className="muted-label">Доход за период</span>
              <p className="metric-value">{formatCurrency(summary.totalIncome)}</p>
            </div>
            <div className="metric-card">
              <span className="muted-label">Платежей за период</span>
              <p className="metric-value">{summary.paymentsCount}</p>
            </div>
            <div className="metric-card">
              <span className="muted-label">Средний платеж</span>
              <p className="metric-value">{formatCurrency(summary.averagePayment)}</p>
            </div>
            <div className="metric-card">
              <span className="muted-label">Топ-ученик</span>
              <p className="metric-value metric-value-small">
                {summary.topStudent?.studentName ?? "Нет данных"}
              </p>
              <p className="metric-note">
                {summary.topStudent ? formatCurrency(summary.topStudent.amount) : "0 ₽"}
              </p>
            </div>
          </div>

          <div className="grid-cards cols-2">
            <SurfaceCard className="chart-card">
              <div className="section-header">
                <div>
                  <h3 className="section-title">Доход по времени</h3>
                  <p className="section-copy">
                    Реальные оплаты, сгруппированные по выбранному масштабу.
                  </p>
                </div>
              </div>
              <ChartFrame
                height={320}
                render={(width) => (
                  <BarChart width={width} height={320} data={timeline} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                    <CartesianGrid stroke="rgba(17, 35, 53, 0.08)" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: "#5a6b7b", fontSize: 12 }}
                    />
                    <YAxis
                      tickFormatter={formatCompactCurrency}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: "#5a6b7b", fontSize: 12 }}
                      width={64}
                    />
                    <Tooltip content={<TimelineTooltip />} cursor={{ fill: "rgba(31, 138, 112, 0.08)" }} />
                    <Bar
                      dataKey="amount"
                      name="Доход"
                      fill="#1f8a70"
                      radius={[12, 12, 0, 0]}
                      maxBarSize={48}
                    />
                  </BarChart>
                )}
              />
            </SurfaceCard>

            <SurfaceCard className="chart-card">
              <div className="section-header">
                <div>
                  <h3 className="section-title">Доход по ученикам</h3>
                  <p className="section-copy">
                    Кто приносит наибольшую выручку в рамках текущего фильтра.
                  </p>
                </div>
              </div>
              <ChartFrame
                height={studentChartHeight}
                render={(width) => (
                  <BarChart
                    width={width}
                    height={studentChartHeight}
                    data={incomeByStudent}
                    layout="vertical"
                    margin={{ top: 8, right: 20, left: 18, bottom: 4 }}
                  >
                    <CartesianGrid stroke="rgba(17, 35, 53, 0.08)" horizontal={false} />
                    <XAxis
                      type="number"
                      tickFormatter={formatCompactCurrency}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: "#5a6b7b", fontSize: 12 }}
                    />
                    <YAxis
                      type="category"
                      dataKey="studentName"
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: "#112335", fontSize: 12 }}
                      width={110}
                    />
                    <Tooltip content={<StudentTooltip />} cursor={{ fill: "rgba(241, 168, 72, 0.08)" }} />
                    <Bar
                      dataKey="amount"
                      name="Доход"
                      fill="#f1a848"
                      radius={[0, 12, 12, 0]}
                      maxBarSize={32}
                    />
                  </BarChart>
                )}
              />
            </SurfaceCard>
          </div>
        </>
      )}
    </div>
  );
}
