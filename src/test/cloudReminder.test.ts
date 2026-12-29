import { describe, expect, it } from "vitest";
import { cloudReminderCandidates } from "../modules/accounts/ui/cloudReminder";
import type { CloudOccurrence } from "../modules/accounts/api/client";

const now = Date.parse("2027-03-10T09:50:00.000Z");
function lesson(id: string, minutesFromNow: number, status: CloudOccurrence["status"] = "scheduled"): CloudOccurrence {
  return {
    id, source: "series", kind: "series", title: `Занятие ${id}`, startsAt: new Date(now + minutesFromNow * 60_000).toISOString(),
    durationMin: 60, status, revision: 1, timezone: "Europe/Moscow", createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
    participants: [{ studentId: "s1", studentName: "Ученик" }],
  };
}
describe("T09 cloud reminders (open tab)", () => {
  it("includes both edges of the ten-minute reminder window and counts minutes upward", () => {
    const found = cloudReminderCandidates([lesson("ten", 10), lesson("nine", 9), lesson("nine-half", 9.5)], now, 10, new Set());
    expect(found.map((x) => [x.key, x.minutesLeft])).toEqual([["ten", 10], ["nine", 9], ["nine-half", 9.5]].map(([key, value]) => [key, Math.ceil(Number(value))]));
    expect(found[2].minutesLeft).toBe(10);
  });
  it("rejects just-outside edges, already started lessons and non-scheduled statuses", () => {
    const found = cloudReminderCandidates([
      lesson("too-early", 10.001), lesson("too-late", 8.999), lesson("started", 0), lesson("past", -1),
      lesson("cancelled", 9.5, "cancelled"), lesson("completed", 9.5, "completed"),
    ], now, 10, new Set());
    expect(found).toEqual([]);
  });
  it("returns the same stable key for a virtual series instance and suppresses repeated ticks", () => {
    const virtual = lesson("series:11111111-1111-4111-8111-111111111111:2027-03-10", 9.2);
    const first = cloudReminderCandidates([virtual], now, 10, new Set());
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ key: virtual.id, title: virtual.title, participantCount: 1, minutesLeft: 10 });
    const seen = new Set(first.map((x) => x.key));
    expect(cloudReminderCandidates([virtual], now + 10_000, 10, seen)).toEqual([]);
  });
  it("honours one-minute reminders: the last minute before the start (including its middle) belongs to the window", () => {
    expect(cloudReminderCandidates([lesson("one", 1), lesson("two", 2)], now, 1, new Set()).map((x) => x.key)).toEqual(["one"]);
    expect(cloudReminderCandidates([lesson("half", 0.5)], now, 1, new Set()).map((x) => x.key)).toEqual(["half"]);
  });
});
