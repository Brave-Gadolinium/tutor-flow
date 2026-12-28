import { addDays, isAfter, parseISO } from "date-fns";
import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useNavigate } from "react-router-dom";
import { db } from "../../shared/db/appDb";
import { formatCurrency } from "../../shared/lib/currency";
import { formatDebtLabel } from "../../shared/lib/lessonPresentation";
import {
  getStudentDebtFromOverrides,
  getStudentPaidTotal,
} from "../../shared/services/billingService";
import { getCalendarEventsForRange } from "../../shared/services/scheduleService";
import { EmptyState, PanelCard } from "../../shared/ui/components";
import { useUiStore } from "../../app/stores/uiStore";
import { isRewriteShellEnabled } from "../../app/config/rewriteFlags";
import { StudentsDirectoryPage } from "../../modules/students/ui/StudentDirectoryPages";

export function StudentsPage() {
  return isRewriteShellEnabled() ? <StudentsDirectoryPage /> : <LegacyStudentsPage />;
}

function LegacyStudentsPage() {
  const students = useLiveQuery(() => db.students.toArray(), []);
  const overrides = useLiveQuery(() => db.lessonOverrides.toArray(), []);
  const payments = useLiveQuery(() => db.payments.toArray(), []);
  const upcomingLessons = useLiveQuery(
    () =>
      getCalendarEventsForRange({
        start: new Date(),
        end: addDays(new Date(), 30),
      }),
    [],
  );
  const openStudentModal = useUiStore((state) => state.openStudentModal);
  const navigate = useNavigate();
  const [query, setQuery] = useState("");

  const filteredStudents = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return (students ?? []).filter((student) => {
      if (!normalized) {
        return true;
      }

      return (
        student.name.toLowerCase().includes(normalized) ||
        student.contacts.toLowerCase().includes(normalized) ||
        student.notes.toLowerCase().includes(normalized)
      );
    });
  }, [query, students]);

  return (
    <PanelCard>
      <div className="section-header">
        <div>
          <h3 className="section-title">База учеников</h3>
          <p className="section-copy">
            Список учеников с долгами, ставками и количеством ближайших уроков.
          </p>
        </div>
        <div className="button-row">
          <label className="sr-only" htmlFor="students-search">
            Поиск по ученикам
          </label>
          <input
            id="students-search"
            className="input"
            style={{ width: 280 }}
            placeholder="Поиск по имени, контактам, заметкам"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button type="button" className="button" onClick={() => openStudentModal()}>
            Новый ученик
          </button>
        </div>
      </div>

      {filteredStudents.length ? (
        <div className="stack-list">
          {filteredStudents.map((student) => {
            const debt = getStudentDebtFromOverrides(student.id, overrides ?? []);
            const paidTotal = getStudentPaidTotal(student.id, payments ?? []);
            const futureLessons = (upcomingLessons ?? []).filter(
              (lesson) =>
                lesson.participantCharges.some((charge) => charge.studentId === student.id) &&
                isAfter(parseISO(lesson.startsAt), new Date()),
            ).length;

            return (
              <button
                type="button"
                key={student.id}
                className="list-row clickable"
                onClick={() => navigate(`/students/${student.id}`)}
              >
                <div style={{ textAlign: "left" }}>
                  <div className="cluster">
                    <h4 className="list-title">{student.name}</h4>
                    {student.isActive ? <span className="tag success">Активен</span> : <span className="tag">Пауза</span>}
                  </div>
                  <p className="list-copy">{student.contacts || "Контакты пока не заполнены"}</p>
                </div>
                <div className="cluster">
                  <span className="tag">{student.defaultHourlyRate} ₽ / час</span>
                  <span className="tag warning">{formatDebtLabel(debt)}</span>
                  <span className="tag success">{formatCurrency(paidTotal)} оплачено</span>
                  <span className="tag">{futureLessons} впереди</span>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <EmptyState
          title={query ? "Ничего не найдено" : "Список учеников пуст"}
          description={
            query
              ? "Попробуйте другой запрос или очистите поиск."
              : "Добавьте первого ученика, чтобы вести расписание и оплаты."
          }
          action={
            !query ? (
              <button type="button" className="button" onClick={() => openStudentModal()}>
                Добавить ученика
              </button>
            ) : undefined
          }
        />
      )}
    </PanelCard>
  );
}
