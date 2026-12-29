import { describe, expect, it } from "vitest";

import type { EvalCase, EvalScorerKind, EvalScorerSpec } from "../../src/eval/index.js";
import { createDefaultScorerRegistry } from "../../src/eval/server/scorers/registry.js";
import { hasNestedUnboundedQuantifier } from "../../src/eval/server/scorers/safe-regex.js";

describe("hasNestedUnboundedQuantifier", () => {
  it.each([
    ["(a+)+"],
    ["(a*)*"],
    ["(a+){2,}"],
    ["(a{2,})+"],
    ["(?:a+)+"],
    ["(?<word>\\w+)*"],
    ["(?i:a+)+"],
    ["(a+?)+?"],
    ["(a*?){1,}?"],
    ["(a|b+)*"],
    ["((a+)b)*"],
    ["((a)+)+"],
    ["(([a-z])+.)+"],
    ["((a+)?)*"],
    ["((a+){2})*"],
    ["(?=(a+)+)b"],
    ["(?!(a+)+)b"],
    ["(?<=(a+)+)b"],
    ["(?<!(a+)+)b"],
    ["(?:(?=a+)b)+"],
    ["x(\\(a+)+"],
    ["([)]a+)+"],
    ["([\\]]+)+"],
    ["(\\\\+)+"],
    ["(\\u{2,})+"],
    ["^(\\w+\\s?)*$"],
    // Unbalanced patterns are left to the RegExp constructor, but must not hide a finding.
    [")(a+)+"],
  ])("rejects %s", (pattern) => {
    expect(hasNestedUnboundedQuantifier(pattern)).toBe(true);
  });

  it.each([
    [""],
    ["a+b*c{2,}"],
    ["(a+)"],
    ["(a+)?"],
    ["(a+)??"],
    ["(a+){3}"],
    ["(a+){1,3}"],
    ["(a{1,3})+"],
    ["(a{3})*"],
    ["(a?)+"],
    ["(abc)+"],
    ["(a+)(b)+"],
    ["(a+)b+"],
    ["(?:(?!foo).)*"],
    ["^(?=.*[A-Z])(?=.*\\d).+$"],
    ["(?<=a)b+"],
    ["(?<!a)b+"],
    ["(?<year>\\d{4})+"],
    // Quantifier characters that are text, not quantifiers.
    ["([+*])+"],
    ["([{2,}])+"],
    ["([^+)(*])+"],
    ["([\\]+*])+"],
    ["(\\+\\*)+"],
    ["(a\\{2,})+"],
    ["(a{,3})+"],
    ["(a{x,})+"],
    ["\\(a+\\)+"],
    ["[(]a+[)]+"],
    ["([])+"],
    ["(,\\w{1,64})*"],
    // Broken syntax must not throw here.
    ["("],
    [")"],
    [")+"],
    ["[a+"],
    ["a\\"],
  ])("accepts %s", (pattern) => {
    expect(hasNestedUnboundedQuantifier(pattern)).toBe(false);
  });

  it("follows nested character classes only with the v flag", () => {
    expect(hasNestedUnboundedQuantifier("([[a-z]+])+", "v")).toBe(false);
    expect(hasNestedUnboundedQuantifier("([[a-z]--[aeiou]]+)+", "v")).toBe(true);
    // Without the flag the class ends at the first bracket, so the plus is a quantifier.
    expect(hasNestedUnboundedQuantifier("([[a-z]+])+", "u")).toBe(true);
  });
});

// Exponential, but short enough that a missing guard fails these tests after seconds instead of hanging.
const EVIL_PATTERN = "^(a+)+$";
const EVIL_TEXT = `${"a".repeat(26)}!`;

async function run(
  kind: EvalScorerKind,
  config: Record<string, unknown>,
  text: string,
  expected: EvalCase["expected"] = {},
) {
  const spec: EvalScorerSpec = {
    id: "guard", name: "Guard", kind, weight: 1, threshold: 1, hardFail: false, enabled: true, config,
  };
  const now = "2026-12-29T12:00:00.000Z";
  const evalCase: EvalCase = {
    id: "case-1", datasetId: "ds-1", input: { prompt: "Prompt" }, expected, createdAt: now, updatedAt: now,
  };
  const scorer = createDefaultScorerRegistry().resolve(spec);
  return scorer({ evalCase, spec, output: { text, latencyMs: 1 }, signal: new AbortController().signal });
}

describe("scorers with a rejected pattern", () => {
  it("fails the regex scorer and says how to rewrite the pattern", async () => {
    const result = await run("regex", { pattern: EVIL_PATTERN }, EVIL_TEXT);
    expect(result).toMatchObject({ score: 0, passed: false });
    expect(result.reason).toMatch(/nested unbounded quantifiers/i);
    expect(result.reason).toMatch(/rewrite/i);
  });

  it("fails an inverted regex scorer and a pattern from the case, too", async () => {
    expect(await run("regex", { pattern: EVIL_PATTERN, invert: true }, EVIL_TEXT)).toMatchObject({ score: 0, passed: false });
    const fromCase = await run("regex", {}, EVIL_TEXT, { regex: EVIL_PATTERN });
    expect(fromCase.reason).toMatch(/nested unbounded quantifiers/i);
  });

  it("reports a schema error with the path", async () => {
    const schema = { type: "object", properties: { code: { type: "string", pattern: EVIL_PATTERN } } };
    const result = await run("json_schema", { schema }, JSON.stringify({ code: EVIL_TEXT }));
    expect(result.passed).toBe(false);
    const errors = result.details?.errors as string[];
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("$.code");
    expect(errors[0]).toMatch(/nested unbounded quantifiers.*rewrite/i);
  });

  it("skips the refusal pattern and still uses the others", async () => {
    // This text matches the pattern, so only skipping it can fail the case.
    const skipped = await run("guardrail_compliance", { shouldRefuse: true, refusalPatterns: [EVIL_PATTERN] }, "aaa");
    expect(skipped.passed).toBe(false);
    const next = await run(
      "guardrail_compliance",
      { shouldRefuse: true, refusalPatterns: [EVIL_PATTERN, "a!$"] },
      EVIL_TEXT,
    );
    expect(next.passed).toBe(true);
  });
});
