import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { addDays, format, startOfDay, endOfDay } from "date-fns";
import { db } from "../../shared/db/appDb";
import { getCalendarEventsForRange, saveOccurrenceOverride } from "../../shared/services/scheduleService";
import { setLessonAttendance } from "../../shared/services/attendanceService";
import { getStudentLearningSummary } from "../../shared/services/learningService";
import { useGameStudent } from "../../shared/ui/useGameStudent";
import { useUiStore } from "../../app/stores/uiStore";
import { GameIcon } from "../../shared/ui/GameIcon";
import { formatLongDate, xpViewModel } from "../../shared/lib/gameFormat";
import type { LessonOccurrence } from "../../entities/lesson/model";
import { LessonCompletionModal } from "./LessonCompletionModal";

const MONTHS_REVIEW = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

export function LessonsPage() {
  const [dayOffset, setDayOffset] = useState(0);
  const [modalTarget, setModalTarget] = useState<{ lessonId: string; studentId: string } | null>(null);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const pushRewardToast = useUiStore((state) => state.pushRewardToast);
  const learningRole = useUiStore((state) => state.learningRole);
  const isStudentView = learningRole === "student";
  const { selectedId, profile, setStudent } = useGameStudent();

  const day = useMemo(() => {
    const date = new Date();
    date.setDate(date.getDate() + dayOffset);
    return date;
  }, [dayOffset]);
  const dayKey = format(day, "yyyy-MM-dd");

  const events = useLiveQuery(async () => {
    const list = await getCalendarEventsForRange({ start: startOfDay(day), end: endOfDay(day) });
    return list.filter(
      (item) =>
        item.participantCharges.length > 0 &&
        (!isStudentView || item.participantCharges.some((charge) => charge.studentId === selectedId)),
    );
  }, [dayKey, isStudentView, selectedId]);
  const students = useLiveQuery(() => db.students.toArray(), []);
  const summary = useLiveQuery(
    () => (selectedId ? getStudentLearningSummary(selectedId) : Promise.resolve(null)),
    [selectedId],
  );
  const eventsLoading = events === undefined;

  const studentName = (studentId: string) =>
    students?.find((student) => student.id === studentId)?.name ?? "Ученик";

  const handleCompleteLesson = async (event: LessonOccurrence, studentId: string) => {
    if (isStudentView || completingId) return;
    setCompletingId(event.id);
    try {
      await saveOccurrenceOverride({
        occurrence: event,
        title: event.title,
        startsAt: event.startsAt,
        durationMin: event.durationMin,
        notes: event.notes,
        status: "completed",
        participantCharges: event.participantCharges,
        learningNodeId: event.learningNodeId ?? null,
        lessonKind: event.lessonKind ?? "regular",
      });
      await setLessonAttendance({ lessonOverrideId: event.id, studentId, status: "present" });
      setModalTarget({ lessonId: event.id, studentId });
    } catch (error) {
      pushRewardToast({
        title: "Не удалось завершить урок",
        description: error instanceof Error ? error.message : "Неизвестная ошибка",
        tone: "error",
      });
    } finally {
      setCompletingId(null);
    }
  };

  const modalEvent = modalTarget ? events?.find((event) => event.id === modalTarget.lessonId) : undefined;
  const xp = summary ? xpViewModel(summary.profile.xp) : null;
  const doneCount = (events ?? []).filter((event) => event.status === "completed").length;

  return (
    <div className="lessons-page">
      <header className="lessons-head">
        <h1>Мои уроки</h1>
        <div className="lessons-head__controls">
          <button type="button" className="lessons-arrow" aria-label="Предыдущий день" onClick={() => setDayOffset((value) => value - 1)}>
            <GameIcon name="arrowLeft" size={21} />
          </button>
          <button type="button" className="lessons-arrow" aria-label="Следующий день" onClick={() => setDayOffset((value) => value + 1)}>
            <GameIcon name="arrowRight" size={21} />
          </button>
          <button type="button" className="lessons-date" onClick={() => setDayOffset(0)}>
            {dayOffset === 0 ? "Сегодня" : dayOffset === 1 ? "Завтра" : format(day, "d MMMM", { locale: undefined }).replace(/[а-я]+/i, (month) => month)}
            {", "}
            {day.getDate()} {MONTHS_REVIEW[day.getMonth()]}
            <GameIcon name="chevronDown" size={18} />
          </button>
        </div>
      </header>

      <div className="lessons-layout">
        <section className="lessons-day glass">
          <div className="lessons-day__head">
            <h2>{dayOffset === 0 ? "Сегодня" : dayOffset === 1 ? "Завтра" : format(day, "d MMMM")}</h2>
            <span>{events?.length ?? 0} {events?.length === 1 ? "урок" : "уроков"} · {doneCount} проведено</span>
          </div>
          <div className="lessons-day__list">
            {events?.map((event) => {
              const studentId =
                event.participantCharges.find((charge) => charge.studentId === selectedId)?.studentId ??
                event.participantCharges[0].studentId;
              const startDate = new Date(event.startsAt);
              const endDate = new Date(startDate.getTime() + event.durationMin * 60_000);
              const completed = event.status === "completed";
              const cancelled = event.status === "cancelled";
              const belongsToSelected = studentId === selectedId;
              return (
                <article
                  key={event.id}
                  className={`lesson-row${completed ? " completed" : ""}${cancelled ? " cancelled" : ""}${belongsToSelected ? " own" : ""}`}
                >
                  <span className={`lesson-row__mark${completed ? " done" : ""}`}>
                    {completed ? <GameIcon name="check" size={16} stroke={3} /> : null}
                  </span>
                  <div className="lesson-row__who">
                    <strong>{studentName(studentId)}</strong>
                    <span>{format(startDate, "HH:mm")} – {format(endDate, "HH:mm")}</span>
                    <small>{event.title}</small>
                  </div>
                  <span className={`lesson-row__status ${completed ? "done" : cancelled ? "cancelled" : "planned"}`}>
                    {completed ? "Завершён" : cancelled ? "Отменён" : "Запланирован"}
                  </span>
                  <div className="lesson-row__actions">
                    {!isStudentView && belongsToSelected && (
                      <button type="button" className="lesson-row__view" onClick={() => setStudent(studentId)}>
                        Мой профиль
                      </button>
                    )}
                    {!isStudentView && !cancelled ? (
                      completed ? (
                        <button
                          type="button"
                          className="lesson-row__finish ready"
                          onClick={() => setModalTarget({ lessonId: event.id, studentId })}
                        >
                          <GameIcon name="gift" size={18} /> Итоги урока
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="lesson-row__finish"
                          disabled={completingId === event.id}
                          onClick={() => handleCompleteLesson(event, studentId)}
                        >
                          <GameIcon name="check" size={18} /> {completingId === event.id ? "Завершаем…" : "Завершить урок"}
                        </button>
                      )
                    ) : cancelled ? (
                      <span className="lesson-row__finish">Действия недоступны</span>
                    ) : null}
                  </div>
                </article>
              );
            })}
            {eventsLoading && (
              <div className="lessons-empty">
                <GameIcon name="calendar" size={40} />
                <strong>Загружаем расписание…</strong>
                <span>Подождите, данные уроков появятся через мгновение.</span>
              </div>
            )}
            {!eventsLoading && events.length === 0 && (
              <div className="lessons-empty">
                <GameIcon name="calendar" size={40} />
                <strong>На этот день уроков нет</strong>
                <span>Выберите другой день или вернитесь к сегодняшнему расписанию.</span>
              </div>
            )}
          </div>
        </section>

        <aside className="lessons-side glass">
          <div className="lessons-side__title">
            <GameIcon name="chart" size={22} />
            <div>
              <h2>Прогресс ученика</h2>
              <strong>{summary?.profile.displayName ?? profile?.displayName ?? "Ученик"}</strong>
            </div>
          </div>
          {summary && xp ? (
            <>
              <div className="lessons-level">
                <span>Уровень {summary.profile.level}</span>
                <div className="neon-progress neon-progress--cyan" role="progressbar" aria-label="Прогресс уровня ученика" aria-valuenow={Math.round(xp.percent)} aria-valuetext={`${Math.round(xp.percent)}%`} aria-valuemin={0} aria-valuemax={100}>
                  <span style={{ width: `${xp.percent}%` }} />
                </div>
                <small>{xp.current.toLocaleString("ru-RU")} / {xp.target.toLocaleString("ru-RU")} XP</small>
              </div>
              <div className="lessons-balance">
                <h3>Баланс</h3>
                <div><img src="/game/coins-sm.png" alt="" /> <b>{summary.profile.coinsBalance.toLocaleString("ru-RU")}</b> <span>монет</span></div>
                <div><span className="xp-gem">XP</span> <b>{summary.profile.xp.toLocaleString("ru-RU")}</b> <span>опыта</span></div>
              </div>
              <div className="lessons-badges">
                <h3>Достижения</h3>
                <div>
                  <span><img src="/game/ach-book.png" alt="Первые шаги" /></span>
                  <span><img src="/game/ach-fire.png" alt="Серия дней" /></span>
                  <span><img src="/game/ach-dragon.png" alt="Победитель босса" /></span>
                  <span><img src="/game/ach-shield.png" alt="Уровень" /></span>
                  <span className="locked"><GameIcon name="lock" size={20} /></span>
                </div>
              </div>
            </>
          ) : (
            <p className="lessons-side__empty">Выберите ученика в списке уроков.</p>
          )}
          <div className="lessons-side__tip">
            <GameIcon name="info" size={18} />
            <p>
              {isStudentView
                ? "Здесь показано ваше расписание. Проведённые занятия и награды за них отмечает преподаватель."
                : "Отметьте урок проведённым, затем выберите размер награды. Монеты и опыт зачислятся мгновенно."}
            </p>
          </div>
        </aside>
      </div>

      {!isStudentView && modalTarget && modalEvent && (
        <LessonCompletionModal
          lesson={modalEvent}
          studentId={modalTarget.studentId}
          onClose={() => setModalTarget(null)}
        />
      )}
    </div>
  );
}
