type MaybePromise<T> = T | Promise<T>;

/**
 * Decision of a Guardrail: `allow` the value, `transform` it into a new value, or `block` it.
 *
 * @typeParam T - Type of the checked value.
 */
export type GuardrailVerdict<T> =
  | { readonly action: "allow" }
  | {
      readonly action: "transform";
      /** Replacement value passed to the next Guardrail. */
      readonly value: T;
      /** Why the value was changed. */
      readonly reason?: string;
    }
  | {
      readonly action: "block";
      /** Why the value was blocked; may be shown to the user. */
      readonly reason: string;
    };

/** Stateful text transform applied across chunk boundaries during streaming output. */
export interface StreamingTextTransform {
  /**
   * Transforms the next chunk, holding back text that may continue in a later chunk.
   * @param chunk - Next streamed text chunk.
   * @returns Text that is safe to emit now.
   */
  push(chunk: string): string;
  /**
   * Ends the stream and releases any held-back text.
   * @returns The remaining text to emit.
   */
  flush(): string;
}

/**
 * Guardrail that checks a user message before the Model runs.
 *
 * @typeParam Ctx - Per-request context type.
 */
export interface InputGuardrail<Ctx = unknown> {
  /** Guardrail name for logs and diagnostics. */
  readonly name: string;
  /**
   * Checks the user message.
   * @param input - User message text, after earlier transforms.
   * @param ctx - Per-request context.
   * @returns The verdict, or a promise of it.
   */
  check(input: string, ctx: Ctx): MaybePromise<GuardrailVerdict<string>>;
}

/**
 * Guardrail that checks, and optionally rewrites while streaming, the assistant output.
 *
 * @typeParam Ctx - Per-request context type.
 */
export interface OutputGuardrail<Ctx = unknown> {
  /** Guardrail name for logs and diagnostics. */
  readonly name: string;
  /**
   * Checks the complete assistant output.
   * @param output - Assistant output text, after earlier transforms.
   * @param ctx - Per-request context.
   * @returns The verdict, or a promise of it.
   */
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

/**
 * Tool call checked by a {@link ToolGuardrail}: its arguments before execution or its result after.
 */
export interface ToolGuardrailInput {
  /** Name of the called tool. */
  readonly name: string;
  /** Whether the check runs before or after the tool executes. */
  readonly phase?: "before" | "after";
  /** Tool arguments. */
  readonly args?: unknown;
  /** Tool result sent to the Model, present in the `after` phase. */
  readonly result?: unknown;
}

/**
 * Guardrail that checks tool calls before execution and tool results after it.
 *
 * @typeParam Ctx - Per-request context type.
 */
export interface ToolGuardrail<Ctx = unknown> {
  /** Guardrail name for logs and diagnostics. */
  readonly name: string;
  /** Limits execution to before-tool, after-tool, or both phases. Defaults to `"both"`. */
  readonly phase?: "before" | "after" | "both";
  /**
   * Checks a tool call or result.
   * @param input - Tool name, phase, arguments and result.
   * @param ctx - Per-request context.
   * @returns The verdict, or a promise of it; a `transform` replaces arguments or result.
   */
  check(input: ToolGuardrailInput, ctx: Ctx): MaybePromise<GuardrailVerdict<ToolGuardrailInput>>;
}

/**
 * Runs input guardrails sequentially, chaining transforms and short-circuiting on the first block.
 *
 * @typeParam Ctx - Per-request context type.
 * @param guardrails - Guardrails in the order they run.
 * @param input - User message text.
 * @param ctx - Per-request context.
 * @returns Resolves to `block` from the first blocking Guardrail, `transform` with the final text
 * (and the last reason) when any Guardrail changed it, otherwise `allow`.
 * @remarks The Chat Engine runs these for you; call it directly when you route requests yourself.
 * @example
 * ```ts
 * import { maxLengthGuardrail, piiRedactGuardrail, runInputGuardrails } from "@pelen/kit/ai";
 *
 * const verdict = await runInputGuardrails(
 *   [maxLengthGuardrail(4_000), piiRedactGuardrail()],
 *   "Email me at ada@example.com",
 *   undefined,
 * );
 * const message = verdict.action === "transform" ? verdict.value : "Email me at ada@example.com";
 * ```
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
 *
 * @typeParam Ctx - Per-request context type.
 * @param guardrails - Guardrails in the order they run.
 * @param output - Complete assistant output.
 * @param ctx - Per-request context.
 * @returns Resolves to `block` from the first blocking Guardrail, `transform` with the final text
 * (and the last reason) when any Guardrail changed it, otherwise `allow`.
 * @example
 * ```ts
 * import { runOutputGuardrails, stripThinkTagsGuardrail } from "@pelen/kit/ai";
 *
 * const verdict = await runOutputGuardrails(
 *   [stripThinkTagsGuardrail()],
 *   "<think>planning</think>The answer is 42.",
 *   undefined,
 * );
 * if (verdict.action === "transform") console.log(verdict.value);
 * ```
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
 *
 * @typeParam Ctx - Per-request context type.
 * @param guardrails - Guardrails in the order they run; those limited to the other phase are skipped.
 * @param input - Tool call or result to check; without `phase` every Guardrail runs.
 * @param ctx - Per-request context.
 * @returns Resolves to `block` from the first blocking Guardrail, `transform` with the final input
 * (keeping the original `phase`) when any Guardrail changed it, otherwise `allow`.
 * @example
 * ```ts
 * import { runToolGuardrails, toolAllowlistGuardrail, toolOutputCapGuardrail } from "@pelen/kit/ai";
 *
 * const guardrails = [toolAllowlistGuardrail(["search"]), toolOutputCapGuardrail(2_000)];
 * const before = await runToolGuardrails(guardrails, { name: "delete_db", phase: "before" }, undefined);
 * if (before.action === "block") console.warn(before.reason);
 * ```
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
