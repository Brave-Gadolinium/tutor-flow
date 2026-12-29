import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Alert, Button, Card, Field, Spinner } from "../../../shared/design";
import { cloudApi, cloudErrorMessage, type CloudAuditEvent, type CloudSession } from "../api/client";
import { AuthLayout } from "./CloudWorkspace";
import { ShowMoreButton, useVisibleItems } from "./ShowMore";

/** Восстановление доступа. Сервер одинаково отвечает для существующей и неизвестной почты. */
export function CloudForgotPasswordPage() {
  const [email, setEmail] = useState(""); const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false); const [error, setError] = useState<string | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy) return; setError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError("Укажите корректный адрес почты."); return; }
    setBusy(true);
    try { await cloudApi.requestPasswordReset(email.trim()); setDone(true); }
    catch (cause) { setError(cloudErrorMessage(cause, "Запрос не подтверждён сервером. Проверьте связь и повторите.")); }
    finally { setBusy(false); }
  }
  return <AuthLayout eyebrow="Восстановление" title="Сбросить пароль" description="Укажите почту аккаунта. Если аккаунт существует, сервер отправит одноразовую ссылку на эту почту; адрес чужому не показывается.">
    {done ? <div className="tf-cloud-form"><Alert tone="success" title="Запрос принят">Если аккаунт с такой почтой существует, письмо отправлено в локальный почтовый ящик стенда. Ссылка действует один час и срабатывает один раз.</Alert><Link className="tf-btn tf-btn--secondary" to="/login">Вернуться ко входу</Link></div>
    : <form className="tf-cloud-form" noValidate onSubmit={(event) => void submit(event)}>
      <Field id="forgot-email" label="Почта" required>{({ id }) => <input id={id} className="tf-input" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} />}</Field>
      {error ? <Alert tone="danger" title="Запрос не отправлен">{error}</Alert> : null}
      <Button type="submit" loading={busy}>Отправить ссылку</Button>
      <Link to="/login">Вернуться ко входу</Link>
    </form>}
  </AuthLayout>;
}

export function CloudResetPasswordPage() {
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const [password, setPassword] = useState(""); const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false); const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy) return; setError(null);
    if (password.length < 12) { setError("Новый пароль должен содержать не менее 12 символов."); return; }
    if (password !== confirm) { setError("Пароли не совпадают."); return; }
    setBusy(true);
    try { await cloudApi.resetPassword(token, password); setPassword(""); setConfirm(""); setDone(true); }
    catch (cause) { setError(cloudErrorMessage(cause, "Пароль не изменён: связь с сервером прервана. Ссылка не использована, повторите отправку формы.")); }
    finally { setBusy(false); }
  }
  return <AuthLayout eyebrow="Новый пароль" title="Восстановление доступа" description="Ссылка одноразовая и действует один час. После смены пароля все прежние входы завершаются.">
    {!token ? <Alert tone="danger" title="Ссылка неполная">В адресе нет токена восстановления. Запросите новое письмо.</Alert>
    : done ? <div className="tf-cloud-form"><Alert tone="success" title="Пароль изменён">Прежние сессии завершены. Войдите с новым паролем.</Alert><Link className="tf-btn tf-btn--primary" to="/login">Войти с новым паролем</Link></div>
    : <form className="tf-cloud-form" noValidate onSubmit={(event) => void submit(event)}>
      <Field id="reset-password" label="Новый пароль" required hint="Не менее 12 символов.">{({ id, describedBy }) => <input id={id} className="tf-input" type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy} aria-describedby={describedBy} />}</Field>
      <Field id="reset-confirm" label="Повторите пароль" required>{({ id }) => <input id={id} className="tf-input" type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} disabled={busy} />}</Field>
      {error ? <Alert tone="danger" title="Пароль не изменён">{error}</Alert> : null}
      <Button type="submit" loading={busy}>Сменить пароль</Button>
      <Link to="/forgot-password">Запросить новую ссылку</Link>
    </form>}
  </AuthLayout>;
}

/** Смена пароля и управление только своими активными сеансами. */
export function CloudAccountSecurity() {
  const [sessions, setSessions] = useState<CloudSession[]>([]); const [loading, setLoading] = useState(true);
  const [audit, setAudit] = useState<CloudAuditEvent[]>([]);
  const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); const [current, setCurrent] = useState(""); const [next, setNext] = useState(""); const [confirm, setConfirm] = useState("");
  async function load() {
    setLoading(true);
    try { const [own, log] = await Promise.all([cloudApi.listSessions(), cloudApi.getAudit(20)]); setSessions(own.sessions); setAudit(log.events); setError(null); }
    catch (cause) { setError(cloudErrorMessage(cause, "Не удалось загрузить сеансы. Проверьте связь и повторите.")); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  async function change(event: FormEvent) {
    event.preventDefault(); if (busy) return; setError(null); setNotice(null);
    if (!current) { setError("Введите текущий пароль."); return; }
    if (next.length < 12) { setError("Новый пароль должен содержать не менее 12 символов."); return; }
    if (next !== confirm) { setError("Новый пароль и подтверждение не совпадают."); return; }
    if (next === current) { setError("Новый пароль должен отличаться от текущего."); return; }
    setBusy(true);
    try { await cloudApi.changePassword(current, next); setCurrent(""); setNext(""); setConfirm(""); setNotice("Пароль изменён. Другие сеансы завершены; этот сеанс остался активным."); await load(); }
    catch (cause) { setError(cloudErrorMessage(cause, "Пароль не изменён: сохранение не подтверждено сервером. Текущий пароль продолжает действовать.")); }
    finally { setBusy(false); }
  }
  async function revoke(id: string, isCurrent: boolean) {
    if (busy) return; setBusy(true); setError(null);
    try { await cloudApi.revokeSession(id); if (isCurrent) { location.assign("/login"); return; } await load(); }
    catch (cause) { setError(cloudErrorMessage(cause, "Сеанс не завершён: сервер не подтвердил действие. Обновите список.")); }
    finally { setBusy(false); }
  }
  async function all() {
    if (busy) return; setBusy(true); setError(null);
    try { await cloudApi.logoutAll(); location.assign("/login"); }
    catch (cause) { setError(cloudErrorMessage(cause, "Сеансы не завершены: сервер не подтвердил действие.")); setBusy(false); }
  }
  const fmt = (value: string) => new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  const actionLabel: Record<string, string> = { "session.login": "Вход в аккаунт", "account.invitation_accepted": "Принято приглашение", "security.password_changed": "Пароль изменён", "security.password_reset": "Пароль восстановлен", "session.all_revoked": "Завершены все сеансы", "session.revoked": "Завершён сеанс" };
  const sessionPage = useVisibleItems(sessions, 10);
  const auditPage = useVisibleItems(audit, 20);
  return <Card className="tf-settings-card">
    <h2>Пароль и безопасность</h2>
    <p className="tf-settings-muted">Смена пароля и завершение сеансов применяются только к вашему аккаунту. Отзыв сессии сразу запрещает использование её токена на сервере.</p>
    {notice ? <Alert tone="success" title="Безопасность аккаунта обновлена">{notice}</Alert> : null}
    {error ? <Alert tone="danger" title="Действие не подтверждено">{error}</Alert> : null}
    <form className="tf-settings-form" noValidate onSubmit={(event) => void change(event)}>
      <Field id="security-current" label="Текущий пароль" required>{({ id }) => <input id={id} className="tf-input" type="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} disabled={busy} />}</Field>
      <Field id="security-new" label="Новый пароль" required hint="От 12 символов; не совпадает с текущим.">{({ id, describedBy }) => <input id={id} className="tf-input" type="password" autoComplete="new-password" value={next} onChange={(event) => setNext(event.target.value)} disabled={busy} aria-describedby={describedBy} />}</Field>
      <Field id="security-confirm" label="Повторите новый пароль" required>{({ id }) => <input id={id} className="tf-input" type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} disabled={busy} />}</Field>
      <div className="tf-settings-actions"><Button type="submit" loading={busy} disabled={!current || !next || !confirm}>Сменить пароль</Button></div>
    </form>
    <hr className="tf-settings-divider" />
    <h2>Активные сеансы</h2>
    {loading ? <div role="status"><Spinner /> Загружаем сеансы…</div> : <><ul className="tf-settings-list">{sessionPage.visibleItems.map((session) => <li key={session.id} className="tf-settings-session"><div><strong>{session.current ? "Текущий сеанс" : "Другой сеанс"}</strong><p className="tf-settings-muted">Создан: {fmt(session.createdAt)}. Действует до: {fmt(session.expiresAt)}.</p></div><Button type="button" variant="secondary" disabled={busy} onClick={() => void revoke(session.id, session.current)}>{session.current ? "Выйти здесь" : "Завершить сеанс"}</Button></li>)}</ul><ShowMoreButton remaining={sessionPage.remaining} pageSize={10} onClick={sessionPage.showMore}/></>}
    <div className="tf-settings-actions"><Button type="button" variant="secondary" disabled={busy || loading} onClick={() => void all()}>Завершить все сеансы</Button><Button type="button" variant="secondary" disabled={busy || loading} onClick={() => void load()}>Обновить список</Button></div>
    <hr className="tf-settings-divider" />
    <h2>Журнал безопасности</h2>
    <p className="tf-settings-muted">Последние 20 значимых действий вашего аккаунта. Журнал хранится только на сервере и не содержит паролей или токенов.</p>
    {loading ? <p role="status">Загружаем журнал…</p> : audit.length === 0 ? <p className="tf-settings-muted">Значимых действий пока нет.</p> : <><ol className="tf-settings-list" aria-label="Журнал безопасности">{auditPage.visibleItems.map((event) => <li key={event.id} className="tf-settings-session"><div><strong>{actionLabel[event.action] ?? "Действие с аккаунтом"}</strong><p className="tf-settings-muted">{fmt(event.createdAt)}{event.action === "session.revoked" && event.metadata.revokedCurrent ? " · текущий сеанс завершён" : ""}</p></div></li>)}</ol><ShowMoreButton remaining={auditPage.remaining} pageSize={20} onClick={auditPage.showMore}/></>}
  </Card>;
}
