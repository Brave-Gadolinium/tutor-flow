import type { ReactNode } from "react";
import type { CourseNode, CourseNodeStatus } from "../../entities/learning/model";

const statusLabels: Record<CourseNodeStatus, string> = {
  locked: "Заблокирован",
  available: "Доступен",
  in_progress: "В процессе",
  completed: "Пройден",
};

const kindLabels: Record<CourseNode["kind"], string> = {
  lesson: "Урок",
  practice: "Практика",
  checkpoint: "Контрольная точка",
  boss: "Босс",
};

const kindIcons: Record<CourseNode["kind"], string> = {
  lesson: "📘",
  practice: "✏️",
  checkpoint: "🧭",
  boss: "🐉",
};

export function courseNodeStatusLabel(node: CourseNode, status: CourseNodeStatus) {
  if (status === "completed" && node.kind === "boss") return "Босс побеждён";
  return statusLabels[status];
}

export function CourseMap({
  nodes,
  statuses,
  nextNodeId,
  renderAction,
}: {
  nodes: CourseNode[];
  statuses: Record<string, CourseNodeStatus>;
  nextNodeId?: string | null;
  renderAction?: (node: CourseNode, status: CourseNodeStatus) => ReactNode;
}) {
  if (nodes.length === 0) {
    return (
      <div className="empty-state">
        <h3 className="section-title">Карта пока пуста</h3>
        <p className="section-copy">
          Преподаватель ещё не добавил узлы в этот курс. Загляните позже или попросите открыть первый урок.
        </p>
      </div>
    );
  }
  const titleById = new Map(nodes.map((node) => [node.id, node.title] as const));
  return (
    <div className="course-map-wrap">
      <ol className="course-map" aria-label="Узлы курса">
        {nodes.map((node, index) => {
          const status = statuses[node.id] ?? "locked";
          const isNext = nextNodeId === node.id;
          return (
            <li
              key={node.id}
              className={`course-node course-node-${status} course-node-${node.kind}${isNext ? " course-node-next" : ""}`}
              data-status={status}
              data-kind={node.kind}
              aria-current={isNext ? "step" : undefined}
            >
              {index > 0 ? (
                <span className="course-connector" aria-hidden="true">
                  →
                </span>
              ) : null}
              <div className="course-node-card">
                <div className="course-node-top">
                  <span className="course-node-icon" aria-hidden="true">{kindIcons[node.kind]}</span>
                  <span className="course-node-kind">{kindLabels[node.kind]}</span>
                  <span className={`tag course-status course-status-${status}`}>
                    {courseNodeStatusLabel(node, status)}
                  </span>
                </div>
                <div className="course-node-position">Шаг {node.position}</div>
                <h3 className="course-node-title">{node.title}</h3>
                {node.description ? <p className="course-node-copy">{node.description}</p> : null}
                {isNext ? <span className="tag success course-node-next-tag">Следующий шаг</span> : null}
                {node.kind === "boss" ? (
                  <div className="course-node-reward">
                    Награда за победу: {node.bossConfig?.reward.standard ?? 0} монет
                  </div>
                ) : null}
                {node.prerequisiteNodeIds.length > 0 ? (
                  <p className="course-node-prereq">
                    Нужно пройти: {node.prerequisiteNodeIds.map((id) => titleById.get(id) ?? "узел").join(", ")}
                  </p>
                ) : null}
                {node.requiredLevel > 1 ? (
                  <p className="course-node-prereq">Требуется уровень {node.requiredLevel}</p>
                ) : null}
                {renderAction ? <div className="course-node-action">{renderAction(node, status)}</div> : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
