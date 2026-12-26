import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../../shared/db/appDb";
import { useGameStudent } from "../../shared/ui/useGameStudent";
import { getStudentLearningSummary } from "../../shared/services/learningService";
import { getBossAttempts, recordBossResult } from "../../shared/services/bossService";
import { useUiStore } from "../../app/stores/uiStore";
import { GameIcon } from "../../shared/ui/GameIcon";
import { formatNumber } from "../../shared/lib/gameFormat";
import type { BossResult } from "../../entities/learning/model";

const QUIZ = [
  { q: "Решите уравнение: 2x + 5 = 17", options: ["4", "6", "8", "10"], answer: 1, explain: "Перенеси 5 в правую часть: 2x = 12, значит x = 6." },
  { q: "Через какую точку проходит график y = 2x − 3?", options: ["(0; 3)", "(1; −1)", "(2; 2)", "(−1; −5)"], answer: 3, explain: "Подставь x = −1: y = 2 · (−1) − 3 = −5. Получаем точку (−1; −5)." },
  { q: "Решите систему: x + y = 5, x − y = 1", options: ["(2; 3)", "(4; 1)", "(3; 2)", "(1; 4)"], answer: 2, explain: "Сложи уравнения: 2x = 6, x = 3. Тогда y = 5 − 3 = 2. Ответ: (3; 2)." },
];

const SKILLS = [
  { title: "Решение задач", value: 85, icon: "bolt", tone: "amber" },
  { title: "Применение формул", value: 78, icon: "target", tone: "pink" },
  { title: "Анализ и логика", value: 92, icon: "layers", tone: "lilac" },
];

const PRACTICE = [
  { title: "Уравнения", formula: "Σ", level: "Базовый" },
  { title: "Графики функций", formula: "∿", level: "Средний" },
  { title: "Квадратные уравнения", formula: "x²", level: "Продвинутый" },
];

export function BossPrepPage() {
  const { courseId = "" } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { selectedId: studentId } = useGameStudent();
  const pushRewardToast = useUiStore((state) => state.pushRewardToast);
  const summary = useLiveQuery(
    () => (studentId ? getStudentLearningSummary(studentId) : Promise.resolve(null)),
    [studentId],
  );

  const nodes = summary?.nodes ?? [];
  const bossNode = nodes.find((node) => node.id === searchParams.get("node")) ?? nodes.find((node) => node.kind === "boss") ?? nodes[nodes.length - 1];
  const sections = bossNode?.bossConfig?.topics?.length ? bossNode.bossConfig.topics : ["Линейные уравнения", "Системы уравнений", "Функции и графики", "Квадратные уравнения"];
  const rewardCoins = bossNode?.bossConfig?.reward.standard ?? summary?.course?.rewardConfig.boss.standard ?? 100;
  const attemptsAllowed = bossNode?.bossConfig?.attemptsAllowed ?? 3;
  const attemptsUsed = useLiveQuery(
    async () => (studentId && bossNode ? (await getBossAttempts(studentId, bossNode.id)).length : 0),
    [studentId, bossNode?.id],
  ) ?? 0;
  const [quizOpen, setQuizOpen] = useState(false);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [score, setScore] = useState(0);
  const [finished, setFinished] = useState(false);
  const [outcomeText, setOutcomeText] = useState("");
  const [outcomeTone, setOutcomeTone] = useState<"win" | "fail" | "train">("train");
  const [busy, setBusy] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const nextBtnRef = useRef<HTMLButtonElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    if (!quizOpen) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyRef.current) {
        event.preventDefault();
        setQuizOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'),
      ).filter((element) => element.getClientRects().length > 0);
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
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
  }, [quizOpen]);

  useEffect(() => {
    if (!quizOpen) return;
    if (finished) {
      dialogRef.current?.querySelector<HTMLButtonElement>(".boss-quiz__again")?.focus();
    } else if (picked !== null) {
      nextBtnRef.current?.focus();
    } else {
      dialogRef.current?.querySelector<HTMLButtonElement>(".boss-quiz__options button:not(:disabled)")?.focus();
    }
  }, [quizOpen, questionIndex, finished, picked]);


  const bossStatus = bossNode ? summary?.statuses[bossNode.id] : undefined;
  const attemptsRemaining = Math.max(0, attemptsAllowed - attemptsUsed);
  const startBlockedReason = !summary || !bossNode
    ? "Загружаем условия контрольной…"
    : bossStatus === "locked" || !bossStatus
      ? "Босс ещё закрыт: заверши предыдущие модули курса."
      : bossStatus === "completed"
        ? "Контрольная уже пройдена — результат зачтён."
        : attemptsRemaining <= 0
          ? "Попытки закончились. Преподаватель может продлить попытки в настройках курса."
          : "";

  const openQuiz = () => {
    if (startBlockedReason) return;
    setQuestionIndex(0);
    setPicked(null);
    setScore(0);
    setFinished(false);
    setOutcomeText("");
    setQuizOpen(true);
  };

  const finishQuiz = async (finalScore: number) => {
    const result: BossResult = finalScore >= 3 ? "passed_with_bonus" : finalScore >= 2 ? "passed" : "failed";
    setBusy(true);
    try {
      if (!bossNode || !studentId) throw new Error("Недостаточно данных для фиксации результата.");
      const beforeProfile = await db.studentProfiles.where("studentId").equals(studentId).first();
      const outcome = await recordBossResult({
        studentId,
        nodeId: bossNode.id,
        result,
        createdBy: "Преподаватель",
      });
      const afterProfile = await db.studentProfiles.where("studentId").equals(studentId).first();
      // Показываем фактическое зачисление из профиля: к награде могут добавиться
      // монеты и опыт за автоматически открытые достижения.
      const totalCoins = Math.max(0, (afterProfile?.coinsBalance ?? 0) - (beforeProfile?.coinsBalance ?? 0));
      const totalXp = Math.max(0, (afterProfile?.xp ?? 0) - (beforeProfile?.xp ?? 0));
      const rewardCfg = bossNode.bossConfig?.reward ?? summary?.course?.rewardConfig.boss;
      const xpCfg = bossNode.bossConfig?.xp ?? summary?.course?.rewardConfig.xp.boss;
      const baseTier = result === "failed" ? null : result === "passed" ? "low" : "standard";
      const plannedCoins = (baseTier ? rewardCfg?.[baseTier] ?? 0 : 0) + (result === "passed_with_bonus" && rewardCfg ? Math.max(0, rewardCfg.high - rewardCfg.standard) : 0);
      const plannedXp = (baseTier ? xpCfg?.[baseTier] ?? 0 : 0) + (result === "passed_with_bonus" && xpCfg ? Math.max(0, xpCfg.high - xpCfg.standard) : 0);
      const extraBonus = outcome.nodeCompleted && (totalCoins > plannedCoins || totalXp > plannedXp);
      setOutcomeTone(outcome.nodeCompleted ? "win" : "fail");
      setOutcomeText(outcome.nodeCompleted
        ? `Ледяной босс повержен! Начислено ${formatNumber(totalCoins)} монет и ${formatNumber(totalXp)} XP.${extraBonus ? " Включая бонус за новое достижение!" : outcome.bonusReward ? " Бонус за безупречное прохождение также зачислен!" : ""}`
        : "Почти получилось! Повтори темы и попробуй снова.");
      if (outcome.nodeCompleted) {
        pushRewardToast({ title: "Босс побеждён!", description: "Награда за контрольную зачислена.", coins: totalCoins, xp: totalXp, tone: "reward" });
      }
    } catch (error) {
      setOutcomeTone("train");
      setOutcomeText(`Отличная тренировка! Ты ответил(а) верно на ${finalScore} из ${QUIZ.length}. ${error instanceof Error ? error.message : ""}`);
    } finally {
      setBusy(false);
      setFinished(true);
    }
  };

  const handleAnswer = (optionIndex: number) => {
    if (picked !== null || busy) return;
    setPicked(optionIndex);
    setScore((value) => value + (optionIndex === QUIZ[questionIndex].answer ? 1 : 0));
  };

  const handleNext = () => {
    if (picked === null || busy) return;
    if (questionIndex + 1 >= QUIZ.length) {
      void finishQuiz(score);
    } else {
      setQuestionIndex((value) => value + 1);
      setPicked(null);
    }
  };

  const currentQuestion = QUIZ[questionIndex];
  const answerCorrect = picked !== null && picked === currentQuestion.answer;

  return (
    <div className="boss-page">
      <div className="boss-page__sky" aria-hidden="true" />
      <div className="boss-page__mountains" aria-hidden="true" />
      <img className="boss-page__dragon" src="/game/boss-dragon.png" alt="Ледяной дракон" aria-hidden="true" />
      <img className="boss-page__hero" src="/game/boss-hero.png" alt="Ученик с волшебным рюкзаком" aria-hidden="true" />
      <div className="boss-page__fog" aria-hidden="true" />

      <div className="boss-topline">
        <Link to={`/student/course/${courseId}`} className="boss-back"><GameIcon name="arrowLeft" size={18} /> К карте курса</Link>
        <span><GameIcon name="star" size={16} /> Подготовка к контрольной</span>
      </div>

      <header className="boss-title">
        <div className="boss-title__ornament boss-title__ornament--left" aria-hidden="true">🌿</div>
        <div className="boss-title__banner">
          <h1>Контрольная</h1>
          <p>Ледяной босс</p>
        </div>
        <div className="boss-title__ornament boss-title__ornament--right" aria-hidden="true">🌿</div>
      </header>

      <section className="boss-prep glass-strong">
        <div className="boss-prep__head">
          <span className="boss-shield" aria-hidden="true"><GameIcon name="check" size={27} stroke={2.6} /></span>
          <h2>Подготовка</h2>
        </div>

        <div className="boss-block">
          <h3><span className="boss-h3-icon amber">🎓</span> Темы освоены</h3>
          <ul className="boss-topics">
            {sections.map((topic) => (
              <li key={topic}><span>{topic}</span><i><GameIcon name="check" size={15} stroke={3} /></i></li>
            ))}
          </ul>
        </div>

        <div className="boss-block">
          <h3><span className="boss-h3-icon amber"><GameIcon name="chart" size={20} /></span> Твои навыки</h3>
          <div className="boss-skills">
            {SKILLS.map((skill) => (
              <div className="boss-skill" key={skill.title}>
                <span className={`boss-skill__icon ${skill.tone}`}><GameIcon name={skill.icon} size={18} /></span>
                <span className="boss-skill__name">{skill.title}</span>
                <div className="boss-skill__bar"><span style={{ width: `${skill.value}%` }} /></div>
                <b>{skill.value}%</b>
              </div>
            ))}
          </div>
        </div>

        <div className="boss-block">
          <h3><span className="boss-h3-icon cyan"><GameIcon name="target" size={21} /></span> Рекомендуемая практика</h3>
          <div className="boss-practice">
            {PRACTICE.map((item) => (
              <button type="button" key={item.title} onClick={() => navigate(`/student/course/${courseId}`)}>
                <span className="boss-practice__formula">{item.formula}</span>
                <span className="boss-practice__title">{item.title}</span>
                <span className="boss-practice__level">{item.level}</span>
                <span className="boss-practice__play"><GameIcon name="play" size={12} fill="currentColor" /></span>
              </button>
            ))}
          </div>
        </div>

        <div className="boss-prep__footer">
          <div className="boss-attempts">
            <span aria-hidden="true">🚩</span>
            <span>Попытки: <b>{attemptsRemaining}</b></span>
          </div>
          <i aria-hidden="true" />
          <div className="boss-reward">
            <img src="/game/coins-sm.png" alt="" />
            <div><span>Награда</span><strong>{formatNumber(rewardCoins)} монет</strong></div>
            <span className="boss-reward__chest" aria-hidden="true">🎁</span>
          </div>
        </div>
      </section>

      <div className="boss-start-wrap">
        <button
          type="button"
          className={`boss-start${startBlockedReason ? " boss-start--blocked" : ""}`}
          onClick={openQuiz}
          aria-haspopup="dialog"
          aria-describedby="boss-start-hint"
          disabled={Boolean(startBlockedReason)}
        >
          <span className="boss-start__swords" aria-hidden="true">⚔️</span>
          <span>{bossStatus === "completed" ? "Контрольная уже пройдена" : "Начать контрольную"}</span>
          <GameIcon name="chevronRight" size={26} stroke={2.6} />
        </button>
        <span id="boss-start-hint" className="boss-start-wrap__hint" role={startBlockedReason ? "status" : undefined}>
          {startBlockedReason || "3 вопроса · без ограничения по времени"}
        </span>
      </div>

      {quizOpen && (
        <div
          className="boss-quiz-overlay"
          role="presentation"
          onClick={(event) => { if (event.target === event.currentTarget && !busy) setQuizOpen(false); }}
        >
          <div ref={dialogRef} className="boss-quiz glass-strong" role="dialog" aria-modal="true" aria-labelledby="boss-quiz-title">
            <button type="button" className="boss-quiz__close" aria-label="Закрыть испытание" disabled={busy} onClick={() => setQuizOpen(false)}>
              <GameIcon name="close" size={20} />
            </button>
            <span className="boss-quiz__eyebrow">❄ Ледяной босс ❄</span>
            {!finished ? (
              <>
                <h2 id="boss-quiz-title">Вопрос {questionIndex + 1} из {QUIZ.length}</h2>
                <div className="boss-quiz__bar"><span style={{ width: `${((questionIndex + (picked !== null ? 1 : 0)) / QUIZ.length) * 100}%` }} /></div>
                <p className="boss-quiz__question">{QUIZ[questionIndex].q}</p>
                <div className="boss-quiz__options" role="group" aria-label="Варианты ответа">
                  {currentQuestion.options.map((option, index) => {
                    const isCorrect = index === currentQuestion.answer;
                    const isPicked = index === picked;
                    const cls = picked !== null ? isCorrect ? "correct" : isPicked ? "wrong" : "" : "";
                    return (
                      <button type="button" key={option} className={cls} disabled={picked !== null || busy} onClick={() => handleAnswer(index)}>
                        <span>{String.fromCharCode(65 + index)}</span> {option}
                      </button>
                    );
                  })}
                </div>
                {picked !== null && (
                  <div className={`boss-quiz__feedback ${answerCorrect ? "correct" : "wrong"}`} role="status" aria-live="polite">
                    <strong>{answerCorrect ? "Верно!" : "Не совсем."}</strong>
                    <span>{answerCorrect ? currentQuestion.explain : `Правильный ответ: ${currentQuestion.options[currentQuestion.answer]}. ${currentQuestion.explain}`}</span>
                  </div>
                )}
                {picked !== null && (
                  <button ref={nextBtnRef} type="button" className="boss-quiz__next" onClick={handleNext} disabled={busy}>
                    {busy ? "Подводим итог…" : questionIndex + 1 >= QUIZ.length ? "Узнать результат" : "Следующий вопрос"}
                    <GameIcon name="arrowRight" size={18} stroke={2.4} />
                  </button>
                )}
                {busy && <p className="boss-quiz__loading" role="status">Фиксируем результат…</p>}
              </>
            ) : (
              <>
                <div className={`boss-quiz__result-icon ${outcomeTone}`} role="status" aria-live="polite">{outcomeTone === "win" ? "🏆" : outcomeTone === "fail" ? "❄" : "🎯"}</div>
                <h2 id="boss-quiz-title">{outcomeTone === "win" ? "Победа над боссом!" : outcomeTone === "fail" ? "Босс оказался силён" : "Тренировка завершена"}</h2>
                <p className="boss-quiz__score">{score} из {QUIZ.length} верных ответов</p>
                <p className="boss-quiz__outcome">{outcomeText}</p>
                <div className="boss-quiz__actions">
                  {outcomeTone !== "win" && attemptsRemaining > 0 ? (
                    <button type="button" className="boss-quiz__again" onClick={openQuiz}>Пройти ещё раз</button>
                  ) : null}
                  <button type="button" className="boss-quiz__map" onClick={() => navigate(`/student/course/${courseId}`)}>К карте курса</button>
                </div>
                {outcomeTone !== "win" && attemptsRemaining <= 0 ? (
                  <p className="boss-quiz__loading" role="status">Попытки закончились. Следующая попытка станет доступна после решения преподавателя.</p>
                ) : null}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
