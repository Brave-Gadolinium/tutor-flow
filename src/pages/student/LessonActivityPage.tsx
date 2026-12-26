import { Link, useParams, useSearchParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { useGameStudent } from "../../shared/ui/useGameStudent";
import { getStudentLearningSummary } from "../../shared/services/learningService";
import { SHOWCASE } from "../../shared/db/showcaseSeed";
import { GameIcon } from "../../shared/ui/GameIcon";
import type { CourseNodeStatus } from "../../entities/learning/model";

const STATUS_LABEL: Record<CourseNodeStatus, string> = {
  locked: "Модуль закрыт",
  available: "Модуль доступен",
  in_progress: "Модуль в работе",
  completed: "Модуль завершён",
};

const KIND_LABEL = {
  lesson: "Урок",
  practice: "Практика",
  checkpoint: "Закрепление",
  boss: "Контрольная",
} as const;

export function LessonActivityPage() {
  const { courseId: routeCourseId } = useParams();
  const [searchParams] = useSearchParams();
  const { selectedId: studentId, profile } = useGameStudent();
  const courseId = routeCourseId ?? profile?.currentCourseId ?? SHOWCASE.courseId;
  const nodeId = searchParams.get("node") ?? profile?.currentNodeId;
  const summary = useLiveQuery(
    () => (studentId ? getStudentLearningSummary(studentId) : Promise.resolve(null)),
    [studentId],
  );

  if (!profile || !summary) {
    return (
      <div className="lesson-activity-page">
        <div className="game-loader">Открываем урок…</div>
      </div>
    );
  }

  const node = summary.nodes.find((item) => item.id === nodeId);
  const status = node ? summary.statuses[node.id] ?? "locked" : "locked";

  if (!node) {
    return (
      <div className="lesson-activity-page">
        <Link to={`/student/course/${courseId}`} className="lesson-activity__back">
          <GameIcon name="arrowLeft" size={18} /> К карте курса
        </Link>
        <section className="lesson-activity__card glass-strong">
          <span className="lesson-activity__eyebrow">Учебный маршрут</span>
          <h1>Урок не найден</h1>
          <p>Ссылка на модуль устарела или модуль был удалён из курса.</p>
          <Link to={`/student/course/${courseId}`} className="cyan-cta">
            <span>Вернуться к карте курса</span>
            <GameIcon name="arrowRight" size={21} />
          </Link>
        </section>
      </div>
    );
  }

  const isLocked = status === "locked";

  return (
    <div className="lesson-activity-page">
      <Link to={`/student/course/${courseId}`} className="lesson-activity__back">
        <GameIcon name="arrowLeft" size={18} /> К карте курса
      </Link>
      <section className="lesson-activity__card glass-strong" aria-labelledby="lesson-title">
        <div className="lesson-activity__eyebrow-row">
          <span className="lesson-activity__eyebrow">Модуль {node.position}</span>
          <span className={`lesson-activity__status lesson-activity__status--${status}`}>
            {STATUS_LABEL[status]}
          </span>
        </div>
        <h1 id="lesson-title">Урок</h1>
        <h2>{node.title}</h2>
        <p className="lesson-activity__description">{node.description}</p>

        <div className="lesson-activity__meta">
          <span><GameIcon name="book" size={18} /> {KIND_LABEL[node.kind]}</span>
          <span><GameIcon name="target" size={18} /> Требуемый уровень: {node.requiredLevel}</span>
        </div>

        {isLocked ? (
          <div className="lesson-activity__notice" role="status">
            Сначала завершите предыдущие модули, чтобы открыть этот урок.
          </div>
        ) : (
          <div className="lesson-activity__notice" role="status">
            Вы открыли страницу модуля. Домашние задания и занятия доступны из связанных разделов.
          </div>
        )}

        <div className="lesson-activity__actions">
          <Link to="/student/homework" className="cyan-cta">
            <span>Домашние задания</span>
            <GameIcon name="arrowRight" size={21} />
          </Link>
          <Link to="/lessons" className="lesson-activity__secondary">Все занятия</Link>
        </div>
      </section>
    </div>
  );
}
