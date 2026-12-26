import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useForm } from "react-hook-form";
import { useNavigate } from "react-router-dom";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { db } from "../../shared/db/appDb";
import { defaultSettings } from "../../entities/settings/model";
import { exportJson, importJson } from "../../shared/services/backupService";
import { seedDemoCourse } from "../../shared/services/courseService";
import { useUiStore } from "../../app/stores/uiStore";
import { EmptyState, PanelCard } from "../../shared/ui/components";

const settingsSchema = z.object({
  reminderMinutes: z.number().min(1).max(60),
  reminderMode: z.enum(["banner-and-browser", "banner", "browser"]),
  timeFormat: z.enum(["24h", "12h"]),
});

type SettingsFormValues = z.infer<typeof settingsSchema>;
type NotificationStatus = NotificationPermission | "unsupported";

function readNotificationStatus(): NotificationStatus {
  return typeof window !== "undefined" && "Notification" in window
    ? Notification.permission
    : "unsupported";
}

const notificationStatusCopy: Record<NotificationStatus, { label: string; description: string }> = {
  default: {
    label: "Не запрошено",
    description: "Разрешите уведомления, чтобы получать напоминания браузера.",
  },
  granted: {
    label: "Разрешено",
    description: "Браузер может показывать напоминания о ближайших уроках.",
  },
  denied: {
    label: "Запрещено",
    description: "Разрешите уведомления в настройках браузера, затем повторите запрос.",
  },
  unsupported: {
    label: "Не поддерживается",
    description: "Этот браузер не поддерживает уведомления.",
  },
};

export function SettingsPage() {
  const settings = useLiveQuery(() => db.settings.get("app"), []);
  const students = useLiveQuery(() => db.students.toArray(), []);
  const learningRole = useUiStore((state) => state.learningRole);
  const demoStudentId = useUiStore((state) => state.demoStudentId);
  const setLearningRole = useUiStore((state) => state.setLearningRole);
  const setDemoStudentId = useUiStore((state) => state.setDemoStudentId);
  const navigate = useNavigate();
  const [importState, setImportState] = useState("");
  const [importError, setImportError] = useState("");
  const [settingsMessage, setSettingsMessage] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [demoMessage, setDemoMessage] = useState("");
  const [demoBusy, setDemoBusy] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState<NotificationStatus>(readNotificationStatus);

  const {
    register,
    handleSubmit,
    reset,
    formState: { isSubmitting },
  } = useForm<SettingsFormValues>({
    resolver: zodResolver(settingsSchema),
    defaultValues: defaultSettings,
  });

  useEffect(() => {
    reset(settings ?? defaultSettings);
  }, [reset, settings]);

  const onSubmit = handleSubmit(async (values) => {
    setSettingsMessage("");
    setSettingsError("");
    try {
      await db.settings.put({
        id: "app",
        ...values,
      });
      setSettingsMessage("Настройки сохранены.");
    } catch (cause) {
      setSettingsError(cause instanceof Error ? `Не удалось сохранить настройки: ${cause.message}` : "Не удалось сохранить настройки.");
    }
  });

  useEffect(() => {
    setNotificationPermission(readNotificationStatus());
  }, []);

  async function requestNotificationPermission() {
    if (typeof window === "undefined" || !("Notification" in window)) {
      setNotificationPermission("unsupported");
      return;
    }
    try {
      setNotificationPermission(await Notification.requestPermission());
    } catch {
      setNotificationPermission("denied");
    }
  }

  async function handleExport() {
    const json = await exportJson();
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `tutor-flow-backup-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function handleImport(file: File) {
    setImportState("");
    setImportError("");
    if (
      typeof window !== "undefined" &&
      !window.confirm(`Импорт из «${file.name}» заменит текущие локальные данные. Продолжить?`)
    ) {
      return;
    }
    try {
      const text = await file.text();
      await importJson(text);
      setImportState("Импорт завершен. Данные восстановлены.");
    } catch (cause) {
      setImportError(
        cause instanceof Error
          ? `Импорт не выполнен: ${cause.message}`
          : "Импорт не выполнен: файл резервной копии повреждён или не поддерживается.",
      );
    }
  }

  const activeStudents = students ?? [];
  const notificationCopy = notificationStatusCopy[notificationPermission];

  function handleEnterStudentMode() {
    if (!demoStudentId) {
      setDemoMessage("Сначала выберите ученика из списка.");
      return;
    }
    setLearningRole("student");
    navigate("/student");
  }

  function handleEnterTeacherMode() {
    setLearningRole("teacher");
    navigate("/");
  }

  async function handleSeedDemoCourse() {
    setDemoBusy(true);
    setDemoMessage("");
    try {
      const course = await seedDemoCourse();
      setDemoMessage(`Демо-курс готов: «${course.title}». Повторное нажатие не создаёт дубликат.`);
    } catch (cause) {
      setDemoMessage(cause instanceof Error ? `Не удалось создать курс: ${cause.message}` : "Не удалось создать демо-курс.");
    } finally {
      setDemoBusy(false);
    }
  }

  return (
    <div className="grid-cards cols-2">
      <PanelCard>
        <div className="section-header">
          <div>
            <h3 className="section-title">Напоминания и время</h3>
            <p className="section-copy">Настройки поведения приложения, пока оно открыто.</p>
          </div>
        </div>

        <form onSubmit={onSubmit} className="stack-list">
          <div className="field-grid">
            <div className="field">
              <label htmlFor="settings-reminder-minutes">Напоминать за, мин</label>
              <input
                id="settings-reminder-minutes"
                type="number"
                min={1}
                max={60}
                className="input"
                {...register("reminderMinutes", { valueAsNumber: true })}
              />
            </div>
            <div className="field">
              <label htmlFor="settings-time-format">Формат времени</label>
              <select id="settings-time-format" className="select" {...register("timeFormat")}>
                <option value="24h">24 часа</option>
                <option value="12h">12 часов</option>
              </select>
            </div>
          </div>

          <div className="field">
            <label htmlFor="settings-reminder-mode">Тип напоминаний</label>
            <select id="settings-reminder-mode" className="select" {...register("reminderMode")}>
              <option value="banner-and-browser">Браузерное уведомление + баннер</option>
              <option value="banner">Только баннер в приложении</option>
              <option value="browser">Только браузерное уведомление</option>
            </select>
          </div>

          <div className="list-row">
            <div>
              <h4 className="list-title">Разрешение на уведомления</h4>
              <p className="list-copy">Текущий статус: {notificationCopy.label}</p>
              <p className="list-copy">{notificationCopy.description}</p>
            </div>
            <button
              type="button"
              className="ghost-button"
              onClick={() => void requestNotificationPermission()}
              disabled={notificationPermission === "granted" || notificationPermission === "unsupported"}
            >
              {notificationPermission === "granted" ? "Доступ разрешён" : "Запросить доступ"}
            </button>
          </div>

          <div className="button-row" style={{ justifyContent: "flex-end" }}>
            <button type="submit" className="button" disabled={isSubmitting}>
              Сохранить настройки
            </button>
          </div>
          {settingsMessage ? <p className="notice" role="status">{settingsMessage}</p> : null}
          {settingsError ? <p className="error-text" role="alert">{settingsError}</p> : null}
        </form>
      </PanelCard>

      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Локальный MVP</span>
            <h3 className="section-title">Демо-режим роли</h3>
            <p className="section-copy">
              Это не авторизация и не разграничение доступа: роль хранится только в этом браузере и нужна, чтобы посмотреть приложение глазами ученика. Игровые монеты не связаны с оплатами уроков.
            </p>
          </div>
        </div>

        <div className="stack-list">
          <div className="role-demo-status">
            <span className={`role-badge role-${learningRole}`}>
              Сейчас: {learningRole === "student" ? "ученик (демо)" : "преподаватель"}
            </span>
            <button type="button" className="ghost-button" onClick={handleEnterTeacherMode}>
              Режим преподавателя
            </button>
          </div>

          <div className="field">
            <label htmlFor="settings-demo-student">Демо-профиль ученика</label>
            <select
              id="settings-demo-student"
              className="select"
              value={demoStudentId}
              onChange={(event) => setDemoStudentId(event.target.value)}
            >
              <option value="">— выберите ученика —</option>
              {activeStudents.map((student) => (
                <option key={student.id} value={student.id}>
                  {student.name}
                </option>
              ))}
            </select>
            <span className="section-copy">
              Профили учеников создаются автоматически при миграции. Если учеников ещё нет, сначала добавьте ученика в разделе «Ученики».
            </span>
          </div>

          <div className="button-row">
            <button
              type="button"
              className="button"
              onClick={handleEnterStudentMode}
              disabled={!demoStudentId}
            >
              Войти как ученик (демо)
            </button>
            <button
              type="button"
              className="ghost-button"
              disabled={demoBusy}
              onClick={() => void handleSeedDemoCourse()}
            >
              {demoBusy ? "Создаём…" : "Создать демо-курс"}
            </button>
          </div>

          {demoMessage ? <p className="notice" role="status">{demoMessage}</p> : null}
        </div>
      </PanelCard>

      <PanelCard>
        <div className="section-header">
          <div>
            <h3 className="section-title">Резервные копии</h3>
            <p className="section-copy">
              Экспортируйте данные в JSON и восстанавливайте их при необходимости.
            </p>
          </div>
        </div>

        <div className="stack-list">
          <div className="list-row">
            <div>
              <h4 className="list-title">Экспорт</h4>
              <p className="list-copy">Сохранит учеников, уроки, оплаты и настройки.</p>
            </div>
            <button type="button" className="button" onClick={() => void handleExport()}>
              Скачать JSON
            </button>
          </div>

          <div className="list-row">
            <div>
              <h4 className="list-title">Импорт</h4>
              <p className="list-copy">Восстановит все локальные данные из файла резервной копии.</p>
            </div>
            <label htmlFor="settings-backup-file" className="ghost-button" style={{ display: "inline-flex", alignItems: "center" }}>
              Выбрать файл
            </label>
            <input
                id="settings-backup-file"
                type="file"
                accept="application/json"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) {
                    void handleImport(file);
                  }
                }}
            />
          </div>

          {importState ? <span className="tag success" role="status">{importState}</span> : null}
          {importError ? (
            <p className="error-text" role="alert">{importError}</p>
          ) : null}
          <EmptyState
            title="Хранение локальное"
            description="Данные живут в браузере через IndexedDB, поэтому экспорт резервной копии лучше делать регулярно."
          />
        </div>
      </PanelCard>
    </div>
  );
}
