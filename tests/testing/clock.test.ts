import { describe, expect, it } from "vitest";

import { createRouter } from "../../src/ai/router/router.js";
import { TEST_EPOCH_MS, testClock } from "../../src/testing/clock.js";
import { fail, reply } from "../../src/testing/outcomes.js";
import { scriptedProvider } from "../../src/testing/provider.js";

describe("testClock", () => {
  it("starts at TEST_EPOCH_MS (2026-01-01T00:00:00Z) and moves only forward", () => {
    const clock = testClock();
    expect(TEST_EPOCH_MS).toBe(Date.UTC(2026, 0, 1));
    expect(clock.now()).toBe(TEST_EPOCH_MS);
    clock.advance(1_500);
    expect(clock.now()).toBe(TEST_EPOCH_MS + 1_500);
    clock.set(TEST_EPOCH_MS + 10_000);
    const { now } = clock;
    expect(now()).toBe(TEST_EPOCH_MS + 10_000);
  });

  it("rejects negative, non-finite and backwards moves with RangeError", () => {
    const clock = testClock({ start: 1_000 });
    expect(() => clock.advance(-1)).toThrow(RangeError);
    expect(() => clock.advance(Number.NaN)).toThrow(RangeError);
    expect(() => clock.advance(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => clock.set(999)).toThrow(RangeError);
    expect(() => clock.set(Number.NaN)).toThrow(RangeError);
    expect(() => testClock({ start: Number.NaN })).toThrow(RangeError);
    expect(clock.now()).toBe(1_000);
  });

  it("auto-advances on sleep and records every requested delay", async () => {
    const clock = testClock({ start: 0 });
    await clock.sleep(250);
    await clock.sleep(0);
    expect(clock.now()).toBe(250);
    expect(clock.sleeps).toEqual([250, 0]);
    expect(clock.pendingSleeps).toBe(0);
    await expect(clock.sleep(-5)).rejects.toThrow(RangeError);
  });

  it("holds manual sleeps until advance() or set() passes their wake time", async () => {
    const clock = testClock({ start: 0, autoAdvance: false });
    const woke: string[] = [];
    const late = clock.sleep(200).then(() => woke.push("late"));
    const early = clock.sleep(100).then(() => woke.push("early"));
    expect(clock.pendingSleeps).toBe(2);
    clock.advance(99);
    await Promise.resolve();
    expect(woke).toEqual([]);
    clock.advance(1);
    await early;
    expect(woke).toEqual(["early"]);
    clock.set(200);
    await late;
    expect(woke).toEqual(["early", "late"]);
    expect(clock.pendingSleeps).toBe(0);
    await clock.sleep(0);
    expect(clock.sleeps).toEqual([200, 100, 0]);
  });

  it("settles a sleep early when its signal aborts, without moving time", async () => {
    const clock = testClock({ autoAdvance: false });
    const controller = new AbortController();
    const pending = clock.sleep(60_000, controller.signal);
    controller.abort();
    await pending;
    expect(clock.pendingSleeps).toBe(0);
    const aborted = new AbortController();
    aborted.abort();
    await testClock().sleep(5, aborted.signal);
    expect(clock.now()).toBe(TEST_EPOCH_MS);
  });

  it("drives Router retry backoff through Clock.sleep", async () => {
    const clock = testClock();
    const router = createRouter({
      providers: [scriptedProvider("primary", [fail.timeout(), fail.timeout(), reply.text("ok")])],
      policy: { retry: { maxRetries: 2, baseDelayMs: 100, maxDelayMs: 1_000 } },
      clock,
    });
    await expect(router.complete({ messages: [{ role: "user", content: "hi" }] })).resolves.toMatchObject({ text: "ok" });
    expect(clock.sleeps).toEqual([100, 200]);
    expect(clock.now()).toBe(TEST_EPOCH_MS + 300);
  });
});
