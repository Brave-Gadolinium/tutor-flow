import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { HomeworkAssignment, RewardTier } from "../../entities/learning/model";
import { db } from "../../shared/db/appDb";
import { Modal } from "../../shared/ui/components";
import {
  getHomeworkSubmissionHistory,
  isHomeworkOverdue,
  reviewHomework,
} from "../../shared/services/homeworkService";
import { useUiStore } from "../../app/stores/uiStore";
import { RewardTierPicker } from "./RewardTierPicker";

export function HomeworkReviewModal({
  assignment,
  onClose,
  onReviewed,
}: {
  assignment: HomeworkAssignment;
  onClose: () => void;
  onReviewed?: () => void;
}) {
  const [tier, setTier] = useState<RewardTier | null>(assignment.rewardTier ?? "standard");
  const [comment, setComment] = useState(assignment.teacherComment ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pushRewardToast = useUiStore((state) => state.pushRewardToast);
  const course = useLiveQuery(async () => {
    const node = assignment.courseNodeId ? await db.courseNodes.get(assignment.courseNodeId) : null;
    const profile = await db.studentProfiles.where("studentId").equals(assignment.studentId).first();
    const courseId = node?.courseId ?? profile?.currentCourseId ?? null;
    return courseId ? ((await db.courses.get(courseId)) ?? null) : null;
  }, [assignment.courseNodeId, assignment.studentId]);
  const history = useLiveQuery(
    () => getHomeworkSubmissionHistory(assignment.id),
    [assignment.id],
  );
  const alreadyReviewed = assignment.status === "reviewed" && assignment.rewardRevision === assignment.revision;
  const overdue = isHomeworkOverdue(assignment);
  const currentSubmission = history?.find((entry) => entry.revision === assignment.revision);

  async function handleReview() {
    if (!tier) {
      setError("Выберите уровень награды за домашнее задание.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await reviewHomework({
        assignmentId: assignment.id,
        tier,
        teacherComment: comment,
        createdBy: "teacher",
      });
      if (alreadyReviewed) {
        pushRewardToast({
          title: "Комментарий обновлён",
          description: "Награда за эту ревизию уже была выдана ранее и не начисляется повторно.",
          tone: "info",
        });
      } else {
        pushRewardToast({
          title: `Домашнее задание проверено: ${assignment.title}`,
          description:
            result.coinsAwarded > 0 || result.xpAwarded > 0
              ? "Награда зачислена в журнал ученика."
              : "Работа принята с нулевой наградой по настройкам курса.",
          coins: result.coinsAwarded,
          xp: result.xpAwarded,
        });
      }
      onReviewed?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось проверить работу.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={alreadyReviewed ? "Комментарий к проверенной работе" : "Проверка домашнего задания"}
      description={`${assignment.title} · ревизия ${assignment.revision}`}
      onClose={onClose}
    >
      {alreadyReviewed ? (
        <div className="learning-notice" style={{ marginBottom: 14 }}>
          Работа уже проверена: +{assignment.coinsAwarded} монет и +{assignment.xpAwarded} XP.
          Изменение комментария не начисляет награду повторно.
        </div>
      ) : null}
      <div className="homework-review-answer">
        <h4 className="list-title">Ответ ученика</h4>
        {currentSubmission?.submissionText ? (
          <p className="homework-answer-text">{currentSubmission.submissionText}</p>
        ) : (
          <p className="section-copy">Текстовый ответ не приложен.</p>
        )}
        {currentSubmission?.submissionUrl ? (
          <a className="homework-link" href={currentSubmission.submissionUrl} target="_blank" rel="noreferrer">
            {currentSubmission.submissionUrl}
          </a>
        ) : null}
        {currentSubmission?.attachments?.map((attachment) => (
          <a
            key={attachment.name}
            className="homework-link"
            href={attachment.dataUrl}
            download={attachment.name}
          >
            Скачать файл: {attachment.name}
          </a>
        ))}
        {overdue ? <span className="tag warning">Срок истёк — награда всё равно доступна</span> : null}
      </div>
      {!alreadyReviewed ? (
        course ? (
          <RewardTierPicker
            name="homework-review-tier"
            label="Награда за домашнее задание"
            coins={course.rewardConfig.homework}
            xp={course.rewardConfig.xp.homework}
            value={tier}
            onChange={setTier}
            disabled={busy}
          />
        ) : (
          <div className="learning-error">Ученику не назначен курс — награду определить нельзя.</div>
        )
      ) : null}
      <div className="field" style={{ marginTop: 14 }}>
        <label htmlFor="homework-review-comment">Комментарий учителя ученику</label>
        <textarea
          id="homework-review-comment"
          className="textarea"
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder="Коротко: что получилось, что улучшить, следующий шаг"
        />
      </div>
      {error ? <div className="learning-error" role="alert">{error}</div> : null}
      <div className="button-row" style={{ justifyContent: "flex-end", marginTop: 16 }}>
        <button type="button" className="ghost-button" onClick={onClose} disabled={busy}>
          Отмена
        </button>
        <button
          type="button"
          className="button"
          onClick={handleReview}
          disabled={busy || !tier || (!alreadyReviewed && course === undefined) || (!alreadyReviewed && course === null)}
        >
          {busy ? "Сохранение…" : alreadyReviewed ? "Сохранить комментарий" : "Подтвердить проверку и награду"}
        </button>
      </div>
    </Modal>
  );
}
