import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { LessonOverride } from "../../entities/lesson/model";
import { db } from "../../shared/db/appDb";
import { getLessonAttendances, awardLessonAttendance } from "../../shared/services/attendanceService";
import { getHomeworkForLessonForStudent, reviewHomework } from "../../shared/services/homeworkService";
import { getStudentLearningSummary } from "../../shared/services/learningService";
import { useUiStore } from "../../app/stores/uiStore";
import { GameIcon } from "../../shared/ui/GameIcon";
import { formatNumber } from "../../shared/lib/gameFormat";
import type { RewardTier } from "../../entities/learning/model";

const TIERS: Array<{ id: RewardTier; title: string; hint: string }> = [
  { id: "low", title: "Меньше", hint: "Аккуратная работа" },
  { id: "standard", title: "Достаточно", hint: "Хороший результат" },
  { id: "high", title: "Больше", hint: "Отличный результат" },
];

export function LessonCompletionModal({
  lesson,
  studentId,
  onClose,
}: {
  lesson: LessonOverride;
  studentId: string;
  onClose: () => void;
}) {
  const [tier, setTier] = useState<RewardTier>("standard");
  const modalRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const nodes = modalRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (!nodes || nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      const inside = modalRef.current?.contains(active ?? null) ?? false;
      if (event.shiftKey && (active === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, []);

  const [busy, setBusy] = useState(false);
  const [homeworkTier, setHomeworkTier] = useState<RewardTier>("standard");
  const [editingHomework, setEditingHomework] = useState(false);
  const pushRewardToast = useUiStore((state) => state.pushRewardToast);
  const summary = useLiveQuery(() => getStudentLearningSummary(studentId), [studentId]);
  const attendance = useLiveQuery(
    () => getLessonAttendances(lesson.id).then((items) => items.find((item) => item.studentId === studentId)),
    [lesson.id, studentId],
  );
  const homework = useLiveQuery(
    () => getHomeworkForLessonForStudent(lesson.id, studentId),
    [lesson.id, studentId],
  );
  const transactions = useLiveQuery(
    () => db.rewardTransactions.where("sourceId").equals(lesson.id).toArray(),
    [lesson.id],
  );

  const lessonAlreadyAwarded = useMemo(() => {
    return (transactions ?? []).some(
      (tx) =>
        tx.studentId === studentId &&
        tx.source === "lesson_attendance" &&
        tx.rewardKind === "coins" &&
        tx.amount > 0 &&
        !tx.reversalOfId,
    );
  }, [transactions, studentId]);

  const config = summary?.course?.rewardConfig;
  const profile = summary?.profile;
  const studentName = profile?.displayName ?? "Ученик";
  const studentRaw = useLiveQuery(() => db.students.get(studentId), [studentId]);
  const firstName = (studentRaw?.name ?? studentName).split(" ")[0];

  // К уроку может быть привязано несколько заданий. Для награды берём отправленное
  // на проверку (его можно проверить), иначе — первое задание для информационного статуса.
  const submittedHomework = useMemo(
    () => (homework ?? []).find((item) => item.status === "submitted"),
    [homework],
  );
  const reviewedHomework = useMemo(
    () => (homework ?? []).find((item) => item.status === "reviewed"),
    [homework],
  );
  const linkedHomework = submittedHomework ?? reviewedHomework ?? homework?.[0];
  const canAwardHomework = Boolean(submittedHomework);
  const homeworkReviewed = Boolean(reviewedHomework) && !submittedHomework;
  const [homeworkDone, setHomeworkDone] = useState(true);
  const effectiveHomeworkDone = canAwardHomework ? homeworkDone : false;
  // После проверки показываем фактически выданный уровень, а не сброшенный
  // по умолчанию «стандартный»: иначе повторно открытая модалка врёт о начисленной награде.
  const displayHomeworkTier: RewardTier = homeworkReviewed
    ? (reviewedHomework?.rewardTier ?? "standard")
    : homeworkTier;
  const homeworkCoins = config?.homework[displayHomeworkTier] ?? (displayHomeworkTier === "low" ? 10 : displayHomeworkTier === "standard" ? 25 : 40);
  const homeworkXp = config?.xp.homework[displayHomeworkTier] ?? (displayHomeworkTier === "low" ? 25 : displayHomeworkTier === "standard" ? 75 : 120);
  const lessonCoins = config?.lesson[tier] ?? (tier === "low" ? 10 : tier === "standard" ? 25 : 40);
  const lessonXp = config?.xp.lesson[tier] ?? (tier === "low" ? 50 : tier === "standard" ? 125 : 200);
  const waitingForSubmission = Boolean(linkedHomework) && linkedHomework?.status === "assigned";
  const homeworkLabel = effectiveHomeworkDone || homeworkReviewed
    ? "ДЗ выполнено"
    : waitingForSubmission
      ? "Ждёт сдачи"
      : "ДЗ не выполнено";
  const alreadyAwarded = lessonAlreadyAwarded && (!effectiveHomeworkDone || homeworkReviewed);
  const homeworkWillBeAwarded = effectiveHomeworkDone && canAwardHomework;
  // Награда определяется курсом ученика. До загрузки сводки и без курса
  // не показываем активную кнопку, которая заведомо приведёт к отказу.
  const summaryLoaded = summary !== undefined;
  const courseMissing = summaryLoaded && summary.course === null;
  const rewardUnavailable = !summaryLoaded || courseMissing;

  const handleAward = async () => {
    if (busy || alreadyAwarded || rewardUnavailable) return;
    setBusy(true);
    try {
      const beforeProfile = await db.studentProfiles.where("studentId").equals(studentId).first();
      let awardedLesson = lessonAlreadyAwarded;
      let awardedHomework = false;
      if (!awardedLesson) {
        await awardLessonAttendance({
          lessonOverrideId: lesson.id,
          studentId,
          tier,
          createdBy: "Преподаватель",
        });
        awardedLesson = true;
      }
      if (homeworkWillBeAwarded && submittedHomework) {
        await reviewHomework({
          assignmentId: submittedHomework.id,
          tier: homeworkTier,
          teacherComment: "Награда за домашнее задание к уроку.",
          createdBy: "Преподаватель",
        });
        awardedHomework = true;
      }
      // Показываем реальное зачисление из профиля: сюда входят не только награда
      // урока/ДЗ, но и автоматические бонусы за открытые достижения.
      const afterProfile = await db.studentProfiles.where("studentId").equals(studentId).first();
      const coins = Math.max(0, (afterProfile?.coinsBalance ?? 0) - (beforeProfile?.coinsBalance ?? 0));
      const xp = Math.max(0, (afterProfile?.xp ?? 0) - (beforeProfile?.xp ?? 0));
      const plannedCoins = (awardedLesson && !lessonAlreadyAwarded ? lessonCoins : 0) + (awardedHomework ? homeworkCoins : 0);
      const extraBonus = coins > plannedCoins;
      pushRewardToast({
        title: awardedHomework ? "Награды выданы!" : "Награда выдана!",
        description: `${firstName} получил(а) награду за урок «${lesson.title}»${awardedHomework ? ` и домашнее задание «${submittedHomework?.title ?? ""}»` : ""}.${extraBonus ? " Включая бонус за новое достижение." : ""}`,
        coins,
        xp,
        tone: "reward",
      });
    } catch (error) {
      pushRewardToast({
        title: "Не удалось выдать награду",
        description: error instanceof Error ? error.message : "Неизвестная ошибка",
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="reward-overlay" role="presentation" onClick={onClose}>
      <div
        ref={modalRef}
        className="reward-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reward-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="reward-modal__aurora" aria-hidden="true" />
        <button ref={closeRef} type="button" className="reward-modal__close" onClick={onClose} aria-label="Закрыть окно награды">
          <GameIcon name="close" size={20} />
        </button>

        <header className="reward-modal__hero">
          <div className="reward-modal__avatar">
            <img src="/game/student-artem.png" alt={`${firstName} на уроке`} />
            <span className="reward-coin reward-coin--1" aria-hidden="true">🪙</span>
            <span className="reward-coin reward-coin--2" aria-hidden="true">🪙</span>
            <span className="reward-coin reward-coin--3" aria-hidden="true">🪙</span>
            <span className="reward-spark reward-spark--1" aria-hidden="true">✦</span>
            <span className="reward-spark reward-spark--2" aria-hidden="true">✦</span>
          </div>
          <div className="reward-modal__titles">
            <div className="reward-modal__status">
              <span className="reward-laurel" aria-hidden="true">🌿</span>
              <span className="reward-check"><GameIcon name="check" size={24} stroke={3} /></span>
              <h1 id="reward-modal-title">Урок завершён</h1>
              <span className="reward-laurel reward-laurel--right" aria-hidden="true">🌿</span>
            </div>
            <div className="reward-modal__student">
              <h2>{firstName}</h2>
              <span className="attendance-pill">
                <GameIcon name="check" size={15} stroke={3} />
                {attendance?.status === "present" ? "Был на уроке" : attendance?.status === "late" ? "Опоздал(а)" : "Присутствие не отмечено"}
              </span>
            </div>
          </div>
          <div className="reward-modal__mini-wallet">
            <span><img src="/game/coins-sm.png" alt="" /> {formatNumber(profile?.coinsBalance ?? 0)} <small>монет</small></span>
            <span><b className="xp-gem">XP</b> {formatNumber(profile?.xp ?? 0)} <small>опыта</small></span>
          </div>
        </header>

        <section className="reward-lesson">
          <div className="reward-lesson__heading">
            <h3><span className="gift-icon" aria-hidden="true">🎁</span> Награда за урок</h3>
            <p>Выберите размер награды за проведённый урок.</p>
          </div>
          <div className="reward-tiers" role="radiogroup" aria-label="Размер награды за урок">
            {TIERS.map((item) => {
              const selected = tier === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`reward-tier${selected ? " selected" : ""}`}
                  onClick={() => setTier(item.id)}
                >
                  {selected && <span className="reward-tier__tick"><GameIcon name="check" size={17} stroke={3} /></span>}
                  <strong>{item.title}</strong>
                  <small>{item.hint}</small>
                  <div className="reward-tier__amount">
                    <span className="coins-stack" aria-hidden="true"><img src={item.id === "high" ? "/game/coins-md.png" : "/game/coins-sm.png"} alt="" /></span>
                    <div>
                      <b>{formatNumber(config?.lesson[item.id] ?? (item.id === "low" ? 10 : item.id === "standard" ? 25 : 40))}</b>
                      <span>Монеты</span>
                    </div>
                  </div>
                  <hr />
                  <div className="reward-tier__xp">
                    <span className="xp-gem">XP</span>
                    <div>
                      <b>{formatNumber(config?.xp.lesson[item.id] ?? (item.id === "low" ? 50 : item.id === "standard" ? 125 : 200))}</b>
                      <span>Опыт</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <section className="reward-results">
          <h3><GameIcon name="clipboard" size={24} /> Итоги урока</h3>
          <div className="reward-results__chips">
            <span><GameIcon name="check" size={16} stroke={3} /> Разобрали новую тему</span>
            <span><GameIcon name="check" size={16} stroke={3} /> Выполнили практику</span>
            <span><GameIcon name="check" size={16} stroke={3} /> Закрепили материал</span>
          </div>
        </section>

        <section className="reward-homework">
          <div className="reward-homework__info">
            <span className="reward-homework__cap" aria-hidden="true">🎓</span>
            <div>
              <h3>Награда за домашнее задание</h3>
              <p>
                {linkedHomework
                  ? `Задание «${linkedHomework.title}». Выдаётся отдельно, после проверки.`
                  : "К этому уроку домашнее задание не привязано."}
              </p>
            </div>
          </div>
          <button
            type="button"
            className={`hw-done-toggle${effectiveHomeworkDone || homeworkReviewed ? " done" : ""}`}
            onClick={() => setHomeworkDone((value) => !value)}
            aria-pressed={effectiveHomeworkDone || homeworkReviewed}
            disabled={!canAwardHomework}
            title={waitingForSubmission
              ? "Ученик ещё не отправил работу на проверку"
              : !linkedHomework
                ? "К уроку нет домашнего задания"
                : homeworkReviewed
                  ? "Награда за это задание уже выдана"
                  : undefined}
          >
            <span><GameIcon name={effectiveHomeworkDone || homeworkReviewed ? "check" : "clock"} size={17} stroke={2.5} /></span>
            {homeworkLabel}
          </button>
          <div className={`reward-homework__amount${homeworkWillBeAwarded || homeworkReviewed ? "" : " muted"}`}>
            <span><img src="/game/coins-sm.png" alt="" /> {homeworkWillBeAwarded || homeworkReviewed ? formatNumber(homeworkCoins) : "—"} <small>Монеты</small></span>
            <span><b className="xp-gem">XP</b> {homeworkWillBeAwarded || homeworkReviewed ? formatNumber(homeworkXp) : "—"} <small>Опыт</small></span>
          </div>
          <button
            type="button"
            className="reward-homework__edit"
            aria-label="Изменить размер награды за домашнее задание"
            aria-expanded={editingHomework}
            onClick={() => setEditingHomework((value) => !value)}
            disabled={!canAwardHomework}
          >
            <GameIcon name="edit" size={20} />
          </button>
          {editingHomework && canAwardHomework ? (
            <div className="reward-homework__tiers" role="radiogroup" aria-label="Размер награды за домашнее задание">
              {TIERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={homeworkTier === item.id}
                  className={homeworkTier === item.id ? "active" : ""}
                  onClick={() => setHomeworkTier(item.id)}
                >
                  {item.title}
                </button>
              ))}
            </div>
          ) : null}
        </section>

        <button
          type="button"
          className={`reward-submit${alreadyAwarded ? " awarded" : ""}`}
          onClick={handleAward}
          disabled={busy || alreadyAwarded || lesson.status !== "completed" || rewardUnavailable}
          aria-describedby={courseMissing ? "reward-availability-note" : undefined}
        >
          <GameIcon name={alreadyAwarded ? "check" : "gift"} size={24} stroke={2.2} />
          <span>
            {busy
              ? "Выдаём награду…"
              : alreadyAwarded
                ? "Награда уже выдана"
                : !summaryLoaded
                  ? "Проверяем данные ученика…"
                  : courseMissing
                    ? "Награда недоступна"
                    : "Выдать награду"}
          </span>
          <i className="reward-submit__spark reward-submit__spark--l" aria-hidden="true">✦</i>
          <i className="reward-submit__spark reward-submit__spark--r" aria-hidden="true">✦</i>
        </button>
        {courseMissing ? (
          <p id="reward-availability-note" className="reward-availability-note" role="status">
            Назначьте ученику курс, чтобы определить награду за урок и домашнее задание.
          </p>
        ) : null}
      </div>
    </div>
  );
}
