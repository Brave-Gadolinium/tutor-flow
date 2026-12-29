import { isAfter, parseISO } from "date-fns";
import { useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Link, useParams } from "react-router-dom";
import { db } from "../../shared/db/appDb";
import { formatCurrency } from "../../shared/lib/currency";
import { formatDateTime } from "../../shared/lib/date";
import { getStudentChargeForLesson } from "../../shared/lib/lessonPresentation";
import {
  closeStudentDebt,
  getStudentDebtFromOverrides,
  getStudentPaidTotal,
  getStudentPaymentHistory,
} from "../../shared/services/billingService";
import { getStudentOccurrences } from "../../shared/services/scheduleService";
import { EmptyState, PanelCard, StatusTag } from "../../shared/ui/components";
import { useUiStore } from "../../app/stores/uiStore";
import { defaultSettings } from "../../entities/settings/model";
import { isRewriteShellEnabled } from "../../app/config/rewriteFlags";
import { StudentDirectoryCardPage } from "../../modules/students/ui/StudentDirectoryPages";

export function StudentDetailPage() {
  return isRewriteShellEnabled() ? <StudentDirectoryCardPage /> : <LegacyStudentDetailPage />;
}

function LegacyStudentDetailPage() {
  const { studentId } = useParams();
  const student = useLiveQuery(
    async () => (studentId ? await db.students.get(studentId) : undefined),
    [studentId],
  );
  const overrides = useLiveQuery(() => db.lessonOverrides.toArray(), []);
  const payments = useLiveQuery(() => db.payments.toArray(), []);
  const settings = useLiveQuery(() => db.settings.get("app"), []);
  const lessons = useLiveQuery(
    () => (studentId ? getStudentOccurrences(studentId) : Promise.resolve([])),
    [studentId],
  );
  const openStudentModal = useUiStore((state) => state.openStudentModal);
  const openLessonModal = useUiStore((state) => state.openLessonModal);
  const openOccurrenceModal = useUiStore((state) => state.openOccurrenceModal);

  const resolvedSettings = settings ?? defaultSettings;
  const debt = studentId ? getStudentDebtFromOverrides(studentId, overrides ?? []) : 0;
  const paidTotal = studentId ? getStudentPaidTotal(studentId, payments ?? []) : 0;
  const sortedLessons = useMemo(
    () => [...(lessons ?? [])].sort((left, right) => right.startsAt.localeCompare(left.startsAt)),
    [lessons],
  );
  const paymentHistory = useMemo(
    () => (studentId ? getStudentPaymentHistory(studentId, payments ?? [], overrides ?? []) : []),
    [overrides, payments, studentId],
  );
  const nextLessons = sortedLessons.filter(
    (lesson) => lesson.status === "scheduled" && isAfter(parseISO(lesson.startsAt), new Date()),
  );

  if (!student) {
    return (
      <PanelCard>
        <EmptyState
          title="Ученик не найден"
          description="Возможно, запись была удалена или ссылка устарела."
        />
      </PanelCard>
    );
  }

  return (
    <div className="grid-cards">
      <PanelCard>
        <div className="section-header">
          <div>
            <div className="cluster">
              <h3 className="section-title">{student.name}</h3>
              {student.isActive ? <span className="tag success">Активен</span> : <span className="tag">Пауза</span>}
            </div>
            <p className="section-copy">{student.contacts || "Контакты не заполнены"}</p>
          </div>
          <div className="button-row">
            <Link className="ghost-button" to={`/teacher/students/${student.id}/learning`}>
              Обучение
            </Link>
            <button type="button" className="ghost-button" onClick={() => openStudentModal(student.id)}>
              Редактировать
            </button>
            <button
              type="button"
              className="ghost-button"
              onClick={() =>
                openLessonModal({
                  defaultKind: "one-off",
                  presetParticipantIds: [student.id],
                })
              }
            >
              Добавить урок
            </button>
            <button
              type="button"
              className="button"
              onClick={() => void closeStudentDebt(student.id)}
            >
              Закрыть весь долг
            </button>
          </div>
        </div>

        <div className="grid-cards cols-4">
          <div className="metric-card">
            <span className="muted-label">Ставка за час</span>
            <p className="metric-value">{formatCurrency(student.defaultHourlyRate)}</p>
          </div>
          <div className="metric-card">
            <span className="muted-label">Текущий долг</span>
            <p className="metric-value">{formatCurrency(debt)}</p>
          </div>
          <div className="metric-card">
            <span className="muted-label">Заплатил всего</span>
            <p className="metric-value">{formatCurrency(paidTotal)}</p>
          </div>
          <div className="metric-card">
            <span className="muted-label">Ближайших уроков</span>
            <p className="metric-value">{nextLessons.length}</p>
          </div>
        </div>

        {student.notes ? (
          <>
            <div className="divider" />
            <div>
              <span className="muted-label">Заметки</span>
              <p className="list-copy">{student.notes}</p>
            </div>
          </>
        ) : null}
      </PanelCard>

      <PanelCard>
        <div className="section-header">
          <div>
            <h3 className="section-title">История уроков</h3>
            <p className="section-copy">
              Здесь видно, сколько стоит каждый урок, оплачен ли он и когда проходит.
            </p>
          </div>
        </div>

        {sortedLessons.length ? (
          <div className="stack-list">
            {sortedLessons.map((lesson) => {
              const charge = getStudentChargeForLesson(student.id, lesson);
              return (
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
                      {lesson.status === "completed" && !lesson.isRegisteredInSelfEmployment ? (
                        <span className="tag warning">Не внесен в Самозанятость</span>
                      ) : null}
                      {charge?.isPaid ? <span className="tag success">Оплачен</span> : null}
                    </div>
                    <p className="list-copy">
                      {formatDateTime(lesson.startsAt, resolvedSettings.timeFormat)}
                    </p>
                    {lesson.notes ? <p className="list-copy">{lesson.notes}</p> : null}
                  </div>
                  <div className="cluster">
                    <span className="tag">{lesson.durationMin} мин</span>
                    <span className="tag warning">{formatCurrency(charge?.finalPrice ?? 0)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="У этого ученика пока нет уроков"
            description="Добавьте разовый урок или включите ученика в регулярную серию."
          />
        )}
      </PanelCard>

      <PanelCard>
        <div className="section-header">
          <div>
            <h3 className="section-title">История оплат</h3>
            <p className="section-copy">
              Все полученные оплаты этого ученика с привязкой к урокам.
            </p>
          </div>
        </div>

        {paymentHistory.length ? (
          <div className="stack-list">
            {paymentHistory.map((item) => (
              <div key={item.payment.id} className="list-row">
                <div>
                  <div className="cluster">
                    <h4 className="list-title">{item.lessonTitle}</h4>
                    <span className="tag success">Оплата</span>
                  </div>
                  <p className="list-copy">
                    {formatDateTime(item.payment.paidAt, resolvedSettings.timeFormat)}
                  </p>
                  {item.lessonStartsAt ? (
                    <p className="list-copy">
                      Урок: {formatDateTime(item.lessonStartsAt, resolvedSettings.timeFormat)}
                    </p>
                  ) : null}
                </div>
                <div className="cluster">
                  <span className="tag success">{formatCurrency(item.payment.amount)}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            title="История оплат пока пуста"
            description="Оплаты появятся здесь, когда вы отметите уроки оплаченными или закроете долг."
          />
        )}
      </PanelCard>
    </div>
  );
}
