import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { useGameStudent } from "../../shared/ui/useGameStudent";
import { getStudentLearningSummary } from "../../shared/services/learningService";
import { GameIcon } from "../../shared/ui/GameIcon";
import { SHOWCASE } from "../../shared/db/showcaseSeed";
import { courseProgressPercent } from "../../shared/lib/studentView";
import type { CourseNode } from "../../entities/learning/model";

/** Точки-якоря на карте-арте (проценты от области карты). */
const NODE_ANCHORS: Record<string, { left: string; top: string }> = {
  "showcase-node-4": { left: "33%", top: "54%" },
  "showcase-node-1": { left: "15%", top: "82%" },
  "showcase-node-2": { left: "47%", top: "82%" },
  "showcase-node-3": { left: "66%", top: "68%" },
  "showcase-node-5": { left: "72%", top: "31%" },
  "showcase-node-6": { left: "38%", top: "17%" },
  "showcase-node-7": { left: "76%", top: "11%" },
};

const NODE_BADGE: Record<string, string> = {
  "showcase-node-1": "book",
  "showcase-node-2": "layers",
  "showcase-node-3": "chart",
  "showcase-node-4": "target",
  "showcase-node-5": "info",
  "showcase-node-7": "star",
};

function statusLabel(status: string | undefined): string {
  if (status === "completed") return "Завершено";
  if (status === "in_progress") return "Сейчас здесь";
  if (status === "available") return "Доступно";
  return "Закрыто";
}

export function CourseMapPage() {
  const params = useParams();
  const navigate = useNavigate();
  const { selectedId: studentId, profile } = useGameStudent();
  const courseId = params.courseId ?? profile?.currentCourseId ?? SHOWCASE.courseId;
  const summary = useLiveQuery(
    () => (studentId ? getStudentLearningSummary(studentId) : Promise.resolve(null)),
    [studentId],
  );
  const [pickedNodeId, setPickedNodeId] = useState<string | null>(null);

  const nodes = useMemo<CourseNode[]>(() => summary?.nodes ?? [], [summary]);
  const selectedNode = nodes.find((node) => node.id === pickedNodeId) ?? summary?.currentNode ?? nodes[0];
  const orderOf = (node: CourseNode) =>
    typeof node.position === "number" ? node.position - 1 : nodes.findIndex((item) => item.id === node.id);
  const orderedNodes = [...nodes].sort((a, b) => orderOf(a) - orderOf(b));
  const currentOrder = selectedNode ? orderOf(selectedNode) : -1;
  const nextNode =
    orderedNodes.find((node) => orderOf(node) > currentOrder && summary?.statuses[node.id] !== "completed") ??
    orderedNodes.find((node) => summary?.statuses[node.id] !== "completed") ??
    null;
  const completedCount = Object.values(summary?.statuses ?? {}).filter((status) => status === "completed").length;
  const totalCount = Math.max(1, nodes.length);
  const mapPercent = courseProgressPercent(completedCount, totalCount);
  const selectedNodeOrder = selectedNode ? orderOf(selectedNode) + 1 : 4;
  const nextNodeOrder = nextNode ? orderOf(nextNode) + 1 : null;
  const selectedStatus = selectedNode ? summary?.statuses[selectedNode.id] : undefined;
  const isBossNode = selectedNode?.kind === "boss";
  const showcaseStatuses = ["completed", "completed", "completed", "in_progress", "locked", "locked", "locked"];
  const usesShowcaseArtwork = nodes.length === showcaseStatuses.length && nodes.every(
    (node, index) => summary?.statuses[node.id] === showcaseStatuses[index],
  );

  const handleOpenNode = () => {
    if (!selectedNode) return;
    if (selectedStatus === "locked") return;
    if (selectedNode.kind === "boss") {
      navigate(`/student/course/${courseId}/boss?node=${selectedNode.id}`);
    } else {
      navigate(`/student/course/${courseId}/lesson?node=${selectedNode.id}`);
    }
  };

  if (!profile || !summary) {
    return (
      <div className="course-map-page">
        <div className="game-loader">Рисуем карту курса…</div>
      </div>
    );
  }

  return (
    <div className="course-map-page">
      <section className={`cm-stage${usesShowcaseArtwork ? "" : " cm-stage--dynamic"}`} aria-label="Карта курса">
        <div className="cm-stage__art" aria-hidden="true" />

        {!usesShowcaseArtwork && (
          <div className="cm-dynamic-map" aria-label="Актуальное состояние курса">
            <div className="cm-dynamic-map__intro">
              <GameIcon name="map" size={30} />
              <div>
                <strong>Актуальная карта курса</strong>
                <span>{completedCount} из {totalCount} модулей завершено</span>
              </div>
            </div>
            <div className="cm-dynamic-map__nodes">
              {orderedNodes.map((node) => {
                const status = summary.statuses[node.id] ?? "locked";
                return (
                  <button
                    key={node.id}
                    type="button"
                    className={`cm-dynamic-node cm-dynamic-node--${status}${selectedNode?.id === node.id ? " active" : ""}`}
                    onClick={() => setPickedNodeId(node.id)}
                  >
                    <span className="cm-dynamic-node__icon">
                      <GameIcon name={status === "completed" ? "check" : status === "locked" ? "lock" : "play"} size={18} stroke={2.5} />
                    </span>
                    <span><b>Модуль {node.position}. {node.title}</b><small>{statusLabel(status)}</small></span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <button type="button" className="cm-course-select" title="Выбрать курс">
          <span>Курс:</span>
          <strong>{summary.course?.title ?? "Математика. 7 класс"}</strong>
          <GameIcon name="chevronDown" size={19} />
        </button>

        <div className="cm-hotspots" role="group" aria-label="Узлы курса">
          {nodes.map((node, index) => {
            const status = summary.statuses[node.id];
            const anchor = NODE_ANCHORS[node.id] ?? { left: `${15 + index * 11}%`, top: `${80 - index * 9}%` };
            const active = selectedNode?.id === node.id;
            return (
              <button
                key={node.id}
                type="button"
                onClick={() => setPickedNodeId(node.id)}
                className={`cm-hotspot cm-hotspot--${status ?? "locked"}${active ? " active" : ""}`}
                style={{ left: anchor.left, top: anchor.top }}
                aria-label={`${node.title} — ${statusLabel(status)}`}
                title={node.title}
              >
                <span className="cm-hotspot__pulse" aria-hidden="true" />
                {status === "completed" && <GameIcon name="check" size={20} stroke={3} />}
                {status === "in_progress" && <GameIcon name="play" size={16} fill="currentColor" />}
                {status !== "completed" && status !== "in_progress" && <GameIcon name="lock" size={18} />}
                <span className="cm-hotspot__tip">{node.title}</span>
              </button>
            );
          })}
        </div>

        <div className="cm-treasures" aria-hidden="true">
          <span className="cm-treasure cm-treasure--1">🎁</span>
          <span className="cm-treasure cm-treasure--2">🎁</span>
          <span className="cm-treasure cm-treasure--3">🎁</span>
        </div>
      </section>

      <aside className="cm-panel glass-strong">
        <div className="cm-panel__head">
          <div>
            <h1>Карта курса</h1>
            <p><strong>{mapPercent}%</strong> пройдено</p>
          </div>
          <img src="/game/goal-mountain.png" alt="" className="cm-panel__peak" aria-hidden="true" />
        </div>
        <div className="neon-progress neon-progress--cyan cm-panel__bar" role="progressbar" aria-label="Пройдено по курсу" aria-valuenow={mapPercent} aria-valuetext={`${mapPercent}%`} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${Math.max(6, mapPercent)}%` }} />
        </div>
        <p className="cm-panel__count">{completedCount} из {totalCount} модулей завершено</p>

        <div className="cm-section-title">
          <GameIcon name="link" size={21} />
          <h2>Текущий путь</h2>
        </div>
        <button
          type="button"
          className={`cm-current cm-current--${selectedStatus ?? "locked"}`}
          onClick={() => setPickedNodeId(null)}
          title="Выбрать текущий модуль"
        >
          <span className="cm-current__dot" aria-hidden="true" />
          <strong>
            {selectedNode ? `Модуль ${selectedNodeOrder}. ${selectedNode.title}` : "Модуль 4. Неравенства"}
          </strong>
          <p>{selectedNode?.description ?? "Решаем неравенства, изучаем их свойства и учимся применять на практике."}</p>
          <div className="cm-current__meta">
            <span><GameIcon name="book" size={17} /> {selectedNode?.kind === "boss" ? 5 : 4} занятия</span>
            <span><GameIcon name="target" size={17} /> 1 тренировка</span>
            <span><GameIcon name="star" size={17} /> {selectedNode?.kind === "boss" ? 100 : 300} XP</span>
          </div>
        </button>

        <div className="cm-section-title cm-section-title--next">
          <GameIcon name="home" size={21} />
          <h2>Следующий шаг</h2>
        </div>
        <div className="cm-next">
          <span className="cm-next__lock"><GameIcon name="lock" size={20} /></span>
          <div>
            <strong>
              {nextNode ? `Модуль ${nextNodeOrder}. ${nextNode.title}` : "Курс пройден!"}
            </strong>
            <p>{nextNode ? `Начнём с темы «${nextNode.description.split(",")[0]}» и потренируемся на заданиях.` : "Все модули завершены — можно переходить к повторению."}</p>
          </div>
        </div>

        <button
          type="button"
          className="cyan-cta"
          onClick={handleOpenNode}
          disabled={selectedStatus === "locked"}
        >
          <span>
            {isBossNode
              ? "Перейти к контрольной"
              : selectedStatus === "completed"
                ? "Повторить модуль"
                : selectedStatus === "in_progress"
                  ? "Продолжить обучение"
                  : selectedStatus === "available"
                    ? "Начать обучение"
                  : "Модуль пока закрыт"}
          </span>
          <GameIcon name="arrowRight" size={21} />
        </button>

        <div className="cm-chip-row" aria-label="Все модули курса">
          {nodes.map((node) => (
            <button
              key={node.id}
              type="button"
              className={`cm-chip cm-chip--${summary.statuses[node.id] ?? "locked"}${selectedNode?.id === node.id ? " active" : ""}`}
              onClick={() => setPickedNodeId(node.id)}
            >
              {orderOf(node) + 1}. {node.title}
            </button>
          ))}
        </div>

        <div className="cm-panel__footer">
          <Link to="/lessons">Все занятия</Link>
          <span>{summary.course?.description ?? "7 класс • 7 модулей"}</span>
        </div>
      </aside>
    </div>
  );
}
