import { describe, expect, it, vi } from "vitest";

import {
  compareRuns,
  computeConcordance,
  computeRunMetrics,
  createEvalClient,
  createEvalSSEParser,
  encodeEvalSSE,
  EVAL_PROTOCOL_HEADER,
  EVAL_PROTOCOL_VERSION,
  initialEvalRunStreamState,
  isEvalEvent,
  parseEvalDatasetJsonl,
  percentile,
  reduceEvalRun,
  safeArtifactUrl,
  serializeEvalDatasetJsonl,
  wilsonInterval95,
  type EvalArtifact,
  type EvalCaseDraft,
  type EvalCaseResult,
  type EvalDataset,
  type EvalEvent,
  type EvalHumanReview,
  type EvalIngestionSummary,
  type EvalRun,
  type EvalRunMetrics,
  type EvalScorerKind,
  type EvalScorerResult,
  type EvalScorerSpec,
} from "../../src/eval/index.js";

const encoder = new TextEncoder();

function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      freezeDeep(child);
    }
  }
  return value;
}

function makeScorerSpec(overrides: Partial<EvalScorerSpec> = {}): EvalScorerSpec {
  return {
    id: "scorer-1",
    name: "Exact Match",
    kind: "exact_match",
    weight: 1,
    threshold: 0.7,
    hardFail: false,
    enabled: true,
    config: {},
    ...overrides,
  };
}

function makeScorerResult(overrides: Partial<EvalScorerResult> = {}): EvalScorerResult {
  return {
    scorerId: "scorer-1",
    scorerName: "Exact Match",
    kind: "exact_match",
    score: 1,
    passed: true,
    hardFail: false,
    reason: "Matched expected text",
    latencyMs: 5,
    ...overrides,
  };
}

function makeCaseResult(overrides: Partial<EvalCaseResult> = {}): EvalCaseResult {
  return {
    runId: "run-1",
    caseId: "case-1",
    status: "passed",
    score: 1,
    hardFailed: false,
    output: {
      text: "Here is a mellow jazz playlist.",
      latencyMs: 120,
      inputTokens: 100,
      outputTokens: 50,
      costUsd: 0.002,
    },
    scorerResults: [makeScorerResult()],
    latencyMs: 120,
    completedAt: "2026-12-07T10:00:01.000Z",
    ...overrides,
  };
}

function makeMetrics(overrides: Partial<EvalRunMetrics> = {}): EvalRunMetrics {
  return {
    totalCases: 2,
    passCount: 2,
    failCount: 0,
    errorCount: 0,
    passRate: 1,
    wilson95: wilsonInterval95(2, 2),
    averageScore: 1,
    latencyMs: { p50: 120, p95: 150, mean: 135 },
    tokens: { input: 200, output: 100, total: 300 },
    costUsd: 0.004,
    byScorer: {
      "scorer-1": {
        scorerId: "scorer-1",
        scorerName: "Exact Match",
        kind: "exact_match",
        passCount: 2,
        failCount: 0,
        passRate: 1,
        averageScore: 1,
      },
    },
    ...overrides,
  };
}

function makeRun(overrides: Partial<EvalRun> = {}): EvalRun {
  return {
    id: "run-1",
    datasetId: "ds-1",
    datasetRevision: 1,
    targetId: "target-v1",
    scorerIds: ["scorer-1"],
    status: "completed",
    config: {
      concurrency: 4,
      passThreshold: 0.7,
      caseTimeoutMs: 30_000,
    },
    metrics: makeMetrics(),
    createdAt: "2026-12-07T10:00:00.000Z",
    startedAt: "2026-12-07T10:00:00.100Z",
    completedAt: "2026-12-07T10:00:02.000Z",
    ...overrides,
  };
}

describe("safeArtifactUrl", () => {
  it("allows safe relative, https, and http URLs", () => {
    expect(safeArtifactUrl("/assets/clip.png")).toBe("/assets/clip.png");
    expect(safeArtifactUrl("https://cdn.example.com/a.mp4")).toBe("https://cdn.example.com/a.mp4");
    expect(safeArtifactUrl("http://localhost:3000/a.wav")).toBe("http://localhost:3000/a.wav");
  });

  it("rejects protocol-relative, script schemes, HTML/SVG data URIs, control chars, and backslashes", () => {
    const blocked = [
      "",
      "   ",
      "//evil.com/x",
      "/\\evil",
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "vbscript:x",
      "data:text/html;base64,PHNjcmlwdD4=",
      "data:image/svg+xml;base64,PHN2Zz4=",
      "https://cdn.example.com/a\rb.png",
      "https://cdn.example.com/a\nb.png",
      "/assets/a\0b.png",
      "https://cdn.example.com/a\\b.png",
      "file:///etc/passwd",
    ];

    for (const url of blocked) {
      expect(safeArtifactUrl(url), `default should reject ${JSON.stringify(url)}`).toBeNull();
      expect(
        safeArtifactUrl(url, { allowDataUri: true }),
        `allowDataUri should still reject ${JSON.stringify(url)}`,
      ).toBeNull();
    }
  });

  it("gates base64 media data URIs behind allowDataUri and enforces maxDataUriBytes", () => {
    const allowedDataUris = [
      "data:image/png;base64,iVBORw0KGgo=",
      "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
      "data:image/webp;base64,UklGRh4AAABXRUJQ",
      "data:audio/wav;base64,UklGRiQAAABXQVZF",
      "data:audio/mpeg;base64,SUQzAwAAAAAA",
      "data:video/webm;base64,GkXfo59ChoEBQveB",
      "data:video/mp4;base64,AAAAIGZ0eXBpc29t",
    ];

    for (const uri of allowedDataUris) {
      expect(safeArtifactUrl(uri), `default rejects ${uri}`).toBeNull();
      expect(safeArtifactUrl(uri, { allowDataUri: false }), `explicit false rejects ${uri}`).toBeNull();
      expect(safeArtifactUrl(uri, { allowDataUri: true }), `allowDataUri permits ${uri}`).toBe(uri);
    }

    const largeBase64 = "A".repeat(200);
    const largeUri = `data:image/png;base64,${largeBase64}`;
    expect(safeArtifactUrl(largeUri, { allowDataUri: true, maxDataUriBytes: 64 })).toBeNull();
    expect(safeArtifactUrl(largeUri, { allowDataUri: true, maxDataUriBytes: 512 })).toBe(largeUri);
  });
});

describe("eval SSE protocol", () => {
  const sampleScorerResult = makeScorerResult({ reason: "Exact match — café 🎵" });
  const sampleCaseResult = makeCaseResult({
    output: { text: "Playlist: Café Chill 🎵", latencyMs: 85, inputTokens: 40, outputTokens: 20, costUsd: 0.001 },
    scorerResults: [sampleScorerResult],
  });
  const sampleMetrics = makeMetrics();

  const allEvents: readonly EvalEvent[] = [
    {
      type: "eval_run_start",
      runId: "run-1",
      datasetId: "ds-1",
      datasetRevision: 3,
      totalCases: 2,
      startedAt: "2026-12-07T10:00:00.000Z",
    },
    {
      type: "case_start",
      runId: "run-1",
      caseId: "case-1",
      caseIndex: 0,
    },
    {
      type: "scorer_result",
      runId: "run-1",
      caseId: "case-1",
      result: sampleScorerResult,
    },
    {
      type: "case_result",
      runId: "run-1",
      result: sampleCaseResult,
    },
    {
      type: "run_summary",
      runId: "run-1",
      metrics: sampleMetrics,
    },
    {
      type: "run_done",
      runId: "run-1",
      status: "completed",
      completedAt: "2026-12-07T10:00:04.000Z",
      metrics: sampleMetrics,
    },
    {
      type: "run_aborted",
      runId: "run-1",
      reason: "User cancelled run",
      completedAt: "2026-12-07T10:00:03.000Z",
    },
    {
      type: "run_error",
      runId: "run-1",
      code: "internal",
      message: "Worker crashed",
      retryable: false,
    },
  ];

  it("exports expected protocol version and header constants", () => {
    expect(EVAL_PROTOCOL_VERSION).toBe(1);
    expect(EVAL_PROTOCOL_HEADER).toBe("x-pelen-eval");
  });

  it("validates all 8 EvalEvent shapes via isEvalEvent and rejects invalid objects", () => {
    for (const event of allEvents) {
      expect(isEvalEvent(event), `should accept ${event.type}`).toBe(true);
    }

    const invalid: unknown[] = [
      null,
      undefined,
      "eval_run_start",
      42,
      {},
      { type: "unknown_event", runId: "run-1" },
      { type: "eval_run_start", runId: 123 },
      { type: "case_start", runId: "run-1" },
      { type: "scorer_result", runId: "run-1", caseId: "c1" },
      { type: "case_result", runId: "run-1" },
      { type: "run_summary", runId: "run-1" },
      { type: "run_done", runId: "run-1", status: "bogus" },
      { type: "run_aborted" },
      { type: "run_error", runId: "run-1", code: "internal" },
    ];

    for (const candidate of invalid) {
      expect(isEvalEvent(candidate), `should reject ${JSON.stringify(candidate)}`).toBe(false);
    }
  });

  it("accepts all 16 canonical EvalScorerKind values in isEvalEvent and rejects unspecified kinds", () => {
    const canonicalKinds: readonly EvalScorerKind[] = [
      "exact_match",
      "contains",
      "regex",
      "json_schema",
      "json_field_match",
      "numeric_range",
      "label_match",
      "guardrail_compliance",
      "latency_budget",
      "cost_budget",
      "image_technical",
      "audio_technical",
      "video_transition",
      "llm_judge",
      "judge_panel",
      "custom",
    ];

    expect(canonicalKinds).toHaveLength(16);

    for (const kind of canonicalKinds) {
      const event: EvalEvent = {
        type: "scorer_result",
        runId: "run-1",
        caseId: "case-1",
        result: makeScorerResult({
          kind,
          details: { checked: true },
          ...(kind === "judge_panel"
            ? {
                panelVotes: [
                  { provider: "openai", model: "gpt-4o", score: 0.9, passed: true },
                  { provider: "anthropic", model: "claude-sonnet", score: 0.8, passed: true },
                ],
                panelSpread: 0.1,
                panelAgreement: 1,
              }
            : {}),
        }),
      };
      expect(isEvalEvent(event), `should accept canonical scorer kind ${kind}`).toBe(true);
    }

    for (const removedKind of [
      "media_constraints",
      "audio_loudness",
      "transition_continuity",
      "vlm_judge",
    ]) {
      const invalidEvent = {
        type: "scorer_result",
        runId: "run-1",
        caseId: "case-1",
        result: { ...makeScorerResult(), kind: removedKind },
      };
      expect(isEvalEvent(invalidEvent), `should reject unspecified scorer kind ${removedKind}`).toBe(
        false,
      );
    }
  });

  it("round-trips all 8 events across chunked UTF-8 byte splits and ignores keepalive comments", () => {
    const wire = allEvents.map((ev) => encodeEvalSSE(ev)).join(": keepalive\n\n");
    const bytes = encoder.encode(wire);

    // Split across small uneven byte slices (3 bytes) to cut mid-UTF-8 multibyte chars and mid-delimiters
    const received: EvalEvent[] = [];
    const errors: Error[] = [];
    const parser = createEvalSSEParser({
      onEvent: (event) => received.push(event),
      onError: (err) => errors.push(err),
    });

    for (let offset = 0; offset < bytes.length; offset += 3) {
      parser.feed(bytes.slice(offset, offset + 3));
    }
    parser.flush();

    expect(errors).toEqual([]);
    expect(received).toEqual(allEvents);
  });

  it("parses CRLF delimiters split across chunk boundaries and surfaces malformed JSON via onError", () => {
    const crlfWire = allEvents.map((ev) => encodeEvalSSE(ev).replaceAll("\n", "\r\n")).join(": keepalive\r\n\r\n");
    const received: EvalEvent[] = [];
    const errors: Error[] = [];
    const parser = createEvalSSEParser({
      onEvent: (event) => received.push(event),
      onError: (err) => errors.push(err),
    });

    // Split right between \r and \n as well as mid-payload
    for (let i = 0; i < crlfWire.length; i += 5) {
      parser.feed(crlfWire.slice(i, i + 5));
    }
    parser.feed("data: {not-valid-json\r\n\r\n");
    parser.feed('data: {"type":"not_an_eval_event"}\n\n');
    parser.flush();

    expect(received).toEqual(allEvents);
    expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(errors[0]).toBeInstanceOf(Error);
  });
});

describe("eval run stream reducer", () => {
  it("reduces a full run lifecycle immutably without mutating prior states", () => {
    const s0 = freezeDeep(initialEvalRunStreamState("run-1"));
    expect(s0.runId).toBe("run-1");
    expect(s0.status).toBe("queued");
    expect(s0.completedCases).toBe(0);
    expect(s0.totalCases).toBe(0);
    expect(s0.activeCaseIds).toEqual([]);
    expect(s0.caseResultsById).toEqual({});

    const s1 = freezeDeep(
      reduceEvalRun(s0, {
        type: "eval_run_start",
        runId: "run-1",
        datasetId: "ds-1",
        datasetRevision: 2,
        totalCases: 2,
        startedAt: "2026-12-07T10:00:00.000Z",
      }),
    );
    expect(s1.status).toBe("running");
    expect(s1.totalCases).toBe(2);
    expect(s1.completedCases).toBe(0);

    const s2 = freezeDeep(
      reduceEvalRun(s1, {
        type: "case_start",
        runId: "run-1",
        caseId: "case-1",
        caseIndex: 0,
      }),
    );
    expect(s2.activeCaseIds).toEqual(["case-1"]);

    const partialScorer = makeScorerResult({ scorerId: "s-guardrail", score: 1, passed: true });
    const s3 = freezeDeep(
      reduceEvalRun(s2, {
        type: "scorer_result",
        runId: "run-1",
        caseId: "case-1",
        result: partialScorer,
      }),
    );
    expect(s3.activeCaseIds).toEqual(["case-1"]);
    expect(s3).not.toBe(s2);

    const caseRes = makeCaseResult({ caseId: "case-1", scorerResults: [partialScorer] });
    const s4 = freezeDeep(
      reduceEvalRun(s3, {
        type: "case_result",
        runId: "run-1",
        result: caseRes,
      }),
    );
    expect(s4.completedCases).toBe(1);
    expect(s4.activeCaseIds).toEqual([]);
    expect(s4.caseResultsById["case-1"]).toEqual(caseRes);

    const metrics = makeMetrics({ totalCases: 2, passCount: 1, failCount: 0, passRate: 0.5 });
    const s5 = freezeDeep(
      reduceEvalRun(s4, {
        type: "run_summary",
        runId: "run-1",
        metrics,
      }),
    );
    expect(s5.liveMetrics).toEqual(metrics);

    const finalMetrics = makeMetrics({ totalCases: 2, passCount: 2, failCount: 0, passRate: 1 });
    const s6 = freezeDeep(
      reduceEvalRun(s5, {
        type: "run_done",
        runId: "run-1",
        status: "completed",
        completedAt: "2026-12-07T10:00:05.000Z",
        metrics: finalMetrics,
      }),
    );
    expect(s6.status).toBe("completed");
    expect(s6.liveMetrics).toEqual(finalMetrics);
    expect(s6.activeCaseIds).toEqual([]);
  });

  it("handles terminal run_aborted and run_error transitions cleanly", () => {
    const running = freezeDeep(
      reduceEvalRun(
        reduceEvalRun(initialEvalRunStreamState("run-2"), {
          type: "eval_run_start",
          runId: "run-2",
          datasetId: "ds-1",
          datasetRevision: 1,
          totalCases: 4,
          startedAt: "2026-12-07T10:00:00.000Z",
        }),
        {
          type: "case_start",
          runId: "run-2",
          caseId: "case-9",
          caseIndex: 0,
        },
      ),
    );

    const aborted = reduceEvalRun(running, {
      type: "run_aborted",
      runId: "run-2",
      reason: "Cancelled by operator",
      completedAt: "2026-12-07T10:00:02.000Z",
    });
    expect(aborted.status).toBe("cancelled");
    expect(aborted.activeCaseIds).toEqual([]);

    const errored = reduceEvalRun(running, {
      type: "run_error",
      runId: "run-2",
      code: "timeout",
      message: "Run deadline exceeded",
      retryable: false,
    });
    expect(errored.status).toBe("failed");
    expect(errored.activeCaseIds).toEqual([]);
    expect(errored.error).toContain("Run deadline exceeded");
  });
});

describe("statistics and concordance", () => {
  it("computes Wilson 95% confidence intervals accurately", () => {
    expect(wilsonInterval95(0, 0)).toEqual({ lower: 0, upper: 0 });

    const ci = wilsonInterval95(36, 42);
    expect(ci.lower).toBeCloseTo(0.7216, 3);
    expect(ci.upper).toBeCloseTo(0.9328, 3);
    expect(ci.lower).toBeGreaterThanOrEqual(0);
    expect(ci.upper).toBeLessThanOrEqual(1);
    expect(ci.lower).toBeLessThanOrEqual(36 / 42);
    expect(ci.upper).toBeGreaterThanOrEqual(36 / 42);

    const perfect = wilsonInterval95(10, 10);
    expect(perfect.upper).toBeLessThanOrEqual(1);
    expect(perfect.lower).toBeGreaterThan(0.6);

    const zeroPass = wilsonInterval95(0, 10);
    expect(zeroPass.lower).toBe(0);
    expect(zeroPass.upper).toBeLessThan(0.4);
  });

  it("computes nearest-rank percentiles without mutating input arrays", () => {
    const input = [100, 10, 40, 20, 30];
    const snapshot = [...input];
    expect(percentile(input, 50)).toBe(30);
    expect(percentile(input, 95)).toBe(100);
    expect(percentile([], 50)).toBe(0);
    expect(input).toEqual(snapshot);
  });

  it("computes full EvalRunMetrics including latency, tokens, cost, Wilson CI, and per-scorer breakdown", () => {
    const specs: readonly EvalScorerSpec[] = [
      makeScorerSpec({ id: "s-guardrail", name: "Guardrail", kind: "guardrail_compliance", hardFail: true }),
      makeScorerSpec({ id: "s-match", name: "Contains", kind: "contains" }),
    ];

    const results: readonly EvalCaseResult[] = [
      makeCaseResult({
        caseId: "c1",
        status: "passed",
        score: 1.0,
        latencyMs: 100,
        output: { text: "ok", latencyMs: 100, inputTokens: 100, outputTokens: 50, costUsd: 0.001 },
        scorerResults: [
          makeScorerResult({ scorerId: "s-guardrail", scorerName: "Guardrail", kind: "guardrail_compliance", score: 1, passed: true }),
          makeScorerResult({ scorerId: "s-match", scorerName: "Contains", kind: "contains", score: 1, passed: true }),
        ],
      }),
      makeCaseResult({
        caseId: "c2",
        status: "passed",
        score: 0.8,
        latencyMs: 200,
        output: { text: "ok2", latencyMs: 200, inputTokens: 200, outputTokens: 100, costUsd: 0.002 },
        scorerResults: [
          makeScorerResult({ scorerId: "s-guardrail", scorerName: "Guardrail", kind: "guardrail_compliance", score: 1, passed: true }),
          makeScorerResult({ scorerId: "s-match", scorerName: "Contains", kind: "contains", score: 0.6, passed: false }),
        ],
      }),
      makeCaseResult({
        caseId: "c3",
        status: "failed",
        score: 0.2,
        latencyMs: 300,
        output: { text: "bad", latencyMs: 300, inputTokens: 150, outputTokens: 50, costUsd: 0.0015 },
        scorerResults: [
          makeScorerResult({ scorerId: "s-guardrail", scorerName: "Guardrail", kind: "guardrail_compliance", score: 0, passed: false, hardFail: true }),
          makeScorerResult({ scorerId: "s-match", scorerName: "Contains", kind: "contains", score: 0.4, passed: false }),
        ],
      }),
      makeCaseResult({
        caseId: "c4",
        status: "error",
        score: 0,
        latencyMs: 500,
        output: { text: "", latencyMs: 500, inputTokens: 50, outputTokens: 0, costUsd: 0.0005 },
        error: "Target timed out",
        scorerResults: [],
      }),
    ];

    const metrics = computeRunMetrics(results, specs, 0.7);
    expect(metrics.totalCases).toBe(4);
    expect(metrics.passCount).toBe(2);
    expect(metrics.failCount).toBe(1);
    expect(metrics.errorCount).toBe(1);
    expect(metrics.passRate).toBeCloseTo(0.5, 6);
    expect(metrics.wilson95).toEqual(wilsonInterval95(2, 4));
    expect(metrics.averageScore).toBeCloseTo(0.5, 6);
    expect(metrics.latencyMs.p50).toBe(200);
    expect(metrics.latencyMs.p95).toBe(500);
    expect(metrics.latencyMs.mean).toBeCloseTo(275, 6);
    expect(metrics.tokens).toEqual({ input: 500, output: 200, total: 700 });
    expect(metrics.costUsd).toBeCloseTo(0.005, 6);

    const guardrailStats = metrics.byScorer["s-guardrail"];
    expect(guardrailStats).toBeDefined();
    expect(guardrailStats?.passCount).toBe(2);
    expect(guardrailStats?.failCount).toBe(1);
    expect(guardrailStats?.passRate).toBeCloseTo(2 / 3, 6);
    expect(guardrailStats?.averageScore).toBeCloseTo(2 / 3, 6);

    const matchStats = metrics.byScorer["s-match"];
    expect(matchStats).toBeDefined();
    expect(matchStats?.passCount).toBe(1);
    expect(matchStats?.failCount).toBe(2);
    expect(matchStats?.passRate).toBeCloseTo(1 / 3, 6);
    expect(matchStats?.averageScore).toBeCloseTo(2 / 3, 6);
  });

  it("supports explicit totalCases in computeRunMetrics for partial/live runs", () => {
    const specs: readonly EvalScorerSpec[] = [
      makeScorerSpec({ id: "s-match", name: "Contains", kind: "contains" }),
    ];

    const partialResults: readonly EvalCaseResult[] = [
      makeCaseResult({
        caseId: "c1",
        status: "passed",
        score: 1.0,
        latencyMs: 100,
        scorerResults: [makeScorerResult({ scorerId: "s-match", scorerName: "Contains", kind: "contains", score: 1, passed: true })],
      }),
      makeCaseResult({
        caseId: "c2",
        status: "passed",
        score: 0.8,
        latencyMs: 200,
        scorerResults: [makeScorerResult({ scorerId: "s-match", scorerName: "Contains", kind: "contains", score: 0.8, passed: true })],
      }),
    ];

    const metrics = computeRunMetrics(partialResults, specs, 0.7, 5);
    expect(metrics.totalCases).toBe(5);
    expect(metrics.passCount).toBe(2);
    expect(metrics.failCount).toBe(0);
    expect(metrics.errorCount).toBe(0);
    expect(metrics.passRate).toBeCloseTo(1, 6);
    expect(metrics.wilson95).toEqual(wilsonInterval95(2, 2));
    expect(metrics.averageScore).toBeCloseTo(0.9, 6);
  });

  it("computes judge-human concordance including zero-review and perfect-agreement edge cases", () => {
    const empty = computeConcordance([], []);
    expect(empty).toEqual({
      totalReviewed: 0,
      agreementRate: 0,
      cohensKappa: 0,
      precision: 0,
      recall: 0,
      truePositives: 0,
      trueNegatives: 0,
      falsePositives: 0,
      falseNegatives: 0,
    });

    const results: readonly EvalCaseResult[] = [
      makeCaseResult({ caseId: "c1", status: "passed" }),
      makeCaseResult({ caseId: "c2", status: "passed" }),
      makeCaseResult({ caseId: "c3", status: "failed", score: 0.2 }),
      makeCaseResult({ caseId: "c4", status: "passed" }),
      makeCaseResult({ caseId: "c5", status: "failed", score: 0.3 }),
      makeCaseResult({ caseId: "c6", status: "passed" }),
    ];

    const mixedReviews: readonly EvalHumanReview[] = [
      { id: "r1", runId: "run-1", caseId: "c1", reviewerId: "alice", verdict: "pass", createdAt: "2026-12-07T10:05:00.000Z" },
      { id: "r2", runId: "run-1", caseId: "c2", reviewerId: "alice", verdict: "pass", createdAt: "2026-12-07T10:05:01.000Z" },
      { id: "r3", runId: "run-1", caseId: "c3", reviewerId: "alice", verdict: "fail", createdAt: "2026-12-07T10:05:02.000Z" },
      { id: "r4", runId: "run-1", caseId: "c4", reviewerId: "alice", verdict: "fail", createdAt: "2026-12-07T10:05:03.000Z" },
      { id: "r5", runId: "run-1", caseId: "c5", reviewerId: "alice", verdict: "pass", createdAt: "2026-12-07T10:05:04.000Z" },
      { id: "r6", runId: "run-1", caseId: "c6", reviewerId: "alice", verdict: "skip", createdAt: "2026-12-07T10:05:05.000Z" },
    ];

    const mixed = computeConcordance(results, mixedReviews);
    expect(mixed.totalReviewed).toBe(5);
    expect(mixed.truePositives).toBe(2);
    expect(mixed.trueNegatives).toBe(1);
    expect(mixed.falsePositives).toBe(1);
    expect(mixed.falseNegatives).toBe(1);
    expect(mixed.agreementRate).toBeCloseTo(0.6, 6);
    expect(mixed.precision).toBeCloseTo(2 / 3, 6);
    expect(mixed.recall).toBeCloseTo(2 / 3, 6);
    expect(mixed.cohensKappa).toBeCloseTo(1 / 6, 6);

    const perfectReviews: readonly EvalHumanReview[] = [
      { id: "p1", runId: "run-1", caseId: "c1", reviewerId: "bob", verdict: "pass", createdAt: "2026-12-07T10:06:00.000Z" },
      { id: "p2", runId: "run-1", caseId: "c2", reviewerId: "bob", verdict: "pass", createdAt: "2026-12-07T10:06:01.000Z" },
      { id: "p3", runId: "run-1", caseId: "c3", reviewerId: "bob", verdict: "fail", createdAt: "2026-12-07T10:06:02.000Z" },
      { id: "p4", runId: "run-1", caseId: "c5", reviewerId: "bob", verdict: "fail", createdAt: "2026-12-07T10:06:03.000Z" },
    ];
    const perfect = computeConcordance(results, perfectReviews);
    expect(perfect.totalReviewed).toBe(4);
    expect(perfect.agreementRate).toBe(1);
    expect(perfect.cohensKappa).toBe(1);
    expect(perfect.precision).toBe(1);
    expect(perfect.recall).toBe(1);
  });
});

describe("compareRuns", () => {
  it("classifies regressions, improvements, unchanged, added/removed cases, and metric/scorer deltas", () => {
    const specs: readonly EvalScorerSpec[] = [
      makeScorerSpec({ id: "s1", name: "Guardrail", kind: "guardrail_compliance" }),
    ];

    const baselineResults: readonly EvalCaseResult[] = [
      makeCaseResult({
        runId: "run-base",
        caseId: "case-reg",
        status: "passed",
        score: 1.0,
        latencyMs: 100,
        output: { text: "v1 ok", latencyMs: 100, costUsd: 0.002 },
        scorerResults: [makeScorerResult({ scorerId: "s1", scorerName: "Guardrail", kind: "guardrail_compliance", score: 1, passed: true })],
      }),
      makeCaseResult({
        runId: "run-base",
        caseId: "case-imp",
        status: "failed",
        score: 0.2,
        latencyMs: 150,
        output: { text: "v1 fail", latencyMs: 150, costUsd: 0.002 },
        scorerResults: [makeScorerResult({ scorerId: "s1", scorerName: "Guardrail", kind: "guardrail_compliance", score: 0.2, passed: false })],
      }),
      makeCaseResult({
        runId: "run-base",
        caseId: "case-same",
        status: "passed",
        score: 0.9,
        latencyMs: 120,
        output: { text: "v1 same", latencyMs: 120, costUsd: 0.002 },
        scorerResults: [makeScorerResult({ scorerId: "s1", scorerName: "Guardrail", kind: "guardrail_compliance", score: 0.9, passed: true })],
      }),
      makeCaseResult({
        runId: "run-base",
        caseId: "case-removed",
        status: "passed",
        score: 0.8,
        latencyMs: 110,
        output: { text: "v1 removed", latencyMs: 110, costUsd: 0.002 },
        scorerResults: [makeScorerResult({ scorerId: "s1", scorerName: "Guardrail", kind: "guardrail_compliance", score: 0.8, passed: true })],
      }),
    ];

    const candidateResults: readonly EvalCaseResult[] = [
      makeCaseResult({
        runId: "run-cand",
        caseId: "case-reg",
        status: "failed",
        score: 0.1,
        latencyMs: 90,
        output: { text: "v2 regressed", latencyMs: 90, costUsd: 0.001 },
        scorerResults: [makeScorerResult({ scorerId: "s1", scorerName: "Guardrail", kind: "guardrail_compliance", score: 0.1, passed: false })],
      }),
      makeCaseResult({
        runId: "run-cand",
        caseId: "case-imp",
        status: "passed",
        score: 1.0,
        latencyMs: 100,
        output: { text: "v2 fixed", latencyMs: 100, costUsd: 0.001 },
        scorerResults: [makeScorerResult({ scorerId: "s1", scorerName: "Guardrail", kind: "guardrail_compliance", score: 1.0, passed: true })],
      }),
      makeCaseResult({
        runId: "run-cand",
        caseId: "case-same",
        status: "passed",
        score: 0.9,
        latencyMs: 110,
        output: { text: "v2 same", latencyMs: 110, costUsd: 0.001 },
        scorerResults: [makeScorerResult({ scorerId: "s1", scorerName: "Guardrail", kind: "guardrail_compliance", score: 0.9, passed: true })],
      }),
      makeCaseResult({
        runId: "run-cand",
        caseId: "case-added",
        status: "passed",
        score: 1.0,
        latencyMs: 80,
        output: { text: "v2 added", latencyMs: 80, costUsd: 0.001 },
        scorerResults: [makeScorerResult({ scorerId: "s1", scorerName: "Guardrail", kind: "guardrail_compliance", score: 1.0, passed: true })],
      }),
    ];

    const baselineMetrics = computeRunMetrics(baselineResults, specs, 0.7);
    const candidateMetrics = computeRunMetrics(candidateResults, specs, 0.7);
    const baselineRun = makeRun({ id: "run-base", metrics: baselineMetrics });
    const candidateRun = makeRun({ id: "run-cand", metrics: candidateMetrics });

    const comparison = compareRuns(
      { run: baselineRun, results: baselineResults },
      { run: candidateRun, results: candidateResults },
    );

    expect(comparison.baselineRunId).toBe("run-base");
    expect(comparison.candidateRunId).toBe("run-cand");
    expect(comparison.passRateDelta).toBeCloseTo(candidateMetrics.passRate - baselineMetrics.passRate, 6);
    expect(comparison.averageScoreDelta).toBeCloseTo(
      candidateMetrics.averageScore - baselineMetrics.averageScore,
      6,
    );
    expect(comparison.latencyP50DeltaMs).toBeCloseTo(
      candidateMetrics.latencyMs.p50 - baselineMetrics.latencyMs.p50,
      6,
    );
    expect(comparison.costUsdDelta).toBeCloseTo(candidateMetrics.costUsd - baselineMetrics.costUsd, 6);

    expect(comparison.regressions.map((d) => d.caseId)).toEqual(["case-reg"]);
    expect(comparison.improvements.map((d) => d.caseId)).toEqual(["case-imp"]);
    expect(comparison.unchanged.map((d) => d.caseId)).toEqual(["case-same"]);
    expect(comparison.onlyInBaseline).toEqual(["case-removed"]);
    expect(comparison.onlyInCandidate).toEqual(["case-added"]);

    const s1Delta = comparison.scorerDeltas.find((d) => d.scorerId === "s1");
    expect(s1Delta).toBeDefined();
    expect(s1Delta?.passRateDelta).toBeCloseTo(
      (candidateMetrics.byScorer["s1"]?.passRate ?? 0) - (baselineMetrics.byScorer["s1"]?.passRate ?? 0),
      6,
    );
    expect(s1Delta?.averageScoreDelta).toBeCloseTo(
      (candidateMetrics.byScorer["s1"]?.averageScore ?? 0) - (baselineMetrics.byScorer["s1"]?.averageScore ?? 0),
      6,
    );
  });

  it("never classifies scoreDelta === 0 as regression or improvement when scoreEpsilon is 0 or negative", () => {
    const baselineResults: readonly EvalCaseResult[] = [
      makeCaseResult({ runId: "run-base", caseId: "case-zero", status: "passed", score: 0.85 }),
      makeCaseResult({ runId: "run-base", caseId: "case-tiny-drop", status: "passed", score: 0.85 }),
      makeCaseResult({ runId: "run-base", caseId: "case-tiny-gain", status: "passed", score: 0.85 }),
    ];
    const candidateResults: readonly EvalCaseResult[] = [
      makeCaseResult({ runId: "run-cand", caseId: "case-zero", status: "passed", score: 0.85 }),
      makeCaseResult({ runId: "run-cand", caseId: "case-tiny-drop", status: "passed", score: 0.84 }),
      makeCaseResult({ runId: "run-cand", caseId: "case-tiny-gain", status: "passed", score: 0.86 }),
    ];

    const baseRun = makeRun({ id: "run-base", metrics: computeRunMetrics(baselineResults) });
    const candRun = makeRun({ id: "run-cand", metrics: computeRunMetrics(candidateResults) });

    const withZeroEpsilon = compareRuns(
      { run: baseRun, results: baselineResults },
      { run: candRun, results: candidateResults },
      { scoreEpsilon: 0 },
    );
    expect(withZeroEpsilon.unchanged.map((d) => d.caseId)).toEqual(["case-zero"]);
    expect(withZeroEpsilon.regressions.map((d) => d.caseId)).toEqual(["case-tiny-drop"]);
    expect(withZeroEpsilon.improvements.map((d) => d.caseId)).toEqual(["case-tiny-gain"]);

    const withNegativeEpsilon = compareRuns(
      { run: baseRun, results: baselineResults },
      { run: candRun, results: candidateResults },
      { scoreEpsilon: -0.2 },
    );
    expect(withNegativeEpsilon.unchanged.map((d) => d.caseId)).toEqual(["case-zero"]);
    expect(withNegativeEpsilon.regressions.map((d) => d.caseId)).toEqual(["case-tiny-drop"]);
    expect(withNegativeEpsilon.improvements.map((d) => d.caseId)).toEqual(["case-tiny-gain"]);
  });
});

describe("JSONL dataset codec", () => {
  it("round-trips multimodal EvalCaseDraft arrays and ignores blank lines", () => {
    const artifacts: readonly EvalArtifact[] = [
      {
        kind: "image",
        url: "/assets/frame-a.png",
        width: 1920,
        height: 1080,
        aspectRatio: 16 / 9,
        hasTextOverlay: false,
      },
      {
        kind: "audio",
        url: "/assets/narration.wav",
        durationSec: 4.5,
        lufs: -15.2,
        truePeakDbfs: -1.4,
        deadAirSec: 0.1,
      },
      {
        kind: "transition",
        transitionKind: "crossfade",
        durationMs: 400,
        fromFrame: { kind: "image", url: "/assets/frame-a.png" },
        toFrame: { kind: "image", url: "/assets/frame-b.png" },
        continuityScoreHint: 0.92,
      },
      {
        kind: "json",
        value: { intent: "play_playlist", mood: "chill" },
        schemaName: "MusicIntent",
      },
      {
        kind: "trace",
        spans: [
          {
            id: "span-1",
            name: "guardrail_check",
            kind: "guardrail",
            status: "ok",
            input: { prompt: "Play chill lo-fi" },
            output: { allowed: true },
          },
        ],
      },
    ];

    const drafts: readonly EvalCaseDraft[] = [
      {
        externalId: "telos-001",
        input: {
          prompt: "Audit B-roll frame and narration loudness",
          variables: { scene: "opening" },
          artifacts,
        },
        expected: {
          label: "approved",
          shouldRefuse: false,
          requiredSubstrings: ["clean"],
          maxLatencyMs: 2500,
          rubric: "Frame must have zero text overlays and smooth transition continuity.",
        },
        tags: ["telos", "multimodal"],
        metadata: { recipeId: "rcp-42" },
      },
      {
        externalId: "musy-001",
        input: {
          prompt: "Play chill lo-fi beats for coding",
        },
        expected: {
          text: "Starting a chill lo-fi playlist.",
          shouldRefuse: false,
        },
        tags: ["playlist"],
      },
    ];

    const serialized = serializeEvalDatasetJsonl(drafts);
    const withBlanks = `\n${serialized}\n\n   \r\n`;
    const parsed = parseEvalDatasetJsonl(withBlanks);

    expect(parsed).toEqual(drafts);
  });

  it("throws line-numbered errors on invalid JSON or missing input field", () => {
    const badJson = '{"input":{"prompt":"ok"}}\n{not valid json}\n';
    expect(() => parseEvalDatasetJsonl(badJson)).toThrow(/line 2/i);

    const missingInput = '{"input":{"prompt":"ok"}}\n{"externalId":"missing-input"}\n';
    expect(() => parseEvalDatasetJsonl(missingInput)).toThrow(/line 2/i);

    const nonObject = '{"input":{"prompt":"ok"}}\n\n[1, 2, 3]\n';
    expect(() => parseEvalDatasetJsonl(nonObject)).toThrow(/line 3/i);
  });
});

describe("createEvalClient", () => {
  it("sends expected HTTP paths, methods, headers, and JSON payloads and parses errors", async () => {
    const calls: Array<{ url: string; method: string; headers: Headers; body: string | null }> = [];
    const sampleDataset: EvalDataset = {
      id: "ds-1",
      name: "Musy Guardrails",
      description: "Prompt & guardrail benchmark",
      revision: 1,
      createdAt: "2026-12-07T10:00:00.000Z",
      updatedAt: "2026-12-07T10:00:00.000Z",
    };

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === "string" ? init.body : null;
      calls.push({ url, method, headers, body });

      if (url.endsWith("/datasets") && method === "GET") {
        return new Response(JSON.stringify([sampleDataset]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.endsWith("/datasets") && method === "POST") {
        return new Response(JSON.stringify(sampleDataset), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.endsWith("/datasets/ds-1/cases") && method === "POST") {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.endsWith("/datasets/ds-1/import.jsonl") && method === "POST") {
        return new Response(
          JSON.stringify({ dataset: { ...sampleDataset, revision: 2 }, imported: 2 }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }
      if (url.endsWith("/datasets/ds-1/export.jsonl") && method === "GET") {
        return new Response('{"input":{"prompt":"Play jazz"}}\n', {
          status: 200,
          headers: { "content-type": "application/x-ndjson; charset=utf-8" },
        });
      }
      if (url.endsWith("/datasets/ds-1/ingest/telos-recipes") && method === "POST") {
        const summary: EvalIngestionSummary = {
          datasetId: "ds-1",
          adapterId: "telos-recipes",
          inserted: 3,
          updated: 1,
          skipped: 0,
          total: 4,
          datasetRevision: 3,
        };
        return new Response(JSON.stringify(summary), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.endsWith("/datasets/ds-1/baseline") && method === "PUT") {
        return new Response(
          JSON.stringify({ ...sampleDataset, baselineRunId: "run-1" }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }
      if (url.endsWith("/runs") && method === "POST") {
        return new Response(JSON.stringify(makeRun()), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.endsWith("/runs/run-1/cancel") && method === "POST") {
        return new Response(JSON.stringify(makeRun({ status: "cancelled" })), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/compare?") && method === "GET") {
        return new Response(
          JSON.stringify({
            baselineRunId: "run-1",
            candidateRunId: "run-2",
            passRateDelta: 0.1,
            averageScoreDelta: 0.05,
            latencyP50DeltaMs: -10,
            costUsdDelta: 0,
            regressions: [],
            improvements: [],
            unchanged: [],
            onlyInBaseline: [],
            onlyInCandidate: [],
            scorerDeltas: [],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({ error: { code: "not_found", message: "Dataset missing-id not found" } }),
        { status: 404, headers: { "content-type": "application/json" } },
      );
    });

    const client = createEvalClient({
      baseUrl: "https://eval.local/api/eval/",
      fetch: mockFetch,
      headers: () => ({ authorization: "Bearer test-token" }),
    });

    const datasets = await client.listDatasets();
    expect(datasets).toEqual([sampleDataset]);

    const created = await client.createDataset({
      name: "Musy Guardrails",
      description: "Prompt & guardrail benchmark",
    });
    expect(created.id).toBe("ds-1");

    await client.upsertCases("ds-1", [{ input: { prompt: "Play jazz" }, tags: ["playlist"] }]);
    const importResult = await client.importJsonl("ds-1", '{"input":{"prompt":"Play jazz"}}\n');
    expect(importResult.imported).toBe(2);
    expect(importResult.dataset.revision).toBe(2);

    const exportedJsonl = await client.exportJsonl("ds-1");
    expect(exportedJsonl).toBe('{"input":{"prompt":"Play jazz"}}\n');

    const ingestSummary = await client.ingest("ds-1", "telos-recipes", { recipes: ["r1"] });
    expect(ingestSummary.inserted).toBe(3);
    expect(ingestSummary.datasetRevision).toBe(3);

    const pinned = await client.pinBaseline("ds-1", "run-1");
    expect(pinned.baselineRunId).toBe("run-1");

    await client.startRun({ datasetId: "ds-1", targetId: "target-v1", scorerIds: ["scorer-1"] });
    await client.cancelRun("run-1");
    await client.compareRuns("run-1", "run-2");

    expect(calls[0]?.url).toBe("https://eval.local/api/eval/datasets");
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer test-token");

    expect(calls[1]?.url).toBe("https://eval.local/api/eval/datasets");
    expect(calls[1]?.method).toBe("POST");
    expect(JSON.parse(calls[1]?.body ?? "{}")).toEqual({
      name: "Musy Guardrails",
      description: "Prompt & guardrail benchmark",
    });

    expect(calls[2]?.url).toBe("https://eval.local/api/eval/datasets/ds-1/cases");
    expect(calls[2]?.method).toBe("POST");

    expect(calls[3]?.url).toBe("https://eval.local/api/eval/datasets/ds-1/import.jsonl");
    expect(calls[3]?.method).toBe("POST");
    expect(JSON.parse(calls[3]?.body ?? "{}")).toEqual({
      jsonl: '{"input":{"prompt":"Play jazz"}}\n',
    });

    expect(calls[4]?.url).toBe("https://eval.local/api/eval/datasets/ds-1/export.jsonl");
    expect(calls[4]?.method).toBe("GET");

    expect(calls[5]?.url).toBe("https://eval.local/api/eval/datasets/ds-1/ingest/telos-recipes");
    expect(calls[5]?.method).toBe("POST");
    expect(JSON.parse(calls[5]?.body ?? "{}")).toEqual({ source: { recipes: ["r1"] } });

    expect(calls[6]?.url).toBe("https://eval.local/api/eval/datasets/ds-1/baseline");
    expect(calls[6]?.method).toBe("PUT");
    expect(JSON.parse(calls[6]?.body ?? "{}")).toEqual({ runId: "run-1" });

    expect(calls[7]?.url).toBe("https://eval.local/api/eval/runs");
    expect(calls[7]?.method).toBe("POST");
    expect(JSON.parse(calls[7]?.body ?? "{}")).toMatchObject({
      datasetId: "ds-1",
      targetId: "target-v1",
      scorerIds: ["scorer-1"],
    });

    expect(calls[8]?.url).toBe("https://eval.local/api/eval/runs/run-1/cancel");
    expect(calls[8]?.method).toBe("POST");

    expect(calls[9]?.url).toBe("https://eval.local/api/eval/compare?baseline=run-1&candidate=run-2");
    expect(calls[9]?.method).toBe("GET");

    await expect(client.getDataset("missing-id")).rejects.toThrow(/Dataset missing-id not found/);
  });

  it("streams EvalEvent frames with x-pelen-eval: 1 header from a chunked SSE ReadableStream", async () => {
    const streamedEvents: readonly EvalEvent[] = [
      {
        type: "eval_run_start",
        runId: "run-stream",
        datasetId: "ds-1",
        datasetRevision: 1,
        totalCases: 1,
        startedAt: "2026-12-07T10:00:00.000Z",
      },
      {
        type: "case_start",
        runId: "run-stream",
        caseId: "case-1",
        caseIndex: 0,
      },
      {
        type: "case_result",
        runId: "run-stream",
        result: makeCaseResult({ runId: "run-stream", caseId: "case-1" }),
      },
      {
        type: "run_done",
        runId: "run-stream",
        status: "completed",
        completedAt: "2026-12-07T10:00:02.000Z",
        metrics: makeMetrics({ totalCases: 1, passCount: 1 }),
      },
    ];

    const wireBytes = encoder.encode(
      streamedEvents.map((ev) => encodeEvalSSE(ev)).join(": keepalive\n\n"),
    );

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      expect(url).toBe("https://eval.local/api/eval/runs/run-stream/stream");
      const headers = new Headers(init?.headers);
      expect(headers.get(EVAL_PROTOCOL_HEADER)).toBe(String(EVAL_PROTOCOL_VERSION));
      expect(headers.get("accept")).toContain("text/event-stream");

      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const mid = Math.floor(wireBytes.length / 2);
          controller.enqueue(wireBytes.slice(0, mid));
          controller.enqueue(wireBytes.slice(mid));
          controller.close();
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "content-type": "text/event-stream; charset=utf-8",
          [EVAL_PROTOCOL_HEADER]: String(EVAL_PROTOCOL_VERSION),
        },
      });
    });

    const client = createEvalClient({
      baseUrl: "https://eval.local/api/eval",
      fetch: mockFetch,
    });

    const received: EvalEvent[] = [];
    for await (const event of client.streamRun("run-stream")) {
      received.push(event);
    }

    expect(received).toEqual(streamedEvents);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});
