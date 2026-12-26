import { describe, expect, it } from "vitest";
import { isStudentRoute } from "../../backend/src/api/students";

describe("API route boundaries", () => {
  it("does not let nested reward routes fall into the student handler", () => {
    expect(isStudentRoute("/api/v1/students")).toBe(true);
    expect(isStudentRoute("/api/v1/students/student-1")).toBe(true);
    expect(isStudentRoute("/api/v1/students/student-1/rewards")).toBe(false);
  });
});
