import { addDays, isSameDay, parseISO } from "date-fns";
import { useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../../shared/db/appDb";
import { formatCurrency } from "../../shared/lib/currency";
import { formatDateTime, getTodayRange } from "../../shared/lib/date";
import { formatDebtLabel, getParticipantNames } from "../../shared/lib/lessonPresentation";
import {
  getAllPaidTotal,
  getStudentDebtFromOverrides,
} from "../../shared/services/billingService";
import { getCalendarEventsForRange, saveOccurrenceOverride } from "../../shared/services/scheduleService";
import { EmptyState, PanelCard, StatusTag } from "../../shared/ui/components";
import { useUiStore } from "../../app/stores/uiStore";
import { defaultSettings } from "../../entities/settings/model";

export function DashboardPage() {
  const students = useLiveQuery(() => db.students.toArray(), []);
  const settings = useLiveQuery(() => db.settings.get("app"), []);
  const overrides = useLiveQuery(() => db.lessonOverrides.toArray(), []);
  const payments = useLiveQuery(() => db.payments.toArray(), []);
  const upcomingLessons = useLiveQuery(
    () =>
      getCalendarEventsForRange({
        start: getTodayRange().start,
        end: addDays(new Date(), 8),
      }),
    [],
  );
  const openOccurrenceModal = useUiStore((state) => state.openOccurrenceModal);
  const openLessonModal = useUiStore((state) => state.openLessonModal);
  const openStudentModal = useUiStore((state) => state.openStudentModal);

  const resolvedSettings = settings ?? defaultSettings;
  const today = new Date();
  const todayLessons = (upcomingLessons ?? []).filter((lesson) =>
    isSameDay(parseISO(lesson.startsAt), today),
  );

  const totalDebt = useMemo(() => {
    if (!students || !overrides) {
      return 0;
    }

    return students.reduce(
      (sum, student) => sum + getStudentDebtFromOverrides(student.id, overrides),
      0,
    );
  }, [overrides, students]);

  const scheduledThisWeek = (upcomingLessons ?? []).filter((lesson) => lesson.status === "scheduled");
  const activeStudents = (students ?? []).filter((student) => student.isActive);
  const totalPaid = getAllPaidTotal(payments ?? []);

  async function updateStatus(lessonId: string, status: "completed" | "cancelled") {
    const lesson = upcomingLessons?.find((item) => item.id === lessonId);
    if (!lesson) {
      return;
    }

    await saveOccurrenceOverride({
      occurrence: lesson,
      title: lesson.title,
      startsAt: lesson.startsAt,
      durationMin: lesson.durationMin,
      notes: lesson.notes,
      status,
      participantCharges: lesson.participantCharges,
    });
  }

  return (
    <div className="grid-cards">
      <PanelCard>
        <div className="section-header">
          <div>
            <h3 className="section-title">Сводка по дню</h3>
            <p className="section-copy">Главные цифры и быстрые действия на сегодня.</p>
          </div>
          <div className="button-row">
            <button type="button" className="ghost-button" onClick={() => openStudentModal()}>
              Добавить ученика
            </button>
            <button
              type="button"
              className="button"
              onClick={() => openLessonModal({ defaultKind: "one-off" })}
            >
              Добавить урок
            </button>
          </div>
        </div>

        <div className="grid-cards cols-5">
          <div className="metric-card">
            <span className="muted-label">Уроков сегодня</span>
            <p className="metric-value">{todayLessons.length}</p>
          </div>
          <div className="metric-card">
            <span className="muted-label">Запланировано на 7 дней</span>
            <p className="metric-value">{scheduledThisWeek.length}</p>
          </div>
          <div className="metric-card">
            <span className="muted-label">Активных учеников</span>
            <p className="metric-value">{activeStudents.length}</p>
          </div>
          <div className="metric-card">
            <span className="muted-label">Общий долг</span>
            <p className="metric-value">{formatCurrency(totalDebt)}</p>
          </div>
          <div className="metric-card">
            <span className="muted-label">Оплачено всего</span>
            <p className="metric-value">{formatCurrency(totalPaid)}</p>
          </div>
        </div>
      </PanelCard>

      <div className="grid-cards cols-2">
        <PanelCard>
          <div className="section-header">
            <div>
              <h3 className="section-title">Сегодня</h3>
              <p className="section-copy">Занятия текущего дня с быстрыми действиями.</p>
            </div>
          </div>
          {todayLessons.length ? (
            <div className="stack-list">
              {todayLessons.map((lesson) => (
                <div key={lesson.id} className="list-row">
                  <div>
                    <div className="cluster">
                      <h4 className="list-title">{lesson.title}</h4>
                      <StatusTag status={lesson.status} />
                    </div>
                    <p className="list-copy">
                      {formatDateTime(lesson.startsAt, resolvedSettings.timeFormat)} ·{" "}
                      {getParticipantNames(lesson, students ?? []).join(", ")}
                    </p>
                    <p className="list-copy">
                      {formatDebtLabel(
                        lesson.participantCharges.reduce((sum, charge) => sum + charge.finalPrice, 0),
                      )}
                    </p>
                  </div>
                  <div className="button-row">
                    <button
                      type="button"
                      className="ghost-button"
                      onClick={() => openOccurrenceModal(lesson)}
                    >
                      Открыть
                    </button>
                    <button
                      type="button"
                      className="ghost-button"
                      onClick={() => void updateStatus(lesson.id, "completed")}
                    >
                      Состоялся
                    </button>
                    <button
                      type="button"
                      className="danger-button"
                      onClick={() => void updateStatus(lesson.id, "cancelled")}
                    >
                      Не состоялся
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              title="Сегодня расписание свободно"
              description="Можно спокойно добрать новые уроки или заняться планированием недели."
              action={
                <button
                  type="button"
                  className="button"
                  onClick={() => openLessonModal({ defaultKind: "one-off" })}
                >
                  Создать урок
                </button>
              }
            />
          )}
        </PanelCard>

        <PanelCard>
          <div className="section-header">
            <div>
              <h3 className="section-title">Ближайшие 7 дней</h3>
              <p className="section-copy">Календарный горизонт для оперативного планирования.</p>
            </div>
          </div>
          {(upcomingLessons ?? []).length ? (
            <div className="stack-list">
              {(upcomingLessons ?? []).slice(0, 8).map((lesson) => (
                <button
                  type="button"
                  key={lesson.id}
                  className="list-row clickable"
                  onClick={() => openOccurrenceModal(lesson)}
                >
                  <div style={{ textAlign: "left" }}>
                    <div className="cluster">
                      <h4 className="list-title">{lesson.title}</h4>
                      <StatusTag status={lesson.status} />
                    </div>
                    <p className="list-copy">
                      {formatDateTime(lesson.startsAt, resolvedSettings.timeFormat)}
                    </p>
                    <p className="list-copy">
                      {getParticipantNames(lesson, students ?? []).join(", ")}
                    </p>
                  </div>
                  <span className="tag">{lesson.durationMin} мин</span>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState
              title="Уроков пока нет"
              description="Добавьте разовый урок или регулярную серию, и они появятся здесь."
            />
          )}
        </PanelCard>
      </div>
    </div>
  );
}
