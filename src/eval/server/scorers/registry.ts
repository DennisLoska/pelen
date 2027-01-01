import type {
  EvalCustomScorerDescriptor,
  EvalScorerKind,
  EvalScorerSource,
  EvalScorerSpec,
} from "../../index.js";
import { EvalEngineError } from "../errors.js";
import { describeCustomScorer } from "./define.js";
import { DETERMINISTIC_SCORERS } from "./deterministic.js";
import { createJudgePanelScorer, createLlmJudgeScorer } from "./llm-judge.js";
import { MEDIA_TECHNICAL_SCORERS } from "./media.js";
import type { EvalJudgeRouter, EvalScorerFn, EvalScorerRegistry } from "./types.js";

/**
 * Options for {@link createDefaultScorerRegistry}.
 */
export interface CreateDefaultScorerRegistryOptions {
  /**
   * Router used by the built-in `llm_judge` and `judge_panel` scorers.
   *
   * @default undefined — judge scorers use the scorer context's router and score `0` when there is none.
   */
  router?: EvalJudgeRouter;
  /**
   * Custom scorers keyed by spec id, scorer kind or `config.customId`; non-function values are ignored.
   *
   * @default undefined — only built-in scorers are registered.
   */
  customScorers?: Readonly<Record<string, EvalScorerFn>>;
  /**
   * Sources of the custom scorers, matched by `key`. `loadScorerDir` from `@pelen/kit/eval/fs` reads them from
   * disk; runtimes without a filesystem pass sources generated at build time.
   *
   * @default [] (custom scorers show no source)
   */
  sources?: readonly EvalScorerSource[];
}

/**
 * Creates the default Eval Scorer registry with all 15 built-in kinds plus optional custom scorers.
 *
 * @param options - Judge router and custom scorers.
 * @returns An {@link EvalScorerRegistry} with 10 deterministic, 3 technical media and 2 LLM/VLM judge kinds.
 * @remarks `custom` specs resolve by spec id, then `config.customId`. A custom scorer registered under a built-in kind overrides it. Registering a key again drops its source.
 * @example
 * ```ts
 * import { createDefaultScorerRegistry, createEvalEngine } from "@pelen/kit/eval/server";
 *
 * const scorerRegistry = createDefaultScorerRegistry({
 *   customScorers: {
 *     "polite-tone": ({ spec, output }) => {
 *       const passed = /please|thank/i.test(output.text ?? "");
 *       return {
 *         scorerId: spec.id,
 *         scorerName: spec.name,
 *         kind: spec.kind,
 *         score: passed ? 1 : 0,
 *         passed,
 *         hardFail: false,
 *         reason: passed ? "Polite." : "No polite phrasing.",
 *         latencyMs: 0,
 *       };
 *     },
 *   },
 * });
 * const engine = createEvalEngine({ scorerRegistry });
 * ```
 */
export function createDefaultScorerRegistry(
  options: CreateDefaultScorerRegistryOptions = {},
): EvalScorerRegistry {
  const builtins = new Map<string, EvalScorerFn>();
  const custom = new Map<string, EvalScorerFn>();

  for (const [kind, fn] of Object.entries(DETERMINISTIC_SCORERS)) {
    builtins.set(kind, fn);
  }
  for (const [kind, fn] of Object.entries(MEDIA_TECHNICAL_SCORERS)) {
    builtins.set(kind, fn);
  }
  builtins.set("llm_judge", createLlmJudgeScorer({ router: options.router }));
  builtins.set("judge_panel", createJudgePanelScorer({ router: options.router }));

  if (options.customScorers !== undefined) {
    for (const [key, fn] of Object.entries(options.customScorers)) {
      if (typeof fn === "function") {
        custom.set(key, fn);
      }
    }
  }

  // Maps, so keys such as "constructor" never reach an object prototype.
  const sources = new Map((options.sources ?? []).map((source) => [source.key, source]));

  return {
    register(kindOrId: string, scorer: EvalScorerFn): void {
      if (typeof kindOrId !== "string" || kindOrId.trim().length === 0) {
        throw new EvalEngineError({
          code: "bad_request",
          status: 400,
          message: "Scorer registration key must be a non-empty string.",
        });
      }
      custom.set(kindOrId, scorer);
      // The old source no longer describes the function that runs.
      sources.delete(kindOrId);
    },

    has(kindOrId: string): boolean {
      return custom.has(kindOrId) || builtins.has(kindOrId);
    },

    listKinds(): readonly string[] {
      const kinds = new Set<string>(builtins.keys());
      for (const key of custom.keys()) {
        kinds.add(key);
      }
      return [...kinds];
    },

    listCustom(): readonly EvalCustomScorerDescriptor[] {
      return Array.from(custom, ([id, scorer]) => {
        const source = sources.get(id);
        if (source === undefined) {
          return describeCustomScorer(id, scorer);
        }
        const { key, filename, language, sha256, origin } = source;
        return {
          ...describeCustomScorer(id, scorer),
          source: { key, filename, language, sha256, origin },
        };
      });
    },

    async getSource(key: string): Promise<EvalScorerSource | undefined> {
      // An override without source must not show the built-in code it replaces.
      if (custom.has(key)) {
        return sources.get(key);
      }
      if (!builtins.has(key)) {
        return undefined;
      }
      // Loaded on demand: most servers never show the built-in code.
      const { BUILTIN_SCORER_SOURCES } = await import("./builtin-sources.js");
      return BUILTIN_SCORER_SOURCES.find((source) => source.key === key);
    },

    resolve(spec: EvalScorerSpec): EvalScorerFn {
      if (spec.kind === "custom") {
        const byId = custom.get(spec.id);
        if (byId !== undefined) {
          return byId;
        }
        const configKey =
          typeof spec.config.customId === "string" ? spec.config.customId : undefined;
        if (configKey !== undefined) {
          const byConfigKey = custom.get(configKey);
          if (byConfigKey !== undefined) {
            return byConfigKey;
          }
        }
        throw new EvalEngineError({
          code: "bad_request",
          status: 400,
          message: `Custom scorer "${spec.id}" is not registered.`,
        });
      }

      const customById = custom.get(spec.id);
      if (customById !== undefined) {
        return customById;
      }

      const customByKind = custom.get(spec.kind);
      if (customByKind !== undefined) {
        return customByKind;
      }

      const builtin = builtins.get(spec.kind as EvalScorerKind);
      if (builtin !== undefined) {
        return builtin;
      }

      throw new EvalEngineError({
        code: "bad_request",
        status: 400,
        message: `Unknown scorer kind "${String(spec.kind)}".`,
      });
    },
  };
}
