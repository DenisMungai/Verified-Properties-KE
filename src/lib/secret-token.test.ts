import { describe, expect, it } from "vitest";
import { tokenMatches } from "./secret-token";

describe("tokenMatches", () => {
  it("accepts only the exact token", () => {
    expect(tokenMatches("a".repeat(32), "a".repeat(32))).toBe(true);
    expect(tokenMatches("a".repeat(31), "a".repeat(32))).toBe(false);
    expect(tokenMatches("", "a".repeat(32))).toBe(false);
  });
});
