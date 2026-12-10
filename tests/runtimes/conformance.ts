import {
  PelenAssertionError,
  PelenScriptError,
  collectStream,
  createTestRouter,
  expectRoutes,
  fail,
  formatTrace,
  recordingEvalStore,
  reply,
  runChatTurn,
  scriptedJudge,
  scriptedProvider,
  scriptedScorer,
  scriptedSystemProbe,
  systemSnapshot,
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

type EvalStoreInner = Parameters<typeof recordingEvalStore>[0];
type ScorerContext = Parameters<ReturnType<typeof scriptedScorer>>[0];

const EVAL_STORE_METHODS = [
  "listDatasets", "getDataset", "saveDataset", "deleteDataset",
  "listCases", "getCase", "upsertCases", "deleteCase",
  "listScorers", "getScorer", "saveScorer", "deleteScorer",
  "listRuns", "getRun", "saveRun", "deleteRun",
  "listCaseResults", "saveCaseResult", "listHumanReviews", "saveHumanReview",
] as const;

/** A hermetic inner EvalStore: `list*` resolve `[]`, everything else resolves `null`. */
function emptyEvalStore(): EvalStoreInner {
  return Object.fromEntries(
    EVAL_STORE_METHODS.map((method) => [method, async () => (method.startsWith("list") ? [] : null)]),
  ) as unknown as EvalStoreInner;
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
  {
    name: "fails an expectRoutes assertion with PelenAssertionError carrying the trace",
    async run() {
      const t = createTestRouter({
        providers: [scriptedProvider("openai", [reply.text("ok")]), scriptedProvider("anthropic")],
      });
      const result = await t.router.complete(ask);
      let thrown: unknown;
      try {
        expectRoutes(result).toHaveSucceededOn("anthropic");
      } catch (error) {
        thrown = error;
      }
      check(thrown instanceof PelenAssertionError, "a failed route assertion must throw PelenAssertionError");
      check(thrown.trace !== undefined, "the assertion error must carry the Attempt Trace");
      const traceText = formatTrace(thrown.trace);
      check(thrown.message.includes(traceText), `message must embed the trace, got ${JSON.stringify(thrown.message)}`);
      check(thrown.message.includes("openai"), "message must name the provider that actually succeeded");
      check(thrown.actual !== undefined && thrown.expected !== undefined, "actual and expected must be present");
      check(thrown.showDiff === true, "showDiff must be set for runner diffs");
      t.verify();
    },
  },
  {
    name: "drives the eval and system seam fakes and a reply.object completeObject",
    async run() {
      const judge = scriptedJudge([{ score: 0.9, reason: "Polite." }]);
      const judgeSchema = {
        name: "verdict",
        jsonSchema: { type: "object" },
        validate: (value: unknown) => value as { score: number; reason: string },
      };
      const verdict = await judge.completeObject({ ...ask, schema: judgeSchema });
      check(verdict.value.score === 0.9 && verdict.value.reason === "Polite.", `judge returned ${JSON.stringify(verdict.value)}`);
      check(judge.calls.length === 1 && judge.calls[0]?.schemaName === "verdict" && judge.remaining === 0, "judge must record one call");

      const scorer = scriptedScorer([0.4]);
      const now = "2026-01-01T00:00:00.000Z";
      const ctx: ScorerContext = {
        evalCase: { id: "case-1", datasetId: "ds-1", input: { prompt: "hi" }, createdAt: now, updatedAt: now },
        output: { text: "hello", latencyMs: 0 },
        spec: { id: "s-1", name: "Scripted", kind: "contains", weight: 1, threshold: 0.5, hardFail: true, enabled: true, config: {} },
        signal: new AbortController().signal,
      };
      const scored = await scorer(ctx);
      check(scored.score === 0.4 && scored.passed === false && scored.hardFail === true, `scorer returned ${JSON.stringify(scored)}`);
      check(scorer.calls.length === 1 && scorer.remaining === 0, "scorer must record one call");

      const probe = scriptedSystemProbe([systemSnapshot({ cpu: { usagePercent: 42 } })]);
      const snapshot = await probe.sample();
      check(snapshot.cpu.usagePercent === 42, `probe returned cpu ${snapshot.cpu.usagePercent}`);
      check(probe.calls.length === 1 && probe.remaining === 0, "probe must record one call");

      const store = recordingEvalStore(emptyEvalStore());
      const datasets = await store.listDatasets();
      check(datasets.length === 0, "inner store must answer listDatasets");
      check(store.calls.length === 1 && store.calls[0]?.method === "listDatasets", `store recorded ${JSON.stringify(store.calls)}`);

      const t = createTestRouter({ providers: [scriptedProvider("openai", [reply.object({ ok: true })])] });
      const schema = { name: "ok", jsonSchema: { type: "object" }, validate: (value: unknown) => value as { ok: boolean } };
      const completion = await t.router.completeObject({ ...ask, schema });
      check(completion.value.ok === true, `completeObject returned ${JSON.stringify(completion.value)}`);
      expectRoutes(completion).toHaveSucceededOn("openai");
      t.verify();
    },
  },
];
