import { TRPCError } from "@trpc/server";
import { describe, expect, it, vi } from "vitest";
import type {
  EvalArtifact,
  EvalCaseDraft,
  EvalCaseResult,
  EvalClient,
  EvalDataset,
  EvalEvent,
  EvalHumanReview,
  EvalRun,
  EvalRunMetrics,
  EvalScorerResult,
  EvalScorerSpec,
} from "../../src/eval/index.js";
import {
  createDefaultScorerRegistry,
  createEvalEngine,
  createFunctionTarget,
  createRecordMapperAdapter,
  defineCustomScorer,
  EvalEngineError,
  memoryEvalStore,
  type EvalEngine,
} from "../../src/eval/server/index.js";
import {
  createPelenClient,
  EvalArtifactSchema,
  EvalCaseDraftSchema,
  EvalCaseResultSchema,
  EvalCustomScorerDescriptorSchema,
  EvalDatasetSchema,
  EvalEventSchema,
  EvalHumanReviewSchema,
  EvalRunConfigSchema,
  EvalRunSchema,
  EvalScorerSourceSchema,
  EvalScorerResultSchema,
  EvalScorerSpecSchema,
  EvalUpsertCasesInputSchema,
  trpcEvalClient,
} from "../../src/rpc/index.js";
import {
  createEvalTrpcRouter,
  createPelenFetchHandler,
  createPelenRouter,
} from "../../src/rpc/server/index.js";

const ISO_NOW = "2026-12-08T00:00:00.000Z";

function makeAllSevenArtifacts(): EvalArtifact[] {
  return [
    {
      kind: "text",
      text: "Scene 1 narration draft",
      label: "script",
      mimeType: "text/plain",
      metadata: { language: "en" },
    },
    {
      kind: "image",
      url: "https://example.com/frames/scene-1.png",
      alt: "Establishing shot",
      label: "keyframe",
      mimeType: "image/png",
      width: 1920,
      height: 1080,
      aspectRatio: 16 / 9,
      hasTextOverlay: false,
    },
    {
      kind: "audio",
      url: "https://example.com/audio/narration-1.wav",
      label: "voiceover",
      mimeType: "audio/wav",
      durationSec: 4.5,
      lufs: -16,
      truePeakDbfs: -1.5,
      deadAirSec: 0.1,
      sampleRateHz: 48000,
      channels: 2,
    },
    {
      kind: "video",
      url: "https://example.com/video/clip-1.mp4",
      label: "b-roll",
      mimeType: "video/mp4",
      posterUrl: "https://example.com/frames/poster-1.png",
      width: 1920,
      height: 1080,
      durationSec: 6,
      fps: 24,
      lufs: -16.2,
      truePeakDbfs: -1.2,
    },
    {
      kind: "transition",
      transitionKind: "crossfade",
      durationMs: 450,
      fromFrame: {
        kind: "image",
        url: "https://example.com/frames/from.png",
        width: 1920,
        height: 1080,
      },
      toFrame: {
        kind: "image",
        url: "https://example.com/frames/to.png",
        width: 1920,
        height: 1080,
      },
      clipUrl: "https://example.com/video/transition.mp4",
      continuityScoreHint: 0.92,
      label: "scene-1-to-2",
    },
    {
      kind: "json",
      value: { intent: "play_playlist", mood: "focus", confidence: 0.96 },
      label: "structured-intent",
      schemaName: "MusicIntent",
    },
    {
      kind: "trace",
      label: "agent-trace",
      totalDurationMs: 420,
      spans: [
        {
          id: "span-1",
          name: "router.complete",
          kind: "llm",
          startMs: 0,
          durationMs: 310,
          status: "ok",
          input: { prompt: "Play focus music" },
          output: { text: "Playing Focus Mix" },
          attributes: { model: "mock-1" },
        },
        {
          id: "span-2",
          parentId: "span-1",
          name: "tool.queue_playlist",
          kind: "tool",
          startMs: 310,
          durationMs: 110,
          status: "ok",
        },
      ],
    },
  ];
}

function makeSampleMetrics(): EvalRunMetrics {
  return {
    totalCases: 2,
    passCount: 2,
    failCount: 0,
    errorCount: 0,
    passRate: 1,
    wilson95: { lower: 0.342, upper: 1 },
    averageScore: 0.95,
    latencyMs: { p50: 45, p95: 80, mean: 50 },
    tokens: { input: 120, output: 60, total: 180 },
    costUsd: 0.002,
    byScorer: {
      "scorer-contains": {
        scorerId: "scorer-contains",
        scorerName: "Contains Expected",
        kind: "contains",
        passCount: 2,
        failCount: 0,
        passRate: 1,
        averageScore: 0.95,
      },
    },
  };
}

function makeSampleScorerResult(): EvalScorerResult {
  return {
    scorerId: "scorer-contains",
    scorerName: "Contains Expected",
    kind: "contains",
    score: 1,
    passed: true,
    hardFail: false,
    reason: "Output includes all required substrings.",
    latencyMs: 3,
    panelVotes: [
      {
        provider: "openai",
        model: "gpt-4o-mini",
        score: 1,
        passed: true,
        reason: "Accurate",
        latencyMs: 120,
      },
    ],
    panelSpread: 0,
    panelAgreement: 1,
    details: { matched: ["focus"] },
  };
}

function makeSampleCaseResult(): EvalCaseResult {
  return {
    runId: "run-1",
    caseId: "case-1",
    externalId: "ext-1",
    status: "passed",
    score: 1,
    hardFailed: false,
    output: {
      text: "Playing Focus Mix",
      latencyMs: 42,
      inputTokens: 60,
      outputTokens: 30,
      costUsd: 0.001,
      provider: "mock",
      model: "mock-1",
      artifacts: [
        { kind: "text", text: "Playing Focus Mix" },
      ],
      toolCalls: [
        { id: "tc-1", name: "queue_playlist", args: { name: "Focus Mix" }, result: { ok: true }, ok: true },
      ],
    },
    scorerResults: [makeSampleScorerResult()],
    latencyMs: 45,
    completedAt: ISO_NOW,
  };
}

describe("pelen/rpc eval Zod v4 schemas", () => {
  it("parses valid EvalDataset, EvalCaseDraft (all 7 artifact kinds), EvalScorerSpec, EvalRun, EvalCaseResult, EvalHumanReview, and all 8 EvalEvent shapes", () => {
    const dataset: EvalDataset = {
      id: "ds-1",
      name: "Multimodal Golden Set",
      description: "Covers all 7 artifact modalities",
      revision: 3,
      caseCount: 12,
      tags: ["multimodal", "golden"],
      metadata: { owner: "qa" },
      baselineRunId: "run-0",
      createdAt: ISO_NOW,
      updatedAt: ISO_NOW,
    };
    expect(EvalDatasetSchema.safeParse(dataset).success).toBe(true);

    const artifacts = makeAllSevenArtifacts();
    expect(artifacts).toHaveLength(7);
    for (const artifact of artifacts) {
      expect(EvalArtifactSchema.safeParse(artifact).success, `artifact kind=${artifact.kind}`).toBe(
        true,
      );
    }

    const caseDraft: EvalCaseDraft = {
      id: "case-1",
      externalId: "ext-case-1",
      input: {
        prompt: "Inspect storyboard scene and audio mix",
        systemPrompt: "Evaluate multimodal consistency.",
        messages: [
          { role: "system", content: "You are a media critic." },
          { role: "user", content: "Review scene 1." },
        ],
        variables: { sceneIndex: 1 },
        artifacts,
        metadata: { batch: "v1" },
      },
      expected: {
        text: "Scene passes all checks",
        label: "pass",
        json: { approved: true },
        shouldRefuse: false,
        requiredSubstrings: ["passes"],
        forbiddenSubstrings: ["error"],
        regex: "^Scene",
        maxLatencyMs: 2500,
        maxCostUsd: 0.05,
        artifacts: [{ kind: "text", text: "Reference summary" }],
        rubric: "Check continuity and loudness compliance.",
      },
      tags: ["storyboard", "audio"],
      metadata: { priority: "high" },
    };
    expect(EvalCaseDraftSchema.safeParse(caseDraft).success).toBe(true);

    const scorer: EvalScorerSpec = {
      id: "scorer-contains",
      name: "Contains Expected",
      description: "Checks required substrings",
      kind: "contains",
      weight: 1,
      threshold: 0.7,
      hardFail: false,
      enabled: true,
      config: { caseSensitive: false },
      createdAt: ISO_NOW,
      updatedAt: ISO_NOW,
    };
    expect(EvalScorerSpecSchema.safeParse(scorer).success).toBe(true);

    const metrics = makeSampleMetrics();
    const run: EvalRun = {
      id: "run-1",
      datasetId: "ds-1",
      datasetRevision: 3,
      targetId: "target-v1",
      scorerIds: ["scorer-contains"],
      status: "completed",
      config: {
        concurrency: 4,
        passThreshold: 0.7,
        caseTimeoutMs: 30_000,
        tags: ["storyboard"],
        limit: 50,
        targetParams: { temperature: 0 },
      },
      metrics,
      label: "nightly-check",
      createdAt: ISO_NOW,
      startedAt: ISO_NOW,
      completedAt: ISO_NOW,
    };
    expect(EvalRunSchema.safeParse(run).success).toBe(true);

    const caseResult = makeSampleCaseResult();
    expect(EvalCaseResultSchema.safeParse(caseResult).success).toBe(true);

    const review: EvalHumanReview = {
      id: "rev-1",
      runId: "run-1",
      caseId: "case-1",
      reviewerId: "reviewer-alice",
      verdict: "pass",
      score: 0.9,
      defectTags: ["minor-pacing"],
      notes: "Looks clean overall.",
      createdAt: ISO_NOW,
      updatedAt: ISO_NOW,
    };
    expect(EvalHumanReviewSchema.safeParse(review).success).toBe(true);

    const events: EvalEvent[] = [
      {
        type: "eval_run_start",
        runId: "run-1",
        datasetId: "ds-1",
        datasetRevision: 3,
        totalCases: 2,
        startedAt: ISO_NOW,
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
        result: makeSampleScorerResult(),
      },
      {
        type: "case_result",
        runId: "run-1",
        result: caseResult,
      },
      {
        type: "run_summary",
        runId: "run-1",
        metrics,
      },
      {
        type: "run_done",
        runId: "run-1",
        status: "completed",
        completedAt: ISO_NOW,
        metrics,
      },
      {
        type: "run_aborted",
        runId: "run-1",
        reason: "Cancelled by operator",
        completedAt: ISO_NOW,
      },
      {
        type: "run_error",
        runId: "run-1",
        code: "timeout",
        message: "Target timed out",
        retryable: true,
      },
    ];
    expect(events).toHaveLength(8);
    for (const event of events) {
      expect(EvalEventSchema.safeParse(event).success, `event type=${event.type}`).toBe(true);
    }
  });

  it("enforces bounds on oversized strings, oversized case batches, concurrency, IDs, unknown artifact kinds, and unsafe URLs", () => {
    // Oversized strings (> 100_000 chars)
    const oversizedText = "x".repeat(100_001);
    expect(
      EvalCaseDraftSchema.safeParse({
        input: { prompt: oversizedText },
      }).success,
    ).toBe(false);
    expect(
      EvalArtifactSchema.safeParse({
        kind: "text",
        text: oversizedText,
      }).success,
    ).toBe(false);

    // Oversized arrays (> 500 cases per batch)
    const validSmallBatch = Array.from({ length: 2 }, (_, i) => ({
      input: { prompt: `case ${i}` },
    }));
    expect(
      EvalUpsertCasesInputSchema.safeParse({
        datasetId: "ds-1",
        cases: validSmallBatch,
      }).success,
    ).toBe(true);

    const oversizedBatch = Array.from({ length: 501 }, (_, i) => ({
      input: { prompt: `case ${i}` },
    }));
    expect(
      EvalUpsertCasesInputSchema.safeParse({
        datasetId: "ds-1",
        cases: oversizedBatch,
      }).success,
    ).toBe(false);

    // Invalid concurrency (< 1 or > 16 or non-integer)
    expect(
      EvalRunConfigSchema.safeParse({
        concurrency: 1,
        passThreshold: 0.7,
        caseTimeoutMs: 5_000,
      }).success,
    ).toBe(true);
    expect(
      EvalRunConfigSchema.safeParse({
        concurrency: 16,
        passThreshold: 0.7,
        caseTimeoutMs: 5_000,
      }).success,
    ).toBe(true);
    for (const badConcurrency of [0, -1, 17, 2.5, Number.NaN]) {
      expect(
        EvalRunConfigSchema.safeParse({
          concurrency: badConcurrency,
          passThreshold: 0.7,
          caseTimeoutMs: 5_000,
        }).success,
        `concurrency=${String(badConcurrency)}`,
      ).toBe(false);
    }

    // Invalid IDs (empty, whitespace-only, or oversized)
    for (const badId of ["", "   ", "a".repeat(201)]) {
      expect(
        EvalDatasetSchema.safeParse({
          id: badId,
          name: "Dataset",
          revision: 1,
          createdAt: ISO_NOW,
          updatedAt: ISO_NOW,
        }).success,
        `dataset.id=${badId.length}`,
      ).toBe(false);
      expect(
        EvalUpsertCasesInputSchema.safeParse({
          datasetId: badId,
          cases: [],
        }).success,
        `upsert.datasetId=${badId.length}`,
      ).toBe(false);
    }

    // Unknown artifact kinds
    expect(
      EvalArtifactSchema.safeParse({
        kind: "hologram",
        url: "https://example.com/holo.bin",
      }).success,
    ).toBe(false);
    expect(
      EvalCaseDraftSchema.safeParse({
        input: {
          artifacts: [{ kind: "unknown_kind", payload: 123 }],
        },
      }).success,
    ).toBe(false);

    // Unsafe artifact URL
    expect(
      EvalArtifactSchema.safeParse({
        kind: "image",
        url: "javascript:alert(1)",
      }).success,
    ).toBe(false);
  });

  it("allows bounded safe media data URIs while rejecting unsafe schemes, SVG/HTML data URIs, oversized data URIs, and oversized non-data URLs", () => {
    const smallPngDataUri = "data:image/png;base64,iVBORw0KGgo=";
    const smallWavDataUri = "data:audio/wav;base64,UklGRg==";
    const smallMp4DataUri = "data:video/mp4;base64,AAAAIGZ0eXA=";

    expect(
      EvalArtifactSchema.safeParse({
        kind: "image",
        url: smallPngDataUri,
      }).success,
    ).toBe(true);
    expect(
      EvalArtifactSchema.safeParse({
        kind: "audio",
        url: smallWavDataUri,
      }).success,
    ).toBe(true);
    expect(
      EvalArtifactSchema.safeParse({
        kind: "video",
        url: smallMp4DataUri,
        posterUrl: smallPngDataUri,
      }).success,
    ).toBe(true);

    // Media data URI larger than MAX_URL_LEN (8,192) but within 524,288 chars / 393,216 bytes passes
    const mediumPngDataUri = `data:image/png;base64,${"A".repeat(16_384)}`;
    expect(mediumPngDataUri.length).toBeGreaterThan(8_192);
    expect(mediumPngDataUri.length).toBeLessThanOrEqual(524_288);
    expect(
      EvalArtifactSchema.safeParse({
        kind: "image",
        url: mediumPngDataUri,
      }).success,
    ).toBe(true);

    // Non-data URL up to 8,192 chars passes, 8,193 chars fails
    const maxHttpUrl = `https://example.com/${"a".repeat(8_192 - "https://example.com/".length)}`;
    expect(maxHttpUrl.length).toBe(8_192);
    expect(
      EvalArtifactSchema.safeParse({
        kind: "image",
        url: maxHttpUrl,
      }).success,
    ).toBe(true);
    expect(
      EvalArtifactSchema.safeParse({
        kind: "image",
        url: `${maxHttpUrl}a`,
      }).success,
    ).toBe(false);

    // Unsafe data URIs and script schemes fail
    for (const unsafeUrl of [
      "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
      "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
      "javascript:alert(1)",
    ]) {
      expect(
        EvalArtifactSchema.safeParse({
          kind: "image",
          url: unsafeUrl,
        }).success,
        `unsafeUrl=${unsafeUrl}`,
      ).toBe(false);
    }

    // Oversized data URI (> 524,288 chars) fails
    const oversizedDataUri = `data:image/png;base64,${"A".repeat(524_288)}`;
    expect(oversizedDataUri.length).toBeGreaterThan(524_288);
    expect(
      EvalArtifactSchema.safeParse({
        kind: "image",
        url: oversizedDataUri,
      }).success,
    ).toBe(false);
  });
});

interface AuthCtx {
  mode: "allow" | "unauthorized" | "forbidden";
  userId?: string;
}

describe("pelen/rpc & pelen/rpc/server Eval router + trpcEvalClient end-to-end", () => {
  it("completes a full EvalClient round-trip over createPelenRouter + createPelenFetchHandler + trpcEvalClient(client.eval)", async () => {
    const targetV1 = createFunctionTarget({
      id: "assistant-v1",
      name: "Assistant v1",
      description: "Baseline target",
      modalities: ["text"],
      execute: (evalCase) => {
        const prompt = evalCase.input.prompt ?? "";
        if (prompt.includes("jazz")) {
          return { text: "Sorry, cannot help.", latencyMs: 12, inputTokens: 10, outputTokens: 5 };
        }
        return {
          text: `Answer: ${evalCase.expected?.text ?? prompt}`,
          latencyMs: 15,
          inputTokens: 12,
          outputTokens: 8,
        };
      },
    });

    const targetV2 = createFunctionTarget({
      id: "assistant-v2",
      name: "Assistant v2",
      description: "Improved candidate target",
      modalities: ["text"],
      execute: (evalCase) => ({
        text: `Answer: ${evalCase.expected?.text ?? evalCase.input.prompt ?? ""}`,
        latencyMs: 10,
        inputTokens: 12,
        outputTokens: 9,
      }),
    });

    const slowTarget = createFunctionTarget({
      id: "slow-target",
      name: "Slow Abortable Target",
      modalities: ["text"],
      execute: async (_evalCase, ctx) => {
        await new Promise<void>((_, reject) => {
          if (ctx.signal.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
          }
          ctx.signal.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
        return { text: "unreachable", latencyMs: 1 };
      },
    });

    const recordsAdapter = createRecordMapperAdapter<{
      key: string;
      question: string;
      answer: string;
    }>({
      id: "records-adapter",
      name: "Records Adapter",
      mapRecord: (record) => ({
        externalId: record.key,
        input: { prompt: record.question },
        expected: { text: record.answer, requiredSubstrings: [record.answer] },
        tags: ["ingested"],
      }),
    });

    const engine = createEvalEngine({
      store: memoryEvalStore(),
      targets: [targetV1, targetV2, slowTarget],
      adapters: [recordsAdapter],
    });

    const seenActions: string[] = [];
    const appRouter = createPelenRouter({
      eval: createEvalTrpcRouter<AuthCtx>({
        engine,
        authorize: (ctx, action) => {
          expect(ctx.mode).toBe("allow");
          expect(typeof action).toBe("string");
          expect(action.length).toBeGreaterThan(0);
          seenActions.push(action);
        },
      }),
    });

    const handler = createPelenFetchHandler({
      router: appRouter,
      endpoint: "/api/trpc",
      createContext: (): AuthCtx => ({ mode: "allow", userId: "admin-1" }),
    });

    const seenCacheControls: (string | null)[] = [];
    const trpc = createPelenClient<typeof appRouter>({
      url: "http://local/api/trpc",
      fetch: async (input, init) => {
        const res = await handler(new Request(input, init));
        seenCacheControls.push(res.headers.get("cache-control"));
        return res;
      },
    });

    const evalClient: EvalClient = trpcEvalClient(trpc.eval);

    // 1. Dataset CRUD: createDataset, listDatasets, getDataset, deleteDataset
    const dataset = await evalClient.createDataset({
      name: "Music QA",
      description: "Core prompt regression set",
      tags: ["music"],
    });
    expect(dataset.name).toBe("Music QA");
    expect(dataset.revision).toBe(1);

    const tempDataset = await evalClient.createDataset({ name: "Temporary Dataset" });
    const allDatasets = await evalClient.listDatasets();
    expect(allDatasets.map((d) => d.id)).toContain(dataset.id);
    expect(allDatasets.map((d) => d.id)).toContain(tempDataset.id);

    const fetchedDataset = await evalClient.getDataset(dataset.id);
    expect(fetchedDataset.id).toBe(dataset.id);

    await evalClient.deleteDataset(tempDataset.id);
    await expect(evalClient.getDataset(tempDataset.id)).rejects.toMatchObject({
      data: { code: "NOT_FOUND", httpStatus: 404 },
    });

    // 2. Case CRUD + JSONL import/export + ingestion
    const upserted = await evalClient.upsertCases(dataset.id, [
      {
        externalId: "c-jazz",
        input: { prompt: "Play smooth jazz" },
        expected: { text: "Smooth Jazz", requiredSubstrings: ["Smooth Jazz"] },
        tags: ["music"],
      },
      {
        externalId: "c-temp",
        input: { prompt: "Temporary case" },
        expected: { text: "Temp" },
      },
    ]);
    expect(upserted).toHaveLength(2);
    const tempCase = upserted.find((c) => c.externalId === "c-temp")!;
    expect(tempCase).toBeDefined();

    await evalClient.deleteCase(dataset.id, tempCase.id);
    const remainingCases = await evalClient.listCases(dataset.id);
    expect(remainingCases.map((c) => c.id)).not.toContain(tempCase.id);
    expect(remainingCases).toHaveLength(1);

    const jsonlPayload = JSON.stringify({
      externalId: "c-focus",
      input: { prompt: "Play focus beats" },
      expected: { text: "Focus Beats", requiredSubstrings: ["Focus Beats"] },
    });
    const imported = await evalClient.importJsonl(dataset.id, jsonlPayload);
    expect(imported.imported).toBe(1);
    expect(imported.dataset.id).toBe(dataset.id);

    const exportedJsonl = await evalClient.exportJsonl(dataset.id);
    expect(exportedJsonl).toContain("Play smooth jazz");
    expect(exportedJsonl).toContain("Play focus beats");

    const ingestion = await evalClient.ingest(dataset.id, "records-adapter", [
      { key: "c-ambient", question: "Play ambient rain", answer: "Ambient Rain" },
    ]);
    expect(ingestion.inserted).toBe(1);
    expect(ingestion.total).toBe(1);
    expect((await evalClient.listCases(dataset.id)).length).toBe(3);

    // 3. Scorers + preview + delete + targets
    const containsScorer: EvalScorerSpec = {
      id: "scorer-contains",
      name: "Contains Expected",
      kind: "contains",
      weight: 1,
      threshold: 0.7,
      hardFail: false,
      enabled: true,
      config: {},
    };
    const savedScorer = await evalClient.saveScorer(containsScorer);
    expect(savedScorer.id).toBe("scorer-contains");

    const tempScorer = await evalClient.saveScorer({
      id: "scorer-temp",
      name: "Temp Scorer",
      kind: "exact_match",
      weight: 1,
      threshold: 1,
      hardFail: false,
      enabled: true,
      config: {},
    });
    expect((await evalClient.listScorers()).map((s) => s.id)).toContain(tempScorer.id);

    await evalClient.deleteScorer(tempScorer.id);
    expect((await evalClient.listScorers()).map((s) => s.id)).not.toContain(tempScorer.id);

    const preview = await evalClient.previewScorer({
      scorer: containsScorer,
      caseDraft: {
        input: { prompt: "Play focus beats" },
        expected: { text: "Focus Beats", requiredSubstrings: ["Focus Beats"] },
      },
      output: { text: "Answer: Focus Beats", latencyMs: 10 },
    });
    expect(preview.result.passed).toBe(true);
    expect(preview.result.score).toBe(1);

    const targets = await evalClient.listTargets();
    expect(targets.map((t) => t.id)).toEqual(
      expect.arrayContaining(["assistant-v1", "assistant-v2", "slow-target"]),
    );

    // 4. startRun + live streamRun over httpBatchStreamLink + getRun + listRuns
    const run1 = await evalClient.startRun({
      datasetId: dataset.id,
      targetId: "assistant-v1",
      scorerIds: [containsScorer.id],
      config: { concurrency: 2 },
      label: "baseline-v1",
    });
    expect(run1.datasetId).toBe(dataset.id);

    const run1Events: EvalEvent[] = [];
    for await (const event of evalClient.streamRun(run1.id)) {
      expect(EvalEventSchema.safeParse(event).success, `streamed event=${event.type}`).toBe(true);
      run1Events.push(event);
    }
    expect(run1Events.some((e) => e.type === "eval_run_start")).toBe(true);
    expect(run1Events.some((e) => e.type === "case_result")).toBe(true);
    expect(run1Events.at(-1)?.type).toBe("run_done");

    const run1Detail = await evalClient.getRun(run1.id);
    expect(run1Detail.run.status).toBe("completed");
    expect(run1Detail.results).toHaveLength(3);

    const runs = await evalClient.listRuns(dataset.id);
    expect(runs.map((r) => r.id)).toContain(run1.id);

    // 5. pinBaseline + second run + compareRuns
    const pinned = await evalClient.pinBaseline(dataset.id, run1.id);
    expect(pinned.baselineRunId).toBe(run1.id);

    const run2 = await evalClient.startRun({
      datasetId: dataset.id,
      targetId: "assistant-v2",
      scorerIds: [containsScorer.id],
      config: { concurrency: 2 },
      label: "candidate-v2",
    });
    for await (const event of evalClient.streamRun(run2.id)) {
      expect(EvalEventSchema.safeParse(event).success).toBe(true);
    }

    const comparison = await evalClient.compareRuns(run1.id, run2.id);
    expect(comparison.baselineRunId).toBe(run1.id);
    expect(comparison.candidateRunId).toBe(run2.id);
    expect(comparison.improvements.length).toBeGreaterThanOrEqual(1);
    expect(comparison.passRateDelta).toBeGreaterThan(0);

    // 6. Human reviews + concordance
    const firstCaseId = run1Detail.results[0]!.caseId;
    const review = await evalClient.submitReview(run1.id, {
      caseId: firstCaseId,
      reviewerId: "qa-lead",
      verdict: "pass",
      score: 1,
      defectTags: [],
      notes: "Confirmed accurate",
    });
    expect(review.runId).toBe(run1.id);
    expect(review.caseId).toBe(firstCaseId);

    const reviews = await evalClient.listReviews(run1.id);
    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.id).toBe(review.id);

    const concordance = await evalClient.getConcordance(run1.id);
    expect(concordance.totalReviewed).toBe(1);

    // 7. cancelRun + AbortSignal stream cancellation cleanup
    const slowRun = await evalClient.startRun({
      datasetId: dataset.id,
      targetId: "slow-target",
      scorerIds: [containsScorer.id],
      config: { concurrency: 1 },
    });
    const streamAbort = new AbortController();
    const slowEvents: EvalEvent[] = [];
    for await (const event of evalClient.streamRun(slowRun.id, streamAbort.signal)) {
      slowEvents.push(event);
      if (event.type === "eval_run_start") {
        streamAbort.abort();
      }
    }
    expect(slowEvents.some((e) => e.type === "eval_run_start")).toBe(true);

    const cancelled = await evalClient.cancelRun(slowRun.id);
    expect(cancelled.status).toBe("cancelled");

    // Verify authorize ran and every response carried cache-control: no-store
    expect(seenActions.length).toBeGreaterThan(10);
    expect(seenCacheControls.length).toBeGreaterThan(0);
    expect(seenCacheControls.every((header) => header === "no-store")).toBe(true);
  });

  it("maps authorize rejections to UNAUTHORIZED/FORBIDDEN and sanitizes EvalEngineError and raw internal errors without leaking secrets or stacks", async () => {
    const secretToken = "sk-live-EVAL-PROVIDER-SECRET-777";
    const baseEngine = createEvalEngine({ store: memoryEvalStore() });

    // Wrap engine so specific calls trigger rate_limited or raw secret-bearing internal errors
    let nextListDatasetsFailure: "none" | "rate_limited" | "raw_secret" = "none";
    const wrappedEngine: EvalEngine = {
      ...baseEngine,
      async listDatasets() {
        if (nextListDatasetsFailure === "rate_limited") {
          nextListDatasetsFailure = "none";
          throw new EvalEngineError({
            code: "rate_limited",
            status: 429,
            message: "Too many evaluation requests.",
            retryable: true,
          });
        }
        if (nextListDatasetsFailure === "raw_secret") {
          nextListDatasetsFailure = "none";
          throw new Error(
            `Upstream provider 502 with bearer ${secretToken} and raw body {"internal":"trace"}`,
          );
        }
        return baseEngine.listDatasets();
      },
    };

    let currentMode: AuthCtx["mode"] = "allow";

    const appRouter = createPelenRouter({
      eval: createEvalTrpcRouter<AuthCtx>({
        engine: wrappedEngine,
        authorize: (ctx) => {
          if (ctx.mode === "unauthorized") {
            throw new EvalEngineError({
              code: "unauthorized",
              status: 401,
              message: "Authentication required.",
            });
          }
          if (ctx.mode === "forbidden") {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "Forbidden for this role.",
            });
          }
        },
      }),
    });

    const handler = createPelenFetchHandler({
      router: appRouter,
      endpoint: "/api/trpc",
      createContext: (): AuthCtx => ({ mode: currentMode }),
    });

    const rawResponses: { status: number; cacheControl: string | null; text: string }[] = [];
    const trpc = createPelenClient<typeof appRouter>({
      url: "http://local/api/trpc",
      fetch: async (input, init) => {
        const res = await handler(new Request(input, init));
        rawResponses.push({
          status: res.status,
          cacheControl: res.headers.get("cache-control"),
          text: await res.clone().text(),
        });
        return res;
      },
    });

    const evalClient = trpcEvalClient(trpc.eval);

    // 1. authorize -> UNAUTHORIZED (401)
    currentMode = "unauthorized";
    await expect(evalClient.listDatasets()).rejects.toMatchObject({
      data: { code: "UNAUTHORIZED", httpStatus: 401 },
    });

    // 2. authorize -> FORBIDDEN (403)
    currentMode = "forbidden";
    await expect(evalClient.createDataset({ name: "Blocked" })).rejects.toMatchObject({
      data: { code: "FORBIDDEN", httpStatus: 403 },
    });

    // 3. EvalEngineError mapping -> NOT_FOUND (404), BAD_REQUEST (400), TOO_MANY_REQUESTS (429)
    currentMode = "allow";
    await expect(evalClient.getDataset("does-not-exist")).rejects.toMatchObject({
      data: { code: "NOT_FOUND", httpStatus: 404 },
    });

    const ds = await evalClient.createDataset({ name: "Error Test DS" });
    await expect(evalClient.importJsonl(ds.id, "{not valid json")).rejects.toMatchObject({
      data: { code: "BAD_REQUEST", httpStatus: 400 },
    });

    nextListDatasetsFailure = "rate_limited";
    await expect(evalClient.listDatasets()).rejects.toMatchObject({
      data: { code: "TOO_MANY_REQUESTS", httpStatus: 429 },
    });

    // 4. Raw upstream error -> INTERNAL_SERVER_ERROR (500) with zero secret/provider/stack leaks
    nextListDatasetsFailure = "raw_secret";
    await expect(evalClient.listDatasets()).rejects.toMatchObject({
      data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
    });

    const internalRaw = rawResponses.at(-1)!;
    expect(internalRaw.status).toBe(500);
    expect(internalRaw.cacheControl).toBe("no-store");
    expect(internalRaw.text).not.toContain(secretToken);
    expect(internalRaw.text).not.toContain("Upstream provider 502");
    expect(internalRaw.text).not.toContain("eval-rpc.test.ts");
    expect(internalRaw.text).not.toMatch(/"stack"\s*:/);
  });

  it("maps every EvalEngineError code and boolean authorize=false to the expected TRPCError codes", async () => {
    const baseEngine = createEvalEngine({ store: memoryEvalStore() });
    let nextError: EvalEngineError | null = null;
    const wrappedEngine: EvalEngine = {
      ...baseEngine,
      async listDatasets() {
        if (nextError !== null) {
          const err = nextError;
          nextError = null;
          throw err;
        }
        return baseEngine.listDatasets();
      },
    };

    let denyWithFalse = false;
    const appRouter = createPelenRouter({
      eval: createEvalTrpcRouter({
        engine: wrappedEngine,
        authorize: () => (denyWithFalse ? false : true),
      }),
    });
    const handler = createPelenFetchHandler({ router: appRouter, endpoint: "/api/trpc" });
    const trpc = createPelenClient<typeof appRouter>({
      url: "http://local/api/trpc",
      fetch: (input, init) => handler(new Request(input, init)),
    });
    const evalClient = trpcEvalClient(trpc.eval);

    denyWithFalse = true;
    await expect(evalClient.listDatasets()).rejects.toMatchObject({
      data: { code: "UNAUTHORIZED", httpStatus: 401 },
    });
    denyWithFalse = false;

    const cases: Array<{
      code: EvalEngineError["code"];
      status: number;
      expectedTrpcCode: string;
    }> = [
      { code: "forbidden", status: 403, expectedTrpcCode: "FORBIDDEN" },
      { code: "conflict", status: 409, expectedTrpcCode: "CONFLICT" },
      { code: "payload_too_large", status: 413, expectedTrpcCode: "PAYLOAD_TOO_LARGE" },
      { code: "timeout", status: 504, expectedTrpcCode: "TIMEOUT" },
      { code: "cancelled", status: 499, expectedTrpcCode: "INTERNAL_SERVER_ERROR" },
      { code: "internal", status: 500, expectedTrpcCode: "INTERNAL_SERVER_ERROR" },
    ];

    for (const entry of cases) {
      nextError = new EvalEngineError({
        code: entry.code,
        status: entry.status,
        message: `Engine error: ${entry.code}`,
      });
      await expect(evalClient.listDatasets(), `code=${entry.code}`).rejects.toMatchObject({
        data: { code: entry.expectedTrpcCode },
      });
    }
  });

  it("supports updateDataset, deleteRun, filtered listCases, compareRuns options, and unauthenticated router defaults", async () => {
    const target = createFunctionTarget({
      id: "echo-target",
      name: "Echo Target",
      execute: (evalCase) => ({
        text: evalCase.input.prompt ?? "",
        latencyMs: 5,
      }),
    });
    const engine = createEvalEngine({
      store: memoryEvalStore(),
      targets: [target],
    });
    const appRouter = createPelenRouter({
      eval: createEvalTrpcRouter({ engine }),
    });
    const handler = createPelenFetchHandler({ router: appRouter, endpoint: "/api/trpc" });
    const trpc = createPelenClient<typeof appRouter>({
      url: "http://local/api/trpc",
      fetch: (input, init) => handler(new Request(input, init)),
    });
    const evalClient = trpcEvalClient(trpc.eval);

    const ds = await evalClient.createDataset({ name: "Initial Name", tags: ["v1"] });
    const updated = await trpc.eval.updateDataset.mutate({
      datasetId: ds.id,
      patch: { name: "Renamed Dataset", description: "Updated desc" },
    });
    expect(updated.name).toBe("Renamed Dataset");
    expect(updated.description).toBe("Updated desc");

    const inserted = await evalClient.upsertCases(ds.id, [
      { id: "c-1", input: { prompt: "alpha" }, tags: ["a"] },
      { id: "c-2", input: { prompt: "beta" }, tags: ["b"] },
      { id: "c-3", input: { prompt: "gamma" }, tags: ["a"] },
    ]);
    expect(inserted).toHaveLength(3);

    const filteredByTagAndLimit = await trpc.eval.listCases.query({
      datasetId: ds.id,
      tags: ["a"],
      limit: 1,
    });
    expect(filteredByTagAndLimit).toHaveLength(1);

    const filteredByIds = await trpc.eval.listCases.query({
      datasetId: ds.id,
      caseIds: ["c-2"],
    });
    expect(filteredByIds.map((c) => c.id)).toEqual(["c-2"]);

    const runA = await evalClient.startRun({ datasetId: ds.id, targetId: "echo-target" });
    const runAEvents: EvalEvent[] = [];
    for await (const ev of evalClient.streamRun(runA.id)) {
      runAEvents.push(ev);
    }
    expect(runAEvents.at(-1)?.type).toBe("run_done");

    const runB = await evalClient.startRun({ datasetId: ds.id, targetId: "echo-target" });
    const runBEvents: EvalEvent[] = [];
    for await (const ev of evalClient.streamRun(runB.id)) {
      runBEvents.push(ev);
    }
    expect(runBEvents.at(-1)?.type).toBe("run_done");

    const controller = new AbortController();
    const allRuns = await evalClient.listRuns(undefined, controller.signal);
    expect(allRuns.map((r) => r.id)).toEqual(expect.arrayContaining([runA.id, runB.id]));

    const cmp = await trpc.eval.compareRuns.query({
      baselineRunId: runA.id,
      candidateRunId: runB.id,
      scoreDeltaThreshold: 0.1,
    });
    expect(cmp.baselineRunId).toBe(runA.id);
    expect(cmp.candidateRunId).toBe(runB.id);

    const deletedRun = await trpc.eval.deleteRun.mutate({ runId: runB.id });
    expect(deletedRun).toEqual({ deleted: true });
    await expect(evalClient.getRun(runB.id)).rejects.toMatchObject({
      data: { code: "NOT_FOUND", httpStatus: 404 },
    });
  });

  it("streams cold persisted completed, failed, cancelled, and non-terminal runs cleanly", async () => {
    const metrics = makeSampleMetrics();
    const sampleCaseResult = makeSampleCaseResult();
    const baseConfig = { concurrency: 2, passThreshold: 0.7, caseTimeoutMs: 5_000 };

    const store = memoryEvalStore({
      datasets: [
        {
          id: "ds-cold",
          name: "Cold Dataset",
          revision: 1,
          createdAt: ISO_NOW,
          updatedAt: ISO_NOW,
        },
      ],
      runs: [
        {
          id: "run-cold-completed",
          datasetId: "ds-cold",
          datasetRevision: 1,
          targetId: "t-1",
          scorerIds: [],
          status: "completed",
          config: baseConfig,
          metrics,
          createdAt: ISO_NOW,
          startedAt: ISO_NOW,
          completedAt: ISO_NOW,
        },
        {
          id: "run-cold-failed",
          datasetId: "ds-cold",
          datasetRevision: 1,
          targetId: "t-1",
          scorerIds: [],
          status: "failed",
          config: baseConfig,
          error: "Synthetic failure",
          createdAt: ISO_NOW,
        },
        {
          id: "run-cold-cancelled",
          datasetId: "ds-cold",
          datasetRevision: 1,
          targetId: "t-1",
          scorerIds: [],
          status: "cancelled",
          config: baseConfig,
          createdAt: ISO_NOW,
        },
        {
          id: "run-cold-running",
          datasetId: "ds-cold",
          datasetRevision: 1,
          targetId: "t-1",
          scorerIds: [],
          status: "running",
          config: baseConfig,
          createdAt: ISO_NOW,
        },
      ],
      caseResults: [{ ...sampleCaseResult, runId: "run-cold-completed" }],
    });

    const engine = createEvalEngine({ store });
    const appRouter = createPelenRouter({ eval: createEvalTrpcRouter({ engine }) });
    const handler = createPelenFetchHandler({ router: appRouter, endpoint: "/api/trpc" });
    const trpc = createPelenClient<typeof appRouter>({
      url: "http://local/api/trpc",
      fetch: (input, init) => handler(new Request(input, init)),
    });
    const evalClient = trpcEvalClient(trpc.eval);

    // 1. Cold completed run synthesizes start -> case_result -> run_summary -> run_done
    const completedEvents: EvalEvent[] = [];
    for await (const ev of evalClient.streamRun("run-cold-completed")) {
      completedEvents.push(ev);
    }
    expect(completedEvents.map((e) => e.type)).toEqual([
      "eval_run_start",
      "case_result",
      "run_summary",
      "run_done",
    ]);

    // 2. Cold failed run synthesizes start -> run_error
    const failedEvents: EvalEvent[] = [];
    for await (const ev of evalClient.streamRun("run-cold-failed")) {
      failedEvents.push(ev);
    }
    expect(failedEvents.map((e) => e.type)).toEqual(["eval_run_start", "run_error"]);
    expect(failedEvents[1]).toMatchObject({ type: "run_error", message: "Synthetic failure" });

    // 3. Cold cancelled run synthesizes start -> run_aborted
    const cancelledEvents: EvalEvent[] = [];
    for await (const ev of evalClient.streamRun("run-cold-cancelled")) {
      cancelledEvents.push(ev);
    }
    expect(cancelledEvents.map((e) => e.type)).toEqual(["eval_run_start", "run_aborted"]);

    // 4. Cold non-terminal run fails fast with stream_unavailable
    const unavailableEvents: EvalEvent[] = [];
    for await (const ev of evalClient.streamRun("run-cold-running")) {
      unavailableEvents.push(ev);
    }
    expect(unavailableEvents).toEqual([
      {
        type: "run_error",
        runId: "run-cold-running",
        code: "stream_unavailable",
        message: "Live stream is unavailable for this evaluation run.",
        retryable: false,
      },
    ]);

    // 5. Nonexistent run throws NOT_FOUND
    const consumeMissing = async () => {
      const seen: EvalEvent[] = [];
      for await (const ev of evalClient.streamRun("missing-run")) {
        seen.push(ev);
      }
      return seen;
    };
    await expect(consumeMissing()).rejects.toMatchObject({
      data: { code: "NOT_FOUND", httpStatus: 404 },
    });

    // 6. Pre-aborted signal returns immediately with zero events
    const preAborted = new AbortController();
    preAborted.abort();
    const abortedEvents: EvalEvent[] = [];
    for await (const ev of evalClient.streamRun("run-cold-completed", preAborted.signal)) {
      abortedEvents.push(ev);
    }
    expect(abortedEvents).toEqual([]);
  });

  it("handles trpcEvalClient stream abort errors, non-abort errors, and malformed streamed payloads cleanly", async () => {
    const baseMock = {
      listDatasets: { query: async () => [] },
      getDataset: { query: async () => { throw new Error("unused"); } },
      createDataset: { mutate: async () => { throw new Error("unused"); } },
      deleteDataset: { mutate: async () => ({ deleted: true }) },
      listCases: { query: async () => [] },
      upsertCases: { mutate: async () => [] },
      deleteCase: { mutate: async () => ({ deleted: true }) },
      importJsonl: { mutate: async () => { throw new Error("unused"); } },
      exportJsonl: { query: async () => "" },
      ingest: { mutate: async () => { throw new Error("unused"); } },
      listScorers: { query: async () => [] },
      saveScorer: { mutate: async () => { throw new Error("unused"); } },
      deleteScorer: { mutate: async () => ({ deleted: true }) },
      previewScorer: { mutate: async () => { throw new Error("unused"); } },
      getScorerSource: { query: async () => { throw new Error("unused"); } },
      listTargets: { query: async () => [] },
      listRuns: { query: async () => [] },
      getRun: { query: async () => { throw new Error("unused"); } },
      startRun: { mutate: async () => { throw new Error("unused"); } },
      cancelRun: { mutate: async () => { throw new Error("unused"); } },
      compareRuns: { query: async () => { throw new Error("unused"); } },
      pinBaseline: { mutate: async () => { throw new Error("unused"); } },
      listReviews: { query: async () => [] },
      submitReview: { mutate: async () => { throw new Error("unused"); } },
      getConcordance: { query: async () => { throw new Error("unused"); } },
    };

    // AbortError thrown during query setup is swallowed cleanly
    const abortOnQuery = trpcEvalClient({
      ...baseMock,
      stream: {
        query: async () => {
          throw new DOMException("Aborted", "AbortError");
        },
      },
    });
    expect(abortOnQuery.listCustomScorers).toBeUndefined();
    const ev1: EvalEvent[] = [];
    for await (const e of abortOnQuery.streamRun("run-1")) {
      ev1.push(e);
    }
    expect(ev1).toEqual([]);

    // AbortError thrown mid-stream is swallowed cleanly
    const abortMidStream = trpcEvalClient({
      ...baseMock,
      stream: {
        query: async () =>
          (async function* () {
            yield { invalid: true } as unknown as EvalEvent;
            yield {
              type: "run_aborted",
              runId: "run-1",
              completedAt: ISO_NOW,
            };
            throw new DOMException("Aborted", "AbortError");
          })(),
      },
    });
    const ev2: EvalEvent[] = [];
    for await (const e of abortMidStream.streamRun("run-1")) {
      ev2.push(e);
    }
    expect(ev2).toHaveLength(1);
    expect(ev2[0]?.type).toBe("run_aborted");

    // Non-abort error thrown mid-stream is rethrown
    const errorMidStream = trpcEvalClient({
      ...baseMock,
      stream: {
        query: async () =>
          (async function* () {
            yield {
              type: "eval_run_start",
              runId: "run-1",
              datasetId: "ds-1",
              datasetRevision: 1,
              totalCases: 1,
              startedAt: ISO_NOW,
            };
            throw new Error("Stream disconnected");
          })(),
      },
    });
    const receivedBeforeError: EvalEvent[] = [];
    await expect(async () => {
      for await (const e of errorMidStream.streamRun("run-1")) {
        receivedBeforeError.push(e);
      }
    }).rejects.toThrow("Stream disconnected");
    expect(receivedBeforeError).toHaveLength(1);
  });

  it("maps synchronous subscribeRun errors via mapEvalError without leaking abort listeners", async () => {
    const store = memoryEvalStore({
      datasets: [
        {
          id: "ds-sub-err",
          name: "Sub Error Dataset",
          revision: 1,
          createdAt: ISO_NOW,
          updatedAt: ISO_NOW,
        },
      ],
      runs: [
        {
          id: "run-sub-err",
          datasetId: "ds-sub-err",
          datasetRevision: 1,
          targetId: "t-1",
          scorerIds: [],
          status: "running",
          config: { concurrency: 1, passThreshold: 0.7, caseTimeoutMs: 5_000 },
          createdAt: ISO_NOW,
        },
      ],
    });
    const baseEngine = createEvalEngine({ store });

    let nextSubscribeError: Error = new EvalEngineError({
      code: "rate_limited",
      status: 429,
      message: "Too many stream subscribers.",
      retryable: true,
    });
    const wrappedEngine: EvalEngine = {
      ...baseEngine,
      subscribeRun() {
        throw nextSubscribeError;
      },
    };

    const evalRouter = createEvalTrpcRouter({ engine: wrappedEngine });

    // 1. Direct caller with spied AbortSignal verifies mapEvalError + zero leaked abort listeners
    const controller = new AbortController();
    const addedHandlers: EventListenerOrEventListenerObject[] = [];
    const removedHandlers: EventListenerOrEventListenerObject[] = [];
    const addSpy = vi
      .spyOn(controller.signal, "addEventListener")
      .mockImplementation((type, listener, options) => {
        if (type === "abort" && listener !== null) {
          addedHandlers.push(listener);
        }
        return AbortSignal.prototype.addEventListener.call(
          controller.signal,
          type,
          listener,
          options,
        );
      });
    const removeSpy = vi
      .spyOn(controller.signal, "removeEventListener")
      .mockImplementation((type, listener, options) => {
        if (type === "abort" && listener !== null) {
          removedHandlers.push(listener);
        }
        return AbortSignal.prototype.removeEventListener.call(
          controller.signal,
          type,
          listener,
          options,
        );
      });

    try {
      const caller = evalRouter.createCaller({}, { signal: controller.signal });
      const streamIter = await caller.stream({ runId: "run-sub-err" });
      const seenFirst: EvalEvent[] = [];

      await expect(async () => {
        for await (const ev of streamIter) {
          seenFirst.push(ev);
        }
      }).rejects.toMatchObject({
        code: "TOO_MANY_REQUESTS",
        message: "Too many stream subscribers.",
      });

      expect(seenFirst).toEqual([]);
      expect(addedHandlers).toHaveLength(1);
      expect(removedHandlers).toEqual(addedHandlers);

      // 2. Raw secret-bearing synchronous throw sanitizes to INTERNAL_SERVER_ERROR without leaking listeners
      const secret = "sk-live-SUBSCRIBE-SECRET-999";
      nextSubscribeError = new Error(`subscribe failed with token ${secret}`);
      const streamIter2 = await caller.stream({ runId: "run-sub-err" });
      const seenSecond: EvalEvent[] = [];

      let caught: unknown;
      try {
        for await (const ev of streamIter2) {
          seenSecond.push(ev);
        }
      } catch (err) {
        caught = err;
      }
      expect(seenSecond).toEqual([]);
      expect(caught).toBeInstanceOf(TRPCError);
      expect(caught).toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
        message: "Internal server error.",
      });
      expect((caught as Error).message).not.toContain(secret);
      expect(addedHandlers).toHaveLength(2);
      expect(removedHandlers).toEqual(addedHandlers);
    } finally {
      addSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });

  it("forwards modality and search filters through tRPC eval.listCases (F1)", async () => {
    const engine = createEvalEngine({ store: memoryEvalStore() });
    const ds = await engine.createDataset({ name: "RPC Filter Suite" });
    await engine.upsertCases(ds.id, [
      {
        externalId: "case-text-jazz",
        input: { prompt: "Recommend classic modal jazz albums." },
        tags: ["music"],
      },
      {
        externalId: "case-img-sunset",
        input: {
          prompt: "Render golden hour silhouette frame.",
          artifacts: [{ kind: "image", url: "https://cdn.example.com/sunset.png" }],
        },
        tags: ["visual"],
      },
      {
        externalId: "case-audio-lufs",
        input: {
          prompt: "Validate broadcast narration loudness.",
          artifacts: [{ kind: "audio", url: "https://cdn.example.com/narration.wav" }],
        },
        tags: ["audio"],
      },
    ]);

    const evalRouter = createEvalTrpcRouter({ engine });
    const caller = evalRouter.createCaller({});

    const imageOnly = await caller.listCases({ datasetId: ds.id, modality: "image" });
    expect(imageOnly.map((c) => c.externalId)).toEqual(["case-img-sunset"]);

    const searchMatch = await caller.listCases({ datasetId: ds.id, search: "modal jazz" });
    expect(searchMatch.map((c) => c.externalId)).toEqual(["case-text-jazz"]);

    const combined = await caller.listCases({
      datasetId: ds.id,
      modality: "audio",
      search: "narration",
    });
    expect(combined.map((c) => c.externalId)).toEqual(["case-audio-lufs"]);
  });
});

describe("custom scorers over tRPC", () => {
  const scorer = defineCustomScorer({
    name: "Limited",
    parameters: {
      limit: { type: "number", label: "Limit", default: 3, min: 1 },
      on: { type: "boolean", label: "On", default: true },
      note: { type: "string", label: "Note", default: "" },
      mode: { type: "enum", label: "Mode", default: "a", options: [{ value: "a", label: "A" }] },
      words: { type: "string_list", label: "Words", default: ["x"] },
    },
    rules: { ok: { label: "OK", required: true } },
    example: { outputJson: { tasks: [] } },
    grade: () => ({ checks: { ok: true } }),
  });
  const setup = () => {
    const engine = createEvalEngine({ scorerRegistry: createDefaultScorerRegistry({ customScorers: { limited: scorer } }) });
    const actions: string[] = [];
    const router = createPelenRouter({
      eval: createEvalTrpcRouter({ engine, authorize: (_ctx, action) => { actions.push(action); } }),
    });
    const handler = createPelenFetchHandler({ router, endpoint: "/api/trpc" });
    const trpc = createPelenClient<typeof router>({
      url: "http://local/api/trpc", fetch: (input, init) => handler(new Request(input, init)),
    });
    return { engine, actions, client: trpcEvalClient(trpc.eval) };
  };

  it("forwards listCustomScorers and matches the schema", async () => {
    const { client, actions } = setup();
    const listed = await client.listCustomScorers!();
    expect(actions).toEqual(["listCustomScorers"]);
    expect(listed.map((item) => EvalCustomScorerDescriptorSchema.parse(item))).toEqual(listed);
    expect(listed[0]?.parameters.map((p) => p.type)).toEqual(["number", "boolean", "string", "enum", "string_list"]);
  });

  it("reads a scorer source and reports an unknown key as NOT_FOUND", async () => {
    const { client, actions, engine } = setup();
    const source = await client.getScorerSource("latency_budget");
    expect(actions).toEqual(["getScorerSource"]);
    expect(EvalScorerSourceSchema.parse(source)).toEqual(await engine.getScorerSource("latency_budget"));
    await expect(client.getScorerSource("../limited")).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    await expect(client.getScorerSource("limited")).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });

  it("keeps dataset scorers and run versions in the schemas", () => {
    const at = "2027-01-01T00:00:00.000Z";
    const dataset = { id: "d", name: "D", revision: 1, scorerIds: ["latency"], createdAt: at, updatedAt: at };
    expect(EvalDatasetSchema.parse(dataset)).toEqual(dataset);
    const run = {
      id: "r", datasetId: "d", datasetRevision: 1, targetId: "t", scorerIds: ["latency"], scorerVersions: { latency: "a".repeat(64) },
      status: "completed", config: { concurrency: 1, passThreshold: 0.7, caseTimeoutMs: 1_000 }, createdAt: at,
    };
    expect(EvalRunSchema.parse(run)).toEqual(run);
    expect(EvalRunSchema.safeParse({ ...run, scorerVersions: { latency: "nope" } }).success).toBe(false);
  });

  it("reports the engine message for invalid parameters", async () => {
    const { client, engine } = setup();
    const spec: EvalScorerSpec = {
      id: "s", name: "S", kind: "custom", weight: 1, threshold: 1, hardFail: false, enabled: true,
      config: { customId: "limited", limit: 0 },
    };
    const direct = await engine.saveScorer(spec).catch((err: unknown) => err as Error);
    await expect(client.saveScorer(spec)).rejects.toMatchObject({
      message: (direct as Error).message, data: { code: "BAD_REQUEST" },
    });
  });

  it("preserves checks in EvalScorerResultSchema", () => {
    const checks = [{ rule: "ok", label: "OK", status: "skipped", weight: 1, required: false }];
    expect(EvalScorerResultSchema.parse({ ...makeSampleScorerResult(), checks }).checks).toEqual(checks);
  });
});
