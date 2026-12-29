import { Link } from "react-router-dom";
import { Alert, Button, Card, Icon, Spinner, StateMessage, buttonClassName } from "../../../shared/design";
import { formatDateTime } from "../../../shared/lib/date";
import { formatDueShort, formatNumber, plural, xpViewModel } from "../../../shared/lib/gameFormat";
import { checkedStudentWeekDays, STUDENT_WEEK_DAYS } from "../../../shared/lib/studentView";
import { useGameStudent } from "../../../shared/ui/useGameStudent";
import type { StudentHomeworkPreview, StudentProfileOverview } from "../application/studentProfile";
import { useStudentProfile } from "./useStudentProfile";
import "./studentProfile.css";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "У";
  return parts
    .slice(0, 2)
    .map((part) => Array.from(part)[0]?.toUpperCase() ?? "")
    .join("");
}

function daysLabel(count: number): string {
  return `${count} ${plural(count, "день", "дня", "дней")}`;
}

function homeworkStatus(status: StudentHomeworkPreview["status"]): {
  label: string;
  tone: "info" | "warn" | "danger" | "neutral";
} {
  if (status === "submitted") return { label: "На проверке", tone: "info" };
  if (status === "returned") return { label: "Требуются правки", tone: "danger" };
  if (status === "reviewed") return { label: "Проверено", tone: "neutral" };
  return { label: "В работе", tone: "warn" };
}

function ProfileHero({ profile }: { profile: StudentProfileOverview }) {
  const xp = xpViewModel(profile.xp);
  const checkedDays = checkedStudentWeekDays(profile.streak);
  const xpPercent = Math.round(xp.percent);
  return (
    <Card className="tf-profile-hero">
      <div className="tf-profile-hero__main">
        <span className="tf-profile-avatar" aria-hidden="true">
          {initials(profile.displayName)}
        </span>
        <div className="tf-profile-hero__hello">
          <p className="tf-profile-kicker">Личный учебный профиль</p>
          <h2>{profile.displayName}</h2>
          <p className="tf-profile-hero__lead">
            Здесь собрано всё для движения по курсу: опыт, награды и ближайшие шаги.
          </p>
        </div>
        <div className="tf-profile-level" aria-label={`Уровень ${profile.level}`}>
          <span>Уровень</span>
          <strong>{profile.level}</strong>
        </div>
      </div>

      <div className="tf-profile-xp">
        <div className="tf-profile-xp__top">
          <span className="tf-profile-xp__label">Опыт</span>
          <strong>
            {formatNumber(xp.current)} / {formatNumber(xp.target)} XP
          </strong>
        </div>
        <div
          className="tf-profile-progress"
          role="progressbar"
          aria-label="Прогресс уровня"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={xpPercent}
          aria-valuetext={`${xpPercent}%`}
        >
          <span style={{ width: `${xp.percent}%` }} />
        </div>
        <p className="tf-profile-xp__hint">
          До {profile.level + 1} уровня осталось {formatNumber(xp.remaining)} XP.
        </p>
      </div>

      <div className="tf-profile-stats">
        <div className="tf-profile-stat">
          <span className="tf-profile-stat__label">Монеты</span>
          <strong>{formatNumber(profile.coins)}</strong>
          <span className="tf-profile-stat__hint">внутренний баланс ученика</span>
        </div>
        <div className="tf-profile-stat">
          <span className="tf-profile-stat__label">
            <Icon name="flame" size={16} />
            Серия занятий
          </span>
          <strong>{daysLabel(profile.streak)}</strong>
          <div
            className="tf-profile-week"
            role="img"
            aria-label={`Посещения на этой неделе: ${daysLabel(profile.streak)} подряд`}
          >
            {STUDENT_WEEK_DAYS.map((day, index) => (
              <span key={day} className={`tf-profile-day${checkedDays[index] ? " is-done" : ""}`}>
                <span className="tf-profile-day__mark" aria-hidden="true">
                  {checkedDays[index] ? <Icon name="check" size={11} /> : null}
                </span>
                <small>{day}</small>
              </span>
            ))}
          </div>
        </div>
        <div className="tf-profile-stat">
          <span className="tf-profile-stat__label">
            <Icon name="trophy" size={16} />
            Достижения
          </span>
          <strong>
            {profile.achievements.unlocked} / {profile.achievements.total}
          </strong>
          <span className="tf-profile-stat__hint">открыто</span>
        </div>
      </div>
    </Card>
  );
}

function NextLessonCard({ profile }: { profile: StudentProfileOverview }) {
  const lesson = profile.nextLesson;
  return (
    <section className="tf-profile-panel" aria-labelledby="tf-profile-next-title">
      <Card className="tf-profile-card">
        <div className="tf-profile-card__head">
          <div className="tf-profile-card__title">
            <span className="tf-profile-card__icon" aria-hidden="true">
              <Icon name="calendar" size={20} />
            </span>
            <h2 id="tf-profile-next-title">Следующий урок</h2>
          </div>
          <Link to="/lessons" className="tf-profile-link">
            Мои уроки
            <Icon name="chevronRight" size={16} />
          </Link>
        </div>
        {lesson ? (
          <div className="tf-profile-next">
            <p className="tf-profile-next__date">{formatDateTime(lesson.startsAt)}</p>
            <h3>{lesson.title}</h3>
            <div className="tf-profile-next__meta">
              <span className="tf-profile-pill" data-tone="info">
                Запланирован
              </span>
              <span>{lesson.durationMin} минут</span>
            </div>
          </div>
        ) : (
          <div className="tf-profile-empty">
            <span className="tf-profile-empty__icon" aria-hidden="true">
              <Icon name="calendar" size={24} />
            </span>
            <div>
              <strong>Ближайших уроков нет</strong>
              <p>
                Когда преподаватель запланирует занятие, оно появится здесь с датой, временем и
                длительностью.
              </p>
            </div>
          </div>
        )}
      </Card>
    </section>
  );
}

function GoalCard({ profile }: { profile: StudentProfileOverview }) {
  const course = profile.course;
  const total = profile.totalNodes;
  const completed = Math.min(profile.completedNodes, total);
  const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
  return (
    <section className="tf-profile-panel" aria-labelledby="tf-profile-goal-title">
      <Card className="tf-profile-card">
        <div className="tf-profile-card__head">
          <div className="tf-profile-card__title">
            <span className="tf-profile-card__icon" aria-hidden="true">
              <Icon name="courses" size={20} />
            </span>
            <h2 id="tf-profile-goal-title">Текущая цель</h2>
          </div>
          {course ? (
            <Link to={`/student/course/${course.id}`} className="tf-profile-link">
              Карта курса
              <Icon name="chevronRight" size={16} />
            </Link>
          ) : null}
        </div>
        {!course ? (
          <div className="tf-profile-empty">
            <span className="tf-profile-empty__icon" aria-hidden="true">
              <Icon name="courses" size={24} />
            </span>
            <div>
              <strong>Курс пока не назначен</strong>
              <p>
                Учебный маршрут ещё не выбран. Когда преподаватель назначит курс, здесь появится
                текущая цель и прогресс по шагам.
              </p>
            </div>
          </div>
        ) : (
          <div className="tf-profile-goal">
            <p className="tf-profile-goal__course">{course.title}</p>
            {profile.currentNodeTitle ? (
              <h3>Закрыть «{profile.currentNodeTitle}»</h3>
            ) : total > 0 ? (
              <h3>Доступных шагов пока нет</h3>
            ) : (
              <h3>В курсе пока нет шагов</h3>
            )}
            {!profile.currentNodeTitle ? (
              <p className="tf-profile-goal__hint">
                {total > 0
                  ? "Все шаги уже пройдены или ещё не открыты. Следующий шаг появится, когда будут выполнены условия курса."
                  : "Преподаватель ещё не добавил шаги в этот курс."}
              </p>
            ) : null}
            {total > 0 ? (
              <>
                <div
                  className="tf-profile-progress tf-profile-progress--goal"
                  role="progressbar"
                  aria-label="Прогресс текущей цели"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                  aria-valuetext={`${percent}%`}
                >
                  <span style={{ width: `${percent}%` }} />
                </div>
                <div className="tf-profile-goal__numbers">
                  <span>
                    {completed} из {total} {plural(total, "шаг", "шага", "шагов")}
                  </span>
                  <strong>{percent}%</strong>
                </div>
              </>
            ) : null}
          </div>
        )}
      </Card>
    </section>
  );
}

function HomeworkCard({ profile }: { profile: StudentProfileOverview }) {
  const visible = profile.activeHomework.slice(0, 3);
  const hidden = profile.activeHomework.length - visible.length;
  return (
    <section className="tf-profile-panel" aria-labelledby="tf-profile-homework-title">
      <Card className="tf-profile-card">
        <div className="tf-profile-card__head">
          <div className="tf-profile-card__title">
            <span className="tf-profile-card__icon" aria-hidden="true">
              <Icon name="homework" size={20} />
            </span>
            <h2 id="tf-profile-homework-title">Домашние задания</h2>
          </div>
          <Link to="/student/homework" className="tf-profile-link">
            Все задания
            <Icon name="chevronRight" size={16} />
          </Link>
        </div>
        {visible.length === 0 ? (
          <div className="tf-profile-empty">
            <span className="tf-profile-empty__icon" aria-hidden="true">
              <Icon name="homework" size={24} />
            </span>
            <div>
              <strong>Активных заданий нет</strong>
              <p>Новые задания появятся здесь после урока. Проверенные работы остаются в истории.</p>
            </div>
          </div>
        ) : (
          <>
            <ul className="tf-profile-homework">
              {visible.map((item) => {
                const status = homeworkStatus(item.status);
                return (
                  <li key={item.id}>
                    <Link to="/student/homework" className="tf-profile-homework__row">
                      <span className="tf-profile-homework__main">
                        <strong>{item.title}</strong>
                        <span>До {formatDueShort(item.dueAt)}</span>
                      </span>
                      <span className="tf-profile-pill" data-tone={status.tone}>
                        {status.label}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
            {hidden > 0 ? (
              <p className="tf-profile-more">
                И ещё {hidden} {plural(hidden, "задание", "задания", "заданий")} в разделе «Домашние
                задания».
              </p>
            ) : null}
          </>
        )}
      </Card>
    </section>
  );
}

function AchievementsCard({ profile }: { profile: StudentProfileOverview }) {
  const { unlocked, total, preview } = profile.achievements;
  const percent = total > 0 ? Math.round((unlocked / total) * 100) : 0;
  return (
    <section className="tf-profile-panel" aria-labelledby="tf-profile-achievements-title">
      <Card className="tf-profile-card">
        <div className="tf-profile-card__head">
          <div className="tf-profile-card__title">
            <span className="tf-profile-card__icon tf-profile-card__icon--gold" aria-hidden="true">
              <Icon name="trophy" size={20} />
            </span>
            <h2 id="tf-profile-achievements-title">Достижения</h2>
          </div>
          <Link to="/student/achievements" className="tf-profile-link">
            Все достижения
            <Icon name="chevronRight" size={16} />
          </Link>
        </div>
        {total === 0 ? (
          <div className="tf-profile-empty">
            <span className="tf-profile-empty__icon" aria-hidden="true">
              <Icon name="trophy" size={24} />
            </span>
            <div>
              <strong>Достижения пока не настроены</strong>
              <p>Список наград появится здесь, когда каталог достижений будет доступен.</p>
            </div>
          </div>
        ) : (
          <>
            <div className="tf-profile-achievements__summary">
              <p>
                <strong>{unlocked}</strong> из {total} открыто
              </p>
              <div
                className="tf-profile-progress tf-profile-progress--gold"
                role="progressbar"
                aria-label="Открытые достижения"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                aria-valuetext={`${percent}%`}
              >
                <span style={{ width: `${percent}%` }} />
              </div>
            </div>
            <div className="tf-profile-achievements__grid">
              {preview.map((item) => (
                <div
                  key={item.id}
                  className={`tf-profile-achievement${item.unlocked ? " is-unlocked" : ""}`}
                >
                  <span className="tf-profile-achievement__medal" aria-hidden="true">
                    <Icon name="trophy" size={20} />
                  </span>
                  <span className="tf-profile-achievement__title">{item.title}</span>
                  <small>{item.unlocked ? "Открыто" : "Закрыто"}</small>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>
    </section>
  );
}

/**
 * T05 / F13: новый облегчённый профиль ученика в дизайне A.
 * Показывает только фактические учебные данные выбранного активного ученика.
 */
export function StudentProfilePage() {
  const { selectedId, profiles, isLoading: studentsLoading, setStudent } = useGameStudent();
  const { result, loading, retry } = useStudentProfile(selectedId);
  const profile = result?.ok ? result.value : null;

  return (
    <div className="tf-profile">
      <header className="tf-profile-head">
        <div>
          <p className="tf-page-eyebrow">Учебный профиль</p>
          <h1 className="tf-page-title">Профиль ученика</h1>
          <p className="tf-profile-head__lead">
            Успехи, следующий урок и активные задания — на одном экране.
          </p>
        </div>
        {profiles.length > 1 ? (
          <label className="tf-profile-switch" htmlFor="tf-profile-student">
            <span>Демо-ученик</span>
            <select
              id="tf-profile-student"
              className="tf-input"
              value={selectedId}
              onChange={(event) => setStudent(event.target.value)}
            >
              {profiles.map((item) => (
                <option key={item.studentId} value={item.studentId}>
                  {item.displayName}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </header>

      {studentsLoading || (selectedId.length > 0 && loading) ? (
        <Card>
          <div className="tf-loading" role="status">
            <Spinner />
            <span>Загружаем учебный профиль…</span>
          </div>
        </Card>
      ) : selectedId.length === 0 ? (
        <Card>
          <StateMessage
            icon="students"
            title="Нет активного учебного профиля"
            description="Добавьте ученика и убедитесь, что он активен: профиль появится автоматически. Уже созданные профили паузы остаются в архиве."
            action={
              <Link to="/settings" className={buttonClassName("secondary", "md")}>
                Открыть настройки
              </Link>
            }
          />
        </Card>
      ) : result === undefined ? (
        <Card>
          <div className="tf-loading" role="status">
            <Spinner />
            <span>Загружаем учебный профиль…</span>
          </div>
        </Card>
      ) : !result.ok ? (
        <Card>
          <div className="tf-load-error">
            <Alert tone="danger" title="Не удалось загрузить учебный профиль">
              Локальное хранилище не ответило. Данные не изменены — попробуйте ещё раз.
            </Alert>
            <div>
              <Button variant="secondary" onClick={retry}>
                Повторить
              </Button>
            </div>
          </div>
        </Card>
      ) : profile === null ? (
        <Card>
          <StateMessage
            icon="students"
            title="Профиль ученика не найден"
            description="Возможно, ученик был переведён в паузу или запись изменилась. Выберите другого ученика в настройках демо-режима."
          />
        </Card>
      ) : (
        <>
          <ProfileHero profile={profile} />
          <div className="tf-profile-grid">
            <NextLessonCard profile={profile} />
            <GoalCard profile={profile} />
            <HomeworkCard profile={profile} />
            <AchievementsCard profile={profile} />
          </div>
        </>
      )}
    </div>
  );
}
