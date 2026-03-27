import { useEffect, useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { db } from "../../shared/db/appDb";
import { buildIsoFromDateAndTime, dateToInputValue, timeToInputValue } from "../../shared/lib/date";
import { Modal } from "../../shared/ui/components";
import { useUiStore } from "../../app/stores/uiStore";
import { buildChargePreview } from "../../shared/services/billingService";
import { saveOneOffLesson, saveRecurringLesson } from "../../shared/services/scheduleService";

const lessonSchema = z.object({
  kind: z.enum(["one-off", "recurring"]),
  title: z.string().trim().min(1, "Введите название урока"),
  date: z.string(),
  time: z.string().min(1, "Укажите время"),
  durationMin: z.number().min(15, "Минимум 15 минут"),
  participantIds: z.array(z.string()).min(1, "Выберите хотя бы одного ученика"),
  notes: z.string().trim(),
  weekday: z.number().min(0).max(6),
  startDate: z.string(),
  endDate: z.string().optional().nullable(),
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

type LessonFormValues = z.infer<typeof lessonSchema>;

function getPresetDate(raw?: string) {
  if (!raw) {
    const now = new Date();
    return {
      date: dateToInputValue(now),
      time: "10:00",
    };
  }

  const date = raw.includes("T") ? new Date(raw) : new Date(`${raw}T10:00:00`);
  return {
    date: dateToInputValue(date),
    time: raw.includes("T") ? timeToInputValue(date) : "10:00",
  };
}

export function LessonFormModal() {
  const modal = useUiStore((state) => state.lessonModal);
  const closeLessonModal = useUiStore((state) => state.closeLessonModal);
  const students = useLiveQuery(() => db.students.toArray(), []);
  const recurringLesson = useLiveQuery(
    async () =>
      modal.recurringLessonId
        ? await db.recurringLessons.get(modal.recurringLessonId)
        : undefined,
    [modal.recurringLessonId],
  );

  const defaultFormValues = useMemo<LessonFormValues>(() => {
    const preset = getPresetDate(modal.presetDate);
    return {
      kind: modal.defaultKind ?? "one-off",
      title: "",
      date: preset.date,
      time: preset.time,
      durationMin: 60,
      participantIds: modal.presetParticipantIds ?? [],
      notes: "",
      weekday: 1,
      startDate: preset.date,
      endDate: null,
      charges: [],
    };
  }, [modal.defaultKind, modal.presetDate, modal.presetParticipantIds]);

  const {
    control,
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<LessonFormValues>({
    resolver: zodResolver(lessonSchema),
    defaultValues: defaultFormValues,
  });

  const kind = useWatch({ control, name: "kind" });
  const participantIds = useWatch({ control, name: "participantIds" }) ?? [];
  const durationMin = useWatch({ control, name: "durationMin" }) ?? 60;
  const charges = useWatch({ control, name: "charges" }) ?? [];

  useEffect(() => {
    if (!modal.isOpen) {
      reset(defaultFormValues);
      return;
    }

    if (recurringLesson) {
      reset({
        kind: "recurring",
        title: recurringLesson.title,
        date: defaultFormValues.date,
        time: recurringLesson.startTime,
        durationMin: recurringLesson.durationMin,
        participantIds: recurringLesson.participantIds,
        notes: recurringLesson.notes,
        weekday: recurringLesson.weekday,
        startDate: recurringLesson.startDate,
        endDate: recurringLesson.endDate ?? null,
        charges: [],
      });
      return;
    }

    reset(defaultFormValues);
  }, [defaultFormValues, modal.isOpen, recurringLesson, reset]);

  useEffect(() => {
    if (!modal.isOpen || kind !== "one-off") {
      return;
    }

    const preview = buildChargePreview(participantIds, students ?? [], durationMin);
    const merged = preview.map((charge) => {
      const current = charges.find((item) => item.studentId === charge.studentId);
      return current
        ? {
            ...charge,
            finalPrice: current.finalPrice,
            isPaid: current.isPaid,
            paidAt: current.paidAt ?? null,
          }
        : charge;
    });

    if (JSON.stringify(merged) !== JSON.stringify(charges)) {
      setValue("charges", merged, { shouldDirty: true });
    }
  }, [charges, durationMin, kind, modal.isOpen, participantIds, setValue, students]);

  const onSubmit = handleSubmit(async (values) => {
    if (values.kind === "recurring") {
      await saveRecurringLesson({
        id: recurringLesson?.id,
        title: values.title,
        weekday: Number(values.weekday),
        startTime: values.time,
        durationMin: Number(values.durationMin),
        startDate: values.startDate,
        endDate: values.endDate || null,
        participantIds: values.participantIds,
        notes: values.notes,
      });
    } else {
      await saveOneOffLesson({
        title: values.title,
        startsAt: buildIsoFromDateAndTime(values.date, values.time),
        durationMin: Number(values.durationMin),
        notes: values.notes,
        participantCharges: values.charges.filter((charge) =>
          values.participantIds.includes(charge.studentId),
        ),
      });
    }

    closeLessonModal();
  });

  if (!modal.isOpen) {
    return null;
  }

  return (
    <Modal
      title={recurringLesson ? "Редактировать серию уроков" : "Новый урок"}
      description="Создайте разовый урок или регулярную серию."
      onClose={closeLessonModal}
    >
      <form onSubmit={onSubmit} className="stack-list">
        <div className="field-grid">
          <div className="field">
            <label htmlFor="lesson-kind">Тип</label>
            <select id="lesson-kind" className="select" {...register("kind")}>
              <option value="one-off">Разовый урок</option>
              <option value="recurring">Регулярный урок</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="lesson-title">Название</label>
            <input
              id="lesson-title"
              className="input"
              placeholder="Например, JavaScript / Алгоритмы"
              {...register("title")}
            />
            {errors.title ? <span className="error-text">{errors.title.message}</span> : null}
          </div>
        </div>

        <div className="field-grid">
          {kind === "one-off" ? (
            <div className="field">
              <label htmlFor="lesson-date">Дата урока</label>
              <input id="lesson-date" type="date" className="input" {...register("date")} />
            </div>
          ) : (
            <div className="field">
              <label htmlFor="lesson-weekday">День недели</label>
              <select
                id="lesson-weekday"
                className="select"
                {...register("weekday", { valueAsNumber: true })}
              >
                <option value={1}>Понедельник</option>
                <option value={2}>Вторник</option>
                <option value={3}>Среда</option>
                <option value={4}>Четверг</option>
                <option value={5}>Пятница</option>
                <option value={6}>Суббота</option>
                <option value={0}>Воскресенье</option>
              </select>
              {errors.weekday ? <span className="error-text">{errors.weekday.message}</span> : null}
            </div>
          )}

          <div className="field">
            <label htmlFor="lesson-time">Время</label>
            <input id="lesson-time" type="time" className="input" {...register("time")} />
          </div>

          <div className="field">
            <label htmlFor="lesson-duration">Длительность, мин</label>
            <input
              id="lesson-duration"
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

        {kind === "recurring" ? (
          <div className="field-grid">
            <div className="field">
              <label htmlFor="lesson-start-date">Дата начала</label>
              <input id="lesson-start-date" type="date" className="input" {...register("startDate")} />
            </div>
            <div className="field">
              <label htmlFor="lesson-end-date">Дата окончания</label>
              <input id="lesson-end-date" type="date" className="input" {...register("endDate")} />
            </div>
          </div>
        ) : null}

        <div className="field">
          <label>Участники</label>
          <div className="checkbox-list">
            {(students ?? []).map((student) => (
              <label key={student.id} className="checkbox-row">
                <span>
                  <strong>{student.name}</strong>
                  <span className="section-copy" style={{ display: "block" }}>
                    {student.defaultHourlyRate} ₽ / час
                  </span>
                </span>
                <input type="checkbox" value={student.id} {...register("participantIds")} />
              </label>
            ))}
          </div>
          {errors.participantIds ? (
            <span className="error-text">{errors.participantIds.message}</span>
          ) : null}
        </div>

        {kind === "one-off" ? (
          <div className="field">
            <label>Цена по каждому ученику</label>
            <div className="stack-list">
              {charges.map((charge, index) => {
                const student = students?.find((item) => item.id === charge.studentId);
                return (
                  <div key={charge.studentId} className="list-row">
                    <div>
                      <h4 className="list-title">{student?.name ?? "Ученик"}</h4>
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
                      <input
                        type="number"
                        min={0}
                        step={50}
                        className="input"
                        style={{ width: 180 }}
                        {...register(`charges.${index}.finalPrice`, {
                          valueAsNumber: true,
                        })}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="tag">
            Цена конкретного урока будет автоматически рассчитываться по текущим ставкам учеников.
          </div>
        )}

        <div className="field">
          <label htmlFor="lesson-notes">Заметки</label>
          <textarea
            id="lesson-notes"
            className="textarea"
            placeholder="Темы, домашка, пожелания"
            {...register("notes")}
          />
        </div>

        <div className="button-row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="ghost-button" onClick={closeLessonModal}>
            Отмена
          </button>
          <button type="submit" className="button" disabled={isSubmitting}>
            {recurringLesson ? "Сохранить серию" : "Создать урок"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
