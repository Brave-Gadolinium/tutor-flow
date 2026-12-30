import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Alert, Button, Spinner } from "../../../shared/design";
import {
  ApiError,
  cloudApi,
  cloudErrorMessage,
  type CloudRevealedAnswer,
  type CloudStudentTheory,
  type CloudStudentTheoryAttempts,
  type CloudStudentTheoryQuestion,
  type CloudTheoryAnswerResult,
  type CloudTheoryBlock,
} from "../api/client";
import "./cloudTheory.css";

type FinishedResult = Extract<CloudTheoryAnswerResult["result"], { finished: true }>;
type AttemptStatus = CloudStudentTheoryAttempts["attempts"][number]["status"];

const RU_DATE = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function fmtTheoryTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return RU_DATE.format(date);
  } catch {
    return iso;
  }
}

const statusLabel: Record<AttemptStatus, string> = { passed: "Пройден", failed: "Не пройден", in_progress: "В процессе" };

/** Прогресс и статус теории считаются только по данным сервера: отметки разделов + результат мини-теста. */
function theoryStatus(theory: CloudStudentTheory): { label: "Не начато" | "В работе" | "Завершено"; tone: "neutral" | "warning" | "success"; hint: string } {
  const { progress, test, material } = theory;
  const studiedAll = progress.totalSections > 0 && progress.studiedCount >= progress.totalSections;
  const required = material.requiredForProgression;
  if (studiedAll && (!required || test.passed)) {
    return {
      label: "Завершено",
      tone: "success",
      hint: required ? "Теория изучена и мини-тест пройден." : "Все разделы отмечены как изученные; мини-тест необязателен.",
    };
  }
  const started = progress.studiedCount > 0 || test.attemptsCount > 0 || test.passed;
  if (!started) {
    return { label: "Не начато", tone: "neutral", hint: "Отмечайте изученные разделы и пройдите мини-тест — прогресс сохраняется на сервере." };
  }
  let hint: string;
  if (!studiedAll && required && !test.passed) {
    hint = `Отмечено разделов: ${progress.studiedCount} из ${progress.totalSections}. Осталось отметить оставшиеся разделы и успешно пройти мини-тест.`;
  } else if (studiedAll && required && !test.passed) {
    hint = "Все разделы отмечены как изученные. Осталось успешно пройти мини-тест.";
  } else if (test.passed && !studiedAll) {
    hint = `Мини-тест пройден. Отмечено разделов: ${progress.studiedCount} из ${progress.totalSections} — отметьте оставшиеся изученные разделы.`;
  } else {
    hint = `Отмечено разделов: ${progress.studiedCount} из ${progress.totalSections}.`;
  }
  return { label: "В работе", tone: "warning", hint };
}

function TheoryBlockView({
  block,
  copied,
  copyFeedback,
  onCopy,
}: {
  block: CloudTheoryBlock;
  copied: boolean;
  copyFeedback: { blockId: string; ok: boolean; text: string } | null;
  onCopy: (blockId: string, code: string) => void;
}) {
  switch (block.type) {
    case "heading":
      return <h6 className="tf-theory-block tf-theory-block--heading">{block.text}</h6>;
    case "text":
      return <p className="tf-theory-block tf-theory-block--text">{block.text}</p>;
    case "callout":
      return (
        <aside className="tf-theory-block tf-theory-block--callout" aria-label={block.title || "Заметка"}>
          {block.title ? <p className="tf-theory-block__label">{block.title}</p> : null}
          <p className="tf-theory-block__body">{block.text}</p>
        </aside>
      );
    case "example":
      return (
        <div className="tf-theory-block tf-theory-block--example">
          <p className="tf-theory-block__label">{block.title || "Пример"}</p>
          <p className="tf-theory-block__body">{block.text}</p>
        </div>
      );
    case "code":
      return (
        <figure className="tf-theory-block tf-theory-block--code">
          <figcaption className="tf-theory-code__bar">
            <span className="tf-theory-code__lang">{block.language}</span>
            {block.title ? <span className="tf-theory-code__title">{block.title}</span> : null}
            <Button
              size="sm"
              variant="ghost"
              className="tf-theory-code__copy"
              aria-label={block.title ? `Копировать код: ${block.title}` : `Копировать код (${block.language})`}
              onClick={() => onCopy(block.id, block.code)}
            >
              {copied ? "Скопировано" : "Копировать код"}
            </Button>
          </figcaption>
          <pre className="tf-theory-code" tabIndex={0} aria-label={`Пример кода${block.title ? `: ${block.title}` : ""}, язык ${block.language}`}>
            <code>{block.code}</code>
          </pre>
          <div className="tf-theory-code__feedback" role="status" aria-live="polite">
            {copyFeedback && copyFeedback.blockId === block.id ? (
              <p className={copyFeedback.ok ? "tf-theory__copy-msg is-ok" : "tf-theory__copy-msg is-warn"}>{copyFeedback.text}</p>
            ) : null}
          </div>
        </figure>
      );
    default:
      return null;
  }
}

/**
 * Теория и мини-тест внутри раскрытой карточки узла. Все решения о правильности,
 * пороге, наградах и доступности принимает сервер; компонент только показывает его ответы.
 */
export function StudentTheory({
  courseId,
  nodeId,
  onCourseRefresh,
}: {
  courseId: string;
  nodeId: string;
  onCourseRefresh?: () => void | Promise<void>;
}) {
  const uid = useId();
  const titleId = `${uid}-theory-title`;
  const [theory, setTheory] = useState<CloudStudentTheory | null>(null);
  const [loading, setLoading] = useState(true);
  const [hidden, setHidden] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [history, setHistory] = useState<CloudStudentTheoryAttempts["attempts"]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"start" | "answer" | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [testError, setTestError] = useState<string | null>(null);
  const [sectionError, setSectionError] = useState<string | null>(null);
  const [sectionNotice, setSectionNotice] = useState<string | null>(null);
  const [resumedNote, setResumedNote] = useState<string | null>(null);
  const [finished, setFinished] = useState<FinishedResult | null>(null);
  const [stage, setStage] = useState<"study" | "test">("study");
  const [sectionIndex, setSectionIndex] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<{ blockId: string; ok: boolean; text: string } | null>(null);
  const lessonRef = useRef<HTMLElement>(null);
  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const markingRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);

  const fetchHistory = useCallback(async () => {
    if (!mountedRef.current) return;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const r = await cloudApi.getMyTheoryAttempts(courseId, nodeId);
      if (mountedRef.current) setHistory(r.attempts);
    } catch (e) {
      if (mountedRef.current) setHistoryError(cloudErrorMessage(e, "Не удалось загрузить историю попыток"));
    } finally {
      if (mountedRef.current) setHistoryLoading(false);
    }
  }, [courseId, nodeId]);

  const loadTheory = useCallback(async (): Promise<void> => {
    try {
      const t = await cloudApi.getMyTheory(courseId, nodeId);
      if (!mountedRef.current) return;
      setTheory(t);
      setHidden(false);
      setLoadError(null);
      if (t.activeAttempt) {
        setStage("test");
        setCurrentIndex(Math.min(t.activeAttempt.answers.length, Math.max(0, t.activeAttempt.questions.length - 1)));
      }
    } catch (e) {
      if (!mountedRef.current) return;
      if (e instanceof ApiError && e.code === "THEORY_NOT_FOUND") {
        setHidden(true);
        return;
      }
      setLoadError(cloudErrorMessage(e, "Не удалось загрузить теорию"));
    }
  }, [courseId, nodeId]);

  useEffect(() => {
    const box = lessonRef.current?.closest(".tf-adventure-dialog__body");
    if (box instanceof HTMLElement) box.scrollTop = 0;
  }, [stage, sectionIndex]);

  useEffect(() => {
    mountedRef.current = true;
    setLoading(true);
    setTheory(null);
    setHidden(false);
    setLoadError(null);
    setHistory([]);
    setFinished(null);
    setStage("study");
    setSectionIndex(0);
    setSelectedOption(null);
    setCurrentIndex(0);
    setTestError(null);
    setSectionError(null);
    setSectionNotice(null);
    setResumedNote(null);
    setCopyFeedback(null);
    setCopiedId(null);
    void loadTheory().finally(() => {
      if (mountedRef.current) setLoading(false);
    });
    void fetchHistory();
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, [loadTheory, fetchHistory]);

  const startAttempt = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy("start");
    setTestError(null);
    setResumedNote(null);
    setFinished(null);
    setSelectedOption(null);
    try {
      const r = await cloudApi.startTheoryAttempt(courseId, nodeId);
      if (!mountedRef.current) return;
      setTheory((t) => (t ? { ...t, activeAttempt: r.attempt } : t));
      setStage("test");
      setCurrentIndex(Math.min(r.attempt.answers.length, Math.max(0, r.attempt.questions.length - 1)));
      if (r.resumed) setResumedNote(`Восстановлена незавершённая попытка №${r.attempt.attemptNumber}. Можно продолжить с того же места.`);
      void fetchHistory();
    } catch (e) {
      if (mountedRef.current) setTestError(cloudErrorMessage(e, "Не удалось начать мини-тест"));
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(null);
    }
  };

  const submitAnswer = async (question: CloudStudentTheoryQuestion) => {
    const attempt = theory?.activeAttempt;
    if (!attempt || busyRef.current || !selectedOption) return;
    if (attempt.answers.some((a) => a.questionId === question.id)) return;
    busyRef.current = true;
    setBusy("answer");
    setTestError(null);
    try {
      const r = await cloudApi.answerTheoryQuestion(courseId, nodeId, attempt.id, { questionId: question.id, optionId: selectedOption });
      if (!mountedRef.current) return;
      const revealed: CloudRevealedAnswer = {
        questionId: question.id,
        questionPosition: question.position,
        prompt: question.prompt,
        selectedOptionId: r.answer.selectedOptionId,
        selectedOptionText: question.options.find((o) => o.id === r.answer.selectedOptionId)?.text ?? "",
        correctOptionId: r.answer.correctOptionId,
        correctOptionText: question.options.find((o) => o.id === r.answer.correctOptionId)?.text ?? "",
        correct: r.answer.correct,
        explanation: r.answer.explanation,
        answeredAt: r.answer.answeredAt,
      };
      if (r.result && r.result.finished) {
        setTheory((t) => (t ? { ...t, activeAttempt: null } : t));
        setFinished(r.result);
        if (r.result.reward.granted) window.dispatchEvent(new Event("tf-student-data-changed"));
        setSelectedOption(null);
        // Итог уже получен от сервера; перечитываем теорию и историю для актуального статуса.
        void (async () => {
          try {
            const fresh = await cloudApi.getMyTheory(courseId, nodeId);
            if (mountedRef.current) setTheory(fresh);
          } catch {
            /* итог попытки уже показан; повторное чтение не критично */
          }
        })();
        void fetchHistory();
        try {
          await onCourseRefresh?.();
        } catch {
          /* карта курса обновится при следующей загрузке */
        }
        return;
      }
      setTheory((t) => {
        if (!t || !t.activeAttempt) return t;
        return { ...t, activeAttempt: { ...t.activeAttempt, answers: [...t.activeAttempt.answers, revealed], answeredCount: r.progress.answeredCount } };
      });
      // Остаёмся на отвеченном вопросе: показываем разбор и кнопку «Следующий вопрос».
      setSelectedOption(null);
    } catch (e) {
      if (!mountedRef.current) return;
      const message = cloudErrorMessage(e, "Ответ не принят сервером");
      if (e instanceof ApiError && (e.code === "ATTEMPT_FINISHED" || e.code === "ATTEMPT_NOT_FOUND")) {
        setTestError(message);
        // Состояние попытки устарело — синхронизируем с сервером, чтобы показать актуальный итог.
        try {
          const fresh = await cloudApi.getMyTheory(courseId, nodeId);
          if (mountedRef.current) setTheory(fresh);
        } catch {
          /* оставляем сообщение об ошибке */
        }
        void fetchHistory();
      } else if (e instanceof ApiError && (e.code === "ANSWER_ALREADY_SUBMITTED" || e.code === "QUESTION_NOT_FOUND" || e.code === "INVALID_OPTION")) {
        setTestError(message);
        try {
          const fresh = await cloudApi.getMyTheory(courseId, nodeId);
          if (mountedRef.current) setTheory(fresh);
        } catch {
          /* оставляем сообщение об ошибке */
        }
      } else {
        setTestError(message);
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(null);
    }
  };

  const markSection = async (sectionId: string) => {
    if (markingRef.current) return;
    markingRef.current = true;
    setMarkingId(sectionId);
    setSectionError(null);
    setSectionNotice(null);
    try {
      const r = await cloudApi.markTheoryProgress(courseId, nodeId, { sectionId });
      if (!mountedRef.current) return;
      setTheory((t) => (t ? { ...t, progress: r.progress } : t));
      setSectionNotice(r.alreadyStudied ? "Раздел уже был отмечен как изученный." : "Раздел отмечен как изученный — отметка сохранена на сервере.");
    } catch (e) {
      if (mountedRef.current) setSectionError(cloudErrorMessage(e, "Не удалось отметить раздел"));
    } finally {
      markingRef.current = false;
      if (mountedRef.current) setMarkingId(null);
    }
  };

  const copyCode = async (blockId: string, code: string) => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(code);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      // Fallback для браузеров/контекстов без Clipboard API: временная textarea + execCommand.
      try {
        const area = document.createElement("textarea");
        area.value = code;
        area.setAttribute("readonly", "");
        area.setAttribute("aria-hidden", "true");
        area.style.position = "fixed";
        area.style.top = "0";
        area.style.left = "-9999px";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        area.setSelectionRange(0, code.length);
        ok = document.execCommand("copy");
        document.body.removeChild(area);
      } catch {
        ok = false;
      }
      previousFocus?.focus();
    }
    if (!mountedRef.current) return;
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    if (ok) {
      setCopiedId(blockId);
      setCopyFeedback({ blockId, ok: true, text: "Код скопирован в буфер обмена." });
      copyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setCopiedId((id) => (id === blockId ? null : id));
      }, 2500);
    } else {
      setCopiedId(null);
      setCopyFeedback({ blockId, ok: false, text: "Не удалось скопировать автоматически. Выделите код в блоке и скопируйте вручную (Ctrl+C)." });
    }
  };

  if (hidden) return null;
  if (loading && !theory) {
    return (
      <section className="tf-theory" aria-label="Теория и мини-тест">
        <p className="tf-theory__loading" role="status">
          <Spinner />
          <span>Загружаем теорию…</span>
        </p>
      </section>
    );
  }
  if (!theory) {
    return (
      <section className="tf-theory" aria-label="Теория и мини-тест">
        {loadError ? (
          <Alert tone="danger" title="Теория не загружена">
            {loadError}
          </Alert>
        ) : null}
        <Button size="sm" variant="secondary" onClick={() => { setLoading(true); void loadTheory().finally(() => { if (mountedRef.current) setLoading(false); }); void fetchHistory(); }}>
          Повторить загрузку
        </Button>
      </section>
    );
  }

  const { content, material, progress, test } = theory;
  const attempt = theory.activeAttempt;
  const status = theoryStatus(theory);
  const blocksById = new Map(content.blocks.map((b) => [b.id, b]));
  const answersById = new Map((attempt?.answers ?? []).map((a) => [a.questionId, a]));
  const frontier = attempt ? attempt.questions.findIndex((q) => !answersById.has(q.id)) : -1;
  const maxReachable = attempt ? (frontier === -1 ? attempt.questions.length - 1 : frontier) : -1;
  const currentQuestion = attempt ? attempt.questions[Math.max(0, Math.min(currentIndex, attempt.questions.length - 1))] : null;
  const currentAnswer = currentQuestion ? answersById.get(currentQuestion.id) : undefined;
  const readOnly = !material.isPublished;
  const estimateMinutes = Math.max(2, Math.ceil(material.questionCount * 0.75));
  const historyTitleId = `${uid}-history-title`;
  const totalSections = content.sections.length;
  const safeSectionIndex = Math.max(0, Math.min(sectionIndex, totalSections - 1));
  const activeSection = content.sections[safeSectionIndex];
  const activeSectionState = activeSection ? progress.sections.find((s) => s.id === activeSection.id) : undefined;
  const activeStudied = Boolean(activeSectionState?.studied);

  const goTo = (index: number) => {
    if (busyRef.current || !attempt) return;
    if (index < 0 || index > maxReachable) return;
    setCurrentIndex(index);
    setSelectedOption(null);
    setTestError(null);
  };

  return (
    <section ref={lessonRef} className="tf-theory" aria-labelledby={titleId} data-testid="student-theory">
      <div className="tf-theory__head">
        <div className="tf-theory__heading">
          <p className="tf-theory__eyebrow">Теория и мини-тест</p>
          <h4 id={titleId} className="tf-theory__title">{content.title || "Материал урока"}</h4>
        </div>
        <span className={`tf-theory-status is-${status.tone}`} data-testid="theory-status">{status.label}</span>
      </div>

      <div className="tf-theory-progress">
        <div className="tf-theory-progress__head">
          <strong>Изучено разделов: {progress.studiedCount} из {progress.totalSections}</strong>
          <span>{progress.percent}%</span>
        </div>
        <div
          className="tf-theory-progress__track"
          role="progressbar"
          aria-label="Изучение теории по разделам"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress.percent}
          aria-valuetext={`Изучено ${progress.studiedCount} из ${progress.totalSections} разделов, ${progress.percent}%`}
        >
          <span className="tf-theory-progress__fill" style={{ width: `${Math.max(0, Math.min(100, progress.percent))}%` }} />
        </div>
        <p className="tf-theory-progress__hint">{status.hint}</p>
      </div>

      {sectionError ? <Alert tone="danger" title="Отметка не сохранена">{sectionError}</Alert> : null}
      {sectionNotice ? <Alert tone="success" title="Прогресс сохранён">{sectionNotice}</Alert> : null}

      <ol className="tf-theory-steps" aria-label="Этапы урока">
        <li className={stage === "study" ? "is-current" : "is-done"}><span aria-hidden="true">{stage === "study" ? "1" : "✓"}</span>Теория</li>
        <li className={stage === "test" ? (finished ? "is-done" : "is-current") : ""}><span aria-hidden="true">2</span>Мини-тест</li>
        <li className={stage === "test" && finished ? "is-current" : ""}><span aria-hidden="true">3</span>Итог</li>
      </ol>

      {stage === "study" ? (
        <div className="tf-theory__screen" data-testid="theory-screen-study">
          {activeSection ? (
            <section key={activeSection.id} className={`tf-theory-section${activeStudied ? " is-studied" : ""}`} aria-labelledby={`${uid}-section-${safeSectionIndex}`}>
              <div className="tf-theory-section__head">
                <h5 id={`${uid}-section-${safeSectionIndex}`} className="tf-theory-section__title">
                  <span className="tf-theory-section__num" aria-hidden="true">{safeSectionIndex + 1}</span>
                  <span>{activeSection.title}</span>
                </h5>
                <span className={`tf-theory-section__state${activeStudied ? " is-studied" : ""}`}>{activeStudied ? "Изучен" : "Не изучен"}</span>
              </div>
              <div className="tf-theory-section__blocks">
                {activeSection.blockIds.map((blockId) => {
                  const block = blocksById.get(blockId);
                  if (!block) return null;
                  return (
                    <TheoryBlockView
                      key={block.id}
                      block={block}
                      copied={copiedId === block.id}
                      copyFeedback={copyFeedback}
                      onCopy={(id, code) => void copyCode(id, code)}
                    />
                  );
                })}
              </div>
              <div className="tf-theory-section__foot">
                {activeStudied ? (
                  <p className="tf-theory-section__done">
                    <span aria-hidden="true">✓</span> Отмечен как изученный{activeSectionState?.studiedAt ? ` · ${fmtTheoryTime(activeSectionState.studiedAt)}` : ""}
                  </p>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={markingId !== null}
                    loading={markingId === activeSection.id}
                    aria-label={`Отметить раздел «${activeSection.title}» изученным`}
                    onClick={() => void markSection(activeSection.id)}
                  >
                    Отметить раздел изученным
                  </Button>
                )}
              </div>
            </section>
          ) : (
            <p className="tf-theory__muted">В материале пока нет разделов — можно переходить к мини-тесту.</p>
          )}
          <nav className="tf-theory-nav" aria-label="Навигация по разделам">
            <Button variant="secondary" disabled={safeSectionIndex === 0} onClick={() => setSectionIndex((i) => Math.max(0, i - 1))}>← Назад</Button>
            <span className="tf-theory-nav__counter">Раздел {safeSectionIndex + 1} из {totalSections || 1}</span>
            {safeSectionIndex < totalSections - 1 ? (
              <Button variant="primary" onClick={() => setSectionIndex((i) => i + 1)}>Следующий раздел →</Button>
            ) : (
              <Button variant="primary" onClick={() => setStage("test")}>К мини-тесту →</Button>
            )}
          </nav>
        </div>
      ) : (<>
      {attempt && currentQuestion ? (
        <section className="tf-theory-test" aria-label={`Мини-тест, попытка №${attempt.attemptNumber}`} data-testid="theory-test">
          <div className="tf-theory-test__head">
            <h5 className="tf-theory-test__title">Мини-тест · попытка №{attempt.attemptNumber}</h5>
            <span className="tf-theory-test__counter">Вопрос {currentIndex + 1} из {attempt.questions.length}</span>
          </div>
          <p className="tf-theory-test__rule">
            Порог {attempt.thresholdPercent}% · нужно минимум {attempt.passScore} из {attempt.maxScore} верных ответов. Отвечено: {attempt.answeredCount} из {attempt.questionCount}.
          </p>
          {resumedNote ? <Alert tone="info" title="Попытка восстановлена">{resumedNote}</Alert> : null}
          {testError ? <Alert tone="danger" title="Ответ не принят">{testError}</Alert> : null}
          <nav className="tf-theory-test__nav" aria-label="Навигация по вопросам">
            <ol>
              {attempt.questions.map((q, index) => {
                const answered = answersById.has(q.id);
                const unreachable = index > maxReachable;
                return (
                  <li key={q.id}>
                    <button
                      type="button"
                      className={`tf-theory-test__dot${index === currentIndex ? " is-current" : ""}${answered ? " is-answered" : ""}`}
                      aria-current={index === currentIndex ? "step" : undefined}
                      aria-label={`Вопрос ${index + 1}${answered ? ", отвечен" : unreachable ? ", ещё недоступен" : ", текущий"}`}
                      disabled={busy !== null || unreachable}
                      onClick={() => goTo(index)}
                    >
                      {index + 1}
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          {currentAnswer ? (
            <div className="tf-theory-question" data-testid="theory-reveal">
              <p className="tf-theory-question__prompt">
                <span className="tf-theory-question__num">Вопрос {currentIndex + 1}</span>
                <span>{currentQuestion.prompt}</span>
              </p>
              <div className={`tf-theory-reveal ${currentAnswer.correct ? "is-correct" : "is-wrong"}`} role="status">
                <p className="tf-theory-reveal__verdict">{currentAnswer.correct ? "Верно!" : "Неверно"}</p>
                <p className="tf-theory-reveal__line"><span>Ваш ответ:</span> <strong>{currentAnswer.selectedOptionText}</strong></p>
                {!currentAnswer.correct ? (
                  <p className="tf-theory-reveal__line"><span>Правильный ответ:</span> <strong>{currentAnswer.correctOptionText}</strong></p>
                ) : null}
                {currentAnswer.explanation ? (
                  <div className="tf-theory-reveal__explain">
                    <p className="tf-theory-reveal__label">Пояснение</p>
                    <p>{currentAnswer.explanation}</p>
                  </div>
                ) : (
                  <p className="tf-theory-reveal__noexplain">Пояснения к этому вопросу нет.</p>
                )}
              </div>
              {frontier === -1 ? (
                <div className="tf-theory-test__refresh">
                  <p className="tf-theory-test__rule">Все ответы приняты сервером. Обновите теорию, чтобы увидеть итог попытки.</p>
                  <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => { void loadTheory(); void fetchHistory(); }}>Обновить теорию</Button>
                </div>
              ) : null}
              <div className="tf-theory-test__actions">
                {currentIndex > 0 ? <Button variant="ghost" disabled={busy !== null} onClick={() => goTo(currentIndex - 1)}>Назад</Button> : null}
                {currentIndex < maxReachable ? (
                  <Button variant="primary" disabled={busy !== null} onClick={() => goTo(currentIndex + 1)}>Следующий вопрос</Button>
                ) : null}
              </div>
            </div>
          ) : (
            <form
              className="tf-theory-question"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void submitAnswer(currentQuestion);
              }}
            >
              <fieldset className="tf-theory-question__fieldset" disabled={busy !== null}>
                <legend className="tf-theory-question__prompt">
                  <span className="tf-theory-question__num">Вопрос {currentIndex + 1}</span>
                  <span>{currentQuestion.prompt}</span>
                </legend>
                <div className="tf-theory-options">
                  {currentQuestion.options.map((option, optionIndex) => (
                    <label key={option.id} className={`tf-theory-option${selectedOption === option.id ? " is-selected" : ""}`}>
                      <input
                        type="radio"
                        name={`${uid}-answer-${attempt.id}-${currentQuestion.id}`}
                        value={option.id}
                        checked={selectedOption === option.id}
                        onChange={() => setSelectedOption(option.id)}
                      />
                      <span className="tf-theory-option__letter" aria-hidden="true">{String.fromCharCode(1040 + optionIndex)}</span>
                      <span className="tf-theory-option__text">{option.text}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <p className="tf-theory-question__tip">Выберите один вариант и нажмите «Проверить». После проверки ответ изменить нельзя.</p>
              <div className="tf-theory-test__actions">
                {currentIndex > 0 ? <Button variant="ghost" disabled={busy !== null} onClick={() => goTo(currentIndex - 1)}>Назад</Button> : null}
                <Button type="submit" variant="primary" loading={busy === "answer"} disabled={busy !== null || !selectedOption}>
                  {busy === "answer" ? "Проверяем…" : "Проверить"}
                </Button>
              </div>
            </form>
          )}
        </section>
      ) : finished ? (
        <section className="tf-theory-result" aria-label="Результат мини-теста" data-testid="theory-result">
          <p className="tf-theory__eyebrow">Мини-тест</p>
          <h5 className="tf-theory-result__title">Тест завершён</h5>
          <p className={`tf-theory-result__verdict ${finished.passed ? "is-passed" : "is-failed"}`}>
            {finished.passed ? "Порог пройден — мини-тест успешно пройден." : "Порог не достигнут — тест не пройден. Попробуйте ещё раз."}
          </p>
          <dl className="tf-theory-result__stats">
            <div><dt>Баллы</dt><dd>{finished.score} из {finished.maxScore}</dd></div>
            <div><dt>Результат</dt><dd>{finished.scorePercent}%</dd></div>
            <div><dt>Порог</dt><dd>{finished.thresholdPercent}% · нужно {finished.passScore} из {finished.maxScore}</dd></div>
            <div><dt>Итог</dt><dd>{finished.passed ? "Пройден" : "Не пройден"}</dd></div>
          </dl>
          {finished.passed ? (
            finished.reward.granted ? (
              <Alert tone="success" title="Награда начислена">{`+${finished.reward.coins} монет и +${finished.reward.xp} XP за первое успешное прохождение.`}</Alert>
            ) : finished.reward.alreadyGranted ? (
              <Alert tone="info" title="Повторное прохождение">Награда за первое успешное прохождение уже начислена ранее — эта попытка награду не добавляет.</Alert>
            ) : finished.reward.coins > 0 || finished.reward.xp > 0 ? (
              <Alert tone="info" title="Награда">Эта попытка награду не начисляет.</Alert>
            ) : null
          ) : (
            <Alert tone="warning" title="Что дальше">Правильных ответов {finished.score} из {finished.maxScore} — для прохождения нужно не меньше {finished.passScore}. Количество попыток не ограничено: можно попробовать снова.</Alert>
          )}
          <p className="tf-theory-result__note">Мини-тест не завершает урок. Завершение урока подтверждает преподаватель.</p>
          <div className="tf-theory-test__actions">
            {readOnly ? <p className="tf-theory__muted">Материал снят с публикации — новые попытки недоступны.</p> : (
              <Button variant="primary" loading={busy === "start"} disabled={busy !== null} onClick={() => void startAttempt()}>Пройти ещё раз</Button>
            )}
            <Button variant="ghost" disabled={busy !== null} onClick={() => setFinished(null)}>К описанию теста</Button>
          </div>
        </section>
      ) : (
        <section className="tf-theory-test tf-theory-test--intro" aria-label="Мини-тест перед началом" data-testid="theory-intro">
          <div className="tf-theory-test__head">
            <h5 className="tf-theory-test__title">Мини-тест по теории</h5>
            {test.passed ? <span className="tf-theory-pill is-success">Уже пройден</span> : test.attemptsCount > 0 ? <span className="tf-theory-pill is-warning">Пока не пройден</span> : null}
          </div>
          <dl className="tf-theory-test__meta">
            <div><dt>Вопросов</dt><dd>{material.questionCount}</dd></div>
            <div><dt>Время ориентировочно</dt><dd>≈ {estimateMinutes} мин</dd></div>
            <div><dt>Порог</dt><dd>{material.thresholdPercent}% · нужно {material.passScore} из {material.maxScore}</dd></div>
            <div><dt>Награда за первое прохождение</dt><dd>{material.rewardCoins > 0 || material.rewardXp > 0 ? `+${material.rewardCoins} монет · +${material.rewardXp} XP` : "не предусмотрена"}</dd></div>
          </dl>
          <ul className="tf-theory-test__rules">
            <li>Вопросы показываются по одному. Выберите один вариант и нажмите «Проверить» — после проверки ответ изменить нельзя.</li>
            <li>Правильность и порог определяет сервер. Попытки не ограничены; награда начисляется только за первое успешное прохождение.</li>
            <li>{material.requiredForProgression ? "Мини-тест обязателен для перехода к зависимым узлам." : "Мини-тест необязателен для перехода к зависимым узлам."} При этом тест не завершает урок: завершение подтверждает преподаватель.</li>
          </ul>
          {test.lastAttempt && test.lastAttempt.status !== "in_progress" ? (
            <p className="tf-theory-test__last">
              Последняя завершённая попытка №{test.lastAttempt.attemptNumber}: {test.lastAttempt.score} из {test.lastAttempt.maxScore} ({test.lastAttempt.scorePercent ?? 0}%) · {test.lastAttempt.passed ? "порог пройден" : "порог не достигнут"}.
            </p>
          ) : null}
          {testError ? <Alert tone="danger" title="Действие не выполнено">{testError}</Alert> : null}
          {readOnly ? (
            <Alert tone="warning" title="Материал снят с публикации">Новые попытки сейчас недоступны. Ранее сохранённые результаты и история остаются ниже.</Alert>
          ) : (
            <div className="tf-theory-test__actions">
              <Button variant="primary" loading={busy === "start"} disabled={busy !== null} onClick={() => void startAttempt()}>
                {test.passed || test.attemptsCount > 0 ? "Пройти ещё раз" : "Начать мини-тест"}
              </Button>
              <Button variant="ghost" disabled={busy !== null} onClick={() => { setStage("study"); setSectionIndex(Math.max(0, totalSections - 1)); }}>← К теории</Button>
            </div>
          )}
        </section>
      )}

      </>)}

      {stage === "test" ? (
      <section className="tf-theory-history" aria-labelledby={historyTitleId} data-testid="theory-history">
        <div className="tf-theory-history__head">
          <h5 id={historyTitleId} className="tf-theory-history__title">История моих попыток{history.length ? ` · ${history.length}` : ""}</h5>
          <Button size="sm" variant="ghost" disabled={historyLoading} loading={historyLoading} onClick={() => void fetchHistory()}>Обновить</Button>
        </div>
        {historyError ? <Alert tone="warning" title="История не загружена">{historyError}</Alert> : null}
        {historyLoading && history.length === 0 ? <p className="tf-theory__muted" role="status">Загружаем историю…</p> : null}
        {!historyLoading && history.length === 0 && !historyError ? <p className="tf-theory__muted">Попыток пока нет. После завершения мини-теста здесь появится результат.</p> : null}
        {history.length > 0 ? (
          <ol className="tf-theory-attempts">
            {history.map((a) => (
              <li key={a.id}>
                <details className="tf-theory-attempt">
                  <summary className="tf-theory-attempt__summary">
                    <span className="tf-theory-attempt__num">Попытка №{a.attemptNumber}</span>
                    <span className={`tf-theory-attempt__badge is-${a.status}`}>{statusLabel[a.status]}</span>
                    <span className="tf-theory-attempt__score">
                      {a.status === "in_progress" ? `отвечено ${a.answers.length} из ${a.maxScore}` : `${a.score} из ${a.maxScore} · ${a.scorePercent ?? 0}%`}
                    </span>
                    <span className="tf-theory-attempt__date">{fmtTheoryTime(a.completedAt ?? a.startedAt)}</span>
                    {a.rewardGranted ? <span className="tf-theory-attempt__reward">Награда: +{a.rewardCoins} монет, +{a.rewardXp} XP</span> : null}
                  </summary>
                  <div className="tf-theory-attempt__body">
                    <p className="tf-theory-attempt__meta">
                      Начата: {fmtTheoryTime(a.startedAt)}{a.completedAt ? ` · Завершена: ${fmtTheoryTime(a.completedAt)}` : ""} · Порог: {a.thresholdPercent}% ({a.passScore} из {a.maxScore})
                      {a.status === "in_progress" ? " · Попытка ещё идёт" : a.rewardGranted ? "" : " · Награда за эту попытку не начислена"}
                    </p>
                    {a.answers.length > 0 ? (
                      <ol className="tf-theory-history-answers">
                        {a.answers.map((x) => (
                          <li key={x.questionId} className={x.correct ? "is-correct" : "is-wrong"}>
                            <p className="tf-theory-history-answers__prompt">{x.questionPosition}. {x.prompt}</p>
                            <p><span className="tf-theory-history-answers__verdict">{x.correct ? "Верно" : "Неверно"}</span> · Ваш ответ: {x.selectedOptionText}{!x.correct ? ` · Правильный ответ: ${x.correctOptionText}` : ""}</p>
                            {x.explanation ? <p className="tf-theory-history-answers__explain">Пояснение: {x.explanation}</p> : null}
                            <p className="tf-theory-history-answers__time">{fmtTheoryTime(x.answeredAt)}</p>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="tf-theory__muted">В этой попытке пока нет ответов.</p>
                    )}
                  </div>
                </details>
              </li>
            ))}
          </ol>
        ) : null}
      </section>
      ) : null}
    </section>
  );
}
