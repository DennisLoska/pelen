import { RoutesExhaustedError } from "../ai/errors.js";
import type { Cooldown, ErrorCode, Route } from "../ai/types.js";
import { PelenAssertionError } from "./errors.js";
import {
  cooldownDurations,
  isSyntheticTrace,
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
  /** Cooldown reason. @default undefined (any reason) */
  readonly reason?: Cooldown["reason"];
  /** Exact duration in ms (cooldown `until` minus the time it was set). @default undefined (any duration) */
  readonly forMs?: number;
}

/** Negated matchers; each returns the positive assertions so chains continue. */
export interface NegatedRouteAssertions {
  /**
   * Fails when the transport-reaching route sequence matches `routes`.
   * @param routes - Route sequence that must not match.
   * @returns The positive assertions.
   * @throws {PelenAssertionError} When the sequence matches.
   * @throws {TypeError} On a malformed matcher.
   */
  toHaveAttempted(routes: readonly RouteMatcher[]): RouteAssertions;
  /**
   * Fails when `route` was skipped (for `reason`, when given).
   * @param route - Route matcher.
   * @param reason - Skip reason. @default undefined (any reason)
   * @returns The positive assertions.
   * @throws {PelenAssertionError} When a matching skip exists.
   */
  toHaveSkipped(route: RouteMatcher, reason?: SkipReason): RouteAssertions;
  /**
   * Fails when `route` failed with `code`.
   * @param route - Route matcher.
   * @param code - Error code.
   * @returns The positive assertions.
   * @throws {PelenAssertionError} When a matching failure exists.
   */
  toHaveFailedWith(route: RouteMatcher, code: ErrorCode): RouteAssertions;
  /**
   * Fails when the call succeeded on `route`.
   * @param route - Route matcher.
   * @returns The positive assertions.
   * @throws {PelenAssertionError} When the call succeeded there.
   */
  toHaveSucceededOn(route: RouteMatcher): RouteAssertions;
  /**
   * Fails when a matching cooldown was set.
   * @param providerOrKey - Provider id or quota-scope key.
   * @param expected - Optional reason and exact duration. @default undefined (any cooldown)
   * @returns The positive assertions.
   * @throws {PelenAssertionError} When a matching cooldown exists.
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
   * @throws {PelenAssertionError} On mismatch.
   * @throws {TypeError} On a malformed matcher.
   */
  toHaveAttempted(routes: readonly RouteMatcher[]): RouteAssertions;
  /**
   * Asserts how many attempts (retries included) reached `route`.
   * @param route - Route matcher.
   * @param times - Expected non-negative integer count.
   * @returns These assertions.
   * @throws {PelenAssertionError} On mismatch.
   * @throws {RangeError} When `times` is not a non-negative integer.
   */
  toHaveAttemptedTimes(route: RouteMatcher, times: number): RouteAssertions;
  /**
   * Asserts `route` was skipped, optionally for `reason`.
   * @param route - Route matcher.
   * @param reason - Skip reason. @default undefined (any reason)
   * @returns These assertions.
   * @throws {PelenAssertionError} When no matching skip exists.
   */
  toHaveSkipped(route: RouteMatcher, reason?: SkipReason): RouteAssertions;
  /**
   * Asserts an attempt on `route` failed with `code`.
   * @param route - Route matcher.
   * @param code - Expected error code.
   * @returns These assertions.
   * @throws {PelenAssertionError} When no matching failure exists.
   */
  toHaveFailedWith(route: RouteMatcher, code: ErrorCode): RouteAssertions;
  /**
   * Asserts the call succeeded on `route`.
   * @param route - Route matcher.
   * @returns These assertions.
   * @throws {PelenAssertionError} When the call did not succeed there.
   */
  toHaveSucceededOn(route: RouteMatcher): RouteAssertions;
  /**
   * Asserts the call set a cooldown whose key or provider is `providerOrKey`.
   * @param providerOrKey - Provider id or quota-scope key.
   * @param expected - Optional reason and exact duration.
   * @returns These assertions.
   * @throws {PelenAssertionError} When no matching cooldown exists.
   */
  toHaveSetCooldown(providerOrKey: string, expected?: CooldownExpectation): RouteAssertions;
  /**
   * Asserts the call failed with `routes_exhausted`.
   * @returns These assertions.
   * @throws {PelenAssertionError} Otherwise.
   */
  toHaveExhaustedRoutes(): RouteAssertions;
}

const NO_TRACE = "no attempt trace recorded for this value; use createTestRouter() or traceRouter()";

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

function resolveTrace(source: TraceSource): CallTrace {
  const trace =
    traceOf(source) ??
    (source instanceof RoutesExhaustedError
      ? syntheticTrace(source.attempts)
      : Array.isArray(source)
        ? syntheticTrace(source as readonly AttemptRecord[])
        : undefined);
  if (trace === undefined) {
    throw new PelenAssertionError({ message: NO_TRACE, operator: "expectRoutes", actual: source, expected: "a value returned or thrown by a traced Router" });
  }
  if (trace.concurrent) {
    throw new PelenAssertionError({
      message:
        `call #${trace.id} ${trace.method} overlapped other router calls, so its attempts cannot be attributed. ` +
        "Await router calls sequentially, or assert on scriptedProvider(...).calls or RoutesExhaustedError.attempts instead.",
      operator: "expectRoutes",
      actual: "concurrent",
      expected: "sequential",
      trace,
    });
  }
  return trace;
}

/**
 * Starts framework-free route assertions for a traced Router result, a thrown error, a
 * `RoutesExhaustedError` from any Router, or an attempt array.
 *
 * @param source - What to inspect (see {@link TraceSource}).
 * @returns Chainable route assertions.
 * @throws {PelenAssertionError} When no trace is known for `source`, or the call overlapped others.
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
  const trace = resolveTrace(source);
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
  const setCooldown = (providerOrKey: string, expected: CooldownExpectation = {}): Check => {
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
      assert("toHaveSetCooldown", true, setCooldown(providerOrKey, expected));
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
