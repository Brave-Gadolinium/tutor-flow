import { useState } from "react";
import type { HomeworkAssignment, HomeworkStatus } from "../../entities/learning/model";
import { formatDateTime } from "../../shared/lib/date";
import {
  isHomeworkOverdue,
  submitHomework,
} from "../../shared/services/homeworkService";
import { useUiStore } from "../../app/stores/uiStore";

const statusLabels: Record<HomeworkStatus, string> = {
  assigned: "Назначено",
  submitted: "На проверке",
  reviewed: "Проверено",
  returned: "На доработке",
};

export function HomeworkStatusTag({ status }: { status: HomeworkStatus }) {
  const className =
    status === "reviewed"
      ? "success"
      : status === "submitted"
        ? "warning"
        : status === "returned"
          ? "danger"
          : "";
  return <span className={`tag ${className}`}>{statusLabels[status]}</span>;
}

export function HomeworkCard({
  assignment,
  mode,
  onReview,
  onChanged,
}: {
  assignment: HomeworkAssignment;
  mode: "student" | "teacher";
  onReview?: (assignment: HomeworkAssignment) => void;
  onChanged?: () => void;
}) {
  const [text, setText] = useState(assignment.submissionText ?? "");
  const [url, setUrl] = useState(assignment.submissionUrl ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(assignment.status === "assigned" || assignment.status === "returned");
  const pushRewardToast = useUiStore((state) => state.pushRewardToast);
  const overdue = isHomeworkOverdue(assignment);

  async function handleSubmit() {
    if (!text.trim() && !url.trim()) {
      setError("Добавьте текст ответа или ссылку на работу.");
      return;
    }
    if (url.trim() && !/^https?:\/\//i.test(url.trim())) {
      setError("Ссылка должна начинаться с http:// или https://");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await submitHomework(assignment.id, { submissionText: text, submissionUrl: url });
      pushRewardToast({
        title: "Работа отправлена учителю",
        description: `«${assignment.title}» · ревизия ${assignment.revision + 1}`,
        tone: "info",
      });
      setShowForm(false);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось отправить работу.");
    } finally {
      setBusy(false);
    }
  }

  const reviewed = assignment.status === "reviewed";
  const zeroReward = reviewed && assignment.coinsAwarded === 0 && assignment.xpAwarded === 0;

  return (
    <article className={`homework-card${overdue && !reviewed ? " homework-overdue" : ""}`}>
      <div className="homework-card-head">
        <div>
          <div className="cluster" style={{ marginBottom: 6 }}>
            <HomeworkStatusTag status={assignment.status} />
            {overdue && !reviewed ? <span className="tag warning">Срок истёк</span> : null}
            {assignment.status === "reviewed" && assignment.rewardRevision !== assignment.revision ? (
              <span className="tag">Новая ревизия ещё не проверена</span>
            ) : null}
          </div>
          <h3 className="list-title">{assignment.title}</h3>
          {assignment.description ? <p className="list-copy">{assignment.description}</p> : null}
        </div>
        {assignment.dueAt ? (
          <div className="homework-due">
            <span>Срок</span>
            <strong>{formatDateTime(assignment.dueAt)}</strong>
          </div>
        ) : (
          <div className="homework-due">
            <span>Срок</span>
            <strong>без срока</strong>
          </div>
        )}
      </div>

      {mode === "student" ? (
        <>
          {assignment.status === "submitted" ? (
            <div className="homework-answer-box">
              <strong>Ответ отправлен, ждём проверки учителя.</strong>
              {assignment.submissionText ? <p>{assignment.submissionText}</p> : null}
              {assignment.submissionUrl ? <span className="homework-link">{assignment.submissionUrl}</span> : null}
              {assignment.attachments?.map((attachment) => (
                <a
                  key={attachment.name}
                  className="homework-link"
                  href={attachment.dataUrl}
                  download={attachment.name}
                >
                  Скачать файл: {attachment.name}
                </a>
              ))}
            </div>
          ) : null}
          {assignment.status === "returned" ? (
            <div className="learning-notice">
              Учитель вернул работу на доработку{assignment.teacherComment ? `: ${assignment.teacherComment}` : ". Исправьте ответ и отправьте снова."}
            </div>
          ) : null}
          {reviewed ? (
            <div className="homework-result">
              <div className="reward-result-values">
                <span className="reward-pill reward-pill-coins">+{assignment.coinsAwarded} монет</span>
                <span className="reward-pill reward-pill-xp">+{assignment.xpAwarded} XP</span>
              </div>
              {zeroReward ? (
                <p className="learning-notice">
                  Работа проверена и принята. Награда за эту ревизию равна нулю по текущим настройкам курса —
                  это не ошибка. Обратная связь учителя важнее монет.
                </p>
              ) : null}
              {assignment.teacherComment ? (
                <blockquote className="homework-comment">
                  <span>Комментарий учителя</span>
                  {assignment.teacherComment}
                </blockquote>
              ) : (
                <p className="section-copy">Учитель проверил работу без текстового комментария.</p>
              )}
            </div>
          ) : null}
          {assignment.status === "submitted" ? null : (
            <>
              {!showForm && assignment.status === "reviewed" ? (
                <button type="button" className="ghost-button" onClick={() => setShowForm(true)}>
                  Отправить новую редакцию
                </button>
              ) : null}
              {showForm ? (
                <div className="homework-form">
                  <div className="field">
                    <label htmlFor={`homework-text-${assignment.id}`}>Текст ответа</label>
                    <textarea
                      id={`homework-text-${assignment.id}`}
                      className="textarea"
                      value={text}
                      onChange={(event) => setText(event.target.value)}
                      placeholder="Расскажите, как решили задачу, или приложите ссылку"
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`homework-url-${assignment.id}`}>Ссылка на работу (необязательно)</label>
                    <input
                      id={`homework-url-${assignment.id}`}
                      className="input"
                      inputMode="url"
                      value={url}
                      onChange={(event) => setUrl(event.target.value)}
                      placeholder="https://…"
                    />
                  </div>
                  {error ? <div className="learning-error" role="alert">{error}</div> : null}
                  <div className="button-row">
                    <button type="button" className="button" onClick={handleSubmit} disabled={busy}>
                      {busy
                        ? "Отправка…"
                        : assignment.revision > 0
                          ? `Отправить ревизию ${assignment.revision + 1}`
                          : "Отправить работу"}
                    </button>
                    {assignment.revision > 0 ? (
                      <button type="button" className="ghost-button" onClick={() => setShowForm(false)}>
                        Свернуть
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </>
      ) : (
        <>
          {assignment.submissionText ? (
            <div className="homework-answer-box">
              <strong>Ответ ученика</strong>
              <p>{assignment.submissionText}</p>
            </div>
          ) : null}
          {assignment.submissionUrl ? (
            <a className="homework-link" href={assignment.submissionUrl} target="_blank" rel="noreferrer">
              {assignment.submissionUrl}
            </a>
          ) : null}
          {assignment.attachments?.map((attachment) => (
            <a
              key={attachment.name}
              className="homework-link"
              href={attachment.dataUrl}
              download={attachment.name}
            >
              Скачать файл: {attachment.name}
            </a>
          ))}
          {reviewed ? (
            <div className="homework-result">
              <div className="reward-result-values">
                <span className="reward-pill reward-pill-coins">+{assignment.coinsAwarded} монет</span>
                <span className="reward-pill reward-pill-xp">+{assignment.xpAwarded} XP</span>
              </div>
              {assignment.teacherComment ? (
                <p className="section-copy">Комментарий: {assignment.teacherComment}</p>
              ) : null}
            </div>
          ) : null}
          {onReview && (assignment.status === "submitted" || reviewed) ? (
            <div className="button-row" style={{ marginTop: 10 }}>
              <button type="button" className="button" onClick={() => onReview(assignment)}>
                {reviewed ? "Изменить комментарий" : "Проверить и выдать награду"}
              </button>
            </div>
          ) : null}
          {assignment.status === "assigned" ? (
            <p className="section-copy">Ученик ещё не отправил работу.</p>
          ) : null}
        </>
      )}
    </article>
  );
}
