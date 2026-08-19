import { describe, it, expect } from "vitest";
import { computeSectionSeverity } from "./section-severity";

describe("computeSectionSeverity", () => {
  it("assigns each section its incident type", () => {
    const result = computeSectionSeverity([
      { affectedSections: ["a", "b"], type: "panne" },
      { affectedSections: ["c"], type: "perturbation" },
    ]);
    expect(result).toEqual({ a: "panne", b: "panne", c: "perturbation" });
  });

  it("worst severity wins on overlapping sections (panne > perturbation)", () => {
    const result = computeSectionSeverity([
      { affectedSections: ["a"], type: "perturbation" },
      { affectedSections: ["a"], type: "panne" },
    ]);
    expect(result.a).toBe("panne");
  });

  it("worst severity wins regardless of entry order", () => {
    const result = computeSectionSeverity([
      { affectedSections: ["a"], type: "panne" },
      { affectedSections: ["a"], type: "perturbation" },
    ]);
    expect(result.a).toBe("panne");
  });

  it("deviation outranks perturbation but not panne", () => {
    const result = computeSectionSeverity([
      { affectedSections: ["a"], type: "perturbation" },
      { affectedSections: ["a", "b"], type: "deviation" },
      { affectedSections: ["b"], type: "panne" },
    ]);
    expect(result.a).toBe("deviation");
    expect(result.b).toBe("panne");
  });

  it("maintenance applies only where no incident covers the section", () => {
    const result = computeSectionSeverity([
      { affectedSections: ["a", "b"], type: "maintenance" },
      { affectedSections: ["b"], type: "perturbation" },
    ]);
    expect(result).toEqual({ a: "maintenance", b: "perturbation" });
  });

  it("ignores resolution-type entries (reprise)", () => {
    const result = computeSectionSeverity([
      { affectedSections: ["a"], type: "reprise" },
      { affectedSections: ["a", "b"], type: "maintenance" },
    ]);
    expect(result).toEqual({ a: "maintenance", b: "maintenance" });
  });
});
