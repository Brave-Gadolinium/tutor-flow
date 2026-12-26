import { describe, expect, it } from "vitest";
import { assertRestoreConfirmed } from "../../backend/src/ops/recovery";

describe("recovery safety", () => {
  it("requires an explicit confirmation before restore", () => {
    expect(() => assertRestoreConfirmed({})).toThrow("CONFIRM_RESTORE");
    expect(() => assertRestoreConfirmed({ CONFIRM_RESTORE: "NO" })).toThrow("CONFIRM_RESTORE");
    expect(() => assertRestoreConfirmed({ CONFIRM_RESTORE: "YES" })).not.toThrow();
  });
});
