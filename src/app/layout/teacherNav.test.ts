import { describe, expect, it } from "vitest";
import { getTeacherNavHint, settingsNavItem, teacherNavItems } from "./teacherNav";

describe("T04: модель навигации преподавателя", () => {
  it("подсвечивает ровно один основной раздел для вложенных маршрутов", () => {
    const activeAt = (pathname: string) =>
      teacherNavItems.filter((item) => item.isActive(pathname)).map((item) => item.to);

    expect(activeAt("/")).toEqual(["/"]);
    expect(activeAt("/calendar")).toEqual(["/calendar"]);
    expect(activeAt("/students/student-1")).toEqual(["/students"]);
    expect(activeAt("/teacher/courses/course-1")).toEqual(["/teacher/courses"]);
    expect(activeAt("/teacher/students/s1/learning")).toEqual([]);
    expect(activeAt("/unknown")).toEqual([]);
  });

  it("настройки активны только на своём маршруте", () => {
    expect(settingsNavItem.isActive("/settings")).toBe(true);
    expect(settingsNavItem.isActive("/")).toBe(false);
  });

  it("подсказка числа учеников согласована по русским формам", () => {
    const studentsItem = teacherNavItems.find((item) => item.to === "/students")!;
    expect(getTeacherNavHint(studentsItem, 0)).toBe("0 учеников");
    expect(getTeacherNavHint(studentsItem, 1)).toBe("1 ученик");
    expect(getTeacherNavHint(studentsItem, 2)).toBe("2 ученика");
    expect(getTeacherNavHint(studentsItem, 11)).toBe("11 учеников");
    expect(getTeacherNavHint(studentsItem, 21)).toBe("21 ученик");
    const calendarItem = teacherNavItems.find((item) => item.to === "/calendar")!;
    expect(getTeacherNavHint(calendarItem, 21)).toBe("уроки и серии");
  });
});
