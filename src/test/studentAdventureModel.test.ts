import { describe, expect, it } from "vitest";
import { buildAdventureMap, getNodeRequirement } from "../modules/accounts/ui/studentAdventureModel";
import type { CloudCourseNode, CloudNodeStatus, CloudStudentCourseView } from "../modules/accounts/api/client";

const node = (id: string, position: number, status: CloudNodeStatus, prerequisiteNodeIds: string[] = []): CloudCourseNode => ({
  id, courseId: "course", title: `Тема ${id}`, description: "", kind: "lesson", position,
  prerequisiteNodeIds, requiredLevel: 1, revision: 1, status,
});
const view = (nodes: CloudCourseNode[]): CloudStudentCourseView => ({
  course: { id: "course", title: "Курс", description: "", isActive: true, revision: 1, createdAt: "", updatedAt: "", rewardConfig: {} as CloudStudentCourseView["course"]["rewardConfig"] },
  nodes, level: 1, completedCount: nodes.filter((item) => item.status === "completed").length, total: nodes.length,
});

describe("student adventure map", () => {
  it("keeps an empty assigned course distinct from a missing course", () => {
    expect(buildAdventureMap(view([]))).toMatchObject({ points: [], focusId: null, height: 570 });
  });
  it("uses stable position and id order and honours a valid direct link", () => {
    const map = buildAdventureMap(view([node("c", 2, "in_progress"), node("b", 1, "available"), node("a", 1, "available")]), "b");
    expect(map.points.map((point) => point.node.id)).toEqual(["a", "b", "c"]);
    expect(map.focusId).toBe("b");
    expect(map.points[0].x).toBe(130);
  });
  it("does not focus a locked or foreign node from a link", () => {
    const data = view([node("locked", 1, "locked"), node("open", 2, "available")]);
    expect(buildAdventureMap(data, "locked").focusId).toBe("open");
    expect(buildAdventureMap(data, "foreign").focusId).toBe("open");
  });
  it("places 30 nodes without losing an id or introducing fake nodes", () => {
    const nodes = Array.from({ length: 30 }, (_, index) => node(`n${index}`, index, index < 3 ? "completed" : "locked"));
    const map = buildAdventureMap(view(nodes));
    expect(map.points).toHaveLength(30);
    expect(new Set(map.points.map((point) => `${point.x},${point.y}`)).size).toBe(30);
    expect(map.height).toBeGreaterThan(1000);
    expect(map.focusId).toBe("n2");
  });
  it("shows only known prerequisites and level requirements", () => {
    const locked = { ...node("locked", 3, "locked", ["first", "missing"]), requiredLevel: 4 };
    const message = getNodeRequirement(locked, [node("first", 1, "available"), locked], 1);
    expect(message).toContain("Тема first");
    expect(message).toContain("уровень 4");
    expect(message).not.toContain("missing");
  });
});
