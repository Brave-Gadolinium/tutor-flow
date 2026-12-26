import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { addDays, endOfDay, format, isToday, isTomorrow, parseISO, startOfDay } from "date-fns";
import { Link } from "react-router-dom";
import { db } from "../../shared/db/appDb";
import {
  getCalendarEventsForRange,
  getLessonOverrideForOccurrence,
  saveOccurrenceOverride,
} from "../../shared/services/scheduleService";
import { setLessonAttendance } from "../../shared/services/attendanceService";
import { getAchievementStates } from "../../shared/services/achievementService";
import { getStudentLearningSummary } from "../../shared/services/learningService";
import { useGameStudent } from "../../shared/ui/useGameStudent";
import { useUiStore } from "../../app/stores/uiStore";
import { GameIcon } from "../../shared/ui/GameIcon";
import { formatLongDate, xpViewModel } from "../../shared/lib/gameFormat";
import type { LessonOccurrence, LessonOverride } from "../../entities/lesson/model";
import { LessonCompletionModal } from "./LessonCompletionModal";

const ACHIEVEMENT_IMAGES: Record<string, string> = {
  first_lesson: "/game/ach-book.png",
  five_lessons: "/game/ach-fire.png",
  first_boss: "/game/ach-dragon.png",
  level_5: "/game/ach-shield.png",
  first_homework: "/game/ach-book.png",
  homework_streak_3: "/game/ach-fire.png",
  boss_without_hints: "/game/ach-dragon.png",
};

export function LessonsPage() {
  const [day, setDay] = useState(() => startOfDay(new Date()));
  const [modalTarget, setModalTarget] = useState<{ lesson: LessonOverride; studentId: string } | null>(null);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const pushRewardToast = useUiStore((state) => state.pushRewardToast);
  const learningRole = useUiStore((state) => state.learningRole);
  const isStudentView = learningRole === "student";
  const { selectedId, profile } = useGameStudent();

  const dayKey = format(day, "yyyy-MM-dd");
  const dayLabel = isToday(day) ? "Сегодня" : isTomorrow(day) ? "Завтра" : formatLongDate(day);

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
  const achievements = useLiveQuery(
    () => (selectedId ? getAchievementStates(selectedId) : Promise.resolve([])),
    [selectedId],
  );
  const eventsLoading = events === undefined;

  const studentName = (studentId: string) =>
    students?.find((student) => student.id === studentId)?.name ?? "Ученик";

  const handleCompleteLesson = async (event: LessonOccurrence, studentId: string) => {
    if (isStudentView || completingId) return;
    setCompletingId(event.id);
    try {
      const savedLesson = await saveOccurrenceOverride({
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
      await setLessonAttendance({ lessonOverrideId: savedLesson.id, studentId, status: "present" });
      setModalTarget({ lesson: savedLesson, studentId });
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

  async function openLessonSummary(event: LessonOccurrence, studentId: string) {
    const lesson = await getLessonOverrideForOccurrence(event);
    if (!lesson) {
      pushRewardToast({
        title: "Не удалось открыть итоги урока",
        description: "Запись проведённого урока не найдена в локальной базе.",
        tone: "error",
      });
      return;
    }
    setModalTarget({ lesson, studentId });
  }
  const xp = summary ? xpViewModel(summary.profile.xp) : null;
  const doneCount = (events ?? []).filter((event) => event.status === "completed").length;

  function handleDateChange(value: string) {
    if (!value) return;
    const nextDay = parseISO(`${value}T00:00:00`);
    if (!Number.isNaN(nextDay.getTime())) setDay(startOfDay(nextDay));
  }

  return (
    <div className="lessons-page">
      <header className="lessons-head">
        <h1>Мои уроки</h1>
        <div className="lessons-head__controls">
          <button type="button" className="lessons-arrow" aria-label="Предыдущий день" onClick={() => setDay((value) => addDays(value, -1))}>
            <GameIcon name="arrowLeft" size={21} />
          </button>
          <button type="button" className="lessons-arrow" aria-label="Следующий день" onClick={() => setDay((value) => addDays(value, 1))}>
            <GameIcon name="arrowRight" size={21} />
          </button>
          <label className="lessons-date">
            <span>{dayLabel}</span>
            <input
              className="lessons-date__input"
              type="date"
              value={dayKey}
              aria-label="Выбрать дату уроков"
              onChange={(event) => handleDateChange(event.target.value)}
            />
          </label>
        </div>
      </header>

      <div className="lessons-layout">
        <section className="lessons-day glass">
          <div className="lessons-day__head">
            <h2>{dayLabel}</h2>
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
                      <Link className="lesson-row__view" to={`/students/${studentId}`}>
                        Карточка ученика
                      </Link>
                    )}
                    {!isStudentView && !cancelled ? (
                      completed ? (
                        <button
                          type="button"
                          className="lesson-row__finish ready"
                          onClick={() => void openLessonSummary(event, studentId)}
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
                  {achievements === undefined ? (
                    <span className="lessons-badges__message">Загружаем…</span>
                  ) : achievements.filter((state) => state.studentAchievement).length > 0 ? (
                    achievements
                      .filter((state) => state.studentAchievement)
                      .slice(0, 4)
                      .map((state) => (
                        <span key={state.achievement.id} title={state.achievement.title}>
                          <img
                            src={ACHIEVEMENT_IMAGES[state.achievement.code] ?? "/game/ach-book.png"}
                            alt={state.achievement.title}
                          />
                        </span>
                      ))
                  ) : (
                    <span className="lessons-badges__message">Пока нет открытых достижений</span>
                  )}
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

      {!isStudentView && modalTarget && (
        <LessonCompletionModal
          lesson={modalTarget.lesson}
          studentId={modalTarget.studentId}
          onClose={() => setModalTarget(null)}
        />
      )}
    </div>
  );
}
