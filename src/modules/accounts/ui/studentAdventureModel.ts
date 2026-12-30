import type { CloudCourseNode, CloudNodeStatus, CloudStudentCourseView } from "../api/client";

export type AdventurePoint = { node: CloudCourseNode; x: number; y: number; status: CloudNodeStatus };
export type AdventureMap = { points: AdventurePoint[]; width: number; height: number; focusId: string | null };

export function buildAdventureMap(view: CloudStudentCourseView, requestedId?: string | null): AdventureMap {
  const nodes = [...view.nodes].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const points = nodes.map((node, index) => {
    const row = Math.floor(index / 5);
    const column = index % 5;
    return {
      node,
      status: node.status ?? "locked",
      x: 130 + (row % 2 ? 4 - column : column) * 195,
      y: 170 + row * 210 + (column % 2) * 30,
    };
  });
  const requested = points.find((point) => point.node.id === requestedId && point.status !== "locked");
  const focus = requested ?? points.find((point) => point.status === "in_progress")
    ?? points.find((point) => point.status === "available")
    ?? [...points].reverse().find((point) => point.status === "completed")
    ?? points[0];
  return { points, width: 1040, height: Math.max(570, Math.ceil(points.length / 5) * 210 + 190), focusId: focus?.node.id ?? null };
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
