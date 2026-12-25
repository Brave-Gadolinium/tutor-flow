import { useEffect, useMemo } from "react";
import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { useUiStore } from "../../app/stores/uiStore";
import { HomeworkCard } from "../../features/learning/HomeworkCard";
import type { HomeworkAssignment } from "../../entities/learning/model";
import { getActiveStudentProfiles } from "../../shared/services/learningService";
import {
  getHomeworkAssignments,
  isHomeworkOverdue,
} from "../../shared/services/homeworkService";
import { EmptyState, PanelCard } from "../../shared/ui/components";

export function HomeworkPage() {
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

  const assignments = useLiveQuery(
    () => (selectedId ? getHomeworkAssignments(selectedId) : Promise.resolve([])),
    [selectedId],
  );

  const groups = useMemo(() => {
    const active: HomeworkAssignment[] = [];
    const reviewed: HomeworkAssignment[] = [];
    const overdue: HomeworkAssignment[] = [];
    for (const assignment of assignments ?? []) {
      if (assignment.status === "reviewed") {
        reviewed.push(assignment);
      } else if (isHomeworkOverdue(assignment)) {
        overdue.push(assignment);
      } else {
        active.push(assignment);
      }
    }
    return { active, reviewed, overdue };
  }, [assignments]);

  if (profiles === undefined) {
    return <PanelCard><p className="section-copy">Загружаем задания…</p></PanelCard>;
  }
  if (profiles.length === 0) {
    return (
      <PanelCard>
        <EmptyState title="Нет активного ученика" description="Добавьте ученика, чтобы увидеть его домашние задания." />
      </PanelCard>
    );
  }

  const renderList = (items: HomeworkAssignment[], emptyTitle: string, emptyDescription: string) =>
    items.length === 0 ? (
      <EmptyState title={emptyTitle} description={emptyDescription} />
    ) : (
      <div className="stack-list">
        {items.map((assignment) => (
          <HomeworkCard
            key={`${assignment.id}-${assignment.revision}-${assignment.status}-${assignment.reviewedAt ?? ""}`}
            assignment={assignment}
            mode="student"
          />
        ))}
      </div>
    );

  return (
    <div className="grid-cards">
      <div className="section-header">
        <div>
          <span className="eyebrow">Демо-режим ученика</span>
          <p className="section-copy">
            Отправьте ответ текстом или ссылкой. После проверки преподаватель напишет комментарий и начислит награду.
          </p>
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

      {groups.overdue.length > 0 ? (
        <PanelCard>
          <div className="section-header">
            <div>
              <span className="eyebrow">Срок истёк</span>
              <h3 className="section-title">Просроченные задания</h3>
              <p className="section-copy">
                Срок прошёл, но работу всё ещё можно отправить — преподаватель решит, можно ли начислить награду.
              </p>
            </div>
          </div>
          {renderList(groups.overdue, "", "")}
        </PanelCard>
      ) : null}

      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Активные</span>
            <h3 className="section-title">Что нужно сделать</h3>
          </div>
        </div>
        {renderList(
          groups.active,
          "Активных заданий нет",
          "Когда преподаватель создаст домашнее задание, оно появится здесь.",
        )}
      </PanelCard>

      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">История</span>
            <h3 className="section-title">Проверенные работы</h3>
          </div>
        </div>
        {renderList(
          groups.reviewed,
          "Проверенных работ пока нет",
          "После проверки здесь появятся комментарий преподавателя и начисленные монеты с XP.",
        )}
      </PanelCard>
    </div>
  );
}
