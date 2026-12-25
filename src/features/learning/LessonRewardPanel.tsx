import { useState } from "react";
import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import type {
  AttendanceStatus,
  CourseNode,
  HomeworkAssignment,
  RewardTier,
} from "../../entities/learning/model";
import { db } from "../../shared/db/appDb";
import { getStudentName } from "../../shared/lib/lessonPresentation";
import {
  awardLessonAttendance,
  getLessonAttendances,
  setLessonAttendance,
} from "../../shared/services/attendanceService";
import {
  createHomework,
  getHomeworkForLesson,
} from "../../shared/services/homeworkService";
import { useUiStore } from "../../app/stores/uiStore";
import { REWARD_TIER_LABELS, RewardTierPicker } from "./RewardTierPicker";
import { HomeworkCard } from "./HomeworkCard";
import { HomeworkReviewModal } from "./HomeworkReviewModal";
import { BossResultModal } from "./BossResultModal";

const attendanceOptions: Array<{ value: AttendanceStatus; label: string }> = [
  { value: "present", label: "Был" },
  { value: "absent", label: "Не был" },
  { value: "late", label: "Опоздал" },
  { value: "excused", label: "Уважительная причина" },
];

export function LessonRewardPanel({ lessonOverrideId }: { lessonOverrideId: string }) {
  const [tiers, setTiers] = useState<Record<string, RewardTier>>({});
  const [confirmingStudentId, setConfirmingStudentId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showCreateHomework, setShowCreateHomework] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<HomeworkAssignment | null>(null);
  const [bossTarget, setBossTarget] = useState<{ studentId: string; node: CourseNode } | null>(null);
  const [homeworkDraft, setHomeworkDraft] = useState({
    studentId: "",
    title: "",
    description: "",
    dueAt: "",
  });
  const pushRewardToast = useUiStore((state) => state.pushRewardToast);

  const lesson = useLiveQuery(() => db.lessonOverrides.get(lessonOverrideId), [lessonOverrideId]);
  const attendances = useLiveQuery(() => getLessonAttendances(lessonOverrideId), [lessonOverrideId]);
  const homeworks = useLiveQuery(() => getHomeworkForLesson(lessonOverrideId), [lessonOverrideId]);
  const students = useLiveQuery(() => db.students.toArray(), []);
  const profiles = useLiveQuery(() => db.studentProfiles.toArray(), []);
  const courses = useLiveQuery(() => db.courses.toArray(), []);
  const transactions = useLiveQuery(() => db.rewardTransactions.toArray(), []);
  const linkedNode = useLiveQuery(
    async () => (lesson?.learningNodeId ? await db.courseNodes.get(lesson.learningNodeId) : null),
    [lesson?.learningNodeId],
  );

  if (!lesson) {
    return (
      <section className="learning-subpanel">
        <h3 className="section-title">Обучение</h3>
        <p className="section-copy">Сохраните карточку урока, чтобы отметить присутствие и выдать награды.</p>
      </section>
    );
  }

  const participantIds = lesson.participantCharges.map((charge) => charge.studentId);
  const lessonId = lesson.id;
  const profileByStudentId = new Map((profiles ?? []).map((profile) => [profile.studentId, profile] as const));
  const attendanceByStudentId = new Map(
    (attendances ?? []).map((record) => [record.studentId, record] as const),
  );
  const txList = transactions ?? [];
  const isBoss = lesson.lessonKind === "boss" || linkedNode?.kind === "boss";
  const isLessonCompleted = lesson.status === "completed";

  function courseFor(studentId: string) {
    const profile = profileByStudentId.get(studentId);
    const courseId = linkedNode?.courseId ?? profile?.currentCourseId ?? null;
    return (courses ?? []).find((course) => course.id === courseId) ?? null;
  }

  function activeReward(studentId: string) {
    const tx = txList.find(
      (entry) =>
        entry.source === "lesson_attendance" &&
        entry.sourceId === lessonId &&
        entry.studentId === studentId &&
        entry.rewardKind === "coins" &&
        entry.reversalOfId === null &&
        !txList.some((reversal) => reversal.reversalOfId === entry.id),
    );
    if (!tx) return null;
    const xpTx = txList.find(
      (entry) =>
        entry.source === "lesson_attendance" &&
        entry.sourceId === lessonId &&
        entry.studentId === studentId &&
        entry.rewardKind === "xp" &&
        entry.reversalOfId === null &&
        !txList.some((reversal) => reversal.reversalOfId === entry.id),
    );
    return { coinTx: tx, xpTx };
  }

  async function changeAttendance(studentId: string, status: AttendanceStatus) {
    setError("");
    try {
      await setLessonAttendance({ lessonOverrideId, studentId, status });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось отметить присутствие.");
    }
  }

  async function confirmAward(studentId: string) {
    const tier = tiers[studentId] ?? "standard";
    setBusy(true);
    setError("");
    try {
      const beforeLevel = profileByStudentId.get(studentId)?.level ?? 1;
      const result = await awardLessonAttendance({
        lessonOverrideId,
        studentId,
        tier,
        createdBy: "teacher",
      });
      const course = courseFor(studentId);
      pushRewardToast({
        title: `Награда за урок: ${getStudentName(studentId, students ?? [])}`,
        description:
          result.level > beforeLevel
            ? `Уровень повышен до ${result.level}! Награда записана в журнал.`
            : `Уровень награды «${REWARD_TIER_LABELS[tier]}». Награда записана в журнал.`,
        coins: course?.rewardConfig.lesson[tier] ?? 0,
        xp: course?.rewardConfig.xp.lesson[tier] ?? 0,
      });
      setConfirmingStudentId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось выдать награду.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateHomework() {
    setError("");
    const studentId = homeworkDraft.studentId || participantIds[0] || "";
    if (!studentId) {
      setError("В уроке нет учеников, чтобы создать задание.");
      return;
    }
    let dueAt: string | null = null;
    if (homeworkDraft.dueAt) {
      const parsed = new Date(homeworkDraft.dueAt);
      if (Number.isNaN(parsed.getTime())) {
        setError("Укажите корректный срок сдачи.");
        return;
      }
      dueAt = parsed.toISOString();
    }
    setBusy(true);
    try {
      await createHomework({
        studentId,
        lessonOverrideId: lessonId,
        courseNodeId: linkedNode?.id ?? null,
        title: homeworkDraft.title,
        description: homeworkDraft.description,
        dueAt,
      });
      pushRewardToast({
        title: "Домашнее задание создано",
        description: "Ученик увидит его в разделе «Домашние задания».",
        tone: "info",
      });
      setHomeworkDraft({ studentId, title: "", description: "", dueAt: "" });
      setShowCreateHomework(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось создать задание.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="learning-subpanel" aria-label="Обучение">
      <div className="section-header">
        <div>
          <p className="learning-eyebrow">Обучение</p>
          <h3 className="section-title">Присутствие и награды</h3>
          <p className="section-copy">
            Монеты — внутренняя награда за учебные действия. Они не связаны с оплатой урока.
          </p>
        </div>
        {isBoss ? <span className="tag boss-tag">🐉 Контрольная-босс</span> : null}
      </div>

      {!isLessonCompleted ? (
        <div className="learning-notice">
          {lesson.status === "cancelled"
            ? "Урок отменён: награды не выдаются. Ранее выданные награды остаются в истории."
            : "Урок ещё не проведён. Сначала сохраните статус «Состоялся» и отметьте присутствие."}
        </div>
      ) : null}

      <div className="attendance-list">
        {participantIds.length === 0 ? (
          <p className="section-copy">В уроке нет участников.</p>
        ) : null}
        {participantIds.map((studentId) => {
          const attendance = attendanceByStudentId.get(studentId);
          const tier = tiers[studentId] ?? "standard";
          const course = courseFor(studentId);
          const active = activeReward(studentId);
          const studentName = getStudentName(studentId, students ?? []);
          const canAward = isLessonCompleted && attendance?.status === "present" && !isBoss && Boolean(course);
          return (
            <div key={studentId} className="attendance-card">
              <div className="attendance-head">
                <div>
                  <h4 className="list-title">{studentName}</h4>
                  <p className="list-copy">
                    {attendance
                      ? `Отмечено: ${attendanceOptions.find((option) => option.value === attendance.status)?.label}`
                      : "Присутствие не отмечено"}
                  </p>
                </div>
                <div className="field" style={{ margin: 0, minWidth: 210 }}>
                  <label htmlFor={`attendance-${lesson.id}-${studentId}`}>Присутствие на уроке</label>
                  <select
                    id={`attendance-${lesson.id}-${studentId}`}
                    className="select"
                    value={attendance?.status ?? ""}
                    onChange={(event) => {
                      if (event.target.value) {
                        void changeAttendance(studentId, event.target.value as AttendanceStatus);
                      }
                    }}
                  >
                    <option value="" disabled>Не отмечен</option>
                    {attendanceOptions.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              {isBoss ? (
                <div className="boss-lesson-row">
                  {linkedNode?.kind === "boss" ? (
                    <>
                      <p className="section-copy">
                        Результат контрольной фиксируется отдельно. Награда зависит от итога:
                        не пройден — без награды, пройден — базовая, побеждён с бонусом — повышенная.
                      </p>
                      <button
                        type="button"
                        className="button"
                        onClick={() => setBossTarget({ studentId, node: linkedNode })}
                      >
                        Зафиксировать результат босса
                      </button>
                    </>
                  ) : (
                    <p className="section-copy">
                      Урок отмечен как контрольная, но не связан с узлом-боссом карты. Свяжите его с узлом
                      в форме выше и сохраните изменения.
                    </p>
                  )}
                </div>
              ) : active ? (
                <div className="lesson-reward-done">
                  <div>
                    <strong>Награда за урок уже выдана</strong>
                    <p className="section-copy">
                      +{active.coinTx.amount} монет · +{active.xpTx?.amount ?? 0} XP
                      {active.coinTx.tier ? ` · уровень «${REWARD_TIER_LABELS[active.coinTx.tier]}»` : ""}
                    </p>
                  </div>
                  <Link className="ghost-button" to={`/teacher/students/${studentId}/learning`}>
                    Журнал корректировок
                  </Link>
                </div>
              ) : canAward && course ? (
                <div className="lesson-award">
                  <RewardTierPicker
                    name={`lesson-tier-${lesson.id}-${studentId}`}
                    label={`Награда за урок: ${studentName}`}
                    coins={course.rewardConfig.lesson}
                    xp={course.rewardConfig.xp.lesson}
                    value={tier}
                    onChange={(nextTier) => {
                      setTiers((previous) => ({ ...previous, [studentId]: nextTier }));
                      if (confirmingStudentId === studentId) setConfirmingStudentId(null);
                    }}
                    disabled={busy}
                  />
                  {confirmingStudentId === studentId ? (
                    <div className="confirm-box" role="group" aria-label="Подтверждение награды">
                      <div>
                        <strong>Подтвердите награду</strong>
                        <p className="section-copy">
                          Ученик: {studentName} · уровень «{REWARD_TIER_LABELS[tier]}» ·{" "}
                          +{course.rewardConfig.lesson[tier]} монет и +{course.rewardConfig.xp.lesson[tier]} XP.
                          Причина: награда за присутствие на уроке «{lesson.title}».
                        </p>
                      </div>
                      <div className="button-row">
                        <button
                          type="button"
                          className="ghost-button"
                          onClick={() => setConfirmingStudentId(null)}
                          disabled={busy}
                        >
                          Отмена
                        </button>
                        <button
                          type="button"
                          className="button"
                          onClick={() => void confirmAward(studentId)}
                          disabled={busy}
                        >
                          {busy ? "Выдача…" : "Подтвердить и выдать"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="button-row">
                      <button
                        type="button"
                        className="button"
                        onClick={() => setConfirmingStudentId(studentId)}
                        disabled={busy}
                      >
                        Выдать награду
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <p className="section-copy">
                  {!isLessonCompleted
                    ? "Награда станет доступна после проведения урока."
                    : attendance?.status !== "present"
                      ? "Награда за урок доступна только ученику со статусом «Был». Опоздание и уважительная причина не дают награду автоматически."
                      : "Назначьте ученику курс, чтобы определить награду."}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {error ? <div className="learning-error" role="alert">{error}</div> : null}

      <div className="homework-section">
        <div className="section-header">
          <div>
            <h3 className="section-title">Домашнее задание к уроку</h3>
            <p className="section-copy">
              Награда за ДЗ — отдельное событие. Она выдаётся после проверки отправленной работы.
            </p>
          </div>
          <button
            type="button"
            className="ghost-button"
            onClick={() => {
              setShowCreateHomework((value) => !value);
              setHomeworkDraft((draft) => ({
                ...draft,
                studentId: draft.studentId || participantIds[0] || "",
              }));
            }}
          >
            {showCreateHomework ? "Свернуть" : "Создать домашнее задание"}
          </button>
        </div>
        {showCreateHomework ? (
          <div className="homework-create-form">
            <div className="field-grid">
              <div className="field">
                <label htmlFor={`homework-student-${lesson.id}`}>Ученик</label>
                <select
                  id={`homework-student-${lesson.id}`}
                  className="select"
                  value={homeworkDraft.studentId || participantIds[0] || ""}
                  onChange={(event) =>
                    setHomeworkDraft((draft) => ({ ...draft, studentId: event.target.value }))
                  }
                >
                  {participantIds.map((studentId) => (
                    <option key={studentId} value={studentId}>
                      {getStudentName(studentId, students ?? [])}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor={`homework-due-${lesson.id}`}>Срок сдачи</label>
                <input
                  id={`homework-due-${lesson.id}`}
                  type="datetime-local"
                  className="input"
                  value={homeworkDraft.dueAt}
                  onChange={(event) =>
                    setHomeworkDraft((draft) => ({ ...draft, dueAt: event.target.value }))
                  }
                />
              </div>
            </div>
            <div className="field">
              <label htmlFor={`homework-title-${lesson.id}`}>Название задания</label>
              <input
                id={`homework-title-${lesson.id}`}
                className="input"
                value={homeworkDraft.title}
                onChange={(event) =>
                  setHomeworkDraft((draft) => ({ ...draft, title: event.target.value }))
                }
                placeholder="Например: повторить дроби, упражнения 1–5"
              />
            </div>
            <div className="field">
              <label htmlFor={`homework-description-${lesson.id}`}>Что нужно сделать</label>
              <textarea
                id={`homework-description-${lesson.id}`}
                className="textarea"
                value={homeworkDraft.description}
                onChange={(event) =>
                  setHomeworkDraft((draft) => ({ ...draft, description: event.target.value }))
                }
                placeholder="Инструкция для ученика"
              />
            </div>
            <div className="button-row">
              <button
                type="button"
                className="button"
                onClick={() => void handleCreateHomework()}
                disabled={busy || !homeworkDraft.title.trim()}
              >
                {busy ? "Создание…" : "Создать задание"}
              </button>
              <button type="button" className="ghost-button" onClick={() => setShowCreateHomework(false)}>
                Отмена
              </button>
            </div>
          </div>
        ) : null}
        <div className="homework-list">
          {(homeworks ?? []).length === 0 ? (
            <p className="section-copy">К этому уроку пока нет домашних заданий.</p>
          ) : (
            (homeworks ?? []).map((assignment) => (
              <HomeworkCard
                key={assignment.id}
                assignment={assignment}
                mode="teacher"
                onReview={setReviewTarget}
              />
            ))
          )}
        </div>
      </div>

      {reviewTarget ? (
        <HomeworkReviewModal
          assignment={reviewTarget}
          onClose={() => setReviewTarget(null)}
        />
      ) : null}
      {bossTarget ? (
        <BossResultModal
          studentId={bossTarget.studentId}
          node={bossTarget.node}
          lessonOverrideId={lesson.id}
          onClose={() => setBossTarget(null)}
        />
      ) : null}
    </section>
  );
}
