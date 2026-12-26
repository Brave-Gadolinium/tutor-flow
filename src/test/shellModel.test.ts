import { describe, expect, it } from "vitest";
import { resolveShellKind } from "../app/layout/shellModel";

describe("resolveShellKind", () => {
  it("keeps student routes inside the student shell", () => {
    expect(resolveShellKind("/student", "student")).toBe("student");
    expect(resolveShellKind("/student/homework", "student")).toBe("student");
    expect(resolveShellKind("/lessons", "student")).toBe("student");
  });

  it("does not let the demo role change teacher routes", () => {
    expect(resolveShellKind("/students", "student")).toBe("teacher");
    expect(resolveShellKind("/analytics", "teacher")).toBe("teacher");
  });
});
