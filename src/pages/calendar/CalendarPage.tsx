import { addDays, differenceInMinutes } from "date-fns";
import { useMemo, useState } from "react";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin, { type EventResizeDoneArg } from "@fullcalendar/interaction";
import timeGridPlugin from "@fullcalendar/timegrid";
import type {
  DatesSetArg,
  EventClickArg,
  EventDropArg,
  EventInput,
} from "@fullcalendar/core";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../../shared/db/appDb";
import { formatTime } from "../../shared/lib/date";
import { getLessonColor, getParticipantNames } from "../../shared/lib/lessonPresentation";
import { getCalendarEventsForRange, saveOccurrenceOverride } from "../../shared/services/scheduleService";
import { EmptyState, PanelCard } from "../../shared/ui/components";
import { useUiStore } from "../../app/stores/uiStore";
import type { LessonOccurrence } from "../../entities/lesson/model";
import { defaultSettings } from "../../entities/settings/model";

export function CalendarPage() {
  const [range, setRange] = useState({
    start: addDays(new Date(), -7),
    end: addDays(new Date(), 35),
  });
  const [studentFilter, setStudentFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "scheduled" | "completed" | "cancelled">(
    "all",
  );
  const settings = useLiveQuery(() => db.settings.get("app"), []);
  const students = useLiveQuery(() => db.students.toArray(), []);
  const lessons = useLiveQuery(
    () =>
      getCalendarEventsForRange({
        start: range.start,
        end: range.end,
      }),
    [range.end.getTime(), range.start.getTime()],
  );
  const openOccurrenceModal = useUiStore((state) => state.openOccurrenceModal);
  const openLessonModal = useUiStore((state) => state.openLessonModal);
  const pushRewardToast = useUiStore((state) => state.pushRewardToast);

  const resolvedSettings = settings ?? defaultSettings;

  const filteredLessons = useMemo(() => {
    return (lessons ?? []).filter((lesson) => {
      const matchesStudent =
        studentFilter === "all" ||
        lesson.participantCharges.some((charge) => charge.studentId === studentFilter);
      const matchesStatus = statusFilter === "all" || lesson.status === statusFilter;
      return matchesStudent && matchesStatus;
    });
  }, [lessons, statusFilter, studentFilter]);

  const calendarEvents = useMemo<EventInput[]>(
    () =>
      filteredLessons.map((lesson) => ({
        id: lesson.id,
        title: lesson.title,
        start: lesson.startsAt,
        end: new Date(new Date(lesson.startsAt).getTime() + lesson.durationMin * 60_000).toISOString(),
        backgroundColor: getLessonColor(lesson.status),
        borderColor: getLessonColor(lesson.status),
        extendedProps: {
          occurrence: lesson,
          participants: getParticipantNames(lesson, students ?? []),
        },
      })),
    [filteredLessons, students],
  );

  async function persistChange(occurrence: LessonOccurrence, start: Date, end: Date | null) {
    const durationMin = end ? differenceInMinutes(end, start) : occurrence.durationMin;
    await saveOccurrenceOverride({
      occurrence,
      title: occurrence.title,
      startsAt: start.toISOString(),
      durationMin,
      notes: occurrence.notes,
      status: occurrence.status,
      participantCharges: occurrence.participantCharges,
    });
  }

  async function handleDrop(info: EventDropArg) {
    const occurrence = info.event.extendedProps.occurrence as LessonOccurrence;

    try {
      if (!info.event.start) {
        return;
      }

      await persistChange(occurrence, info.event.start, info.event.end);
    } catch (error) {
      info.revert();
      pushRewardToast({
        title: "Не удалось перенести урок",
        description: error instanceof Error ? error.message : "Изменения отменены. Попробуйте ещё раз.",
        tone: "error",
      });
    }
  }

  async function handleResize(info: EventResizeDoneArg) {
    const occurrence = info.event.extendedProps.occurrence as LessonOccurrence;

    try {
      if (!info.event.start) {
        return;
      }

      await persistChange(occurrence, info.event.start, info.event.end);
    } catch (error) {
      info.revert();
      pushRewardToast({
        title: "Не удалось изменить длительность",
        description: error instanceof Error ? error.message : "Изменения отменены. Попробуйте ещё раз.",
        tone: "error",
      });
    }
  }

  function handleEventClick(info: EventClickArg) {
    openOccurrenceModal(info.event.extendedProps.occurrence as LessonOccurrence);
  }

  function handleDatesSet(arg: DatesSetArg) {
    setRange({
      start: arg.start,
      end: arg.end,
    });
  }

  return (
    <PanelCard>
      <div className="section-header">
        <div>
          <h3 className="section-title">Календарь</h3>
          <p className="section-copy">
            Перетаскивайте уроки, фильтруйте по ученику и открывайте карточки занятий.
          </p>
        </div>
        <div className="filters">
          <label className="sr-only" htmlFor="calendar-student-filter">
            Ученик для фильтра
          </label>
          <select
            id="calendar-student-filter"
            className="select"
            style={{ width: 220 }}
            value={studentFilter}
            onChange={(event) => setStudentFilter(event.target.value)}
          >
            <option value="all">Все ученики</option>
            {(students ?? []).map((student) => (
              <option key={student.id} value={student.id}>
                {student.name}
              </option>
            ))}
          </select>

          <label className="sr-only" htmlFor="calendar-status-filter">
            Статус занятия для фильтра
          </label>
          <select
            id="calendar-status-filter"
            className="select"
            style={{ width: 180 }}
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(
                event.target.value as "all" | "scheduled" | "completed" | "cancelled",
              )
            }
          >
            <option value="all">Все статусы</option>
            <option value="scheduled">Запланирован</option>
            <option value="completed">Состоялся</option>
            <option value="cancelled">Не состоялся</option>
          </select>

          <button
            type="button"
            className="button"
            onClick={() => openLessonModal({ defaultKind: "one-off" })}
          >
            Новый урок
          </button>
        </div>
      </div>

      {students?.length ? (
        <FullCalendar
          locale="ru"
          plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
          initialView="timeGridWeek"
          headerToolbar={{
            left: "prev,next today",
            center: "title",
            right: "dayGridMonth,timeGridWeek,timeGridDay",
          }}
          buttonText={{
            today: "Сегодня",
            month: "Месяц",
            week: "Неделя",
            day: "День",
          }}
          allDaySlot={false}
          selectable
          editable
          eventDurationEditable
          height="auto"
          events={calendarEvents}
          datesSet={handleDatesSet}
          select={(info) =>
            openLessonModal({
              defaultKind: "one-off",
              presetDate: info.start.toISOString(),
            })
          }
          eventClick={handleEventClick}
          eventDrop={(info) => void handleDrop(info)}
          eventResize={(info) => void handleResize(info)}
          eventContent={(arg) => {
            const participants = arg.event.extendedProps.participants as string[];
            return (
              <div>
                <strong>{arg.event.title}</strong>
                <div style={{ fontSize: "0.74rem", opacity: 0.88 }}>
                  {formatTime(arg.event.start ?? new Date(), resolvedSettings.timeFormat)}
                </div>
                <div style={{ fontSize: "0.74rem", opacity: 0.88 }}>
                  {participants.join(", ")}
                </div>
              </div>
            );
          }}
        />
      ) : (
        <EmptyState
          title="Календарь пока пуст"
          description="Добавьте хотя бы одного ученика и создайте первый урок."
        />
      )}
    </PanelCard>
  );
}
