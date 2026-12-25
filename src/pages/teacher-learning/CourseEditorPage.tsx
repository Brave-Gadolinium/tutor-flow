import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import {
  deleteCourse,
  deleteCourseNode,
  getCourse,
  getCourseNodes,
  saveCourseNode,
  updateCourse,
} from "../../shared/services/courseService";
import { assignCourse, validateCourseGraph } from "../../shared/services/progressionService";
import { getActiveStudentProfiles } from "../../shared/services/learningService";
import { EmptyState, PanelCard } from "../../shared/ui/components";
import type {
  BossConfig,
  CourseNode,
  CourseNodeKind,
  CourseRewardConfig,
  RewardTier,
  RewardTierConfig,
} from "../../entities/learning/model";

const TIERS: RewardTier[] = ["low", "standard", "high"];
const TIER_LABELS: Record<RewardTier, string> = { low: "Меньше", standard: "Достаточно", high: "Больше" };
const REWARD_GROUPS: Array<{ key: "lesson" | "homework" | "boss"; label: string }> = [
  { key: "lesson", label: "Награда за присутствие на уроке" },
  { key: "homework", label: "Награда за проверенное ДЗ" },
  { key: "boss", label: "Награда за победу над боссом" },
];
const KIND_LABEL: Record<CourseNodeKind, string> = {
  lesson: "Урок",
  practice: "Практика",
  checkpoint: "Контрольная точка",
  boss: "Босс",
};

interface NodeDraft {
  id?: string;
  title: string;
  description: string;
  kind: CourseNodeKind;
  position: number;
  requiredLevel: number;
  prerequisiteNodeIds: string[];
  attemptsAllowed: string;
  topics: string;
  requirements: string;
  preparation: string;
  reward: RewardTierConfig;
  xp: RewardTierConfig;
}

function cloneTier(tier: RewardTierConfig): RewardTierConfig {
  return { low: tier.low, standard: tier.standard, high: tier.high };
}

function cloneConfig(config: CourseRewardConfig): CourseRewardConfig {
  return {
    lesson: cloneTier(config.lesson),
    homework: cloneTier(config.homework),
    boss: cloneTier(config.boss),
    xp: {
      lesson: cloneTier(config.xp.lesson),
      homework: cloneTier(config.xp.homework),
      boss: cloneTier(config.xp.boss),
    },
  };
}

function makeEmptyNodeDraft(config: CourseRewardConfig, position: number): NodeDraft {
  return {
    title: "",
    description: "",
    kind: "lesson",
    position,
    requiredLevel: 1,
    prerequisiteNodeIds: [],
    attemptsAllowed: "3",
    topics: "",
    requirements: "",
    preparation: "",
    reward: cloneTier(config.boss),
    xp: cloneTier(config.xp.boss),
  };
}

function nodeToDraft(node: CourseNode): NodeDraft {
  const boss = node.bossConfig;
  return {
    id: node.id,
    title: node.title,
    description: node.description,
    kind: node.kind,
    position: node.position,
    requiredLevel: node.requiredLevel,
    prerequisiteNodeIds: [...node.prerequisiteNodeIds],
    attemptsAllowed: boss?.attemptsAllowed === null || boss?.attemptsAllowed === undefined ? "" : String(boss.attemptsAllowed),
    topics: (boss?.topics ?? []).join("\n"),
    requirements: (boss?.requirements ?? []).join("\n"),
    preparation: (boss?.preparation ?? []).join("\n"),
    reward: cloneTier(boss?.reward ?? { low: 50, standard: 100, high: 150 }),
    xp: cloneTier(boss?.xp ?? { low: 20, standard: 40, high: 60 }),
  };
}

function lines(text: string): string[] {
  return text.split("\n").map((line) => line.trim()).filter(Boolean);
}

export function CourseEditorPage() {
  const { courseId } = useParams();
  const navigate = useNavigate();
  const course = useLiveQuery(
    () => (courseId ? getCourse(courseId) : Promise.resolve(undefined)),
    [courseId],
  );
  const nodes = useLiveQuery(
    () => (courseId ? getCourseNodes(courseId) : Promise.resolve([])),
    [courseId],
  );
  const activeProfiles = useLiveQuery(() => getActiveStudentProfiles(), []);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [rewardConfig, setRewardConfig] = useState<CourseRewardConfig | null>(null);
  const [courseMessage, setCourseMessage] = useState("");
  const [courseError, setCourseError] = useState("");
  const [nodeDraft, setNodeDraft] = useState<NodeDraft | null>(null);
  const [nodeError, setNodeError] = useState("");
  const [nodeMessage, setNodeMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!course) return;
    setTitle(course.title);
    setDescription(course.description);
    setIsActive(course.isActive);
    setRewardConfig(cloneConfig(course.rewardConfig));
  }, [course]);

  const validation = useMemo(() => validateCourseGraph(nodes ?? []), [nodes]);
  const sortedNodes = useMemo(() => [...(nodes ?? [])].sort((a, b) => a.position - b.position), [nodes]);

  async function handleSaveCourse() {
    if (!courseId || !rewardConfig) return;
    setCourseError("");
    setCourseMessage("");
    setBusy(true);
    try {
      await updateCourse(courseId, { title, description, isActive, rewardConfig });
      setCourseMessage("Настройки курса сохранены. Прошлые награды остались прежними.");
    } catch (cause) {
      setCourseError(cause instanceof Error ? cause.message : "Не удалось сохранить курс.");
    } finally {
      setBusy(false);
    }
  }

  function updateTierField(group: "lesson" | "homework" | "boss", mode: "coins" | "xp", tier: RewardTier, value: string) {
    if (!rewardConfig) return;
    const amount = value === "" ? 0 : Number(value);
    const next = cloneConfig(rewardConfig);
    if (mode === "coins") next[group][tier] = amount;
    else next.xp[group][tier] = amount;
    setRewardConfig(next);
  }

  function startNewNode() {
    if (!rewardConfig) return;
    setNodeError("");
    setNodeMessage("");
    setNodeDraft(makeEmptyNodeDraft(rewardConfig, sortedNodes.length + 1));
  }

  async function handleSaveNode() {
    if (!courseId || !nodeDraft) return;
    setNodeError("");
    setNodeMessage("");
    setBusy(true);
    try {
      const bossConfig: BossConfig | undefined =
        nodeDraft.kind === "boss"
          ? {
              attemptsAllowed: nodeDraft.attemptsAllowed.trim() === "" ? null : Number(nodeDraft.attemptsAllowed),
              reward: cloneTier(nodeDraft.reward),
              xp: cloneTier(nodeDraft.xp),
              topics: lines(nodeDraft.topics),
              requirements: lines(nodeDraft.requirements),
              preparation: lines(nodeDraft.preparation),
            }
          : undefined;
      await saveCourseNode({
        id: nodeDraft.id,
        courseId,
        title: nodeDraft.title,
        description: nodeDraft.description,
        kind: nodeDraft.kind,
        position: Number(nodeDraft.position),
        prerequisiteNodeIds: nodeDraft.prerequisiteNodeIds,
        requiredLevel: Number(nodeDraft.requiredLevel),
        bossConfig,
      });
      setNodeMessage(nodeDraft.id ? "Узел обновлён." : "Узел добавлен в карту курса.");
      setNodeDraft(null);
    } catch (cause) {
      setNodeError(cause instanceof Error ? cause.message : "Не удалось сохранить узел.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteNode(nodeId: string) {
    if (!window.confirm("Удалить узел? Прогресс учеников по этому узлу также будет удалён.")) return;
    setNodeError("");
    setNodeMessage("");
    try {
      await deleteCourseNode(nodeId);
      if (nodeDraft?.id === nodeId) setNodeDraft(null);
      setNodeMessage("Узел удалён.");
    } catch (cause) {
      setNodeError(cause instanceof Error ? cause.message : "Не удалось удалить узел.");
    }
  }

  async function handleDeleteCourse() {
    if (!courseId) return;
    if (!window.confirm("Удалить курс вместе с узлами и прогрессом учеников? Награды в журнале сохранятся.")) return;
    try {
      await deleteCourse(courseId);
      navigate("/teacher/courses");
    } catch (cause) {
      setCourseError(cause instanceof Error ? cause.message : "Не удалось удалить курс.");
    }
  }

  if (course === undefined) {
    return <PanelCard><p className="section-copy">Загружаем курс…</p></PanelCard>;
  }
  if (!course) {
    return (
      <PanelCard>
        <EmptyState title="Курс не найден" description="Возможно, курс удалён." />
        <Link className="ghost-button" to="/teacher/courses">К списку курсов</Link>
      </PanelCard>
    );
  }

  return (
    <div className="grid-cards">
      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Преподаватель · редактор курса</span>
            <h3 className="section-title">{course.title}</h3>
            <p className="section-copy">Настройте карту, награды и условия контрольных. Уже выданные награды хранятся в журнале со снимком сумм.</p>
          </div>
          <div className="button-row">
            <Link className="ghost-button" to="/teacher/courses">Все курсы</Link>
            <button type="button" className="ghost-button" onClick={() => void handleDeleteCourse()}>Удалить курс</button>
          </div>
        </div>

        {!rewardConfig ? <p className="section-copy">Загружаем настройки…</p> : (
          <>
            <div className="field-grid">
              <div className="field">
                <label htmlFor="course-title">Название курса</label>
                <input id="course-title" className="input" value={title} onChange={(event) => setTitle(event.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="course-description">Описание</label>
                <input id="course-description" className="input" value={description} onChange={(event) => setDescription(event.target.value)} />
              </div>
            </div>
            <label className="cluster" style={{ margin: "10px 0" }}>
              <input type="checkbox" checked={isActive} onChange={(event) => setIsActive(event.target.checked)} />
              <span>Курс активен и доступен для назначения</span>
            </label>

            <div className="divider" />
            <h4 className="section-title">Экономика курса</h4>
            <p className="section-copy">
              Числа не зашиты в логику: укажите монеты и XP для уровней «Меньше», «Достаточно», «Больше». Уровень персонажа растёт по формуле 100 × n суммарного XP.
            </p>
            <div className="reward-config-grid">
              {REWARD_GROUPS.map((group) => (
                <div key={group.key} className="reward-config-card">
                  <h4>{group.label}</h4>
                  {TIERS.map((tier) => (
                    <div key={tier} className="reward-config-row">
                      <span>{TIER_LABELS[tier]}</span>
                      <label>
                        <span className="sr-only">{`${group.label}, ${TIER_LABELS[tier]}, монеты`}</span>
                        <input
                          type="number"
                          className="input"
                          min={0}
                          step={1}
                          value={rewardConfig[group.key][tier]}
                          onChange={(event) => updateTierField(group.key, "coins", tier, event.target.value)}
                        />
                        <span className="section-copy">монет</span>
                      </label>
                      <label>
                        <span className="sr-only">{`${group.label}, ${TIER_LABELS[tier]}, XP`}</span>
                        <input
                          type="number"
                          className="input"
                          min={0}
                          step={1}
                          value={rewardConfig.xp[group.key][tier]}
                          onChange={(event) => updateTierField(group.key, "xp", tier, event.target.value)}
                        />
                        <span className="section-copy">XP</span>
                      </label>
                    </div>
                  ))}
                </div>
              ))}
            </div>
            {courseError ? <p className="error-text" role="alert">{courseError}</p> : null}
            {courseMessage ? <p className="notice" role="status">{courseMessage}</p> : null}
            <button type="button" className="button" disabled={busy} onClick={() => void handleSaveCourse()}>
              {busy ? "Сохраняем…" : "Сохранить настройки курса"}
            </button>
          </>
        )}
      </PanelCard>

      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Назначение ученикам</span>
            <h3 className="section-title">Кому назначен этот курс</h3>
            <p className="section-copy">Назначение не удаляет награды и прогресс по другим курсам.</p>
          </div>
        </div>
        {activeProfiles === undefined ? (
          <p className="section-copy">Загружаем учеников…</p>
        ) : activeProfiles.length === 0 ? (
          <EmptyState title="Нет активных учеников" description="Добавьте ученика в разделе «Ученики»." />
        ) : (
          <div className="stack-list">
            {activeProfiles.map(({ profile, course: assignedCourse }) => {
              const assignedHere = profile.currentCourseId === course.id;
              return (
                <div key={profile.id} className="list-row">
                  <div>
                    <h4 className="list-title">{profile.displayName}</h4>
                    <p className="section-copy">
                      Текущий курс: {assignedCourse?.title ?? "не назначен"} · уровень {profile.level}
                    </p>
                  </div>
                  <button
                    type="button"
                    className={assignedHere ? "ghost-button" : "button"}
                    disabled={assignedHere || busy}
                    onClick={() => {
                      setBusy(true);
                      setCourseError("");
                      void assignCourse(profile.studentId, course.id)
                        .then(() => setCourseMessage(`Курс назначен ученику ${profile.displayName}.`))
                        .catch((cause) => setCourseError(cause instanceof Error ? cause.message : "Не удалось назначить курс."))
                        .finally(() => setBusy(false));
                    }}
                  >
                    {assignedHere ? "Курс назначен" : "Назначить курс"}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </PanelCard>

      <PanelCard>
        <div className="section-header">
          <div>
            <span className="eyebrow">Карта курса</span>
            <h3 className="section-title">Узлы курса</h3>
            <p className="section-copy">
              Ровно один стартовый узел, без циклов, с уникальными позициями. Босс требует завершённых предыдущих узлов и результата преподавателя.
            </p>
          </div>
          <button type="button" className="button" onClick={startNewNode} disabled={!rewardConfig || busy}>Добавить узел</button>
        </div>
        {nodeError ? <p className="error-text" role="alert">{nodeError}</p> : null}
        {nodeMessage ? <p className="notice" role="status">{nodeMessage}</p> : null}
        {!validation.valid ? (
          <div className="banner banner-warning" role="alert">
            <div>
              <strong>Граф курса требует внимания</strong>
              <ul className="plain-list">
                {validation.errors.map((error) => <li key={error}>{error}</li>)}
              </ul>
            </div>
          </div>
        ) : null}
        {sortedNodes.length === 0 ? (
          <EmptyState title="В курсе пока нет узлов" description="Нажмите «Добавить узел», чтобы создать первый шаг курса." />
        ) : (
          <div className="stack-list">
            {sortedNodes.map((node) => (
              <div key={node.id} className="list-row">
                <div>
                  <div className="cluster">
                    <h4 className="list-title">{node.position}. {node.title}</h4>
                    <span className="tag">{KIND_LABEL[node.kind]}</span>
                    <span className="tag">Уровень ≥ {node.requiredLevel}</span>
                    {node.kind === "boss" ? (
                      <span className="tag warning">
                        Попыток: {node.bossConfig?.attemptsAllowed ?? "без лимита"}
                      </span>
                    ) : null}
                  </div>
                  <p className="section-copy">{node.description || "Без описания"}</p>
                  <p className="section-copy">
                    Предыдущие: {node.prerequisiteNodeIds.length
                      ? node.prerequisiteNodeIds.map((id) => sortedNodes.find((n) => n.id === id)?.title ?? "?").join(", ")
                      : "нет"}
                  </p>
                </div>
                <div className="button-row">
                  <button type="button" className="ghost-button" onClick={() => { setNodeError(""); setNodeMessage(""); setNodeDraft(nodeToDraft(node)); }}>
                    Редактировать
                  </button>
                  <button type="button" className="ghost-button" onClick={() => void handleDeleteNode(node.id)}>
                    Удалить
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </PanelCard>

      {nodeDraft && rewardConfig ? (
        <PanelCard>
          <div className="section-header">
            <div>
              <span className="eyebrow">{nodeDraft.id ? "Редактирование узла" : "Новый узел"}</span>
              <h3 className="section-title">{nodeDraft.title || "Название узла"}</h3>
            </div>
            <button type="button" className="ghost-button" onClick={() => setNodeDraft(null)}>Закрыть форму</button>
          </div>
          <div className="field-grid">
            <div className="field">
              <label htmlFor="node-title">Название</label>
              <input id="node-title" className="input" value={nodeDraft.title} onChange={(event) => setNodeDraft({ ...nodeDraft, title: event.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="node-kind">Тип узла</label>
              <select id="node-kind" className="select" value={nodeDraft.kind} onChange={(event) => setNodeDraft({ ...nodeDraft, kind: event.target.value as CourseNodeKind })}>
                {Object.entries(KIND_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="node-position">Позиция (уникальная)</label>
              <input id="node-position" type="number" className="input" min={1} step={1} value={nodeDraft.position} onChange={(event) => setNodeDraft({ ...nodeDraft, position: Number(event.target.value) })} />
            </div>
            <div className="field">
              <label htmlFor="node-level">Требуемый уровень</label>
              <input id="node-level" type="number" className="input" min={1} step={1} value={nodeDraft.requiredLevel} onChange={(event) => setNodeDraft({ ...nodeDraft, requiredLevel: Number(event.target.value) })} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="node-description">Описание</label>
            <textarea id="node-description" className="textarea" value={nodeDraft.description} onChange={(event) => setNodeDraft({ ...nodeDraft, description: event.target.value })} />
          </div>
          <div className="field">
            <span>Предыдущие узлы (prerequisites)</span>
            {sortedNodes.filter((node) => node.id !== nodeDraft.id).length === 0 ? (
              <p className="section-copy">Других узлов пока нет — этот узел может быть стартовым.</p>
            ) : (
              <div className="cluster">
                {sortedNodes.filter((node) => node.id !== nodeDraft.id).map((node) => (
                  <label key={node.id} className="cluster">
                    <input
                      type="checkbox"
                      checked={nodeDraft.prerequisiteNodeIds.includes(node.id)}
                      onChange={(event) => {
                        const next = event.target.checked
                          ? [...nodeDraft.prerequisiteNodeIds, node.id]
                          : nodeDraft.prerequisiteNodeIds.filter((id) => id !== node.id);
                        setNodeDraft({ ...nodeDraft, prerequisiteNodeIds: next });
                      }}
                    />
                    <span>{node.position}. {node.title}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {nodeDraft.kind === "boss" ? (
            <div className="boss-config-editor">
              <div className="divider" />
              <h4 className="section-title">Условия контрольной</h4>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="node-attempts">Лимит попыток (пусто — без лимита)</label>
                  <input id="node-attempts" type="number" className="input" min={1} step={1} value={nodeDraft.attemptsAllowed} onChange={(event) => setNodeDraft({ ...nodeDraft, attemptsAllowed: event.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="node-topics">Темы контрольной (по одной в строке)</label>
                  <textarea id="node-topics" className="textarea" value={nodeDraft.topics} onChange={(event) => setNodeDraft({ ...nodeDraft, topics: event.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="node-requirements">Минимальные требования (по одной в строке)</label>
                  <textarea id="node-requirements" className="textarea" value={nodeDraft.requirements} onChange={(event) => setNodeDraft({ ...nodeDraft, requirements: event.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="node-preparation">Рекомендуемая подготовка (по одной в строке)</label>
                  <textarea id="node-preparation" className="textarea" value={nodeDraft.preparation} onChange={(event) => setNodeDraft({ ...nodeDraft, preparation: event.target.value })} />
                </div>
              </div>
              <div className="reward-config-grid">
                {(["coins", "xp"] as const).map((mode) => (
                  <div key={mode} className="reward-config-card">
                    <h4>{mode === "coins" ? "Монеты за босса" : "XP за босса"}</h4>
                    {TIERS.map((tier) => (
                      <div key={tier} className="reward-config-row">
                        <span>{TIER_LABELS[tier]}</span>
                        <label>
                          <span className="sr-only">{`${mode === "coins" ? "Монеты" : "XP"} за босса, ${TIER_LABELS[tier]}`}</span>
                          <input
                            type="number"
                            className="input"
                            min={0}
                            step={1}
                            value={mode === "coins" ? nodeDraft.reward[tier] : nodeDraft.xp[tier]}
                            onChange={(event) => {
                              const amount = event.target.value === "" ? 0 : Number(event.target.value);
                              if (mode === "coins") setNodeDraft({ ...nodeDraft, reward: { ...nodeDraft.reward, [tier]: amount } });
                              else setNodeDraft({ ...nodeDraft, xp: { ...nodeDraft.xp, [tier]: amount } });
                            }}
                          />
                        </label>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {nodeError ? <p className="error-text" role="alert">{nodeError}</p> : null}
          <div className="button-row">
            <button type="button" className="ghost-button" onClick={() => setNodeDraft(null)}>Отмена</button>
            <button type="button" className="button" disabled={busy || !nodeDraft.title.trim()} onClick={() => void handleSaveNode()}>
              {busy ? "Сохраняем…" : nodeDraft.id ? "Сохранить узел" : "Добавить узел"}
            </button>
          </div>
        </PanelCard>
      ) : null}
    </div>
  );
}
