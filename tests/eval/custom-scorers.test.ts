import { describe, expect, it } from "vitest";
import {
  findCustomScorer,
  resolveScorerConfig,
  type EvalCustomScorerDescriptor,
  type EvalScorerParameter,
} from "../../src/eval/index.js";

const PARAMETERS: readonly EvalScorerParameter[] = [
  { key: "maxTasks", type: "number", label: "Max tasks", default: 6, min: 1, max: 20, integer: true },
  { key: "checkTags", type: "boolean", label: "Check tags", default: true },
  { key: "prefix", type: "string", label: "Prefix", default: "", maxLength: 5 },
  { key: "urgent", type: "enum", label: "Urgent", default: "p0", options: [{ value: "p0" }, { value: "p1" }] },
  { key: "words", type: "string_list", label: "Words", default: ["stuff"], maxItems: 2 },
];
const DEFAULTS = { maxTasks: 6, checkTags: true, prefix: "", urgent: "p0", words: ["stuff"] };

describe("resolveScorerConfig", () => {
  it("fills every default and ignores unknown keys", () => {
    expect(resolveScorerConfig(PARAMETERS, { customId: "x", legacy: 1 })).toEqual({ values: DEFAULTS, issues: [] });
  });

  it("keeps valid overrides", () => {
    const config = { maxTasks: 3, checkTags: false, prefix: "Do", urgent: "p1", words: ["a", "b"] };
    expect(resolveScorerConfig(PARAMETERS, config)).toEqual({ values: config, issues: [] });
  });

  it.each([
    ["maxTasks", "5", "Must be a number."],
    ["maxTasks", Number.NaN, "Must be a number."],
    ["maxTasks", null, "Must be a number."],
    ["maxTasks", 1.5, "Must be a whole number."],
    ["maxTasks", 0, "Must be at least 1."],
    ["maxTasks", 21, "Must be at most 20."],
    ["checkTags", "true", "Must be true or false."],
    ["prefix", 4, "Must be text."],
    ["prefix", "toolong", "Must be at most 5 characters."],
    ["urgent", "p9", "Must be one of: p0, p1."],
    ["words", "a", "Must be a list of text items."],
    ["words", ["a", 1], "Must be a list of text items."],
    ["words", ["a", "b", "c"], "Must have at most 2 items."],
    ["words", ["a".repeat(201)], "Each item must be at most 200 characters."],
  ])("rejects %s = %j without coercion and falls back to the default", (key, value, message) => {
    const result = resolveScorerConfig(PARAMETERS, { [key]: value });
    expect(result.issues).toEqual([{ key, message }]);
    expect(result.values).toEqual(DEFAULTS);
  });

  it("applies the built-in caps", () => {
    const text: EvalScorerParameter[] = [{ key: "t", type: "string", label: "T", default: "", maxLength: 9_999 }];
    const list: EvalScorerParameter[] = [{ key: "l", type: "string_list", label: "L", default: [] }];
    expect(resolveScorerConfig(text, { t: "a".repeat(2_001) }).issues).toHaveLength(1);
    expect(resolveScorerConfig(list, { l: Array.from({ length: 101 }, () => "a") }).issues).toHaveLength(1);
  });

  it("reads own properties only and copies lists", () => {
    const inherited = Object.create({ maxTasks: 2 }) as Record<string, unknown>;
    expect(resolveScorerConfig(PARAMETERS, inherited).values.maxTasks).toBe(6);
    expect(resolveScorerConfig(PARAMETERS, {}).values.words).not.toBe(PARAMETERS[4]!.default);
  });
});

describe("findCustomScorer", () => {
  const make = (id: string): EvalCustomScorerDescriptor => ({ id, name: id, rules: [], parameters: [] });
  const descriptors = [make("alpha"), make("beta"), make("json_schema")];

  it("matches custom specs by id, then customId, never by kind", () => {
    expect(findCustomScorer({ id: "alpha", kind: "custom", config: { customId: "beta" } }, descriptors))
      .toMatchObject({ via: "id", descriptor: { id: "alpha" } });
    expect(findCustomScorer({ id: "x", kind: "custom", config: { customId: "beta" } }, descriptors))
      .toMatchObject({ via: "customId", descriptor: { id: "beta" } });
    expect(findCustomScorer({ id: "x", kind: "custom", config: {} }, [make("custom")])).toBeUndefined();
  });

  it("matches built-in kinds by id, then kind, never by customId", () => {
    expect(findCustomScorer({ id: "alpha", kind: "json_schema", config: {} }, descriptors)).toMatchObject({ via: "id" });
    expect(findCustomScorer({ id: "x", kind: "json_schema", config: {} }, descriptors)).toMatchObject({ via: "kind" });
    expect(findCustomScorer({ id: "x", kind: "regex", config: { customId: "beta" } }, descriptors)).toBeUndefined();
  });
});
