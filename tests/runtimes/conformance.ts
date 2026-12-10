import {
  PelenScriptError,
  collectStream,
  createTestRouter,
  expectRoutes,
  fail,
  reply,
  runChatTurn,
  scriptedProvider,
  testSessionStore,
} from "../../dist/testing/index.js";

/** One runtime-agnostic check; runners wrap `run` in their own `test()`. */
export interface ConformanceCase {
  readonly name: string;
  run(): Promise<void>;
}

const ask = { messages: [{ role: "user" as const, content: "hi" }] };

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`conformance check failed: ${message}`);
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

export const cases: readonly ConformanceCase[] = [
  {
    name: "falls down a three-provider ladder and recovers when the cooldown expires",
    async run() {
      const t = createTestRouter({
        providers: [
          scriptedProvider("opencode-go", [fail.rateLimited({ retryAfterMs: 30_000 }), reply.text("go is back")]),
          scriptedProvider("openai", [fail.unavailable()]),
          scriptedProvider("anthropic", [reply.text("claude"), reply.text("claude again")]),
        ],
      });
      expectRoutes(await t.router.complete(ask)).toHaveAttempted(["opencode-go", "openai", "anthropic"]).toHaveSucceededOn("anthropic");
      t.clock.advance(29_999);
      expectRoutes(await t.router.complete(ask)).toHaveSkipped("opencode-go", "cooldown").toHaveSucceededOn("anthropic");
      t.clock.advance(1);
      expectRoutes(await t.router.complete(ask)).toHaveSucceededOn("opencode-go");
      t.verify();
    },
  },
  {
    name: "runs retry backoff on the Test Clock",
    async run() {
      const t = createTestRouter({
        providers: [scriptedProvider("openai", [fail.timeout(), fail.timeout(), reply.text("ok")])],
        policy: { retry: { maxRetries: 2, baseDelayMs: 100, maxDelayMs: 1_000 } },
      });
      expectRoutes(await t.router.complete(ask)).toHaveAttemptedTimes("openai", 3).toHaveSucceededOn("openai");
      check(t.clock.sleeps.join(",") === "100,200", `sleeps were [${t.clock.sleeps.join(",")}]`);
      t.verify();
    },
  },
  {
    name: "commits a stream cut after partial text: no fallback, cooldown set",
    async run() {
      const t = createTestRouter({ providers: [scriptedProvider("openai", [fail.streamCut("Hel")]), scriptedProvider("anthropic")] });
      const collected = await collectStream(t.router.stream(ask));
      check(collected.text === "Hel", `text was ${JSON.stringify(collected.text)}`);
      check(collected.error !== undefined, "a committed stream cut must surface an error");
      expectRoutes(collected)
        .toHaveFailedWith("openai", "provider_unavailable")
        .toHaveSetCooldown("openai")
        .not.toHaveAttempted(["openai", "anthropic"]);
      t.verify();
    },
  },
  {
    name: "raises invalid_output for malformed structured output without falling back",
    async run() {
      const t = createTestRouter({ providers: [scriptedProvider("openai", [reply.invalidJson()]), scriptedProvider("anthropic")] });
      const schema = { name: "ok", jsonSchema: { type: "object" }, validate: (value: unknown) => value as { ok: boolean } };
      const error = await rejection(t.router.completeObject({ ...ask, schema }));
      expectRoutes(error).toHaveFailedWith("openai", "invalid_output").not.toHaveAttempted(["openai", "anthropic"]);
      t.verify();
    },
  },
  {
    name: "surfaces exhausted scripts as PelenScriptError in strict mode",
    async run() {
      const t = createTestRouter({ providers: [scriptedProvider("openai", [])] });
      const error = await rejection(t.router.complete(ask));
      check(error instanceof PelenScriptError, "strict mode must rethrow PelenScriptError");
    },
  },
  {
    name: "times out a hanging provider and falls back",
    async run() {
      const t = createTestRouter({
        providers: [scriptedProvider("openai", [fail.hang()], { timeoutMs: 25 }), scriptedProvider("anthropic", [reply.text("ok")])],
      });
      expectRoutes(await t.router.complete(ask)).toHaveFailedWith("openai", "timeout").toHaveSucceededOn("anthropic");
      check(t.provider("openai").calls[0]?.aborted === true, "the hung call must observe the abort");
      t.verify();
    },
  },
  {
    name: "streams a chat turn through the real chat handler",
    async run() {
      const t = createTestRouter({
        providers: [scriptedProvider("openai", [fail.rateLimited()]), scriptedProvider("anthropic", [reply.text("Hello")])],
      });
      const turn = await runChatTurn({ router: t.router, store: testSessionStore() }, { message: { content: "hi" } });
      check(
        turn.status === 200 && turn.text === "Hello" && turn.sessionId === "session-1",
        `unexpected chat turn ${JSON.stringify({ status: turn.status, text: turn.text, sessionId: turn.sessionId })}`,
      );
      t.verify();
    },
  },
];
