import { useEffect } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { db } from "../../shared/db/appDb";
import { buildIsoFromDateAndTime, dateToInputValue, timeToInputValue } from "../../shared/lib/date";
import { Modal, StatusTag } from "../../shared/ui/components";
import { useUiStore } from "../../app/stores/uiStore";
import { deleteLesson, saveOccurrenceOverride } from "../../shared/services/scheduleService";
import { getStudentName } from "../../shared/lib/lessonPresentation";
import { LessonRewardPanel } from "../learning/LessonRewardPanel";

const occurrenceSchema = z.object({
  title: z.string().trim().min(1, "Введите название урока"),
  date: z.string().min(1),
  time: z.string().min(1),
  durationMin: z.number().min(15, "Минимум 15 минут"),
  notes: z.string().trim(),
  status: z.enum(["scheduled", "completed", "cancelled"]),
  isRegisteredInSelfEmployment: z.boolean(),
  lessonKind: z.enum(["regular", "boss"]),
  learningNodeId: z.string().nullable().optional(),
  charges: z
    .array(
      z.object({
        studentId: z.string(),
        hourlyRateSnapshot: z.number().min(0),
        finalPrice: z.number().min(0),
        isPaid: z.boolean(),
        paidAt: z.string().nullable().optional(),
        paymentId: z.string().nullable().optional(),
      }),
    )
    .min(0),
});

type OccurrenceFormValues = z.infer<typeof occurrenceSchema>;

export function LessonOccurrenceModal() {
  const modal = useUiStore((state) => state.occurrenceModal);
  const closeOccurrenceModal = useUiStore((state) => state.closeOccurrenceModal);
  const openLessonModal = useUiStore((state) => state.openLessonModal);
  const students = useLiveQuery(() => db.students.toArray(), []);
  const nodes = useLiveQuery(() => db.courseNodes.toArray(), []);
  const courses = useLiveQuery(() => db.courses.toArray(), []);
  const savedLessonId = useLiveQuery(async () => {
    const occurrence = modal.occurrence;
    if (!modal.isOpen || !occurrence) return null;
    if (occurrence.source === "one-off") {
      return (await db.lessonOverrides.get(occurrence.id))?.id ?? null;
    }
    if (!occurrence.seriesId) return null;
    const key = occurrence.occurrenceKey ?? occurrence.startsAt;
    const found = await db.lessonOverrides
      .where("seriesId")
      .equals(occurrence.seriesId)
      .filter((lesson) => lesson.occurrenceKey === key)
      .first();
    return found?.id ?? null;
  }, [modal.isOpen, modal.occurrence?.id, modal.occurrence?.source, modal.occurrence?.seriesId, modal.occurrence?.occurrenceKey]);

  const {
    control,
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<OccurrenceFormValues>({
    resolver: zodResolver(occurrenceSchema),
    defaultValues: {
      title: "",
      date: "",
      time: "",
      durationMin: 60,
      notes: "",
      status: "scheduled",
      isRegisteredInSelfEmployment: false,
      lessonKind: "regular",
      learningNodeId: null,
      charges: [],
    },
  });
  const status = useWatch({ control, name: "status" });
  const isRegisteredInSelfEmployment = useWatch({
    control,
    name: "isRegisteredInSelfEmployment",
  });

  useEffect(() => {
    const occurrence = modal.occurrence;
    if (!modal.isOpen || !occurrence) {
      reset({
        title: "",
        date: "",
        time: "",
        durationMin: 60,
        notes: "",
        status: "scheduled",
        isRegisteredInSelfEmployment: false,
        lessonKind: "regular",
        learningNodeId: null,
        charges: [],
      });
      return;
    }

    reset({
      title: occurrence.title,
      date: dateToInputValue(occurrence.startsAt),
      time: timeToInputValue(occurrence.startsAt),
      durationMin: occurrence.durationMin,
      notes: occurrence.notes,
      status: occurrence.status,
      isRegisteredInSelfEmployment: occurrence.isRegisteredInSelfEmployment,
      lessonKind: occurrence.lessonKind === "boss" ? "boss" : "regular",
      learningNodeId: occurrence.learningNodeId ?? null,
      charges: occurrence.participantCharges.map((charge) => ({
        ...charge,
        paidAt: charge.paidAt ?? null,
        paymentId: charge.paymentId ?? null,
      })),
    });
  }, [modal.isOpen, modal.occurrence, reset]);

  useEffect(() => {
    if (status !== "completed") {
      setValue("isRegisteredInSelfEmployment", false);
    }
  }, [setValue, status]);

  const onSubmit = handleSubmit(async (values) => {
    if (!modal.occurrence) {
      return;
    }

    await saveOccurrenceOverride({
      occurrence: modal.occurrence,
      title: values.title,
      startsAt: buildIsoFromDateAndTime(values.date, values.time),
      durationMin: Number(values.durationMin),
      notes: values.notes,
      status: values.status,
      isRegisteredInSelfEmployment: values.isRegisteredInSelfEmployment,
      participantCharges: values.charges,
      lessonKind: values.lessonKind,
      learningNodeId: values.learningNodeId ? values.learningNodeId : null,
    });
  });

  if (!modal.isOpen || !modal.occurrence) {
    return null;
  }

  const occurrence = modal.occurrence;

  return (
    <Modal
      title="Карточка урока"
      description="Изменяйте статус, переносите занятие, редактируйте цены и отмечайте оплату."
      onClose={closeOccurrenceModal}
    >
      <div className="cluster" style={{ marginBottom: 18 }}>
        <StatusTag status={status ?? occurrence.status} />
        {(status ?? occurrence.status) === "completed" && !isRegisteredInSelfEmployment ? (
          <span className="tag warning">Не внесен в Самозанятость</span>
        ) : null}
        {occurrence.isRecurring ? <span className="tag">Серия</span> : <span className="tag">Разовый</span>}
      </div>

      <form onSubmit={onSubmit} className="stack-list">
        <div className="field-grid">
          <div className="field">
            <label htmlFor="occurrence-title">Название</label>
            <input id="occurrence-title" className="input" {...register("title")} />
            {errors.title ? <span className="error-text">{errors.title.message}</span> : null}
          </div>
          <div className="field">
            <label htmlFor="occurrence-status">Статус</label>
            <select id="occurrence-status" className="select" {...register("status")}>
              <option value="scheduled">Запланирован</option>
              <option value="completed">Состоялся</option>
              <option value="cancelled">Не состоялся</option>
            </select>
          </div>
        </div>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="occurrence-date">Дата</label>
            <input id="occurrence-date" type="date" className="input" {...register("date")} />
          </div>
          <div className="field">
            <label htmlFor="occurrence-time">Время</label>
            <input id="occurrence-time" type="time" className="input" {...register("time")} />
          </div>
          <div className="field">
            <label htmlFor="occurrence-duration">Длительность, мин</label>
            <input
              id="occurrence-duration"
              type="number"
              min={15}
              step={15}
              className="input"
              {...register("durationMin", { valueAsNumber: true })}
            />
            {errors.durationMin ? (
              <span className="error-text">{errors.durationMin.message}</span>
            ) : null}
          </div>
        </div>

        <div className="field">
          <label className="checkbox-row">
            <span>
              <strong>Внесено в Самозанятость</strong>
              <span className="section-copy" style={{ display: "block" }}>
                Доступно только для проведенных уроков.
              </span>
            </span>
            <input
              type="checkbox"
              disabled={status !== "completed"}
              {...register("isRegisteredInSelfEmployment")}
            />
          </label>
        </div>

        <div className="field">
          <label>Участники и оплата</label>
          <div className="stack-list">
            {occurrence.participantCharges.map((charge, index) => (
              <div key={`${charge.studentId}-${index}`} className="list-row">
                <div>
                  <h4 className="list-title">{getStudentName(charge.studentId, students ?? [])}</h4>
                  <p className="list-copy">{charge.hourlyRateSnapshot} ₽ / час</p>
                </div>
                <div className="cluster">
                  <input type="hidden" {...register(`charges.${index}.studentId`)} />
                  <input
                    type="hidden"
                    {...register(`charges.${index}.hourlyRateSnapshot`, {
                      valueAsNumber: true,
                    })}
                  />
                  <input type="hidden" {...register(`charges.${index}.paymentId`)} />
                  <input
                    type="number"
                    min={0}
                    step={50}
                    className="input"
                    style={{ width: 150 }}
                    {...register(`charges.${index}.finalPrice`, {
                      valueAsNumber: true,
                    })}
                  />
                  <label className="checkbox-row" style={{ minWidth: 138 }}>
                    <span>Оплачено</span>
                    <input
                      type="checkbox"
                      {...register(`charges.${index}.isPaid`)}
                      onChange={(event) => {
                        setValue(`charges.${index}.isPaid`, event.target.checked);
                        setValue(
                          `charges.${index}.paidAt`,
                          event.target.checked ? new Date().toISOString() : null,
                        );
                      }}
                    />
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="field">
          <label htmlFor="occurrence-notes">Заметки</label>
          <textarea id="occurrence-notes" className="textarea" {...register("notes")} />
        </div>

        <div className="field-grid">
          <div className="field">
            <label htmlFor="occurrence-kind">Тип урока в обучении</label>
            <select id="occurrence-kind" className="select" {...register("lessonKind")}>
              <option value="regular">Обычный урок</option>
              <option value="boss">Контрольная-босс</option>
            </select>
            <span className="section-copy">
              Для контрольной результат фиксируется отдельно и не даёт обычную награду за присутствие.
            </span>
          </div>
          <div className="field">
            <label htmlFor="occurrence-node">Узел карты курса</label>
            <select id="occurrence-node" className="select" {...register("learningNodeId")}>
              <option value="">Не привязан к карте</option>
              {(nodes ?? [])
                .slice()
                .sort((a, b) => a.position - b.position)
                .map((node) => (
                  <option key={node.id} value={node.id}>
                    {courses?.find((course) => course.id === node.courseId)?.title ?? "Курс"} — шаг {node.position}: {node.title}
                    {node.kind === "boss" ? " (босс)" : ""}
                  </option>
                ))}
            </select>
            <span className="section-copy">
              После награды за урок связанный обычный узел будет завершён и откроет следующие шаги.
            </span>
          </div>
        </div>

        <div className="button-row" style={{ justifyContent: "space-between" }}>
          <div className="button-row">
            {occurrence.canEditSeries && occurrence.seriesId ? (
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  openLessonModal({
                    recurringLessonId: occurrence.seriesId ?? undefined,
                    defaultKind: "recurring",
                  });
                  closeOccurrenceModal();
                }}
              >
                Редактировать серию
              </button>
            ) : null}
            <button
              type="button"
              className="danger-button"
              onClick={async () => {
                await deleteLesson(occurrence);
                closeOccurrenceModal();
              }}
            >
              {occurrence.isRecurring ? "Удалить серию" : "Удалить урок"}
            </button>
          </div>

          <div className="button-row">
            <button type="button" className="ghost-button" onClick={closeOccurrenceModal}>
              Отмена
            </button>
            <button type="submit" className="button" disabled={isSubmitting}>
              Сохранить изменения
            </button>
          </div>
        </div>
      </form>

      {savedLessonId ? <LessonRewardPanel lessonOverrideId={savedLessonId} /> : null}
    </Modal>
  );
}
