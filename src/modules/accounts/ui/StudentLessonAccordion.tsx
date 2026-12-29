import { useId, useState } from "react";
import { Button } from "../../../shared/design";
import type { CloudCourseNode, CloudNodeKind, CloudNodeStatus } from "../api/client";
import { StudentTheory } from "./StudentTheory";

const kindName: Record<CloudNodeKind, string> = { lesson: "Урок", practice: "Практика", checkpoint: "Контрольная точка", boss: "Босс" };
const statusName: Record<CloudNodeStatus, string> = { locked: "Закрыт", available: "Доступен", in_progress: "В процессе", completed: "Пройден" };
const plans: Record<CloudNodeKind, [string, string, string]> = {
  lesson: ["Теоретический материал", "Практическое задание", "Отправка результата"],
  practice: ["Разбор темы", "Самостоятельная работа", "Отправка результата"],
  checkpoint: ["Проверка знаний", "Контрольное задание", "Отправка результата"],
  boss: ["Подготовка", "Испытание босса", "Подтверждение результата"],
};

/** Раскрывающиеся карточки маршрута. Три шага — визуальная шкала статуса узла, а не отдельные сохранённые задания. */
export function StudentLessonAccordion({ nodes, onStart, busy, onCourseRefresh }: { nodes: CloudCourseNode[]; onStart: (id: string) => void; busy: string | null; onCourseRefresh?: () => void | Promise<void> }) {
  const baseId = useId();
  const initial = nodes.find(n => n.status === "in_progress")?.id ?? nodes.find(n => n.status === "available")?.id ?? nodes[0]?.id ?? null;
  const [openId, setOpenId] = useState<string | null>(initial);
  return <ol className="tf-lesson-list">{nodes.map(n => {
    const status = n.status ?? "locked";
    const open = openId === n.id;
    const titleId = `${baseId}-title-${n.id}`;
    const panelId = `${baseId}-panel-${n.id}`;
    const done = status === "completed" ? 3 : 0;
    return <li key={n.id} className={`tf-lesson-card is-${status}${open ? " is-open" : ""}`}>
      <h3 className="tf-lesson-card__heading">
        <button type="button" id={titleId} className="tf-lesson-card__toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpenId(open ? null : n.id)}>
          <span className="tf-lesson-card__number" aria-hidden="true">{n.position}</span>
          <span className="tf-lesson-card__title"><strong>{n.title}</strong><small>{kindName[n.kind]}{n.kind === "lesson" ? " · учебный этап" : ""}</small></span>
          <span className={`tf-lesson-card__status is-${status}`}>{statusName[status]}</span>
          <span className="tf-lesson-card__chevron" aria-hidden="true" />
        </button>
      </h3>
      {open ? <div id={panelId} className="tf-lesson-card__panel" role="region" aria-labelledby={titleId} >
        <div className="tf-lesson-card__inner">
          <p className="tf-lesson-card__eyebrow">О занятии</p>
          <p className="tf-lesson-card__description">{n.description || "Преподаватель пока не добавил описание. Доступные действия и статус этапа указаны ниже."}</p>
          {n.theory && (n.theory.isPublished || n.theory.attemptsCount > 0) ? <StudentTheory key={n.id} courseId={n.courseId} nodeId={n.id} onCourseRefresh={onCourseRefresh} /> : null}
          <div className="tf-lesson-progress__head"><strong>Твой прогресс</strong><span>{done} из 3 шагов</span></div>
          <progress className="tf-lesson-progress" max={3} value={done} aria-label={`Пройдено ${done} из 3 шагов`} />
          <h4 className="tf-lesson-plan__title">План урока</h4>
          <ol className="tf-lesson-plan">{plans[n.kind].map((title, index) => {
            const finished = status === "completed";
            const current = status === "in_progress" && index === 0;
            return <li key={title} className={`${finished ? "is-done" : ""}${current ? " is-current" : ""}`}>
              <span>{index + 1}</span><strong>{title}</strong><small>{finished ? "Выполнено" : current ? "В работе" : "Ожидает"}</small>
            </li>;
          })}</ol>
          {n.prerequisiteNodeIds.length ? <p className="tf-lesson-card__after">После: {n.prerequisiteNodeIds.map(id => nodes.find(x => x.id === id)?.title ?? "предыдущий этап").join(", ")}</p> : null}
          <p className="tf-lesson-card__reward">Награды XP и монеты начисляются только после подтверждения завершения преподавателем.</p>
          {status === "available" ? <div className="tf-lesson-card__actions"><Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => onStart(n.id)}>{busy === n.id ? "Сохраняем…" : "Начать узел"}</Button></div> : null}
          {status === "in_progress" ? <p className="tf-lesson-card__state">Узел уже в работе. Завершение подтверждает преподаватель.</p> : null}
          {status === "locked" ? <p className="tf-lesson-card__state">Сначала пройдите предыдущие этапы маршрута (включая обязательный мини-тест по теории, если он задан).</p> : null}
          {status === "completed" ? <p className="tf-lesson-card__state is-done">Этап завершён преподавателем.</p> : null}
        </div></div> : null}
    </li>;
  })}</ol>;
}
