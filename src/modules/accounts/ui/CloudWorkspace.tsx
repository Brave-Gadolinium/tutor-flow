import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { Alert, Button, Card, Field, Icon, Spinner, StateMessage } from "../../../shared/design";
import { buildIsoFromDateAndTime, formatDateOnly, formatDateTime } from "../../../shared/lib/date";
import { formatCurrency } from "../../../shared/lib/currency";
import {
  ApiError,
  cloudApi,
  cloudErrorMessage,
  type CloudHomeworkAssignment,
  type CloudInvitation,
  type CloudLesson,
  type CloudStudent,
  type CloudStudentDetail,
  type CloudUser,
} from "../api/client";
import { CloudScheduleWorkspace, StudentSchedulePanel } from "./CloudSchedule";
import { CloudFinancePanel } from "./CloudFinance";
import { CloudReminderCenter } from "./CloudSettings";
import { ShowMoreButton, useVisibleItems } from "./ShowMore";
import { StudentAdventureHeader } from "./StudentAdventureHeader";
import { StudentAvatarArt, StudentPixelArt } from "./StudentPixelArt";
import { useStudentAppearance } from "./useStudentAppearance";
import "./cloudDirectory.css";
import "./cloudWorkspace.css";
import "./studentAdventureShell.css";

type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info";
const StudentAdventureCourse = lazy(() => import("./StudentAdventureCourse").then((module) => ({ default: module.StudentAdventureCourse })));

export function Badge({ tone = "neutral", children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`tf-badge tf-badge--${tone}`}>{children}</span>;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "У";
  return parts.slice(0, 2).map((part) => Array.from(part)[0]?.toUpperCase() ?? "").join("");
}

function Brand({ caption, adventure = false }: { caption: string; adventure?: boolean }) {
  return (
    <span className="tf-cloud-brand">
      {adventure ? <StudentPixelArt name="sword" className="tf-student-brand-art" /> : <span className="tf-brand__mark" aria-hidden="true">TF</span>}
      <span className="tf-brand__name">
        Tutor Flow
        <small>{caption}</small>
      </span>
    </span>
  );
}

export function AuthLayout({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="tf-app tf-cloud-auth">
      <main className="tf-cloud-auth__card">
        <div className="tf-cloud-auth__content">
          <div className="tf-cloud-auth__brand"><Brand caption="Портал приключений" /></div>
          <p className="tf-page-eyebrow">{eyebrow}</p>
          <h1 className="tf-cloud-auth__title">{title}</h1>
          <p className="tf-cloud-auth__lead">{description}</p>
          {children}
          <p className="tf-cloud-auth__foot">Твой путь и результаты сохраняются.</p>
        </div>
        <div className="tf-cloud-auth__world" aria-hidden="true"><div className="tf-cloud-auth__sun"/><div className="tf-cloud-auth__island"/><StudentPixelArt name="hero"/><StudentPixelArt name="fox"/><StudentPixelArt name="chest"/></div>
      </main>
    </div>
  );
}

export function CloudLoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submittingRef.current) return;
    setError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Укажите корректный адрес почты.");
      return;
    }
    if (!password) {
      setError("Введите пароль.");
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const result = await cloudApi.login(email.trim(), password);
      if (result.user.role === "teacher" || result.user.role === "student") {
        navigate(result.user.role === "teacher" ? "/app/teacher" : "/app/student", { replace: true });
      } else {
        await cloudApi.logout().catch(() => undefined);
        setError("Веб-интерфейс администратора пока не входит в первый сценарий.");
      }
    } catch (cause) {
      setError(cloudErrorMessage(cause, "Не удалось войти. Повторите попытку."));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      eyebrow="Вход"
      title="Войти в Tutor Flow"
      description="Преподаватель и ученик входят под своими аккаунтами. После входа каждый увидит только разрешённые ему данные."
    >
      <form className="tf-cloud-form" noValidate onSubmit={(event) => void handleSubmit(event)}>
        <Field id="cloud-login-email" label="Почта" required>
          {({ id, describedBy }) => (
            <input
              id={id}
              className="tf-input"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              disabled={submitting}
              aria-describedby={describedBy}
            />
          )}
        </Field>
        <Field id="cloud-login-password" label="Пароль" required>
          {({ id, describedBy }) => (
            <input
              id={id}
              className="tf-input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={submitting}
              aria-describedby={describedBy}
            />
          )}
        </Field>
        {error ? <Alert tone="danger" title="Вход не выполнен">{error}</Alert> : null}
        <Button type="submit" loading={submitting}>Войти</Button>
        <Link to="/forgot-password">Забыли пароль?</Link>
      </form>
    </AuthLayout>
  );
}

export function CloudJoinPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const token = new URLSearchParams(location.search).get("token") ?? "";
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submittingRef.current) return;
    setError(null);
    if (token.length < 32) {
      setError("Ссылка-приглашение неполная. Откройте её целиком или попросите преподавателя создать новую.");
      return;
    }
    if (password.length < 12) {
      setError("Пароль должен содержать не менее 12 символов.");
      return;
    }
    if (password !== repeat) {
      setError("Пароли не совпадают.");
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const result = await cloudApi.acceptInvite(token, password);
      navigate(result.user.role === "student" ? "/app/student" : "/app", { replace: true });
    } catch (cause) {
      setError(cloudErrorMessage(cause, "Не удалось принять приглашение. Возможно, ссылка уже использована."));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      eyebrow="Приглашение преподавателя"
      title="Создать пароль ученика"
      description="Задайте пароль для входа в свой аккаунт. Аккаунт ученика создаётся только по действующему приглашению."
    >
      <form className="tf-cloud-form" noValidate onSubmit={(event) => void handleSubmit(event)}>
        {token.length < 32 ? (
          <Alert tone="warning" title="Ссылка неполная">Попросите преподавателя создать новое приглашение.</Alert>
        ) : null}
        <Field id="cloud-join-password" label="Пароль" required hint="Не менее 12 символов.">
          {({ id, describedBy }) => (
            <input
              id={id}
              className="tf-input"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={submitting}
              aria-describedby={describedBy}
            />
          )}
        </Field>
        <Field id="cloud-join-repeat" label="Повторите пароль" required>
          {({ id }) => (
            <input
              id={id}
              className="tf-input"
              type="password"
              autoComplete="new-password"
              value={repeat}
              onChange={(event) => setRepeat(event.target.value)}
              disabled={submitting}
            />
          )}
        </Field>
        {error ? <Alert tone="danger" title="Не удалось создать аккаунт">{error}</Alert> : null}
        <Button type="submit" loading={submitting} disabled={token.length < 32}>Принять приглашение</Button>
      </form>
    </AuthLayout>
  );
}

interface CloudContextValue {
  user: CloudUser;
  logout: () => Promise<void>;
  unauthorized: () => void;
}

const CloudContext = createContext<CloudContextValue | null>(null);

function useCloud(): CloudContextValue {
  const value = useContext(CloudContext);
  if (!value) throw new Error("Cloud context is unavailable");
  return value;
}

/** Сессия уже проверенного серверного кабинета: без повторного запроса и без раскрытия чужих данных. */
export function useCloudSession(): CloudContextValue { return useCloud(); }

export function CloudShell({
  user,
  onLogout,
  children,
}: {
  user: CloudUser;
  onLogout: () => Promise<void>;
  children: ReactNode;
}) {
  const home = user.role === "teacher" ? "/app/teacher" : "/app/student";
  const isTeacher = user.role === "teacher";
  const location = useLocation();
  const studentsActive = location.pathname === "/app/teacher" || location.pathname.startsWith("/app/teacher/students");
  const scheduleActive = location.pathname.startsWith("/app/teacher/schedule");
  const overviewActive = location.pathname.startsWith("/app/teacher/overview");
  const analyticsActive = location.pathname.startsWith("/app/teacher/analytics");
  const coursesActive = location.pathname.startsWith("/app/teacher/courses");
  return (
    <div className={`tf-app tf-shell tf-cloud${isTeacher ? "" : " tf-student-adventure"}`} data-direction="paper" data-testid="cloud-shell">
      <a className="tf-skip-link" href="#cloud-main">Перейти к содержимому</a>
      <aside className="tf-cloud-sidebar" aria-label="Навигация аккаунта">
        <Link to={home} className="tf-cloud-brand-link">
          <Brand adventure={!isTeacher} caption={isTeacher ? "Кабинет преподавателя" : "Кабинет ученика"} />
        </Link>
        {isTeacher && <div className="tf-workspace-card">
          <p className="tf-workspace-card__kicker">Серверный аккаунт</p>
          <p className="tf-workspace-card__title">{isTeacher ? "Преподаватель" : "Ученик"}</p>
          <p className="tf-workspace-card__hint">Общие данные · вход подтверждён</p>
        </div>}
        <nav className="tf-nav" aria-label="Разделы">
            <Link to={home} className="tf-nav-item" aria-current={isTeacher ? (studentsActive ? "page" : undefined) : (location.pathname === "/app/student" && !["profile", "schedule"].includes(new URLSearchParams(location.search).get("view") ?? "") ? "page" : undefined)}>
            <span className="tf-nav-item__icon"><Icon name={isTeacher ? "students" : "map"} size={19} /></span>
            <span className="tf-nav-item__text">
              <span className="tf-nav-item__label">{isTeacher ? "Мои ученики" : "Карта мира"}</span>
              {isTeacher && <span className="tf-nav-item__hint">доступ и карточки</span>}
            </span>
          </Link>
          {isTeacher ? (
            <><Link to="/app/teacher/overview" className="tf-nav-item" aria-current={overviewActive ? "page" : undefined}>
              <span className="tf-nav-item__icon"><Icon name="today" size={19} /></span>
              <span className="tf-nav-item__text">
                <span className="tf-nav-item__label">Сводка</span>
                <span className="tf-nav-item__hint">сегодня и 7 дней</span>
              </span>
            </Link><Link to="/app/teacher/schedule" className="tf-nav-item" aria-current={scheduleActive ? "page" : undefined}>
              <span className="tf-nav-item__icon"><Icon name="calendar" size={19} /></span>
              <span className="tf-nav-item__text">
                <span className="tf-nav-item__label">Расписание</span>
                <span className="tf-nav-item__hint">занятия и серии</span>
              </span>
            </Link><Link to="/app/teacher/analytics" className="tf-nav-item" aria-current={analyticsActive ? "page" : undefined}>
              <span className="tf-nav-item__icon"><Icon name="analytics" size={19} /></span>
              <span className="tf-nav-item__text">
                <span className="tf-nav-item__label">Аналитика</span>
                <span className="tf-nav-item__hint">оплаты по периодам</span>
              </span>
            </Link><Link to="/app/teacher/courses" className="tf-nav-item" aria-current={coursesActive ? "page" : undefined}>
              <span className="tf-nav-item__icon"><Icon name="sparkles" size={19} /></span>
              <span className="tf-nav-item__text">
                <span className="tf-nav-item__label">Курсы</span>
                <span className="tf-nav-item__hint">маршруты и прогресс</span>
              </span>
            </Link><Link to="/app/teacher/question-bank" className="tf-nav-item" data-testid="nav-question-bank" aria-current={location.pathname.startsWith("/app/teacher/question-bank") ? "page" : undefined}>
              <span className="tf-nav-item__icon" aria-hidden="true"><Icon name="homework" size={19} /></span>
              <span className="tf-nav-item__text">
                <span className="tf-nav-item__label">Банк вопросов</span>
                <span className="tf-nav-item__hint">личные вопросы для тестов</span>
              </span>
            </Link><Link to="/app/teacher/homework" className="tf-nav-item" aria-current={location.pathname.startsWith("/app/teacher/homework") ? "page" : undefined}>
              <span className="tf-nav-item__icon" aria-hidden="true"><Icon name="clipboard" /></span>
              <span className="tf-nav-item__label">Домашние задания</span>
            </Link>
            <Link to="/app/teacher/rewards" className="tf-nav-item" aria-current={location.pathname.startsWith("/app/teacher/rewards") ? "page" : undefined}>
              <span className="tf-nav-item__icon"><Icon name="bag" size={19} /></span>
              <span className="tf-nav-item__text">
                <span className="tf-nav-item__label">Награды</span>
                <span className="tf-nav-item__hint">посещаемость и прогресс</span>
              </span>
            </Link>
            <Link to="/app/teacher/shop" className="tf-nav-item" aria-current={location.pathname.startsWith("/app/teacher/shop") ? "page" : undefined}>
              <span className="tf-nav-item__icon" aria-hidden="true"><Icon name="courses" /></span>
              <span className="tf-nav-item__label">Босс и магазин</span>
            </Link></>
          ) : (<>
            <Link to="/app/student/courses?view=skills" className="tf-nav-item" aria-current={location.pathname.startsWith("/app/student/courses") && new URLSearchParams(location.search).get("view") === "skills" ? "page" : undefined}>
              <span className="tf-nav-item__icon"><Icon name="trophy" size={19} /></span>
              <span className="tf-nav-item__text">
                <span className="tf-nav-item__label">Навыки</span>
              </span>
            </Link>
            <Link to="/app/student/homework" className="tf-nav-item" aria-current={location.pathname.startsWith("/app/student/homework") ? "page" : undefined}>
              <span className="tf-nav-item__icon" aria-hidden="true"><Icon name="courses" /></span>
              <span className="tf-nav-item__label">Задания</span>
            </Link>
            <Link to="/app/student/shop?view=inventory" className="tf-nav-item" aria-current={location.pathname.startsWith("/app/student/shop") ? "page" : undefined}>
              <span className="tf-nav-item__icon"><Icon name="courses" size={19} /></span>
              <span className="tf-nav-item__text">
                <span className="tf-nav-item__label">Инвентарь</span>
              </span>
            </Link>
            <Link to="/app/student/rewards" className="tf-nav-item" aria-current={location.pathname.startsWith("/app/student/rewards") ? "page" : undefined}>
              <span className="tf-nav-item__icon"><Icon name="courses" size={19} /></span>
              <span className="tf-nav-item__label">Достижения</span>
            </Link></>
          )}
          <Link to="/app/settings" className="tf-nav-item" aria-current={location.pathname === "/app/settings" ? "page" : undefined}>
            <span className="tf-nav-item__icon"><Icon name="settings" size={19} /></span>
            <span className="tf-nav-item__text">
              <span className="tf-nav-item__label">Настройки</span>
              <span className="tf-nav-item__hint">напоминания и время</span>
            </span>
          </Link>
        </nav>
        {!isTeacher && <Link className="tf-student-daily-gift" to="/app/student/rewards" aria-label="Открыть подарок дня">
          <StudentPixelArt name="chest" />
          <strong>Подарок дня</strong>
        </Link>}
        <div className="tf-cloud-sidebar__foot">
          {isTeacher ? <span className="tf-cloud-email">{user.email}</span> : null}
          <Button variant="secondary" size="sm" onClick={() => void onLogout()}>Выйти</Button>
        </div>
      </aside>
      <div className="tf-workspace">
        <CloudReminderCenter user={user} />
        {isTeacher ? <>
          <header className="tf-cloud-mobile"><Link to={home} className="tf-cloud-brand-link"><Brand caption="Сервер" /></Link><Button variant="secondary" size="sm" onClick={() => void onLogout()}>Выйти</Button></header>
          <header className="tf-cloud-topbar" aria-label="Текущий аккаунт и дата"><span className="tf-date">{formatDateOnly(new Date())}</span><div className="tf-cloud-topbar__account"><span className="tf-cloud-email">{user.email}</span><Button variant="secondary" size="sm" onClick={() => void onLogout()}>Выйти</Button></div></header>
        </> : <header className="tf-adventure-topbar" aria-label="Профиль и игровой прогресс"><StudentAdventureHeader /></header>}
        <main id="cloud-main" className="tf-main tf-cloud-main" tabIndex={-1}>{children}</main>
      </div>
    </div>
  );
}

export function CloudGate({ role, children }: { role: "teacher" | "student" | "any"; children: ReactNode }) {
  const navigate = useNavigate();
  const [user, setUser] = useState<CloudUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void cloudApi.me()
      .then((result) => {
        if (cancelled) return;
        setUser(result.user);
        setUnauthenticated(false);
      })
      .catch((cause) => {
        if (cancelled) return;
        if (cause instanceof ApiError && cause.status === 401) setUnauthenticated(true);
        else setError(cloudErrorMessage(cause, "Не удалось получить данные аккаунта."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [retryToken]);

  const logout = useCallback(async () => {
    try {
      await cloudApi.logout();
    } catch {
      // Выход из интерфейса не должен зависеть от доступности сети.
    }
    setUser(null);
    navigate("/login", { replace: true });
  }, [navigate]);
  const unauthorized = useCallback(() => {
    setUser(null);
    navigate("/login", { replace: true });
  }, [navigate]);

  if (unauthenticated) return <Navigate to="/login" replace />;
  if (loading) {
    return (
      <div className="tf-app tf-cloud-center" role="status">
        <Spinner /><span>Загружаем ваш кабинет…</span>
      </div>
    );
  }
  if (error || !user) {
    return (
      <div className="tf-app tf-cloud-center">
        <Card>
          <StateMessage
            tone="danger"
            icon="alert"
            title="Не удалось загрузить кабинет"
            description={error ?? "Проверьте подключение и повторите."}
            action={<Button variant="secondary" onClick={() => setRetryToken((value) => value + 1)}>Повторить</Button>}
          />
        </Card>
      </div>
    );
  }
  if (role !== "any" && user.role !== role) {
    if (user.role === "student") return <Navigate to="/app/student" replace />;
    if (user.role === "teacher") return <Navigate to="/app/teacher" replace />;
    return (
      <div className="tf-app tf-cloud-center">
        <Card>
          <StateMessage
            title="Интерфейс администратора пока не входит в первый сценарий"
            description="Административные права нельзя получить выбором роли. Выйдите из аккаунта."
            action={<Button variant="secondary" onClick={() => void logout()}>Выйти</Button>}
          />
        </Card>
      </div>
    );
  }
  return (
    <CloudContext.Provider value={{ user, logout, unauthorized }}>
      <CloudShell user={user} onLogout={logout}>{children}</CloudShell>
    </CloudContext.Provider>
  );
}

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  action,
}: {
  eyebrow: string;
  title: string;
  subtitle: string;
  action?: ReactNode;
}) {
  return (
    <header className="tf-page-head">
      <div>
        <p className="tf-page-eyebrow">{eyebrow}</p>
        <h1 className="tf-page-title">{title}</h1>
        <p className="tf-page-subtitle">{subtitle}</p>
      </div>
      {action ? <div className="tf-page-actions">{action}</div> : null}
    </header>
  );
}

function InvitationPanel({
  invitation,
  onCopy,
  copied,
  copyError,
}: {
  invitation: CloudInvitation;
  onCopy: (link: string) => void;
  copied: boolean;
  copyError: string | null;
}) {
  const link = `${window.location.origin}${invitation.path}`;
  return (
    <Card className="tf-cloud-invite" aria-labelledby="cloud-invite-title">
      <p className="tf-page-eyebrow">Доступ ученика</p>
      <h2 id="cloud-invite-title" className="tf-section-title">Приглашение создано</h2>
      <p className="tf-cloud-muted">
        Ссылка действует 7 дней и показывается один раз. Передайте её ученику удобным способом:
        автоматическая отправка писем пока не настроена. Новая ссылка отменяет предыдущую.
      </p>
      <div className="tf-cloud-invite__row">
        <label className="tf-cloud-visually-hidden" htmlFor="cloud-invite-link">Ссылка-приглашение для ученика</label>
        <input id="cloud-invite-link" className="tf-input" readOnly value={link}
          onFocus={(event) => event.currentTarget.select()} />
        <Button variant="secondary" onClick={() => onCopy(link)}>Скопировать ссылку</Button>
      </div>
      <p className="tf-cloud-muted" role={copied || copyError ? "status" : undefined}>
        {copied ? "Ссылка скопирована в буфер обмена." : null}
        {copyError}
        {!copied && !copyError ? `Приглашение для ${invitation.email} · действует до ${formatDateTime(invitation.expiresAt)}` : null}
      </p>
    </Card>
  );
}

function lessonStatus(lesson: CloudLesson): { label: string; tone: BadgeTone } {
  if (lesson.status === "completed") return { label: "Завершён", tone: "success" };
  if (lesson.status === "cancelled") return { label: "Отменён", tone: "neutral" };
  return { label: "Запланирован", tone: "info" };
}

function CloudLessons({ lessons }: { lessons: CloudLesson[] }) {
  const page = useVisibleItems(lessons, 4);
  if (lessons.length === 0) {
    return (
      <StateMessage
        icon="calendar"
        title="Занятий пока нет"
        description="Преподаватель ещё не назначил занятий. Когда урок появится, он отобразится здесь."
      />
    );
  }
  return (
    <>
      <ul className="tf-activity-list tf-cloud-lessons">
        {page.visibleItems.map((lesson) => {
        const view = lessonStatus(lesson);
        return (
          <li key={lesson.id} className="tf-lesson-row tf-cloud-lesson">
            <span className="tf-lesson-row__top">
              <span className="tf-lesson-row__title">{lesson.title}</span>
              <Badge tone={view.tone}>{view.label}</Badge>
            </span>
            <span className="tf-lesson-row__meta">{formatDateTime(lesson.startsAt)} · {lesson.durationMin} мин</span>
          </li>
        );
        })}
      </ul>
      <ShowMoreButton remaining={page.remaining} onClick={page.showMore} />
    </>
  );
}

function CloudTeacherWorkspace() {
  const { unauthorized } = useCloud();
  const [students, setStudents] = useState<CloudStudent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [query, setQuery] = useState("");
  const [activity, setActivity] = useState<"all" | "active" | "paused">("all");
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({ name: "", contacts: "", notes: "", rate: "1500", active: true });
  const [editErrors, setEditErrors] = useState<Record<string, string>>({});
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editNotice, setEditNotice] = useState<string | null>(null);
  const editRef = useRef(false);
  const [detail, setDetail] = useState<CloudStudentDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [invitation, setInvitation] = useState<CloudInvitation | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", email: "", contacts: "", rate: "1500" });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const saveRef = useRef(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteSaving, setInviteSaving] = useState(false);
  const inviteRef = useRef(false);
  const [lessonForm, setLessonForm] = useState({ title: "", date: "", time: "10:00", duration: "60" });
  const [lessonErrors, setLessonErrors] = useState<Record<string, string>>({});
  const [lessonError, setLessonError] = useState<string | null>(null);
  const [lessonNotice, setLessonNotice] = useState<string | null>(null);
  const [lessonSaving, setLessonSaving] = useState(false);
  const lessonRef = useRef(false);
  const idempotencyRef = useRef<string | null>(null);

  const queryRef = useRef(query);
  queryRef.current = query;
  const activityRef = useRef(activity);
  activityRef.current = activity;

  const loadStudents = useCallback(async (silent = false, explicit?: { q?: string; activity?: "all" | "active" | "paused" }) => {
    if (!silent) setLoading(true);
    try {
      const result = await cloudApi.listStudents({ q: explicit?.q ?? queryRef.current, activity: explicit?.activity ?? activityRef.current });
      setStudents(result.items);
      setLoadError(null);
      setStale(false);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        unauthorized();
        return;
      }
      const message = cloudErrorMessage(cause, "Не удалось получить список учеников с сервера.");
      setLoadError(message);
      if (silent) setStale(true);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [unauthorized]);

  useEffect(() => {
    const handle = window.setTimeout(() => { void loadStudents(students.length > 0); }, query.trim() ? 250 : 0);
    return () => window.clearTimeout(handle);
    // students.length намеренно не в зависимостях: иначе успешная загрузка запускала бы новый запрос.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, activity, loadStudents]);

  async function openStudent(id: string) {
    setDetailLoading(true);
    setDetailError(null);
    setInvitation(null);
    setCopied(false);
    setCopyError(null);
    setInviteError(null);
    setLessonError(null);
    setLessonNotice(null);
    setLessonErrors({});
    setLessonForm((value) => ({ ...value, title: "" }));
    setEditing(false); setEditNotice(null); setEditError(null); setEditErrors({});
    idempotencyRef.current = null;
    try {
      setDetail(await cloudApi.getStudent(id));
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        unauthorized();
        return;
      }
      setDetailError(cloudErrorMessage(cause, "Не удалось открыть карточку ученика на сервере."));
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  }

  async function createStudent(event: FormEvent) {
    event.preventDefault();
    if (saveRef.current) return;
    setFormError(null);
    const errors: Record<string, string> = {};
    if (!form.name.trim()) errors.name = "Введите имя ученика.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) errors.email = "Укажите корректную почту ученика.";
    const rate = Number(form.rate.replace(",", "."));
    if (form.rate.trim() === "" || !Number.isFinite(rate) || rate < 0 || rate > 1_000_000_000) {
      errors.rate = "Ставка должна быть неотрицательным числом.";
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    saveRef.current = true;
    setSaving(true);
    try {
      const result = await cloudApi.createStudent({
        name: form.name.trim(),
        contacts: form.contacts.trim(),
        notes: "",
        defaultHourlyRate: rate,
        invitationEmail: form.email.trim(),
      });
      setStudents((current) => [result.student, ...current.filter((item) => item.id !== result.student.id)]);
      setDetail({ student: result.student, lessons: [] });
      setInvitation(result.invitation ?? null);
      setCopied(false);
      setCopyError(null);
      setShowCreate(false);
      setForm({ name: "", email: "", contacts: "", rate: "1500" });
      setLoadError(null);
      setStale(false);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        unauthorized();
        return;
      }
      setFormError(cloudErrorMessage(cause, "Не удалось создать ученика на сервере. Данные формы сохранены."));
    } finally {
      saveRef.current = false;
      setSaving(false);
    }
  }

  function beginEdit() {
    if (!detail) return;
    const student = detail.student;
    setEditForm({ name: student.name, contacts: student.contacts, notes: student.notes, rate: String(student.default_hourly_rate), active: student.is_active });
    setEditErrors({}); setEditError(null); setEditNotice(null); setEditing(true);
  }

  function applyEditedStudent(updated: CloudStudent) {
    setDetail((current) => current && current.student.id === updated.id ? { ...current, student: updated } : current);
    setStudents((current) => current.map((item) => item.id === updated.id ? updated : item));
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (editRef.current || !detail) return;
    const errors: Record<string, string> = {};
    const rate = Number(editForm.rate.replace(",", "."));
    if (!editForm.name.trim()) errors.name = "Введите имя ученика.";
    if (editForm.rate.trim() === "" || !Number.isFinite(rate) || rate < 0 || rate > 1_000_000_000) errors.rate = "Ставка должна быть неотрицательным числом.";
    if (!errors.name && editForm.name.trim().length > 160) errors.name = "Имя не должно превышать 160 символов.";
    setEditErrors(errors); if (Object.keys(errors).length > 0) return;
    editRef.current = true; setEditSaving(true); setEditError(null); setEditNotice(null);
    try {
      const result = await cloudApi.updateStudent(detail.student.id, {
        name: editForm.name.trim(), contacts: editForm.contacts.trim(), notes: editForm.notes, defaultHourlyRate: rate, isActive: editForm.active,
      });
      applyEditedStudent(result.student);
      setEditing(false);
      setEditNotice("Карточка сохранена на сервере. Активность и ставка применятся к будущим изменениям расписания; снимки уже созданных занятий сохраняются.");
      void loadStudents(true);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) { unauthorized(); return; }
      setEditError(cloudErrorMessage(cause, "Не удалось сохранить карточку. Введённые данные не потеряны — повторите."));
    } finally {
      editRef.current = false; setEditSaving(false);
    }
  }

  async function toggleActivity() {
    if (!detail || editRef.current) return;
    const next = !detail.student.is_active;
    editRef.current = true; setEditError(null); setEditNotice(null);
    try {
      const result = await cloudApi.updateStudent(detail.student.id, { isActive: next });
      applyEditedStudent(result.student);
      setEditNotice(next ? "Ученик снова активен. Он появится среди доступных участников новых занятий." : "Ученик поставлен на паузу. Уже созданные занятия и история сохраняются.");
      void loadStudents(true);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) { unauthorized(); return; }
      setEditError(cloudErrorMessage(cause, "Не удалось изменить активность ученика. Данные не изменены."));
    } finally { editRef.current = false; }
  }

  async function issueInvite(event: FormEvent) {
    event.preventDefault();
    if (inviteRef.current || !detail) return;
    setInviteError(null);
    const email = inviteEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setInviteError("Укажите корректную почту ученика.");
      return;
    }
    inviteRef.current = true;
    setInviteSaving(true);
    try {
      const result = await cloudApi.inviteStudent(detail.student.id, email);
      setInvitation(result.invitation);
      setCopied(false);
      setCopyError(null);
      setInviteEmail("");
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        unauthorized();
        return;
      }
      setInviteError(cloudErrorMessage(cause, "Не удалось создать приглашение."));
    } finally {
      inviteRef.current = false;
      setInviteSaving(false);
    }
  }

  function updateLesson(patch: Partial<typeof lessonForm>) {
    idempotencyRef.current = null;
    setLessonForm((value) => ({ ...value, ...patch }));
    setLessonError(null);
    setLessonNotice(null);
  }

  async function createLesson(event: FormEvent) {
    event.preventDefault();
    if (lessonRef.current || !detail) return;
    setLessonError(null);
    setLessonNotice(null);
    const errors: Record<string, string> = {};
    if (!lessonForm.title.trim()) errors.title = "Введите название урока.";
    if (!lessonForm.date) errors.date = "Выберите дату урока.";
    if (!/^\d{2}:\d{2}$/.test(lessonForm.time)) errors.time = "Укажите время урока.";
    const duration = Number(lessonForm.duration);
    if (!Number.isInteger(duration) || duration < 15 || duration > 720) {
      errors.duration = "Длительность должна быть целым числом от 15 до 720 минут.";
    }
    const startsAt = lessonForm.date ? buildIsoFromDateAndTime(lessonForm.date, lessonForm.time) : "";
    if (startsAt && Number.isNaN(new Date(startsAt).getTime())) errors.date = "Проверьте дату и время урока.";
    setLessonErrors(errors);
    if (Object.keys(errors).length > 0) return;
    lessonRef.current = true;
    setLessonSaving(true);
    if (!idempotencyRef.current) idempotencyRef.current = crypto.randomUUID();
    try {
      const result = await cloudApi.createLesson(
        detail.student.id,
        { title: lessonForm.title.trim(), startsAt, durationMin: duration },
        idempotencyRef.current,
      );
      setDetail((current) => {
        if (!current || current.student.id !== detail.student.id) return current;
        const exists = current.lessons.some((lesson) => lesson.id === result.lesson.id);
        const lessons = exists
          ? current.lessons.map((lesson) => (lesson.id === result.lesson.id ? result.lesson : lesson))
          : [...current.lessons, result.lesson];
        return { ...current, lessons: lessons.sort((left, right) => left.startsAt.localeCompare(right.startsAt)) };
      });
      idempotencyRef.current = null;
      setLessonForm((value) => ({ ...value, title: "" }));
      setLessonNotice("Урок сохранён на сервере. Ученик увидит его в своём профиле после обновления данных.");
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        unauthorized();
        return;
      }
      setLessonError(cloudErrorMessage(cause, "Не удалось сохранить урок. Повторите отправку — ключ повтора сохранит запрос без дубля."));
    } finally {
      lessonRef.current = false;
      setLessonSaving(false);
    }
  }

  async function copyLink(link: string) {
    setCopied(false);
    setCopyError(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopyError("Не удалось скопировать автоматически. Выделите ссылку и скопируйте вручную.");
    }
  }

  const normalizedQuery = query.trim();
  const filtered = students;
  const hasFilters = Boolean(normalizedQuery) || activity !== "all";

  if (detailLoading) {
    return (
      <div className="tf-loading" role="status"><Spinner /><span>Загружаем карточку ученика с сервера…</span></div>
    );
  }

  if (detail) {
    const student = detail.student;
    return (
      <>
        <PageHeader
          eyebrow="Ученики"
          title={student.name}
          subtitle="Карточка ученика и общие данные, сохранённые на сервере."
          action={
            <>
              <Button variant="secondary" onClick={() => { if (editing) setEditing(false); else beginEdit(); }}>{editing ? "Закрыть редактирование" : "Редактировать"}</Button>
              <Button variant="secondary" onClick={() => { setDetail(null); setInvitation(null); setEditing(false); setEditNotice(null); void loadStudents(true); }}>
                К списку учеников
              </Button>
            </>
          }
        />
        <div className="tf-content tf-cloud-content">
          <Card className="tf-cloud-student-hero">
            <div className="tf-cloud-student-hero__identity">
              <span className="tf-avatar" aria-hidden="true">{initials(student.name)}</span>
              <div>
                <div className="tf-cloud-student-hero__name">
                  <h2>{student.name}</h2>
                  <Badge tone={student.is_active ? "success" : "neutral"}>{student.is_active ? "Активен" : "Пауза"}</Badge>
                  <Badge tone={student.has_account ? "success" : "warning"}>
                    {student.has_account ? "Аккаунт подключён" : "Аккаунт не активирован"}
                  </Badge>
                </div>
                <p className="tf-cloud-muted">{student.contacts || "Контакты пока не заполнены"}</p>
              </div>
            </div>
            <div className="tf-cloud-metrics">
              <div><span>Ставка за час</span><strong>{formatCurrency(student.default_hourly_rate)}</strong></div>
              <div><span>Занятий на сервере</span><strong>{detail.lessons.length}</strong></div>
            </div>
          </Card>

          {editNotice ? <Alert tone="success" title="Изменения сохранены">{editNotice}</Alert> : null}
          {editError ? <Alert tone="danger" title="Изменения не сохранены">{editError}</Alert> : null}
          {editing ? (
            <Card className="tf-cloud-edit-card">
              <div className="tf-section-head">
                <div>
                  <p className="tf-page-eyebrow">Карточка ученика</p>
                  <h2 className="tf-section-title">Редактировать данные</h2>
                </div>
                <Button variant="secondary" size="sm" disabled={editSaving} onClick={() => void toggleActivity()}>{student.is_active ? "Поставить на паузу" : "Вернуть активность"}</Button>
              </div>
              <form className="tf-cloud-create-form" noValidate onSubmit={(event) => void saveEdit(event)}>
                <Field id="cloud-edit-name" label="Имя ученика" required error={editErrors.name}>
                  {({ id, invalid, describedBy }) => <input id={id} className="tf-input" value={editForm.name} disabled={editSaving} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(event) => setEditForm((v) => ({ ...v, name: event.target.value }))} />}
                </Field>
                <Field id="cloud-edit-rate" label="Ставка за час, ₽" required error={editErrors.rate} hint="Новая ставка применяется к будущим занятиям; снимок ставки в уже созданных занятиях и ценах сохраняется.">
                  {({ id, invalid, describedBy }) => <input id={id} className="tf-input" type="number" inputMode="decimal" min={0} step={100} value={editForm.rate} disabled={editSaving} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(event) => setEditForm((v) => ({ ...v, rate: event.target.value }))} />}
                </Field>
                <Field id="cloud-edit-contacts" label="Контакты для преподавателя">
                  {({ id, describedBy }) => <input id={id} className="tf-input" value={editForm.contacts} disabled={editSaving} aria-describedby={describedBy} onChange={(event) => setEditForm((v) => ({ ...v, contacts: event.target.value }))} />}
                </Field>
                <Field id="cloud-edit-notes" label="Личные заметки преподавателя">
                  {({ id, describedBy }) => <textarea id={id} className="tf-textarea" rows={3} value={editForm.notes} disabled={editSaving} aria-describedby={describedBy} onChange={(event) => setEditForm((v) => ({ ...v, notes: event.target.value }))} />}
                </Field>
                <label className="tf-cloud-check tf-cloud-form__full">
                  <input type="checkbox" checked={editForm.active} disabled={editSaving} onChange={(event) => setEditForm((v) => ({ ...v, active: event.target.checked }))} />
                  <span>Ученик активен — доступен для новых занятий. Пауза не удаляет историю и не отключает вход в личный кабинет.</span>
                </label>
                <div className="tf-cloud-form__actions">
                  <Button type="submit" loading={editSaving}>Сохранить карточку</Button>
                  <Button variant="secondary" type="button" disabled={editSaving} onClick={() => setEditing(false)}>Отмена</Button>
                </div>
              </form>
            </Card>
          ) : null}
          {student.notes ? <Card><p className="tf-page-eyebrow">Заметка преподавателя</p><p className="tf-cloud-note">{student.notes}</p></Card> : null}
          <Card className="tf-cloud-profile-snapshot">
            <div className="tf-section-head"><div><p className="tf-page-eyebrow">Учебный профиль на сервере</p><h2 className="tf-section-title">Что уже доступно через аккаунт ученика</h2></div></div>
            <div className="tf-cloud-metrics">
              <div><span>Аккаунт</span><strong>{student.has_account ? "Подключён" : "Не активирован"}</strong></div>
              <div><span>Активность</span><strong>{student.is_active ? "Активен" : "Пауза"}</strong></div>
              <div><span>Занятий впереди</span><strong>{detail.lessons.filter((l) => l.status === "scheduled" && new Date(l.startsAt) > new Date()).length}</strong></div>
            </div>
            <p className="tf-cloud-muted">Ученик видит в своём кабинете имя, почту, собственное расписание и состав своих занятий. Уровень, опыт, монеты, серия, достижения, курс и домашние задания пока относятся к отдельному локальному пилоту и не синхронизируются с сервером.</p>
          </Card>
          <CloudFinancePanel studentId={student.id} studentName={student.name} revisionToken={detail.student.updated_at} />
          {invitation ? (
            <InvitationPanel invitation={invitation} onCopy={(link) => void copyLink(link)} copied={copied} copyError={copyError} />
          ) : null}

          {!student.has_account ? (
            <Card>
              <div className="tf-section-head">
                <div>
                  <p className="tf-page-eyebrow">Доступ</p>
                  <h2 className="tf-section-title">Пригласить ученика</h2>
                </div>
              </div>
              <p className="tf-cloud-muted">
                Укажите почту ученика. Он создаст пароль по одноразовой ссылке и войдёт в отдельном браузере.
              </p>
              <form className="tf-cloud-invite-form" noValidate onSubmit={(event) => void issueInvite(event)}>
                <Field id="cloud-invite-email" label="Почта ученика" required>
                  {({ id, describedBy }) => (
                    <input id={id} className="tf-input" type="email" autoComplete="off"
                      placeholder="student@example.test" value={inviteEmail}
                      onChange={(event) => setInviteEmail(event.target.value)}
                      aria-describedby={describedBy} disabled={inviteSaving} />
                  )}
                </Field>
                <Button type="submit" variant="secondary" loading={inviteSaving}>
                  {invitation ? "Создать новую ссылку" : "Создать приглашение"}
                </Button>
              </form>
              {inviteError ? <Alert tone="danger" title="Приглашение не создано">{inviteError}</Alert> : null}
            </Card>
          ) : (
            <Alert tone="success" title="Ученик может войти">
              Аккаунт привязан к этой карточке. Ученик видит только своё имя, почту и собственные занятия.
            </Alert>
          )}

          <Card>
            <div className="tf-section-head">
              <div>
                <p className="tf-page-eyebrow">Расписание</p>
                <h2 className="tf-section-title">Занятия ученика</h2>
              </div>
            </div>
            <CloudLessons lessons={detail.lessons} />
          </Card>

          <Card>
            <div className="tf-section-head">
              <div>
                <p className="tf-page-eyebrow">Новое занятие</p>
                <h2 className="tf-section-title">Назначить урок</h2>
              </div>
            </div>
            <p className="tf-cloud-muted">
              После сохранения занятие появится в расписании преподавателя и в профиле этого ученика на сервере.
            </p>
            <form className="tf-cloud-lesson-form" noValidate onSubmit={(event) => void createLesson(event)}>
              <div className="tf-cloud-lesson-form__wide">
                <Field id="cloud-lesson-title" label="Название урока" required error={lessonErrors.title}>
                  {({ id, invalid, describedBy }) => (
                    <input id={id} className="tf-input" type="text" placeholder="Например, Практика: дроби"
                      value={lessonForm.title} onChange={(event) => updateLesson({ title: event.target.value })}
                      aria-invalid={invalid || undefined} aria-describedby={describedBy} disabled={lessonSaving} />
                  )}
                </Field>
              </div>
              <Field id="cloud-lesson-date" label="Дата урока" required error={lessonErrors.date}>
                {({ id, invalid, describedBy }) => (
                  <input id={id} className="tf-input" type="date" value={lessonForm.date}
                    onChange={(event) => updateLesson({ date: event.target.value })}
                    aria-invalid={invalid || undefined} aria-describedby={describedBy} disabled={lessonSaving} />
                )}
              </Field>
              <Field id="cloud-lesson-time" label="Время урока" required error={lessonErrors.time}>
                {({ id, invalid, describedBy }) => (
                  <input id={id} className="tf-input" type="time" value={lessonForm.time}
                    onChange={(event) => updateLesson({ time: event.target.value })}
                    aria-invalid={invalid || undefined} aria-describedby={describedBy} disabled={lessonSaving} />
                )}
              </Field>
              <Field id="cloud-lesson-duration" label="Длительность, минут" required error={lessonErrors.duration}>
                {({ id, invalid, describedBy }) => (
                  <input id={id} className="tf-input" type="number" inputMode="numeric" min={15} max={720} step={15}
                    value={lessonForm.duration} onChange={(event) => updateLesson({ duration: event.target.value })}
                    aria-invalid={invalid || undefined} aria-describedby={describedBy} disabled={lessonSaving} />
                )}
              </Field>
              <div className="tf-cloud-lesson-form__actions">
                <Button type="submit" loading={lessonSaving}>Сохранить урок</Button>
              </div>
            </form>
            {lessonError ? (
              <Alert tone="danger" title="Урок не сохранён">
                {lessonError} Повторите отправку: тот же ключ защитит от дубля, даже если первый запрос дошёл до сервера.
              </Alert>
            ) : null}
            {lessonNotice ? <Alert tone="success" title="Сохранено">{lessonNotice}</Alert> : null}
          </Card>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Общие данные на сервере"
        title="Ученики"
        subtitle="Создавайте учеников, приглашайте их в личные кабинеты и назначайте занятия. Данные доступны с разных устройств после входа."
        action={
          <>
            <Button variant="secondary" onClick={() => void loadStudents(true)}>Обновить</Button>
            <Button onClick={() => { setShowCreate((value) => !value); setFormError(null); setFieldErrors({}); }}>
              {showCreate ? "Свернуть форму" : "Новый ученик"}
            </Button>
          </>
        }
      />
      <div className="tf-content tf-cloud-content">
        {showCreate ? (
          <Card>
            <div className="tf-section-head">
              <div>
                <p className="tf-page-eyebrow">Новый ученик</p>
                <h2 className="tf-section-title">Карточка и приглашение</h2>
              </div>
            </div>
            <p className="tf-cloud-muted">
              Ученик и приглашение создаются вместе. Ссылку для входа вы получите сразу после сохранения.
            </p>
            <form className="tf-cloud-create-form" noValidate onSubmit={(event) => void createStudent(event)}>
              <Field id="cloud-student-name" label="Имя ученика" required error={fieldErrors.name}>
                {({ id, invalid, describedBy }) => (
                  <input id={id} className="tf-input" type="text" autoComplete="off"
                    placeholder="Например, Анна Синтетическая" value={form.name}
                    onChange={(event) => setForm((value) => ({ ...value, name: event.target.value }))}
                    aria-invalid={invalid || undefined} aria-describedby={describedBy} disabled={saving} />
                )}
              </Field>
              <Field id="cloud-student-email" label="Почта ученика для приглашения" required error={fieldErrors.email}>
                {({ id, invalid, describedBy }) => (
                  <input id={id} className="tf-input" type="email" autoComplete="off"
                    placeholder="student@example.test" value={form.email}
                    onChange={(event) => setForm((value) => ({ ...value, email: event.target.value }))}
                    aria-invalid={invalid || undefined} aria-describedby={describedBy} disabled={saving} />
                )}
              </Field>
              <Field id="cloud-student-rate" label="Ставка за час, ₽" required error={fieldErrors.rate}>
                {({ id, invalid, describedBy }) => (
                  <input id={id} className="tf-input" type="number" inputMode="decimal" min={0} step={100}
                    value={form.rate} onChange={(event) => setForm((value) => ({ ...value, rate: event.target.value }))}
                    aria-invalid={invalid || undefined} aria-describedby={describedBy} disabled={saving} />
                )}
              </Field>
              <Field id="cloud-student-contacts" label="Контакты для преподавателя">
                {({ id, describedBy }) => (
                  <input id={id} className="tf-input" type="text" autoComplete="off"
                    placeholder="Телефон или мессенджер" value={form.contacts}
                    onChange={(event) => setForm((value) => ({ ...value, contacts: event.target.value }))}
                    aria-describedby={describedBy} disabled={saving} />
                )}
              </Field>
              {formError ? <div className="tf-cloud-form__full"><Alert tone="danger" title="Ученик не создан">{formError}</Alert></div> : null}
              <div className="tf-cloud-form__actions">
                <Button type="submit" loading={saving}>Создать ученика и приглашение</Button>
                <Button variant="secondary" disabled={saving} onClick={() => setShowCreate(false)}>Отмена</Button>
              </div>
            </form>
          </Card>
        ) : null}

        {loadError ? <Alert tone={stale ? "warning" : "danger"} title={stale ? "Список мог устареть" : "Ученики не загружены"}>{loadError}</Alert> : null}
        {detailError ? <Alert tone="danger" title="Карточка не открыта">{detailError}</Alert> : null}

        {loading ? (
          <Card><div className="tf-loading" role="status"><Spinner /><span>Загружаем учеников с сервера…</span></div></Card>
        ) : loadError && students.length === 0 ? (
          <Card>
            <StateMessage
              tone="danger"
              icon="alert"
              title="Нет данных об учениках"
              description="Сервер не ответил. Проверьте подключение и повторите загрузку."
              action={<Button variant="secondary" onClick={() => void loadStudents()}>Повторить</Button>}
            />
          </Card>
        ) : (
          <section className="tf-directory" aria-label="Ученики на сервере">
            <div className="tf-directory__toolbar">
              <div className="tf-directory__search">
                <label className="tf-directory__search-label" htmlFor="cloud-students-search">Поиск по ученикам</label>
                <div className="tf-search">
                  <Icon name="search" size={18} />
                  <input id="cloud-students-search" className="tf-input tf-search__input" type="search"
                    placeholder="Имя, контакты или заметка" value={query} onChange={(event) => setQuery(event.target.value)}
                    autoComplete="off" />
                </div>
              </div>
              <div className="tf-cloud-filter">
                <label htmlFor="cloud-students-activity">Активность</label>
                <select id="cloud-students-activity" className="tf-input tf-select" value={activity} onChange={(event) => setActivity(event.target.value as "all" | "active" | "paused")}>
                  <option value="all">Все ученики</option>
                  <option value="active">Только активные</option>
                  <option value="paused">Только на паузе</option>
                </select>
              </div>
              {!loading ? (
                <p className="tf-directory__summary" aria-live="polite">
                  {hasFilters ? `Найдено: ${filtered.length}` : `Учеников: ${students.length}`}
                </p>
              ) : null}
            </div>
            {filtered.length > 0 ? (
              <ul className="tf-student-list">
                {filtered.map((student) => (
                  <li key={student.id}>
                    <button type="button" className={`tf-student-card tf-cloud-student-card${student.is_active ? "" : " is-paused"}`}
                      onClick={() => void openStudent(student.id)}>
                      <span className="tf-student-card__identity">
                        <span className="tf-avatar" aria-hidden="true">{initials(student.name)}</span>
                        <span className="tf-student-card__text">
                          <span className="tf-student-card__line">
                            <span className="tf-student-card__name">{student.name}</span>
                            <Badge tone={student.is_active ? "success" : "neutral"}>{student.is_active ? "Активен" : "Пауза"}</Badge>
                            <Badge tone={student.has_account ? "success" : "warning"}>
                              {student.has_account ? "Аккаунт подключён" : "Ожидает приглашения"}
                            </Badge>
                          </span>
                          <span className="tf-student-card__contacts">{student.contacts || "Контакты пока не заполнены"}</span>
                          <span className="tf-student-card__learning">Данные ученика хранятся на сервере</span>
                        </span>
                      </span>
                      <span className="tf-cloud-student-card__metrics">
                        <span className="tf-cloud-metric">
                          <span>Ставка за час</span>
                          <strong>{formatCurrency(student.default_hourly_rate)}</strong>
                        </span>
                      </span>
                      <span className="tf-student-card__chevron" aria-hidden="true"><Icon name="chevronRight" size={19} /></span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : hasFilters ? (
              <Card>
                <StateMessage
                  icon="search"
                  title="Ничего не найдено"
                  description="Попробуйте изменить запрос или сбросить фильтр активности. Поиск работает по имени, контактам и личным заметкам."
                  action={<Button variant="secondary" onClick={() => { setQuery(""); setActivity("all"); }}>Очистить фильтры</Button>}
                />
              </Card>
            ) : (
              <Card>
                <StateMessage
                  icon="students"
                  title="Учеников пока нет"
                  description="Нажмите «Новый ученик» вверху страницы, чтобы создать первого ученика и пригласить его в личный кабинет."
                />
              </Card>
            )}
          </section>
        )}
      </div>
    </>
  );
}

function CloudStudentWorkspace() {
  const { unauthorized } = useCloud();
  const equipped = useStudentAppearance();
  const [data, setData] = useState<{ profile: { studentId: string; name: string; email: string }; lessons: CloudLesson[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [scheduleRefresh, setScheduleRefresh] = useState(0);

  const load = useCallback(async (silent = false, refreshSchedule = true) => {
    if (!silent) setLoading(true);
    try {
      const result = await cloudApi.myLearning();
      setData(result);
      // Профиль и его краткая сводка обновляются тем же ответом, что и календарь.
      // Повторный запуск календаря из его кнопки не должен создавать цикл запросов.
      if (refreshSchedule) setScheduleRefresh((value) => value + 1);
      setUpdatedAt(new Date().toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }));
      setError(null);
      setStale(false);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        unauthorized();
        return;
      }
      setError(cloudErrorMessage(cause, "Не удалось получить ваши данные с сервера."));
      if (silent) setStale(true);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [unauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  const upcoming = data?.lessons.filter((lesson) => lesson.status === "scheduled") ?? [];

  return (
    <>
      <PageHeader
        eyebrow="Личный кабинет"
        title="Мой профиль"
        subtitle="Здесь ваши данные и расписание."
        action={<Button variant="secondary" onClick={() => void load(true)}>Обновить</Button>}
      />
      <div className="tf-content tf-cloud-content">
        {error ? <Alert tone={stale ? "warning" : "danger"} title={stale ? "Данные могли устареть" : "Не удалось загрузить профиль"}>{error}</Alert> : null}
        {loading ? (
          <Card><div className="tf-loading" role="status"><Spinner /><span>Загружаем ваш профиль…</span></div></Card>
        ) : !data ? (
          <Card>
            <StateMessage
              tone="danger"
              icon="alert"
              title="Профиль недоступен"
              description="Проверьте подключение и повторите загрузку."
              action={<Button variant="secondary" onClick={() => void load()}>Повторить</Button>}
            />
          </Card>
        ) : (
          <>
            <Card className="tf-cloud-student-profile">
              <div className="tf-cloud-student-hero__identity">
                <StudentAvatarArt equipped={equipped} />
                <div>
                  <p className="tf-page-eyebrow">Ученик Tutor Flow</p>
                  <h2 className="tf-cloud-profile-name">{data.profile.name}</h2>
                  <p className="tf-cloud-muted">{data.profile.email}</p>
                </div>
              </div>
              <div className="tf-cloud-metrics">
                <div><span>Занятий впереди</span><strong>{upcoming.length}</strong></div>
                <div><span>Занятий в доступном периоде</span><strong>{data.lessons.length}</strong></div>
              </div>
              <p className="tf-cloud-source">
                <Icon name="settings" size={16} />
                {updatedAt ? `Обновлено в ${updatedAt}. ` : "Данные обновлены. "}
                Если преподаватель что-то изменил, нажмите «Обновить».
              </p>
            </Card>
            <Card>
              <div className="tf-section-head">
                <div>
                  <p className="tf-page-eyebrow">Кратко</p>
                  <h2 className="tf-section-title">Ближайшие занятия</h2>
                </div>
              </div>
              <CloudLessons lessons={upcoming} />
            </Card>
            <StudentSchedulePanel refreshToken={scheduleRefresh} onRefreshProfile={() => load(true, false)} />
          </>
        )}
      </div>
    </>
  );
}

export function CloudTeacherPage() {
  return (
    <CloudGate role="teacher">
      <CloudTeacherWorkspace />
    </CloudGate>
  );
}

export function CloudStudentPage() {
  return <CloudGate role="student"><CloudStudentLanding /></CloudGate>;
}

function CloudStudentLanding() {
  const location = useLocation();
  if (["profile", "schedule"].includes(new URLSearchParams(location.search).get("view") ?? "")) return <CloudStudentWorkspace />;
  return <><Suspense fallback={<div className="tf-adventure-map tf-adventure-map--loading" role="status">Загружаем карту…</div>}><StudentAdventureCourse /></Suspense><StudentHomeExtras /></>;
}

type StudentHomeData = {
  learning: Awaited<ReturnType<typeof cloudApi.myLearning>> | null;
  homework: CloudHomeworkAssignment[] | null;
  rewards: Awaited<ReturnType<typeof cloudApi.getMyRewards>> | null;
};
const homeHomeworkStatus: Record<CloudHomeworkAssignment["status"], string> = { assigned: "Назначено", submitted: "Сдано на проверку", reviewed: "Проверено", returned: "Возвращено на доработку" };

function StudentHomeExtras() {
  const [data, setData] = useState<StudentHomeData | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  useEffect(() => {
    let alive = true;
    const onChanged = () => setReloadToken((value) => value + 1);
    window.addEventListener("tf-student-data-changed", onChanged);
    void Promise.allSettled([cloudApi.myLearning(), cloudApi.myHomework(), cloudApi.getMyRewards()]).then(([learning, homework, rewards]) => {
      if (!alive) return;
      setData({
        learning: learning.status === "fulfilled" ? learning.value : null,
        homework: homework.status === "fulfilled" ? homework.value.assignments : null,
        rewards: rewards.status === "fulfilled" ? rewards.value : null,
      });
      setFailed([learning, homework, rewards].some((result) => result.status === "rejected"));
    });
    return () => { alive = false; window.removeEventListener("tf-student-data-changed", onChanged); };
  }, [reloadToken]);

  const lessons = data?.learning?.lessons ?? [];
  const next = lessons.filter((lesson) => lesson.status === "scheduled" && Date.parse(lesson.startsAt) >= Date.now() - 60_000).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  const futureLessons = lessons.filter((lesson) => lesson.status === "scheduled" && Date.parse(lesson.startsAt) >= Date.now() - 60_000);
  const assignments = data?.homework ?? [];
  const dueTime = (value: string | null) => value ? Date.parse(value) : Number.POSITIVE_INFINITY;
  const waiting = assignments.filter((item) => item.status === "assigned" || item.status === "returned").sort((a, b) => dueTime(a.dueAt) - dueTime(b.dueAt) || Date.parse(a.updatedAt) - Date.parse(b.updatedAt))[0];
  const submitted = assignments.filter((item) => item.status === "submitted").sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
  const homework = waiting ?? submitted ?? [...assignments].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
  const unlocked = (data?.rewards?.achievements ?? []).filter((item) => item.unlockedAt).sort((a, b) => Date.parse(b.unlockedAt!) - Date.parse(a.unlockedAt!));
  const lockedCount = (data?.rewards?.achievements.length ?? 0) - unlocked.length;
  const activeCount = assignments.filter((item) => item.status !== "reviewed").length;

  return (
    <div className="tf-adventure-home-extra tf-adventure-home-extra--rich" aria-label="События учёбы">
      <section>
        <h2><span className="tf-adventure-home-card__glyph" aria-hidden="true">✦</span>Ближайшее занятие</h2>
        {next ? <><p className="tf-adventure-home-card__lead">{next.title}</p><p className="tf-adventure-home-card__meta">{formatDateTime(next.startsAt)} · {next.durationMin} мин</p>{futureLessons.length > 1 && <p className="tf-adventure-home-card__meta">Всего запланировано: {futureLessons.length}</p>}</> : <p className="tf-adventure-home-card__lead">{!data ? "Загружаем расписание…" : data.learning ? "Пока нет запланированных занятий" : "Расписание сейчас недоступно"}</p>}
        <Link to="/app/student?view=schedule">Расписание</Link>
      </section>
      <section>
        <h2><span className="tf-adventure-home-card__glyph" aria-hidden="true">✎</span>Твои задания</h2>
        {homework ? <><div className="tf-adventure-home-card__row"><strong className="tf-adventure-home-card__lead">{homework.title}</strong><span className={`tf-adventure-home-chip is-${homework.status}`}>{homeHomeworkStatus[homework.status]}</span></div><p className="tf-adventure-home-card__meta">{homework.courseNodeTitle ? `Тема: ${homework.courseNodeTitle}. ` : ""}{homework.dueAt ? `Срок: ${formatDateTime(homework.dueAt)}` : "Без срока"}{activeCount > 1 ? ` · Ещё активных: ${activeCount - 1}` : ""}</p></> : <p className="tf-adventure-home-card__lead">{!data ? "Загружаем задания…" : data.homework === null ? "Задания сейчас недоступны" : "Заданий пока нет — загляни позже."}</p>}
        <Link to="/app/student/homework">Открыть задания{activeCount > 0 ? ` · ${activeCount}` : ""}</Link>
      </section>
      <section>
        <h2><span className="tf-adventure-home-card__glyph" aria-hidden="true">★</span>Последние достижения</h2>
        {unlocked.length > 0 ? <div className="tf-adventure-home-achievements">{unlocked.slice(0, 2).map((item) => <div key={item.id} className="tf-adventure-home-achievement"><span className="tf-adventure-achievement-glyph" aria-hidden="true">{item.title.slice(0, 1)}</span><div><strong>{item.title}</strong><small>{item.unlockedAt ? formatDateTime(item.unlockedAt) : ""} · +{item.rewardCoins} монет, +{item.rewardXp} XP</small></div></div>)}</div> : <p className="tf-adventure-home-card__lead">{!data ? "Загружаем достижения…" : data.rewards === null ? "Достижения сейчас недоступны" : lockedCount > 0 ? "Пока нет открытых достижений. Первые ждут впереди!" : "Достижения появятся после первых побед."}</p>}
        <Link to="/app/student/rewards">Все достижения{unlocked.length > 0 ? ` · ${unlocked.length}` : ""}</Link>
      </section>
      {failed && <p className="tf-adventure-home-extra__error" role="status">Часть данных не загрузилась. <button type="button" onClick={() => setReloadToken((value) => value + 1)}>Повторить</button></p>}
    </div>
  );
}

export function CloudScheduleTeacherPage() {
  return (
    <CloudGate role="teacher">
      <CloudScheduleWorkspace />
    </CloudGate>
  );
}
