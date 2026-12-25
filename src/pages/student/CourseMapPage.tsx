import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { useUiStore } from "../../app/stores/uiStore";
import { CourseMap, courseNodeStatusLabel } from "../../features/learning/CourseMap";
import { BossCard } from "../../features/learning/BossCard";
import { getActiveStudentProfiles, getStudentProfile } from "../../shared/services/learningService";
import { getCourse, getCourseNodes } from "../../shared/services/courseService";
import {
  computeNodeStatuses,
  getAvailableNodes,
  getNodeProgressMap,
  markNodeInProgress,
} from "../../shared/services/progressionService";
import { getBossAttempts } from "../../shared/services/bossService";
import { EmptyState, PanelCard } from "../../shared/ui/components";
import type { CourseNodeKind } from "../../entities/learning/model";

const NODE_KIND_LABEL: Record<CourseNodeKind, string> = {
  lesson: "Урок",
  practice: "Практика",
  checkpoint: "Промежуточная проверка",
  boss: "Контрольная-босс",
};

export function CourseMapPage() {
  const { courseId } = useParams();
  const demoStudentId = useUiStore((state) => state.demoStudentId);
  const setDemoStudentId = useUiStore((state) => state.setDemoStudentId);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busyNodeId, setBusyNodeId] = useState<string | null>(null);

  const profiles = useLiveQuery(() => getActiveStudentProfiles(), []);
  const selectedId =
    demoStudentId && profiles?.some((entry) => entry.profile.studentId === demoStudentId)
      ? demoStudentId
      : profiles?.[0]?.profile.studentId ?? null;

  useEffect(() => {
    if (selectedId && selectedId !== demoStudentId) setDemoStudentId(selectedId);
  }, [demoStudentId, selectedId, setDemoStudentId]);

  const course = useLiveQuery(
    () => (courseId ? getCourse(courseId) : Promise.resolve(undefined)),
    [courseId],
  );
  const nodes = useLiveQuery(
    () => (courseId ? getCourseNodes(courseId) : Promise.resolve([])),
    [courseId],
  );
  const profile = useLiveQuery(
    () => (selectedId ? getStudentProfile(selectedId) : Promise.resolve(undefined)),
    [selectedId],
  );
  const progressMap = useLiveQuery(
    () =>
      selectedId && courseId
        ? getNodeProgressMap(selectedId, courseId)
        : Promise.resolve(new Map()),
    [courseId, selectedId],
  );

  const sortedNodes = useMemo(
    () => [...(nodes ?? [])].sort((a, b) => a.position - b.position),
    [nodes],
  );
  const isAssigned = Boolean(profile && courseId && profile.currentCourseId === courseId);
  const statuses = useMemo(() => {
    if (!isAssigned || !profile) return {};
    return Object.fromEntries(
      computeNodeStatuses(sortedNodes, progressMap ?? new Map(), profile.level),
    );
  }, [isAssigned, profile, progressMap, sortedNodes]);
  const nextNode = useMemo(() => {
    if (!isAssigned || !profile) return null;
    return getAvailableNodes(sortedNodes, progressMap ?? new Map(), profile.level)[0] ?? null;
  }, [isAssigned, profile, progressMap, sortedNodes]);

  useEffect(() => {
    if (!selectedNodeId && sortedNodes.length > 0) {
      setSelectedNodeId((nextNode ?? sortedNodes[0]).id);
    }
  }, [nextNode, selectedNodeId, sortedNodes]);

  const activeNode = sortedNodes.find((node) => node.id === selectedNodeId) ?? nextNode ?? sortedNodes[0] ?? null;
  const bossAttempts = useLiveQuery(
    () =>
      selectedId && activeNode?.kind === "boss"
        ? getBossAttempts(selectedId, activeNode.id)
        : Promise.resolve([]),
    [activeNode?.id, activeNode?.kind, selectedId],
  );

  async function handleStart(nodeId: string) {
    if (!selectedId) return;
    setError("");
    setBusyNodeId(nodeId);
    try {
      await markNodeInProgress(selectedId, nodeId);
      setSelectedNodeId(nodeId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось начать подготовку.");
    } finally {
      setBusyNodeId(null);
    }
  }

  if (course === undefined || nodes === undefined || profiles === undefined) {
    return <PanelCard><p className="section-copy">Загружаем карту курса…</p></PanelCard>;
  }
  if (!course) {
    return (
      <PanelCard>
        <EmptyState title="Курс не найден" description="Возможно, курс был удалён или ссылка устарела." />
        <Link className="ghost-button" to="/student">Вернуться в профиль</Link>
      </PanelCard>
    );
  }
  if (profiles.length === 0) {
    return (
      <PanelCard>
        <EmptyState title="Нет активного ученика" description="Добавьте ученика и назначьте ему курс, чтобы открыть карту." />
      </PanelCard>
    );
  }

  const activeProgress = activeNode ? progressMap?.get(activeNode.id) ?? null : null;
  const activeStatus = activeNode ? statuses[activeNode.id] ?? "locked" : null;

  return (
    <div className="grid-cards">
      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Карта курса</span>
            <h3 className="section-title">{course.title}</h3>
            <p className="section-copy">{course.description || "Пройдите доступные узлы по порядку и победите босса."}</p>
          </div>
          <div className="button-row">
            <Link className="ghost-button" to="/student">Профиль</Link>
            <Link className="ghost-button" to="/student/homework">Домашние задания</Link>
          </div>
        </div>
        {profiles.length > 1 ? (
          <label className="field" style={{ maxWidth: 280 }}>
            <span>Ученик</span>
            <select
              className="select"
              value={selectedId ?? ""}
              onChange={(event) => setDemoStudentId(event.target.value)}
            >
              {profiles.map((entry) => (
                <option key={entry.profile.studentId} value={entry.profile.studentId}>
                  {entry.profile.displayName}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {!isAssigned ? (
          <p className="notice" role="status">
            Этот курс не назначен выбранному ученику. Карта открыта для предпросмотра; чтобы начать обучение, преподаватель должен назначить курс в учебном профиле.
          </p>
        ) : null}
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        {sortedNodes.length === 0 ? (
          <EmptyState
            title="В курсе пока нет узлов"
            description="Преподаватель ещё не добавил шаги курса. Загляните сюда позже."
          />
        ) : (
          <CourseMap
            nodes={sortedNodes}
            statuses={statuses}
            nextNodeId={isAssigned ? nextNode?.id ?? null : null}
            renderAction={(node) => {
              const status = statuses[node.id] ?? "locked";
              const isActive = activeNode?.id === node.id;
              return (
                <button
                  type="button"
                  className={isActive ? "ghost-button" : "button"}
                  disabled={busyNodeId === node.id}
                  aria-pressed={isActive}
                  onClick={() =>
                    status === "available" && isAssigned
                      ? void handleStart(node.id)
                      : setSelectedNodeId(node.id)
                  }
                >
                  {busyNodeId === node.id
                    ? "Открываем…"
                    : status === "locked"
                      ? "Подробнее"
                      : status === "available"
                        ? node.kind === "boss"
                          ? "Открыть карточку босса"
                          : "Начать подготовку"
                        : "Открыть"}
                </button>
              );
            }}
          />
        )}
      </PanelCard>

      {activeNode ? (
        activeNode.kind === "boss" ? (
          <BossCard node={activeNode} progress={activeProgress} attempts={bossAttempts ?? []} />
        ) : (
          <PanelCard>
            <div className="section-header">
              <div>
                <span className="eyebrow">{NODE_KIND_LABEL[activeNode.kind]}</span>
                <h3 className="section-title">{activeNode.title}</h3>
                <p className="section-copy">{activeNode.description || "Описание шага появится у преподавателя."}</p>
              </div>
              {activeStatus ? (
                <span className={`tag${activeStatus === "completed" ? " success" : activeStatus === "locked" ? "" : " warning"}`}>
                  {courseNodeStatusLabel(activeNode, activeStatus)}
                </span>
              ) : null}
            </div>
            <ul className="plain-list">
              <li>Требуемый уровень персонажа: {activeNode.requiredLevel || 1}.</li>
              <li>
                Предыдущие шаги:{" "}
                {activeNode.prerequisiteNodeIds.length
                  ? activeNode.prerequisiteNodeIds
                      .map((id) => sortedNodes.find((node) => node.id === id)?.title ?? "неизвестный узел")
                      .join(", ")
                  : "не требуются"}
                .
              </li>
              <li>
                Награда за шаг:{" "}
                {activeNode.kind === "lesson"
                  ? "за визит преподаватель выбирает уровень награды после проведённого урока."
                  : activeNode.kind === "practice"
                    ? "после выполнения преподаватель отмечает шаг пройденным."
                    : "после проверки преподаватель фиксирует результат."}
              </li>
            </ul>
            {isAssigned && activeStatus === "available" ? (
              <button type="button" className="button" onClick={() => void handleStart(activeNode.id)} disabled={busyNodeId === activeNode.id}>
                {busyNodeId === activeNode.id ? "Открываем…" : "Начать подготовку"}
              </button>
            ) : null}
            {activeStatus === "locked" ? (
              <p className="section-copy">
                Узел откроется, когда будут выполнены предыдущие шаги и достигнут нужный уровень.
              </p>
            ) : null}
          </PanelCard>
        )
      ) : null}
    </div>
  );
}
