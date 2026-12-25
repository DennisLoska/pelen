import {
  resolveScorerConfig,
  type EvalCustomScorerDescriptor,
  type EvalScorerCheck,
  type EvalScorerParameter,
  type EvalScorerParameterSpec,
  type EvalScorerRule,
  type EvalUsageMetrics,
} from "../../index.js";
import { assertScorerParameters, badRequest, isRecord } from "../validation.js";
import type { EvalScorerContext, EvalScorerFn } from "./types.js";

const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const RESERVED_KEYS: ReadonlySet<string> = new Set([
  "customId",
  "constructor",
  "prototype",
  "__proto__",
]);
const MAX_NAME_LENGTH = 200;
const MAX_TEXT_LENGTH = 4_000;
const MAX_SOURCE_LENGTH = 20_000;

// Symbol.for keeps descriptors readable when a bundler duplicates this module.
const BRAND = Symbol.for("@pelen/kit/custom-scorer");

type DescriptorBody = Omit<EvalCustomScorerDescriptor, "id">;
type DescriptorExample = NonNullable<DescriptorBody["example"]>;
type DescriptorSource = NonNullable<DescriptorBody["source"]>;

type ParameterValueOf<S> = S extends { type: "number" }
  ? number
  : S extends { type: "boolean" }
    ? boolean
    : S extends { type: "string_list" }
      ? readonly string[]
      : S extends { type: "enum"; options: readonly { value: infer V }[] }
        ? V
        : string;

/**
 * Config type inferred from a {@link DefinedCustomScorer} or from its declared `parameters` record.
 *
 * @typeParam T - A {@link DefinedCustomScorer} or a record of declared Scorer Parameters.
 */
export type InferScorerConfig<T> =
  T extends DefinedCustomScorer<infer P>
    ? { readonly [K in keyof P]: ParameterValueOf<P[K]> }
    : T extends Readonly<Record<string, EvalScorerParameterSpec>>
      ? { readonly [K in keyof T]: ParameterValueOf<T[K]> }
      : never;

/**
 * Outcome of one Scorer Rule: pass/fail, a `0..1` score with an optional reason, or `null` when the rule does not apply.
 */
export type EvalScorerCheckOutcome =
  | boolean
  | number
  | {
      /** Finite score, clamped to `0..1`. */
      score: number;
      /** Rationale shown next to the rule. */
      reason?: string;
    }
  | null;

/** Declaration of one Scorer Rule in {@link CustomScorerDefinition}. */
export interface CustomScorerRuleDefinition {
  /** Display label, up to 200 characters. */
  label: string;
  /** Explanation of what the rule looks at, up to 4,000 characters. */
  description?: string;
  /**
   * Positive relative weight in the scorer's own score.
   *
   * @default 1
   */
  weight?: number;
  /**
   * Whether failing the rule forces the scorer's own score to `0`.
   *
   * @default false
   */
  required?: boolean;
}

/**
 * Context passed to the `grade` function of a Custom Scorer.
 *
 * @typeParam P - Declared Scorer Parameters.
 */
export interface CustomScorerContext<P extends Readonly<Record<string, EvalScorerParameterSpec>>>
  extends EvalScorerContext {
  /** Validated, frozen parameter values with defaults filled in. */
  config: InferScorerConfig<P>;
}

/**
 * Result of the `grade` function of a Custom Scorer.
 *
 * @typeParam R - Declared Scorer Rules.
 */
export interface CustomScorerGrade<R extends Readonly<Record<string, CustomScorerRuleDefinition>>> {
  /** One outcome per declared rule. */
  checks: Readonly<Record<NoInfer<keyof R & string>, EvalScorerCheckOutcome>>;
  /** Overall rationale; a summary of the checks is used when omitted or empty. */
  reason?: string;
  /** Extra details; the resolved parameters are always stored under `config`. */
  details?: Readonly<Record<string, unknown>>;
  /** Token usage and cost when the scorer calls a model. */
  usage?: EvalUsageMetrics;
}

/**
 * Definition passed to {@link defineCustomScorer}.
 *
 * @typeParam P - Declared Scorer Parameters.
 * @typeParam R - Declared Scorer Rules.
 */
export interface CustomScorerDefinition<
  P extends Readonly<Record<string, EvalScorerParameterSpec>>,
  R extends Readonly<Record<string, CustomScorerRuleDefinition>>,
> {
  /** Display name, up to 200 characters. */
  name: string;
  /** Longer description, up to 4,000 characters. */
  description?: string;
  /** Scorer Parameters keyed by the `config` key they read. */
  parameters?: P;
  /** Scorer Rules keyed by rule key; at least one is needed. */
  rules: R;
  /** Author notes, up to 4,000 characters. */
  notes?: string;
  /** Source excerpt to show, up to 20,000 characters. */
  source?: EvalCustomScorerDescriptor["source"];
  /** JSON-serializable sample inputs for the scorer preview. */
  example?: EvalCustomScorerDescriptor["example"];
  /** Called for each Eval Case to return one outcome per declared rule. */
  grade: (ctx: CustomScorerContext<P>) => CustomScorerGrade<R> | Promise<CustomScorerGrade<R>>;
}

/**
 * Eval Scorer function created by {@link defineCustomScorer}.
 *
 * @typeParam P - Declared Scorer Parameters.
 */
export interface DefinedCustomScorer<
  P extends Readonly<Record<string, EvalScorerParameterSpec>> = Readonly<
    Record<string, EvalScorerParameterSpec>
  >,
> extends EvalScorerFn {
  /** Frozen public description without the registration id. */
  readonly descriptor: Omit<EvalCustomScorerDescriptor, "id">;
  /** Frozen default parameter values. */
  readonly defaults: InferScorerConfig<P>;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

function assertObject(value: unknown, field: string): void {
  if (!isRecord(value)) {
    throw badRequest(`Custom scorer ${field} must be an object.`);
  }
}

function assertKey(key: string, kind: "rule" | "parameter"): void {
  if (!KEY_PATTERN.test(key) || RESERVED_KEYS.has(key)) {
    throw badRequest(`Custom scorer ${kind} key "${key}" is invalid or reserved.`);
  }
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) {
    throw badRequest(`Custom scorer ${field} must be 1 to ${max} characters.`);
  }
  return value;
}

function finite(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw badRequest(`Custom scorer ${field} must be a finite number.`);
  }
  return value;
}

function bool(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") {
    throw badRequest(`Custom scorer ${field} must be a boolean.`);
  }
  return value;
}

function buildParameterOptions(
  key: string,
  options: unknown,
): Extract<EvalScorerParameterSpec, { type: "enum" }>["options"] {
  if (!Array.isArray(options) || options.length === 0) {
    throw badRequest(`Custom scorer parameter "${key}" needs at least one option.`);
  }
  const clean = options.map((option: unknown) => {
    if (!isRecord(option)) {
      throw badRequest(`Custom scorer parameter "${key}" option must be an object.`);
    }
    return {
      value: text(option.value, `parameter "${key}" option value`, MAX_NAME_LENGTH),
      ...(option.label !== undefined
        ? { label: text(option.label, `parameter "${key}" option label`, MAX_NAME_LENGTH) }
        : {}),
    };
  });
  if (new Set(clean.map((option) => option.value)).size !== clean.length) {
    throw badRequest(`Custom scorer parameter "${key}" has duplicate options.`);
  }
  return clean;
}

function buildParameter(key: string, spec: EvalScorerParameterSpec): EvalScorerParameter {
  assertKey(key, "parameter");
  const field = `parameter "${key}"`;
  assertObject(spec, field);
  const base = {
    key,
    label: text(spec.label, `${field} label`, MAX_NAME_LENGTH),
    ...(spec.description !== undefined
      ? { description: text(spec.description, `${field} description`, MAX_TEXT_LENGTH) }
      : {}),
  };

  let parameter: EvalScorerParameter;
  switch (spec.type) {
    case "number":
      parameter = {
        ...base,
        type: "number",
        default: spec.default,
        ...(spec.min !== undefined ? { min: finite(spec.min, `${field} min`) } : {}),
        ...(spec.max !== undefined ? { max: finite(spec.max, `${field} max`) } : {}),
        ...(spec.step !== undefined ? { step: finite(spec.step, `${field} step`) } : {}),
        ...(spec.integer !== undefined ? { integer: bool(spec.integer, `${field} integer`) } : {}),
        ...(spec.unit !== undefined
          ? { unit: text(spec.unit, `${field} unit`, MAX_NAME_LENGTH) }
          : {}),
      };
      if (
        parameter.min !== undefined &&
        parameter.max !== undefined &&
        parameter.min > parameter.max
      ) {
        throw badRequest(`Custom scorer ${field} min must not exceed max.`);
      }
      break;
    case "boolean":
      parameter = { ...base, type: "boolean", default: spec.default };
      break;
    case "string":
      parameter = {
        ...base,
        type: "string",
        default: spec.default,
        ...(spec.maxLength !== undefined
          ? { maxLength: finite(spec.maxLength, `${field} maxLength`) }
          : {}),
        ...(spec.multiline !== undefined
          ? { multiline: bool(spec.multiline, `${field} multiline`) }
          : {}),
      };
      break;
    case "enum":
      parameter = {
        ...base,
        type: "enum",
        default: spec.default,
        options: buildParameterOptions(key, spec.options),
      };
      break;
    case "string_list":
      if (!Array.isArray(spec.default)) {
        throw badRequest(`Custom scorer ${field} default must be a list of text items.`);
      }
      parameter = {
        ...base,
        type: "string_list",
        default: [...spec.default],
        ...(spec.maxItems !== undefined
          ? { maxItems: finite(spec.maxItems, `${field} maxItems`) }
          : {}),
      };
      break;
    default:
      throw badRequest(`Custom scorer ${field} has an unknown type.`);
  }

  // `null` stands in for a missing default so that it is reported instead of skipped.
  const { issues } = resolveScorerConfig([parameter], { [key]: spec.default ?? null });
  if (issues[0] !== undefined) {
    throw badRequest(`Custom scorer ${field} has an invalid default. ${issues[0].message}`);
  }
  return parameter;
}

function buildRule(key: string, rule: CustomScorerRuleDefinition): EvalScorerRule {
  assertKey(key, "rule");
  const field = `rule "${key}"`;
  assertObject(rule, field);
  const weight = finite(rule.weight ?? 1, `${field} weight`);
  if (weight <= 0) {
    throw badRequest(`Custom scorer ${field} weight must be greater than 0.`);
  }
  return {
    key,
    label: text(rule.label, `${field} label`, MAX_NAME_LENGTH),
    ...(rule.description !== undefined
      ? { description: text(rule.description, `${field} description`, MAX_TEXT_LENGTH) }
      : {}),
    weight,
    required: bool(rule.required ?? false, `${field} required`),
  };
}

function buildSource(source: DescriptorSource): DescriptorSource {
  assertObject(source, "source");
  return {
    code: text(source.code, "source code", MAX_SOURCE_LENGTH),
    ...(source.language !== undefined
      ? { language: text(source.language, "source language", MAX_NAME_LENGTH) }
      : {}),
  };
}

function cloneJson(value: unknown): unknown {
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    json = undefined;
  }
  if (json === undefined) {
    throw badRequest("Custom scorer example outputJson must be JSON-serializable.");
  }
  return JSON.parse(json) as unknown;
}

function buildExample(example: DescriptorExample): DescriptorExample {
  assertObject(example, "example");
  const clean: DescriptorExample = {};
  for (const key of ["prompt", "expectedText", "outputText"] as const) {
    const value: unknown = example[key];
    if (value === undefined) {
      continue;
    }
    if (typeof value !== "string") {
      throw badRequest(`Custom scorer example ${key} must be a string.`);
    }
    clean[key] = value;
  }
  if (example.outputJson !== undefined) {
    clean.outputJson = cloneJson(example.outputJson);
  }
  return clean;
}

function toCheck(
  scorerName: string,
  rule: EvalScorerRule,
  outcome: EvalScorerCheckOutcome,
): EvalScorerCheck {
  const base = {
    rule: rule.key,
    label: rule.label,
    weight: rule.weight,
    required: rule.required,
  };
  if (outcome === null) {
    return { ...base, status: "skipped" };
  }
  const { score: raw, reason } =
    typeof outcome === "object" ? outcome : { score: Number(outcome), reason: undefined };
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw badRequest(
      `Custom scorer "${scorerName}" returned an invalid score for rule "${rule.key}".`,
    );
  }
  const score = Math.min(1, Math.max(0, raw));
  return {
    ...base,
    status: score === 1 ? "passed" : score === 0 ? "failed" : "partial",
    score,
    ...(isFilledString(reason) ? { reason } : {}),
  };
}

function isFilledString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function summarize(applied: readonly EvalScorerCheck[]): string {
  if (applied.length === 0) {
    return "No rule applied to this case.";
  }
  const labels = (status: EvalScorerCheck["status"]) =>
    applied.filter((check) => check.status === status).map((check) => check.label);
  const failed = labels("failed");
  const partial = labels("partial");
  return [
    `${labels("passed").length} of ${applied.length} checks passed.`,
    ...(failed.length > 0 ? [`Failed: ${failed.join(", ")}.`] : []),
    ...(partial.length > 0 ? [`Partial: ${partial.join(", ")}.`] : []),
  ].join(" ");
}

function buildDescriptor(
  definition: CustomScorerDefinition<
    Readonly<Record<string, EvalScorerParameterSpec>>,
    Readonly<Record<string, CustomScorerRuleDefinition>>
  >,
): DescriptorBody {
  assertObject(definition, "definition");
  if (typeof definition.grade !== "function") {
    throw badRequest("Custom scorer grade must be a function.");
  }
  const { description, notes, source, example } = definition;
  assertObject(definition.rules, "rules");
  if (definition.parameters !== undefined) {
    assertObject(definition.parameters, "parameters");
  }
  const rules = Object.entries(definition.rules).map(([key, rule]) => buildRule(key, rule));
  if (rules.length === 0) {
    throw badRequest("Custom scorer needs at least one rule.");
  }
  return deepFreeze({
    name: text(definition.name, "name", MAX_NAME_LENGTH),
    ...(description !== undefined
      ? { description: text(description, "description", MAX_TEXT_LENGTH) }
      : {}),
    rules,
    parameters: Object.entries(definition.parameters ?? {}).map(([key, spec]) =>
      buildParameter(key, spec),
    ),
    ...(notes !== undefined ? { notes: text(notes, "notes", MAX_TEXT_LENGTH) } : {}),
    ...(source !== undefined ? { source: buildSource(source) } : {}),
    ...(example !== undefined ? { example: buildExample(example) } : {}),
  });
}

/**
 * Creates a Custom Scorer whose rules, weights and parameters are visible and tunable in the Eval Lab.
 *
 * @typeParam P - Declared Scorer Parameters.
 * @typeParam R - Declared Scorer Rules.
 * @param definition - Name, rules, optional parameters and the `grade` function.
 * @returns An Eval Scorer function to register under a spec id, `config.customId` or built-in kind.
 * @throws {@link EvalEngineError} with code `bad_request` when the definition is invalid.
 * @remarks The descriptor, including defaults, `notes`, `source` and `example`, is visible to every Eval Lab user, so never put secrets in it. The score is the weighted average of the rules that applied, and a failed `required` rule forces the scorer's own score to `0`. The returned scorer rejects with code `bad_request` for an invalid config or an incomplete `grade` result.
 * @example
 * ```ts
 * import { createDefaultScorerRegistry, defineCustomScorer } from "@pelen/kit/eval/server";
 *
 * const shortAnswer = defineCustomScorer({
 *   name: "Short answer",
 *   parameters: {
 *     maxWords: { type: "number", label: "Maximum words", default: 40, min: 1, integer: true },
 *   },
 *   rules: {
 *     answered: { label: "Gives an answer", required: true },
 *     concise: { label: "Stays concise", weight: 2 },
 *   },
 *   grade({ output, config }) {
 *     const words = (output.text ?? "").split(/\s+/).filter(Boolean).length;
 *     return { checks: { answered: words > 0, concise: words <= config.maxWords } };
 *   },
 * });
 *
 * const registry = createDefaultScorerRegistry({
 *   customScorers: { "short-answer": shortAnswer },
 * });
 * ```
 */
export function defineCustomScorer<
  const P extends Readonly<Record<string, EvalScorerParameterSpec>> = Record<never, never>,
  const R extends Readonly<Record<string, CustomScorerRuleDefinition>> = Readonly<
    Record<string, CustomScorerRuleDefinition>
  >,
>(definition: CustomScorerDefinition<P, R>): DefinedCustomScorer<P> {
  const descriptor = buildDescriptor(definition as never);
  const { name, rules, parameters } = descriptor;
  const ruleKeys = new Set(rules.map((rule) => rule.key));

  const scorer: EvalScorerFn = async (ctx) => {
    const start = performance.now();
    const { spec } = ctx;
    // Frozen so that `details.config` always records the values the case was graded with.
    const config = deepFreeze(assertScorerParameters(spec, parameters));
    const grade = await definition.grade({ ...ctx, config: config as InferScorerConfig<P> });
    if (!isRecord(grade) || !isRecord(grade.checks)) {
      throw badRequest(`Custom scorer "${name}" must return { checks } from grade().`);
    }

    const outcomes = grade.checks as Readonly<Record<string, EvalScorerCheckOutcome | undefined>>;
    const unknownKey = Object.keys(outcomes).find((key) => !ruleKeys.has(key));
    if (unknownKey !== undefined) {
      throw badRequest(`Custom scorer "${name}" returned unknown rule "${unknownKey}".`);
    }
    const checks = rules.map((rule) => {
      const outcome = Object.hasOwn(outcomes, rule.key) ? outcomes[rule.key] : undefined;
      if (outcome === undefined) {
        throw badRequest(`Custom scorer "${name}" returned no outcome for rule "${rule.key}".`);
      }
      return toCheck(name, rule, outcome);
    });

    const applied = checks.filter((check) => check.status !== "skipped");
    const blocked = applied.some((check) => check.required && check.status === "failed");
    const total = applied.reduce((sum, check) => sum + check.weight, 0);
    const earned = applied.reduce((sum, check) => sum + (check.score ?? 0) * check.weight, 0);
    const score = applied.length === 0 ? 1 : blocked ? 0 : Math.min(1, earned / total);

    return {
      scorerId: spec.id,
      scorerName: spec.name,
      kind: spec.kind,
      score,
      passed: !blocked && score >= spec.threshold,
      hardFail: spec.hardFail,
      reason: isFilledString(grade.reason) ? grade.reason : summarize(applied),
      latencyMs: Math.max(0, Math.round(performance.now() - start)),
      checks,
      details: { ...grade.details, config },
      ...(grade.usage !== undefined ? { usage: grade.usage } : {}),
    };
  };

  Object.defineProperty(scorer, BRAND, { value: descriptor });
  return Object.freeze(
    Object.assign(scorer, {
      descriptor,
      defaults: deepFreeze(resolveScorerConfig(parameters, {}).values),
    }),
  ) as unknown as DefinedCustomScorer<P>;
}

export function describeCustomScorer(id: string, scorer: EvalScorerFn): EvalCustomScorerDescriptor {
  const body = Reflect.get(scorer, BRAND) as DescriptorBody | undefined;
  return body === undefined
    ? { id, name: id, rules: [], parameters: [] }
    : { id, ...structuredClone(body) };
}
