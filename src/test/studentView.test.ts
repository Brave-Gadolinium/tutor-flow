import { describe, expect, it } from "vitest";
import { checkedStudentWeekDays, courseProgressPercent } from "../shared/lib/studentView";

describe("student view model", () => {
  it("calculates course progress from the actual completed module count", () => {
    expect(courseProgressPercent(0, 7)).toBe(0);
    expect(courseProgressPercent(3, 7)).toBe(43);
    expect(courseProgressPercent(7, 7)).toBe(100);
    expect(courseProgressPercent(-1, 0)).toBe(0);
  });

  it("does not mark any attendance day for an empty streak", () => {
    expect(checkedStudentWeekDays(0, new Date(2026, 4, 10))).toEqual([false, false, false, false, false, false, false]);
  });

  it("marks only the current streak ending today", () => {
    expect(checkedStudentWeekDays(2, new Date(2026, 4, 10))).toEqual([false, false, false, false, false, true, true]);
  });
});
