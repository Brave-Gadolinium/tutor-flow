import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { BossResult, CourseNode } from "../../entities/learning/model";
import { db } from "../../shared/db/appDb";
import { Modal } from "../../shared/ui/components";
import {
  getAttemptsRemaining,
  getBossAttempts,
  recordBossResult,
} from "../../shared/services/bossService";
import { useUiStore } from "../../app/stores/uiStore";

const resultOptions: Array<{ value: BossResult; label: string; hint: string }> = [
  {
    value: "failed",
    label: "Не пройден",
    hint: "Попытка засчитана, узел не завершён. Можно подготовиться и попробовать снова.",
  },
  {
    value: "passed",
    label: "Пройден",
    hint: "Базовые монеты и XP, узел завершается и открывает следующие шаги.",
  },
  {
    value: "passed_with_bonus",
    label: "Побеждён с бонусом",
    hint: "Повышенная награда: базовая часть и бонус записываются отдельными событиями.",
  },
];

export function BossResultModal({
  studentId,
  node,
  lessonOverrideId,
  onClose,
  onDone,
}: {
  studentId: string;
  node: CourseNode;
  lessonOverrideId?: string | null;
  onClose: () => void;
  onDone?: () => void;
}) {
  const [result, setResult] = useState<BossResult>("passed");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pushRewardToast = useUiStore((state) => state.pushRewardToast);
  const attempts = useLiveQuery(() => getBossAttempts(studentId, node.id), [studentId, node.id]);
  const progress = useLiveQuery(
    () => db.studentNodeProgress.where("studentId").equals(studentId).filter((p) => p.nodeId === node.id).first(),
    [studentId, node.id],
  );
  const config = node.bossConfig;
  const attemptsUsed = attempts?.length ?? 0;
  const attemptsRemaining = getAttemptsRemaining(node, attemptsUsed);
  const alreadyCompleted = progress?.status === "completed";
  const baseCoins = result === "passed" ? config?.reward.low ?? 0 : config?.reward.standard ?? 0;
  const bonusCoins =
    result === "passed_with_bonus" ? Math.max(0, (config?.reward.high ?? 0) - (config?.reward.standard ?? 0)) : 0;
  const baseXp = result === "passed" ? config?.xp.low ?? 0 : config?.xp.standard ?? 0;
  const bonusXp =
    result === "passed_with_bonus" ? Math.max(0, (config?.xp.high ?? 0) - (config?.xp.standard ?? 0)) : 0;
  const rewardPreview = {
    coins: result === "failed" ? 0 : baseCoins + bonusCoins,
    xp: result === "failed" ? 0 : baseXp + bonusXp,
  };

  async function handleConfirm() {
    setBusy(true);
    setError("");
    try {
      const outcome = await recordBossResult({
        studentId,
        nodeId: node.id,
        lessonOverrideId: lessonOverrideId ?? null,
        result,
        createdBy: "teacher",
      });
      pushRewardToast(
        outcome.nodeCompleted
          ? {
              title: `Босс побеждён: ${node.title}`,
              description:
                result === "passed_with_bonus"
                  ? "Базовые и бонусные награды записаны отдельно. Следующий узел открыт."
                  : "Узел завершён, следующий шаг карты открыт.",
              coins: outcome.baseReward ? rewardPreview.coins : 0,
              xp: outcome.baseReward ? rewardPreview.xp : 0,
            }
          : {
              title: `Попытка не засчитана как победа: ${node.title}`,
              description:
                attemptsRemaining !== null
                  ? `Осталось попыток: ${Math.max(0, (attemptsRemaining ?? 1) - 1)}. Монеты не начислены — это поддерживающая механика, а не штраф.`
                  : "Монеты не начислены. Можно повторить подготовку и попробовать снова.",
              tone: "info",
            },
      );
      onDone?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось зафиксировать результат.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Результат контрольной: ${node.title}`}
      description="Результат фиксирует учитель. Простое создание урока-босса не завершает узел."
      onClose={onClose}
    >
      {alreadyCompleted ? (
        <div className="learning-notice" style={{ marginBottom: 14 }}>
          Босс уже побеждён. Повторная фиксация результата недоступна; история попыток сохранена.
        </div>
      ) : (
        <>
          <div className="boss-stat-row">
            <span className="tag">Попыток использовано: {attemptsUsed}</span>
            <span className="tag">
              {attemptsRemaining === null ? "Лимит попыток не ограничен" : `Осталось попыток: ${attemptsRemaining}`}
            </span>
            <span className="tag success">Максимум: {config?.reward.high ?? 0} монет</span>
          </div>
          <fieldset className="boss-result-options">
            <legend>Итог контрольной</legend>
            {resultOptions.map((option) => (
              <label key={option.value} className={`boss-result-option${result === option.value ? " selected" : ""}`}>
                <input
                  type="radio"
                  name="boss-result"
                  value={option.value}
                  checked={result === option.value}
                  onChange={() => setResult(option.value)}
                  disabled={busy}
                />
                <span>
                  <strong>{option.label}</strong>
                  <span className="section-copy">{option.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="boss-reward-preview">
            {result === "failed" ? (
              <span>Без награды: пропуск не штрафуется.</span>
            ) : (
              <>
                <span className="reward-pill reward-pill-coins">
                  +{baseCoins + bonusCoins} монет всего
                </span>
                <span className="reward-pill reward-pill-xp">+{baseXp + bonusXp} XP всего</span>
                {result === "passed_with_bonus" ? (
                  <span className="section-copy">
                    База: {baseCoins} монет / {baseXp} XP · бонус: {bonusCoins} монет / {bonusXp} XP (отдельные события)
                  </span>
                ) : null}
              </>
            )}
          </div>
          {error ? <div className="learning-error" role="alert">{error}</div> : null}
          <div className="button-row" style={{ justifyContent: "flex-end", marginTop: 16 }}>
            <button type="button" className="ghost-button" onClick={onClose} disabled={busy}>
              Отмена
            </button>
            <button type="button" className="button" onClick={handleConfirm} disabled={busy || attemptsRemaining === 0}>
              {busy ? "Сохранение…" : "Зафиксировать результат"}
            </button>
          </div>
        </>
      )}
      {alreadyCompleted ? (
        <div className="button-row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="button" onClick={onClose}>Закрыть</button>
        </div>
      ) : null}
    </Modal>
  );
}
