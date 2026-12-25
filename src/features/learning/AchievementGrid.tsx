import type { AchievementState } from "../../shared/services/achievementService";
import { EmptyState } from "../../shared/ui/components";

export interface AchievementGridProps {
  states: AchievementState[];
}

export function AchievementGrid({ states }: AchievementGridProps) {
  if (states.length === 0) {
    return (
      <EmptyState
        title="Достижений пока нет"
        description="Достижения появятся, когда вы начнёте проходить уроки, сдавать домашние задания и побеждать боссов."
      />
    );
  }

  return (
    <div className="achievement-grid">
      {states.map(({ achievement, studentAchievement }) => {
        const unlocked = Boolean(studentAchievement);
        return (
          <article
            key={achievement.id}
            className={`achievement-card${unlocked ? " achievement-unlocked" : " achievement-locked"}`}
            aria-label={`${achievement.title}: ${unlocked ? "получено" : "ещё не получено"}`}
          >
            <span className="achievement-icon" aria-hidden="true">
              {unlocked ? "★" : "☆"}
            </span>
            <div>
              <h4>{achievement.title}</h4>
              <p className="section-copy">{achievement.description}</p>
              <span className={`tag${unlocked ? " success" : ""}`}>
                {unlocked
                  ? `Получено ${new Date(studentAchievement!.unlockedAt).toLocaleDateString("ru-RU")}`
                  : "Ещё не получено"}
              </span>
            </div>
          </article>
        );
      })}
    </div>
  );
}
