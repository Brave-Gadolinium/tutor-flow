import {
  type CourseNode,
  type CourseNodeStatus,
  type StudentNodeProgress,
  type StudentProfile,
} from "../../entities/learning/model";
import { db } from "../db/appDb";

export const XP_LEVEL_STEP = 100;

/** Суммарный XP, необходимый для достижения уровня `level` (уровень 1 — 0 XP). */
export function xpForLevel(level: number): number {
  const n = Math.max(1, Math.floor(level));
  return (XP_LEVEL_STEP * (n - 1) * n) / 2;
}

/** Уровень по суммарному XP. Формула: переход с уровня n стоит 100 * n XP. */
export function levelForXp(totalXp: number): number {
  const xp = Math.max(0, Math.floor(totalXp));
  let level = 1;
  while (xp >= xpForLevel(level + 1)) level += 1;
  return level;
}

export function xpProgress(totalXp: number) {
  const xp = Math.max(0, Math.floor(totalXp));
  const level = levelForXp(xp);
  const start = xpForLevel(level);
  const next = xpForLevel(level + 1);
  return {
    level,
    xp,
    xpIntoLevel: xp - start,
    xpForNextLevel: next - start,
    xpToNextLevel: Math.max(0, next - xp),
  };
}

export interface CourseGraphValidation {
  valid: boolean;
  errors: string[];
  startNodeIds: string[];
  order: string[];
}

/** Проверка графа курса: старт, ссылки, позиции, циклы. */
export function validateCourseGraph(nodes: CourseNode[]): CourseGraphValidation {
  const errors: string[] = [];
  const byId = new Map<string, CourseNode>();
  for (const node of nodes) {
    if (byId.has(node.id)) errors.push(`Узел «${node.title}» встречается дважды.`);
    byId.set(node.id, node);
  }
  const positions = new Map<number, string>();
  for (const node of nodes) {
    if (positions.has(node.position)) {
      errors.push(`Позиция ${node.position} используется двумя узлами: «${positions.get(node.position)}» и «${node.title}».`);
    } else {
      positions.set(node.position, node.title);
    }
    for (const prerequisite of node.prerequisiteNodeIds) {
      if (prerequisite === node.id) errors.push(`Узел «${node.title}» не может зависеть от себя.`);
      else if (!byId.has(prerequisite)) {
        errors.push(`У узла «${node.title}» указан несуществующий предшественник.`);
      }
    }
  }
  const starts = nodes.filter((node) => node.prerequisiteNodeIds.length === 0);
  if (nodes.length === 0) errors.push("В курсе пока нет узлов.");
  else if (starts.length !== 1) {
    errors.push(`Стартовый узел должен быть ровно один (сейчас ${starts.length}).`);
  }

  // Поиск цикла (DFS по prereq -> node).
  const state = new Map<string, 0 | 1 | 2>();
  const order: string[] = [];
  const visit = (id: string): void => {
    const current = state.get(id) ?? 0;
    if (current === 1) {
      errors.push(`Обнаружен цикл зависимостей около узла «${byId.get(id)?.title ?? id}».`);
      return;
    }
    if (current === 2) return;
    state.set(id, 1);
    const node = byId.get(id);
    for (const prerequisite of node?.prerequisiteNodeIds ?? []) {
      if (byId.has(prerequisite)) visit(prerequisite);
    }
    state.set(id, 2);
    order.push(id);
  };
  for (const node of [...nodes].sort((a, b) => a.position - b.position)) visit(node.id);

  return { valid: errors.length === 0, errors, startNodeIds: starts.map((node) => node.id), order };
}

export function getTopologicalOrder(nodes: CourseNode[]): CourseNode[] {
  const ids = new Set(validateCourseGraph(nodes).order);
  return nodes.filter((node) => ids.has(node.id)).sort((a, b) => a.position - b.position);
}

/** Статусы узлов для конкретного ученика (чистая функция для UI и тестов). */
export function computeNodeStatuses(
  nodes: CourseNode[],
  progressByNodeId: Map<string, StudentNodeProgress>,
  level: number,
): Map<string, CourseNodeStatus> {
  const completed = new Set(
    [...progressByNodeId.values()].filter((progress) => progress.status === "completed").map((p) => p.nodeId),
  );
  const result = new Map<string, CourseNodeStatus>();
  for (const node of nodes) {
    const progress = progressByNodeId.get(node.id);
    if (completed.has(node.id)) {
      result.set(node.id, "completed");
      continue;
    }
    const prerequisitesSatisfied = node.prerequisiteNodeIds.every((id) => completed.has(id));
    const levelSatisfied = level >= node.requiredLevel;
    if (prerequisitesSatisfied && levelSatisfied) {
      result.set(node.id, progress?.status === "in_progress" ? "in_progress" : "available");
    } else {
      result.set(node.id, "locked");
    }
  }
  return result;
}

export function getAvailableNodes(
  nodes: CourseNode[],
  progressByNodeId: Map<string, StudentNodeProgress>,
  level: number,
): CourseNode[] {
  const statuses = computeNodeStatuses(nodes, progressByNodeId, level);
  return nodes
    .filter((node) => {
      const status = statuses.get(node.id);
      return status === "available" || status === "in_progress";
    })
    .sort((a, b) => a.position - b.position);
}

async function getProfileByStudentId(studentId: string): Promise<StudentProfile | undefined> {
  const direct = await db.studentProfiles.get(`profile_${studentId}`);
  if (direct) return direct;
  return db.studentProfiles.where("studentId").equals(studentId).first();
}

export interface StudentProgressSnapshot {
  profile: StudentProfile;
  nodes: CourseNode[];
  progress: StudentNodeProgress[];
  statuses: Record<string, CourseNodeStatus>;
  currentProgress: StudentNodeProgress | null;
}

/**
 * Пересчитывает статусы узлов текущего курса: completed/in_progress сохраняются,
 * заблокированные/доступные вычисляются из prerequisites и requiredLevel.
 */
export async function recalculateStudentProgress(
  studentId: string,
): Promise<StudentProgressSnapshot | null> {
  return db.transaction(
    "rw",
    [db.studentProfiles, db.courseNodes, db.studentNodeProgress],
    async () => {
      const profile = await getProfileByStudentId(studentId);
      if (!profile) return null;
      if (!profile.currentCourseId) {
        return { profile, nodes: [], progress: [], statuses: {}, currentProgress: null };
      }
      const nodes = await db.courseNodes
        .where("courseId")
        .equals(profile.currentCourseId)
        .toArray();
      const nodeIds = new Set(nodes.map((node) => node.id));
      const allProgress = await db.studentNodeProgress
        .where("studentId")
        .equals(studentId)
        .toArray();
      const progressByNodeId = new Map(
        allProgress.filter((p) => nodeIds.has(p.nodeId)).map((p) => [p.nodeId, p] as const),
      );
      const statuses = computeNodeStatuses(nodes, progressByNodeId, profile.level);
      const now = new Date().toISOString();
      const toWrite: StudentNodeProgress[] = [];
      for (const node of nodes) {
        const status = statuses.get(node.id) ?? "locked";
        const existing = progressByNodeId.get(node.id);
        if (!existing) {
          toWrite.push({
            id: `progress_${studentId}_${node.id}`,
            studentId,
            nodeId: node.id,
            status,
            startedAt: null,
            completedAt: null,
            attempts: 0,
            updatedAt: now,
          });
        } else if (existing.status !== status) {
          toWrite.push({ ...existing, status, updatedAt: now });
        }
      }
      if (toWrite.length > 0) await db.studentNodeProgress.bulkPut(toWrite);
      const merged = new Map(progressByNodeId);
      for (const progress of toWrite) merged.set(progress.nodeId, progress);
      const nextNode = getAvailableNodes(nodes, merged, profile.level)[0] ?? null;
      const nextCurrentId = nextNode?.id ?? null;
      let nextProfile = profile;
      if (profile.currentNodeId !== nextCurrentId) {
        nextProfile = { ...profile, currentNodeId: nextCurrentId, updatedAt: now };
        await db.studentProfiles.put(nextProfile);
      }
      return {
        profile: nextProfile,
        nodes,
        progress: [...merged.values()],
        statuses: Object.fromEntries(statuses),
        currentProgress: nextCurrentId ? merged.get(nextCurrentId) ?? null : null,
      };
    },
  );
}

/** Назначить курс ученику (только из teacher UI). */
export async function assignCourse(studentId: string, courseId: string): Promise<void> {
  await db.transaction(
    "rw",
    [db.studentProfiles, db.courses, db.courseNodes, db.studentNodeProgress],
    async () => {
      const profile = await getProfileByStudentId(studentId);
      const course = await db.courses.get(courseId);
      if (!profile) throw new Error("Профиль ученика не найден.");
      if (!course) throw new Error("Курс не найден.");
      await db.studentProfiles.put({
        ...profile,
        currentCourseId: courseId,
        currentNodeId: null,
        updatedAt: new Date().toISOString(),
      });
    },
  );
  await recalculateStudentProgress(studentId);
}

/** Помечает связанный узел как «в процессе» при сохранении урока. Не трогает completed. */
export async function markNodeInProgress(studentId: string, nodeId: string): Promise<void> {
  const node = await db.courseNodes.get(nodeId);
  if (!node) return;
  const profile = await getProfileByStudentId(studentId);
  if (!profile) return;
  if (profile.currentCourseId !== node.courseId) {
    await db.studentProfiles.put({
      ...profile,
      currentCourseId: node.courseId,
      currentNodeId: null,
      updatedAt: new Date().toISOString(),
    });
  }
  await recalculateStudentProgress(studentId);
  const progress = await db.studentNodeProgress
    .where("studentId")
    .equals(studentId)
    .filter((p) => p.nodeId === nodeId)
    .first();
  if (!progress || progress.status === "completed" || progress.status === "locked") return;
  const now = new Date().toISOString();
  await db.studentNodeProgress.put({
    ...progress,
    status: "in_progress",
    startedAt: progress.startedAt ?? now,
    updatedAt: now,
  });
  await recalculateStudentProgress(studentId);
}

/** Завершает узел (обычный урок или успешный босс) и пересчитывает доступность следующих. */
export async function completeNodeForStudent(
  studentId: string,
  nodeId: string,
  options?: { attempts?: number },
): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction(
    "rw",
    [db.studentNodeProgress],
    async () => {
      let progress = await db.studentNodeProgress
        .where("studentId")
        .equals(studentId)
        .filter((p) => p.nodeId === nodeId)
        .first();
      if (!progress) {
        progress = {
          id: `progress_${studentId}_${nodeId}`,
          studentId,
          nodeId,
          status: "completed",
          startedAt: now,
          completedAt: now,
          attempts: options?.attempts ?? 0,
          updatedAt: now,
        };
      } else {
        progress = {
          ...progress,
          status: "completed",
          startedAt: progress.startedAt ?? now,
          completedAt: progress.completedAt ?? now,
          attempts: options?.attempts ?? progress.attempts,
          updatedAt: now,
        };
      }
      await db.studentNodeProgress.put(progress);
    },
  );
  await recalculateStudentProgress(studentId);
}

export async function getNodeProgressMap(
  studentId: string,
  courseId: string,
): Promise<Map<string, StudentNodeProgress>> {
  const nodes = await db.courseNodes.where("courseId").equals(courseId).toArray();
  const nodeIds = new Set(nodes.map((node) => node.id));
  const progress = await db.studentNodeProgress.where("studentId").equals(studentId).toArray();
  return new Map(progress.filter((p) => nodeIds.has(p.nodeId)).map((p) => [p.nodeId, p] as const));
}

export async function getCourseNodeProgress(
  studentId: string,
  courseId: string,
): Promise<{ nodes: CourseNode[]; progressByNodeId: Map<string, StudentNodeProgress> }> {
  const [nodes, progress] = await Promise.all([
    db.courseNodes.where("courseId").equals(courseId).toArray(),
    getNodeProgressMap(studentId, courseId),
  ]);
  return { nodes: nodes.sort((a, b) => a.position - b.position), progressByNodeId: progress };
}
