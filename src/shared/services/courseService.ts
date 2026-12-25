import {
  DEFAULT_REWARD_CONFIG,
  type BossConfig,
  type Course,
  type CourseNode,
  type CourseNodeKind,
  type CourseRewardConfig,
  type RewardTierConfig,
} from "../../entities/learning/model";
import { db } from "../db/appDb";
import { createId } from "../lib/id";
import { validateCourseGraph } from "./progressionService";

type TierConfigKey = "low" | "standard" | "high";
const TIER_KEYS: TierConfigKey[] = ["low", "standard", "high"];

function validateTierConfig(config: RewardTierConfig, label: string) {
  for (const key of TIER_KEYS) {
    const value = config?.[key];
    if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
      throw new Error(`${label}: значение «${key}» должно быть целым неотрицательным числом.`);
    }
  }
}

export function validateRewardConfig(config: CourseRewardConfig) {
  if (!config?.xp) throw new Error("Не заданы XP-награды курса.");
  for (const section of ["lesson", "homework", "boss"] as const) {
    validateTierConfig(config[section], `Награда монетами: ${section}`);
    validateTierConfig(config.xp[section], `Награда XP: ${section}`);
  }
}

export function cloneRewardConfig(config: CourseRewardConfig): CourseRewardConfig {
  return {
    lesson: { ...config.lesson },
    homework: { ...config.homework },
    boss: { ...config.boss },
    xp: {
      lesson: { ...config.xp.lesson },
      homework: { ...config.xp.homework },
      boss: { ...config.xp.boss },
    },
  };
}

export async function getCourses(): Promise<Course[]> {
  const courses = await db.courses.toArray();
  return courses.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function getCourse(courseId: string): Promise<Course | undefined> {
  return db.courses.get(courseId);
}

export async function getCourseNodes(courseId: string): Promise<CourseNode[]> {
  const nodes = await db.courseNodes.where("courseId").equals(courseId).toArray();
  return nodes.sort((a, b) => a.position - b.position);
}

export async function createCourse(input: {
  title: string;
  description?: string;
  isActive?: boolean;
  rewardConfig?: CourseRewardConfig;
}): Promise<Course> {
  const title = input.title?.trim();
  if (!title) throw new Error("Укажите название курса.");
  const rewardConfig = cloneRewardConfig(input.rewardConfig ?? DEFAULT_REWARD_CONFIG);
  validateRewardConfig(rewardConfig);
  const now = new Date().toISOString();
  const course: Course = {
    id: createId(),
    title,
    description: input.description?.trim() ?? "",
    isActive: input.isActive ?? true,
    rewardConfig,
    createdAt: now,
    updatedAt: now,
  };
  await db.courses.add(course);
  return course;
}

export async function updateCourse(
  courseId: string,
  patch: Partial<Pick<Course, "title" | "description" | "isActive" | "rewardConfig">>,
): Promise<Course> {
  return db.transaction("rw", [db.courses], async () => {
    const existing = await db.courses.get(courseId);
    if (!existing) throw new Error("Курс не найден.");
    const next: Course = {
      ...existing,
      ...patch,
      title: patch.title !== undefined ? patch.title.trim() : existing.title,
      description: patch.description !== undefined ? patch.description.trim() : existing.description,
      rewardConfig: cloneRewardConfig(patch.rewardConfig ?? existing.rewardConfig),
      updatedAt: new Date().toISOString(),
    };
    if (!next.title) throw new Error("Укажите название курса.");
    validateRewardConfig(next.rewardConfig);
    await db.courses.put(next);
    return next;
  });
}

export async function deleteCourse(courseId: string): Promise<void> {
  await db.transaction(
    "rw",
    [db.courses, db.courseNodes, db.studentProfiles, db.studentNodeProgress, db.bossAttempts],
    async () => {
      const nodes = await db.courseNodes.where("courseId").equals(courseId).toArray();
      const nodeIds = new Set(nodes.map((node) => node.id));
      const progress = await db.studentNodeProgress.toArray();
      const toDeleteProgress = progress.filter((p) => nodeIds.has(p.nodeId)).map((p) => p.id);
      const attempts = await db.bossAttempts.toArray();
      const toDeleteAttempts = attempts.filter((a) => nodeIds.has(a.nodeId)).map((a) => a.id);
      await db.studentNodeProgress.bulkDelete(toDeleteProgress);
      await db.bossAttempts.bulkDelete(toDeleteAttempts);
      await db.courseNodes.bulkDelete(nodes.map((node) => node.id));
      const profiles = await db.studentProfiles.toArray();
      const affected = profiles.filter((p) => p.currentCourseId === courseId);
      await db.studentProfiles.bulkPut(
        affected.map((p) => ({
          ...p,
          currentCourseId: null,
          currentNodeId: null,
          updatedAt: new Date().toISOString(),
        })),
      );
      await db.courses.delete(courseId);
    },
  );
}

export interface SaveCourseNodeInput {
  id?: string;
  courseId: string;
  title: string;
  description?: string;
  kind: CourseNodeKind;
  position: number;
  prerequisiteNodeIds?: string[];
  requiredLevel?: number;
  bossConfig?: BossConfig;
}

export async function saveCourseNode(input: SaveCourseNodeInput): Promise<CourseNode> {
  return db.transaction("rw", [db.courses, db.courseNodes], async () => {
    const course = await db.courses.get(input.courseId);
    if (!course) throw new Error("Курс не найден.");
    const title = input.title.trim();
    if (!title) throw new Error("Укажите название узла.");
    if (!Number.isInteger(input.position) || input.position < 1) {
      throw new Error("Позиция узла должна быть целым числом не меньше 1.");
    }
    if (!["lesson", "practice", "checkpoint", "boss"].includes(input.kind)) {
      throw new Error("Неизвестный тип узла.");
    }
    const existingNodes = await db.courseNodes.where("courseId").equals(input.courseId).toArray();
    const existing = input.id ? existingNodes.find((node) => node.id === input.id) : undefined;
    if (input.id && !existing) throw new Error("Узел не найден.");
    const requiredLevel = input.requiredLevel ?? existing?.requiredLevel ?? 1;
    if (!Number.isInteger(requiredLevel) || requiredLevel < 1) {
      throw new Error("Требуемый уровень должен быть целым числом не меньше 1.");
    }
    const node: CourseNode = {
      id: input.id ?? `node_${createId()}`,
      courseId: input.courseId,
      title,
      description: input.description?.trim() ?? "",
      kind: input.kind,
      position: input.position,
      prerequisiteNodeIds: [...new Set(input.prerequisiteNodeIds ?? [])].filter((id) => id !== input.id),
      requiredLevel,
    };
    if (input.kind === "boss") {
      const fallback = course.rewardConfig;
      const bossConfig = input.bossConfig;
      node.bossConfig = {
        attemptsAllowed:
          bossConfig?.attemptsAllowed === null || bossConfig?.attemptsAllowed === undefined
            ? null
            : bossConfig.attemptsAllowed,
        reward: { ...(bossConfig?.reward ?? fallback.boss) },
        xp: { ...(bossConfig?.xp ?? fallback.xp.boss) },
        topics: [...(bossConfig?.topics ?? [])].map((t) => t.trim()).filter(Boolean),
        requirements: [...(bossConfig?.requirements ?? [])].map((t) => t.trim()).filter(Boolean),
        preparation: [...(bossConfig?.preparation ?? [])].map((t) => t.trim()).filter(Boolean),
      };
      if (
        node.bossConfig.attemptsAllowed !== null &&
        (!Number.isInteger(node.bossConfig.attemptsAllowed) || node.bossConfig.attemptsAllowed < 1)
      ) {
        throw new Error("Лимит попыток босса должен быть положительным целым числом или пустым.");
      }
      validateTierConfig(node.bossConfig.reward, "Награда босса");
      validateTierConfig(node.bossConfig.xp, "XP босса");
    }
    const candidate = [...existingNodes.filter((n) => n.id !== node.id), node];
    const validation = validateCourseGraph(candidate);
    if (!validation.valid) throw new Error(`Граф курса некорректен: ${validation.errors.join(" ")}`);
    await db.courseNodes.put(node);
    return node;
  });
}

export async function deleteCourseNode(nodeId: string): Promise<void> {
  await db.transaction(
    "rw",
    [db.courseNodes, db.studentNodeProgress, db.bossAttempts],
    async () => {
      const node = await db.courseNodes.get(nodeId);
      if (!node) throw new Error("Узел не найден.");
      const siblings = await db.courseNodes.where("courseId").equals(node.courseId).toArray();
      const dependents = siblings.filter((n) => n.prerequisiteNodeIds.includes(nodeId));
      if (dependents.length > 0) {
        throw new Error(
          `Сначала отвяжите зависимые узлы: ${dependents.map((n) => `«${n.title}»`).join(", ")}.`,
        );
      }
      const remaining = siblings.filter((n) => n.id !== nodeId);
      if (remaining.length > 0) {
        const validation = validateCourseGraph(remaining);
        if (!validation.valid) {
          throw new Error(`После удаления граф станет некорректен: ${validation.errors.join(" ")}`);
        }
      }
      await db.courseNodes.delete(nodeId);
      const progress = await db.studentNodeProgress.toArray();
      await db.studentNodeProgress.bulkDelete(
        progress.filter((p) => p.nodeId === nodeId).map((p) => p.id),
      );
      const attempts = await db.bossAttempts.toArray();
      await db.bossAttempts.bulkDelete(attempts.filter((a) => a.nodeId === nodeId).map((a) => a.id));
    },
  );
}

const DEMO_COURSE_TITLE = "Демо-курс: первые шаги";

/** Явный demo seed: вызывается только по кнопке, не из bootstrap. Повторный вызов не дублирует курс. */
export async function seedDemoCourse(): Promise<Course> {
  const existing = (await getCourses()).find((course) => course.title === DEMO_COURSE_TITLE);
  if (existing) return existing;
  const course = await createCourse({
    title: DEMO_COURSE_TITLE,
    description:
      "Необязательный демонстрационный курс: знакомство, две ветки практики и первая контрольная-босс.",
    rewardConfig: cloneRewardConfig(DEFAULT_REWARD_CONFIG),
  });
  const base = {
    courseId: course.id,
    requiredLevel: 1,
  };
  const n1 = await saveCourseNode({
    ...base,
    title: "Старт: знакомство",
    description: "Первый урок курса. После посещения откроется практика.",
    kind: "lesson",
    position: 1,
  });
  const n2 = await saveCourseNode({
    ...base,
    title: "Практика: первые шаги",
    description: "Основная ветка упражнений.",
    kind: "practice",
    position: 2,
    prerequisiteNodeIds: [n1.id],
  });
  const n3 = await saveCourseNode({
    ...base,
    title: "Творческая мастерская",
    description: "Дополнительная ветка для закрепления.",
    kind: "practice",
    position: 3,
    prerequisiteNodeIds: [n1.id],
  });
  const n4 = await saveCourseNode({
    ...base,
    title: "Контрольная-босс: основы",
    description: "Проверяем знакомство и обе практики.",
    kind: "boss",
    position: 4,
    prerequisiteNodeIds: [n2.id, n3.id],
    bossConfig: {
      attemptsAllowed: 3,
      reward: { ...DEFAULT_REWARD_CONFIG.boss },
      xp: { ...DEFAULT_REWARD_CONFIG.xp.boss },
      topics: ["Основные понятия", "Применение на практике"],
      requirements: ["Пройдены оба практических узла", "Посещен вводный урок"],
      preparation: ["Повторить конспект первого урока", "Выполнить оба практических задания"],
    },
  });
  await saveCourseNode({
    ...base,
    title: "Новый горизонт",
    description: "Следующий урок открывается только после победы над боссом.",
    kind: "lesson",
    position: 5,
    prerequisiteNodeIds: [n4.id],
  });
  return course;
}
