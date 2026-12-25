import type { ReactNode } from "react";
import type {
  BossAttempt,
  CourseNode,
  StudentNodeProgress,
} from "../../entities/learning/model";
import { REWARD_TIER_LABELS, formatTierCoins } from "./RewardTierPicker";

export interface BossCardProps {
  node: CourseNode;
  progress?: StudentNodeProgress | null;
  attempts?: BossAttempt[];
  action?: ReactNode;
}

const RESULT_LABEL: Record<BossAttempt["result"], string> = {
  failed: "Не пройден",
  passed: "Пройден",
  passed_with_bonus: "Побеждён с бонусом",
};

function formatAttemptDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/**
 * Карточка контрольной-босса: темы, минимальные требования, подготовка,
 * награда по уровням и история попыток. Не завершает узел сама по себе.
 */
export function BossCard({ node, progress, attempts = [], action }: BossCardProps) {
  const boss = node.bossConfig;
  const sortedAttempts = attempts.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const safeAttempts = progress?.attempts ?? attempts.length;
  const attemptsLeft =
    boss && boss.attemptsAllowed !== null ? Math.max(0, boss.attemptsAllowed - safeAttempts) : null;
  const isDefeated = progress?.status === "completed";

  return (
    <section className={`boss-card${isDefeated ? " boss-card-defeated" : ""}`} aria-labelledby={`boss-title-${node.id}`}>
      <div className="boss-card-head">
        <div>
          <span className="eyebrow">Контрольная · босс</span>
          <h3 id={`boss-title-${node.id}`}>{node.title}</h3>
          <p className="section-copy">{node.description || "Итоговая проверка по темам курса."}</p>
        </div>
        <span className={`tag${isDefeated ? " success" : " warning"}`}>
          {isDefeated ? "Босс побеждён" : "Ещё не побеждён"}
        </span>
      </div>

      <div className="boss-card-grid">
        <div>
          <h4>Что проверим</h4>
          {boss?.topics?.length ? (
            <ul className="plain-list">
              {boss.topics.map((topic) => (
                <li key={topic}>{topic}</li>
              ))}
            </ul>
          ) : (
            <p className="section-copy">
              Темы и материалы этого узла. Перед началом убедитесь, что пройдены все предыдущие шаги.
            </p>
          )}
          {boss?.requirements?.length ? (
            <>
              <h4>Минимальные требования</h4>
              <ul className="plain-list">
                {boss.requirements.map((requirement) => (
                  <li key={requirement}>{requirement}</li>
                ))}
              </ul>
            </>
          ) : null}
          <p className="section-copy">
            Уровень персонажа не ниже {node.requiredLevel || 1}
            {node.prerequisiteNodeIds.length > 0
              ? `, завершено предыдущих узлов: ${node.prerequisiteNodeIds.length}`
              : ", предыдущие узлы не требуются"}
            .
          </p>
        </div>
        <div>
          <h4>Рекомендуемая подготовка</h4>
          {boss?.preparation?.length ? (
            <ul className="plain-list">
              {boss.preparation.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ul>
          ) : (
            <ul className="plain-list">
              <li>Повторите материалы и домашние задания по темам узла.</li>
              <li>Пройдите тренировочные задания без подсказок.</li>
              <li>Разберите ошибки прошлых попыток с преподавателем.</li>
            </ul>
          )}
        </div>
      </div>

      <div className="boss-rewards">
        <div>
          <span className="eyebrow">Попытки</span>
          <strong>{safeAttempts}</strong>
          {attemptsLeft !== null ? <span className="section-copy"> · осталось {attemptsLeft}</span> : <span className="section-copy"> · без лимита</span>}
        </div>
        {boss ? (
          <div className="boss-reward-list">
            {(["low", "standard", "high"] as const).map((tier) => (
              <div key={tier} className="boss-reward-row">
                <span>{REWARD_TIER_LABELS[tier]}</span>
                <strong>{formatTierCoins(tier, boss.reward)}</strong>
                <span className="section-copy">+{boss.xp[tier]} XP</span>
              </div>
            ))}
            <p className="section-copy">
              «Пройден» — базовая награда. «Побеждён с бонусом» — базовая награда и отдельный бонус. «Не пройден» — без награды, узел остаётся открытым.
            </p>
          </div>
        ) : (
          <p className="section-copy">Награда за босса не настроена в курсе.</p>
        )}
      </div>

      {action ? <div className="boss-card-action">{action}</div> : null}

      <div>
        <h4>История попыток</h4>
        {sortedAttempts.length === 0 ? (
          <p className="section-copy">Попыток пока нет. Первая попытка появится после того, как преподаватель зафиксирует результат.</p>
        ) : (
          <ul className="timeline-list">
            {sortedAttempts.map((attempt) => (
              <li key={attempt.id}>
                <span className={`tag${attempt.result === "failed" ? " warning" : " success"}`}>
                  {RESULT_LABEL[attempt.result]}
                </span>
                <span>{formatAttemptDate(attempt.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
