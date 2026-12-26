import { describe, expect, it } from "vitest";
import { parsePagination } from "../../backend/src/pagination";

describe("parsePagination", () => {
  it("uses safe defaults and clamps oversized pages", () => {
    expect(parsePagination(new URLSearchParams())).toEqual({ limit: 25, offset: 0 });
    expect(parsePagination(new URLSearchParams("limit=500&offset=-4"))).toEqual({
      limit: 100,
      offset: 0,
    });
  });

  it("rejects malformed values instead of silently querying an unbounded list", () => {
    expect(() => parsePagination(new URLSearchParams("limit=abc"))).toThrow("limit");
    expect(() => parsePagination(new URLSearchParams("offset=nope"))).toThrow("offset");
  });
});
