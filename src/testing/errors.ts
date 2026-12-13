import type { Route } from "../ai/types.js";
import type { CallTrace } from "./trace.js";

/** Options for {@link PelenScriptError}. */
export interface PelenScriptErrorOptions {
  /** Fake that raised the error: a scripted provider id, `"scriptedJudge"`, `"scriptedScorer"` or `"scriptedSystemProbe"`. */
  readonly providerId: string;
  /** Route of the offending call when the fake is a Scripted Provider. @default undefined */
  readonly route?: Route;
  /** Underlying error, such as the exception a script function threw. @default undefined */
  readonly cause?: unknown;
}

/**
 * Misuse of a `@pelen/kit/testing` fake: a script ran out of outcomes, a script function threw,
 * or a test asked a Test Router for a provider it does not have.
 *
 * The Router masks non-`PelenError` failures as `internal`, so Scripted Providers also record each
 * `PelenScriptError` in `violations`; `createTestRouter()` (strict mode) and `verify()` resurface it.
 *
 * @example
 * ```ts
 * import { PelenScriptError, createTestRouter, scriptedProvider } from "@pelen/kit/testing";
 *
 * const t = createTestRouter({ providers: [scriptedProvider("openai", [])] });
 * try {
 *   await t.router.complete({ messages: [{ role: "user", content: "hi" }] });
 * } catch (error) {
 *   console.log(error instanceof PelenScriptError); // true: the script had no outcome left
 * }
 * ```
 */
export class PelenScriptError extends Error {
  /** Fake that raised the error. */
  readonly providerId: string;
  /** Route of the offending call, when known. */
  readonly route?: Route;

  /**
   * Creates an error identifying the fake that reported a script violation.
   * @param message - Description of the misuse.
   * @param options - Source fake, optional route and optional cause.
   */
  constructor(message: string, options: PelenScriptErrorOptions) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "PelenScriptError";
    this.providerId = options.providerId;
    if (options.route !== undefined) {
      this.route = { provider: options.route.provider, model: options.route.model };
    }
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Options for {@link PelenAssertionError}. */
export interface PelenAssertionErrorOptions {
  /** Full human-readable failure message. */
  readonly message: string;
  /** Assertion that failed, such as `"toHaveAttempted"` or `"not.toHaveSkipped"`. */
  readonly operator: string;
  /** Observed value, shown by test-runner diffs. @default undefined */
  readonly actual?: unknown;
  /** Expected value, shown by test-runner diffs. @default undefined */
  readonly expected?: unknown;
  /** Attempt Trace the assertion inspected. @default undefined */
  readonly trace?: CallTrace;
}

/**
 * Framework-free assertion failure. `actual`, `expected` and `showDiff: true` follow the
 * convention Vitest, Jest and Mocha use to render rich diffs, with no test-framework dependency.
 *
 * @example
 * ```ts
 * import { PelenAssertionError, createTestRouter, expectRoutes, reply, scriptedProvider } from "@pelen/kit/testing";
 *
 * const t = createTestRouter({ providers: [scriptedProvider("openai", [reply.text("ok")])] });
 * const completion = await t.router.complete({ messages: [{ role: "user", content: "hi" }] });
 * try {
 *   expectRoutes(completion).toHaveSucceededOn("anthropic");
 * } catch (error) {
 *   if (error instanceof PelenAssertionError) console.log(error.expected, error.actual);
 * }
 * ```
 */
export class PelenAssertionError extends Error {
  /** Assertion that failed. */
  readonly operator: string;
  /** Observed value. */
  readonly actual: unknown;
  /** Expected value. */
  readonly expected: unknown;
  /** Always `true`: asks test runners to render a diff of `expected` and `actual`. */
  readonly showDiff = true as const;
  /** Attempt Trace the assertion inspected, when there was one. */
  readonly trace?: CallTrace;

  /**
   * Creates an assertion failure with the values a test runner can compare.
   * @param options - Message, operator, values and trace.
   */
  constructor(options: PelenAssertionErrorOptions) {
    super(options.message);
    this.name = "PelenAssertionError";
    this.operator = options.operator;
    this.actual = options.actual;
    this.expected = options.expected;
    if (options.trace !== undefined) {
      this.trace = options.trace;
    }
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
