import { describe, expect, it } from "vitest";
import { assertValidRewardAmount, normalizeIdempotencyKey } from "../../backend/src/domain/rewards";

describe("reliable reward mutations", () => {
  it("requires a bounded idempotency key", () => {
    expect(normalizeIdempotencyKey(" lesson-complete-1 ")).toBe("lesson-complete-1");
    expect(() => normalizeIdempotencyKey("")).toThrow("idempotency");
    expect(() => normalizeIdempotencyKey("x".repeat(129))).toThrow("idempotency");
  });

  it("rejects zero and negative rewards before opening a transaction", () => {
    expect(() => assertValidRewardAmount(10)).not.toThrow();
    expect(() => assertValidRewardAmount(0)).toThrow("positive");
    expect(() => assertValidRewardAmount(-5)).toThrow("positive");
  });
});
