import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "../../backend/src/auth/password";
import { createSessionToken, hashSessionToken } from "../../backend/src/auth/session";
import { requireRole, type AuthUser } from "../../backend/src/auth/authorization";
import { ownershipClause } from "../../backend/src/api/students";

describe("auth security primitives", () => {
  it("verifies a password without accepting a different password", async () => {
    const stored = await hashPassword("correct horse battery staple");

    await expect(verifyPassword("correct horse battery staple", stored)).resolves.toBe(true);
    await expect(verifyPassword("wrong password", stored)).resolves.toBe(false);
  });

  it("creates opaque session tokens and hashes them deterministically", () => {
    const token = createSessionToken();

    expect(token.raw).toHaveLength(64);
    expect(token.hash).toBe(hashSessionToken(token.raw));
    expect(token.hash).not.toContain(token.raw);
  });

  it("rejects a user whose role is not allowed", () => {
    const student: AuthUser = { id: "student-1", role: "student" };

    try {
      requireRole(student, "teacher");
      throw new Error("expected role guard to reject the user");
    } catch (error) {
      expect(error).toMatchObject({ code: "FORBIDDEN" });
    }
    expect(() => requireRole(student, "student")).not.toThrow();
  });

  it("scopes teacher queries by the authenticated teacher id", () => {
    expect(ownershipClause({ id: "teacher-1", role: "teacher" }, 3)).toEqual({
      sql: " AND teacher_id = $3",
      params: ["teacher-1"],
    });
    expect(ownershipClause({ id: "admin-1", role: "admin" }, 3)).toEqual({ sql: "", params: [] });
  });
});
