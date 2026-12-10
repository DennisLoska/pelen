import type { Clock } from "../ai/types.js";

/** Default Test Clock start: 2026-01-01T00:00:00.000Z in Unix epoch milliseconds. */
export const TEST_EPOCH_MS = 1_767_225_600_000;

/** Options for {@link testClock}. */
export interface TestClockOptions {
  /** Initial time in Unix epoch milliseconds. @default TEST_EPOCH_MS */
  readonly start?: number;
  /**
   * `true`: `sleep(ms)` advances the clock by `ms` and resolves on the next microtask.
   * `false`: sleeps stay pending until `advance()`/`set()` reaches their wake time or their signal aborts.
   * @default true
   */
  readonly autoAdvance?: boolean;
}

/** A manually driven Router {@link Clock}; every method is bound, so `{ now }` destructures safely. */
export interface TestClock extends Required<Clock> {
  /** Current test time in Unix epoch milliseconds. */
  readonly now: () => number;
  /**
   * Records `ms` in `sleeps`, then advances (auto mode) or waits for the clock to reach the wake time.
   * Settles early, without moving time, when `signal` aborts.
   * @param ms - Delay in milliseconds.
   * @param signal - Optional abort signal.
   * @returns A promise that resolves once the clock reaches the wake time or `signal` aborts. A negative
   * or non-finite `ms` returns a promise rejected with `RangeError` (it never throws synchronously,
   * unlike `advance()` and `set()`).
   */
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  /**
   * Moves time forward and wakes every due sleeper.
   * @param ms - Milliseconds to advance.
   * @throws {RangeError} When `ms` is negative or not finite.
   */
  advance(ms: number): void;
  /**
   * Jumps to an absolute time and wakes every due sleeper.
   * @param epochMs - Target time in Unix epoch milliseconds.
   * @throws {RangeError} When `epochMs` is not finite or earlier than the current time.
   */
  set(epochMs: number): void;
  /** Every delay passed to `sleep()`, in call order (a copy). */
  readonly sleeps: readonly number[];
  /** Number of sleeps still waiting (always 0 in auto-advance mode). */
  readonly pendingSleeps: number;
}

interface Sleeper {
  readonly wakeAt: number;
  readonly wake: () => void;
}

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number (received ${String(value)})`);
  }
}

/**
 * Creates a Test Clock for `RouterConfig.clock`, `memoryCooldownStore({ now })`,
 * `testSessionStore({ now })` and `createSystemSampler({ now })`. Time only moves forward.
 *
 * @param options - Start time and sleep mode.
 * @returns A bound, forward-only Test Clock.
 * @throws {RangeError} When `options.start` is not finite.
 * @example
 * ```ts
 * import { TEST_EPOCH_MS, testClock } from "@pelen/kit/testing";
 *
 * const clock = testClock();
 * clock.advance(30_000);
 * console.log(clock.now() === TEST_EPOCH_MS + 30_000); // true
 * ```
 */
export function testClock(options: TestClockOptions = {}): TestClock {
  const start = options.start ?? TEST_EPOCH_MS;
  assertFinite(start, "testClock: start");
  const autoAdvance = options.autoAdvance ?? true;
  let current = start;
  const sleeps: number[] = [];
  const sleepers = new Set<Sleeper>();

  const wakeDue = (): void => {
    const due = [...sleepers].filter((sleeper) => sleeper.wakeAt <= current).sort((a, b) => a.wakeAt - b.wakeAt);
    for (const sleeper of due) sleeper.wake();
  };
  const moveTo = (next: number): void => {
    current = next;
    wakeDue();
  };

  const now = (): number => current;
  const advance = (ms: number): void => {
    assertFinite(ms, "testClock.advance: ms");
    if (ms < 0) throw new RangeError(`testClock.advance: ms must not be negative (received ${ms})`);
    moveTo(current + ms);
  };
  const set = (epochMs: number): void => {
    assertFinite(epochMs, "testClock.set: epochMs");
    if (epochMs < current) {
      throw new RangeError(`testClock.set: cannot move time backwards from ${current} to ${epochMs}`);
    }
    moveTo(epochMs);
  };
  const sleep = (ms: number, signal?: AbortSignal): Promise<void> => {
    if (!Number.isFinite(ms) || ms < 0) {
      return Promise.reject(new RangeError(`testClock.sleep: ms must be a finite, non-negative number (received ${String(ms)})`));
    }
    sleeps.push(ms);
    if (signal?.aborted) return Promise.resolve();
    if (autoAdvance) {
      moveTo(current + ms);
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const onAbort = (): void => sleeper.wake();
      const sleeper: Sleeper = {
        wakeAt: current + ms,
        wake: () => {
          sleepers.delete(sleeper);
          signal?.removeEventListener("abort", onAbort);
          resolve();
        },
      };
      sleepers.add(sleeper);
      signal?.addEventListener("abort", onAbort, { once: true });
      wakeDue();
    });
  };

  return {
    now,
    sleep,
    advance,
    set,
    get sleeps() {
      return Object.freeze([...sleeps]);
    },
    get pendingSleeps() {
      return sleepers.size;
    },
  };
}
