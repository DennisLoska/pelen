import type { EvalScorerKind, EvalScorerSpec } from "../../index.js";
import { EvalEngineError } from "../errors.js";
import { DETERMINISTIC_SCORERS } from "./deterministic.js";
import { createJudgePanelScorer, createLlmJudgeScorer } from "./llm-judge.js";
import { MEDIA_TECHNICAL_SCORERS } from "./media.js";
import type { EvalJudgeRouter, EvalScorerFn, EvalScorerRegistry } from "./types.js";

export interface CreateDefaultScorerRegistryOptions {
  router?: EvalJudgeRouter;
  customScorers?: Readonly<Record<string, EvalScorerFn>>;
}

/**
 * Creates the default `EvalScorerRegistry` preloaded with all 15 built-in scorer kinds
 * (10 deterministic, 3 multimodal technical, and 2 LLM/VLM judge scorers) plus optional
 * host-supplied custom scorers.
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
