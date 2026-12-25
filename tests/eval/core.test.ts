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
  EvalClientError,
  initialEvalRunStreamState,
  isEvalArtifact,
  isEvalEvent,
  parseEvalDatasetJsonl,
  percentile,
  reduceEvalRun,
  safeArtifactUrl,
  serializeEvalDatasetJsonl,
  wilsonInterval95,
  type EvalArtifact,
  type EvalCase,
  type EvalCaseDraft,
  type EvalCaseResult,
  type EvalConcordanceMetrics,
  type EvalDataset,
  type EvalEvent,
  type EvalHumanReview,
  type EvalIngestionSummary,
  type EvalRun,
  type EvalRunDetail,
  type EvalRunMetrics,
  type EvalScorerKind,
  type EvalScorerPreviewResult,
  type EvalScorerResult,
  type EvalScorerSpec,
  type EvalTargetDescriptor,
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

  it("rejects malformed base64 payloads and non-empty data URIs when maxDataUriBytes <= 0", () => {
    const malformed = [
      "data:image/png;base64,",
      "data:image/png;base64,A",
      "data:image/png;base64,AAAAA",
      "data:image/png;base64,A=",
      "data:image/png;base64,A==",
      "data:image/png;base64,AA=",
      "data:image/png;base64,AAAA==",
      "data:image/png;base64,AB=C",
      "data:image/png;base64,A===",
      "data:image/png;base64,====",
      "data:image/png;base64,not*base64!",
    ];

    for (const uri of malformed) {
      expect(safeArtifactUrl(uri, { allowDataUri: true }), `should reject ${uri}`).toBeNull();
    }

    const validSmall = "data:image/png;base64,AA==";
    expect(safeArtifactUrl(validSmall, { allowDataUri: true, maxDataUriBytes: 0 })).toBeNull();
    expect(safeArtifactUrl(validSmall, { allowDataUri: true, maxDataUriBytes: -10 })).toBeNull();
    expect(safeArtifactUrl(validSmall, { allowDataUri: true, maxDataUriBytes: 1 })).toBe(validSmall);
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

  it("enforces strict EvalCaseStatus, optional field shapes, and matching case_result runId", () => {
    for (const validStatus of ["passed", "failed", "error"] as const) {
      expect(
        isEvalEvent({
          type: "case_result",
          runId: "run-1",
          result: makeCaseResult({ runId: "run-1", status: validStatus }),
        }),
      ).toBe(true);
    }

    for (const disallowedStatus of ["pending", "running", "skipped"]) {
      expect(
        isEvalEvent({
          type: "case_result",
          runId: "run-1",
          result: { ...makeCaseResult({ runId: "run-1" }), status: disallowedStatus },
        }),
        `should reject status ${disallowedStatus}`,
      ).toBe(false);
    }

    // Mismatched runId on case_result
    expect(
      isEvalEvent({
        type: "case_result",
        runId: "run-1",
        result: makeCaseResult({ runId: "run-other" }),
      }),
    ).toBe(false);

    // Invalid optional fields on EvalScorerResult
    const badScorerVariants: unknown[] = [
      { ...makeScorerResult(), panelVotes: "not-an-array" },
      { ...makeScorerResult(), panelVotes: [{ provider: "", model: "m", score: 1, passed: true }] },
      { ...makeScorerResult(), panelVotes: [{ provider: "p", model: "m", score: Number.NaN, passed: true }] },
      { ...makeScorerResult(), panelSpread: "0.1" },
      { ...makeScorerResult(), panelSpread: -0.1 },
      { ...makeScorerResult(), panelAgreement: Number.POSITIVE_INFINITY },
      { ...makeScorerResult(), details: ["not-a-record"] },
      { ...makeScorerResult(), metadata: "not-a-record" },
    ];
    for (const badScorer of badScorerVariants) {
      expect(
        isEvalEvent({
          type: "scorer_result",
          runId: "run-1",
          caseId: "case-1",
          result: badScorer,
        }),
      ).toBe(false);
    }

    // Invalid optional output on EvalCaseResult
    const badOutputs: unknown[] = [
      "plain-string-output",
      { text: 123, latencyMs: 10 },
      { text: "ok", latencyMs: -5 },
      { text: "ok", latencyMs: 10, inputTokens: -1 },
      { text: "ok", latencyMs: 10, artifacts: [{ kind: "invalid_kind" }] },
      { text: "ok", latencyMs: 10, toolCalls: [{ name: "", args: {} }] },
      { text: "ok", latencyMs: 10, metadata: [] },
    ];
    for (const badOutput of badOutputs) {
      expect(
        isEvalEvent({
          type: "case_result",
          runId: "run-1",
          result: { ...makeCaseResult({ runId: "run-1" }), output: badOutput },
        }),
      ).toBe(false);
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

  it("accepts valid Scorer Checks and rejects malformed ones", () => {
    const check = { rule: "titles", label: "Clear titles", status: "partial", score: 0.5, weight: 2, required: false };
    const event = (checks: unknown) => ({
      type: "scorer_result", runId: "run-1", caseId: "case-1", result: { ...makeScorerResult(), checks },
    });
    expect(isEvalEvent(event([check, { ...check, status: "skipped", score: undefined }]))).toBe(true);
    for (const bad of [
      "no", [{ ...check, rule: "" }], [{ ...check, status: "ok" }], [{ ...check, score: Number.NaN }],
      [{ ...check, weight: -1 }], [{ ...check, required: "yes" }], [{ ...check, reason: 1 }],
    ]) {
      expect(isEvalEvent(event(bad)), JSON.stringify(bad)).toBe(false);
    }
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

  it("adopts runId when initialized empty, ignores mismatched runId, and handles prototype keys safely", () => {
    const empty = freezeDeep(initialEvalRunStreamState());
    expect(empty.runId).toBe("");

    const adopted = freezeDeep(
      reduceEvalRun(empty, {
        type: "eval_run_start",
        runId: "run-adopted",
        datasetId: "ds-1",
        datasetRevision: 1,
        totalCases: 2,
        startedAt: "2026-12-07T10:00:00.000Z",
      }),
    );
    expect(adopted.runId).toBe("run-adopted");
    expect(adopted.status).toBe("running");

    // Mismatched runId should be ignored without modifying state
    const ignored = reduceEvalRun(adopted, {
      type: "case_start",
      runId: "run-other",
      caseId: "case-x",
      caseIndex: 0,
    });
    expect(ignored).toBe(adopted);

    // Prototype keys like "constructor" and "toString" must not collide with Object.prototype
    const s1 = freezeDeep(
      reduceEvalRun(adopted, {
        type: "scorer_result",
        runId: "run-adopted",
        caseId: "constructor",
        result: makeScorerResult({ scorerId: "s-proto" }),
      }),
    );
    expect(Object.hasOwn(s1.partialScorersByCaseId, "constructor")).toBe(true);
    expect(s1.partialScorersByCaseId["constructor"]).toHaveLength(1);

    const s2 = freezeDeep(
      reduceEvalRun(s1, {
        type: "case_result",
        runId: "run-adopted",
        result: makeCaseResult({ runId: "run-adopted", caseId: "constructor" }),
      }),
    );
    expect(s2.completedCases).toBe(1);
    expect(Object.hasOwn(s2.caseResultsById, "constructor")).toBe(true);
    expect(Object.hasOwn(s2.partialScorersByCaseId, "constructor")).toBe(false);

    const s3 = freezeDeep(
      reduceEvalRun(s2, {
        type: "scorer_result",
        runId: "run-adopted",
        caseId: "toString",
        result: makeScorerResult({ scorerId: "s-proto-2" }),
      }),
    );
    expect(Object.hasOwn(s3.partialScorersByCaseId, "toString")).toBe(true);
    expect(s3.partialScorersByCaseId["toString"]).toHaveLength(1);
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

  it("computes nearest-rank percentiles without mutating input arrays and ignores non-finite inputs", () => {
    const input = [100, 10, 40, 20, 30];
    const snapshot = [...input];
    expect(percentile(input, 50)).toBe(30);
    expect(percentile(input, 95)).toBe(100);
    expect(percentile([], 50)).toBe(0);
    expect(input).toEqual(snapshot);

    expect(percentile([Number.NaN, 10, Number.POSITIVE_INFINITY, 30, Number.NEGATIVE_INFINITY, 20], 50)).toBe(20);
    expect(percentile([Number.NaN, Number.POSITIVE_INFINITY], 50)).toBe(0);
    expect(percentile([10, 20, 30], Number.NaN)).toBe(0);
    expect(percentile([10, 20, 30], Number.POSITIVE_INFINITY)).toBe(0);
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

    // Clamps totalCases to Math.max(evaluatedCount, Math.trunc(totalCases))
    expect(computeRunMetrics(partialResults, specs, 0.7, 1).totalCases).toBe(2);
    expect(computeRunMetrics(partialResults, specs, 0.7, -5).totalCases).toBe(2);
    expect(computeRunMetrics(partialResults, specs, 0.7, 5.9).totalCases).toBe(5);
    expect(computeRunMetrics(partialResults, specs, 0.7, Number.NaN).totalCases).toBe(2);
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

  it("never classifies scoreDelta === 0 as regression or improvement when scoreDeltaThreshold is 0 or negative", () => {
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

    const withZeroThreshold = compareRuns(
      { run: baseRun, results: baselineResults },
      { run: candRun, results: candidateResults },
      { scoreDeltaThreshold: 0 },
    );
    expect(withZeroThreshold.unchanged.map((d) => d.caseId)).toEqual(["case-zero"]);
    expect(withZeroThreshold.regressions.map((d) => d.caseId)).toEqual(["case-tiny-drop"]);
    expect(withZeroThreshold.improvements.map((d) => d.caseId)).toEqual(["case-tiny-gain"]);

    const withNegativeThreshold = compareRuns(
      { run: baseRun, results: baselineResults },
      { run: candRun, results: candidateResults },
      { scoreDeltaThreshold: -0.2 },
    );
    expect(withNegativeThreshold.unchanged.map((d) => d.caseId)).toEqual(["case-zero"]);
    expect(withNegativeThreshold.regressions.map((d) => d.caseId)).toEqual(["case-tiny-drop"]);
    expect(withNegativeThreshold.improvements.map((d) => d.caseId)).toEqual(["case-tiny-gain"]);
  });

  it("deduplicates duplicate caseIds, supports externalId fallback matching, and guards prototype scorer keys", () => {
    const baselineResults: readonly EvalCaseResult[] = [
      makeCaseResult({ runId: "run-base", caseId: "dup-1", status: "failed", score: 0.2 }),
      makeCaseResult({ runId: "run-base", caseId: "dup-1", status: "passed", score: 1.0 }),
      makeCaseResult({
        runId: "run-base",
        caseId: "base-only-id",
        externalId: "ext-shared",
        status: "passed",
        score: 0.9,
      }),
      makeCaseResult({ runId: "run-base", caseId: "removed-dup", status: "passed", score: 1.0 }),
      makeCaseResult({ runId: "run-base", caseId: "removed-dup", status: "passed", score: 1.0 }),
    ];

    const candidateResults: readonly EvalCaseResult[] = [
      makeCaseResult({ runId: "run-cand", caseId: "dup-1", status: "passed", score: 1.0 }),
      makeCaseResult({ runId: "run-cand", caseId: "dup-1", status: "failed", score: 0.1 }),
      makeCaseResult({
        runId: "run-cand",
        caseId: "cand-recreated-id",
        externalId: "ext-shared",
        status: "failed",
        score: 0.3,
      }),
      makeCaseResult({ runId: "run-cand", caseId: "added-dup", status: "passed", score: 1.0 }),
      makeCaseResult({ runId: "run-cand", caseId: "added-dup", status: "passed", score: 1.0 }),
    ];

    const baseMetrics = computeRunMetrics(baselineResults, [
      makeScorerSpec({ id: "constructor", name: "Ctor Scorer", kind: "exact_match" }),
    ]);
    const candMetrics = computeRunMetrics(candidateResults, [
      makeScorerSpec({ id: "toString", name: "ToString Scorer", kind: "contains" }),
    ]);

    const comparison = compareRuns(
      { run: makeRun({ id: "run-base", metrics: baseMetrics }), results: baselineResults },
      { run: makeRun({ id: "run-cand", metrics: candMetrics }), results: candidateResults },
    );

    expect(comparison.regressions.map((d) => d.caseId)).toEqual(["dup-1", "base-only-id"]);
    expect(comparison.improvements).toEqual([]);
    expect(comparison.unchanged).toEqual([]);
    expect(comparison.onlyInBaseline).toEqual(["removed-dup"]);
    expect(comparison.onlyInCandidate).toEqual(["added-dup"]);

    const ctorDelta = comparison.scorerDeltas.find((s) => s.scorerId === "constructor");
    expect(ctorDelta).toBeDefined();
    expect(ctorDelta?.candidatePassRate).toBe(0);
    const toStringDelta = comparison.scorerDeltas.find((s) => s.scorerId === "toString");
    expect(toStringDelta).toBeDefined();
    expect(toStringDelta?.baselinePassRate).toBe(0);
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
        externalId: "music-001",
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

  it("validates input subfields and strips unknown extra properties from parsed EvalCaseDraft", () => {
    expect(() => parseEvalDatasetJsonl('{"input":{"prompt":42}}')).toThrow(/line 1/i);
    expect(() => parseEvalDatasetJsonl('{"input":{"messages":"not-array"}}')).toThrow(/line 1/i);
    expect(() =>
      parseEvalDatasetJsonl('{"input":{"messages":[{"role":"invalid","content":"hi"}]}}'),
    ).toThrow(/line 1/i);
    expect(() =>
      parseEvalDatasetJsonl('{"input":{"messages":[{"role":"user","content":123}]}}'),
    ).toThrow(/line 1/i);
    expect(() => parseEvalDatasetJsonl('{"input":{"variables":["not","record"]}}')).toThrow(
      /line 1/i,
    );
    expect(() => parseEvalDatasetJsonl('{"input":{"artifacts":"not-array"}}')).toThrow(/line 1/i);
    expect(() =>
      parseEvalDatasetJsonl('{"input":{"artifacts":[{"kind":"bogus_kind"}]}}'),
    ).toThrow(/line 1/i);

    const parsed = parseEvalDatasetJsonl(
      JSON.stringify({
        externalId: "clean-1",
        input: {
          prompt: "Hello",
          messages: [{ role: "user", content: "Hi", extraMsgField: true }],
          variables: { locale: "en" },
          artifacts: [{ kind: "text", text: "note" }],
          leakedInputProp: "should-strip",
        },
        leakedTopProp: "should-strip",
      }),
    );

    expect(parsed).toEqual([
      {
        externalId: "clean-1",
        input: {
          prompt: "Hello",
          messages: [{ role: "user", content: "Hi" }],
          variables: { locale: "en" },
          artifacts: [{ kind: "text", text: "note" }],
        },
      },
    ]);
    expect("leakedTopProp" in (parsed[0] as unknown as Record<string, unknown>)).toBe(false);
    expect("leakedInputProp" in (parsed[0]?.input as unknown as Record<string, unknown>)).toBe(false);
  });
});

describe("createEvalClient", () => {
  it("sends expected HTTP paths, methods, headers, and JSON payloads and parses errors", async () => {
    const calls: Array<{ url: string; method: string; headers: Headers; body: string | null }> = [];
    const sampleDataset: EvalDataset = {
      id: "ds-1",
      name: "Music Guardrails",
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
      name: "Music Guardrails",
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
      name: "Music Guardrails",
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

  it("covers all remaining EvalClient endpoints and prevents caller headers from clobbering protocol headers", async () => {
    const calls: Array<{ url: string; method: string; headers: Headers; body: string | null }> = [];
    const sampleDataset: EvalDataset = {
      id: "ds-1",
      name: "Bench",
      revision: 1,
      createdAt: "2026-12-07T10:00:00.000Z",
      updatedAt: "2026-12-07T10:00:00.000Z",
    };
    const sampleCase: EvalCase = {
      id: "case-1",
      datasetId: "ds-1",
      input: { prompt: "Hi" },
      createdAt: "2026-12-07T10:00:00.000Z",
      updatedAt: "2026-12-07T10:00:00.000Z",
    };
    const sampleScorer = makeScorerSpec();
    const samplePreview: EvalScorerPreviewResult = { result: makeScorerResult() };
    const sampleTarget: EvalTargetDescriptor = {
      id: "target-1",
      name: "Default Target",
      modalities: ["text"],
    };
    const sampleRun = makeRun();
    const sampleRunDetail: EvalRunDetail = {
      run: sampleRun,
      results: [makeCaseResult()],
    };
    const sampleReview: EvalHumanReview = {
      id: "rev-1",
      runId: "run-1",
      caseId: "case-1",
      reviewerId: "alice",
      verdict: "pass",
      createdAt: "2026-12-07T10:05:00.000Z",
    };
    const sampleConcordance: EvalConcordanceMetrics = {
      totalReviewed: 1,
      agreementRate: 1,
      cohensKappa: 1,
      precision: 1,
      recall: 1,
      truePositives: 1,
      trueNegatives: 0,
      falsePositives: 0,
      falseNegatives: 0,
    };

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === "string" ? init.body : null;
      calls.push({ url, method, headers, body });

      if (url.endsWith("/datasets/ds-1") && method === "GET") {
        return new Response(JSON.stringify(sampleDataset), { status: 200 });
      }
      if (url.endsWith("/datasets/ds-1") && method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith("/datasets/ds-1/cases") && method === "GET") {
        return new Response(JSON.stringify([sampleCase]), { status: 200 });
      }
      if (url.endsWith("/datasets/ds-1/cases/case-1") && method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith("/scorers") && method === "GET") {
        return new Response(JSON.stringify([sampleScorer]), { status: 200 });
      }
      if (url.endsWith("/scorers") && method === "POST") {
        return new Response(JSON.stringify(sampleScorer), { status: 200 });
      }
      if (url.endsWith("/scorers/scorer-1") && method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith("/scorers/preview") && method === "POST") {
        return new Response(JSON.stringify(samplePreview), { status: 200 });
      }
      if (url.endsWith("/targets") && method === "GET") {
        return new Response(JSON.stringify([sampleTarget]), { status: 200 });
      }
      if ((url.endsWith("/runs") || url.endsWith("/runs?datasetId=ds-1")) && method === "GET") {
        return new Response(JSON.stringify([sampleRun]), { status: 200 });
      }
      if (url.endsWith("/runs/run-1") && method === "GET") {
        return new Response(JSON.stringify(sampleRunDetail), { status: 200 });
      }
      if (url.endsWith("/runs/run-1/reviews") && method === "GET") {
        return new Response(JSON.stringify([sampleReview]), { status: 200 });
      }
      if (url.endsWith("/runs/run-1/reviews") && method === "POST") {
        return new Response(JSON.stringify(sampleReview), { status: 201 });
      }
      if (url.endsWith("/runs/run-1/concordance") && method === "GET") {
        return new Response(JSON.stringify(sampleConcordance), { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    });

    const client = createEvalClient({
      baseUrl: "https://eval.local/api/eval",
      fetch: mockFetch,
      // Caller attempts to set conflicting protocol headers; client must enforce protocol headers
      headers: {
        authorization: "Bearer secret",
        accept: "text/xml",
        "content-type": "text/plain",
        [EVAL_PROTOCOL_HEADER]: "999",
      },
    });

    expect(await client.getDataset("ds-1")).toEqual(sampleDataset);
    await expect(client.deleteDataset("ds-1")).resolves.toBeUndefined();
    expect(await client.listCases("ds-1")).toEqual([sampleCase]);
    await expect(client.deleteCase("ds-1", "case-1")).resolves.toBeUndefined();
    expect(await client.listScorers()).toEqual([sampleScorer]);
    expect(await client.saveScorer(sampleScorer)).toEqual(sampleScorer);
    await expect(client.deleteScorer("scorer-1")).resolves.toBeUndefined();
    expect(
      await client.previewScorer({
        scorer: sampleScorer,
        caseDraft: { input: { prompt: "Hi" } },
        output: { text: "Hi", latencyMs: 10 },
      }),
    ).toEqual(samplePreview);
    expect(await client.listTargets()).toEqual([sampleTarget]);
    expect(await client.listRuns()).toEqual([sampleRun]);
    expect(await client.listRuns("ds-1")).toEqual([sampleRun]);
    expect(await client.getRun("run-1")).toEqual(sampleRunDetail);
    expect(await client.listReviews("run-1")).toEqual([sampleReview]);
    expect(
      await client.submitReview("run-1", { caseId: "case-1", reviewerId: "alice", verdict: "pass" }),
    ).toEqual(sampleReview);
    expect(await client.getConcordance("run-1")).toEqual(sampleConcordance);

    // Protocol headers must override caller defaults while preserving auth
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer secret");
    expect(calls[0]?.headers.get("accept")).toBe("application/json");
    const saveScorerCall = calls.find((c) => c.url.endsWith("/scorers") && c.method === "POST");
    expect(saveScorerCall?.headers.get("content-type")).toBe("application/json");
    expect(saveScorerCall?.headers.get("accept")).toBe("application/json");

    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}${new URL(c.url).search}`)).toEqual([
      "GET /api/eval/datasets/ds-1",
      "DELETE /api/eval/datasets/ds-1",
      "GET /api/eval/datasets/ds-1/cases",
      "DELETE /api/eval/datasets/ds-1/cases/case-1",
      "GET /api/eval/scorers",
      "POST /api/eval/scorers",
      "DELETE /api/eval/scorers/scorer-1",
      "POST /api/eval/scorers/preview",
      "GET /api/eval/targets",
      "GET /api/eval/runs",
      "GET /api/eval/runs?datasetId=ds-1",
      "GET /api/eval/runs/run-1",
      "GET /api/eval/runs/run-1/reviews",
      "POST /api/eval/runs/run-1/reviews",
      "GET /api/eval/runs/run-1/concordance",
    ]);
  });

  it("constructs EvalClientError with status and code across JSON, plain-text, and empty error responses", async () => {
    const directErr = new EvalClientError("Boom", 422, "validation_error");
    expect(directErr).toBeInstanceOf(Error);
    expect(directErr.name).toBe("EvalClientError");
    expect(directErr.status).toBe(422);
    expect(directErr.code).toBe("validation_error");
    expect(directErr.message).toBe("Boom");

    const responses: Response[] = [
      new Response(JSON.stringify({ error: { code: "bad_input", message: "Invalid payload" } }), {
        status: 400,
      }),
      new Response(JSON.stringify({ error: "Simple string error" }), { status: 403 }),
      new Response(JSON.stringify({ message: "Top-level message", code: "rate_limited" }), {
        status: 429,
      }),
      new Response("Plain gateway failure", { status: 502 }),
      new Response("", { status: 503, statusText: "Service Unavailable" }),
    ];

    const client = createEvalClient({
      baseUrl: "https://eval.local/api/eval",
      fetch: vi.fn(async () => responses.shift() ?? new Response("", { status: 500 })),
    });

    await expect(client.listDatasets()).rejects.toMatchObject({
      name: "EvalClientError",
      status: 400,
      code: "bad_input",
      message: "Invalid payload",
    });
    await expect(client.listDatasets()).rejects.toMatchObject({
      name: "EvalClientError",
      status: 403,
      message: "Simple string error",
    });
    await expect(client.listDatasets()).rejects.toMatchObject({
      name: "EvalClientError",
      status: 429,
      code: "rate_limited",
      message: "Top-level message",
    });
    await expect(client.listDatasets()).rejects.toMatchObject({
      name: "EvalClientError",
      status: 502,
      message: "Plain gateway failure",
    });
    await expect(client.listDatasets()).rejects.toMatchObject({
      name: "EvalClientError",
      status: 503,
      message: expect.stringContaining("503"),
    });
  });

  it("handles streamRun non-2xx, non-SSE content-type, protocol mismatch, parse errors, and AbortSignal", async () => {
    async function collectStream(stream: AsyncIterable<EvalEvent>): Promise<EvalEvent[]> {
      const items: EvalEvent[] = [];
      for await (const ev of stream) {
        items.push(ev);
      }
      return items;
    }

    // 1. Non-2xx error
    const non2xxClient = createEvalClient({
      baseUrl: "https://eval.local/api/eval",
      fetch: vi.fn(async () =>
        new Response(JSON.stringify({ error: { code: "not_found", message: "Run not found" } }), {
          status: 404,
        }),
      ),
    });
    await expect(collectStream(non2xxClient.streamRun("missing"))).rejects.toMatchObject({
      name: "EvalClientError",
      status: 404,
      code: "not_found",
      message: "Run not found",
    });

    // 2. Non-SSE content-type (also verifies caller default headers cannot clobber stream headers)
    const nonSseFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("accept")).toBe("text/event-stream");
      expect(headers.get(EVAL_PROTOCOL_HEADER)).toBe(String(EVAL_PROTOCOL_VERSION));
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const nonSseClient = createEvalClient({
      baseUrl: "https://eval.local/api/eval",
      fetch: nonSseFetch,
      headers: { accept: "application/json", [EVAL_PROTOCOL_HEADER]: "999" },
    });
    await expect(collectStream(nonSseClient.streamRun("run-1"))).rejects.toBeInstanceOf(
      EvalClientError,
    );

    // 3. Mismatched x-pelen-eval response header
    const badProtoClient = createEvalClient({
      baseUrl: "https://eval.local/api/eval",
      fetch: vi.fn(async () =>
        new Response("", {
          status: 200,
          headers: {
            "content-type": "text/event-stream",
            [EVAL_PROTOCOL_HEADER]: "2",
          },
        }),
      ),
    });
    await expect(collectStream(badProtoClient.streamRun("run-1"))).rejects.toBeInstanceOf(
      EvalClientError,
    );

    // 4. Parse error mid-stream
    const parseErrClient = createEvalClient({
      baseUrl: "https://eval.local/api/eval",
      fetch: vi.fn(async () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode("data: {broken-json\n\n"));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            "content-type": "text/event-stream",
            [EVAL_PROTOCOL_HEADER]: "1",
          },
        });
      }),
    });
    await expect(collectStream(parseErrClient.streamRun("run-1"))).rejects.toThrow(
      /Malformed eval SSE JSON/i,
    );

    // 5. Pre-aborted AbortSignal returns cleanly without calling fetch
    const abortFetch = vi.fn();
    const abortClient = createEvalClient({
      baseUrl: "https://eval.local/api/eval",
      fetch: abortFetch,
    });
    const preAborted = new AbortController();
    preAborted.abort();
    const preEvents: EvalEvent[] = [];
    for await (const ev of abortClient.streamRun("run-1", preAborted.signal)) {
      preEvents.push(ev);
    }
    expect(preEvents).toEqual([]);
    expect(abortFetch).not.toHaveBeenCalled();

    // 6. Mid-stream abort stops cleanly after yielding first event
    const midAbortController = new AbortController();
    const firstEvent: EvalEvent = {
      type: "case_start",
      runId: "run-abort",
      caseId: "case-1",
      caseIndex: 0,
    };
    const secondEvent: EvalEvent = {
      type: "case_start",
      runId: "run-abort",
      caseId: "case-2",
      caseIndex: 1,
    };
    const midAbortClient = createEvalClient({
      baseUrl: "https://eval.local/api/eval",
      fetch: vi.fn(async () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(encodeEvalSSE(firstEvent)));
            controller.enqueue(encoder.encode(encodeEvalSSE(secondEvent)));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            "content-type": "text/event-stream",
            [EVAL_PROTOCOL_HEADER]: "1",
          },
        });
      }),
    });

    const receivedBeforeAbort: EvalEvent[] = [];
    for await (const ev of midAbortClient.streamRun("run-abort", midAbortController.signal)) {
      receivedBeforeAbort.push(ev);
      midAbortController.abort();
    }
    expect(receivedBeforeAbort).toEqual([firstEvent]);
  });

  it("validates nested video/transition artifacts in isEvalArtifact and rejects corrupt JSONL drafts (F2, F3)", () => {
    // F3: isEvalArtifact nested field validation
    expect(isEvalArtifact({ kind: "video", url: "https://cdn.example.com/a.mp4", posterUrl: 123 })).toBe(false);
    expect(
      isEvalArtifact({
        kind: "video",
        url: "https://cdn.example.com/a.mp4",
        posterUrl: "https://cdn.example.com/poster.png",
      }),
    ).toBe(true);
    expect(
      isEvalArtifact({
        kind: "transition",
        transitionKind: "crossfade",
        fromFrame: null,
      }),
    ).toBe(false);
    expect(
      isEvalArtifact({
        kind: "transition",
        transitionKind: "crossfade",
        toFrame: { kind: "audio", url: "https://cdn.example.com/a.wav" },
      }),
    ).toBe(false);
    expect(
      isEvalArtifact({
        kind: "transition",
        transitionKind: "crossfade",
        clipUrl: 42,
      }),
    ).toBe(false);
    expect(
      isEvalArtifact({
        kind: "transition",
        transitionKind: "crossfade",
        fromFrame: { kind: "image", url: "https://cdn.example.com/a.png" },
        toFrame: { kind: "image", url: "https://cdn.example.com/b.png" },
        clipUrl: "https://cdn.example.com/c.webm",
      }),
    ).toBe(true);

    // F2: parseEvalDatasetJsonl rejects empty/whitespace id/externalId, incomplete artifacts, and malformed expected fields
    const badJsonlLines = [
      JSON.stringify({ id: "   ", input: { prompt: "hi" } }),
      JSON.stringify({ externalId: "", input: { prompt: "hi" } }),
      JSON.stringify({ input: { artifacts: [{ kind: "trace" }] } }),
      JSON.stringify({ input: { artifacts: [{ kind: "transition", transitionKind: "cut", fromFrame: null }] } }),
      JSON.stringify({ input: { prompt: "hi" }, expected: { text: 123 } }),
      JSON.stringify({ input: { prompt: "hi" }, expected: { shouldRefuse: "yes" } }),
      JSON.stringify({ input: { prompt: "hi" }, expected: { requiredSubstrings: [42] } }),
      JSON.stringify({ input: { prompt: "hi" }, expected: { maxLatencyMs: -5 } }),
      JSON.stringify({ input: { prompt: "hi" }, expected: { artifacts: [{ kind: "trace" }] } }),
    ];

    for (const line of badJsonlLines) {
      expect(() => parseEvalDatasetJsonl(line), line).toThrow(/Invalid JSONL at line 1/);
    }
  });

  it("returns false without stack overflow for cyclic and deeply nested transition artifacts (R2-F2)", () => {
    const cyclic: Record<string, unknown> = {
      kind: "transition",
      transitionKind: "crossfade",
    };
    cyclic.fromFrame = cyclic;
    expect(() => isEvalArtifact(cyclic)).not.toThrow();
    expect(isEvalArtifact(cyclic)).toBe(false);

    let nested: Record<string, unknown> = {
      kind: "image",
      url: "https://cdn.example.com/leaf.png",
    };
    for (let i = 0; i < 20_000; i += 1) {
      nested = {
        kind: "transition",
        transitionKind: "cut",
        fromFrame: nested,
      };
    }
    expect(() => isEvalArtifact(nested)).not.toThrow();
    expect(isEvalArtifact(nested)).toBe(false);
  });

  it("lists Custom Scorer Descriptors from GET /custom-scorers", async () => {
    const descriptors = [{ id: "a", name: "A", rules: [], parameters: [] }];
    const fetch = vi.fn(async () => new Response(JSON.stringify(descriptors), {
      status: 200, headers: { "content-type": "application/json" },
    }));
    const client = createEvalClient({ baseUrl: "http://local/api/eval", fetch });
    await expect(client.listCustomScorers?.()).resolves.toEqual(descriptors);
    expect(fetch).toHaveBeenCalledWith("http://local/api/eval/custom-scorers", expect.objectContaining({ method: "GET" }));
  });
});
