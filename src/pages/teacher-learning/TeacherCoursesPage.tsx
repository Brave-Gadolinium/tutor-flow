import { useState } from "react";
import { Link } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import {
  createCourse,
  getCourses,
  seedDemoCourse,
} from "../../shared/services/courseService";
import { db } from "../../shared/db/appDb";
import { EmptyState, PanelCard } from "../../shared/ui/components";
import { DEFAULT_REWARD_CONFIG } from "../../entities/learning/model";

export function TeacherCoursesPage() {
  const courses = useLiveQuery(() => getCourses(), []);
  const nodeCounts = useLiveQuery(async () => {
    const nodes = await db.courseNodes.toArray();
    return nodes.reduce<Record<string, number>>((acc, node) => {
      acc[node.courseId] = (acc[node.courseId] ?? 0) + 1;
      return acc;
    }, {});
  }, []);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleCreate() {
    setError("");
    setBusy(true);
    try {
      const course = await createCourse({ title, description });
      setTitle("");
      setDescription("");
      window.location.assign(`/teacher/courses/${course.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось создать курс.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSeed() {
    setError("");
    setBusy(true);
    try {
      const course = await seedDemoCourse();
      window.location.assign(`/teacher/courses/${course.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось создать демо-курс.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid-cards">
      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Преподаватель · курсы</span>
            <h3 className="section-title">Новый курс</h3>
            <p className="section-copy">
              Курс задаёт карту узлов, награды и условия боссов. Изменение настроек не переписывает уже выданные награды.
            </p>
          </div>
          <button type="button" className="ghost-button" disabled={busy} onClick={() => void handleSeed()}>
            Создать демо-курс
          </button>
        </div>
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <div className="field-grid">
          <div className="field">
            <label htmlFor="course-new-title">Название</label>
            <input
              id="course-new-title"
              className="input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Например, Основы математики"
            />
          </div>
          <div className="field">
            <label htmlFor="course-new-description">Описание</label>
            <input
              id="course-new-description"
              className="input"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Чему научится ученик"
            />
          </div>
        </div>
        <div className="cluster" style={{ marginTop: 12 }}>
          <button type="button" className="button" disabled={busy || !title.trim()} onClick={() => void handleCreate()}>
            {busy ? "Создаём…" : "Создать курс"}
          </button>
          <span className="section-copy">
            Стартовая конфигурация: урок {DEFAULT_REWARD_CONFIG.lesson.low}/{DEFAULT_REWARD_CONFIG.lesson.standard}/{DEFAULT_REWARD_CONFIG.lesson.high} монет.
          </span>
        </div>
      </PanelCard>

      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Список курсов</span>
            <h3 className="section-title">Все курсы</h3>
          </div>
          <Link className="ghost-button" to="/students">Ученики</Link>
        </div>
        {courses === undefined ? (
          <p className="section-copy">Загружаем курсы…</p>
        ) : courses.length === 0 ? (
          <EmptyState
            title="Курсов пока нет"
            description="Создайте первый курс вручную или нажмите «Создать демо-курс» — он появится только по явному действию."
          />
        ) : (
          <div className="stack-list">
            {courses.map((course) => (
              <div key={course.id} className="list-row">
                <div>
                  <div className="cluster">
                    <h4 className="list-title">{course.title}</h4>
                    <span className={`tag${course.isActive ? " success" : ""}`}>
                      {course.isActive ? "Активен" : "Черновик"}
                    </span>
                    <span className="tag">{nodeCounts?.[course.id] ?? 0} узлов</span>
                  </div>
                  <p className="list-copy">{course.description || "Без описания"}</p>
                  <p className="section-copy">
                    Урок: {course.rewardConfig.lesson.low}/{course.rewardConfig.lesson.standard}/{course.rewardConfig.lesson.high} монет · ДЗ:{" "}
                    {course.rewardConfig.homework.low}/{course.rewardConfig.homework.standard}/{course.rewardConfig.homework.high} монет · Босс:{" "}
                    {course.rewardConfig.boss.low}/{course.rewardConfig.boss.standard}/{course.rewardConfig.boss.high} монет
                  </p>
                </div>
                <Link className="button" to={`/teacher/courses/${course.id}`}>Открыть редактор</Link>
              </div>
            ))}
          </div>
        )}
      </PanelCard>
    </div>
  );
}
