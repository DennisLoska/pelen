import type { EvalScorerSpec } from "./types.js";

const MAX_STRING_LENGTH = 2_000;
const MAX_LIST_ITEMS = 100;
const MAX_LIST_ITEM_LENGTH = 200;

/**
 * Resolved value of one Scorer Parameter.
 */
export type EvalScorerParameterValue = number | boolean | string | readonly string[];

/**
 * Typed specification for one Scorer Parameter, discriminated by `type`.
 *
 * Every variant requires a `default` matching its `type` so {@link resolveScorerConfig} can
 * always return a complete value map even when stored configuration omits or invalidates a key.
 */
export type EvalScorerParameterSpec =
  | {
      type: "number";
      /** Display label shown for the parameter. */
      label: string;
      /** Optional explanation of what the parameter controls. */
      description?: string;
      /** Default numeric value used when the key is absent or invalid. */
      default: number;
      /** Inclusive lower bound, when enforced. */
      min?: number;
      /** Inclusive upper bound, when enforced. */
      max?: number;
      /** Suggested numeric step increment for editor controls. */
      step?: number;
      /** Whether values must be whole numbers (`Number.isInteger`). */
      integer?: boolean;
      /** Optional display unit suffix, such as `"ms"` or `"tasks"`. */
      unit?: string;
    }
  | {
      type: "boolean";
      /** Display label shown for the parameter. */
      label: string;
      /** Optional explanation of what the parameter controls. */
      description?: string;
      /** Default boolean value used when the key is absent or invalid. */
      default: boolean;
    }
  | {
      type: "string";
      /** Display label shown for the parameter. */
      label: string;
      /** Optional explanation of what the parameter controls. */
      description?: string;
      /** Default text value used when the key is absent or invalid. */
      default: string;
      /** Maximum character length, capped at 2000 characters by {@link resolveScorerConfig}. */
      maxLength?: number;
      /** Whether editor controls accept line breaks. */
      multiline?: boolean;
    }
  | {
      type: "enum";
      /** Display label shown for the parameter. */
      label: string;
      /** Optional explanation of what the parameter controls. */
      description?: string;
      /** Default option value used when the key is absent or invalid. */
      default: string;
      /** Allowed option values and optional display labels. */
      options: readonly {
        /** Stored option value. */
        value: string;
        /** Optional human-readable option label. */
        label?: string;
      }[];
    }
  | {
      type: "string_list";
      /** Display label shown for the parameter. */
      label: string;
      /** Optional explanation of what the parameter controls. */
      description?: string;
      /** Default list of strings used when the key is absent or invalid. */
      default: readonly string[];
      /** Maximum number of items, capped at 100 items by {@link resolveScorerConfig}. */
      maxItems?: number;
    };

/**
 * Named Scorer Parameter exposed on an {@link EvalCustomScorerDescriptor}.
 */
export type EvalScorerParameter = EvalScorerParameterSpec & {
  /** Configuration key read from `EvalScorerSpec.config`. */
  key: string;
};

/**
 * Declarative Scorer Rule documented on an {@link EvalCustomScorerDescriptor}.
 */
export interface EvalScorerRule {
  /** Unique rule key within the Custom Scorer, matching {@link EvalScorerCheck.rule}. */
  key: string;
  /** Human-readable label of the rule. */
  label: string;
  /** Optional explanation of what the rule checks. */
  description?: string;
  /** Positive relative weight of the rule in the scorer's own score. */
  weight: number;
  /** Whether failing this rule forces the scorer's own score to `0`; this is not a Hard Fail of the Eval Case. */
  required: boolean;
}

/**
 * JSON-safe public description of a Custom Scorer registered on the server, including its Scorer Rules and Scorer Parameters.
 */
export interface EvalCustomScorerDescriptor {
  /** Registration key of the Custom Scorer, matched by {@link findCustomScorer}. */
  id: string;
  /** Display name shown in scorer listings and editors; equals `id` for plain scorer functions. */
  name: string;
  /** Optional longer description of what the Custom Scorer evaluates. */
  description?: string;
  /** Scorer Rules declared by the Custom Scorer; empty for plain scorer functions. */
  rules: readonly EvalScorerRule[];
  /** Configurable Scorer Parameters accepted in `EvalScorerSpec.config`. */
  parameters: readonly EvalScorerParameter[];
  /** Author notes about how the Custom Scorer grades. */
  notes?: string;
  /** Source excerpt supplied by the author; never derived from the scorer function. */
  source?: {
    /** Excerpt text. */
    code: string;
    /** Language identifier for highlighting, such as `"ts"`. */
    language?: string;
  };
  /** Sample inputs for the scorer preview. */
  example?: {
    /** Sample case prompt. */
    prompt?: string;
    /** Sample expected text. */
    expectedText?: string;
    /** Sample output text. */
    outputText?: string;
    /** Sample structured output. */
    outputJson?: unknown;
  };
}

/**
 * Outcome of one Scorer Rule reported on an {@link EvalScorerResult}.
 */
export interface EvalScorerCheck {
  /** Identifier of the Scorer Rule; must be non-empty. */
  rule: string;
  /** Human-readable label of the Scorer Rule. */
  label: string;
  /** Outcome status of the rule check. */
  status: "passed" | "partial" | "failed" | "skipped";
  /** Optional normalized `0..1` score for the rule, omitted when skipped or unranked. */
  score?: number;
  /** Non-negative weight of the rule in the scorer result. */
  weight: number;
  /** Whether failing this rule forces the scorer to fail. */
  required: boolean;
  /** Optional human-readable explanation for the outcome. */
  reason?: string;
}

/**
 * Validation issue reported by {@link resolveScorerConfig} when a parameter value is invalid.
 */
export interface EvalScorerConfigIssue {
  /** Key of the Scorer Parameter that failed validation. */
  key: string;
  /** Human-readable explanation of why the value was rejected. */
  message: string;
}

/**
 * Resolved Scorer Parameter values and validation issues returned by {@link resolveScorerConfig}.
 */
export interface EvalScorerConfigResolution {
  /** Complete map of resolved parameter values, keyed by parameter `key`. */
  values: Record<string, EvalScorerParameterValue>;
  /** Validation issues for keys whose provided values were rejected in favor of defaults. */
  issues: readonly EvalScorerConfigIssue[];
}

/**
 * Result of matching an {@link EvalScorerSpec} to an {@link EvalCustomScorerDescriptor} with {@link findCustomScorer}.
 */
export interface EvalCustomScorerMatch {
  /** Matched Custom Scorer Descriptor. */
  descriptor: EvalCustomScorerDescriptor;
  /** Precedence slot through which the descriptor matched the spec. */
  via: "id" | "kind" | "customId";
}

function cloneDefault(parameter: EvalScorerParameter): EvalScorerParameterValue {
  return parameter.type === "string_list" ? [...parameter.default] : parameter.default;
}

function setValue(
  values: Record<string, EvalScorerParameterValue>,
  key: string,
  value: EvalScorerParameterValue,
): void {
  if (key === "__proto__") {
    Object.defineProperty(values, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    return;
  }
  values[key] = value;
}

function validateParameterValue(
  parameter: EvalScorerParameter,
  raw: unknown,
): { ok: true; value: EvalScorerParameterValue } | { ok: false; message: string } {
  switch (parameter.type) {
    case "number": {
      if (typeof raw !== "number" || !Number.isFinite(raw)) {
        return { ok: false, message: "Must be a number." };
      }
      if (parameter.integer === true && !Number.isInteger(raw)) {
        return { ok: false, message: "Must be a whole number." };
      }
      if (parameter.min !== undefined && raw < parameter.min) {
        return { ok: false, message: `Must be at least ${parameter.min}.` };
      }
      if (parameter.max !== undefined && raw > parameter.max) {
        return { ok: false, message: `Must be at most ${parameter.max}.` };
      }
      return { ok: true, value: raw };
    }
    case "boolean": {
      if (typeof raw !== "boolean") {
        return { ok: false, message: "Must be true or false." };
      }
      return { ok: true, value: raw };
    }
    case "string": {
      if (typeof raw !== "string") {
        return { ok: false, message: "Must be text." };
      }
      const limit = Math.min(parameter.maxLength ?? MAX_STRING_LENGTH, MAX_STRING_LENGTH);
      if (raw.length > limit) {
        return { ok: false, message: `Must be at most ${limit} characters.` };
      }
      return { ok: true, value: raw };
    }
    case "enum": {
      const allowed = parameter.options.map((option) => option.value);
      if (typeof raw !== "string" || !allowed.includes(raw)) {
        return { ok: false, message: `Must be one of: ${allowed.join(", ")}.` };
      }
      return { ok: true, value: raw };
    }
    case "string_list": {
      if (!Array.isArray(raw) || !raw.every((item): item is string => typeof item === "string")) {
        return { ok: false, message: "Must be a list of text items." };
      }
      const limit = Math.min(parameter.maxItems ?? MAX_LIST_ITEMS, MAX_LIST_ITEMS);
      if (raw.length > limit) {
        return { ok: false, message: `Must have at most ${limit} items.` };
      }
      if (raw.some((item) => item.length > MAX_LIST_ITEM_LENGTH)) {
        return {
          ok: false,
          message: `Each item must be at most ${MAX_LIST_ITEM_LENGTH} characters.`,
        };
      }
      return { ok: true, value: [...raw] };
    }
  }
}

/**
 * Resolves a Custom Scorer configuration object against its declared Scorer Parameters without coercing types.
 *
 * Reads own properties of `config` only, ignores unknown keys, enforces built-in caps on string
 * length (2000), list length (100) and list item length (200), shallow-copies string lists, and
 * falls back to each parameter's `default` while recording an issue when a provided value is invalid.
 *
 * @param parameters - Declared Scorer Parameters of the Custom Scorer.
 * @param config - Raw configuration object from `EvalScorerSpec.config`.
 * @returns The resolved parameter values and any validation issues.
 * @example
 * ```ts
 * import { resolveScorerConfig } from "@pelen/kit/eval";
 * import type { EvalScorerParameter } from "@pelen/kit/eval";
 *
 * const parameters: readonly EvalScorerParameter[] = [
 *   { key: "maxTasks", type: "number", label: "Max tasks", default: 6, min: 1, max: 20, integer: true },
 * ];
 *
 * const resolved = resolveScorerConfig(parameters, { maxTasks: 4 });
 * console.log(resolved.values.maxTasks, resolved.issues);
 * ```
 */
export function resolveScorerConfig(
  parameters: readonly EvalScorerParameter[],
  config?: Readonly<Record<string, unknown>> | null,
): EvalScorerConfigResolution {
  const source =
    config !== null && config !== undefined && typeof config === "object" ? config : undefined;
  const values: Record<string, EvalScorerParameterValue> = {};
  const issues: EvalScorerConfigIssue[] = [];

  for (const parameter of parameters) {
    const hasValue = source !== undefined && Object.hasOwn(source, parameter.key);
    const raw = hasValue ? source[parameter.key] : undefined;

    if (!hasValue || raw === undefined) {
      setValue(values, parameter.key, cloneDefault(parameter));
      continue;
    }

    const result = validateParameterValue(parameter, raw);
    if (result.ok) {
      setValue(values, parameter.key, result.value);
    } else {
      issues.push({ key: parameter.key, message: result.message });
      setValue(values, parameter.key, cloneDefault(parameter));
    }
  }

  return { values, issues };
}

/**
 * Finds the Custom Scorer Descriptor that matches an {@link EvalScorerSpec} using the server registry's precedence.
 *
 * Matches `spec.id` first (`via: "id"`). When `spec.kind` is `"custom"`, falls back to string
 * `spec.config.customId` (`via: "customId"`) and never matches the literal `"custom"` kind. For
 * all other kinds, falls back to `spec.kind` (`via: "kind"`).
 *
 * @param spec - Scorer specification fields (`id`, `kind`, and `config`) to resolve.
 * @param descriptors - Registered Custom Scorer Descriptors to search.
 * @returns The matched descriptor and match slot, or `undefined` when no descriptor matches.
 * @example
 * ```ts
 * import { findCustomScorer } from "@pelen/kit/eval";
 * import type { EvalCustomScorerDescriptor } from "@pelen/kit/eval";
 *
 * const descriptors: readonly EvalCustomScorerDescriptor[] = [
 *   { id: "task-quality", name: "Task quality", rules: [], parameters: [] },
 * ];
 *
 * const match = findCustomScorer(
 *   { id: "s1", kind: "custom", config: { customId: "task-quality" } },
 *   descriptors,
 * );
 * console.log(match?.via, match?.descriptor.name);
 * ```
 */
export function findCustomScorer(
  spec: Pick<EvalScorerSpec, "id" | "kind"> & {
    readonly config?: Readonly<Record<string, unknown>>;
  },
  descriptors: readonly EvalCustomScorerDescriptor[],
): EvalCustomScorerMatch | undefined {
  const byId = descriptors.find((descriptor) => descriptor.id === spec.id);
  if (byId !== undefined) {
    return { descriptor: byId, via: "id" };
  }

  if (spec.kind === "custom") {
    const config = spec.config;
    const customId =
      config !== undefined &&
      Object.hasOwn(config, "customId") &&
      typeof config.customId === "string"
        ? config.customId
        : undefined;
    if (customId !== undefined) {
      const byCustomId = descriptors.find((descriptor) => descriptor.id === customId);
      if (byCustomId !== undefined) {
        return { descriptor: byCustomId, via: "customId" };
      }
    }
    return undefined;
  }

  const byKind = descriptors.find((descriptor) => descriptor.id === spec.kind);
  if (byKind !== undefined) {
    return { descriptor: byKind, via: "kind" };
  }

  return undefined;
}
