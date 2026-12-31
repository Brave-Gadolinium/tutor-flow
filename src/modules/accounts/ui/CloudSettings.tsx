import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Card, Field, Icon, Spinner } from "../../../shared/design";
import { Link } from "react-router-dom";
import {
  ApiError, cloudApi, cloudErrorMessage,
  type CloudOccurrence, type CloudReminderMode, type CloudUser, type CloudUserSettings,
} from "../api/client";
import { cloudReminderCandidates, formatReminderTime, type CloudReminderCandidate } from "./cloudReminder";
import { CloudGate } from "./CloudWorkspace";
import { CloudAccountSecurity } from "./CloudAccountSecurity";
import "./cloudSettings.css";

const defaults: CloudUserSettings = { reminderMinutes: 10, reminderMode: "banner-and-browser", timeFormat: "24h", updatedAt: null };
type PermissionStatus = NotificationPermission | "unsupported";
function readPermission(): PermissionStatus {
  return typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported";
}
const permissionCopy: Record<PermissionStatus, string> = {
  default: "Разрешите уведомления, чтобы получать напоминания о занятиях.",
  granted: "Уведомления разрешены.",
  denied: "Уведомления запрещены. Баннер в приложении продолжит работать; разрешение можно изменить в настройках сайта.",
  unsupported: "В этом браузере недоступны уведомления. Баннер в приложении продолжит работать.",
};
const modeCopy: Record<CloudReminderMode, string> = {
  "banner-and-browser": "Баннер в кабинете и браузерное уведомление, если оно разрешено.",
  banner: "Только баннер в открытом кабинете.",
  browser: "Только браузерное уведомление, если оно разрешено.",
};

/** Личные настройки серверного пользователя. userId не передаётся: владелец определяется сессией. */
export function CloudSettingsWorkspace() {
  const [original, setOriginal] = useState<CloudUserSettings>(defaults);
  const [minutes, setMinutes] = useState("10");
  const [mode, setMode] = useState<CloudReminderMode>("banner-and-browser");
  const [timeFormat, setTimeFormat] = useState<"24h" | "12h">("24h");
  const [loading, setLoading] = useState(true), [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null), [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null), [permission, setPermission] = useState<PermissionStatus>(readPermission);
  const [stale, setStale] = useState(false);
  const seq = useRef(0);

  async function load(silent = false) {
    const current = ++seq.current; if (!silent) setLoading(true);
    try {
      const result = await cloudApi.getSettings(); if (current !== seq.current) return;
      const s = result.settings; setOriginal(s); setMinutes(String(s.reminderMinutes)); setMode(s.reminderMode); setTimeFormat(s.timeFormat);
      setError(null); setStale(false);
    } catch (cause) {
      if (current !== seq.current) return;
      setError(cloudErrorMessage(cause, "Не удалось загрузить настройки.")); if (original) setStale(true);
    } finally { if (current === seq.current) setLoading(false); }
  }
  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  useEffect(() => {
    const refreshPermission = () => setPermission(readPermission());
    window.addEventListener("focus", refreshPermission);
    return () => window.removeEventListener("focus", refreshPermission);
  }, []);

  async function save(event: FormEvent) {
    event.preventDefault(); if (saving) return;
    setNotice(null); setFormError(null);
    const value = Number(minutes);
    if (!Number.isInteger(value) || value < 1 || value > 60) { setFormError("Укажите целое число минут от 1 до 60."); return; }
    setSaving(true);
    try {
      const result = await cloudApi.saveSettings({ reminderMinutes: value, reminderMode: mode, timeFormat });
      setOriginal(result.settings); setMinutes(String(result.settings.reminderMinutes)); setMode(result.settings.reminderMode); setTimeFormat(result.settings.timeFormat);
      setNotice("Настройки сохранены.");
      window.dispatchEvent(new Event("tf-cloud-settings-updated"));
    } catch (cause) {
      setFormError(cause instanceof ApiError && cause.code === "NETWORK_ERROR"
        ? "Не удалось сохранить настройки. Проверьте связь и повторите попытку."
        : cloudErrorMessage(cause, "Не удалось сохранить настройки."));
    } finally { setSaving(false); }
  }
  async function requestPermission() {
    if (permission === "unsupported" || typeof window === "undefined" || !("Notification" in window)) return;
    try { setPermission(await Notification.requestPermission()); } catch { setPermission("denied"); }
  }
  const dirty = Number(minutes) !== original.reminderMinutes || mode !== original.reminderMode || timeFormat !== original.timeFormat;

  if (loading) return <div className="tf-settings-shell"><Spinner /><span className="tf-settings-loading" role="status">Загружаем настройки…</span></div>;
  return (
    <div className="tf-settings">
      <div className="tf-page-head">
        <div><p className="tf-eyebrow">Личные настройки</p><h1 className="tf-page-title">Настройки и напоминания</h1>
          <p className="tf-page-lead">Выберите время, формат и способ напоминания о занятиях. Настройки применяются только к вашему аккаунту.</p></div>
      </div>
      {error ? <Alert tone={stale ? "warning" : "danger"} title={stale ? "Показаны последние загруженные настройки" : "Настройки недоступны"}>{error}</Alert> : null}
      <div className="tf-settings-grid">
        <Card className="tf-settings-card">
          <h2>Когда и как напоминать</h2>
          <p className="tf-settings-muted">Напоминание появится в кабинете, а при разрешении уведомлений может также прийти как уведомление браузера.</p>
          <form className="tf-settings-form" noValidate onSubmit={(e) => void save(e)}>
            <Field id="cloud-settings-minutes" label="Напоминать за, минут" required hint="Целое число от 1 до 60.">
              {({ id, describedBy }) => <input id={id} className="tf-input" type="number" min={1} max={60} step={1} inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} aria-describedby={describedBy} disabled={saving} />}
            </Field>
            <Field id="cloud-settings-mode" label="Способ напоминания" required hint={modeCopy[mode]}>
              {({ id, describedBy }) => (
                <select id={id} className="tf-input" value={mode} onChange={(e) => setMode(e.target.value as CloudReminderMode)} aria-describedby={describedBy} disabled={saving}>
                  <option value="banner-and-browser">Браузерное уведомление + баннер</option>
                  <option value="banner">Только баннер в приложении</option>
                  <option value="browser">Только браузерное уведомление</option>
                </select>
              )}
            </Field>
            <Field id="cloud-settings-time" label="Формат времени в напоминаниях" required>
              {({ id }) => <select id={id} className="tf-input" value={timeFormat} onChange={(e) => setTimeFormat(e.target.value as "24h" | "12h")} disabled={saving}>
                <option value="24h">24 часа</option><option value="12h">12 часов</option>
              </select>}
            </Field>
            {formError ? <Alert tone={formError.startsWith("Сохранение не подтверждено") ? "warning" : "danger"} title={formError.startsWith("Сохранение не подтверждено") ? "Сохранение не подтверждено" : "Проверьте настройки"}>{formError}</Alert> : null}
            {notice ? <Alert tone="success" title="Сохранено">{notice}</Alert> : null}
            <div className="tf-settings-actions">
              <Button type="submit" loading={saving} disabled={!dirty}>Сохранить настройки</Button>
              <Button type="button" variant="secondary" disabled={saving || !dirty} onClick={() => { setMinutes(String(original.reminderMinutes)); setMode(original.reminderMode); setTimeFormat(original.timeFormat); setFormError(null); setNotice(null); }}>Отменить изменения</Button>
            </div>
            {original.updatedAt ? <p className="tf-settings-muted">Последнее сохранение: {new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" }).format(new Date(original.updatedAt))}.</p> : <p className="tf-settings-muted">Личная настройка ещё не сохранялась — используются значения по умолчанию.</p>}
          </form>
        </Card>
        <Card className="tf-settings-card">
          <h2>Уведомления браузера</h2>
          <p className="tf-settings-status"><strong>Статус:</strong> {permission === "granted" ? "разрешено" : permission === "denied" ? "запрещено" : permission === "unsupported" ? "не поддерживается" : "не запрошено"}</p>
          <p className="tf-settings-muted" role="status">{permissionCopy[permission]}</p>
          <div className="tf-settings-actions">
            {permission !== "unsupported" ? <Button type="button" variant="secondary" onClick={() => void requestPermission()} disabled={permission === "granted"}>{permission === "granted" ? "Разрешение уже выдано" : permission === "denied" ? "Запросить повторно" : "Разрешить уведомления"}</Button> : null}
          </div>
          <hr className="tf-settings-divider" />
          <h2>Обновление настроек</h2>
          <p className="tf-settings-muted">Каждое занятие напомнит о себе один раз. Если преподаватель изменил расписание, обновите настройки.</p>
          <Button type="button" variant="secondary" onClick={() => void load(true)}>Обновить настройки</Button>
        </Card>
      </div>
      <CloudAccountSecurity />
    </div>
  );
}

/** Баннер и браузерные напоминания в открытой вкладке. Не использует Dexie и не работает в фоне после закрытия. */
export function CloudReminderCenter({ user }: { user: CloudUser }) {
  const [settings, setSettings] = useState<CloudUserSettings>(defaults);
  const [banners, setBanners] = useState<CloudReminderCandidate[]>([]);
  const seen = useRef(new Set<string>());
  const seq = useRef(0);

  const loadSettings = useCallback(async () => {
    try { const result = await cloudApi.getSettings(); setSettings(result.settings); } catch { /* кабинет покажет сетевую ошибку своих данных; напоминания остаются на безопасных значениях */ }
  }, []);
  useEffect(() => {
    void loadSettings();
    const changed = () => void loadSettings();
    window.addEventListener("tf-cloud-settings-updated", changed);
    return () => window.removeEventListener("tf-cloud-settings-updated", changed);
  }, [loadSettings]);

  useEffect(() => {
    let disposed = false;
    const tick = async () => {
      const current = ++seq.current; const now = Date.now();
      try {
        const from = new Date(now - 60_000).toISOString(), to = new Date(now + 61 * 60_000).toISOString();
        const result = user.role === "teacher" ? await cloudApi.listSchedule(from, to) : await cloudApi.mySchedule(from, to);
        if (disposed || current !== seq.current) return;
        const lessons: CloudOccurrence[] = result.occurrences;
        const found = cloudReminderCandidates(lessons, now, settings.reminderMinutes, seen.current);
        for (const candidate of found) {
          seen.current.add(candidate.key);
          if (settings.reminderMode !== "browser") setBanners((old) => old.some((b) => b.key === candidate.key) ? old : [...old, candidate]);
          if (settings.reminderMode !== "banner" && "Notification" in window && Notification.permission === "granted") {
            try { new Notification(`Через ${candidate.minutesLeft} мин: ${candidate.title}`, { body: `${formatReminderTime(candidate.startsAt, settings.timeFormat)} · ${candidate.participantCount} участн.` }); } catch { /* браузер мог отозвать разрешение */ }
          }
        }
      } catch { /* тикающее напоминание не блокирует кабинет; следующий тик повторит попытку */ }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 60_000);
    const visibility = () => { if (document.visibilityState === "visible") void tick(); };
    document.addEventListener("visibilitychange", visibility);
    return () => { disposed = true; window.clearInterval(timer); document.removeEventListener("visibilitychange", visibility); };
  }, [settings, user.role]);

  if (banners.length === 0) return null;
  return <div className="tf-reminder-banners" aria-label="Напоминания о занятиях">{banners.map((b) => (
    <div className="tf-reminder-banner" role="status" key={b.key}>
      <Icon name="today" size={19} />
      <div><strong>{b.minutesLeft <= 0 ? "Занятие начинается" : `Через ${b.minutesLeft} мин: ${b.title}`}</strong><p>{formatReminderTime(b.startsAt, settings.timeFormat)} · {b.participantCount} участн.</p></div>
      <Button type="button" variant="secondary" size="sm" onClick={() => setBanners((old) => old.filter((x) => x.key !== b.key))}>Скрыть напоминание</Button>
    </div>
  ))}</div>;
}

// CloudGate сам предоставляет единственную оболочку CloudShell и сессию; страницы только передают содержимое.
export function CloudSettingsTeacherPage() { return <CloudGate role="teacher"><CloudSettingsWorkspace /></CloudGate>; }
export function CloudSettingsStudentPage() { return <CloudGate role="student"><CloudSettingsWorkspace /></CloudGate>; }
export function CloudSettingsPage() { return <CloudGate role="any"><CloudSettingsWorkspace /></CloudGate>; }

export function CloudNotFound() {
  return <main className="tf-settings-notfound"><p className="tf-eyebrow">404</p><h1>Страница не найдена</h1><p>Проверьте адрес. Серверный кабинет доступен по ссылкам ниже.</p><div className="tf-settings-actions"><Link className="tf-btn tf-btn--primary" to="/login">Ко входу</Link><Link className="tf-btn tf-btn--secondary" to="/app/teacher">Кабинет преподавателя</Link><Link className="tf-btn tf-btn--secondary" to="/app/student">Кабинет ученика</Link></div></main>;
}
export function CloudRetry() { return <div className="tf-settings-shell"><Alert tone="danger" title="Не удалось открыть раздел">{cloudErrorMessage(null, "Попробуйте обновить страницу или вернуться в кабинет.")}</Alert><Button onClick={() => location.reload()}>Повторить</Button></div>; }
