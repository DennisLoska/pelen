import type { Router } from "../../../ai/index.js";
import type {
  EvalCase,
  EvalScorerResult,
  EvalScorerSpec,
  EvalTargetOutput,
} from "../../index.js";

/** Minimal `pelen/ai` router capability required by LLM/VLM judge scorers. */
export type EvalJudgeRouter = Pick<Router, "completeObject">;

/** Execution context supplied to every `EvalScorerFn`. */
export interface EvalScorerContext {
  evalCase: EvalCase;
  output: EvalTargetOutput;
  spec: EvalScorerSpec;
  signal: AbortSignal;
  router?: EvalJudgeRouter;
  metadata?: Record<string, unknown>;
}

/** Synchronous or asynchronous evaluation scorer function. */
export type EvalScorerFn = (
  ctx: EvalScorerContext,
) => Promise<EvalScorerResult> | EvalScorerResult;

/** Registry resolving built-in and custom scorers by `EvalScorerSpec`. */
export interface EvalScorerRegistry {
  register(kindOrId: string, scorer: EvalScorerFn): void;
  resolve(spec: EvalScorerSpec): EvalScorerFn;
  has(kindOrId: string): boolean;
  listKinds(): readonly string[];
}
