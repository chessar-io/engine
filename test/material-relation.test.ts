import { describe, expect, it } from "vitest";
import { materialRelation, recruitsOnCapture } from "../src/index.js";

describe("material relation", () => {
  it("higher / equal / lower against my material", () => {
    expect(materialRelation(39, 42)).toBe("higher");
    expect(materialRelation(39, 39)).toBe("equal");
    expect(materialRelation(39, 3)).toBe("lower");
  });

  it("kings-only armies are equal at 0", () => {
    expect(materialRelation(0, 0)).toBe("equal");
    expect(materialRelation(0, 1)).toBe("higher");
    expect(materialRelation(1, 0)).toBe("lower");
  });

  it("recruit gate: equal and higher recruit, lower does not", () => {
    expect(recruitsOnCapture(10, 11)).toBe(true);
    expect(recruitsOnCapture(10, 10)).toBe(true);
    expect(recruitsOnCapture(10, 9)).toBe(false);
  });

  it("relation and recruit gate agree", () => {
    for (const [mine, theirs] of [[5, 9], [5, 5], [9, 5], [0, 0]] as const) {
      expect(recruitsOnCapture(mine, theirs)).toBe(materialRelation(mine, theirs) !== "lower");
    }
  });
});
