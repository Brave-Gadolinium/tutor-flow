import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { useUiStore } from "../../app/stores/uiStore";
import { StudentHeroCard } from "../../features/learning/StudentHeroCard";
import { REWARD_TIER_LABELS } from "../../features/learning/RewardTierPicker";
import {
  getActiveStudentProfiles,
  getStudentLearningSummary,
  getUpcomingStudentLessons,
} from "../../shared/services/learningService";
import { getEquippedCosmetics } from "../../shared/services/characterService";
import { formatDateTime } from "../../shared/lib/date";
import { EmptyState, PanelCard } from "../../shared/ui/components";

export function StudentHomePage() {
  const demoStudentId = useUiStore((state) => state.demoStudentId);
  const setDemoStudentId = useUiStore((state) => state.setDemoStudentId);
  const profiles = useLiveQuery(() => getActiveStudentProfiles(), []);

  const selectedId =
    demoStudentId && profiles?.some((entry) => entry.profile.studentId === demoStudentId)
      ? demoStudentId
      : profiles?.[0]?.profile.studentId ?? null;

  useEffect(() => {
    if (selectedId && selectedId !== demoStudentId) setDemoStudentId(selectedId);
  }, [demoStudentId, selectedId, setDemoStudentId]);

  const summary = useLiveQuery(
    () => (selectedId ? getStudentLearningSummary(selectedId) : Promise.resolve(null)),
    [selectedId],
  );
  const equipped = useLiveQuery(
    () => (selectedId ? getEquippedCosmetics(selectedId) : Promise.resolve({})),
    [selectedId],
  );
  const upcomingLessons = useLiveQuery(
    () => (selectedId ? getUpcomingStudentLessons(selectedId) : Promise.resolve([])),
    [selectedId],
  );

  if (profiles === undefined) {
    return <PanelCard><p className="section-copy">Загружаем профиль ученика…</p></PanelCard>;
  }
  if (profiles.length === 0) {
    return (
      <PanelCard>
        <EmptyState
          title="Пока нет активных учеников"
          description="Добавьте ученика в разделе «Ученики» — для него автоматически появится учебный профиль. Затем преподаватель назначит курс."
        />
      </PanelCard>
    );
  }
  if (!summary) {
    return <PanelCard><p className="section-copy">Собираем учебный прогресс…</p></PanelCard>;
  }

  const { profile, course, nextNode, activeHomework, recentRewards, streak } = summary;
  const nextLesson = upcomingLessons?.[0] ?? null;

  return (
    <div className="grid-cards">
      <div className="section-header">
        <div>
          <span className="eyebrow">Демо-режим ученика</span>
          <p className="section-copy">
            Учебный профиль отделён от финансов преподавателя. Монеты — внутренняя награда, а не оплата занятия.
          </p>
        </div>
        <label className="field" style={{ minWidth: 240 }}>
          <span>Ученик</span>
          <select
            className="select"
            value={selectedId ?? ""}
            onChange={(event) => setDemoStudentId(event.target.value)}
          >
            {profiles.map((entry) => (
              <option key={entry.profile.studentId} value={entry.profile.studentId}>
                {entry.profile.displayName}
              </option>
            ))}
          </select>
        </label>
      </div>

      <StudentHeroCard profile={profile} streak={streak} equipped={equipped ?? {}} />

      <div className="student-overview-grid">
        <PanelCard>
          <span className="eyebrow">Следующий шаг</span>
          {nextNode && course ? (
            <>
              <h3 className="section-title">{nextNode.title}</h3>
              <p className="section-copy">{nextNode.description || "Следующий узел курса уже доступен."}</p>
              <div className="cluster" style={{ margin: "12px 0" }}>
                <span className="tag">{course.title}</span>
                <span className="tag success">Доступен</span>
                {nextNode.kind === "boss" ? <span className="tag warning">Босс</span> : null}
              </div>
              <Link className="button" to={`/student/course/${course.id}`}>
                {nextNode.kind === "boss" ? "Подготовиться к контрольной" : "Открыть карту курса"}
              </Link>
            </>
          ) : nextNode ? (
            <>
              <h3 className="section-title">{nextNode.title}</h3>
              <p className="section-copy">Курс ещё не назначен. Попросите преподавателя назначить курс в учебном профиле.</p>
            </>
          ) : course ? (
            <>
              <h3 className="section-title">Все доступные узлы пройдены</h3>
              <p className="section-copy">Отличная работа! Загляните в карту курса, чтобы увидеть путь целиком.</p>
              <Link className="ghost-button" to={`/student/course/${course.id}`}>Открыть карту</Link>
            </>
          ) : (
            <>
              <h3 className="section-title">Курс пока не назначен</h3>
              <p className="section-copy">
                Преподаватель может создать курс и назначить его вам. Пока можно посмотреть достижения и подготовить персонажа.
              </p>
              <Link className="ghost-button" to="/student/achievements">Достижения и персонаж</Link>
            </>
          )}
        </PanelCard>

        <PanelCard>
          <span className="eyebrow">Домашние задания</span>
          <h3 className="section-title">{activeHomework.length} активных</h3>
          {activeHomework.length === 0 ? (
            <p className="section-copy">Сейчас нет заданий, ожидающих выполнения или проверки.</p>
          ) : (
            <ul className="plain-list">
              {activeHomework.slice(0, 3).map((assignment) => (
                <li key={assignment.id}>
                  <strong>{assignment.title}</strong>
                  <span className="section-copy">
                    {" · "}
                    {assignment.dueAt ? `срок ${formatDateTime(assignment.dueAt, "24h")}` : "без срока"}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Link className="ghost-button" to="/student/homework">Все задания</Link>
        </PanelCard>

        <PanelCard>
          <span className="eyebrow">Ближайший урок</span>
          {nextLesson ? (
            <>
              <h3 className="section-title">{nextLesson.title}</h3>
              <p className="section-copy">
                {formatDateTime(nextLesson.startsAt, "24h")} · {nextLesson.durationMin} мин
              </p>
              <span className="tag">
                {nextLesson.lessonKind === "boss" ? "Контрольная-босс" : "Запланирован"}
              </span>
            </>
          ) : (
            <>
              <h3 className="section-title">Занятий пока нет</h3>
              <p className="section-copy">Когда преподаватель запланирует урок, он появится здесь.</p>
            </>
          )}
        </PanelCard>
      </div>

      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Последние награды</span>
            <h3 className="section-title">Журнал наград</h3>
          </div>
          <Link className="ghost-button" to="/student/achievements">Достижения</Link>
        </div>
        {recentRewards.length === 0 ? (
          <p className="section-copy">
            Награды появятся здесь после того, как преподаватель отметит присутствие на проведённом уроке или проверит домашнее задание.
          </p>
        ) : (
          <ul className="timeline-list">
            {recentRewards.slice(0, 8).map((transaction) => (
              <li key={transaction.id}>
                <span className="tag">
                  {transaction.rewardKind === "coins" ? "Монеты" : "XP"}
                </span>
                <strong className={transaction.amount < 0 ? "amount-negative" : ""}>
                  {transaction.amount > 0 ? "+" : ""}
                  {transaction.amount} {transaction.rewardKind === "coins" ? "монет" : "XP"}
                </strong>
                <span>
                  {transaction.tier ? `уровень «${REWARD_TIER_LABELS[transaction.tier]}» · ` : ""}
                  {transaction.reason}
                </span>
                <span className="section-copy">
                  {formatDateTime(transaction.createdAt, "24h")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </PanelCard>
    </div>
  );
}
