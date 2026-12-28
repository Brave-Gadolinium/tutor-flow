import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { useGameStudent } from "../../shared/ui/useGameStudent";
import { getStudentLearningSummary, getUpcomingStudentLessons } from "../../shared/services/learningService";
import { getAchievementStates } from "../../shared/services/achievementService";
import { SHOWCASE } from "../../shared/db/showcaseSeed";
import { useUiStore } from "../../app/stores/uiStore";
import { GameIcon } from "../../shared/ui/GameIcon";
import { formatDueShort, formatNumber, formatTime, xpViewModel } from "../../shared/lib/gameFormat";
import { checkedStudentWeekDays, STUDENT_WEEK_DAYS } from "../../shared/lib/studentView";
import { isRewriteShellEnabled } from "../../app/config/rewriteFlags";
import { StudentProfilePage } from "../../modules/students/ui/StudentProfilePage";

const achievementPreviewMeta: Record<string, { icon: string; tone: string }> = {
  first_lesson: { icon: "book", tone: "violet" },
  five_lessons: { icon: "target", tone: "amber" },
  first_boss: { icon: "trophy", tone: "violet" },
  level_5: { icon: "mountain", tone: "cyan" },
  first_homework: { icon: "clipboard", tone: "violet" },
  homework_streak_3: { icon: "bolt", tone: "amber" },
  boss_without_hints: { icon: "star", tone: "amber" },
};

export function StudentHomePage() {
  return isRewriteShellEnabled() ? <StudentProfilePage /> : <LegacyStudentHomePage />;
}

function LegacyStudentHomePage() {
  const { selectedId: studentId, profile } = useGameStudent();
  const pushRewardToast = useUiStore((state) => state.pushRewardToast);
  const summary = useLiveQuery(
    () => (studentId ? getStudentLearningSummary(studentId) : Promise.resolve(null)),
    [studentId],
  );
  const upcoming = useLiveQuery(
    () => (studentId ? getUpcomingStudentLessons(studentId) : Promise.resolve([])),
    [studentId],
  );
  const achievementStates = useLiveQuery(
    () => (studentId ? getAchievementStates(studentId) : Promise.resolve([])),
    [studentId],
  );

  if (!profile || !summary) {
    return (
      <div className="profile-page">
        <div className="game-loader">Загружаем учебный профиль…</div>
      </div>
    );
  }

  const xp = xpViewModel(profile.xp);
  const courseId = profile.currentCourseId ?? summary.course?.id ?? SHOWCASE.courseId;
  const activeHomeworks = summary.activeHomework.slice(0, 3);
  const nextLesson = upcoming?.[0];
  const unlockedCount = (achievementStates ?? []).filter((state) => state.studentAchievement).length;
  const streak = Math.max(0, summary.streak);
  const checkedDays = checkedStudentWeekDays(streak);
  const completedNodes = Object.values(summary.statuses).filter((status) => status === "completed").length;
  const totalNodes = Math.max(1, summary.nodes.length);
  const currentTitle = summary.currentNode?.title ?? "Неравенства";
  const goalPercent = Math.round((completedNodes / totalNodes) * 100);
  const previewAchievements = (achievementStates ?? []).slice(0, 5).map((state) => ({
    title: state.achievement.title,
    icon: achievementPreviewMeta[state.achievement.code]?.icon ?? "lock",
    tone: state.studentAchievement ? achievementPreviewMeta[state.achievement.code]?.tone ?? "violet" : "locked",
    unlocked: Boolean(state.studentAchievement),
  }));
  const lockedAchievementCount = Math.max(0, (achievementStates?.length ?? 0) - unlockedCount);

  return (
    <div className="profile-page">
      <header className="profile-heading">
        <div className="profile-heading__title">
          <span className="title-slash" aria-hidden="true">/</span>
          <h1>Профиль ученика</h1>
        </div>
        <div className="profile-heading__actions">
          <button
            type="button"
            className="profile-icon-btn"
            aria-label="Уведомления"
            title="Уведомления"
            onClick={() => pushRewardToast({
              title: "Новых уведомлений нет",
              description: "Мы сообщим здесь, когда преподаватель проверит работу или назначит урок.",
              tone: "info",
            })}
          >
            <GameIcon name="bell" size={22} />
            <span className="profile-icon-btn__dot" />
          </button>
          <Link to="/student/achievements" className="profile-icon-btn" aria-label="Персонаж">
            <GameIcon name="user" size={22} />
          </Link>
        </div>
      </header>

      <section className="profile-hero glass-strong">
        <div className="profile-hero__sky" aria-hidden="true" />
        <img className="profile-hero__boy" src="/game/hero-boy.png" alt="Юный исследователь с рюкзаком и компасом" />
        <img className="profile-hero__cliff" src="/game/temple-cliff.png" alt="" aria-hidden="true" />
        <div className="profile-hero__content">
          <div className="profile-hero__greeting">
            <h2>Привет! <span aria-hidden="true">👋</span></h2>
            <p>Продолжай исследовать знания<br />вместе с Tutor Flow!</p>
          </div>

          <div className="profile-hero__progress">
            <div className="level-shield" aria-label={`Уровень ${profile.level}`}>
              <span className="level-shield__wing level-shield__wing--left" aria-hidden="true" />
              <span className="level-shield__wing level-shield__wing--right" aria-hidden="true" />
              <div className="level-shield__plate">
                <span className="level-shield__label">Уровень</span>
                <strong>{profile.level}</strong>
              </div>
            </div>
            <div className="profile-xp">
              <div className="profile-xp__top">
                <strong><span className="profile-xp__xp">XP</span> {formatNumber(xp.current)} / {formatNumber(xp.target)}</strong>
                <span>До {profile.level + 1} уровня:<br /><b>{formatNumber(xp.remaining)} XP</b></span>
              </div>
              <div className="neon-progress neon-progress--cyan" role="progressbar" aria-label="Прогресс уровня" aria-valuenow={Math.round(xp.percent)} aria-valuetext={`${Math.round(xp.percent)}%`} aria-valuemin={0} aria-valuemax={100}>
                <span style={{ width: `${xp.percent}%` }} />
              </div>
            </div>
          </div>

          <div className="profile-hero__stats">
            <div className="hero-stat glass-soft">
              <img className="hero-stat__coins" src="/game/coins-md.png" alt="" aria-hidden="true" />
              <div>
                <span>Монеты</span>
                <strong>{formatNumber(profile.coinsBalance)}</strong>
              </div>
              <Link to="/student/achievements" className="hero-stat__plus" aria-label="Открыть магазин предметов" title="Открыть магазин предметов">
                <GameIcon name="plus" size={18} />
              </Link>
            </div>
            <div className="hero-streak glass-soft">
              <div className="hero-streak__flame" aria-hidden="true">🔥</div>
              <div className="hero-streak__label">
                <span>Серия</span>
                <strong>{streak} {streak === 7 ? "дней" : "дн."}</strong>
              </div>
              <button
                type="button"
                className="hero-streak__info"
                aria-label="Как работает серия"
                title="Как работает серия"
                onClick={() => pushRewardToast({
                  title: "Серия занятий",
                  description: "Занимайся и выполняй задания каждый день — серия растёт, а награды становятся больше.",
                  tone: "info",
                })}
              >
                <GameIcon name="info" size={16} />
              </button>
              <div className="hero-streak__days">
                {STUDENT_WEEK_DAYS.map((day, index) => (
                  <div key={day} className={`streak-day${checkedDays[index] ? " done" : ""}`}>
                    <span className="streak-day__check"><GameIcon name="check" size={15} stroke={3} /></span>
                    <small>{day}</small>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="profile-grid">
        <section className="glass next-lesson">
          <div className="card-head">
            <h2><span className="card-head__icon violet"><GameIcon name="cap" size={24} /></span>Следующий урок</h2>
          </div>
          <div className="next-lesson__body">
            <img className="next-lesson__art" src="/game/london.png" alt="" aria-hidden="true" />
            <div className="next-lesson__content">
              <span className="subject-pill"><span aria-hidden="true">🇬🇧</span> Английский язык</span>
              <h3>{nextLesson?.title ?? "Времена в английском: практика и реальные примеры"}</h3>
              <div className="next-lesson__meta">
                <span><GameIcon name="clock" size={19} /> {nextLesson?.durationMin ?? 45} минут</span>
                <span><GameIcon name="chart" size={19} /> Средний уровень</span>
              </div>
            </div>
          </div>
          <Link to={`/student/course/${courseId}`} className="coral-cta">
            <span className="coral-cta__play"><GameIcon name="play" size={23} fill="currentColor" /></span>
            <span>Продолжить обучение</span>
            <span className="coral-cta__spark"><GameIcon name="sparkles" size={28} /></span>
          </Link>
        </section>

        <section className="glass homework-preview">
          <div className="card-head">
            <h2><span className="card-head__icon violet"><GameIcon name="clipboard" size={24} /></span>Домашние задания</h2>
            <Link to="/student/homework" className="card-link">Смотреть все <GameIcon name="arrowRight" size={17} /></Link>
          </div>
          <div className="homework-preview__list">
            {activeHomeworks.length === 0 ? (
              <div className="homework-preview__empty">
                <strong>Всё выполнено!</strong>
                <span>Новые задания появятся после урока.</span>
              </div>
            ) : (
              activeHomeworks.map((item) => {
                const statusLabel = item.status === "returned" ? "Требуются правки" : item.status === "submitted" ? "На проверке" : "В работе";
                const due = item.dueAt ? formatDueShort(item.dueAt) : null;
                return (
                  <Link to="/student/homework" className="hw-preview-row" key={item.id}>
                    <span className="hw-preview-row__check" aria-hidden="true" />
                    <span className="hw-preview-row__main">
                      <strong>{item.title}</strong>
                      <span>{statusLabel}{due ? <> <i>•</i> <em className={due === "завтра" || due === "сегодня" ? "urgent" : ""}>до {due}</em></> : null}</span>
                    </span>
                    <GameIcon name="chevronRight" size={19} />
                  </Link>
                );
              })
            )}
          </div>
        </section>

        <section className="glass achievements-preview">
          <div className="card-head">
            <h2><span className="card-head__icon gold"><GameIcon name="trophy" size={25} /></span>Достижения</h2>
            <Link to="/student/achievements" className="card-link">Все достижения <GameIcon name="arrowRight" size={17} /></Link>
          </div>
          <div className="medal-row">
            {achievementStates === undefined ? (
              <div className="preview-medals-empty">Загружаем достижения…</div>
            ) : (
              <>
                {previewAchievements.map((medal) => (
                  <div className={`preview-medal preview-medal--${medal.tone}${medal.unlocked ? " is-unlocked" : ""}`} key={medal.title}>
                    <div className="preview-medal__badge">
                      <GameIcon name={medal.unlocked ? medal.icon : "lock"} size={30} stroke={2} />
                    </div>
                    <span>{medal.title}</span>
                  </div>
                ))}
                {lockedAchievementCount > 0 ? (
                  <div className="preview-medal preview-medal--locked">
                    <div className="preview-medal__badge"><GameIcon name="lock" size={28} /></div>
                    <span>Ещё {lockedAchievementCount} достижений</span>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </section>

        <section className="glass goal-card">
          <div className="card-head">
            <h2><span className="card-head__icon purple-target"><GameIcon name="target" size={25} /></span>Текущая цель</h2>
            <Link to={`/student/course/${courseId}`} className="card-link">Изменить цель <GameIcon name="arrowRight" size={17} /></Link>
          </div>
          <div className="goal-card__body">
            <div className="goal-card__art">
              <img src="/game/goal-mountain.png" alt="" aria-hidden="true" />
            </div>
            <div className="goal-card__content">
              <h3>{summary.currentNode ? `Закрыть «${currentTitle}»` : "Курс не выбран"}</h3>
              <div className="goal-progress">
                <div className="neon-progress neon-progress--cyan" role="progressbar" aria-label="Прогресс текущей цели" aria-valuenow={goalPercent} aria-valuetext={`${goalPercent}%`} aria-valuemin={0} aria-valuemax={100}>
                  <span style={{ width: `${goalPercent}%` }} />
                </div>
                <strong>{goalPercent}%</strong>
              </div>
            </div>
          </div>
        </section>
      </div>

      <div className="profile-footnote">
        <span><GameIcon name="clock" size={15} /> Ближайшее занятие: {nextLesson ? `${formatDueShort(nextLesson.startsAt)}, ${formatTime(nextLesson.startsAt)}` : "по расписанию"}</span>
        <Link to="/settings">Настройки профиля и роли</Link>
      </div>
    </div>
  );
}
