import type { CharacterItem, StudentProfile } from "../../entities/learning/model";
import { xpProgress } from "../../shared/services/progressionService";

const avatarFallback: Record<string, string> = {
  default: "🧑‍🚀",
  "avatar-default": "🧑‍🚀",
  "avatar-fox": "🦊",
  "avatar-owl": "🦉",
};

export function StudentHeroCard({
  profile,
  streak,
  equipped = {},
}: {
  profile: StudentProfile;
  streak: number;
  equipped?: Partial<Record<CharacterItem["slot"], CharacterItem>>;
}) {
  const progress = xpProgress(profile.xp);
  const avatar = equipped.avatar?.icon || avatarFallback[profile.avatarId] || "🧑‍🚀";
  const percent = Math.min(100, Math.round((progress.xpIntoLevel / Math.max(1, progress.xpForNextLevel)) * 100));
  return (
    <section
      className={`hero-card${equipped.background ? ` hero-bg-${equipped.background.code}` : ""}`}
      aria-label="Профиль ученика"
    >
      <div className={`hero-avatar${equipped.frame ? " hero-avatar-framed" : ""}`} aria-hidden="true">
        <span>{avatar}</span>
        {equipped.badge ? <span className="hero-badge" title={equipped.badge.title}>{equipped.badge.icon}</span> : null}
      </div>
      <div className="hero-main">
        <div className="hero-heading">
          <div>
            <p className="hero-kicker">Персонаж ученика</p>
            <h3 className="hero-name">{profile.displayName}</h3>
            <p className="hero-class">{profile.characterClass} · {equipped.frame?.title ?? "без рамки"}</p>
          </div>
          <div className="hero-level-badge" aria-label={`Уровень ${profile.level}`}>
            <span>Ур.</span>
            <strong>{profile.level}</strong>
          </div>
        </div>
        <div className="hero-xp">
          <div className="hero-xp-labels">
            <span>Опыт: {profile.xp} XP</span>
            <span>до {profile.level + 1} уровня — {progress.xpToNextLevel} XP</span>
          </div>
          <div
            className="xp-bar"
            role="progressbar"
            aria-label="Прогресс уровня"
            aria-valuemin={0}
            aria-valuemax={progress.xpForNextLevel}
            aria-valuenow={progress.xpIntoLevel}
          >
            <span style={{ width: `${percent}%` }} />
          </div>
        </div>
        <div className="hero-stats">
          <div className="hero-stat">
            <span className="hero-stat-icon" aria-hidden="true">🪙</span>
            <div>
              <strong>{profile.coinsBalance}</strong>
              <span>монет</span>
            </div>
          </div>
          <div className="hero-stat">
            <span className="hero-stat-icon" aria-hidden="true">🔥</span>
            <div>
              <strong>{streak}</strong>
              <span>{streak === 1 ? "урок подряд" : "уроков подряд"}</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
