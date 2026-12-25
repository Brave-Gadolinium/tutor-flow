import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { useUiStore } from "../../app/stores/uiStore";
import { StudentHeroCard } from "../../features/learning/StudentHeroCard";
import { AchievementGrid } from "../../features/learning/AchievementGrid";
import { CharacterInventory } from "../../features/learning/CharacterInventory";
import { getActiveStudentProfiles, getStudentLearningSummary } from "../../shared/services/learningService";
import { getAchievementStates } from "../../shared/services/achievementService";
import { getEquippedCosmetics } from "../../shared/services/characterService";
import { EmptyState, PanelCard } from "../../shared/ui/components";

export function AchievementsPage() {
  const demoStudentId = useUiStore((state) => state.demoStudentId);
  const setDemoStudentId = useUiStore((state) => state.setDemoStudentId);
  const profiles = useLiveQuery(() => getActiveStudentProfiles(), []);
  const selectedId =
    demoStudentId && profiles?.some((entry) => entry.profile.studentId === demoStudentId)
      ? demoStudentId
      : profiles?.[0]?.profile.studentId ?? null;

  useEffect(() => {
    if (selectedId && selectedId !== demoStudentId) setDemoStudentId(selectedId);
  }, [demoStudentId, selectedId, setDemoStudentId]);

  const summary = useLiveQuery(
    () => (selectedId ? getStudentLearningSummary(selectedId) : Promise.resolve(null)),
    [selectedId],
  );
  const states = useLiveQuery(
    () => (selectedId ? getAchievementStates(selectedId) : Promise.resolve([])),
    [selectedId],
  );
  const equipped = useLiveQuery(
    () => (selectedId ? getEquippedCosmetics(selectedId) : Promise.resolve({})),
    [selectedId],
  );

  if (profiles === undefined) {
    return <PanelCard><p className="section-copy">Загружаем достижения…</p></PanelCard>;
  }
  if (profiles.length === 0) {
    return (
      <PanelCard>
        <EmptyState title="Нет активного ученика" description="Добавьте ученика, чтобы открыть достижения и магазин косметики." />
      </PanelCard>
    );
  }

  const unlockedCount = (states ?? []).filter((state) => state.studentAchievement).length;

  return (
    <div className="grid-cards">
      <div className="section-header">
        <div>
          <span className="eyebrow">Демо-режим ученика</span>
          <p className="section-copy">Достижения отражают реальные учебные шаги, а косметика меняет только облик персонажа.</p>
        </div>
        <div className="button-row">
          {profiles.length > 1 ? (
            <select
              className="select"
              aria-label="Ученик"
              value={selectedId ?? ""}
              onChange={(event) => setDemoStudentId(event.target.value)}
            >
              {profiles.map((entry) => (
                <option key={entry.profile.studentId} value={entry.profile.studentId}>
                  {entry.profile.displayName}
                </option>
              ))}
            </select>
          ) : null}
          <Link className="ghost-button" to="/student">Профиль</Link>
        </div>
      </div>

      {summary ? (
        <StudentHeroCard profile={summary.profile} streak={summary.streak} equipped={equipped ?? {}} />
      ) : null}

      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Достижения</span>
            <h3 className="section-title">
              Открыто {unlockedCount} из {(states ?? []).length}
            </h3>
            <p className="section-copy">Каждое достижение проверяется автоматически и не выдаёт награду повторно.</p>
          </div>
        </div>
        <AchievementGrid states={states ?? []} />
      </PanelCard>

      {selectedId ? (
        <PanelCard>
          <CharacterInventory studentId={selectedId} />
        </PanelCard>
      ) : null}
    </div>
  );
}
