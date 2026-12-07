type MaybePromise<T> = T | Promise<T>;

export type GuardrailVerdict<T> =
  | { readonly action: "allow" }
  | { readonly action: "transform"; readonly value: T; readonly reason?: string }
  | { readonly action: "block"; readonly reason: string };

/** Stateful text transform applied across chunk boundaries during streaming output. */
export interface StreamingTextTransform {
  push(chunk: string): string;
  flush(): string;
}

export interface InputGuardrail<Ctx = unknown> {
  readonly name: string;
  check(input: string, ctx: Ctx): MaybePromise<GuardrailVerdict<string>>;
}

export interface OutputGuardrail<Ctx = unknown> {
  readonly name: string;
  check(output: string, ctx: Ctx): MaybePromise<GuardrailVerdict<string>>;
  /**
   * Optional stateful streaming transform factory. When `streamingSafe` is `true`, the engine
   * streams transformed deltas immediately without buffering the entire turn first.
   */
  createStreamTransform?(ctx: Ctx): StreamingTextTransform;
  /** Optional stateless per-chunk transform hook. */
  transformChunk?(chunk: string, ctx: Ctx): string;
  /** Declares that this guardrail never blocks on final `check`, enabling immediate streaming. */
  readonly streamingSafe?: boolean;
}

export interface ToolGuardrailInput {
  readonly name: string;
  readonly phase?: "before" | "after";
  readonly args?: unknown;
  readonly result?: unknown;
}

export interface ToolGuardrail<Ctx = unknown> {
  readonly name: string;
  /** Limits execution to before-tool, after-tool, or both phases. Defaults to `"both"`. */
  readonly phase?: "before" | "after" | "both";
  check(input: ToolGuardrailInput, ctx: Ctx): MaybePromise<GuardrailVerdict<ToolGuardrailInput>>;
}

/**
 * Runs input guardrails sequentially, chaining transforms and short-circuiting on the first block.
 */
export async function runInputGuardrails<Ctx>(
  guardrails: readonly InputGuardrail<Ctx>[],
  input: string,
  ctx: Ctx,
): Promise<GuardrailVerdict<string>> {
  let current = input;
  let transformed = false;
  let lastReason: string | undefined;

  for (const guardrail of guardrails) {
    const verdict = await guardrail.check(current, ctx);
    if (verdict.action === "block") {
      return verdict;
    }
    if (verdict.action === "transform") {
      current = verdict.value;
      transformed = true;
      lastReason = verdict.reason;
    }
  }

  return transformed
    ? {
        action: "transform",
        value: current,
        ...(lastReason !== undefined ? { reason: lastReason } : {}),
      }
    : { action: "allow" };
}

/**
 * Runs output guardrails sequentially, chaining transforms and short-circuiting on the first block.
 */
export async function runOutputGuardrails<Ctx>(
  guardrails: readonly OutputGuardrail<Ctx>[],
  output: string,
  ctx: Ctx,
): Promise<GuardrailVerdict<string>> {
  let current = output;
  let transformed = false;
  let lastReason: string | undefined;

  for (const guardrail of guardrails) {
    const verdict = await guardrail.check(current, ctx);
    if (verdict.action === "block") {
      return verdict;
    }
    if (verdict.action === "transform") {
      current = verdict.value;
      transformed = true;
      lastReason = verdict.reason;
    }
  }

  return transformed
    ? {
        action: "transform",
        value: current,
        ...(lastReason !== undefined ? { reason: lastReason } : {}),
      }
    : { action: "allow" };
}

/**
 * Runs tool guardrails sequentially for the matching phase (`before` / `after`), chaining
 * transforms and short-circuiting on the first block.
 */
export async function runToolGuardrails<Ctx>(
  guardrails: readonly ToolGuardrail<Ctx>[],
  input: ToolGuardrailInput,
  ctx: Ctx,
): Promise<GuardrailVerdict<ToolGuardrailInput>> {
  const phase = input.phase;
  let current = input;
  let transformed = false;
  let lastReason: string | undefined;

  for (const guardrail of guardrails) {
    if (
      phase !== undefined &&
      guardrail.phase !== undefined &&
      guardrail.phase !== "both" &&
      guardrail.phase !== phase
    ) {
      continue;
    }
    const verdict = await guardrail.check(current, ctx);
    if (verdict.action === "block") {
      return verdict;
    }
    if (verdict.action === "transform") {
      current = phase !== undefined ? { ...verdict.value, phase } : verdict.value;
      transformed = true;
      lastReason = verdict.reason;
    }
  }

  return transformed
    ? {
        action: "transform",
        value: current,
        ...(lastReason !== undefined ? { reason: lastReason } : {}),
      }
    : { action: "allow" };
}
