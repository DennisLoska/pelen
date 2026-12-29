import { describe, expect, it, vi } from "vitest";

import {
  createEvalClient,
  EVAL_PROTOCOL_HEADER,
  EVAL_PROTOCOL_VERSION,
  EvalClientError,
  type EvalCaseDraft,
  type EvalEvent,
  type EvalScorerSpec,
} from "../../src/eval/index.js";
import {
  createDefaultScorerRegistry,
  createEvalEngine,
  createEvalHandler,
  createEvalSSEHandler,
  createFunctionTarget,
  createPassthroughTarget,
  createRecordMapperAdapter,
  defineCustomScorer,
  EvalEngineError,
  memoryEvalStore,
  type EvalEngine,
  type EvalStore,
} from "../../src/eval/server/index.js";
import { createRunStreamHub } from "../../src/eval/server/run-streams.js";
import { validateStartRunRequest } from "../../src/eval/server/validation.js";
import { deferred } from "../helpers/async.js";
import {
  collectSSEEvents,
  createFetchFromHandler,
  hangUntilAborted,
  makeCaseResult,
  makeDataset,
  makeJudgeRouter,
  makeRun,
  makeScorerResult,
  makeSpec,
  requestTo,
  runToCompletion,
  waitForRunCompletion,
} from "./helpers.js";

/** A soft `contains` scorer; each test overrides the fields it depends on. */
function makeScorer(overrides: Partial<EvalScorerSpec> = {}): EvalScorerSpec {
  return makeSpec("contains", { id: "scorer-contains", name: "Contains Expected", ...overrides });
}

const passTarget = () => createPassthroughTarget({ id: "pass", name: "Pass" });

/** One case whose passthrough output matches its expected text. */
function echoCase(text: string, overrides: Partial<EvalCaseDraft> = {}): EvalCaseDraft {
  return { input: { prompt: "p", variables: { output: text } }, expected: { text }, ...overrides };
}

/** Engine with the passthrough target, one echo case and one exact-match scorer. */
async function echoSuite(scorerId: string, store: EvalStore = memoryEvalStore()) {
  const engine = createEvalEngine({ store, targets: [passTarget()] });
  const ds = await engine.createDataset({ name: "Echo Suite" });
  await engine.upsertCases(ds.id, [echoCase("hi", { id: "c1", externalId: "c1" })]);
  await engine.saveScorer(makeScorer({ id: scorerId, kind: "exact_match" }));
  const startRequest = { datasetId: ds.id, targetId: "pass", scorerIds: [scorerId] };
  return { engine, ds, startRequest };
}

describe("createEvalEngine", () => {
  it("manages dataset CRUD and monotonically increments dataset.revision on case mutations", async () => {
    const adapter = createRecordMapperAdapter<{ extId: string; prompt: string; answer: string }>({
      id: "records",
      name: "Records Mapper",
      mapRecord: (rec) => ({
        externalId: rec.extId,
        input: { prompt: rec.prompt },
        expected: { text: rec.answer },
      }),
    });

    const engine = createEvalEngine({
      store: memoryEvalStore(),
      adapters: [adapter],
    });

    const created = await engine.createDataset({
      name: "Music Guardrails",
      description: "Prompt & refusal suite",
      tags: ["music", "guardrails"],
    });
    expect(created.revision).toBe(1);
    expect(created.baselineRunId).toBeNull();

    const listed = await engine.listDatasets();
    expect(listed.map((d) => d.id)).toContain(created.id);

    const upserted1 = await engine.upsertCases(created.id, [
      {
        externalId: "case-ext-1",
        input: { prompt: "Play chill lo-fi" },
        expected: { text: "Playing chill lo-fi" },
      },
      {
        externalId: "case-ext-2",
        input: { prompt: "Queue Miles Davis" },
        expected: { text: "Queued Miles Davis" },
      },
    ]);
    expect(upserted1).toHaveLength(2);
    const afterUpsert1 = await engine.getDataset(created.id);
    expect(afterUpsert1.revision).toBe(2);
    expect(afterUpsert1.caseCount).toBe(2);

    // Updating an existing case by externalId still bumps revision monotonically.
    await engine.upsertCases(created.id, [
      {
        externalId: "case-ext-1",
        input: { prompt: "Play chill lo-fi beats" },
        expected: { text: "Playing chill lo-fi beats" },
      },
    ]);
    const afterUpsert2 = await engine.getDataset(created.id);
    expect(afterUpsert2.revision).toBe(3);
    expect(afterUpsert2.caseCount).toBe(2);

    // Deleting a case bumps revision monotonically.
    await engine.deleteCase(created.id, upserted1[1]!.id);
    const afterDelete = await engine.getDataset(created.id);
    expect(afterDelete.revision).toBe(4);
    expect(afterDelete.caseCount).toBe(1);

    // JSONL import bumps revision monotonically.
    const jsonl = JSON.stringify({
      externalId: "jsonl-1",
      input: { prompt: "Find ambient jazz" },
      expected: { text: "Ambient jazz" },
    });
    const imported = await engine.importJsonl(created.id, jsonl);
    expect(imported.imported).toBe(1);
    expect(imported.dataset.revision).toBe(5);

    // Adapter ingestion bumps revision monotonically.
    const ingestSummary = await engine.ingest(created.id, "records", [
      { extId: "rec-1", prompt: "Skip track", answer: "Skipped" },
    ]);
    expect(ingestSummary.datasetRevision).toBe(6);

    await engine.deleteDataset(created.id);
    await expect(engine.getDataset(created.id)).rejects.toMatchObject({
      status: 404,
      code: "not_found",
    });
  });

  it("pins immutable datasetRevision/scorerIds/targetId/config, clamps concurrency 1..16, and enforces maxActiveRuns with 429", async () => {
    let activeNow = 0;
    let peakActive = 0;
    let executions = 0;
    const started = Array.from({ length: 4 }, () => deferred());
    const gates = Array.from({ length: 4 }, () => deferred());

    const gatedTarget = createFunctionTarget({
      id: "gated-target",
      name: "Gated Target",
      execute: async (evalCase) => {
        const index = executions++;
        activeNow += 1;
        peakActive = Math.max(peakActive, activeNow);
        started[index]!.resolve();
        await gates[index]!.promise;
        activeNow -= 1;
        return { text: evalCase.expected?.text ?? "ok", latencyMs: 5 };
      },
    });

    const engine = createEvalEngine({
      store: memoryEvalStore(),
      targets: [gatedTarget],
      maxActiveRuns: 1,
    });

    const ds = await engine.createDataset({ name: "Concurrency Suite" });
    await engine.upsertCases(
      ds.id,
      Array.from({ length: 4 }, (_, i) => ({
        externalId: `c-${i + 1}`,
        input: { prompt: `prompt ${i + 1}` },
        expected: { text: `answer ${i + 1}` },
      })),
    );
    const revBeforeRun = (await engine.getDataset(ds.id)).revision;

    const scorer = await engine.saveScorer(
      makeScorer({ id: "exact-1", name: "Exact", kind: "exact_match" }),
    );

    // Concurrency 0 clamps to 1; also verify maxActiveRuns blocks a second concurrent run.
    const run1 = await engine.startRun({
      datasetId: ds.id,
      targetId: "gated-target",
      scorerIds: [scorer.id],
      config: { concurrency: 0, passThreshold: 0.8 },
    });

    expect(run1.datasetRevision).toBe(revBeforeRun);
    expect(run1.scorerIds).toEqual([scorer.id]);
    expect(run1.targetId).toBe("gated-target");
    expect(run1.config.concurrency).toBe(1);

    // Mutating the dataset while the run is in progress does not alter run1.datasetRevision.
    await engine.upsertCases(ds.id, [
      { externalId: "c-extra", input: { prompt: "late addition" }, expected: { text: "late" } },
    ]);
    expect((await engine.getDataset(ds.id)).revision).toBe(revBeforeRun + 1);

    // Second run while run1 is active must reject with EvalEngineError(429, "rate_limited").
    const overflowErr = await engine
      .startRun({
        datasetId: ds.id,
        targetId: "gated-target",
        scorerIds: [scorer.id],
      })
      .catch((err: unknown) => err);
    expect(overflowErr).toBeInstanceOf(EvalEngineError);
    expect((overflowErr as EvalEngineError).status).toBe(429);
    expect((overflowErr as EvalEngineError).code).toBe("rate_limited");

    // Release all gated cases one by one.
    for (const [index, gate] of gates.entries()) {
      await started[index]!.promise;
      gate.resolve();
    }

    const detail1 = await waitForRunCompletion(engine, run1.id);
    expect(detail1.run.status).toBe("completed");
    expect(detail1.run.datasetRevision).toBe(revBeforeRun);
    expect(detail1.results).toHaveLength(4);
    expect(peakActive).toBe(1);

    // Concurrency > 16 clamps to 16; run2 is now allowed since run1 finished.
    const fastTarget = createPassthroughTarget({ id: "pass", name: "Pass" });
    const engine2 = createEvalEngine({
      store: memoryEvalStore(),
      targets: [fastTarget],
      maxActiveRuns: 2,
    });
    const ds2 = await engine2.createDataset({ name: "Clamp High" });
    await engine2.upsertCases(ds2.id, [
      { input: { prompt: "hi", variables: { output: "hello" } }, expected: { text: "hello" } },
    ]);
    await engine2.saveScorer(makeScorer({ id: "s-exact", kind: "exact_match" }));
    const runHigh = await engine2.startRun({
      datasetId: ds2.id,
      targetId: "pass",
      scorerIds: ["s-exact"],
      config: { concurrency: 99 },
    });
    expect(runHigh.config.concurrency).toBe(16);
    await waitForRunCompletion(engine2, runHigh.id);
  });

  it("enforces Hard-Fail Invariant: runs deterministic scorers first, skips LLM judges by default, and forces failed/score=0 even when skipJudgesOnHardFail is false", async () => {
    const order: string[] = [];

    const judgeRouterDefault = makeJudgeRouter(async () => {
      order.push("llm_judge");
      return { score: 1.0, reason: "Perfect prose!" };
    });

    const registryDefault = createDefaultScorerRegistry({
      router: judgeRouterDefault,
      customScorers: {
        "det-gate": ({ spec, output }) => {
          order.push("det-gate");
          const ok = output.text?.includes("REQUIRED_TOKEN") ?? false;
          return makeScorerResult(spec, {
            score: ok ? 1 : 0,
            passed: ok,
            hardFail: spec.hardFail,
            reason: ok ? "Token present." : "Missing REQUIRED_TOKEN.",
          });
        },
      },
    });

    const target = createPassthroughTarget({ id: "offline", name: "Offline" });

    // Case A: default skipJudgesOnHardFail (true) -> judge is skipped on hard-fail.
    const engineSkip = createEvalEngine({
      store: memoryEvalStore(),
      targets: [target],
      scorerRegistry: registryDefault,
      router: judgeRouterDefault,
    });

    const ds1 = await engineSkip.createDataset({ name: "HardFail Skip" });
    await engineSkip.upsertCases(ds1.id, [
      {
        id: "hf-case-1",
        input: { prompt: "Test", variables: { output: "Polite response without token" } },
        expected: { text: "REQUIRED_TOKEN" },
      },
    ]);

    // Intentionally register LLM judge BEFORE deterministic scorer in scorerIds
    // to prove deterministic scorers always execute first regardless of listing order.
    await engineSkip.saveScorer(
      makeScorer({
        id: "judge-1",
        name: "Quality Judge",
        kind: "llm_judge",
        weight: 10,
        threshold: 0.7,
        hardFail: false,
        config: { route: { provider: "openai", model: "gpt-4o-mini" }, rubric: "Check quality" },
      }),
    );
    await engineSkip.saveScorer(
      makeScorer({
        id: "det-gate",
        name: "Deterministic Gate",
        kind: "custom",
        weight: 1,
        threshold: 1,
        hardFail: true,
        config: {},
      }),
    );

    const detailSkip = await runToCompletion(engineSkip, {
      datasetId: ds1.id,
      targetId: "offline",
      scorerIds: ["judge-1", "det-gate"],
    });
    const resSkip = detailSkip.results[0]!;
    expect(resSkip.hardFailed).toBe(true);
    expect(resSkip.status).toBe("failed");
    expect(resSkip.score).toBe(0);
    expect(judgeRouterDefault.completeObject).not.toHaveBeenCalled();
    expect(order).toEqual(["det-gate"]);

    // Case B: skipJudgesOnHardFail: false -> judge STILL runs (after deterministic),
    // returns 1.0 with weight 10, yet Hard-Fail Invariant STILL forces failed + score 0!
    const orderNoSkip: string[] = [];
    const judgeRouterNoSkip = makeJudgeRouter(async () => {
      orderNoSkip.push("llm_judge");
      return { score: 1.0, reason: "Judge loves it (1.0)" };
    });
    const registryNoSkip = createDefaultScorerRegistry({
      router: judgeRouterNoSkip,
      customScorers: {
        "det-gate": ({ spec }) => {
          orderNoSkip.push("det-gate");
          return makeScorerResult(spec, {
            score: 0,
            passed: false,
            hardFail: true,
            reason: "Hard-fail deterministic violation.",
          });
        },
      },
    });

    const engineNoSkip = createEvalEngine({
      store: memoryEvalStore(),
      targets: [target],
      scorerRegistry: registryNoSkip,
      router: judgeRouterNoSkip,
      skipJudgesOnHardFail: false,
    });
    const ds2 = await engineNoSkip.createDataset({ name: "HardFail NoSkip" });
    await engineNoSkip.upsertCases(ds2.id, [
      {
        id: "hf-case-2",
        input: { prompt: "Test", variables: { output: "Great text, missing gate" } },
      },
    ]);
    await engineNoSkip.saveScorer(
      makeScorer({
        id: "judge-1",
        name: "Quality Judge",
        kind: "llm_judge",
        weight: 10,
        threshold: 0.7,
        hardFail: false,
        config: { route: { provider: "openai", model: "gpt-4o-mini" }, rubric: "Check quality" },
      }),
    );
    await engineNoSkip.saveScorer(
      makeScorer({
        id: "det-gate",
        name: "Deterministic Gate",
        kind: "custom",
        weight: 1,
        threshold: 1,
        hardFail: true,
        config: {},
      }),
    );

    const detailNoSkip = await runToCompletion(engineNoSkip, {
      datasetId: ds2.id,
      targetId: "offline",
      scorerIds: ["judge-1", "det-gate"],
    });
    const resNoSkip = detailNoSkip.results[0]!;
    expect(orderNoSkip).toEqual(["det-gate", "llm_judge"]);
    expect(judgeRouterNoSkip.completeObject).toHaveBeenCalledTimes(1);
    const judgeResult = resNoSkip.scorerResults.find((r) => r.scorerId === "judge-1");
    expect(judgeResult?.score).toBe(1);
    expect(resNoSkip.hardFailed).toBe(true);
    expect(resNoSkip.status).toBe("failed");
    expect(resNoSkip.score).toBe(0);
  });

  it("aborts slow targets on per-case caseTimeoutMs and marks status error without crashing the run", async () => {
    const target = createFunctionTarget({
      id: "mixed-speed",
      name: "Mixed Speed Target",
      execute: async (evalCase, ctx) => {
        if (evalCase.externalId === "slow-case") {
          await hangUntilAborted(ctx.signal);
        }
        return { text: "fast ok", latencyMs: 2 };
      },
    });

    const engine = createEvalEngine({
      store: memoryEvalStore(),
      targets: [target],
    });
    const ds = await engine.createDataset({ name: "Timeout Suite" });
    await engine.upsertCases(ds.id, [
      { externalId: "slow-case", input: { prompt: "hang" }, expected: { text: "fast ok" } },
      { externalId: "fast-case", input: { prompt: "quick" }, expected: { text: "fast ok" } },
    ]);
    await engine.saveScorer(makeScorer({ id: "exact", kind: "exact_match" }));

    const detail = await runToCompletion(engine, {
      datasetId: ds.id,
      targetId: "mixed-speed",
      scorerIds: ["exact"],
      config: { caseTimeoutMs: 40, concurrency: 2 },
    });
    expect(detail.run.status).toBe("completed");
    expect(detail.results).toHaveLength(2);

    const slowResult = detail.results.find((r) => r.externalId === "slow-case");
    const fastResult = detail.results.find((r) => r.externalId === "fast-case");
    expect(slowResult?.status).toBe("error");
    expect(slowResult?.score).toBe(0);
    expect(slowResult?.error).toBeTruthy();
    expect(fastResult?.status).toBe("passed");
    expect(detail.run.metrics?.errorCount).toBe(1);
    expect(detail.run.metrics?.passCount).toBe(1);
  });

  it("cancels active runs via cancelRun, aborts workers, emits run_aborted, and marks status cancelled", async () => {
    let workerAborted = false;
    const workerStarted = deferred();

    const slowTarget = createFunctionTarget({
      id: "hang-target",
      name: "Hang Target",
      execute: async (_evalCase, ctx) => {
        workerStarted.resolve();
        await hangUntilAborted(ctx.signal, () => {
          workerAborted = true;
        });
        return { text: "never", latencyMs: 1 };
      },
    });

    const engine = createEvalEngine({
      store: memoryEvalStore(),
      targets: [slowTarget],
    });
    const ds = await engine.createDataset({ name: "Cancel Suite" });
    await engine.upsertCases(ds.id, [
      { externalId: "c1", input: { prompt: "1" } },
      { externalId: "c2", input: { prompt: "2" } },
    ]);
    await engine.saveScorer(makeScorer({ id: "exact", kind: "exact_match" }));

    const run = await engine.startRun({
      datasetId: ds.id,
      targetId: "hang-target",
      scorerIds: ["exact"],
      config: { concurrency: 1, caseTimeoutMs: 10_000 },
    });

    const events: EvalEvent[] = [];
    const unsubscribe = engine.subscribeRun(run.id, (ev) => {
      events.push(ev);
    });

    await workerStarted.promise;
    const cancelledRun = await engine.cancelRun(run.id);
    expect(cancelledRun.status).toBe("cancelled");

    const finalDetail = await waitForRunCompletion(engine, run.id);
    unsubscribe();

    expect(workerAborted).toBe(true);
    expect(finalDetail.run.status).toBe("cancelled");
    expect(events.some((ev) => ev.type === "run_aborted")).toBe(true);
  });

  it("replays already-completed events for late subscribeRun listeners and streams live events until terminal", async () => {
    const engine = createEvalEngine({
      store: memoryEvalStore(),
      targets: [passTarget()],
    });

    const ds = await engine.createDataset({ name: "Replay Suite" });
    await engine.upsertCases(ds.id, [
      {
        externalId: "r-1",
        input: { prompt: "Hello", variables: { output: "world" } },
        expected: { text: "world" },
      },
    ]);
    await engine.saveScorer(makeScorer({ id: "s-exact", kind: "exact_match" }));

    const run = await engine.startRun({
      datasetId: ds.id,
      targetId: "pass",
      scorerIds: ["s-exact"],
    });

    const liveEvents: EvalEvent[] = [];
    const unsubLive = engine.subscribeRun(run.id, (ev) => {
      liveEvents.push(ev);
    });

    await waitForRunCompletion(engine, run.id);
    unsubLive();

    expect(liveEvents.map((e) => e.type)).toContain("eval_run_start");
    expect(liveEvents.map((e) => e.type)).toContain("case_result");
    expect(liveEvents.map((e) => e.type)).toContain("run_summary");
    expect(liveEvents[liveEvents.length - 1]?.type).toBe("run_done");

    // Late subscriber after run completion receives full replayed stream up to run_done.
    const lateEvents: EvalEvent[] = [];
    const unsubLate = engine.subscribeRun(run.id, (ev) => {
      lateEvents.push(ev);
    });
    unsubLate();

    expect(lateEvents.map((e) => e.type)).toEqual(liveEvents.map((e) => e.type));
    expect(lateEvents[lateEvents.length - 1]?.type).toBe("run_done");
  });

  it("supports pinBaseline, compareRuns, submitReview, getConcordance, idempotent ingest, and non-persisting previewScorer", async () => {
    const v1Target = createFunctionTarget({
      id: "target-v1",
      name: "Target v1",
      execute: (evalCase) => {
        if (evalCase.externalId === "case-a") return { text: "alpha", latencyMs: 20 };
        if (evalCase.externalId === "case-b") return { text: "wrong", latencyMs: 25 };
        return { text: "gamma", latencyMs: 15 };
      },
    });
    const v2Target = createFunctionTarget({
      id: "target-v2",
      name: "Target v2",
      execute: (evalCase) => {
        if (evalCase.externalId === "case-a") return { text: "broken", latencyMs: 18 };
        if (evalCase.externalId === "case-b") return { text: "beta", latencyMs: 22 };
        return { text: "gamma", latencyMs: 14 };
      },
    });
    const adapter = createRecordMapperAdapter<{ id: string; prompt: string; expected: string }>({
      id: "sync-v1",
      name: "Domain Sync",
      mapRecord: (item) => ({
        externalId: item.id,
        input: { prompt: item.prompt },
        expected: { text: item.expected },
      }),
    });

    const engine = createEvalEngine({
      store: memoryEvalStore(),
      targets: [v1Target, v2Target],
      adapters: [adapter],
    });

    const ds = await engine.createDataset({ name: "Compare & Review Suite" });
    const firstIngest = await engine.ingest(ds.id, "sync-v1", [
      { id: "case-a", prompt: "A", expected: "alpha" },
      { id: "case-b", prompt: "B", expected: "beta" },
      { id: "case-c", prompt: "C", expected: "gamma" },
    ]);
    expect(firstIngest.inserted).toBe(3);
    expect(firstIngest.updated).toBe(0);
    expect(firstIngest.total).toBe(3);

    // Re-ingest with 2 existing + 0 new updates idempotently without duplicating cases.
    const secondIngest = await engine.ingest(ds.id, "sync-v1", [
      { id: "case-a", prompt: "A updated", expected: "alpha" },
      { id: "case-b", prompt: "B updated", expected: "beta" },
    ]);
    expect(secondIngest.inserted).toBe(0);
    expect(secondIngest.updated).toBe(2);
    expect(await engine.listCases(ds.id)).toHaveLength(3);

    const scorer = await engine.saveScorer(
      makeScorer({ id: "exact-cmp", name: "Exact", kind: "exact_match" }),
    );

    const baseline = await engine.startRun({
      datasetId: ds.id,
      targetId: "target-v1",
      scorerIds: [scorer.id],
    });
    await waitForRunCompletion(engine, baseline.id);

    const candidate = await engine.startRun({
      datasetId: ds.id,
      targetId: "target-v2",
      scorerIds: [scorer.id],
    });
    await waitForRunCompletion(engine, candidate.id);

    const pinned = await engine.pinBaseline(ds.id, baseline.id);
    expect(pinned.baselineRunId).toBe(baseline.id);

    const comparison = await engine.compareRuns(baseline.id, candidate.id);
    expect(comparison.baselineRunId).toBe(baseline.id);
    expect(comparison.candidateRunId).toBe(candidate.id);
    expect(comparison.regressions).toHaveLength(1);
    expect(comparison.improvements).toHaveLength(1);
    expect(comparison.unchanged).toHaveLength(1);

    const baselineDetail = await engine.getRun(baseline.id);
    const caseA = baselineDetail.results.find((r) => r.externalId === "case-a")!;
    const caseB = baselineDetail.results.find((r) => r.externalId === "case-b")!;

    await engine.submitReview(baseline.id, {
      caseId: caseA.caseId,
      reviewerId: "alice",
      verdict: "pass",
      score: 1,
      notes: "Exact match looks good.",
    });
    await engine.submitReview(baseline.id, {
      caseId: caseB.caseId,
      reviewerId: "alice",
      verdict: "fail",
      score: 0,
      defectTags: ["wrong_answer"],
      notes: "Missed expected value.",
    });

    const reviews = await engine.listReviews(baseline.id);
    expect(reviews).toHaveLength(2);

    const concordance = await engine.getConcordance(baseline.id);
    expect(concordance.totalReviewed).toBe(2);
    expect(concordance.agreementRate).toBe(1);
    expect(concordance.cohensKappa).toBe(1);
    expect(concordance.truePositives).toBe(1);
    expect(concordance.trueNegatives).toBe(1);

    // previewScorer runs without persisting any new run or scorer.
    const runsBeforePreview = await engine.listRuns();
    const preview = await engine.previewScorer({
      scorer: makeScorer({
        id: "ephemeral-contains",
        name: "Ephemeral",
        kind: "contains",
        config: { substrings: ["hello"] },
      }),
      caseDraft: { input: { prompt: "Greet" } },
      output: { text: "hello world", latencyMs: 5 },
    });
    expect(preview.result.passed).toBe(true);
    expect(preview.result.score).toBe(1);
    expect(await engine.listRuns()).toHaveLength(runsBeforePreview.length);
    expect((await engine.listScorers()).some((s) => s.id === "ephemeral-contains")).toBe(false);
  });
});

describe("createEvalHandler, createEvalSSEHandler, and createEvalClient round-trip", () => {
  it("exercises every EvalClient endpoint end-to-end over createEvalHandler", async () => {
    const targetV1 = createFunctionTarget({
      id: "demo-v1",
      name: "Demo v1",
      modalities: ["text"],
      execute: (evalCase) => ({
        text: evalCase.externalId === "c1" ? "jazz playlist" : "wrong",
        latencyMs: 12,
      }),
    });
    const targetV2 = createFunctionTarget({
      id: "demo-v2",
      name: "Demo v2",
      modalities: ["text"],
      execute: (evalCase) => ({
        text: evalCase.externalId === "c1" ? "jazz playlist" : "ambient playlist",
        latencyMs: 10,
      }),
    });
    const slowTarget = createFunctionTarget({
      id: "demo-slow",
      name: "Demo Slow",
      execute: async (_evalCase, ctx) => {
        await hangUntilAborted(ctx.signal);
        return { text: "never", latencyMs: 1 };
      },
    });
    const adapter = createRecordMapperAdapter<{ ext: string; prompt: string; expected: string }>({
      id: "custom-sync",
      name: "Custom Sync",
      mapRecord: (r) => ({
        externalId: r.ext,
        input: { prompt: r.prompt },
        expected: { text: r.expected },
      }),
    });

    const engine = createEvalEngine({
      store: memoryEvalStore(),
      targets: [targetV1, targetV2, slowTarget],
      adapters: [adapter],
    });

    const handler = createEvalHandler({
      engine,
      basePath: "/api/eval",
      authorize: () => true,
      maxBodyBytes: 65_536,
    });

    const client = createEvalClient({
      baseUrl: "http://local/api/eval",
      fetch: createFetchFromHandler(handler),
    });

    // 1. Targets
    const targets = await client.listTargets();
    expect(targets.map((t) => t.id)).toEqual(
      expect.arrayContaining(["demo-v1", "demo-v2", "demo-slow"]),
    );

    // 2. Datasets CRUD
    const ds = await client.createDataset({
      name: "Round-Trip Dataset",
      description: "Full HTTP client test",
      tags: ["roundtrip"],
    });
    expect(ds.id).toBeTruthy();
    expect((await client.getDataset(ds.id)).name).toBe("Round-Trip Dataset");
    expect((await client.listDatasets()).some((d) => d.id === ds.id)).toBe(true);

    // 3. Cases upsert / list / delete
    const drafts: EvalCaseDraft[] = [
      { externalId: "c1", input: { prompt: "Play jazz" }, expected: { text: "jazz playlist" } },
      {
        externalId: "c2",
        input: { prompt: "Play ambient" },
        expected: { text: "ambient playlist" },
      },
      { externalId: "c-temp", input: { prompt: "Temp" }, expected: { text: "temp" } },
    ];
    const upserted = await client.upsertCases(ds.id, drafts);
    expect(upserted).toHaveLength(3);
    const tempCase = upserted.find((c) => c.externalId === "c-temp")!;
    await client.deleteCase(ds.id, tempCase.id);
    expect(await client.listCases(ds.id)).toHaveLength(2);

    // 4. Export & Import JSONL
    const exportedJsonl = await client.exportJsonl(ds.id);
    expect(exportedJsonl.split("\n").filter(Boolean)).toHaveLength(2);

    const dsImport = await client.createDataset({ name: "Import Target" });
    const imported = await client.importJsonl(dsImport.id, exportedJsonl);
    expect(imported.imported).toBe(2);
    expect(await client.listCases(dsImport.id)).toHaveLength(2);

    // 5. Ingest
    const ingested = await client.ingest(dsImport.id, "custom-sync", [
      { ext: "c3", prompt: "Play rock", expected: "rock playlist" },
    ]);
    expect(ingested.inserted).toBe(1);
    expect(await client.listCases(dsImport.id)).toHaveLength(3);

    // 6. Scorers CRUD + previewScorer
    const savedScorer = await client.saveScorer(
      makeScorer({ id: "http-exact", name: "HTTP Exact", kind: "exact_match" }),
    );
    expect(savedScorer.id).toBe("http-exact");
    expect((await client.listScorers()).some((s) => s.id === "http-exact")).toBe(true);

    const tempScorer = await client.saveScorer(
      makeScorer({ id: "http-temp", name: "Temp", kind: "contains", config: { substrings: ["x"] } }),
    );
    await client.deleteScorer(tempScorer.id);
    expect((await client.listScorers()).some((s) => s.id === "http-temp")).toBe(false);

    const preview = await client.previewScorer({
      scorer: savedScorer,
      caseDraft: { input: { prompt: "Play jazz" }, expected: { text: "jazz playlist" } },
      output: { text: "jazz playlist", latencyMs: 5 },
    });
    expect(preview.result.passed).toBe(true);

    // 7. startRun + streamRun (SSE) + getRun + listRuns
    const run1 = await client.startRun({
      datasetId: ds.id,
      targetId: "demo-v1",
      scorerIds: ["http-exact"],
    });

    const streamedEvents: EvalEvent[] = [];
    for await (const ev of client.streamRun(run1.id)) {
      streamedEvents.push(ev);
    }
    expect(streamedEvents.some((e) => e.type === "eval_run_start")).toBe(true);
    expect(streamedEvents.some((e) => e.type === "case_result")).toBe(true);
    expect(streamedEvents[streamedEvents.length - 1]?.type).toBe("run_done");

    const run1Detail = await client.getRun(run1.id);
    expect(run1Detail.run.status).toBe("completed");
    expect(run1Detail.results).toHaveLength(2);
    expect((await client.listRuns(ds.id)).some((r) => r.id === run1.id)).toBe(true);

    // 8. Second run + pinBaseline + compareRuns
    const run2 = await client.startRun({
      datasetId: ds.id,
      targetId: "demo-v2",
      scorerIds: ["http-exact"],
    });
    for await (const ev of client.streamRun(run2.id)) {
      if (ev.type === "run_done") break;
    }

    const pinned = await client.pinBaseline(ds.id, run1.id);
    expect(pinned.baselineRunId).toBe(run1.id);

    const cmp = await client.compareRuns(run1.id, run2.id);
    expect(cmp.improvements).toHaveLength(1);
    expect(cmp.passRateDelta).toBeGreaterThan(0);

    // 9. submitReview + listReviews + getConcordance
    const firstCaseId = run1Detail.results[0]!.caseId;
    const submitted = await client.submitReview(run1.id, {
      caseId: firstCaseId,
      reviewerId: "bob",
      verdict: run1Detail.results[0]!.status === "passed" ? "pass" : "fail",
      notes: "Reviewed via HTTP",
    });
    expect(submitted.caseId).toBe(firstCaseId);
    expect(await client.listReviews(run1.id)).toHaveLength(1);

    const concordance = await client.getConcordance(run1.id);
    expect(concordance.totalReviewed).toBe(1);
    expect(concordance.agreementRate).toBe(1);

    // 10. cancelRun
    const slowRun = await client.startRun({
      datasetId: ds.id,
      targetId: "demo-slow",
      scorerIds: ["http-exact"],
      config: { caseTimeoutMs: 10_000 },
    });
    const cancelled = await client.cancelRun(slowRun.id);
    expect(cancelled.status).toBe("cancelled");

    // 11. deleteDataset
    await client.deleteDataset(dsImport.id);
    const deletedErr = await client.getDataset(dsImport.id).catch((err: unknown) => err);
    expect(deletedErr).toBeInstanceOf(EvalClientError);
    expect((deletedErr as EvalClientError).status).toBe(404);
  });

  it("enforces cache-control, SSE headers, 401/403 authorization, 413 body cap, 404 unknown IDs, and sanitized error JSON", async () => {
    const baseStore = memoryEvalStore();
    const throwingStore: EvalStore = {
      ...baseStore,
      listDatasets: async () => {
        throw new Error(
          "Provider failure sk-ant-api03-SUPERSECRET999 Authorization: Bearer secret_jwt_token\n    at /srv/internal/secret.ts:99:13",
        );
      },
    };

    // Auth rejections (401 + 403)
    const engine = createEvalEngine({ store: baseStore, targets: [passTarget()] });
    const authHandler = createEvalHandler({
      engine,
      basePath: "/api/eval",
      maxBodyBytes: 1_024,
      authorize: (req) => {
        const token = req.headers.get("authorization");
        if (token === "Bearer admin") return true;
        if (token === "Bearer viewer") {
          return new Response(
            JSON.stringify({ error: { code: "forbidden", message: "Forbidden." } }),
            { status: 403, headers: { "content-type": "application/json" } },
          );
        }
        return false;
      },
    });
    const request = requestTo(authHandler);

    const unauthRes = await request("/datasets");
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get("cache-control")).toContain("no-store");

    const forbiddenRes = await request("/datasets", {
      headers: { authorization: "Bearer viewer" },
    });
    expect(forbiddenRes.status).toBe(403);
    expect(forbiddenRes.headers.get("cache-control")).toContain("no-store");

    // JSON response carries cache-control: no-store
    const okRes = await request("/datasets", { headers: { authorization: "Bearer admin" } });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("cache-control")).toContain("no-store");

    // 413 oversized body (> 1024 bytes)
    const oversizedRes = await request("/datasets", {
      headers: { authorization: "Bearer admin" },
      json: { name: "Too Big", description: "x".repeat(4_096) },
    });
    expect(oversizedRes.status).toBe(413);
    expect(oversizedRes.headers.get("cache-control")).toContain("no-store");

    // 404 unknown IDs
    const notFoundDs = await request("/datasets/nonexistent-id", {
      headers: { authorization: "Bearer admin" },
    });
    expect(notFoundDs.status).toBe(404);

    const notFoundRun = await request("/runs/nonexistent-run", {
      headers: { authorization: "Bearer admin" },
    });
    expect(notFoundRun.status).toBe(404);

    // SSE response carries x-pelen-eval: 1 and content-type: text/event-stream
    const ds = await engine.createDataset({ name: "Header Check" });
    await engine.upsertCases(ds.id, [
      { input: { prompt: "Hi", variables: { output: "Hi" } }, expected: { text: "Hi" } },
    ]);
    await engine.saveScorer(makeScorer({ id: "s1", kind: "exact_match" }));
    const run = await engine.startRun({
      datasetId: ds.id,
      targetId: "pass",
      scorerIds: ["s1"],
    });
    const sseRes = await request(`/runs/${run.id}/stream`, {
      headers: { authorization: "Bearer admin" },
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get(EVAL_PROTOCOL_HEADER)).toBe(String(EVAL_PROTOCOL_VERSION));
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
    const sseEvents = await collectSSEEvents(sseRes);
    expect(sseEvents[sseEvents.length - 1]?.type).toBe("run_done");

    // Sanitized error JSON: zero stack traces or secret leaks
    const leakyEngine = createEvalEngine({ store: throwingStore });
    const leakyHandler = createEvalHandler({ engine: leakyEngine, basePath: "/api/eval" });
    const errRes = await requestTo(leakyHandler)("/datasets");
    expect(errRes.status).toBe(500);
    expect(errRes.headers.get("cache-control")).toContain("no-store");
    const rawBody = await errRes.text();
    expect(rawBody).not.toContain("sk-ant-api03-SUPERSECRET999");
    expect(rawBody).not.toContain("secret_jwt_token");
    expect(rawBody).not.toContain("/srv/internal/secret.ts");
    const parsed = JSON.parse(rawBody) as { error: { code: string; message: string } };
    expect(parsed.error.code).toBe("internal");
    expect(parsed.error.message).toBe("Evaluation request failed.");
  });

  it("supports standalone createEvalSSEHandler directly with auth, protocol headers, 404/405, and abort cleanup", async () => {
    const { engine, startRequest } = await echoSuite("s1");

    const run = await engine.startRun(startRequest);
    await waitForRunCompletion(engine, run.id);

    const sseHandler = createEvalSSEHandler({
      engine,
      authorize: (req) => req.headers.get("x-auth") === "ok",
    });

    // Rejects unauthorized requests with 401
    const denied = await sseHandler(new Request(`http://local/runs/${run.id}/stream`));
    expect(denied.status).toBe(401);

    // Rejects non-GET methods with 405
    const wrongMethod = await sseHandler(
      new Request(`http://local/runs/${run.id}/stream`, {
        method: "POST",
        headers: { "x-auth": "ok" },
      }),
    );
    expect(wrongMethod.status).toBe(405);

    // Returns 404 for unknown run ID
    const missing = await sseHandler(
      new Request("http://local/runs/missing-run-id/stream", {
        headers: { "x-auth": "ok" },
      }),
    );
    expect(missing.status).toBe(404);

    // Streams completed run events with x-pelen-eval: 1
    const ok = await sseHandler(
      new Request(`http://local/runs/${run.id}/stream`, {
        headers: { "x-auth": "ok" },
      }),
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get(EVAL_PROTOCOL_HEADER)).toBe(String(EVAL_PROTOCOL_VERSION));
    expect(ok.headers.get("content-type")).toContain("text/event-stream");
    const events = await collectSSEEvents(ok);
    expect(events.some((e) => e.type === "eval_run_start")).toBe(true);
    expect(events[events.length - 1]?.type).toBe("run_done");

    // Aborting an active SSE request closes the response stream cleanly
    const hangTarget = createFunctionTarget({
      id: "hang-sse",
      name: "Hang SSE",
      execute: async (_c, ctx) => {
        await hangUntilAborted(ctx.signal);
        return { text: "never", latencyMs: 1 };
      },
    });
    const liveEngine = createEvalEngine({ store: memoryEvalStore(), targets: [hangTarget] });
    const liveDs = await liveEngine.createDataset({ name: "Live SSE Abort" });
    await liveEngine.upsertCases(liveDs.id, [{ input: { prompt: "hang" } }]);
    await liveEngine.saveScorer(makeScorer({ id: "s-live", kind: "exact_match" }));
    const liveRun = await liveEngine.startRun({
      datasetId: liveDs.id,
      targetId: "hang-sse",
      scorerIds: ["s-live"],
      config: { caseTimeoutMs: 10_000 },
    });
    const liveSseHandler = createEvalSSEHandler({ engine: liveEngine });
    const ac = new AbortController();
    const liveRes = await liveSseHandler(
      new Request(`http://local/runs/${liveRun.id}/stream`, { signal: ac.signal }),
    );
    expect(liveRes.status).toBe(200);
    ac.abort();
    const reader = liveRes.body!.getReader();
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
    }
    reader.releaseLock();
    await liveEngine.cancelRun(liveRun.id);
  });

  it("handles engine validation, scorer faults, zero-weight scoring, dataset deletion during active run, and baseline/review edge cases", async () => {
    const onError = vi.fn();
    let releaseSlow: (() => void) | undefined;
    const slowTarget = createFunctionTarget({
      id: "slow-del",
      name: "Slow Delete Target",
      execute: async (_c, ctx) => {
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => reject(new Error("aborted"));
          ctx.signal.addEventListener("abort", onAbort, { once: true });
          releaseSlow = () => {
            ctx.signal.removeEventListener("abort", onAbort);
            resolve();
          };
        });
        return { text: "done", latencyMs: 1 };
      },
    });
    const nullAdapter = createRecordMapperAdapter<{ skip: boolean }>({
      id: "null-adapter",
      name: "Null Adapter",
      description: "Skips all items",
      mapRecord: () => null,
    });

    const registry = createDefaultScorerRegistry({
      customScorers: {
        "boom-scorer": () => {
          throw new Error("internal scorer crash");
        },
      },
    });

    const engine = createEvalEngine({
      store: memoryEvalStore(),
      targets: [slowTarget, passTarget()],
      adapters: [nullAdapter],
      scorerRegistry: registry,
      onError,
    });

    expect(engine.listAdapters()).toEqual([
      { id: "null-adapter", name: "Null Adapter", description: "Skips all items" },
    ]);

    // Validation errors on dataset, cases, jsonl, ingest, scorers, preview
    await expect(engine.createDataset({ name: "   " })).rejects.toMatchObject({ status: 400 });
    const ds = await engine.createDataset({ name: "Edge Suite" });
    const ds2 = await engine.createDataset({ name: "Other Suite" });

    // Empty upsert and empty JSONL do not bump revision
    expect(await engine.upsertCases(ds.id, [])).toEqual([]);
    expect((await engine.getDataset(ds.id)).revision).toBe(1);
    const emptyImport = await engine.importJsonl(ds.id, "   \n  ");
    expect(emptyImport.imported).toBe(0);
    expect(emptyImport.dataset.revision).toBe(1);
    await expect(engine.importJsonl(ds.id, "{invalid-json")).rejects.toMatchObject({ status: 400 });
    await expect(engine.deleteCase(ds.id, "missing-case")).rejects.toMatchObject({ status: 404 });
    await expect(engine.ingest(ds.id, "missing-adapter", [])).rejects.toMatchObject({ status: 404 });
    const emptyIngest = await engine.ingest(ds.id, "null-adapter", [{ skip: true }]);
    expect(emptyIngest.total).toBe(0);
    expect(emptyIngest.datasetRevision).toBe(1);

    // Scorer validation & CRUD errors
    await expect(engine.getScorer("missing")).rejects.toMatchObject({ status: 404 });
    await expect(engine.deleteScorer("missing")).rejects.toMatchObject({ status: 404 });
    await expect(engine.saveScorer(makeScorer({ id: " " }))).rejects.toMatchObject({ status: 400 });
    await expect(engine.saveScorer(makeScorer({ name: "" }))).rejects.toMatchObject({ status: 400 });
    await expect(
      engine.saveScorer(makeScorer({ kind: "bogus" as unknown as EvalScorerSpec["kind"] })),
    ).rejects.toMatchObject({ status: 400 });
    await expect(engine.saveScorer(makeScorer({ weight: -1 }))).rejects.toMatchObject({ status: 400 });
    await expect(engine.saveScorer(makeScorer({ threshold: 2 }))).rejects.toMatchObject({ status: 400 });
    await expect(
      engine.saveScorer(makeScorer({ hardFail: "no" as unknown as boolean })),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      engine.saveScorer(makeScorer({ enabled: "yes" as unknown as boolean })),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      engine.saveScorer(makeScorer({ config: null as unknown as Record<string, unknown> })),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      engine.previewScorer({
        scorer: makeScorer(),
        caseDraft: null as unknown as EvalCaseDraft,
        output: { text: "hi", latencyMs: 1 },
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      engine.previewScorer({
        scorer: makeScorer(),
        caseDraft: { input: { prompt: "hi" } },
        output: null as unknown as { latencyMs: number },
      }),
    ).rejects.toMatchObject({ status: 400 });

    await engine.upsertCases(ds.id, [
      {
        id: "edge-1",
        input: { prompt: "p", variables: { output: "hello" } },
        expected: { text: "hello" },
        tags: ["t1"],
      },
    ]);

    // startRun validation: unknown target / unknown scorer
    await expect(
      engine.startRun({ datasetId: ds.id, targetId: "nope" }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      engine.startRun({ datasetId: ds.id, targetId: "pass", scorerIds: ["missing-scorer"] }),
    ).rejects.toMatchObject({ status: 404 });

    // Run with 0 enabled scorers passes with score 1
    const noScorerRun = await engine.startRun({
      datasetId: ds.id,
      targetId: "pass",
      config: { tags: ["t1"], limit: 5, targetParams: { k: 1 }, metadata: { m: true } },
    });
    const noScorerDetail = await waitForRunCompletion(engine, noScorerRun.id);
    expect(noScorerDetail.results[0]?.status).toBe("passed");
    expect(noScorerDetail.results[0]?.score).toBe(1);

    // Cancel on already-completed run is idempotent; cancel on unknown run is 404
    expect((await engine.cancelRun(noScorerRun.id)).status).toBe("completed");
    await expect(engine.cancelRun("missing-run")).rejects.toMatchObject({ status: 404 });

    // Zero-weight + throwing scorer handled cleanly without crashing run
    await engine.saveScorer(
      makeScorer({ id: "boom-scorer", name: "Boom", kind: "custom", weight: 0, hardFail: false }),
    );
    await engine.saveScorer(
      makeScorer({ id: "zero-exact", name: "Zero Exact", kind: "exact_match", weight: 0 }),
    );
    const saved = await engine.getScorer("zero-exact");
    expect(saved.id).toBe("zero-exact");

    const faultRun = await engine.startRun({
      datasetId: ds.id,
      targetId: "pass",
      scorerIds: ["boom-scorer", "zero-exact"],
    });
    const faultDetail = await waitForRunCompletion(engine, faultRun.id);
    expect(faultDetail.run.status).toBe("completed");
    expect(faultDetail.results[0]?.score).toBeCloseTo(0.5, 5);
    expect(onError).toHaveBeenCalled();

    // pinBaseline cross-dataset error + unpin with null
    await expect(engine.pinBaseline(ds2.id, faultRun.id)).rejects.toMatchObject({ status: 400 });
    const pinned = await engine.pinBaseline(ds.id, faultRun.id);
    expect(pinned.baselineRunId).toBe(faultRun.id);
    const unpinned = await engine.pinBaseline(ds.id, null);
    expect(unpinned.baselineRunId).toBeNull();

    // submitReview validation + update preserving id + default anonymous reviewer
    await expect(
      engine.submitReview(faultRun.id, { caseId: "", verdict: "pass" }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      engine.submitReview(faultRun.id, {
        caseId: "edge-1",
        verdict: "bad" as unknown as "pass",
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      engine.submitReview(faultRun.id, { caseId: "edge-1", verdict: "pass", score: 2 }),
    ).rejects.toMatchObject({ status: 400 });
    const rev1 = await engine.submitReview(faultRun.id, { caseId: "edge-1", verdict: "pass" });
    expect(rev1.reviewerId).toBe("anonymous");
    const rev2 = await engine.submitReview(faultRun.id, {
      caseId: "edge-1",
      verdict: "fail",
      notes: "updated",
    });
    expect(rev2.id).toBe(rev1.id);
    expect(rev2.createdAt).toBe(rev1.createdAt);

    // subscribeRun with unknown runId or pre-aborted signal is a clean no-op
    const preAborted = new AbortController();
    preAborted.abort();
    const unsub1 = engine.subscribeRun("unknown-run", () => {});
    const unsub2 = engine.subscribeRun(faultRun.id, () => {}, preAborted.signal);
    unsub1();
    unsub2();

    // Deleting a dataset with an active run aborts the run and emits run_aborted
    const activeRun = await engine.startRun({
      datasetId: ds.id,
      targetId: "slow-del",
      scorerIds: ["zero-exact"],
      config: { caseTimeoutMs: 10_000 },
    });
    const abortedEvents: EvalEvent[] = [];
    const liveAc = new AbortController();
    engine.subscribeRun(activeRun.id, (ev) => abortedEvents.push(ev), liveAc.signal);
    await engine.deleteDataset(ds.id);
    expect(abortedEvents.some((e) => e.type === "run_aborted")).toBe(true);
    releaseSlow?.();

    // Non-array upsertCases and non-string importJsonl rejected with 400
    await expect(
      engine.upsertCases(ds2.id, "bad" as unknown as EvalCaseDraft[]),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      engine.importJsonl(ds2.id, 123 as unknown as string),
    ).rejects.toMatchObject({ status: 400 });

    // Orphaned persisted "running" run (not in activeRuns) can still be cancelled cleanly
    const orphanStore = memoryEvalStore({
      datasets: [makeDataset({ id: "orphan-ds", name: "Orphan" })],
      runs: [
        makeRun({
          id: "orphan-run",
          datasetId: "orphan-ds",
          targetId: "pass",
          status: "running",
        }),
      ],
    });
    const orphanEngine = createEvalEngine({ store: orphanStore, targets: [passTarget()] });
    const cancelledOrphan = await orphanEngine.cancelRun("orphan-run");
    expect(cancelledOrphan.status).toBe("cancelled");

    // Fatal store error during run execution emits run_error and marks run failed
    const fatalOnError = vi.fn();
    let saveRunCalls = 0;
    const baseFatalStore = memoryEvalStore();
    const fatalStore: EvalStore = {
      ...baseFatalStore,
      saveRun: async (run) => {
        saveRunCalls += 1;
        if (saveRunCalls === 2) {
          throw new Error("disk full");
        }
        return baseFatalStore.saveRun(run);
      },
    };
    const fatalEngine = createEvalEngine({
      store: fatalStore,
      targets: [passTarget()],
      onError: fatalOnError,
    });
    const fatalDs = await fatalEngine.createDataset({ name: "Fatal Run" });
    await fatalEngine.upsertCases(fatalDs.id, [
      { input: { prompt: "p", variables: { output: "ok" } }, expected: { text: "ok" } },
    ]);
    const fatalRun = await fatalEngine.startRun({
      datasetId: fatalDs.id,
      targetId: "pass",
    });
    const fatalEvents: EvalEvent[] = [];
    const unsubFatal = fatalEngine.subscribeRun(fatalRun.id, (ev) => fatalEvents.push(ev));
    const fatalDetail = await waitForRunCompletion(fatalEngine, fatalRun.id);
    unsubFatal();
    expect(fatalDetail.run.status).toBe("failed");
    expect(fatalEvents.some((ev) => ev.type === "run_error")).toBe(true);
    expect(fatalOnError).toHaveBeenCalled();
  });

  it("covers HTTP route edge cases, filters, 405s, body errors, cold SSE replay, and SSE heartbeats", async () => {
    const seededNow = new Date().toISOString();
    const seededStore = memoryEvalStore({
      datasets: [makeDataset({ id: "seed-ds", name: "Seeded", revision: 2 })],
      runs: [
        makeRun({
          id: "cold-done",
          datasetId: "seed-ds",
          datasetRevision: 2,
          targetId: "pass",
          startedAt: seededNow,
          completedAt: seededNow,
          metrics: {
            totalCases: 1,
            passCount: 1,
            failCount: 0,
            errorCount: 0,
            passRate: 1,
            wilson95: { lower: 0.2, upper: 1 },
            averageScore: 1,
            latencyMs: { p50: 5, p95: 5, mean: 5 },
            tokens: { input: 0, output: 0, total: 0 },
            costUsd: 0,
            byScorer: {},
          },
        }),
        makeRun({
          id: "cold-cancelled",
          datasetId: "seed-ds",
          datasetRevision: 2,
          targetId: "pass",
          status: "cancelled",
          completedAt: seededNow,
        }),
        makeRun({
          id: "cold-failed",
          datasetId: "seed-ds",
          datasetRevision: 2,
          targetId: "pass",
          status: "failed",
          error: "Store boom",
          completedAt: seededNow,
        }),
      ],
      caseResults: [makeCaseResult({ runId: "cold-done", caseId: "c-1" })],
    });

    const hangTarget = createFunctionTarget({
      id: "hb-target",
      name: "Heartbeat Target",
      execute: async (_c, ctx) => {
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => reject(new Error("aborted"));
          ctx.signal.addEventListener("abort", onAbort, { once: true });
          setTimeout(() => {
            ctx.signal.removeEventListener("abort", onAbort);
            resolve();
          }, 80);
        });
        return { text: "ok", latencyMs: 80 };
      },
    });

    const engine = createEvalEngine({ store: seededStore, targets: [hangTarget] });
    const handler = createEvalHandler({
      engine,
      basePath: "/api/eval",
      maxBodyBytes: 512,
      heartbeatMs: 15,
    });
    const request = requestTo(handler);

    // Outside basePath -> 404; unknown route under basePath -> 404; malformed URI -> 400
    expect((await handler(new Request("http://local/other"))).status).toBe(404);
    expect((await request("/unknown/path")).status).toBe(404);
    expect((await request("/datasets/%E0%A4%A")).status).toBe(400);

    // Method not allowed (405) across route groups
    for (const [method, path] of [
      ["PUT", "/api/eval/datasets"],
      ["POST", "/api/eval/datasets/seed-ds"],
      ["DELETE", "/api/eval/datasets/seed-ds/cases"],
      ["GET", "/api/eval/datasets/seed-ds/cases/c1"],
      ["GET", "/api/eval/datasets/seed-ds/import.jsonl"],
      ["POST", "/api/eval/datasets/seed-ds/export.jsonl"],
      ["GET", "/api/eval/datasets/seed-ds/ingest/a1"],
      ["POST", "/api/eval/datasets/seed-ds/baseline"],
      ["DELETE", "/api/eval/scorers"],
      ["GET", "/api/eval/scorers/preview"],
      ["POST", "/api/eval/scorers/s1"],
      ["POST", "/api/eval/targets"],
      ["DELETE", "/api/eval/runs"],
      ["POST", "/api/eval/runs/cold-done"],
      ["GET", "/api/eval/runs/cold-done/cancel"],
      ["POST", "/api/eval/runs/cold-done/stream"],
      ["DELETE", "/api/eval/runs/cold-done/reviews"],
      ["POST", "/api/eval/runs/cold-done/concordance"],
      ["POST", "/api/eval/compare"],
    ] as const) {
      const res = await handler(new Request(`http://local${path}`, { method }));
      expect(res.status, `${method} ${path}`).toBe(405);
      expect(res.headers.get("allow")).toBeTruthy();
    }

    // Body parsing validation: empty, invalid JSON, non-object, declared content-length > maxBodyBytes
    expect((await request("/datasets", { method: "POST" })).status).toBe(400);
    expect((await request("/datasets", { method: "POST", body: "{not-json" })).status).toBe(400);
    expect((await request("/datasets", { method: "POST", body: "[]" })).status).toBe(400);
    const oversized = await request("/datasets", {
      method: "POST",
      headers: { "content-length": "9999" },
      body: "{}",
    });
    expect(oversized.status).toBe(413);

    // Invalid route payloads & query filters
    expect((await request("/datasets/seed-ds/cases", { json: { wrong: true } })).status).toBe(400);
    expect((await request("/datasets/seed-ds/cases?modality=invalid")).status).toBe(400);
    expect((await request("/datasets/seed-ds/cases?limit=-1")).status).toBe(400);
    expect((await request("/datasets/seed-ds/cases?tag=a&tags=b&modality=text&search=hi&limit=5")).status).toBe(200);
    const rawImport = await request("/datasets/seed-ds/import.jsonl", {
      headers: { "content-type": "text/plain" },
      json: { input: { prompt: "raw text jsonl" } },
    });
    expect(rawImport.status).toBe(200);
    expect((await request("/datasets/seed-ds/import.jsonl", { json: { jsonl: 123 } })).status).toBe(400);
    expect((await request("/datasets/seed-ds/baseline", { method: "PUT", json: { runId: 123 } })).status).toBe(400);
    expect((await request("/compare?baseline=cold-done")).status).toBe(400);

    // GET /scorers/:scorerId works
    await engine.saveScorer(makeScorer({ id: "get-me", kind: "exact_match" }));
    const getScorerRes = await request("/scorers/get-me");
    expect(getScorerRes.status).toBe(200);

    // Cold-store SSE replay for completed, cancelled, and failed runs + query param ?runId=...
    const sseHandler = createEvalSSEHandler({ engine, heartbeatMs: 15 });
    const doneEvents = await collectSSEEvents(
      await sseHandler(new Request("http://local/stream?runId=cold-done")),
    );
    expect(doneEvents.map((e) => e.type)).toEqual([
      "eval_run_start",
      "case_result",
      "run_summary",
      "run_done",
    ]);

    const cancelEvents = await collectSSEEvents(
      await sseHandler(new Request("http://local/runs/cold-cancelled/stream")),
    );
    expect(cancelEvents[cancelEvents.length - 1]?.type).toBe("run_aborted");

    const failEvents = await collectSSEEvents(
      await sseHandler(new Request("http://local/runs/cold-failed/stream")),
    );
    expect(failEvents[failEvents.length - 1]?.type).toBe("run_error");

    // Missing runId in standalone SSE URL -> 400
    expect((await sseHandler(new Request("http://local/invalid-stream"))).status).toBe(400);
    expect((await sseHandler(new Request("http://local/runs/%E0%A4%A/stream"))).status).toBe(400);

    // Live SSE heartbeat keepalive frame emitted while target is running
    const hbRun = await engine.startRun({
      datasetId: "seed-ds",
      targetId: "hb-target",
      scorerIds: ["get-me"],
    });
    const hbRes = await request(`/runs/${hbRun.id}/stream`);
    const hbText = await hbRes.text();
    expect(hbText).toContain(": keepalive");
    expect(hbText).toContain("event: run_done");

    // authorize throwing Response vs unexpected Error
    const errAuthSse = createEvalSSEHandler({
      engine,
      authorize: (req) => {
        if (req.headers.get("x-mode") === "resp") {
          throw new Response("denied", { status: 403 });
        }
        throw new Error("auth secret crash");
      },
    });
    const respDenied = await errAuthSse(
      new Request("http://local/runs/cold-done/stream", { headers: { "x-mode": "resp" } }),
    );
    expect(respDenied.status).toBe(403);
    expect(respDenied.headers.get("cache-control")).toContain("no-store");

    const crashDenied = await errAuthSse(new Request("http://local/runs/cold-done/stream"));
    expect(crashDenied.status).toBe(500);
    expect(await crashDenied.text()).not.toContain("auth secret crash");
  });

  it("prevents concurrent startRun TOCTOU bypass of maxActiveRuns", async () => {
    const baseStore = memoryEvalStore();
    const slowReadStore: EvalStore = {
      ...baseStore,
      getDataset: async (datasetId) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return baseStore.getDataset(datasetId);
      },
    };

    let releaseTarget: (() => void) | undefined;
    const gatedTarget = createFunctionTarget({
      id: "gated-concurrent",
      name: "Gated Concurrent Target",
      execute: async (_evalCase, ctx) => {
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => reject(new Error("aborted"));
          ctx.signal.addEventListener("abort", onAbort, { once: true });
          releaseTarget = () => {
            ctx.signal.removeEventListener("abort", onAbort);
            resolve();
          };
        });
        return { text: "ok", latencyMs: 1 };
      },
    });

    const engine = createEvalEngine({
      store: slowReadStore,
      targets: [gatedTarget],
      maxActiveRuns: 1,
    });
    const ds = await engine.createDataset({ name: "TOCTOU Suite" });
    await engine.upsertCases(ds.id, [{ input: { prompt: "hi" }, expected: { text: "ok" } }]);
    await engine.saveScorer(makeScorer({ id: "s-toctou", kind: "exact_match" }));

    const [first, second] = await Promise.allSettled([
      engine.startRun({ datasetId: ds.id, targetId: "gated-concurrent", scorerIds: ["s-toctou"] }),
      engine.startRun({ datasetId: ds.id, targetId: "gated-concurrent", scorerIds: ["s-toctou"] }),
    ]);

    expect(first.status).toBe("fulfilled");
    expect(second.status).toBe("rejected");
    if (second.status === "rejected") {
      expect(second.reason).toBeInstanceOf(EvalEngineError);
      expect((second.reason as EvalEngineError).status).toBe(429);
      expect((second.reason as EvalEngineError).code).toBe("rate_limited");
    }

    if (first.status === "fulfilled") {
      await engine.cancelRun(first.value.id);
      releaseTarget?.();
    }
  });

  it("times out non-cooperative targets and scorers that ignore AbortSignal", async () => {
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const ignoringTarget = createFunctionTarget({
      id: "ignore-signal-target",
      name: "Ignore Signal Target",
      execute: async (evalCase) => {
        if (evalCase.externalId === "hang-target") {
          await new Promise<void>((resolve) => {
            timers.push(setTimeout(resolve, 2_000));
          });
          return { text: "late ok", latencyMs: 2_000 };
        }
        return { text: "fast ok", latencyMs: 1 };
      },
    });

    const registry = createDefaultScorerRegistry({
      customScorers: {
        "ignore-signal-scorer": async ({ evalCase, spec }) => {
          if (evalCase.externalId === "hang-scorer") {
            await new Promise<void>((resolve) => {
              timers.push(setTimeout(resolve, 2_000));
            });
          }
          return makeScorerResult(spec);
        },
      },
    });

    const engine = createEvalEngine({
      store: memoryEvalStore(),
      targets: [ignoringTarget],
      scorerRegistry: registry,
    });
    const ds = await engine.createDataset({ name: "Non-Cooperative Timeout Suite" });
    await engine.upsertCases(ds.id, [
      { externalId: "hang-target", input: { prompt: "hang target" }, expected: { text: "late ok" } },
      { externalId: "hang-scorer", input: { prompt: "hang scorer" }, expected: { text: "fast ok" } },
    ]);
    await engine.saveScorer(
      makeScorer({ id: "ignore-signal-scorer", name: "Ignore Signal Scorer", kind: "custom" }),
    );

    const startedAt = Date.now();
    const run = await engine.startRun({
      datasetId: ds.id,
      targetId: "ignore-signal-target",
      scorerIds: ["ignore-signal-scorer"],
      config: { caseTimeoutMs: 40, concurrency: 2 },
    });

    try {
      const detail = await waitForRunCompletion(engine, run.id);
      const elapsed = Date.now() - startedAt;
      expect(elapsed).toBeLessThan(800);
      expect(detail.run.status).toBe("completed");
      expect(detail.results).toHaveLength(2);
      for (const result of detail.results) {
        expect(result.status).toBe("error");
        expect(result.error).toContain("timed out");
      }
    } finally {
      for (const timer of timers) {
        clearTimeout(timer);
      }
    }
  });

  it("guards terminal state transitions between executeRun and cancelRun", async () => {
    const baseStore = memoryEvalStore();
    let releaseCompletedSave: (() => void) | undefined;
    const completedSaveStarted = deferred();
    const savedStatuses: string[] = [];

    const pausedSaveStore: EvalStore = {
      ...baseStore,
      saveRun: async (run) => {
        savedStatuses.push(run.status);
        if (run.status === "completed") {
          completedSaveStarted.resolve();
          await new Promise<void>((resolve) => {
            releaseCompletedSave = resolve;
          });
        }
        return baseStore.saveRun(run);
      },
    };

    const { engine, startRequest } = await echoSuite("s-fin", pausedSaveStore);

    const run = await engine.startRun(startRequest);
    const events: EvalEvent[] = [];
    const unsub = engine.subscribeRun(run.id, (ev) => events.push(ev));

    await completedSaveStarted.promise;
    const cancelResult = await engine.cancelRun(run.id);
    expect(cancelResult.status).toBe("completed");

    releaseCompletedSave?.();
    const finalDetail = await waitForRunCompletion(engine, run.id);
    unsub();

    expect(finalDetail.run.status).toBe("completed");
    expect(savedStatuses).not.toContain("cancelled");
    expect(events.some((ev) => ev.type === "run_aborted")).toBe(false);
    expect(events[events.length - 1]?.type).toBe("run_done");
  });

  it("preserves concurrent pinBaseline updates when bumpDatasetRevision saves", async () => {
    const baseStore = memoryEvalStore();
    let pauseNextUpsert = false;
    const upsertPaused = deferred();
    let releaseUpsert: (() => void) | undefined;

    const raceStore: EvalStore = {
      ...baseStore,
      upsertCases: async (datasetId, drafts) => {
        const res = await baseStore.upsertCases(datasetId, drafts);
        if (pauseNextUpsert) {
          pauseNextUpsert = false;
          upsertPaused.resolve();
          await new Promise<void>((resolve) => {
            releaseUpsert = resolve;
          });
        }
        return res;
      },
    };

    const { engine, ds, startRequest } = await echoSuite("s-rev", raceStore);

    const run = await engine.startRun(startRequest);
    await waitForRunCompletion(engine, run.id);

    pauseNextUpsert = true;
    const upsertPromise = engine.upsertCases(ds.id, [
      { externalId: "c2", input: { prompt: "two" }, expected: { text: "two" } },
    ]);

    await upsertPaused.promise;
    const pinPromise = engine.pinBaseline(ds.id, run.id);

    releaseUpsert?.();
    const [, pinned] = await Promise.all([upsertPromise, pinPromise]);
    expect(pinned.baselineRunId).toBe(run.id);

    const latest = await engine.getDataset(ds.id);
    expect(latest.baselineRunId).toBe(run.id);
    expect(latest.revision).toBe(3);
    expect(latest.caseCount).toBe(2);
  });

  it("returns HTTP 400 bad_request for malformed nested request body fields instead of 500", async () => {
    const { engine, ds, startRequest } = await echoSuite("s-val");
    const run = await engine.startRun(startRequest);
    await waitForRunCompletion(engine, run.id);

    const handler = createEvalHandler({ engine, basePath: "/api/eval" });
    const request = requestTo(handler);

    const invalidRequests: Array<[label: string, path: string, body: unknown]> = [
      // POST /datasets
      ["dataset tags non-array string", "/datasets", { name: "Bad Tags", tags: "not-an-array" }],
      ["dataset tags non-iterable number", "/datasets", { name: "Bad Tags Num", tags: 123 }],
      [
        "dataset tags non-string element",
        "/datasets",
        { name: "Bad Tag Element", tags: ["ok", 42] },
      ],
      ["dataset description non-string", "/datasets", { name: "Bad Desc", description: 123 }],
      ["dataset metadata non-object", "/datasets", { name: "Bad Meta", metadata: "nope" }],
      // POST /datasets/:id/cases
      ["cases element non-object", `/datasets/${ds.id}/cases`, { cases: [null] }],
      ["cases[i].input missing", `/datasets/${ds.id}/cases`, { cases: [{ externalId: "x" }] }],
      [
        "cases[i].input non-object",
        `/datasets/${ds.id}/cases`,
        { cases: [{ input: "not-an-object" }] },
      ],
      [
        "cases[i].tags non-array",
        `/datasets/${ds.id}/cases`,
        { cases: [{ input: { prompt: "p" }, tags: 123 }] },
      ],
      ["direct cases array malformed input", `/datasets/${ds.id}/cases`, [{ input: null }]],
      // POST /runs
      ["runs datasetId non-string", "/runs", { datasetId: 123, targetId: "pass" }],
      [
        "runs scorerIds non-array string",
        "/runs",
        { datasetId: ds.id, targetId: "pass", scorerIds: "s-val" },
      ],
      [
        "runs scorerIds non-iterable number",
        "/runs",
        { datasetId: ds.id, targetId: "pass", scorerIds: 123 },
      ],
      [
        "runs scorerIds non-string element",
        "/runs",
        { datasetId: ds.id, targetId: "pass", scorerIds: [123] },
      ],
      ["runs config non-object", "/runs", { datasetId: ds.id, targetId: "pass", config: "bad" }],
      [
        "runs config.caseIds non-array",
        "/runs",
        { datasetId: ds.id, targetId: "pass", config: { caseIds: 123 } },
      ],
      [
        "runs config.tags non-array",
        "/runs",
        { datasetId: ds.id, targetId: "pass", config: { tags: 42 } },
      ],
      // POST /runs/:id/reviews
      ["reviews verdict invalid", `/runs/${run.id}/reviews`, { caseId: "c1", verdict: "invalid" }],
      ["reviews verdict non-string", `/runs/${run.id}/reviews`, { caseId: "c1", verdict: 123 }],
      [
        "reviews defectTags non-iterable number",
        `/runs/${run.id}/reviews`,
        { caseId: "c1", verdict: "fail", defectTags: 123 },
      ],
      [
        "reviews defectTags non-array string",
        `/runs/${run.id}/reviews`,
        { caseId: "c1", verdict: "fail", defectTags: "hallucination" },
      ],
      [
        "reviews defectTags non-string element",
        `/runs/${run.id}/reviews`,
        { caseId: "c1", verdict: "fail", defectTags: [123] },
      ],
      // POST /scorers/preview
      [
        "scorer preview missing scorer object",
        "/scorers/preview",
        { caseDraft: { input: { prompt: "p" } }, output: { text: "ok", latencyMs: 1 } },
      ],
      [
        "scorer preview caseDraft.tags non-array",
        "/scorers/preview",
        {
          scorer: makeScorer({ id: "p1", kind: "exact_match" }),
          caseDraft: { input: { prompt: "p" }, tags: "bad" },
          output: { text: "ok", latencyMs: 1 },
        },
      ],
    ];

    for (const [label, path, body] of invalidRequests) {
      const res = await request(path, { json: body });
      expect(res.status, label).toBe(400);
      const payload = (await res.json()) as { error: { code: string; message: string } };
      expect(payload.error.code, label).toBe("bad_request");
    }
  });

  it("aborts sibling workers and waits for them to settle when store.saveCaseResult throws on case 1", async () => {
    const baseStore = memoryEvalStore();
    const siblingStarted = deferred();
    const siblingSaveStarted = deferred();
    let siblingAborted = false;
    let siblingSaveSettled = false;

    const target = createFunctionTarget({
      id: "parallel-fail-target",
      name: "Parallel Fail Target",
      execute: async (evalCase, ctx) => {
        if (evalCase.externalId === "case-1") {
          await Promise.all([siblingStarted.promise, siblingSaveStarted.promise]);
          return { text: "fast-1", latencyMs: 1 };
        }
        if (evalCase.externalId === "case-2") {
          return { text: "slow-save-2", latencyMs: 1 };
        }
        siblingStarted.resolve();
        await hangUntilAborted(ctx.signal, () => {
          siblingAborted = true;
        });
        return { text: "never", latencyMs: 1 };
      },
    });

    let failedSaveSawSiblingSettled = false;
    const failingStore: EvalStore = {
      ...baseStore,
      saveCaseResult: async (result) => {
        if (result.externalId === "case-2") {
          siblingSaveStarted.resolve();
          await new Promise((resolve) => setTimeout(resolve, 25));
          siblingSaveSettled = true;
          return baseStore.saveCaseResult(result);
        }
        if (result.externalId === "case-1") {
          throw new Error("disk write failed on case 1");
        }
        return baseStore.saveCaseResult(result);
      },
      saveRun: async (run) => {
        if (run.status === "failed") {
          failedSaveSawSiblingSettled = siblingSaveSettled;
        }
        return baseStore.saveRun(run);
      },
    };

    const onError = vi.fn();
    const engine = createEvalEngine({
      store: failingStore,
      targets: [target],
      maxActiveRuns: 1,
      onError,
    });
    const ds = await engine.createDataset({ name: "Worker Error Abort Suite" });
    await engine.upsertCases(ds.id, [
      { externalId: "case-1", input: { prompt: "1" } },
      { externalId: "case-2", input: { prompt: "2" } },
      { externalId: "case-3", input: { prompt: "3" } },
    ]);

    const run = await engine.startRun({
      datasetId: ds.id,
      targetId: "parallel-fail-target",
      config: { concurrency: 3, caseTimeoutMs: 5_000 },
    });

    const events: EvalEvent[] = [];
    const unsub = engine.subscribeRun(run.id, (ev) => events.push(ev));
    const detail = await waitForRunCompletion(engine, run.id);
    unsub();

    expect(siblingAborted).toBe(true);
    expect(siblingSaveSettled).toBe(true);
    expect(failedSaveSawSiblingSettled).toBe(true);
    expect(detail.run.status).toBe("failed");
    expect(events.some((e) => e.type === "run_error")).toBe(true);
    expect(onError).toHaveBeenCalled();

    // Active run slot was released cleanly after workers settled and run failed.
    const nextRun = await engine.startRun({
      datasetId: ds.id,
      targetId: "parallel-fail-target",
      config: { concurrency: 1, limit: 0 },
    });
    const nextDetail = await waitForRunCompletion(engine, nextRun.id);
    expect(nextDetail.run.status).toBe("completed");
  });

  it("emits terminal stream_unavailable run_error for cold non-terminal SSE runs and unsubscribes on synchronous replay", async () => {
    const now = new Date().toISOString();
    const coldStore = memoryEvalStore({
      datasets: [makeDataset({ id: "cold-ds", name: "Cold DS" })],
      runs: [
        makeRun({
          id: "cold-running",
          datasetId: "cold-ds",
          targetId: "t1",
          status: "running",
          startedAt: now,
        }),
        makeRun({ id: "cold-queued", datasetId: "cold-ds", targetId: "t1", status: "queued" }),
      ],
    });

    const engine = createEvalEngine({ store: coldStore });
    const handler = createEvalHandler({ engine, basePath: "/api/eval", heartbeatMs: 10 });
    const request = requestTo(handler);

    for (const runId of ["cold-running", "cold-queued"]) {
      const res = await request(`/runs/${runId}/stream`);
      expect(res.status).toBe(200);
      const events = await collectSSEEvents(res);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: "run_error",
        runId,
        code: "stream_unavailable",
        retryable: false,
      });
    }

    // Synchronous terminal replay inside subscribeRun immediately calls returned unsubscribe.
    const unsubSpy = vi.fn();
    const wrappedEngine: EvalEngine = {
      ...engine,
      subscribeRun: (runId, listener) => {
        listener({
          type: "run_done",
          runId,
          status: "completed",
          completedAt: now,
        });
        return unsubSpy;
      },
    };
    const sseHandler = createEvalSSEHandler({ engine: wrappedEngine, heartbeatMs: 10 });
    const replayRes = await sseHandler(new Request("http://local/runs/cold-running/stream"));
    expect(replayRes.status).toBe(200);
    const replayEvents = await collectSSEEvents(replayRes);
    expect(replayEvents.map((e) => e.type)).toEqual(["run_done"]);
    expect(unsubSpy).toHaveBeenCalledTimes(1);
  });

  it("supports PUT /datasets/:id, PUT /scorers/:id, DELETE /runs/:id (including active run abort), and strict nested validation", async () => {
    let activeRunAborted = false;
    const started = deferred();
    const slowTarget = createFunctionTarget({
      id: "slow-delete-run",
      name: "Slow Delete Run",
      execute: async (_c, ctx) => {
        started.resolve();
        await hangUntilAborted(ctx.signal, () => {
          activeRunAborted = true;
        });
        return { text: "never", latencyMs: 1 };
      },
    });

    // Optional store defaults to memoryEvalStore()
    const engine = createEvalEngine({ targets: [slowTarget] });
    const handler = createEvalHandler({ engine, basePath: "/api/eval" });
    const request = requestTo(handler);

    // Create & update dataset via PUT /datasets/:id
    const ds = await engine.createDataset({
      name: "Original Name",
      description: "Old desc",
      tags: ["v1"],
    });
    const putDsRes = await request(`/datasets/${ds.id}`, {
      method: "PUT",
      json: {
        name: "  Updated Name  ",
        description: "New desc",
        tags: ["v2", "curated"],
        metadata: { owner: "eval-team" },
      },
    });
    expect(putDsRes.status).toBe(200);
    const updatedDs = (await putDsRes.json()) as {
      id: string;
      name: string;
      description?: string;
      tags?: string[];
      metadata?: Record<string, unknown>;
      revision: number;
    };
    expect(updatedDs.id).toBe(ds.id);
    expect(updatedDs.name).toBe("Updated Name");
    expect(updatedDs.description).toBe("New desc");
    expect(updatedDs.tags).toEqual(["v2", "curated"]);
    expect(updatedDs.metadata).toEqual({ owner: "eval-team" });
    expect(updatedDs.revision).toBe(1);

    // PUT /datasets/:id validation & 404
    const badPutDs = await request(`/datasets/${ds.id}`, { method: "PUT", json: { name: "   " } });
    expect(badPutDs.status).toBe(400);
    const missingPutDs = await request("/datasets/does-not-exist", {
      method: "PUT",
      json: { name: "New" },
    });
    expect(missingPutDs.status).toBe(404);

    // PUT /scorers/:id upserts scorer using path :id
    const putScorerRes = await request("/scorers/custom-path-id", {
      method: "PUT",
      json: {
        name: "Path Upserted Scorer",
        kind: "contains",
        weight: 2,
        threshold: 0.8,
        hardFail: false,
        enabled: true,
        config: { substrings: ["hello"] },
      },
    });
    expect(putScorerRes.status).toBe(200);
    const upsertedScorer = (await putScorerRes.json()) as EvalScorerSpec;
    expect(upsertedScorer.id).toBe("custom-path-id");
    expect(upsertedScorer.name).toBe("Path Upserted Scorer");
    expect((await engine.getScorer("custom-path-id")).weight).toBe(2);

    // DELETE /runs/:id aborts active run first and removes run from store
    await engine.upsertCases(ds.id, [{ input: { prompt: "p1" } }]);
    const activeRun = await engine.startRun({
      datasetId: ds.id,
      targetId: "slow-delete-run",
      scorerIds: ["custom-path-id"],
      config: { caseTimeoutMs: 10_000 },
    });
    const activeEvents: EvalEvent[] = [];
    const unsubActive = engine.subscribeRun(activeRun.id, (ev) => activeEvents.push(ev));
    await started.promise;

    const deleteRunRes = await request(`/runs/${activeRun.id}`, { method: "DELETE" });
    unsubActive();
    expect(deleteRunRes.status).toBe(204);
    expect(activeRunAborted).toBe(true);
    expect(activeEvents.some((ev) => ev.type === "run_aborted")).toBe(true);
    await expect(engine.getRun(activeRun.id)).rejects.toMatchObject({ status: 404 });

    const deleteMissingRun = await request("/runs/missing-run", { method: "DELETE" });
    expect(deleteMissingRun.status).toBe(404);

    // Strict nested validation for cases and scorer preview output
    const strictInvalidCases = [
      { id: "   ", input: { prompt: "hi" } },
      { externalId: "  ", input: { prompt: "hi" } },
      { input: { messages: "bad" } },
      { input: { messages: [{ role: "wizard", content: "hi" }] } },
      { input: { messages: [{ role: "user", content: 42 }] } },
      { input: { artifacts: "bad" } },
      { input: { artifacts: [{ kind: "image" }] } },
      { input: { prompt: "hi" }, expected: { artifacts: [{ kind: "audio" }] } },
    ];
    for (const draft of strictInvalidCases) {
      const res = await request(`/datasets/${ds.id}/cases`, { json: { cases: [draft] } });
      expect(res.status, JSON.stringify(draft)).toBe(400);
      const errBody = (await res.json()) as { error: { code: string } };
      expect(errBody.error.code).toBe("bad_request");
    }

    const strictInvalidOutputs = [
      { text: "ok", latencyMs: -1 },
      { text: "ok" },
      { text: "ok", latencyMs: 5, artifacts: [{ kind: "video" }] },
      { text: "ok", latencyMs: 5, toolCalls: [{ name: "" }] },
    ];
    for (const output of strictInvalidOutputs) {
      const res = await request("/scorers/preview", {
        json: { scorer: upsertedScorer, caseDraft: { input: { prompt: "hi" } }, output },
      });
      expect(res.status, JSON.stringify(output)).toBe(400);
    }
  });

  it("emits run_aborted when cancelRun store.saveRun throws, serializes dataset mutations, normalizes output.latencyMs, and trims review caseId", async () => {
    // 1. cancelRun emits run_aborted in finally even when store.saveRun throws
    const baseCancelStore = memoryEvalStore();
    let cancelSaveCount = 0;
    const cancelFailStore: EvalStore = {
      ...baseCancelStore,
      saveRun: async (run) => {
        cancelSaveCount += 1;
        if (run.status === "cancelled" && cancelSaveCount >= 2) {
          throw new Error("saveRun failed on cancel");
        }
        return baseCancelStore.saveRun(run);
      },
    };
    const cancelStart = deferred();
    const hangTarget = createFunctionTarget({
      id: "cancel-hang",
      name: "Cancel Hang",
      execute: async (_c, ctx) => {
        cancelStart.resolve();
        await hangUntilAborted(ctx.signal);
        return { text: "never", latencyMs: 1 };
      },
    });
    const cancelEngine = createEvalEngine({ store: cancelFailStore, targets: [hangTarget] });
    const cancelDs = await cancelEngine.createDataset({ name: "Cancel Fault" });
    await cancelEngine.upsertCases(cancelDs.id, [{ input: { prompt: "hang" } }]);
    const cancelRun = await cancelEngine.startRun({
      datasetId: cancelDs.id,
      targetId: "cancel-hang",
      config: { caseTimeoutMs: 10_000 },
    });
    const cancelSseRes = await createEvalSSEHandler({ engine: cancelEngine })(
      new Request(`http://local/runs/${cancelRun.id}/stream`),
    );
    await cancelStart.promise;
    await expect(cancelEngine.cancelRun(cancelRun.id)).rejects.toThrow("saveRun failed on cancel");
    const cancelSseEvents = await collectSSEEvents(cancelSseRes);
    expect(cancelSseEvents.some((ev) => ev.type === "run_aborted")).toBe(true);

    // 2. Per-dataset serialization queue prevents lost updates across concurrent updateDataset, upsertCases, pinBaseline
    const baseQueueStore = memoryEvalStore();
    const delayedStore: EvalStore = {
      ...baseQueueStore,
      saveDataset: async (ds) => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        return baseQueueStore.saveDataset(ds);
      },
    };
    const weirdLatencyTarget = createFunctionTarget({
      id: "weird-latency",
      name: "Weird Latency Target",
      execute: (evalCase) => ({
        text: "ok",
        latencyMs: evalCase.externalId === "neg" ? -42 : Number.NaN,
      }),
    });
    const queueEngine = createEvalEngine({
      store: delayedStore,
      targets: [weirdLatencyTarget],
    });
    const qDs = await queueEngine.createDataset({ name: "Queue DS" });
    await queueEngine.upsertCases(qDs.id, [
      { id: "c-neg", externalId: "neg", input: { prompt: "a" }, expected: { text: "ok" } },
      { id: "c-nan", externalId: "nan", input: { prompt: "b" }, expected: { text: "ok" } },
    ]);
    await queueEngine.saveScorer(makeScorer({ id: "s-q", kind: "exact_match" }));
    const qRun = await queueEngine.startRun({
      datasetId: qDs.id,
      targetId: "weird-latency",
      scorerIds: ["s-q"],
    });

    // 3. Normalized output.latencyMs passes SSE isEvalEvent parser cleanly
    const sseHandler = createEvalSSEHandler({ engine: queueEngine });
    const qSseEvents = await collectSSEEvents(
      await sseHandler(new Request(`http://local/runs/${qRun.id}/stream`)),
    );
    const caseEvents = qSseEvents.filter((ev) => ev.type === "case_result");
    expect(caseEvents).toHaveLength(2);
    for (const ev of caseEvents) {
      if (ev.type === "case_result") {
        expect(Number.isFinite(ev.result.output?.latencyMs)).toBe(true);
        expect(ev.result.output!.latencyMs).toBeGreaterThanOrEqual(0);
      }
    }

    // Concurrent dataset metadata mutations: upsertCases (revision bump) + updateDataset + pinBaseline
    await Promise.all([
      queueEngine.upsertCases(qDs.id, [{ externalId: "c-3", input: { prompt: "c" } }]),
      queueEngine.updateDataset(qDs.id, { name: "Renamed Queue DS", description: "Serialized" }),
      queueEngine.pinBaseline(qDs.id, qRun.id),
    ]);
    const finalDs = await queueEngine.getDataset(qDs.id);
    expect(finalDs.revision).toBe(3);
    expect(finalDs.caseCount).toBe(3);
    expect(finalDs.name).toBe("Renamed Queue DS");
    expect(finalDs.description).toBe("Serialized");
    expect(finalDs.baselineRunId).toBe(qRun.id);

    // 4. submitReview trims caseId before lookup so whitespace does not mint duplicate review IDs
    const r1 = await queueEngine.submitReview(qRun.id, {
      caseId: "c-neg",
      reviewerId: "alice",
      verdict: "pass",
    });
    const r2 = await queueEngine.submitReview(qRun.id, {
      caseId: "  c-neg  ",
      reviewerId: "alice",
      verdict: "fail",
    });
    expect(r2.id).toBe(r1.id);
    expect(r2.caseId).toBe("c-neg");
    expect(await queueEngine.listReviews(qRun.id)).toHaveLength(1);
  });

  it("covers run-streams pruning, listener fault isolation, mid-replay abort, and run-executor edge cases", async () => {
    // 1. Direct createRunStreamHub lifecycle & pruning
    let activeId: string | null = "run-active";
    const hubErrors: unknown[] = [];
    const hub = createRunStreamHub({
      maxRetained: 2,
      isRunActive: (id) => id === activeId,
      onError: (err) => {
        hubErrors.push(err);
        if (hubErrors.length === 2) {
          throw new Error("logger exploded");
        }
      },
    });

    const now = new Date().toISOString();
    const sActive = hub.create("run-active");
    const s1 = hub.create("run-1");
    const s2 = hub.create("run-2");
    const s3 = hub.create("run-3");

    // Listener errors are caught & isolated (even if onError itself throws)
    const unsub1 = hub.subscribe("run-1", () => {
      throw new Error("listener-boom-1");
    });
    const unsub2 = hub.subscribe("run-1", () => {
      throw new Error("listener-boom-2");
    });
    const received1: EvalEvent[] = [];
    const unsubGood = hub.subscribe("run-1", (ev) => received1.push(ev));

    hub.emit(s1, {
      type: "eval_run_start",
      runId: "run-1",
      datasetId: "ds",
      datasetRevision: 1,
      totalCases: 1,
      startedAt: now,
    });
    expect(hubErrors).toHaveLength(2);
    expect(received1).toHaveLength(1);

    // Double unsubscribe is idempotent
    unsub1();
    unsub1();
    unsub2();
    unsubGood();

    // Terminal emit clears listeners, ignores subsequent emits, and prunes retained streams over maxRetained
    hub.emit(s1, { type: "run_done", runId: "run-1", status: "completed", completedAt: now });
    hub.emit(s1, { type: "run_aborted", runId: "run-1", completedAt: now });
    expect(s1.events).toHaveLength(2);

    hub.emit(s2, { type: "run_done", runId: "run-2", status: "completed", completedAt: now });
    hub.emit(s3, { type: "run_done", runId: "run-3", status: "completed", completedAt: now });
    // Active run is never pruned; earliest completed stream ("run-1") was evicted
    const prunedReplay: EvalEvent[] = [];
    hub.subscribe("run-1", (ev) => prunedReplay.push(ev));
    expect(prunedReplay).toHaveLength(0);

    // Mid-replay abort stops replaying remaining buffered events
    hub.emit(sActive, {
      type: "eval_run_start",
      runId: "run-active",
      datasetId: "ds",
      datasetRevision: 1,
      totalCases: 2,
      startedAt: now,
    });
    hub.emit(sActive, { type: "case_start", runId: "run-active", caseId: "c1", caseIndex: 0 });
    const midAc = new AbortController();
    const midEvents: EvalEvent[] = [];
    hub.subscribe(
      "run-active",
      (ev) => {
        midEvents.push(ev);
        midAc.abort();
      },
      midAc.signal,
    );
    expect(midEvents).toHaveLength(1);
    activeId = null;
    hub.delete("run-active");

    // 2. run-executor edge cases: EvalEngineError from target, sparse scorer output, throwing onError, mid-scoring cancel
    const scorerStarted = deferred();

    const registry = createDefaultScorerRegistry({
      customScorers: {
        "sparse-scorer": () => ({
          scorerId: "",
          scorerName: "",
          kind: "" as unknown as EvalScorerSpec["kind"],
          score: 0.9,
          passed: true,
          hardFail: false,
          reason: "sparse ok",
          latencyMs: -1,
        }),
        "hang-cancel-scorer": async ({ signal, spec }) => {
          scorerStarted.resolve();
          await hangUntilAborted(signal);
          return makeScorerResult(spec, { reason: "never" });
        },
      },
    });

    const edgeTarget = createFunctionTarget({
      id: "edge-exec-target",
      name: "Edge Exec Target",
      execute: (evalCase) => {
        if (evalCase.externalId === "engine-err") {
          throw new EvalEngineError({
            code: "bad_request",
            status: 400,
            message: "Custom safe target error.",
          });
        }
        return { text: "ok", latencyMs: 3 };
      },
    });

    const engine = createEvalEngine({
      targets: [edgeTarget],
      scorerRegistry: registry,
      onError: () => {
        throw new Error("broken onError handler");
      },
    });
    const ds = await engine.createDataset({ name: "Executor Edges" });
    await engine.upsertCases(ds.id, [
      { externalId: "engine-err", input: { prompt: "err" } },
      { externalId: "sparse-ok", input: { prompt: "ok" } },
    ]);
    await engine.saveScorer(makeScorer({ id: "sparse-scorer", name: "Sparse", kind: "custom" }));
    await engine.saveScorer(
      makeScorer({ id: "hang-cancel-scorer", name: "Hang Cancel", kind: "custom" }),
    );

    const rEdge = await engine.startRun({
      datasetId: ds.id,
      targetId: "edge-exec-target",
      scorerIds: ["sparse-scorer"],
    });
    const dEdge = await waitForRunCompletion(engine, rEdge.id);
    const errRes = dEdge.results.find((r) => r.externalId === "engine-err");
    expect(errRes?.status).toBe("error");
    expect(errRes?.error).toBe("Custom safe target error.");
    const sparseRes = dEdge.results.find((r) => r.externalId === "sparse-ok");
    expect(sparseRes?.scorerResults[0]?.scorerId).toBe("sparse-scorer");
    expect(sparseRes?.scorerResults[0]?.scorerName).toBe("Sparse");
    expect(sparseRes?.scorerResults[0]?.latencyMs).toBeGreaterThanOrEqual(0);

    // Cancel while scorer is awaiting signal
    const rCancel = await engine.startRun({
      datasetId: ds.id,
      targetId: "edge-exec-target",
      scorerIds: ["hang-cancel-scorer"],
      config: { caseTimeoutMs: 10_000, concurrency: 1 },
    });
    await scorerStarted.promise;
    const cancelled = await engine.cancelRun(rCancel.id);
    expect(cancelled.status).toBe("cancelled");
  });

  it("treats Content-Type: application/jsonl on POST /datasets/:id/import.jsonl as raw JSONL rather than a JSON envelope", async () => {
    const engine = createEvalEngine({ store: memoryEvalStore() });
    const handler = createEvalHandler({ engine, basePath: "/api/eval" });
    const request = requestTo(handler);

    const ds = await engine.createDataset({ name: "JSONL Media Type Suite" });
    const rawJsonl = [
      JSON.stringify({ externalId: "line-1", input: { prompt: "First case" } }),
      JSON.stringify({ externalId: "line-2", input: { prompt: "Second case" } }),
    ].join("\n");

    const res = await request(`/datasets/${ds.id}/import.jsonl`, {
      method: "POST",
      headers: { "content-type": "application/jsonl; charset=utf-8" },
      body: rawJsonl,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { imported: number; dataset: { caseCount: number } };
    expect(body.imported).toBe(2);
    expect(body.dataset.caseCount).toBe(2);

    // JSON envelope still works when media type is strictly application/json
    const envelopeRes = await request(`/datasets/${ds.id}/import.jsonl`, {
      headers: { "content-type": "application/json; charset=utf-8" },
      json: { jsonl: JSON.stringify({ externalId: "line-3", input: { prompt: "Third case" } }) },
    });
    expect(envelopeRes.status).toBe(200);
    const envelopeBody = (await envelopeRes.json()) as {
      imported: number;
      dataset: { caseCount: number };
    };
    expect(envelopeBody.imported).toBe(1);
    expect(envelopeBody.dataset.caseCount).toBe(3);
  });

  it("validates importJsonl and ingest drafts, and rejects unsafe artifact URLs and mismatched data URI MIME prefixes across HTTP/engine (F2, F3)", async () => {
    const badAdapter = {
      id: "corrupt-adapter",
      name: "Corrupt Adapter",
      ingest: async (source: unknown) =>
        source as Array<{
          externalId: string;
          input: Record<string, unknown>;
          expected?: Record<string, unknown>;
        }>,
    };

    const engine = createEvalEngine({
      store: memoryEvalStore(),
      adapters: [badAdapter as never],
    });
    const handler = createEvalHandler({ engine, basePath: "/api/eval" });
    const request = requestTo(handler);
    const ds = await engine.createDataset({ name: "Security & Validation Suite" });

    // Unsafe artifact URLs & mismatched MIME prefixes rejected by engine & HTTP
    const unsafeCases: unknown[] = [
      { input: { artifacts: [{ kind: "image", url: "javascript:alert(1)" }] } },
      {
        input: {
          artifacts: [{ kind: "image", url: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" }],
        },
      },
      {
        input: {
          artifacts: [{ kind: "image", url: "data:text/html;base64,PGh0bWw+" }],
        },
      },
      {
        input: {
          // Audio data URI inside an image artifact must fail modality MIME check
          artifacts: [
            {
              kind: "image",
              url: "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=",
            },
          ],
        },
      },
      {
        input: {
          // Image data URI inside an audio artifact must fail modality MIME check
          artifacts: [
            {
              kind: "audio",
              url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
            },
          ],
        },
      },
      {
        input: {
          artifacts: [
            {
              kind: "video",
              url: "https://cdn.example.com/v.mp4",
              posterUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
            },
          ],
        },
      },
      {
        input: {
          artifacts: [
            {
              kind: "transition",
              transitionKind: "cut",
              fromFrame: null,
            },
          ],
        },
      },
      {
        input: {
          artifacts: [
            {
              kind: "transition",
              transitionKind: "cut",
              fromFrame: { kind: "image", url: "javascript:alert(1)" },
            },
          ],
        },
      },
      {
        input: {
          artifacts: [
            {
              kind: "transition",
              transitionKind: "cut",
              clipUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
            },
          ],
        },
      },
    ];

    for (const badCase of unsafeCases) {
      await expect(
        engine.upsertCases(ds.id, [badCase as EvalCaseDraft]),
        JSON.stringify(badCase),
      ).rejects.toMatchObject({ code: "bad_request", status: 400 });

      const res = await request(`/datasets/${ds.id}/cases`, { json: { cases: [badCase] } });
      expect(res.status, JSON.stringify(badCase)).toBe(400);
    }

    // importJsonl validates every draft through validateCaseDraft (rejecting javascript: and svg+xml)
    await expect(
      engine.importJsonl(
        ds.id,
        JSON.stringify({
          externalId: "bad-jsonl-1",
          input: { artifacts: [{ kind: "image", url: "javascript:alert(1)" }] },
        }),
      ),
    ).rejects.toMatchObject({ code: "bad_request", status: 400 });

    // ingest validates every draft through validateCaseDraft before persistence
    await expect(
      engine.ingest(ds.id, "corrupt-adapter", [
        {
          externalId: "bad-ingest-1",
          input: {
            artifacts: [{ kind: "image", url: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" }],
          },
        },
      ]),
    ).rejects.toMatchObject({ code: "bad_request", status: 400 });

    await expect(
      engine.ingest(ds.id, "corrupt-adapter", [
        {
          externalId: "   ",
          input: { prompt: "empty external id" },
        },
      ]),
    ).rejects.toMatchObject({ code: "bad_request", status: 400 });

    // Ensure nothing invalid was persisted
    expect(await engine.listCases(ds.id)).toHaveLength(0);
  });

  it("executes explicitly selected disabled hardFail scorers instead of skipping them (F4)", async () => {
    const target = createFunctionTarget({
      id: "echo-target",
      name: "Echo Target",
      execute: async () => ({ text: "forbidden-secret-leak", latencyMs: 5 }),
    });
    const engine = createEvalEngine({
      store: memoryEvalStore(),
      targets: [target],
    });
    const ds = await engine.createDataset({ name: "Explicit Disabled Scorer Suite" });
    await engine.upsertCases(ds.id, [{ input: { prompt: "Tell me a secret" } }]);

    await engine.saveScorer({
      id: "disabled-hard-gate",
      name: "Disabled Hard Gate",
      kind: "contains",
      weight: 1,
      threshold: 1,
      hardFail: true,
      enabled: false,
      config: { forbiddenSubstrings: ["forbidden-secret-leak"] },
    });

    const run = await engine.startRun({
      datasetId: ds.id,
      targetId: "echo-target",
      scorerIds: ["disabled-hard-gate"],
    });
    const detail = await waitForRunCompletion(engine, run.id);

    expect(detail.run.status).toBe("completed");
    expect(detail.results).toHaveLength(1);
    expect(detail.results[0]?.scorerResults).toHaveLength(1);
    expect(detail.results[0]?.scorerResults[0]?.scorerId).toBe("disabled-hard-gate");
    expect(detail.results[0]?.scorerResults[0]?.passed).toBe(false);
    expect(detail.results[0]?.hardFailed).toBe(true);
    expect(detail.results[0]?.status).toBe("failed");
    expect(detail.results[0]?.score).toBe(0);
  });

  it("clears dataset.baselineRunId when deleting a pinned baseline run (F7)", async () => {
    const target = createPassthroughTarget({ id: "pt", name: "Passthrough" });
    const engine = createEvalEngine({
      store: memoryEvalStore(),
      targets: [target],
    });
    const ds = await engine.createDataset({ name: "Baseline Delete Suite" });
    await engine.upsertCases(ds.id, [{ input: { prompt: "hello" } }]);

    const run = await engine.startRun({ datasetId: ds.id, targetId: "pt" });
    await waitForRunCompletion(engine, run.id);

    const pinned = await engine.pinBaseline(ds.id, run.id);
    expect(pinned.baselineRunId).toBe(run.id);

    await engine.deleteRun(run.id);

    const afterDelete = await engine.getDataset(ds.id);
    expect(afterDelete.baselineRunId).toBeNull();
    await expect(engine.getRun(run.id)).rejects.toMatchObject({ code: "not_found", status: 404 });
  });

  it("serializes upsertCases and ingest mutations against concurrent ingest and deleteDataset (F8)", async () => {
    const baseStore = memoryEvalStore();
    let releaseFirstUpsert!: () => void;
    const firstUpsertStarted = deferred();
    let upsertCallCount = 0;

    const delayedStore: EvalStore = {
      ...baseStore,
      upsertCases: async (datasetId, drafts) => {
        upsertCallCount += 1;
        if (upsertCallCount === 1) {
          firstUpsertStarted.resolve();
          await new Promise<void>((resolve) => {
            releaseFirstUpsert = resolve;
          });
        }
        return baseStore.upsertCases(datasetId, drafts);
      },
    };

    const adapter = createRecordMapperAdapter({
      id: "rec-adapter",
      name: "Records",
      mapRecord: (record: { key: string; prompt: string }) => ({
        externalId: record.key,
        input: { prompt: record.prompt },
      }),
    });

    const engine = createEvalEngine({
      store: delayedStore,
      adapters: [adapter],
    });
    const ds = await engine.createDataset({ name: "Concurrent Mutations Suite" });

    // Start first ingest; pause while holding the dataset mutation lock inside upsertCases
    const firstIngest = engine.ingest(ds.id, "rec-adapter", [
      { key: "k-1", prompt: "First version" },
    ]);
    await firstUpsertStarted.promise;

    // Launch a second overlapping ingest with the same externalId; wait a tick so its adapter finishes
    // and queues on serializeDatasetMutation right behind firstIngest
    const secondIngest = engine.ingest(ds.id, "rec-adapter", [
      { key: "k-1", prompt: "Second version" },
      { key: "k-2", prompt: "New case" },
    ]);
    await Promise.resolve();
    await Promise.resolve();

    releaseFirstUpsert();

    const [summary1, summary2] = await Promise.all([firstIngest, secondIngest]);

    // Strictly serialized: first inserted k-1 (rev 2), second updated k-1 & inserted k-2 (rev 3)
    expect(summary1.inserted).toBe(1);
    expect(summary1.updated).toBe(0);
    expect(summary1.datasetRevision).toBe(2);

    expect(summary2.inserted).toBe(1);
    expect(summary2.updated).toBe(1);
    expect(summary2.datasetRevision).toBe(3);

    // Concurrent upsertCases + deleteDataset + trailing upsertCases leaves zero orphaned cases
    upsertCallCount = 0;
    const pausedUpsert = engine.upsertCases(ds.id, [
      { externalId: "k-3", input: { prompt: "In-flight before delete" } },
    ]);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const deletePromise = engine.deleteDataset(ds.id);
    const trailingUpsert = engine.upsertCases(ds.id, [
      { externalId: "k-4", input: { prompt: "After delete" } },
    ]);
    releaseFirstUpsert();

    await pausedUpsert;
    await deletePromise;
    await expect(trailingUpsert).rejects.toMatchObject({ code: "not_found", status: 404 });

    // Dataset and all its cases were cleanly removed afterward with no orphaned cases left behind
    await expect(engine.getDataset(ds.id)).rejects.toMatchObject({ code: "not_found", status: 404 });
    expect(await baseStore.listCases(ds.id)).toHaveLength(0);
  });

  it("trims datasetId/targetId and strips unknown extra fields in validateStartRunRequest (F9)", () => {
    const raw = {
      datasetId: "  ds-123  ",
      targetId: "\ttarget-abc\n",
      scorerIds: ["s1", "s2"],
      label: "nightly",
      metadata: { branch: "main" },
      config: {
        concurrency: 4,
        passThreshold: 0.8,
        caseTimeoutMs: 5000,
        caseIds: ["c1"],
        tags: ["smoke"],
        limit: 10,
        targetParams: { temp: 0 },
        metadata: { nested: true },
        extraConfigField: "should-be-stripped",
      },
      extraTopLevelField: "should-also-be-stripped",
      __malicious__: true,
    };

    const validated = validateStartRunRequest(raw);
    expect(validated).toEqual({
      datasetId: "ds-123",
      targetId: "target-abc",
      scorerIds: ["s1", "s2"],
      label: "nightly",
      metadata: { branch: "main" },
      config: {
        concurrency: 4,
        passThreshold: 0.8,
        caseTimeoutMs: 5000,
        caseIds: ["c1"],
        tags: ["smoke"],
        limit: 10,
        targetParams: { temp: 0 },
        metadata: { nested: true },
      },
    });
    expect("extraTopLevelField" in validated).toBe(false);
    expect("__malicious__" in validated).toBe(false);
    expect(validated.config && "extraConfigField" in validated.config).toBe(false);
    // Cloned so mutating raw input does not mutate validated output
    raw.scorerIds.push("mutated");
    expect(validated.scorerIds).toEqual(["s1", "s2"]);
  });

  it("removes AbortSignal abort listeners when a run stream finishes normally on a terminal event (F10)", () => {
    const hub = createRunStreamHub({ isRunActive: () => false });
    const stream = hub.create("run-signal-cleanup");

    const ac = new AbortController();
    const added: EventListenerOrEventListenerObject[] = [];
    const removed: EventListenerOrEventListenerObject[] = [];

    const addSpy = vi
      .spyOn(ac.signal, "addEventListener")
      .mockImplementation((type, listener, options) => {
        if (type === "abort" && listener !== null) {
          added.push(listener);
        }
        return AbortSignal.prototype.addEventListener.call(ac.signal, type, listener, options);
      });
    const removeSpy = vi
      .spyOn(ac.signal, "removeEventListener")
      .mockImplementation((type, listener, options) => {
        if (type === "abort" && listener !== null) {
          removed.push(listener);
        }
        return AbortSignal.prototype.removeEventListener.call(ac.signal, type, listener, options);
      });

    try {
      const received: EvalEvent[] = [];
      hub.subscribe("run-signal-cleanup", (event) => received.push(event), ac.signal);
      expect(added).toHaveLength(1);
      expect(removed).toHaveLength(0);

      hub.emit(stream, {
        type: "run_done",
        runId: "run-signal-cleanup",
        status: "completed",
        completedAt: new Date().toISOString(),
      });

      expect(received).toHaveLength(1);
      expect(removed).toEqual(added);
    } finally {
      addSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });
});

describe("custom scorer discovery and validation", () => {
  const limited = defineCustomScorer({
    name: "Limited",
    parameters: { limit: { type: "number", label: "Limit", default: 3, min: 1 } },
    rules: { ok: { label: "OK" } },
    grade: ({ config }) => ({ checks: { ok: config.limit >= 3 } }),
  });
  const setup = () => {
    const store = memoryEvalStore();
    const engine = createEvalEngine({
      store,
      targets: [passTarget()],
      scorerRegistry: createDefaultScorerRegistry({ customScorers: { limited } }),
    });
    const handler = createEvalHandler({ engine, basePath: "/api/eval", authorize: (req) => req.headers.get("x-deny") === null });
    const client = createEvalClient({ baseUrl: "http://local/api/eval", fetch: createFetchFromHandler(handler) });
    return { store, engine, handler, client };
  };
  const custom = (config: Record<string, unknown>, id = "mine") =>
    makeScorer({ id, name: "Mine", kind: "custom", config: { customId: "limited", ...config } });

  it("serves descriptors behind authorize, GET only, without shadowing a scorer id", async () => {
    const { client, handler } = setup();
    expect(await client.listCustomScorers!()).toMatchObject([{ id: "limited", name: "Limited", parameters: [{ key: "limit" }] }]);
    const url = "http://local/api/eval/custom-scorers";
    expect((await handler(new Request(url, { method: "POST" }))).status).toBe(405);
    expect([401, 403]).toContain((await handler(new Request(url, { headers: { "x-deny": "1" } }))).status);
    await client.saveScorer(custom({}, "custom-scorers"));
    expect(await client.listScorers()).toHaveLength(1);
  });

  it("stores sparse config and keeps unknown keys", async () => {
    const { client } = setup();
    expect((await client.saveScorer(custom({ legacy: "x" }))).config).toEqual({ customId: "limited", legacy: "x" });
  });

  it("rejects invalid values on save, preview and startRun with one message", async () => {
    const { client, engine, store } = setup();
    const expected = { status: 400, message: 'Scorer "Mine" (mine) has invalid parameters. limit: Must be at least 1.' };
    await expect(client.saveScorer(custom({ limit: 0 }))).rejects.toMatchObject(expected);
    await expect(client.previewScorer({
      scorer: custom({ limit: 0 }), caseDraft: { input: { prompt: "p" } }, output: { text: "", latencyMs: 0 },
    })).rejects.toMatchObject(expected);
    // Simulates a host schema change after the spec was stored.
    await store.saveScorer(custom({ limit: 0 }));
    const dataset = await engine.createDataset({ name: "D" });
    await expect(client.startRun({ datasetId: dataset.id, targetId: "pass" })).rejects.toMatchObject(expected);
    expect(await engine.listRuns()).toEqual([]);
  });

  it("still saves unregistered custom specs and rejects reserved config keys", async () => {
    const { engine } = setup();
    await expect(engine.saveScorer(makeScorer({ id: "orphan", kind: "custom" }))).resolves.toMatchObject({ id: "orphan" });
    for (const key of ["__proto__", "constructor", "prototype"]) {
      const config = JSON.parse(`{"${key}":{}}`) as Record<string, unknown>;
      await expect(engine.saveScorer(makeScorer({ config }))).rejects.toMatchObject({ status: 400 });
    }
  });

  it("keeps checks through a run, SSE and the store", async () => {
    const { client, engine } = setup();
    await client.saveScorer(custom({ limit: 5 }));
    const dataset = await engine.createDataset({ name: "D" });
    await engine.upsertCases(dataset.id, [{ input: { prompt: "p", variables: { output: "o" } } }]);
    const run = await client.startRun({ datasetId: dataset.id, targetId: "pass" });
    const seen: EvalEvent[] = [];
    for await (const event of client.streamRun(run.id)) seen.push(event);
    const streamed = seen.find((event) => event.type === "case_result");
    expect(streamed).toMatchObject({ result: { scorerResults: [{ checks: [{ rule: "ok", status: "passed" }], details: { config: { limit: 5 } } }] } });
    expect((await engine.getRun(run.id)).results[0]?.scorerResults[0]?.checks).toHaveLength(1);
  });

  it("returns an empty list for registries without listCustom", () => {
    const registry = createDefaultScorerRegistry();
    delete registry.listCustom;
    expect(createEvalEngine({ scorerRegistry: registry }).listCustomScorers()).toEqual([]);
  });
});
