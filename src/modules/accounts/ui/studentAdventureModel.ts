import type { CloudCourseNode, CloudNodeStatus, CloudStudentCourseView } from "../api/client";

export type AdventurePoint = { node: CloudCourseNode; x: number; y: number; status: CloudNodeStatus };
export type AdventureMap = { points: AdventurePoint[]; width: number; height: number; focusId: string | null };

/** Сетка архипелага: шесть стоянок в ряду, дальше маршрут продолжается змейкой. */
export const ADVENTURE_COLUMNS = 6;
export const ADVENTURE_BASE_ROWS = 4;
const CELL_X = 188;
const CELL_Y = 150;
const ORIGIN_X = 100;
const ORIGIN_Y = 150;
export const ADVENTURE_MAP_WIDTH = 1140;
export const ADVENTURE_MIN_HEIGHT = 740;

function fmix(h: number): number {
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  return (h ^ h >>> 16) >>> 0;
}

function hashAdventure(id: string): number {
  let h = 2166136261;
  const text = "s4550" + id;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return fmix(h);
}

/** Оставляем стабильный слот для внешних потребителей старого API. */
export function adventureSlot(id: string): number {
  return hashAdventure(id) % (ADVENTURE_COLUMNS * ADVENTURE_BASE_ROWS);
}

export function buildAdventureMap(view: CloudStudentCourseView, requestedId?: string | null): AdventureMap {
  const nodes = [...view.nodes].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  // Порядок курса читается слева направо, а каждый второй ряд разворачивается.
  // Так карта остаётся стабильной для текущего курса и сразу объясняет, куда идти дальше.
  const points: AdventurePoint[] = nodes.map((node, index) => {
    const row = Math.floor(index / ADVENTURE_COLUMNS);
    const sequenceColumn = index % ADVENTURE_COLUMNS;
    const column = row % 2 === 0 ? sequenceColumn : ADVENTURE_COLUMNS - 1 - sequenceColumn;
    return {
    node,
    status: node.status ?? "locked",
      x: ORIGIN_X + column * CELL_X,
      y: ORIGIN_Y + row * CELL_Y + (column % 2) * 24,
    };
  });
  const requested = points.find((point) => point.node.id === requestedId && point.status !== "locked");
  const focus = requested ?? points.find((point) => point.status === "in_progress")
    ?? points.find((point) => point.status === "available")
    ?? [...points].reverse().find((point) => point.status === "completed")
    ?? points[0];
  const maxY = points.reduce((max, point) => Math.max(max, point.y), 0);
  return { points, width: ADVENTURE_MAP_WIDTH, height: Math.max(ADVENTURE_MIN_HEIGHT, maxY + 180), focusId: focus?.node.id ?? null };
}

export function getNodeRequirement(node: CloudCourseNode, nodes: CloudCourseNode[], level: number): string {
  const missing = node.prerequisiteNodeIds
    .map((id) => nodes.find((candidate) => candidate.id === id))
    .filter((candidate): candidate is CloudCourseNode => !!candidate && candidate.status !== "completed")
    .map((candidate) => candidate.title);
  const needs: string[] = [];
  if (missing.length) needs.push(`Сначала пройди: ${missing.join(", ")}.`);
  if (node.requiredLevel > level) needs.push(`Нужен уровень ${node.requiredLevel}.`);
  if (node.theory?.gatingActive && !node.theory.testPassed) needs.push("Нужно пройти обязательный мини-тест.");
  return needs.join(" ") || "Условие открытия уточняется. Обнови курс.";
}
