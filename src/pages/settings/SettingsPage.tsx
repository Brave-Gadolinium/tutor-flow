import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { db } from "../../shared/db/appDb";
import { defaultSettings } from "../../entities/settings/model";
import { exportJson, importJson } from "../../shared/services/backupService";
import { EmptyState, PanelCard } from "../../shared/ui/components";

const settingsSchema = z.object({
  reminderMinutes: z.number().min(1).max(60),
  reminderMode: z.enum(["banner-and-browser", "banner", "browser"]),
  timeFormat: z.enum(["24h", "12h"]),
});

type SettingsFormValues = z.infer<typeof settingsSchema>;

export function SettingsPage() {
  const settings = useLiveQuery(() => db.settings.get("app"), []);
  const [importState, setImportState] = useState("");
  const notificationPermission =
    typeof window !== "undefined" && "Notification" in window
      ? Notification.permission
      : "unsupported";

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
    await db.settings.put({
      id: "app",
      ...values,
    });
  });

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
    const text = await file.text();
    await importJson(text);
    setImportState("Импорт завершен. Данные восстановлены.");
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
              <p className="list-copy">Текущий статус: {notificationPermission}</p>
            </div>
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                if (typeof window !== "undefined" && "Notification" in window) {
                  void Notification.requestPermission();
                }
              }}
            >
              Запросить доступ
            </button>
          </div>

          <div className="button-row" style={{ justifyContent: "flex-end" }}>
            <button type="submit" className="button" disabled={isSubmitting}>
              Сохранить настройки
            </button>
          </div>
        </form>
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
            <label className="ghost-button" style={{ display: "inline-flex", alignItems: "center" }}>
              Выбрать файл
              <input
                type="file"
                accept="application/json"
                style={{ display: "none" }}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) {
                    void handleImport(file);
                  }
                }}
              />
            </label>
          </div>

          {importState ? <span className="tag success">{importState}</span> : null}
          <EmptyState
            title="Хранение локальное"
            description="Данные живут в браузере через IndexedDB, поэтому экспорт резервной копии лучше делать регулярно."
          />
        </div>
      </PanelCard>
    </div>
  );
}
