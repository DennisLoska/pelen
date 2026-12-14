import { RoutesExhaustedError } from "../ai/errors.js";
import type { Cooldown, ErrorCode, Route } from "../ai/types.js";
import { PelenAssertionError } from "./errors.js";
import {
  cooldownDurations,
  isRetiredTrace,
  isSyntheticTrace,
  overlappingCalls,
  syntheticTrace,
  traceOf,
  type AttemptRecord,
  type CallTrace,
  type SkipReason,
} from "./trace.js";

/** `"provider"` (any model), `"provider/model"` (split at the first `/`) or a `Route`. */
export type RouteMatcher = string | Route;

/**
 * Anything `expectRoutes` accepts: a Call Trace, any value a traced Router returned or threw
 * (Completion, StructuredCompletion and its `.completion`, stream iterable, `finish` event,
 * CollectedStream, error), a `RoutesExhaustedError` from any Router, or an array of
 * `AttemptRecord | AttemptFailure`. Typed `unknown` so thrown values need no cast.
 */
export type TraceSource = unknown;

/** Optional cooldown constraints for `toHaveSetCooldown`. */
export interface CooldownExpectation {
  /** Cooldown reason. @default undefined — matches any reason. */
  readonly reason?: Cooldown["reason"];
  /** Exact duration in ms (cooldown `until` minus the time it was set). @default undefined — matches any duration. */
  readonly forMs?: number;
}

/** Negated matchers; each returns the positive assertions so chains continue. */
export interface NegatedRouteAssertions {
  /**
   * Fails when the transport-reaching route sequence matches `routes`.
   * @param routes - Route sequence that must not match.
   * @returns The positive assertions.
   * @throws {@link PelenAssertionError} When the sequence matches.
   * @remarks Throws a `TypeError` on a malformed matcher.
   */
  toHaveAttempted(routes: readonly RouteMatcher[]): RouteAssertions;
  /**
   * Fails when `route` was skipped (for `reason`, when given).
   * @param route - Route matcher.
   * @param reason - Skip reason. @default undefined — matches any reason.
   * @returns The positive assertions.
   * @throws {@link PelenAssertionError} When a matching skip exists.
   */
  toHaveSkipped(route: RouteMatcher, reason?: SkipReason): RouteAssertions;
  /**
   * Fails when `route` failed with `code`.
   * @param route - Route matcher.
   * @param code - Error code.
   * @returns The positive assertions.
   * @throws {@link PelenAssertionError} When a matching failure exists.
   */
  toHaveFailedWith(route: RouteMatcher, code: ErrorCode): RouteAssertions;
  /**
   * Fails when the call succeeded on `route`.
   * @param route - Route matcher.
   * @returns The positive assertions.
   * @throws {@link PelenAssertionError} When the call succeeded there.
   */
  toHaveSucceededOn(route: RouteMatcher): RouteAssertions;
  /**
   * Fails when a matching cooldown was set.
   * @param providerOrKey - Provider id or quota-scope key.
   * @param expected - Optional reason and exact duration. @default undefined — matches any Cooldown.
   * @returns The positive assertions.
   * @throws {@link PelenAssertionError} When a matching cooldown exists, or the trace was built from an
   * attempt list or untraced `RoutesExhaustedError` (those carry no cooldowns).
   */
  toHaveSetCooldown(providerOrKey: string, expected?: CooldownExpectation): RouteAssertions;
}

/** Framework-free route assertions over one Attempt Trace. Every matcher throws `PelenAssertionError`. */
export interface RouteAssertions {
  /** The inspected trace. */
  readonly trace: CallTrace;
  /** Negated matchers. */
  readonly not: NegatedRouteAssertions;
  /**
   * Asserts the exact sequence of routes that reached a Transport (skips excluded; consecutive repeats of one route, i.e. retries, collapse).
   * @param routes - Expected routes in order.
   * @returns These assertions.
   * @throws {@link PelenAssertionError} On mismatch.
   * @remarks Throws a `TypeError` on a malformed matcher.
   */
  toHaveAttempted(routes: readonly RouteMatcher[]): RouteAssertions;
  /**
   * Asserts how many attempts (retries included) reached `route`.
   * @param route - Route matcher.
   * @param times - Expected non-negative integer count.
   * @returns These assertions.
   * @throws {@link PelenAssertionError} On mismatch.
   * @remarks Throws a `RangeError` when `times` is not a non-negative integer.
   */
  toHaveAttemptedTimes(route: RouteMatcher, times: number): RouteAssertions;
  /**
   * Asserts `route` was skipped, optionally for `reason`.
   * @param route - Route matcher.
   * @param reason - Skip reason. @default undefined — matches any reason.
   * @returns These assertions.
   * @throws {@link PelenAssertionError} When no matching skip exists.
   */
  toHaveSkipped(route: RouteMatcher, reason?: SkipReason): RouteAssertions;
  /**
   * Asserts an attempt on `route` failed with `code`.
   * @param route - Route matcher.
   * @param code - Expected error code.
   * @returns These assertions.
   * @throws {@link PelenAssertionError} When no matching failure exists.
   */
  toHaveFailedWith(route: RouteMatcher, code: ErrorCode): RouteAssertions;
  /**
   * Asserts the call succeeded on `route`.
   * @param route - Route matcher.
   * @returns These assertions.
   * @throws {@link PelenAssertionError} When the call did not succeed there.
   */
  toHaveSucceededOn(route: RouteMatcher): RouteAssertions;
  /**
   * Asserts the call set a cooldown whose key or provider is `providerOrKey`.
   * @param providerOrKey - Provider id or quota-scope key.
   * @param expected - Optional reason and exact duration.
   * @returns These assertions.
   * @throws {@link PelenAssertionError} When no matching cooldown exists, or the trace was built from an
   * attempt list or untraced `RoutesExhaustedError` (those carry no cooldowns).
   */
  toHaveSetCooldown(providerOrKey: string, expected?: CooldownExpectation): RouteAssertions;
  /**
   * Asserts the call failed with `routes_exhausted`.
   * @returns These assertions.
   * @throws {@link PelenAssertionError} Otherwise, or when the source was a plain attempt array (it carries no call outcome).
   */
  toHaveExhaustedRoutes(): RouteAssertions;
}

const NO_TRACE = "no attempt trace recorded for this value; use createTestRouter() or traceRouter()";

/** Where a resolved trace came from. */
type TraceOrigin = "recorded" | "exhausted-error" | "attempt-list";

interface ResolvedTrace {
  readonly trace: CallTrace;
  readonly origin: TraceOrigin;
}

interface ParsedMatcher {
  readonly provider: string;
  readonly model?: string;
  readonly label: string;
}

interface Check {
  readonly pass: boolean;
  readonly expected: unknown;
  readonly actual: unknown;
  readonly expectedText: string;
  readonly actualText: string;
}

function parseMatcher(matcher: RouteMatcher): ParsedMatcher {
  if (typeof matcher === "string") {
    const slash = matcher.indexOf("/");
    const provider = slash < 0 ? matcher : matcher.slice(0, slash);
    const model = slash < 0 ? undefined : matcher.slice(slash + 1);
    if (provider.length === 0 || model === "") {
      throw new TypeError(`invalid route matcher ${JSON.stringify(matcher)}; use "provider" or "provider/model"`);
    }
    return model === undefined ? { provider, label: matcher } : { provider, model, label: matcher };
  }
  if (typeof matcher === "object" && matcher !== null && typeof matcher.provider === "string" && matcher.provider.length > 0 && typeof matcher.model === "string") {
    return { provider: matcher.provider, model: matcher.model, label: `${matcher.provider}/${matcher.model}` };
  }
  throw new TypeError('route matchers are "provider", "provider/model" or a Route object');
}

function routeLabel(route: Route): string {
  return `${route.provider}/${route.model}`;
}

function matches(route: Route, matcher: ParsedMatcher): boolean {
  return route.provider === matcher.provider && (matcher.model === undefined || route.model === matcher.model);
}

/**
 * Renders a trace as the numbered table used in assertion messages.
 *
 * @param trace - Call Trace.
 * @returns Multi-line text: a header, one row per attempt, one line per cooldown.
 * @example
 * ```ts
 * import { createTestRouter, formatTrace, reply, scriptedProvider } from "@pelen/kit/testing";
 *
 * const t = createTestRouter({ providers: [scriptedProvider("openai", [reply.text("ok")])] });
 * await t.router.complete({ messages: [{ role: "user", content: "hi" }] });
 * console.log(formatTrace(t.trace.last()));
 * // call #1 complete (succeeded)
 * //   1. openai/test-model    succeeded  (attempt 1)
 * ```
 */
export function formatTrace(trace: CallTrace): string {
  const status = trace.status === "failed" && trace.error !== undefined ? `failed: ${trace.error.code}` : trace.status;
  const header = isSyntheticTrace(trace) ? `attempt list (${status})` : `call #${trace.id} ${trace.method} (${status})`;
  const lines = [trace.concurrent ? `${header} [concurrent]` : header];
  const width = Math.max(0, ...trace.attempts.map((attempt) => routeLabel(attempt.route).length)) + 4;
  trace.attempts.forEach((attempt, index) => {
    const detail =
      attempt.outcome === "skipped"
        ? attempt.reason
        : attempt.outcome === "failed"
          ? `${attempt.code} (attempt ${attempt.attempt})`
          : `(attempt ${attempt.attempt})`;
    lines.push(`  ${index + 1}. ${routeLabel(attempt.route).padEnd(width)}${attempt.outcome.padEnd(11)}${detail}`);
  });
  if (trace.attempts.length === 0) lines.push("  (no attempts)");
  const durations = cooldownDurations(trace);
  trace.cooldowns.forEach((cooldown, index) => {
    const ms = durations[index];
    lines.push(`  cooldown: ${cooldown.key} ${cooldown.reason} ${ms !== undefined ? `for ${ms}ms` : `until ${cooldown.until}`}`);
  });
  return lines.join("\n");
}

function lookupTrace(source: TraceSource): ResolvedTrace | undefined {
  const recorded = traceOf(source);
  if (recorded !== undefined) {
    if (!isSyntheticTrace(recorded)) return { trace: recorded, origin: "recorded" };
    return { trace: recorded, origin: recorded.error?.code === "routes_exhausted" ? "exhausted-error" : "attempt-list" };
  }
  if (source instanceof RoutesExhaustedError) {
    const trace = syntheticTrace(source.attempts);
    return trace === undefined ? undefined : { trace, origin: "exhausted-error" };
  }
  if (Array.isArray(source)) {
    if (source.length === 0) {
      throw new PelenAssertionError({
        message:
          "expectRoutes received an empty attempt list, so every matcher would pass or fail vacuously. " +
          "Assert on the traced call's result instead, or check the list's length first.",
        operator: "expectRoutes",
        actual: source,
        expected: "a non-empty attempt list",
      });
    }
    const trace = syntheticTrace(source as readonly AttemptRecord[], { exhausted: false });
    return trace === undefined ? undefined : { trace, origin: "attempt-list" };
  }
  return undefined;
}

function concurrencyMessage(trace: CallTrace): string {
  const overlaps = overlappingCalls(trace);
  const label = (call: { readonly id: number; readonly method: string }): string => `#${call.id} ${call.method}`;
  const tagged = (call: { readonly id: number; readonly method: string; readonly status: string }): string =>
    call.status === "pending" ? `${label(call)} [still open]` : label(call);
  const open = [trace, ...overlaps].filter((call) => call.status === "pending");
  const listed = overlaps.map(tagged);
  return (
    `call ${tagged(trace)} overlapped other router calls${listed.length > 0 ? ` (${listed.join(", ")})` : ""}, ` +
    "so its attempts cannot be attributed. " +
    (open.length > 0
      ? `A traced call stays open until it settles: drain ${open.map(label).join(", ")} (e.g. with collectStream) ` +
        "or call return() on its iterator before starting the next call. "
      : "") +
    "Await router calls sequentially, or assert on scriptedProvider(...).calls or RoutesExhaustedError.attempts instead."
  );
}

function resolveTrace(source: TraceSource): ResolvedTrace {
  const resolved = lookupTrace(source);
  if (resolved === undefined) {
    throw new PelenAssertionError({ message: NO_TRACE, operator: "expectRoutes", actual: source, expected: "a value returned or thrown by a traced Router" });
  }
  const { trace } = resolved;
  if (isRetiredTrace(trace)) {
    throw new PelenAssertionError({
      message: "cannot assert routes on a call that was still in flight when attemptRecorder().clear() was called",
      operator: "expectRoutes",
      actual: "retired",
      expected: "a call from the current recording",
      trace,
    });
  }
  if (trace.concurrent) {
    throw new PelenAssertionError({
      message: concurrencyMessage(trace),
      operator: "expectRoutes",
      actual: "concurrent",
      expected: "sequential",
      trace,
    });
  }
  if (trace.status === "pending") {
    throw new PelenAssertionError({
      message:
        `call #${trace.id} ${trace.method} is still pending, so its attempts are incomplete. ` +
        "Consume the stream (e.g. collectStream) or await the call before asserting.",
      operator: "expectRoutes",
      actual: "pending",
      expected: "a settled call",
      trace,
    });
  }
  return resolved;
}

/**
 * Starts framework-free route assertions for a traced Router result, a thrown error, a
 * `RoutesExhaustedError` from any Router, or an attempt array.
 *
 * @param source - What to inspect (see {@link TraceSource}).
 * @returns Chainable route assertions.
 * @throws {@link PelenAssertionError} When no trace is known for `source`, `source` is an empty attempt
 * array, the call was retired by `clear()`, the call overlapped others, or the call is still pending (an unconsumed stream).
 * @example
 * ```ts
 * import { createTestRouter, expectRoutes, fail, reply, scriptedProvider } from "@pelen/kit/testing";
 *
 * const t = createTestRouter({
 *   providers: [scriptedProvider("openai", [fail.rateLimited({ retryAfterMs: 5_000 })]), scriptedProvider("anthropic", [reply.text("ok")])],
 * });
 * expectRoutes(await t.router.complete({ messages: [{ role: "user", content: "hi" }] }))
 *   .toHaveAttempted(["openai", "anthropic"])
 *   .toHaveSetCooldown("openai", { reason: "rate_limited", forMs: 5_000 })
 *   .not.toHaveSkipped("anthropic");
 * ```
 */
export function expectRoutes(source: TraceSource): RouteAssertions {
  const { trace, origin } = resolveTrace(source);
  const reached = (): AttemptRecord[] => trace.attempts.filter((attempt) => attempt.outcome !== "skipped");

  const assert = (name: string, negated: boolean, check: Check): void => {
    if (check.pass !== negated) return;
    const operator = negated ? `not.${name}` : name;
    const expectedText = negated ? `not ${check.expectedText}` : check.expectedText;
    throw new PelenAssertionError({
      message: `${operator} failed: expected ${expectedText} but got ${check.actualText}\n\n${formatTrace(trace)}`,
      operator,
      expected: check.expected,
      actual: check.actual,
      trace,
    });
  };

  const attempted = (routes: readonly RouteMatcher[]): Check => {
    const matchers = routes.map(parseMatcher);
    const collapsed: Route[] = [];
    for (const attempt of reached()) {
      const previous = collapsed.at(-1);
      if (previous === undefined || routeLabel(previous) !== routeLabel(attempt.route)) collapsed.push(attempt.route);
    }
    const actual = collapsed.map(routeLabel);
    const expected = matchers.map((matcher) => matcher.label);
    return {
      pass: collapsed.length === matchers.length && matchers.every((matcher, index) => matches(collapsed[index]!, matcher)),
      expected,
      actual,
      expectedText: `[${expected.join(", ")}]`,
      actualText: `[${actual.join(", ")}]`,
    };
  };
  const attemptedTimes = (route: RouteMatcher, times: number): Check => {
    if (!Number.isInteger(times) || times < 0) throw new RangeError(`times must be a non-negative integer (received ${String(times)})`);
    const matcher = parseMatcher(route);
    const count = reached().filter((attempt) => matches(attempt.route, matcher)).length;
    return {
      pass: count === times,
      expected: times,
      actual: count,
      expectedText: `${matcher.label} attempted ${times} time(s)`,
      actualText: `${matcher.label} attempted ${count} time(s)`,
    };
  };
  const skipped = (route: RouteMatcher, reason?: SkipReason): Check => {
    const matcher = parseMatcher(route);
    const skips = trace.attempts.filter((attempt): attempt is Extract<AttemptRecord, { outcome: "skipped" }> => attempt.outcome === "skipped");
    const actual = skips.map((skip) => `${routeLabel(skip.route)} (${skip.reason})`);
    return {
      pass: skips.some((skip) => matches(skip.route, matcher) && (reason === undefined || skip.reason === reason)),
      expected: reason === undefined ? `${matcher.label}` : `${matcher.label} (${reason})`,
      actual,
      expectedText: `${matcher.label} skipped${reason === undefined ? "" : ` (${reason})`}`,
      actualText: actual.length > 0 ? `[${actual.join(", ")}]` : "no skips",
    };
  };
  const failedWith = (route: RouteMatcher, code: ErrorCode): Check => {
    const matcher = parseMatcher(route);
    const failures = trace.attempts.filter((attempt): attempt is Extract<AttemptRecord, { outcome: "failed" }> => attempt.outcome === "failed");
    const actual = failures.map((failure) => `${routeLabel(failure.route)}: ${failure.code}`);
    return {
      pass: failures.some((failure) => matches(failure.route, matcher) && failure.code === code),
      expected: `${matcher.label}: ${code}`,
      actual,
      expectedText: `${matcher.label} failed with ${code}`,
      actualText: actual.length > 0 ? `[${actual.join(", ")}]` : "no failures",
    };
  };
  const succeededOn = (route: RouteMatcher): Check => {
    const matcher = parseMatcher(route);
    const success = trace.attempts.find((attempt) => attempt.outcome === "succeeded");
    return {
      pass: success !== undefined && matches(success.route, matcher),
      expected: matcher.label,
      actual: success === undefined ? null : routeLabel(success.route),
      expectedText: `success on ${matcher.label}`,
      actualText: success === undefined ? `no successful attempt (${trace.status})` : `success on ${routeLabel(success.route)}`,
    };
  };
  const unsupported = (operator: string, message: string, expected: unknown): never => {
    throw new PelenAssertionError({ message: `${operator} failed: ${message}\n\n${formatTrace(trace)}`, operator, expected, actual: origin, trace });
  };
  const setCooldown = (providerOrKey: string, expected: CooldownExpectation = {}, negated = false): Check => {
    if (origin !== "recorded") {
      unsupported(
        negated ? "not.toHaveSetCooldown" : "toHaveSetCooldown",
        `${origin === "attempt-list" ? "an attempt list" : "a RoutesExhaustedError from an untraced Router"} carries no cooldowns; ` +
          "build the Router with traceRouter() or createTestRouter() to assert on cooldowns",
        { providerOrKey, ...expected },
      );
    }
    const durations = cooldownDurations(trace);
    const entries = trace.cooldowns.map((cooldown, index) => ({ cooldown, ms: durations[index] }));
    const actual = entries.map(({ cooldown, ms }) => `${cooldown.key} ${cooldown.reason} ${ms ?? "?"}ms`);
    return {
      pass: entries.some(
        ({ cooldown, ms }) =>
          (cooldown.key === providerOrKey || cooldown.provider === providerOrKey) &&
          (expected.reason === undefined || cooldown.reason === expected.reason) &&
          (expected.forMs === undefined || ms === expected.forMs),
      ),
      expected: { providerOrKey, ...expected },
      actual,
      expectedText:
        `a cooldown for ${providerOrKey}` +
        (expected.reason === undefined ? "" : ` (${expected.reason})`) +
        (expected.forMs === undefined ? "" : ` of ${expected.forMs}ms`),
      actualText: actual.length > 0 ? `[${actual.join(", ")}]` : "no cooldowns",
    };
  };
  const exhausted = (): Check => {
    if (origin === "attempt-list") {
      unsupported(
        "toHaveExhaustedRoutes",
        "an attempt list carries no call outcome; pass the thrown RoutesExhaustedError (or a traced call's result) instead",
        "routes_exhausted",
      );
    }
    const actualText =
      trace.status === "succeeded" ? "call succeeded" : trace.status === "pending" ? "call pending" : `failed with ${trace.error?.code ?? "internal"}`;
    return {
      pass: trace.status === "failed" && trace.error?.code === "routes_exhausted",
      expected: "routes_exhausted",
      actual: trace.status === "failed" ? (trace.error?.code ?? "internal") : trace.status,
      expectedText: "routes_exhausted",
      actualText,
    };
  };

  const negated: NegatedRouteAssertions = {
    toHaveAttempted(routes) {
      assert("toHaveAttempted", true, attempted(routes));
      return positive;
    },
    toHaveSkipped(route, reason) {
      assert("toHaveSkipped", true, skipped(route, reason));
      return positive;
    },
    toHaveFailedWith(route, code) {
      assert("toHaveFailedWith", true, failedWith(route, code));
      return positive;
    },
    toHaveSucceededOn(route) {
      assert("toHaveSucceededOn", true, succeededOn(route));
      return positive;
    },
    toHaveSetCooldown(providerOrKey, expected) {
      assert("toHaveSetCooldown", true, setCooldown(providerOrKey, expected, true));
      return positive;
    },
  };
  const positive: RouteAssertions = {
    trace,
    not: negated,
    toHaveAttempted(routes) {
      assert("toHaveAttempted", false, attempted(routes));
      return positive;
    },
    toHaveAttemptedTimes(route, times) {
      assert("toHaveAttemptedTimes", false, attemptedTimes(route, times));
      return positive;
    },
    toHaveSkipped(route, reason) {
      assert("toHaveSkipped", false, skipped(route, reason));
      return positive;
    },
    toHaveFailedWith(route, code) {
      assert("toHaveFailedWith", false, failedWith(route, code));
      return positive;
    },
    toHaveSucceededOn(route) {
      assert("toHaveSucceededOn", false, succeededOn(route));
      return positive;
    },
    toHaveSetCooldown(providerOrKey, expected) {
      assert("toHaveSetCooldown", false, setCooldown(providerOrKey, expected));
      return positive;
    },
    toHaveExhaustedRoutes() {
      assert("toHaveExhaustedRoutes", false, exhausted());
      return positive;
    },
  };
  return positive;
}
