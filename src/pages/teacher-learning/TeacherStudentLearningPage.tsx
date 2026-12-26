import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../../shared/db/appDb";
import { useUiStore } from "../../app/stores/uiStore";
import { StudentHeroCard } from "../../features/learning/StudentHeroCard";
import { AchievementGrid } from "../../features/learning/AchievementGrid";
import { HomeworkCard } from "../../features/learning/HomeworkCard";
import { HomeworkReviewModal } from "../../features/learning/HomeworkReviewModal";
import { REWARD_TIER_LABELS } from "../../features/learning/RewardTierPicker";
import { EmptyState, PanelCard } from "../../shared/ui/components";
import { formatDateTime } from "../../shared/lib/date";
import type { HomeworkAssignment, RewardTransaction, RewardTier } from "../../entities/learning/model";
import { getStudentLearningSummary } from "../../shared/services/learningService";
import { getHomeworkAssignments } from "../../shared/services/homeworkService";
import { getAchievementStates } from "../../shared/services/achievementService";
import { getEquippedCosmetics } from "../../shared/services/characterService";
import { getCourses } from "../../shared/services/courseService";
import { assignCourse } from "../../shared/services/progressionService";
import { applyManualAdjustment, reverseReward } from "../../shared/services/rewardService";

const SOURCE_LABEL: Record<RewardTransaction["source"], string> = {
  lesson_attendance: "Урок",
  homework: "Домашнее задание",
  boss: "Босс",
  achievement: "Достижение",
  manual_adjustment: "Корректировка",
};

function txLabel(transaction: RewardTransaction): string {
  if (transaction.correctionKind === "reversal" || transaction.reversalOfId) return "Сторно";
  if (transaction.correctionKind === "manual") return "Ручная корректировка";
  return SOURCE_LABEL[transaction.source] ?? transaction.source;
}

export function TeacherStudentLearningPage() {
  const { studentId } = useParams();
  const pushRewardToast = useUiStore((state) => state.pushRewardToast);
  const setDemoStudentId = useUiStore((state) => state.setDemoStudentId);
  const navigate = useNavigate();
  const openStudentMap = (courseId: string) => {
    if (!studentId) return;
    setDemoStudentId(studentId);
    navigate(`/student/course/${courseId}`);
  };
  const [reviewing, setReviewing] = useState<HomeworkAssignment | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reversalTargetId, setReversalTargetId] = useState<string | null>(null);
  const [reversalReason, setReversalReason] = useState("");
  const [adjustKind, setAdjustKind] = useState<"coins" | "xp">("coins");
  const [adjustAmount, setAdjustAmount] = useState("");
  const [adjustReason, setAdjustReason] = useState("");
  const [busy, setBusy] = useState(false);

  const student = useLiveQuery(
    async () => (studentId ? await db.students.get(studentId) : undefined),
    [studentId],
  );
  const summary = useLiveQuery(
    () => (studentId && student ? getStudentLearningSummary(studentId) : Promise.resolve(null)),
    [student, studentId],
  );
  const transactions = useLiveQuery(
    async () =>
      studentId
        ? (await db.rewardTransactions.where("studentId").equals(studentId).toArray()).sort((a, b) =>
            b.createdAt.localeCompare(a.createdAt),
          )
        : [],
    [studentId],
  );
  const assignments = useLiveQuery(
    () => (studentId ? getHomeworkAssignments(studentId) : Promise.resolve([])),
    [studentId],
  );
  const achievementStates = useLiveQuery(
    () => (studentId ? getAchievementStates(studentId) : Promise.resolve([])),
    [studentId],
  );
  const equipped = useLiveQuery(
    () => (studentId ? getEquippedCosmetics(studentId) : Promise.resolve({})),
    [studentId],
  );
  const courses = useLiveQuery(() => getCourses(), []);

  const reversedIds = useMemo(
    () => new Set((transactions ?? []).map((tx) => tx.reversalOfId).filter((id): id is string => Boolean(id))),
    [transactions],
  );
  const activePositiveTransactions = useMemo(
    () =>
      (transactions ?? []).filter(
        (tx) => !tx.reversalOfId && tx.amount > 0 && !reversedIds.has(tx.id),
      ),
    [reversedIds, transactions],
  );
  const correctionJournal = useMemo(
    () =>
      (transactions ?? []).filter(
        (tx) => tx.source === "manual_adjustment" || Boolean(tx.reversalOfId) || Boolean(tx.correctionKind),
      ),
    [transactions],
  );

  async function handleAssign(courseId: string) {
    if (!studentId) return;
    setError("");
    setMessage("");
    setBusy(true);
    try {
      if (!courseId) throw new Error("Выберите курс.");
      await assignCourse(studentId, courseId);
      setMessage("Курс назначен. Ученик увидит карту и следующий доступный узел.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось назначить курс.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReverse() {
    if (!reversalTargetId) return;
    const reason = reversalReason.trim();
    if (!reason) {
      setError("Укажите причину сторно — она сохранится в журнале.");
      return;
    }
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await reverseReward({ transactionId: reversalTargetId, reason, createdBy: "teacher" });
      setReversalTargetId(null);
      setReversalReason("");
      setMessage("Создана обратная транзакция. Исходная награда осталась в журнале.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось выполнить сторно.");
    } finally {
      setBusy(false);
    }
  }

  async function handleManualAdjustment() {
    if (!studentId) return;
    setError("");
    setMessage("");
    const amount = Number(adjustAmount);
    if (!Number.isInteger(amount) || amount === 0) {
      setError("Сумма корректировки должна быть целым ненулевым числом: например, 10 или −5.");
      return;
    }
    if (!adjustReason.trim()) {
      setError("Укажите причину ручной корректировки.");
      return;
    }
    setBusy(true);
    try {
      await applyManualAdjustment({
        studentId,
        rewardKind: adjustKind,
        amount,
        reason: adjustReason.trim(),
        createdBy: "teacher",
      });
      setAdjustAmount("");
      setAdjustReason("");
      pushRewardToast({ title: "Корректировка записана", description: "Изменение сохранено в журнале наград.", tone: "info" });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось скорректировать награду.");
    } finally {
      setBusy(false);
    }
  }

  if (student === undefined) {
    return <PanelCard><p className="section-copy">Загружаем ученика…</p></PanelCard>;
  }
  if (!student) {
    return (
      <PanelCard>
        <EmptyState title="Ученик не найден" description="Возможно, запись была удалена или ссылка устарела." />
        <Link className="ghost-button" to="/students">К ученикам</Link>
      </PanelCard>
    );
  }
  if (!summary) {
    return <PanelCard><p className="section-copy">Собираем учебный профиль…</p></PanelCard>;
  }

  const { profile, course, currentNode, nextNode, streak } = summary;
  const showError = (text: string) => <p className="error-text" role="alert">{text}</p>;

  return (
    <div className="grid-cards">
      <div className="section-header">
        <div>
          <span className="eyebrow">Преподаватель · учебный профиль</span>
          <p className="section-copy">
            Игровой прогресс и журнал наград. Финансовые оплаты ученика находятся в <Link to={`/students/${student.id}`}>карточке ученика</Link> и не смешиваются с монетами.
          </p>
        </div>
        <div className="button-row">
          <Link className="ghost-button" to={`/students/${student.id}`}>Карточка ученика</Link>
          <Link className="ghost-button" to="/teacher/courses">Курсы</Link>
        </div>
      </div>

      <StudentHeroCard profile={profile} streak={streak} equipped={equipped ?? {}} />

      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Маршрут</span>
            <h3 className="section-title">Текущий курс и узлы</h3>
          </div>
          {course ? <button type="button" className="ghost-button" onClick={() => openStudentMap(course.id)}>Открыть карту ученика</button> : null}
        </div>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="assign-course">Назначить курс</label>
            <select
              id="assign-course"
              className="select"
              value={course?.id ?? ""}
              disabled={busy}
              onChange={(event) => void handleAssign(event.target.value)}
            >
              <option value="">Курс не назначен</option>
              {(courses ?? []).filter((item) => item.isActive).map((item) => (
                <option key={item.id} value={item.id}>{item.title}</option>
              ))}
            </select>
            <span className="section-copy">Смена курса начинает маршрут заново, но не удаляет ранее выданные награды.</span>
          </div>
          <div className="field">
            <span className="muted-label">Сейчас</span>
            <strong>{currentNode?.title ?? "нет активного узла"}</strong>
            <span className="section-copy">{course?.title ?? "Курс не назначен"}</span>
          </div>
          <div className="field">
            <span className="muted-label">Следующий доступный узел</span>
            <strong>{nextNode?.title ?? "все доступные шаги пройдены"}</strong>
            {nextNode ? <span className="section-copy">Шаг {nextNode.position} · {nextNode.kind === "boss" ? "босс" : nextNode.kind}</span> : null}
          </div>
        </div>
        {message ? <p className="notice" role="status">{message}</p> : null}
        {error ? showError(error) : null}
      </PanelCard>

      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Timeline и награды</span>
            <h3 className="section-title">История начислений</h3>
            <p className="section-copy">Награды за урок, ДЗ и боссов отображаются раздельно; отмена — это отдельная обратная запись с причиной.</p>
          </div>
        </div>
        {(transactions ?? []).length === 0 ? (
          <EmptyState title="Наград пока нет" description="Отметьте присутствие на проведённом уроке или проверьте домашнее задание." />
        ) : (
          <ul className="timeline-list reward-ledger">
            {(transactions ?? []).map((transaction) => {
              const canReverse = activePositiveTransactions.some((item) => item.id === transaction.id);
              const isReversal = Boolean(transaction.reversalOfId);
              const isCorrection = transaction.source === "manual_adjustment" || Boolean(transaction.correctionKind);
              return (
                <li key={transaction.id} className={isReversal ? "ledger-reversal" : ""}>
                  <div className="ledger-main">
                    <span className={`tag${isReversal ? " warning" : isCorrection ? "" : " success"}`}>
                      {txLabel(transaction)}
                    </span>
                    <span className="tag">{transaction.rewardKind === "coins" ? "монеты" : "XP"}</span>
                    <strong className={transaction.amount < 0 ? "amount-negative" : "amount-positive"}>
                      {transaction.amount > 0 ? "+" : ""}
                      {transaction.amount} {transaction.rewardKind === "coins" ? "монет" : "XP"}
                    </strong>
                    {transaction.tier ? <span className="tag">уровень «{REWARD_TIER_LABELS[transaction.tier as RewardTier] ?? transaction.tier}»</span> : null}
                  </div>
                  <p className="list-copy">{transaction.reason}</p>
                  <p className="section-copy">
                    {formatDateTime(transaction.createdAt, "24h")} · автор: {transaction.createdBy}
                    {reversedIds.has(transaction.id) ? " · уже сторнировано" : ""}
                  </p>
                  {canReverse ? (
                    reversalTargetId === transaction.id ? (
                      <div className="reversal-form">
                        <label className="field">
                          <span>Причина сторно (обязательно)</span>
                          <input
                            className="input"
                            value={reversalReason}
                            onChange={(event) => setReversalReason(event.target.value)}
                            placeholder="Например, награда выдана по ошибке"
                          />
                        </label>
                        <div className="button-row">
                          <button type="button" className="ghost-button" onClick={() => { setReversalTargetId(null); setReversalReason(""); }}>
                            Отмена
                          </button>
                          <button type="button" className="button" disabled={busy || !reversalReason.trim()} onClick={() => void handleReverse()}>
                            {busy ? "Записываем…" : "Подтвердить сторно"}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="ghost-button"
                        onClick={() => {
                          setError("");
                          setMessage("");
                          setReversalTargetId(transaction.id);
                          setReversalReason("");
                        }}
                      >
                        Сторнировать награду
                      </button>
                    )
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </PanelCard>

      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Ручная корректировка</span>
            <h3 className="section-title">Исправить награду</h3>
            <p className="section-copy">
              Создаёт отдельную запись в журнале. Отрицательная сумма не может сделать баланс отрицательным.
            </p>
          </div>
        </div>
        <div className="field-grid">
          <div className="field">
            <label htmlFor="adjust-kind">Что корректируем</label>
            <select id="adjust-kind" className="select" value={adjustKind} onChange={(event) => setAdjustKind(event.target.value as "coins" | "xp")}>
              <option value="coins">Монеты</option>
              <option value="xp">XP</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="adjust-amount">Сумма (целое число, можно со знаком минус)</label>
            <input id="adjust-amount" type="number" step={1} className="input" value={adjustAmount} onChange={(event) => setAdjustAmount(event.target.value)} placeholder="например, -5 или 10" />
          </div>
          <div className="field">
            <label htmlFor="adjust-reason">Причина</label>
            <input id="adjust-reason" className="input" value={adjustReason} onChange={(event) => setAdjustReason(event.target.value)} placeholder="Почему корректируем" />
          </div>
        </div>
        <button type="button" className="button" disabled={busy} onClick={() => void handleManualAdjustment()}>
          {busy ? "Записываем…" : "Записать корректировку"}
        </button>
      </PanelCard>

      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Журнал корректировок</span>
            <h3 className="section-title">Сторно и ручные изменения</h3>
          </div>
        </div>
        {correctionJournal.length === 0 ? (
          <p className="section-copy">Корректировок пока не было. Сторно и ручные правки появятся здесь с причиной и автором.</p>
        ) : (
          <ul className="timeline-list">
            {correctionJournal.map((transaction) => (
              <li key={transaction.id}>
                <span className="tag">{txLabel(transaction)}</span>
                <span>{transaction.rewardKind === "coins" ? "монеты" : "XP"}: {transaction.amount > 0 ? "+" : ""}{transaction.amount}</span>
                <span>{transaction.reason}</span>
                <span className="section-copy">{formatDateTime(transaction.createdAt, "24h")} · {transaction.createdBy}</span>
              </li>
            ))}
          </ul>
        )}
      </PanelCard>

      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Домашние задания</span>
            <h3 className="section-title">Все задания ученика</h3>
            <p className="section-copy">Новые задания создаются из карточки урока. Проверка фиксирует комментарий и награду за конкретную ревизию.</p>
          </div>
        </div>
        {(assignments ?? []).length === 0 ? (
          <EmptyState title="Домашних заданий пока нет" description="Откройте проведённый урок в календаре или карточке ученика и создайте задание в блоке «Обучение»." />
        ) : (
          <div className="stack-list">
            {(assignments ?? []).map((assignment) => (
              <HomeworkCard
                key={`${assignment.id}-${assignment.revision}-${assignment.status}-${assignment.teacherComment ?? ""}`}
                assignment={assignment}
                mode="teacher"
                onReview={setReviewing}
              />
            ))}
          </div>
        )}
      </PanelCard>

      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Достижения</span>
            <h3 className="section-title">Открытые и будущие</h3>
          </div>
        </div>
        <AchievementGrid states={achievementStates ?? []} />
      </PanelCard>

      {reviewing ? (
        <HomeworkReviewModal
          assignment={reviewing}
          onClose={() => setReviewing(null)}
          onReviewed={() => setReviewing(null)}
        />
      ) : null}
    </div>
  );
}
