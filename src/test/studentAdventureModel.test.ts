import { describe, expect, it } from "vitest";
import { ADVENTURE_MAP_WIDTH, ADVENTURE_MIN_HEIGHT, adventureSlot, buildAdventureMap, getNodeRequirement } from "../modules/accounts/ui/studentAdventureModel";
import type { CloudCourseNode, CloudNodeStatus, CloudStudentCourseView } from "../modules/accounts/api/client";

const node = (id: string, position: number, status: CloudNodeStatus, prerequisiteNodeIds: string[] = []): CloudCourseNode => ({
  id, courseId: "course", title: `Тема ${id}`, description: "", kind: "lesson", position,
  prerequisiteNodeIds, requiredLevel: 1, revision: 1, status,
});
const view = (nodes: CloudCourseNode[]): CloudStudentCourseView => ({
  course: { id: "course", title: "Курс", description: "", isActive: true, revision: 1, createdAt: "", updatedAt: "", rewardConfig: {} as CloudStudentCourseView["course"]["rewardConfig"] },
  nodes, level: 1, completedCount: nodes.filter((item) => item.status === "completed").length, total: nodes.length,
});
const coords = (nodes: CloudCourseNode[], requested?: string) => Object.fromEntries(buildAdventureMap(view(nodes), requested).points.map((point) => [point.node.id, `${point.x},${point.y}`]));
const slotOf = (x: number, y: number) => {
  const column = (x - 100) / 188;
  return ((y - 150 - (column % 2) * 24) / 150) * 6 + column;
};

describe("student adventure map", () => {
  it("keeps an empty assigned course distinct from a missing course", () => {
    expect(buildAdventureMap(view([]))).toMatchObject({ points: [], focusId: null, width: ADVENTURE_MAP_WIDTH, height: ADVENTURE_MIN_HEIGHT });
  });

  it("uses stable position and id order and honours a valid direct link", () => {
    const map = buildAdventureMap(view([node("c", 2, "in_progress"), node("b", 1, "available"), node("a", 1, "available")]), "b");
    expect(map.points.map((point) => point.node.id)).toEqual(["a", "b", "c"]);
    expect(map.focusId).toBe("b");
    expect(map.width).toBe(1140);
    for (const point of map.points) {
      expect((point.x - 100) % 188).toBe(0);
      expect(point.x).toBeGreaterThanOrEqual(100);
      expect(point.x).toBeLessThanOrEqual(1040);
      expect(slotOf(point.x, point.y)).toBeGreaterThanOrEqual(0);
    }
    expect(new Set(map.points.map((point) => `${point.x},${point.y}`)).size).toBe(3);
  });

  it("keeps coordinates when the node array order or statuses change", () => {
    const nodes = Array.from({ length: 9 }, (_, index) => node(`n${index}`, index, index === 1 ? "in_progress" : index === 0 ? "completed" : "available"));
    const original = coords(nodes);
    expect(coords(nodes)).toEqual(original);
    const reordered = [nodes[4], nodes[0], nodes[8], nodes[2], nodes[6], nodes[1], nodes[7], nodes[3], nodes[5]];
    expect(coords(reordered)).toEqual(original);
    const reStatused = nodes.map((item, index) => ({ ...item, status: ["completed", "available", "in_progress", "locked"][index % 4] as CloudNodeStatus }));
    expect(coords(reStatused)).toEqual(original);
  });

  it("does not move existing islands when a new non-colliding node is inserted first", () => {
    const nodes = Array.from({ length: 6 }, (_, index) => node(`n${index}`, index + 1, "available"));
    const before = buildAdventureMap(view(nodes));
    const usedSlots = new Set(before.points.map((point) => Math.round(slotOf(point.x, point.y))));
    let freshId = "fresh";
    for (let attempt = 0; attempt < 200; attempt++) {
      const candidate = `fresh-${attempt}`;
      if (!usedSlots.has(adventureSlot(candidate))) { freshId = candidate; break; }
    }
    expect(usedSlots.has(adventureSlot(freshId))).toBe(false);
    const after = buildAdventureMap(view([node(freshId, 0, "available"), ...nodes.map((item) => ({ ...item, position: item.position + 1 }))]));
    for (const point of before.points) {
      const moved = after.points.find((candidate) => candidate.node.id === point.node.id);
      expect(moved && { x: moved.x, y: moved.y }).toEqual({ x: point.x, y: point.y });
    }
  });

  it("does not focus a locked or foreign node from a link", () => {
    const data = view([node("locked", 1, "locked"), node("open", 2, "available")]);
    expect(buildAdventureMap(data, "locked").focusId).toBe("open");
    expect(buildAdventureMap(data, "foreign").focusId).toBe("open");
  });

  it("prefers in-progress, then available, then the last completed node", () => {
    const mixed = view([node("done", 1, "completed"), node("next", 2, "available"), node("now", 3, "in_progress"), node("done2", 4, "completed")]);
    expect(buildAdventureMap(mixed).focusId).toBe("now");
    const noProgress = view([node("done", 1, "completed"), node("next", 2, "available"), node("later", 3, "locked")]);
    expect(buildAdventureMap(noProgress).focusId).toBe("next");
    const finished = view([node("one", 1, "completed"), node("two", 2, "completed")]);
    expect(buildAdventureMap(finished).focusId).toBe("two");
    const closed = view([node("one", 1, "locked"), node("two", 2, "locked")]);
    expect(buildAdventureMap(closed).focusId).toBe("one");
  });

  it("places 40 nodes without collisions, including beyond the 24 base seats", () => {
    const nodes = Array.from({ length: 40 }, (_, index) => node(`n${index}`, index, index < 3 ? "completed" : "locked"));
    const map = buildAdventureMap(view(nodes));
    expect(map.points).toHaveLength(40);
    expect(new Set(map.points.map((point) => `${point.x},${point.y}`)).size).toBe(40);
    expect(map.points.every((point) => point.x > 0 && point.x < map.width && point.y > 0 && point.y < map.height)).toBe(true);
    expect(map.height).toBeGreaterThan(1000);
    expect(map.focusId).toBe("n2");
  });

  it("is deterministic for the same ids", () => {
    const nodes = Array.from({ length: 12 }, (_, index) => node(`stable-${index}`, index, "locked"));
    expect(coords(nodes)).toEqual(coords(nodes));
    for (let index = 0; index < 60; index++) expect(adventureSlot(`node-${index}`)).toBeGreaterThanOrEqual(0);
    for (let index = 0; index < 60; index++) expect(adventureSlot(`node-${index}`)).toBeLessThan(24);
  });

  it("shows only known prerequisites and level requirements", () => {
    const locked = { ...node("locked", 3, "locked", ["first", "missing"]), requiredLevel: 4 };
    const message = getNodeRequirement(locked, [node("first", 1, "available"), locked], 1);
    expect(message).toContain("Тема first");
    expect(message).toContain("уровень 4");
    expect(message).not.toContain("missing");
  });
});
