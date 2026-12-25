import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { db } from "../../shared/db/appDb";
import { createId } from "../../shared/lib/id";
import { Modal } from "../../shared/ui/components";
import { useUiStore } from "../../app/stores/uiStore";
import { ensureStudentProfile } from "../../shared/services/learningService";

const studentSchema = z.object({
  name: z.string().trim().min(1, "Введите имя ученика"),
  contacts: z.string().trim(),
  notes: z.string().trim(),
  defaultHourlyRate: z.number().min(0, "Ставка не может быть отрицательной"),
  isActive: z.boolean(),
});

type StudentFormValues = z.infer<typeof studentSchema>;

const defaultValues: StudentFormValues = {
  name: "",
  contacts: "",
  notes: "",
  defaultHourlyRate: 1500,
  isActive: true,
};

export function StudentFormModal() {
  const modal = useUiStore((state) => state.studentModal);
  const closeStudentModal = useUiStore((state) => state.closeStudentModal);
  const [saveError, setSaveError] = useState("");
  const student = useLiveQuery(
    async () => (modal.studentId ? await db.students.get(modal.studentId) : undefined),
    [modal.studentId],
  );

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<StudentFormValues>({
    resolver: zodResolver(studentSchema),
    defaultValues,
  });

  useEffect(() => {
    if (!modal.isOpen) {
      setSaveError("");
      reset(defaultValues);
      return;
    }

    if (student) {
      reset({
        name: student.name,
        contacts: student.contacts,
        notes: student.notes,
        defaultHourlyRate: student.defaultHourlyRate,
        isActive: student.isActive,
      });
      return;
    }

    reset(defaultValues);
  }, [modal.isOpen, reset, student]);

  const onSubmit = handleSubmit(async (values) => {
    setSaveError("");
    const id = student?.id ?? createId();
    try {
      await db.students.put({
        id,
        createdAt: student?.createdAt ?? new Date().toISOString(),
        ...values,
      });
      // Профиль обучения появляется сразу вместе с активным учеником, а не только
      // после следующего запуска приложения. Игровые поля в Student не хранятся.
      if (values.isActive) {
        await ensureStudentProfile(id);
      }
      closeStudentModal();
    } catch (cause) {
      setSaveError(
        cause instanceof Error ? cause.message : "Не удалось сохранить ученика. Попробуйте ещё раз.",
      );
    }
  });

  if (!modal.isOpen) {
    return null;
  }

  return (
    <Modal
      title={student ? "Редактировать ученика" : "Новый ученик"}
      description="Имя, контакты, заметки и персональная ставка за час."
      onClose={closeStudentModal}
    >
      <form onSubmit={onSubmit} className="stack-list">
        <div className="field-grid">
          <div className="field">
            <label htmlFor="student-name">Имя</label>
            <input id="student-name" className="input" {...register("name")} />
            {errors.name ? <span className="error-text">{errors.name.message}</span> : null}
          </div>
          <div className="field">
            <label htmlFor="student-rate">Ставка за час, ₽</label>
            <input
              id="student-rate"
              type="number"
              min={0}
              step={100}
              className="input"
              {...register("defaultHourlyRate", { valueAsNumber: true })}
            />
            {errors.defaultHourlyRate ? (
              <span className="error-text">{errors.defaultHourlyRate.message}</span>
            ) : null}
          </div>
        </div>

        <div className="field">
          <label htmlFor="student-contacts">Контакты</label>
          <input
            id="student-contacts"
            className="input"
            placeholder="Телефон, Telegram, почта"
            {...register("contacts")}
          />
        </div>

        <div className="field">
          <label htmlFor="student-notes">Заметки</label>
          <textarea
            id="student-notes"
            className="textarea"
            placeholder="Цели, темы, предпочтения по расписанию"
            {...register("notes")}
          />
        </div>

        <label className="checkbox-row">
          <span>Ученик активен</span>
          <input type="checkbox" {...register("isActive")} />
        </label>

        {saveError ? (
          <p className="error-text" role="alert">{saveError}</p>
        ) : null}

        <div className="button-row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="ghost-button" onClick={closeStudentModal}>
            Отмена
          </button>
          <button type="submit" className="button" disabled={isSubmitting}>
            {student ? "Сохранить" : "Добавить ученика"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
