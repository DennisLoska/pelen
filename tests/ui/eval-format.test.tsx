import { describe, expect, it } from "vitest";
import {
  formatLatency,
  formatPercent,
  formatTimestamp,
  runLabel,
  runStatusVariant,
  shortId,
  stripSharedPrefix,
} from "../../src/ui/eval/eval-format.js";

describe("eval-format", () => {
  it("formatPercent renders one decimal and an em dash for missing values", () => {
    expect(formatPercent(0.9)).toBe("90.0%");
    expect(formatPercent(0.8549)).toBe("85.5%");
    expect(formatPercent(1)).toBe("100.0%");
    expect(formatPercent(undefined)).toBe("—");
    expect(formatPercent(Number.NaN)).toBe("—");
  });

  it("formatLatency uses ms below one second and one-decimal seconds at or above it", () => {
    expect(formatLatency(0)).toBe("0 ms");
    expect(formatLatency(345)).toBe("345 ms");
    expect(formatLatency(999.4)).toBe("999 ms");
    expect(formatLatency(999.6)).toBe("1.0 s");
    expect(formatLatency(1000)).toBe("1.0 s");
    expect(formatLatency(4100)).toBe("4.1 s");
    expect(formatLatency(12360)).toBe("12.4 s");
    expect(formatLatency(undefined)).toBe("—");
    expect(formatLatency(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatLatency(12360)).not.toMatch(/\n/);
  });

  it("runStatusVariant maps every run status to a badge variant", () => {
    expect(runStatusVariant("completed")).toBe("success");
    expect(runStatusVariant("failed")).toBe("destructive");
    expect(runStatusVariant("running")).toBe("info");
    expect(runStatusVariant("queued")).toBe("info");
    expect(runStatusVariant("cancelled")).toBe("warning");
  });

  it("shortId shortens UUID-shaped ids only", () => {
    expect(shortId("3f2b8c1e-9a4d-4e7b-8c21-5d6f7a8b9c0d")).toBe("3f2b8c1e");
    expect(shortId("3F2B8C1E-9A4D-4E7B-8C21-5D6F7A8B9C0D")).toBe("3F2B8C1E");
    expect(shortId("run-baseline-v1")).toBe("run-baseline-v1");
    expect(shortId("3f2b8c1e-9a4d")).toBe("3f2b8c1e-9a4d");
    expect(shortId("")).toBe("");
  });

  it("stripSharedPrefix strips a shared delimiter-terminated prefix of at least 6 characters", () => {
    const strip = stripSharedPrefix([
      "support-triage:refund-001",
      "support-triage:refund-002",
      "support-triage:escalation-003",
    ]);
    expect(strip("support-triage:refund-001")).toBe("refund-001");
    expect(strip("support-triage:escalation-003")).toBe("escalation-003");
    expect(strip("other-suite:case-9")).toBe("other-suite:case-9");
    expect(strip("support-triage:")).toBe("support-triage:");

    const partial = stripSharedPrefix(["support-triage:refund-001", "support-triage:refund-002"]);
    expect(partial("support-triage:refund-001")).toBe("refund-001");

    const slash = stripSharedPrefix(["datasets/support/case-1", "datasets/support/case-2"]);
    expect(slash("datasets/support/case-2")).toBe("case-2");
  });

  it("stripSharedPrefix leaves ids untouched without a qualifying shared prefix", () => {
    expect(stripSharedPrefix(["music-001", "music-002"])("music-001")).toBe("music-001");
    expect(stripSharedPrefix(["a:1", "a:2"])("a:1")).toBe("a:1");
    expect(stripSharedPrefix(["support-triage:refund-001"])("support-triage:refund-001")).toBe(
      "support-triage:refund-001",
    );
    expect(stripSharedPrefix([])("anything")).toBe("anything");
  });

  it("formatTimestamp returns a short locale string or undefined", () => {
    expect(formatTimestamp(undefined)).toBeUndefined();
    expect(formatTimestamp("")).toBeUndefined();
    expect(formatTimestamp("not-a-date")).toBeUndefined();
    const stamp = formatTimestamp("2026-12-07T12:00:12.000Z");
    expect(typeof stamp).toBe("string");
    expect(stamp).toMatch(/\d/);
    expect(stamp).not.toContain("Invalid");
  });
});

describe("runLabel", () => {
  const createdAt = "2027-01-02T01:59:00.000Z";
  const id = "8a5e07dd-8e6e-472f-a195-08dd853d175e";
  it("keeps an explicit label and otherwise names the run by date and short id", () => {
    expect(runLabel({ id, label: "Baseline", createdAt })).toBe("Baseline");
    expect(runLabel({ id, createdAt })).toBe(`${formatTimestamp(createdAt)} · 8a5e07dd`);
    expect(runLabel({ id, createdAt: "nope" })).toBe("8a5e07dd");
  });
});
