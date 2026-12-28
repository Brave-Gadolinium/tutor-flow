import { useRef } from "react";
import {
  Alert,
  Button,
  Dialog,
  Field,
  Icon,
  IconButton,
  Spinner,
} from "../../../shared/design";
import type { StudentUseCases } from "../application/studentsUseCases";
import { useStudentForm } from "./useStudentForm";

export interface StudentFormDialogProps {
  /** Точка подмены для компонентных тестов; приложение использует Dexie-сборку. */
  useCases?: StudentUseCases;
}

export function StudentFormDialog({ useCases }: StudentFormDialogProps) {
  const {
    modal,
    values,
    loading,
    loadedStudentId,
    loadError,
    fieldErrors,
    submitError,
    saving,
    setField,
    reload,
    submit,
    close,
  } = useStudentForm(useCases);

  const nameRef = useRef<HTMLInputElement>(null);
  const isOpen = modal.isOpen;
  const isEditing = modal.studentId !== undefined;
  const isLoading =
    loading || (isEditing && loadedStudentId !== modal.studentId && loadError === null);
  const titleId = "student-form-title";
  const descriptionId = "student-form-description";
  const focusKey = isLoading || loadError !== null ? "waiting" : (modal.studentId ?? "create");

  return (
    <Dialog
      open={isOpen}
      onClose={close}
      labelledBy={titleId}
      describedBy={descriptionId}
      dismissible={!saving}
      initialFocusRef={nameRef}
      focusKey={focusKey}
      className="tf-student-dialog"
      overlayTestId="student-form-overlay"
    >
      <div className="tf-dialog__header">
        <div className="tf-dialog__heading">
          <p className="tf-dialog__eyebrow">
            {isEditing ? "Карточка ученика" : "Ученики"}
          </p>
          <h2 id={titleId} className="tf-dialog__title">
            {isEditing ? "Редактировать ученика" : "Новый ученик"}
          </h2>
          <p id={descriptionId} className="tf-dialog__subtitle">
            Имя, контакты, заметки и персональная ставка за час.
          </p>
        </div>
        <IconButton label="Закрыть окно ученика" onClick={close} disabled={saving}>
          <Icon name="close" size={20} />
        </IconButton>
      </div>

      {isLoading ? (
        <div className="tf-dialog__loading" role="status" aria-live="polite">
          <Spinner />
          <div>
            <p className="tf-dialog__loading-title">Загружаем карточку ученика…</p>
            <p className="tf-dialog__loading-text">Обычно это занимает мгновение.</p>
          </div>
        </div>
      ) : loadError !== null ? (
        <form
          className="tf-dialog__form"
          onSubmit={(event) => {
            event.preventDefault();
            reload();
          }}
        >
          <div className="tf-dialog__body">
            <Alert tone="danger" title="Не удалось открыть карточку">
              {loadError}
            </Alert>
          </div>
          <footer className="tf-dialog__footer">
            <div className="tf-dialog__actions">
              <Button variant="secondary" onClick={close}>
                Закрыть
              </Button>
              <Button type="submit" variant="primary">
                Повторить
              </Button>
            </div>
          </footer>
        </form>
      ) : (
        <form
          className="tf-dialog__form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="tf-dialog__body">
            <div className="tf-student-grid">
              <Field
                id="student-form-name"
                label="Имя"
                required
                error={fieldErrors.name ?? null}
              >
                {({ id, invalid, describedBy }) => (
                  <input
                    ref={nameRef}
                    id={id}
                    name="name"
                    className="tf-input"
                    value={values.name}
                    onChange={(event) => setField("name", event.target.value)}
                    placeholder="Например, Анна Павлова"
                    autoComplete="off"
                    required
                    disabled={saving}
                    aria-invalid={invalid}
                    aria-describedby={describedBy}
                  />
                )}
              </Field>

              <Field
                id="student-form-rate"
                label="Ставка за час, ₽"
                required
                error={fieldErrors.defaultHourlyRate ?? null}
              >
                {({ id, invalid, describedBy }) => (
                  <input
                    id={id}
                    name="defaultHourlyRate"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step={100}
                    className="tf-input"
                    value={values.defaultHourlyRate}
                    onChange={(event) => setField("defaultHourlyRate", event.target.value)}
                    placeholder="1500"
                    required
                    disabled={saving}
                    aria-invalid={invalid}
                    aria-describedby={describedBy}
                  />
                )}
              </Field>
            </div>

            <Field id="student-form-contacts" label="Контакты">
              {({ id }) => (
                <input
                  id={id}
                  name="contacts"
                  className="tf-input"
                  value={values.contacts}
                  onChange={(event) => setField("contacts", event.target.value)}
                  placeholder="Телефон, Telegram, почта"
                  autoComplete="off"
                  disabled={saving}
                />
              )}
            </Field>

            <Field id="student-form-notes" label="Заметки">
              {({ id }) => (
                <textarea
                  id={id}
                  name="notes"
                  className="tf-input tf-textarea"
                  rows={3}
                  value={values.notes}
                  onChange={(event) => setField("notes", event.target.value)}
                  placeholder="Цели, темы, предпочтения по расписанию"
                  disabled={saving}
                />
              )}
            </Field>

            <label className="tf-check" htmlFor="student-form-active">
              <input
                id="student-form-active"
                name="isActive"
                type="checkbox"
                checked={values.isActive}
                onChange={(event) => setField("isActive", event.target.checked)}
                disabled={saving}
                aria-describedby="student-form-active-hint"
              />
              <span className="tf-check__text">
                <strong>Ученик активен</strong>
                <small id="student-form-active-hint">
                  {values.isActive
                    ? "Активному ученику сразу создаётся учебный профиль. При отключении история сохранится."
                    : "Неактивный ученик остаётся в базе с сохранением истории."}
                </small>
              </span>
            </label>

            {submitError !== null ? (
              <Alert tone="danger" title="Сохранение не завершено">
                {submitError}
              </Alert>
            ) : null}
          </div>

          <footer className="tf-dialog__footer">
            <p className="tf-dialog__note">Хранится в локальной базе этого браузера.</p>
            <div className="tf-dialog__actions">
              <Button variant="secondary" onClick={close} disabled={saving}>
                Отмена
              </Button>
              <Button type="submit" variant="primary" loading={saving}>
                {saving
                  ? "Сохраняем…"
                  : isEditing
                    ? "Сохранить изменения"
                    : "Добавить ученика"}
              </Button>
            </div>
          </footer>
        </form>
      )}
    </Dialog>
  );
}
