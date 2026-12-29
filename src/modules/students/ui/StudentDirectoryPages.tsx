import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  Alert,
  Button,
  Card,
  Icon,
  Spinner,
  StateMessage,
  buttonClassName,
} from "../../../shared/design";
import { formatCurrency } from "../../../shared/lib/currency";
import { formatDateTime } from "../../../shared/lib/date";
import { formatNumber, plural } from "../../../shared/lib/gameFormat";
import { appStudentBillingGateway } from "../../../app/composition/studentDirectory";
import { useUiStore } from "../../../app/stores/uiStore";
import type {
  StudentCard,
  StudentDirectoryRow,
  StudentLessonEntry,
  StudentProfileSnapshot,
} from "../application/studentDirectory";
import { useStudentCard, useStudentDirectory } from "./useStudentDirectory";
import "./studentDirectory.css";

type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info";

function Badge({ tone = "neutral", children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`tf-badge tf-badge--${tone}`}>{children}</span>;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "У";
  return parts
    .slice(0, 2)
    .map((part) => Array.from(part)[0]?.toUpperCase() ?? "")
    .join("");
}

function lessonCount(count: number): string {
  return `${count} ${plural(count, "урок", "урока", "уроков")}`;
}

function daysCount(count: number): string {
  return `${count} ${plural(count, "день", "дня", "дней")}`;
}

function lessonStatusView(status: StudentLessonEntry["status"]): {
  label: string;
  tone: BadgeTone;
} {
  if (status === "completed") return { label: "Завершён", tone: "success" };
  if (status === "cancelled") return { label: "Отменён", tone: "neutral" };
  return { label: "Запланирован", tone: "info" };
}

function LoadError({
  title,
  description,
  onRetry,
}: {
  title: string;
  description: string;
  onRetry: () => void;
}) {
  return (
    <div className="tf-load-error">
      <Alert tone="danger" title={title}>
        {description}
      </Alert>
      <div>
        <Button variant="secondary" onClick={onRetry}>
          Повторить
        </Button>
      </div>
    </div>
  );
}

function DirectoryMetric({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "ok" | "danger" | "muted";
}) {
  return (
    <span className="tf-dir-metric">
      <span className="tf-dir-metric__label">{label}</span>
      <span className={`tf-dir-metric__value${tone ? ` is-${tone}` : ""}`}>{value}</span>
    </span>
  );
}

function StudentListRow({ row }: { row: StudentDirectoryRow }) {
  const navigate = useNavigate();
  const { student, profile, debt, paidTotal, upcomingCount } = row;
  return (
    <li>
      <button
        type="button"
        className={`tf-student-card${student.isActive ? "" : " is-paused"}`}
        onClick={() => navigate(`/students/${student.id}`)}
      >
        <span className="tf-student-card__identity">
          <span className="tf-avatar" aria-hidden="true">
            {initials(student.name)}
          </span>
          <span className="tf-student-card__text">
            <span className="tf-student-card__line">
              <span className="tf-student-card__name">{student.name}</span>
              <Badge tone={student.isActive ? "success" : "neutral"}>
                {student.isActive ? "Активен" : "Пауза"}
              </Badge>
            </span>
            <span className="tf-student-card__contacts">
              {student.contacts || "Контакты пока не заполнены"}
            </span>
            {profile ? (
              <span className="tf-student-card__learning">
                Уровень {profile.level} · {formatNumber(profile.xp)} XP · {formatNumber(profile.coins)} монет
              </span>
            ) : (
              <span className="tf-student-card__learning">Учебный профиль ещё не создан</span>
            )}
          </span>
        </span>
        <span className="tf-student-card__metrics">
          <DirectoryMetric
            label="Ставка за час"
            value={`${formatCurrency(student.defaultHourlyRate)}`}
          />
          <DirectoryMetric
            label="Текущий долг"
            value={debt > 0 ? formatCurrency(debt) : "Нет долга"}
            tone={debt > 0 ? "danger" : "ok"}
          />
          <DirectoryMetric label="Оплачено" value={formatCurrency(paidTotal)} tone="muted" />
          <DirectoryMetric label="Впереди" value={lessonCount(upcomingCount)} tone="muted" />
        </span>
        <span className="tf-student-card__chevron" aria-hidden="true">
          <Icon name="chevronRight" size={19} />
        </span>
      </button>
    </li>
  );
}

/** T05: новый список учеников в дизайне A. Без дублирующей кнопки создания. */
export function StudentsDirectoryPage() {
  const [query, setQuery] = useState("");
  const { result, loading, retry } = useStudentDirectory(query);
  const trimmedQuery = query.trim();
  const rows = result?.ok ? result.value : [];

  return (
    <section className="tf-directory" aria-label="Список учеников">
      <div className="tf-directory__toolbar">
        <div className="tf-directory__search">
          <label className="tf-directory__search-label" htmlFor="students-search">
            Поиск по ученикам
          </label>
          <div className="tf-search">
            <Icon name="search" size={18} />
            <input
              id="students-search"
              className="tf-input tf-search__input"
              type="search"
              placeholder="Имя, контакты или заметка"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              autoComplete="off"
            />
          </div>
        </div>
        {result?.ok ? (
          <p className="tf-directory__summary" aria-live="polite">
            {trimmedQuery
              ? `Найдено: ${rows.length}`
              : `${rows.length} ${plural(rows.length, "ученик", "ученика", "учеников")} · активных ${rows.filter((row) => row.student.isActive).length}`}
          </p>
        ) : null}
      </div>

      {loading ? (
        <Card>
          <div className="tf-loading" role="status">
            <Spinner />
            <span>Загружаем учеников…</span>
          </div>
        </Card>
      ) : !result?.ok ? (
        <Card>
          <LoadError
            title="Не удалось загрузить список учеников"
            description="Локальное хранилище не ответило. Записи не изменены — попробуйте ещё раз."
            onRetry={retry}
          />
        </Card>
      ) : rows.length > 0 ? (
        <ul className="tf-student-list">
          {rows.map((row) => (
            <StudentListRow key={row.student.id} row={row} />
          ))}
        </ul>
      ) : trimmedQuery ? (
        <Card>
          <StateMessage
            icon="search"
            title="Ничего не найдено"
            description="Попробуйте изменить запрос или очистите поиск."
            action={
              <Button variant="secondary" onClick={() => setQuery("")}>
                Очистить поиск
              </Button>
            }
          />
        </Card>
      ) : (
        <Card>
          <StateMessage
            icon="students"
            title="Список учеников пуст"
            description="Нажмите «Новый ученик» вверху страницы, чтобы добавить первого ученика и начать вести расписание и оплаты."
          />
        </Card>
      )}
    </section>
  );
}

function ProfileSnapshot({ profile }: { profile: StudentProfileSnapshot }) {
  const goalPercent =
    profile.totalNodes > 0
      ? Math.min(100, Math.round((profile.completedNodes / profile.totalNodes) * 100))
      : 0;
  return (
    <Card className="tf-learning-snapshot">
      <div className="tf-section-head">
        <div>
          <p className="tf-page-eyebrow">Учебный профиль</p>
          <h3 className="tf-section-title">Прогресс ученика</h3>
        </div>
      </div>
      <div className="tf-snapshot-grid">
        <div className="tf-snapshot-item">
          <span className="tf-dir-metric__label">Уровень</span>
          <strong>{profile.level}</strong>
        </div>
        <div className="tf-snapshot-item">
          <span className="tf-dir-metric__label">Опыт</span>
          <strong>{formatNumber(profile.xp)} XP</strong>
        </div>
        <div className="tf-snapshot-item">
          <span className="tf-dir-metric__label">Монеты</span>
          <strong>{formatNumber(profile.coins)}</strong>
        </div>
        <div className="tf-snapshot-item">
          <span className="tf-dir-metric__label">Серия</span>
          <strong>{daysCount(profile.streak)}</strong>
        </div>
      </div>
      {profile.courseTitle ? (
        <div className="tf-course-progress">
          <div className="tf-course-progress__line">
            <span>
              Курс: <strong>{profile.courseTitle}</strong>
            </span>
            <span>
              {profile.totalNodes > 0
                ? `${profile.completedNodes} из ${profile.totalNodes} шагов пройдено`
                : "В курсе пока нет шагов"}
            </span>
          </div>
          <div
            className="tf-progress"
            role="progressbar"
            aria-label="Пройдено шагов курса"
            aria-valuemin={0}
            aria-valuemax={profile.totalNodes > 0 ? profile.totalNodes : 1}
            aria-valuenow={profile.completedNodes}
            aria-valuetext={`${goalPercent}%`}
          >
            <span style={{ width: `${goalPercent}%` }} />
          </div>
          <p className="tf-course-progress__hint">
            {profile.currentNodeTitle
              ? `Текущий шаг: ${profile.currentNodeTitle}`
              : "Все доступные шаги уже пройдены или ещё не открыты."}
            {profile.activeHomework > 0
              ? ` · Активных заданий: ${profile.activeHomework}`
              : " · Активных заданий нет"}
          </p>
        </div>
      ) : (
        <p className="tf-course-progress__empty">
          Курс пока не назначен. Ученик ещё не выбрал учебный маршрут — это нормально для нового
          профиля. Награды за уроки и задания станут доступны после назначения курса.
        </p>
      )}
    </Card>
  );
}

function LessonsHistory({ lessons }: { lessons: StudentLessonEntry[] }) {
  const openOccurrenceModal = useUiStore((state) => state.openOccurrenceModal);
  if (lessons.length === 0) {
    return (
      <StateMessage
        icon="calendar"
        title="У этого ученика пока нет уроков"
        description="Добавьте разовый урок или включите ученика в регулярную серию."
      />
    );
  }
  return (
    <ul className="tf-activity-list">
      {lessons.map((lesson) => {
        const status = lessonStatusView(lesson.status);
        return (
          <li key={lesson.id}>
            <button
              type="button"
              className="tf-lesson-row"
              onClick={() => openOccurrenceModal(lesson.occurrence)}
            >
              <span className="tf-lesson-row__top">
                <span className="tf-lesson-row__title">{lesson.title}</span>
                <span className={`tf-lesson-row__price${lesson.price > 0 ? "" : " is-zero"}`}>
                  {formatCurrency(lesson.price)}
                </span>
              </span>
              <span className="tf-lesson-row__meta">
                {formatDateTime(lesson.startsAt)} · {lesson.durationMin} мин
              </span>
              <span className="tf-lesson-row__badges">
                <Badge tone={status.tone}>{status.label}</Badge>
                {lesson.isPaid ? <Badge tone="success">Оплачен</Badge> : null}
                {lesson.status === "completed" && !lesson.isPaid ? (
                  <Badge tone="warning">Не оплачен</Badge>
                ) : null}
                {lesson.status === "completed" && !lesson.isRegisteredInSelfEmployment ? (
                  <Badge tone="warning">Не внесён в самозанятость</Badge>
                ) : null}
              </span>
              {lesson.notes ? <span className="tf-lesson-row__notes">{lesson.notes}</span> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function PaymentsHistory({ card }: { card: StudentCard }) {
  if (card.payments.length === 0) {
    return (
      <StateMessage
        icon="analytics"
        title="История оплат пока пуста"
        description="Оплаты появятся здесь, когда вы отметите уроки оплаченными или закроете долг."
      />
    );
  }
  return (
    <ul className="tf-activity-list">
      {card.payments.map((item) => (
        <li key={item.paymentId} className="tf-payment-row">
          <div className="tf-payment-row__main">
            <p className="tf-payment-row__title">{item.lessonTitle}</p>
            <p className="tf-payment-row__meta">Оплачено {formatDateTime(item.paidAt)}</p>
            {item.lessonStartsAt ? (
              <p className="tf-payment-row__meta">
                Урок: {formatDateTime(item.lessonStartsAt)}
              </p>
            ) : (
              <p className="tf-payment-row__meta">Связанный урок не найден</p>
            )}
          </div>
          <div className="tf-payment-row__amount">
            <strong>{formatCurrency(item.amount)}</strong>
            <Badge tone="success">Оплата</Badge>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** T05: новая карточка ученика. Действия берут существующие модалки и финансовый контракт. */
export function StudentDirectoryCardPage() {
  const { studentId } = useParams();
  const { result, loading, retry } = useStudentCard(studentId);
  const openStudentModal = useUiStore((state) => state.openStudentModal);
  const openLessonModal = useUiStore((state) => state.openLessonModal);
  const [debtBusy, setDebtBusy] = useState(false);
  const [debtNotice, setDebtNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(
    null,
  );

  if (loading) {
    return (
      <Card>
        <div className="tf-loading" role="status">
          <Spinner />
          <span>Загружаем карточку ученика…</span>
        </div>
      </Card>
    );
  }

  if (!result?.ok) {
    return (
      <Card>
        <LoadError
          title="Не удалось открыть карточку ученика"
          description="Локальное хранилище не ответило. Записи не изменены — попробуйте ещё раз."
          onRetry={retry}
        />
      </Card>
    );
  }

  const card = result.value;
  if (!card) {
    return (
      <Card>
        <StateMessage
          icon="search"
          title="Ученик не найден"
          description="Возможно, запись была удалена или ссылка устарела."
          action={
            <Link className={buttonClassName("secondary", "md")} to="/students">
              К списку учеников
            </Link>
          }
        />
      </Card>
    );
  }

  const { student, debt, paidTotal, upcomingCount, profile } = card;
  const debtPositive = debt > 0;

  async function handleCloseDebt() {
    if (debtBusy || !debtPositive) return;
    setDebtBusy(true);
    setDebtNotice(null);
    const closed = await appStudentBillingGateway.closeDebt(student.id);
    setDebtBusy(false);
    setDebtNotice(
      closed.ok
        ? {
            tone: "success",
            text: "Весь долг закрыт: оплаты созданы по существующим правилам. Данные обновлены.",
          }
        : {
            tone: "danger",
            text: "Не удалось закрыть долг. Записи не изменены — попробуйте ещё раз.",
          },
    );
  }

  return (
    <div className="tf-student-page">
      <div>
        <Link to="/students" className="tf-back-link">
          <Icon name="arrowLeft" size={17} />
          К списку учеников
        </Link>
      </div>

      <Card className="tf-student-hero">
        <div className="tf-student-hero__top">
          <div className="tf-student-identity">
            <span className="tf-avatar tf-avatar--lg" aria-hidden="true">
              {initials(student.name)}
            </span>
            <div className="tf-student-identity__text">
              <div className="tf-student-hero__name-line">
                <h2>{student.name}</h2>
                <Badge tone={student.isActive ? "success" : "neutral"}>
                  {student.isActive ? "Активен" : "Пауза"}
                </Badge>
              </div>
              <p className="tf-student-hero__contacts">
                {student.contacts || "Контакты пока не заполнены"}
              </p>
            </div>
          </div>
          <div className="tf-student-hero__actions">
            <Link
              to={`/teacher/students/${student.id}/learning`}
              className={buttonClassName("secondary", "md")}
            >
              Обучение
              <Icon name="chevronRight" size={17} />
            </Link>
            <Button variant="secondary" onClick={() => openStudentModal(student.id)}>
              Редактировать
            </Button>
            <Button
              variant="primary"
              onClick={() =>
                openLessonModal({ defaultKind: "one-off", presetParticipantIds: [student.id] })
              }
            >
              <Icon name="plus" size={17} />
              Добавить урок
            </Button>
            <Button
              variant="secondary"
              loading={debtBusy}
              disabled={debtBusy || !debtPositive}
              onClick={() => void handleCloseDebt()}
              title={!debtPositive ? "Задолженности нет" : undefined}
            >
              {debtBusy ? "Закрываем долг…" : "Закрыть весь долг"}
            </Button>
          </div>
        </div>

        {debtNotice ? (
          <div className="tf-student-hero__notice">
            <Alert tone={debtNotice.tone}>{debtNotice.text}</Alert>
          </div>
        ) : null}

        <div className="tf-student-hero__metrics">
          <div className="tf-stat-tile">
            <span className="tf-dir-metric__label">Ставка за час</span>
            <strong>{formatCurrency(student.defaultHourlyRate)}</strong>
          </div>
          <div className="tf-stat-tile">
            <span className="tf-dir-metric__label">Текущий долг</span>
            <strong className={debtPositive ? "is-danger" : "is-ok"}>
              {debtPositive ? formatCurrency(debt) : "Нет долга"}
            </strong>
          </div>
          <div className="tf-stat-tile">
            <span className="tf-dir-metric__label">Заплатил всего</span>
            <strong>{formatCurrency(paidTotal)}</strong>
          </div>
          <div className="tf-stat-tile">
            <span className="tf-dir-metric__label">Ближайших уроков</span>
            <strong>{upcomingCount}</strong>
          </div>
        </div>

        {student.notes ? (
          <div className="tf-student-hero__notes">
            <span className="tf-dir-metric__label">Заметки</span>
            <p>{student.notes}</p>
          </div>
        ) : null}
      </Card>

      {profile ? <ProfileSnapshot profile={profile} /> : null}

      <div className="tf-student-columns">
        <section className="tf-card tf-activity-card" aria-labelledby="student-lessons-title">
          <div className="tf-activity-card__head">
            <div>
              <h3 id="student-lessons-title" className="tf-section-title">
                История уроков
              </h3>
              <p className="tf-section-copy">
                Стоимость, статус и оплата каждого занятия. Нажмите на урок, чтобы открыть его карточку.
              </p>
            </div>
            <Badge tone="neutral">{lessonCount(card.lessons.length)}</Badge>
          </div>
          <LessonsHistory lessons={card.lessons} />
        </section>

        <section className="tf-card tf-activity-card" aria-labelledby="student-payments-title">
          <div className="tf-activity-card__head">
            <div>
              <h3 id="student-payments-title" className="tf-section-title">
                История оплат
              </h3>
              <p className="tf-section-copy">Полученные оплаты с привязкой к занятиям.</p>
            </div>
          </div>
          <PaymentsHistory card={card} />
        </section>
      </div>
    </div>
  );
}
