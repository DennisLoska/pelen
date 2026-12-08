import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  Completion,
  CompletionRequest,
  Router,
  StandardSchemaV1,
  StructuredCompletion,
  StructuredRequest,
  ZodLikeSchema,
} from "../../src/ai/index.js";
import type {
  EvalCase,
  EvalCaseDraft,
  EvalCaseResult,
  EvalDataset,
  EvalHumanReview,
  EvalJsonArtifact,
  EvalRun,
  EvalScorerSpec,
  EvalTargetOutput,
} from "../../src/eval/index.js";
import {
  EvalEngineError,
  sanitizeEvalError,
  type EvalErrorCode,
} from "../../src/eval/server/errors.js";
import {
  createJsonlIngestionAdapter,
  createRecordMapperAdapter,
  type EvalIngestionItem,
} from "../../src/eval/server/ingestion.js";
import { fileEvalStore } from "../../src/eval/server/stores/file.js";
import { memoryEvalStore } from "../../src/eval/server/stores/memory.js";
import type { EvalStore } from "../../src/eval/server/stores/types.js";
import {
  createFunctionTarget,
  createHttpTarget,
  createPassthroughTarget,
  createRouterPromptTarget,
  createStructuredTarget,
  type EvalTargetContext,
} from "../../src/eval/server/targets.js";

function makeDataset(overrides: Partial<EvalDataset> = {}): EvalDataset {
  const now = "2026-12-07T12:00:00.000Z";
  return {
    id: "ds-music",
    name: "Music Assistant",
    description: "Music assistant prompt & guardrail cases",
    revision: 1,
    tags: ["music", "guardrails"],
    metadata: { owner: "eval-team" },
    baselineRunId: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeScorer(overrides: Partial<EvalScorerSpec> = {}): EvalScorerSpec {
  return {
    id: "scorer-exact",
    name: "Exact Match",
    description: "Checks exact text match",
    kind: "exact_match",
    weight: 1,
    threshold: 0.7,
    hardFail: false,
    enabled: true,
    config: { caseSensitive: false },
    createdAt: "2026-12-07T12:00:00.000Z",
    updatedAt: "2026-12-07T12:00:00.000Z",
    ...overrides,
  };
}

function makeRun(overrides: Partial<EvalRun> = {}): EvalRun {
  return {
    id: "run-1",
    datasetId: "ds-music",
    datasetRevision: 1,
    targetId: "music-v1",
    scorerIds: ["scorer-exact"],
    status: "queued",
    config: {
      concurrency: 4,
      passThreshold: 0.7,
      caseTimeoutMs: 10_000,
    },
    label: "baseline",
    metadata: { commit: "abc123" },
    createdAt: "2026-12-07T12:05:00.000Z",
    ...overrides,
  };
}

function makeCaseResult(overrides: Partial<EvalCaseResult> = {}): EvalCaseResult {
  return {
    runId: "run-1",
    caseId: "case-1",
    externalId: "ext-1",
    status: "passed",
    score: 0.95,
    hardFailed: false,
    output: {
      text: "Here is a chill jazz playlist.",
      latencyMs: 120,
      inputTokens: 100,
      outputTokens: 40,
      costUsd: 0.0002,
      provider: "openai",
      model: "gpt-4o-mini",
    },
    scorerResults: [
      {
        scorerId: "scorer-exact",
        scorerName: "Exact Match",
        kind: "exact_match",
        score: 0.95,
        passed: true,
        hardFail: false,
        reason: "Matched expected response",
        latencyMs: 2,
      },
    ],
    latencyMs: 122,
    completedAt: "2026-12-07T12:05:01.000Z",
    ...overrides,
  };
}

function makeReview(overrides: Partial<EvalHumanReview> = {}): EvalHumanReview {
  return {
    id: "rev-1",
    runId: "run-1",
    caseId: "case-1",
    reviewerId: "alice",
    verdict: "pass",
    score: 1,
    defectTags: [],
    notes: "Accurate recommendation",
    createdAt: "2026-12-07T12:10:00.000Z",
    ...overrides,
  };
}

function makeEvalCase(overrides: Partial<EvalCase> = {}): EvalCase {
  const now = "2026-12-07T12:00:00.000Z";
  return {
    id: "case-1",
    datasetId: "ds-music",
    externalId: "ext-1",
    input: {
      prompt: "Recommend 3 jazz tracks for late-night coding.",
    },
    expected: {
      requiredSubstrings: ["jazz"],
    },
    tags: ["music"],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeTargetContext(overrides: Partial<EvalTargetContext> = {}): EvalTargetContext {
  return {
    signal: new AbortController().signal,
    runId: "run-1",
    datasetId: "ds-music",
    caseId: "case-1",
    caseIndex: 0,
    ...overrides,
  };
}

async function listFilesRecursive(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listFilesRecursive(full)));
    } else {
      results.push(full);
    }
  }
  return results;
}

describe("pelen/eval/server errors & sanitization", () => {
  it("EvalEngineError preserves code, status, message, and retryable", () => {
    const code: EvalErrorCode = "rate_limited";
    const err = new EvalEngineError({
      code,
      status: 429,
      message: "Too many active evaluation runs.",
      retryable: true,
    });

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(EvalEngineError);
    expect(err.name).toBe("EvalEngineError");
    expect(err.code).toBe("rate_limited");
    expect(err.status).toBe(429);
    expect(err.message).toBe("Too many active evaluation runs.");
    expect(err.retryable).toBe(true);

    // Default retryable inference when omitted, plus cause forwarding.
    const rootCause = new Error("root");
    const rateLimitedDefault = new EvalEngineError({
      code: "rate_limited",
      status: 429,
      message: "Rate limited",
      cause: rootCause,
    });
    expect(rateLimitedDefault.retryable).toBe(true);
    expect(rateLimitedDefault.cause).toBe(rootCause);

    const timeoutDefault = new EvalEngineError({
      code: "timeout",
      status: 504,
      message: "Timed out",
    });
    expect(timeoutDefault.retryable).toBe(true);

    const notFoundDefault = new EvalEngineError({
      code: "not_found",
      status: 404,
      message: "Missing",
    });
    expect(notFoundDefault.retryable).toBe(false);
  });

  it("sanitizeEvalError returns EvalEngineError client-safe fields unchanged", () => {
    const err = new EvalEngineError({
      code: "payload_too_large",
      status: 413,
      message: "Dataset file exceeds maximum allowed size.",
      retryable: false,
    });

    expect(sanitizeEvalError(err)).toEqual({
      code: "payload_too_large",
      status: 413,
      message: "Dataset file exceeds maximum allowed size.",
      retryable: false,
    });
  });

  it("sanitizeEvalError masks unknown/provider errors containing secrets and stack traces", () => {
    const anthropicKey = "sk-ant-api03-SECRET_KEY_VALUE_123456";
    const bearerToken = "Authorization: Bearer sk-proj-9876543210abcdef";
    const stackPath = "/srv/secrets/internal-provider.ts:91";
    const leakyErr = new Error(
      `Upstream failure with ${anthropicKey} and ${bearerToken} at ${stackPath}`,
    );
    leakyErr.stack = `Error: boom\n    at callProvider (${stackPath})`;

    const sanitized = sanitizeEvalError(leakyErr);
    expect(sanitized).toEqual({
      code: "internal",
      status: 500,
      message: "Evaluation request failed.",
      retryable: false,
    });

    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain("sk-ant-");
    expect(serialized).not.toContain("Bearer");
    expect(serialized).not.toContain("sk-proj-");
    expect(serialized).not.toContain(stackPath);
  });

  it("sanitizeEvalError handles non-Error thrown values safely", () => {
    for (const thrown of [
      "raw string with sk-ant-secret-token",
      null,
      undefined,
      { status: 502, body: "Authorization: Bearer leaked-secret" },
    ]) {
      const sanitized = sanitizeEvalError(thrown);
      expect(sanitized).toEqual({
        code: "internal",
        status: 500,
        message: "Evaluation request failed.",
        retryable: false,
      });
      const serialized = JSON.stringify(sanitized);
      expect(serialized).not.toContain("sk-ant-");
      expect(serialized).not.toContain("Bearer");
    }
  });
});

function runStoreContractSuite(
  suiteName: string,
  createStore: () => Promise<{ store: EvalStore; cleanup?: () => Promise<void> }>,
) {
  describe(`EvalStore contract: ${suiteName}`, () => {
    let store: EvalStore;
    let cleanup: (() => Promise<void>) | undefined;

    afterEach(async () => {
      if (cleanup) {
        await cleanup();
        cleanup = undefined;
      }
    });

    async function init(): Promise<EvalStore> {
      const created = await createStore();
      store = created.store;
      cleanup = created.cleanup;
      return store;
    }

    it("supports dataset save, get, list, update, and cascading delete", async () => {
      await init();
      const ds = makeDataset({ id: "ds-1", name: "Dataset One", revision: 1 });
      const saved = await store.saveDataset(ds);
      expect(saved.id).toBe("ds-1");
      expect(saved.name).toBe("Dataset One");

      expect(await store.getDataset("ds-1")).toEqual(saved);
      expect(await store.getDataset("ds-missing")).toBeNull();

      const updated = await store.saveDataset({
        ...saved,
        name: "Dataset One Updated",
        revision: 2,
        updatedAt: "2026-12-07T13:00:00.000Z",
      });
      expect(updated.name).toBe("Dataset One Updated");
      expect(updated.revision).toBe(2);

      const second = await store.saveDataset(makeDataset({ id: "ds-2", name: "Dataset Two" }));
      const listed = await store.listDatasets();
      expect(listed.map((d) => d.id).sort()).toEqual(["ds-1", "ds-2"]);

      // Attach cases, run, case results, and human review to ds-1 to verify cascade delete.
      const [upsertedCase] = await store.upsertCases("ds-1", [
        { externalId: "ext-cascade", input: { prompt: "Cascade check" } },
      ]);
      expect(upsertedCase).toBeDefined();
      const run = await store.saveRun(makeRun({ id: "run-cascade", datasetId: "ds-1" }));
      await store.saveCaseResult(
        makeCaseResult({ runId: run.id, caseId: upsertedCase!.id, externalId: "ext-cascade" }),
      );
      await store.saveHumanReview(
        makeReview({ id: "rev-cascade", runId: run.id, caseId: upsertedCase!.id }),
      );

      await store.deleteDataset("ds-1");

      expect(await store.getDataset("ds-1")).toBeNull();
      expect(await store.listCases("ds-1")).toEqual([]);
      expect(await store.listRuns("ds-1")).toEqual([]);
      expect(await store.getRun(run.id)).toBeNull();
      expect(await store.listCaseResults(run.id)).toEqual([]);
      expect(await store.listHumanReviews(run.id)).toEqual([]);
      expect((await store.listDatasets()).map((d) => d.id)).toEqual([second.id]);
    });

    it("supports case upsert (by externalId, new id, existing id), filtering, and delete", async () => {
      await init();
      await store.saveDataset(makeDataset({ id: "ds-cases" }));

      const initialDrafts: EvalCaseDraft[] = [
        {
          externalId: "music-01",
          input: { prompt: "Play smooth jazz for late-night focus" },
          expected: { requiredSubstrings: ["jazz"] },
          tags: ["music", "mood"],
        },
        {
          externalId: "telos-img-01",
          input: {
            prompt: "Evaluate b-roll composition",
            artifacts: [
              {
                kind: "image",
                url: "/assets/broll-01.png",
                width: 1920,
                height: 1080,
                hasTextOverlay: false,
              },
            ],
          },
          tags: ["broll", "visual"],
        },
        {
          input: {
            prompt: "Evaluate narration loudness",
            artifacts: [
              {
                kind: "audio",
                url: "/assets/narration-01.wav",
                lufs: -16,
                truePeakDbfs: -1.5,
              },
            ],
          },
          tags: ["audio", "visual"],
        },
      ];

      const created = await store.upsertCases("ds-cases", initialDrafts);
      expect(created).toHaveLength(3);
      const [caseMusic, caseImage, caseAudio] = created;
      expect(caseMusic!.id).toBeTruthy();
      expect(caseImage!.id).toBeTruthy();
      expect(caseAudio!.id).toBeTruthy();
      expect(new Set(created.map((c) => c.id)).size).toBe(3);

      // Idempotent upsert by externalId preserves original id.
      const [updatedByExternal] = await store.upsertCases("ds-cases", [
        {
          externalId: "music-01",
          input: { prompt: "Play upbeat jazz for morning coding" },
          tags: ["music", "mood", "updated"],
        },
      ]);
      expect(updatedByExternal!.id).toBe(caseMusic!.id);
      expect(updatedByExternal!.input.prompt).toBe("Play upbeat jazz for morning coding");

      // Update existing case by id.
      const [updatedById] = await store.upsertCases("ds-cases", [
        {
          id: caseAudio!.id,
          input: caseAudio!.input,
          tags: ["audio", "visual", "checked"],
        },
      ]);
      expect(updatedById!.id).toBe(caseAudio!.id);
      expect(updatedById!.tags).toEqual(["audio", "visual", "checked"]);

      const allCases = await store.listCases("ds-cases");
      expect(allCases).toHaveLength(3);
      expect(await store.getCase("ds-cases", caseImage!.id)).toEqual(caseImage);
      expect(await store.getCase("ds-cases", "case-does-not-exist")).toBeNull();

      // Tag filtering
      const visualCases = await store.listCases("ds-cases", { tags: ["visual"] });
      expect(visualCases.map((c) => c.id).sort()).toEqual([caseAudio!.id, caseImage!.id].sort());

      // Modality filtering
      const imageCases = await store.listCases("ds-cases", { modality: "image" });
      expect(imageCases.map((c) => c.id)).toEqual([caseImage!.id]);
      const audioCases = await store.listCases("ds-cases", { modality: "audio" });
      expect(audioCases.map((c) => c.id)).toEqual([caseAudio!.id]);
      const textCases = await store.listCases("ds-cases", { modality: "text" });
      expect(textCases.map((c) => c.id)).toEqual([caseMusic!.id]);

      // Search filtering (case-insensitive)
      const searchCases = await store.listCases("ds-cases", { search: "JAZZ" });
      expect(searchCases.map((c) => c.id)).toEqual([caseMusic!.id]);

      // Delete case
      await store.deleteCase("ds-cases", caseImage!.id);
      expect(await store.getCase("ds-cases", caseImage!.id)).toBeNull();
      expect((await store.listCases("ds-cases")).map((c) => c.id).sort()).toEqual(
        [caseAudio!.id, caseMusic!.id].sort(),
      );
    });

    it("supports listCases with empty caseIds allowlist and limit", async () => {
      await init();
      await store.saveDataset(makeDataset({ id: "ds-filter" }));
      const created = await store.upsertCases("ds-filter", [
        { externalId: "f-1", input: { prompt: "Case 1" } },
        { externalId: "f-2", input: { prompt: "Case 2" } },
        { externalId: "f-3", input: { prompt: "Case 3" } },
      ]);

      expect(await store.listCases("ds-filter", { caseIds: [] })).toEqual([]);
      expect(await store.listCases("ds-filter", { caseIds: [created[1]!.id] })).toEqual([
        created[1],
      ]);
      expect(await store.listCases("ds-filter", { limit: 2 })).toHaveLength(2);
      expect(await store.listCases("ds-filter", { limit: 0 })).toEqual([]);
    });

    it("deduplicates upsertCases batch by id/externalId keeping the latest version", async () => {
      await init();
      await store.saveDataset(makeDataset({ id: "ds-dedup" }));

      const upserted = await store.upsertCases("ds-dedup", [
        { externalId: "ext-dup", input: { prompt: "First version" }, tags: ["v1"] },
        { id: "explicit-1", input: { prompt: "Explicit v1" }, tags: ["v1"] },
        { externalId: "ext-dup", input: { prompt: "Latest version" }, tags: ["v2"] },
        { id: "explicit-1", input: { prompt: "Explicit v2" }, tags: ["v2"] },
      ]);

      expect(upserted).toHaveLength(2);
      expect(upserted[0]?.externalId).toBe("ext-dup");
      expect(upserted[0]?.input.prompt).toBe("Latest version");
      expect(upserted[0]?.tags).toEqual(["v2"]);
      expect(upserted[1]?.id).toBe("explicit-1");
      expect(upserted[1]?.input.prompt).toBe("Explicit v2");
      expect(upserted[1]?.tags).toEqual(["v2"]);

      const persisted = await store.listCases("ds-dedup");
      expect(persisted).toEqual(upserted);
    });

    it("supports scorer save, get, list, update, and delete", async () => {
      await init();
      const s1 = await store.saveScorer(makeScorer({ id: "s-1", name: "Exact" }));
      const s2 = await store.saveScorer(
        makeScorer({ id: "s-2", name: "Guardrail", kind: "guardrail_compliance", hardFail: true }),
      );

      expect(await store.getScorer("s-1")).toEqual(s1);
      expect(await store.getScorer("s-missing")).toBeNull();
      expect((await store.listScorers()).map((s) => s.id).sort()).toEqual(["s-1", "s-2"]);

      const s1Updated = await store.saveScorer({ ...s1, threshold: 0.9 });
      expect((await store.getScorer("s-1"))?.threshold).toBe(0.9);
      expect(s1Updated.threshold).toBe(0.9);

      await store.deleteScorer("s-1");
      expect(await store.getScorer("s-1")).toBeNull();
      expect((await store.listScorers()).map((s) => s.id)).toEqual([s2.id]);
    });

    it("supports runs save, get, list filtered by datasetId, update, and delete", async () => {
      await init();
      await store.saveDataset(makeDataset({ id: "ds-a" }));
      await store.saveDataset(makeDataset({ id: "ds-b" }));

      const r1 = await store.saveRun(makeRun({ id: "run-a1", datasetId: "ds-a", status: "queued" }));
      const r2 = await store.saveRun(
        makeRun({ id: "run-b1", datasetId: "ds-b", status: "running" }),
      );

      expect(await store.getRun("run-a1")).toEqual(r1);
      expect(await store.getRun("run-missing")).toBeNull();
      expect((await store.listRuns()).map((r) => r.id).sort()).toEqual(["run-a1", "run-b1"]);
      expect((await store.listRuns("ds-a")).map((r) => r.id)).toEqual(["run-a1"]);
      expect((await store.listRuns("ds-b")).map((r) => r.id)).toEqual([r2.id]);

      const completed = await store.saveRun({
        ...r1,
        status: "completed",
        completedAt: "2026-12-07T12:06:00.000Z",
      });
      expect((await store.getRun("run-a1"))?.status).toBe("completed");
      expect(completed.status).toBe("completed");

      await store.saveCaseResult(makeCaseResult({ runId: "run-a1", caseId: "c-1" }));
      await store.saveHumanReview(makeReview({ id: "rev-a1", runId: "run-a1", caseId: "c-1" }));

      await store.deleteRun("run-a1");
      expect(await store.getRun("run-a1")).toBeNull();
      expect(await store.listCaseResults("run-a1")).toEqual([]);
      expect(await store.listHumanReviews("run-a1")).toEqual([]);
    });

    it("supports case results save and list per run", async () => {
      await init();
      await store.saveDataset(makeDataset({ id: "ds-res" }));
      await store.saveRun(makeRun({ id: "run-res-1", datasetId: "ds-res" }));
      await store.saveRun(makeRun({ id: "run-res-2", datasetId: "ds-res" }));

      const res1 = await store.saveCaseResult(
        makeCaseResult({ runId: "run-res-1", caseId: "case-1", score: 0.5, status: "failed" }),
      );
      const res2 = await store.saveCaseResult(
        makeCaseResult({ runId: "run-res-1", caseId: "case-2", score: 1.0, status: "passed" }),
      );
      await store.saveCaseResult(
        makeCaseResult({ runId: "run-res-2", caseId: "case-1", score: 0.8, status: "passed" }),
      );

      expect(res1.score).toBe(0.5);
      expect(res2.score).toBe(1.0);

      // Re-saving same (runId, caseId) replaces existing result without duplicating.
      await store.saveCaseResult(
        makeCaseResult({ runId: "run-res-1", caseId: "case-1", score: 0.9, status: "passed" }),
      );

      const run1Results = await store.listCaseResults("run-res-1");
      expect(run1Results).toHaveLength(2);
      expect(run1Results.find((r) => r.caseId === "case-1")?.score).toBe(0.9);
      expect((await store.listCaseResults("run-res-2")).map((r) => r.caseId)).toEqual(["case-1"]);
    });

    it("supports idempotent human reviews keyed by (runId, caseId, reviewerId)", async () => {
      await init();
      await store.saveDataset(makeDataset({ id: "ds-rev" }));
      await store.saveRun(makeRun({ id: "run-rev", datasetId: "ds-rev" }));

      await store.saveHumanReview(
        makeReview({
          id: "rev-alice-1",
          runId: "run-rev",
          caseId: "case-1",
          reviewerId: "alice",
          verdict: "fail",
          defectTags: ["hallucination"],
          notes: "Initial pass",
        }),
      );

      // Same (runId, caseId, reviewerId) updates in place rather than duplicating.
      await store.saveHumanReview(
        makeReview({
          id: "rev-alice-2",
          runId: "run-rev",
          caseId: "case-1",
          reviewerId: "alice",
          verdict: "pass",
          defectTags: [],
          notes: "Re-evaluated after checking source",
          updatedAt: "2026-12-07T12:15:00.000Z",
        }),
      );

      // Different reviewerId adds a distinct review record.
      await store.saveHumanReview(
        makeReview({
          id: "rev-bob-1",
          runId: "run-rev",
          caseId: "case-1",
          reviewerId: "bob",
          verdict: "fail",
          defectTags: ["tone"],
        }),
      );

      const reviews = await store.listHumanReviews("run-rev");
      expect(reviews).toHaveLength(2);
      const alice = reviews.find((r) => r.reviewerId === "alice");
      const bob = reviews.find((r) => r.reviewerId === "bob");
      expect(alice?.verdict).toBe("pass");
      expect(alice?.notes).toBe("Re-evaluated after checking source");
      expect(bob?.verdict).toBe("fail");
      expect(bob?.defectTags).toEqual(["tone"]);
    });
  });
}

runStoreContractSuite("memoryEvalStore", async () => ({
  store: memoryEvalStore(),
}));

runStoreContractSuite("fileEvalStore", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pelen-eval-store-contract-"));
  return {
    store: fileEvalStore({ dir }),
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
});

describe("memoryEvalStore defensive cloning & seeding", () => {
  it("defensively clones inputs and returned objects so mutations cannot corrupt stored state", async () => {
    const store = memoryEvalStore();
    const datasetInput = makeDataset({
      id: "ds-clone",
      tags: ["original"],
      metadata: { nested: { flag: true } },
    });

    const saved = await store.saveDataset(datasetInput);
    // Mutate input and returned objects.
    (datasetInput.metadata as { nested: { flag: boolean } }).nested.flag = false;
    (saved.metadata as { nested: { flag: boolean } }).nested.flag = false;
    saved.name = "Corrupted Name";

    const fetched = await store.getDataset("ds-clone");
    expect(fetched?.name).toBe("Music Assistant");
    expect(fetched?.metadata).toEqual({ nested: { flag: true } });

    const [upserted] = await store.upsertCases("ds-clone", [
      {
        externalId: "ext-clone",
        input: { prompt: "Original prompt", variables: { mood: "calm" } },
      },
    ]);
    upserted!.input.prompt = "Mutated prompt";
    (upserted!.input.variables as { mood: string }).mood = "angry";

    const reloaded = await store.getCase("ds-clone", upserted!.id);
    expect(reloaded?.input.prompt).toBe("Original prompt");
    expect(reloaded?.input.variables).toEqual({ mood: "calm" });
  });

  it("supports initial seed data via memoryEvalStore(seed)", async () => {
    const ds = makeDataset({ id: "ds-seeded" });
    const c = makeEvalCase({ id: "case-seeded", datasetId: "ds-seeded" });
    const scorer = makeScorer({ id: "scorer-seeded" });
    const run = makeRun({ id: "run-seeded", datasetId: "ds-seeded" });
    const result = makeCaseResult({ runId: "run-seeded", caseId: "case-seeded" });
    const review = makeReview({ id: "rev-seeded", runId: "run-seeded", caseId: "case-seeded" });

    const store = memoryEvalStore({
      datasets: [ds],
      cases: [c],
      scorers: [scorer],
      runs: [run],
      caseResults: [result],
      humanReviews: [review],
    });

    expect((await store.getDataset("ds-seeded"))?.id).toBe("ds-seeded");
    expect((await store.listCases("ds-seeded")).map((item) => item.id)).toEqual(["case-seeded"]);
    expect((await store.getScorer("scorer-seeded"))?.id).toBe("scorer-seeded");
    expect((await store.getRun("run-seeded"))?.id).toBe("run-seeded");
    expect((await store.listCaseResults("run-seeded")).map((r) => r.caseId)).toEqual([
      "case-seeded",
    ]);
    expect((await store.listHumanReviews("run-seeded")).map((r) => r.id)).toEqual(["rev-seeded"]);
  });
});

describe("fileEvalStore layout, security, size limits, and atomicity", () => {
  const tempDirs: string[] = [];

  async function makeTempDir(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "pelen-eval-file-store-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  it("writes per-run results to runs/<runId>.results.json without embedding them in runs/<runId>.json", async () => {
    const dir = await makeTempDir();
    const store = fileEvalStore({ dir });

    await store.saveDataset(makeDataset({ id: "ds-layout" }));
    await store.saveRun(makeRun({ id: "run-layout", datasetId: "ds-layout" }));
    await store.saveCaseResult(
      makeCaseResult({ runId: "run-layout", caseId: "case-1", score: 0.88 }),
    );

    const resultsRaw = await readFile(join(dir, "runs", "run-layout.results.json"), "utf8");
    const parsedResults = JSON.parse(resultsRaw) as EvalCaseResult[];
    expect(Array.isArray(parsedResults)).toBe(true);
    expect(parsedResults).toHaveLength(1);
    expect(parsedResults[0]?.caseId).toBe("case-1");
    expect(parsedResults[0]?.score).toBe(0.88);

    const runRaw = await readFile(join(dir, "runs", "run-layout.json"), "utf8");
    const parsedRun = JSON.parse(runRaw) as Record<string, unknown>;
    expect(parsedRun.id).toBe("run-layout");
    expect(parsedRun.results).toBeUndefined();
  });

  it("rejects invalid IDs with EvalEngineError(400, bad_request)", async () => {
    const dir = await makeTempDir();
    const store = fileEvalStore({ dir });
    const invalidIds = ["../escape", "a/b", "", "a".repeat(129), "bad id", ".."];

    for (const badId of invalidIds) {
      await expect(store.getDataset(badId)).rejects.toMatchObject({
        name: "EvalEngineError",
        status: 400,
        code: "bad_request",
      });
      await expect(store.saveDataset(makeDataset({ id: badId }))).rejects.toBeInstanceOf(
        EvalEngineError,
      );
      await expect(store.getRun(badId)).rejects.toMatchObject({
        name: "EvalEngineError",
        status: 400,
        code: "bad_request",
      });
      await expect(store.listCaseResults(badId)).rejects.toMatchObject({
        name: "EvalEngineError",
        status: 400,
        code: "bad_request",
      });
    }
  });

  it("enforces maxBytesPerFile with EvalEngineError(413, payload_too_large)", async () => {
    const dir = await makeTempDir();
    const store = fileEvalStore({ dir, maxBytesPerFile: 512 });

    const oversized = makeDataset({
      id: "ds-big",
      description: "x".repeat(2_000),
    });

    let caught: unknown;
    try {
      await store.saveDataset(oversized);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(EvalEngineError);
    expect(caught).toMatchObject({
      status: 413,
      code: "payload_too_large",
    });
  });

  it("leaves zero .tmp files after writes and reloads state across fresh instances", async () => {
    const dir = await makeTempDir();
    const first = fileEvalStore({ dir });

    await first.saveDataset(makeDataset({ id: "ds-persist", name: "Persisted Dataset" }));
    const [savedCase] = await first.upsertCases("ds-persist", [
      { externalId: "ext-persist", input: { prompt: "Persisted prompt" }, tags: ["keep"] },
    ]);
    await first.saveScorer(makeScorer({ id: "scorer-persist", name: "Persisted Scorer" }));
    await first.saveRun(makeRun({ id: "run-persist", datasetId: "ds-persist" }));
    await first.saveCaseResult(
      makeCaseResult({ runId: "run-persist", caseId: savedCase!.id, score: 0.91 }),
    );
    await first.saveHumanReview(
      makeReview({
        id: "rev-persist",
        runId: "run-persist",
        caseId: savedCase!.id,
        reviewerId: "dennis",
        verdict: "pass",
      }),
    );

    const files = await listFilesRecursive(dir);
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((file) => file.endsWith(".tmp"))).toEqual([]);

    // Reload from a brand new store instance pointed at the same directory.
    const reloaded = fileEvalStore({ dir });
    expect((await reloaded.getDataset("ds-persist"))?.name).toBe("Persisted Dataset");
    expect((await reloaded.listCases("ds-persist")).map((c) => c.externalId)).toEqual([
      "ext-persist",
    ]);
    expect((await reloaded.getScorer("scorer-persist"))?.name).toBe("Persisted Scorer");
    expect((await reloaded.getRun("run-persist"))?.datasetId).toBe("ds-persist");
    expect((await reloaded.listCaseResults("run-persist"))[0]?.score).toBe(0.91);
    expect((await reloaded.listHumanReviews("run-persist"))[0]?.reviewerId).toBe("dennis");
  });

  it("serializes concurrent per-path writes without losing results or leaving .tmp files", async () => {
    const dir = await makeTempDir();
    const store = fileEvalStore({ dir });
    await store.saveDataset(makeDataset({ id: "ds-conc" }));
    await store.saveRun(makeRun({ id: "run-conc", datasetId: "ds-conc" }));

    await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        store.saveCaseResult(
          makeCaseResult({
            runId: "run-conc",
            caseId: `case-${idx + 1}`,
            score: (idx + 1) / 12,
          }),
        ),
      ),
    );

    const results = await store.listCaseResults("run-conc");
    expect(results).toHaveLength(12);
    expect(new Set(results.map((r) => r.caseId)).size).toBe(12);

    const files = await listFilesRecursive(dir);
    expect(files.filter((file) => file.endsWith(".tmp"))).toEqual([]);
  });

  it("validates dir/caseId options and handles empty-store reads, non-matching deletes, and skipped sidecar files", async () => {
    expect(() => fileEvalStore({ dir: "   " })).toThrow(EvalEngineError);

    const dir = await makeTempDir();
    const store = fileEvalStore({ dir });

    // Empty-store operations return empty collections/nulls cleanly.
    expect(await store.listDatasets()).toEqual([]);
    expect(await store.listRuns()).toEqual([]);
    expect(await store.listScorers()).toEqual([]);
    expect(await store.getScorer("missing")).toBeNull();
    expect(await store.getCase("ds-empty", "case-1")).toBeNull();
    expect(await store.listCaseResults("run-empty")).toEqual([]);
    expect(await store.listHumanReviews("run-empty")).toEqual([]);
    await expect(store.deleteCase("ds-empty", "case-1")).resolves.toBeUndefined();
    await expect(store.deleteScorer("missing")).resolves.toBeUndefined();
    await expect(store.deleteRun("run-empty")).resolves.toBeUndefined();
    await expect(store.deleteDataset("ds-empty")).resolves.toBeUndefined();

    // Invalid draft.id in upsertCases is rejected.
    await expect(
      store.upsertCases("ds-valid", [{ id: "../escape", input: { prompt: "bad" } }]),
    ).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "bad_request",
      status: 400,
    });

    // listDatasets skips .cases.json sidecars and non-matching deletes are no-ops.
    await store.saveDataset(makeDataset({ id: "ds-sidecar" }));
    await store.upsertCases("ds-sidecar", [{ id: "c-1", input: { prompt: "hello" } }]);
    expect((await store.listDatasets()).map((d) => d.id)).toEqual(["ds-sidecar"]);
    await store.deleteCase("ds-sidecar", "c-does-not-exist");
    expect((await store.listCases("ds-sidecar")).map((c) => c.id)).toEqual(["c-1"]);

    await store.saveScorer(makeScorer({ id: "s-keep" }));
    await store.deleteScorer("s-does-not-exist");
    expect((await store.listScorers()).map((s) => s.id)).toEqual(["s-keep"]);
  });
});

describe("pelen/eval/server targets", () => {
  it("createFunctionTarget executes async callback, captures latencyMs, and merges output", async () => {
    const target = createFunctionTarget({
      id: "fn-target",
      name: "Async Function Target",
      description: "Computes deterministic reply",
      modalities: ["text", "json"],
      execute: async (evalCase, ctx) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return {
          text: `Echo (${ctx.caseId}): ${evalCase.input.prompt ?? ""}`,
          json: { ok: true, index: ctx.caseIndex },
          metadata: { runId: ctx.runId },
        };
      },
    });

    expect(target.descriptor).toEqual({
      id: "fn-target",
      name: "Async Function Target",
      description: "Computes deterministic reply",
      modalities: ["text", "json"],
    });

    const output = await target.execute(makeEvalCase(), makeTargetContext({ caseIndex: 2 }));
    expect(output.text).toBe("Echo (case-1): Recommend 3 jazz tracks for late-night coding.");
    expect(output.json).toEqual({ ok: true, index: 2 });
    expect(output.metadata).toEqual({ runId: "run-1" });
    expect(typeof output.latencyMs).toBe("number");
    expect(output.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("createPassthroughTarget forwards input.variables.output or input.artifacts without invoking an LLM", async () => {
    const target = createPassthroughTarget({
      id: "passthrough",
      name: "Offline Captured Passthrough",
      modalities: ["image", "trace", "text"],
    });

    // Case 1: string variables.output + captured image artifact
    const caseWithStringOutput = makeEvalCase({
      input: {
        prompt: "Inspect captured B-roll frame",
        variables: { output: "Captured model caption" },
        artifacts: [
          {
            kind: "image",
            url: "/assets/frame-1.png",
            width: 1280,
            height: 720,
            hasTextOverlay: false,
          },
        ],
      },
    });

    const out1 = await target.execute(caseWithStringOutput, makeTargetContext());
    expect(out1.text).toBe("Captured model caption");
    expect(out1.artifacts).toHaveLength(1);
    expect(out1.artifacts?.[0]?.kind).toBe("image");
    expect(out1.latencyMs).toBeGreaterThanOrEqual(0);

    // Case 2: structured EvalTargetOutput in variables.output
    const caseWithObjectOutput = makeEvalCase({
      input: {
        variables: {
          output: {
            text: "Pre-recorded refusal",
            refused: true,
            latencyMs: 37,
            costUsd: 0.001,
          },
        },
      },
    });
    const out2 = await target.execute(caseWithObjectOutput, makeTargetContext());
    expect(out2.text).toBe("Pre-recorded refusal");
    expect(out2.refused).toBe(true);
    expect(out2.latencyMs).toBe(37);
    expect(out2.costUsd).toBe(0.001);

    // Case 3: artifacts only (captured execution trace)
    const caseWithTraceOnly = makeEvalCase({
      input: {
        artifacts: [
          {
            kind: "trace",
            spans: [{ id: "sp-1", name: "retrieve_tracks", kind: "retrieval", durationMs: 45 }],
            totalDurationMs: 45,
          },
        ],
      },
    });
    const out3 = await target.execute(caseWithTraceOnly, makeTargetContext());
    expect(out3.artifacts).toHaveLength(1);
    expect(out3.artifacts?.[0]?.kind).toBe("trace");
    expect(out3.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("createPassthroughTarget preserves domain JSON objects with colliding keys and sanitizes normalized outputs", async () => {
    const target = createPassthroughTarget({
      id: "passthrough-domain",
      name: "Domain JSON Passthrough",
    });

    // Domain JSON sharing a key name ("provider") with EvalTargetOutput must NOT be mangled.
    const domainCase = makeEvalCase({
      input: {
        variables: {
          output: { provider: "spotify", track: "Blue in Green" },
        },
      },
    });
    const domainOut = await target.execute(domainCase, makeTargetContext());
    expect(domainOut.json).toEqual({ provider: "spotify", track: "Blue in Green" });
    expect(domainOut.provider).toBeUndefined();

    // Empty object is also domain JSON, not an EvalTargetOutput envelope.
    const emptyObjOut = await target.execute(
      makeEvalCase({ input: { variables: { output: {} } } }),
      makeTargetContext(),
    );
    expect(emptyObjOut.json).toEqual({});

    // Pure EvalTargetOutput envelope drops negative metrics and invalid artifacts/toolCalls.
    const sanitizedOut = await target.execute(
      makeEvalCase({
        input: {
          variables: {
            output: {
              text: "ok",
              inputTokens: -5,
              outputTokens: -1,
              costUsd: -0.5,
              artifacts: [
                { kind: "image", url: "/valid.png" },
                { kind: "not_a_modality", url: "/bad.png" },
                "not-an-object",
              ],
              toolCalls: [{ name: "search", args: { q: "jazz" } }, { name: 123, args: {} }, null],
            },
          },
        },
      }),
      makeTargetContext(),
    );
    expect(sanitizedOut.text).toBe("ok");
    expect(sanitizedOut.inputTokens).toBeUndefined();
    expect(sanitizedOut.outputTokens).toBeUndefined();
    expect(sanitizedOut.costUsd).toBeUndefined();
    expect(sanitizedOut.artifacts).toEqual([{ kind: "image", url: "/valid.png" }]);
    expect(sanitizedOut.toolCalls).toEqual([{ name: "search", args: { q: "jazz" } }]);
  });

  it("rejects malformed kind-specific artifacts and malformed toolCalls when normalizing target output", async () => {
    const target = createPassthroughTarget({
      id: "passthrough-strict-validation",
      name: "Strict Artifact & ToolCall Validation",
    });

    const validArtifacts = [
      { kind: "text", text: "hello" },
      { kind: "image", url: "/img.png" },
      { kind: "audio", url: "/clip.wav" },
      { kind: "video", url: "/clip.mp4" },
      { kind: "transition", transitionKind: "crossfade" },
      { kind: "json", value: null },
      {
        kind: "trace",
        spans: [
          {
            id: "sp-1",
            name: "tool_exec",
            parentId: "root",
            kind: "tool",
            startMs: 0,
            durationMs: 12,
            status: "ok",
            attributes: { step: 1 },
          },
        ],
      },
    ];

    const malformedArtifacts = [
      { kind: "text" },
      { kind: "text", text: 42 },
      { kind: "image" },
      { kind: "image", url: 123 },
      { kind: "audio" },
      { kind: "video", url: null },
      { kind: "transition" },
      { kind: "transition", transitionKind: "" },
      { kind: "transition", transitionKind: 99 },
      { kind: "json" },
      { kind: "trace" },
      { kind: "trace", spans: "not-an-array" },
      { kind: "trace", spans: [null] },
      { kind: "trace", spans: [{ id: "", name: "missing-id" }] },
      { kind: "trace", spans: [{ id: "sp-bad", name: "" }] },
      { kind: "trace", spans: [{ id: "sp-bad", name: "bad-parent", parentId: 123 }] },
      { kind: "trace", spans: [{ id: "sp-bad", name: "bad-kind", kind: "unknown" }] },
      { kind: "trace", spans: [{ id: "sp-bad", name: "bad-start", startMs: -1 }] },
      { kind: "trace", spans: [{ id: "sp-bad", name: "bad-dur", durationMs: Number.NaN }] },
      { kind: "trace", spans: [{ id: "sp-bad", name: "bad-status", status: "pending" }] },
      { kind: "trace", spans: [{ id: "sp-bad", name: "bad-err", error: 123 }] },
      { kind: "trace", spans: [{ id: "sp-bad", name: "bad-attrs", attributes: [] }] },
    ];

    const validToolCalls = [
      { id: "tc-1", name: "lookup", args: { q: "jazz" }, ok: true },
      { name: "ping", args: null, durationMs: 0 },
      { name: "compute", args: [1, 2], ok: false, durationMs: 15.5 },
    ];

    const malformedToolCalls = [
      { name: "", args: {} },
      { name: 123, args: {} },
      { name: "bad-id", id: 42, args: {} },
      { name: "bad-ok", ok: "true", args: {} },
      { name: "neg-duration", durationMs: -1, args: {} },
      { name: "nan-duration", durationMs: Number.NaN, args: {} },
      { name: "inf-duration", durationMs: Number.POSITIVE_INFINITY, args: {} },
      { name: "str-duration", durationMs: "10", args: {} },
      null,
      "search",
    ];

    const out = await target.execute(
      makeEvalCase({
        input: {
          variables: {
            output: {
              text: "checked",
              artifacts: [...validArtifacts, ...malformedArtifacts],
              toolCalls: [...validToolCalls, ...malformedToolCalls],
            },
          },
        },
      }),
      makeTargetContext(),
    );

    expect(out.artifacts).toEqual(validArtifacts);
    expect(out.toolCalls).toEqual(validToolCalls);

    // When all artifacts/toolCalls are malformed, fallback artifacts are used and toolCalls is omitted.
    const fallbackOut = await target.execute(
      makeEvalCase({
        input: {
          artifacts: [{ kind: "text", text: "fallback-text" }],
          variables: {
            output: {
              text: "only-malformed",
              artifacts: [{ kind: "image" }, { kind: "json" }],
              toolCalls: [{ name: "", args: {} }],
            },
          },
        },
      }),
      makeTargetContext(),
    );
    expect(fallbackOut.artifacts).toEqual([{ kind: "text", text: "fallback-text" }]);
    expect(fallbackOut.toolCalls).toBeUndefined();

    // Empty arrays are preserved as empty arrays.
    const emptyArraysOut = await target.execute(
      makeEvalCase({
        input: {
          variables: {
            output: {
              text: "empty-arrays",
              artifacts: [],
              toolCalls: [],
            },
          },
        },
      }),
      makeTargetContext(),
    );
    expect(emptyArraysOut.artifacts).toEqual([]);
    expect(emptyArraysOut.toolCalls).toEqual([]);
  });

  it("createRouterPromptTarget invokes router.complete and maps text, usage, costUsd, and route metadata", async () => {
    const completeMock = vi.fn<(request: CompletionRequest) => Promise<Completion>>(async () => ({
      route: { provider: "openai", model: "gpt-4o-mini" },
      text: "1. Miles Davis - Blue in Green\n2. Bill Evans - Peace Piece\n3. Chet Baker - Almost Blue",
      toolCalls: [],
      finishReason: "stop",
      usage: {
        inputTokens: 1_000,
        outputTokens: 500,
        totalTokens: 1_500,
      },
    }));

    const router: Pick<Router, "complete"> = { complete: completeMock };
    const target = createRouterPromptTarget({
      id: "music-gpt4o-mini",
      name: "Music GPT-4o Mini",
      router,
      provider: "openai",
      model: "gpt-4o-mini",
      systemPrompt: "You are a concise music assistant.",
      temperature: 0.2,
      maxTokens: 256,
    });

    const controller = new AbortController();
    const output = await target.execute(
      makeEvalCase(),
      makeTargetContext({ signal: controller.signal }),
    );

    expect(completeMock).toHaveBeenCalledTimes(1);
    const req = completeMock.mock.calls[0]![0];
    expect(req.provider).toBe("openai");
    expect(req.model).toBe("gpt-4o-mini");
    expect(req.temperature).toBe(0.2);
    expect(req.maxTokens).toBe(256);
    expect(req.signal).toBe(controller.signal);
    expect(req.messages).toEqual([
      { role: "system", content: "You are a concise music assistant." },
      { role: "user", content: "Recommend 3 jazz tracks for late-night coding." },
    ]);

    expect(output.text).toContain("Miles Davis");
    expect(output.inputTokens).toBe(1_000);
    expect(output.outputTokens).toBe(500);
    expect(output.costUsd).toBeGreaterThan(0);
    expect(output.provider).toBe("openai");
    expect(output.model).toBe("gpt-4o-mini");
    expect(output.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("createRouterPromptTarget builds multi-turn input.messages, maps toolCalls/content_filter, and applies custom pricing", async () => {
    const completeMock = vi.fn<(request: CompletionRequest) => Promise<Completion>>(async () => ({
      route: { provider: "anthropic", model: "custom-model" },
      text: "Filtered response",
      toolCalls: [
        { id: "call-1", name: "search_tracks", arguments: '{"genre":"jazz"}' },
        { id: "call-2", name: "raw_call", arguments: "{invalid-json" },
      ],
      finishReason: "content_filter",
      usage: {
        inputTokens: 1_000_000,
        outputTokens: 500_000,
        cachedInputTokens: 200_000,
        totalTokens: 1_500_000,
      },
    }));

    const target = createRouterPromptTarget({
      id: "router-advanced",
      name: "Router Advanced",
      router: { complete: completeMock },
      systemPrompt: "Default system prompt",
      fallback: false,
      pricing: {
        "custom-model": {
          inputPerMillionUsd: 2,
          outputPerMillionUsd: 4,
          cachedInputPerMillionUsd: 0.5,
        },
      },
    });

    // Multi-turn messages without leading system message: prepends systemPrompt and appends prompt.
    const multiTurnCase = makeEvalCase({
      input: {
        prompt: "Final follow-up",
        messages: [
          { role: "user", content: "Find jazz" },
          { role: "assistant", content: "Calling search..." },
          { role: "tool", content: '{"hits":2}' },
        ],
      },
    });

    const out1 = await target.execute(multiTurnCase, makeTargetContext());
    expect(completeMock.mock.calls[0]![0].fallback).toBe(false);
    expect(completeMock.mock.calls[0]![0].messages).toEqual([
      { role: "system", content: "Default system prompt" },
      { role: "user", content: "Find jazz" },
      { role: "assistant", content: "Calling search..." },
      { role: "tool", toolCallId: "eval-tool", content: '{"hits":2}' },
      { role: "user", content: "Final follow-up" },
    ]);
    expect(out1.refused).toBe(true);
    expect(out1.toolCalls).toEqual([
      { id: "call-1", name: "search_tracks", args: { genre: "jazz" } },
      { id: "call-2", name: "raw_call", args: "{invalid-json" },
    ]);
    // 800k uncached * $2/M ($1.60) + 200k cached * $0.5/M ($0.10) + 500k output * $4/M ($2.00) = $3.70
    expect(out1.costUsd).toBeCloseTo(3.7, 6);

    // Leading system message in input.messages suppresses default systemPrompt; no prompt omits trailing user message.
    completeMock.mockResolvedValueOnce({
      route: { provider: "anthropic", model: "custom-model" },
      text: "Direct answer",
      toolCalls: [],
      finishReason: "stop",
    });
    const leadingSystemCase = makeEvalCase({
      input: {
        messages: [
          { role: "system", content: "Explicit system" },
          { role: "user", content: "Hello" },
        ],
      },
    });
    const out2 = await target.execute(leadingSystemCase, makeTargetContext());
    expect(completeMock.mock.calls[1]![0].messages).toEqual([
      { role: "system", content: "Explicit system" },
      { role: "user", content: "Hello" },
    ]);
    expect(out2.refused).toBeUndefined();
    expect(out2.toolCalls).toBeUndefined();
    expect(out2.inputTokens).toBeUndefined();
    expect(out2.outputTokens).toBeUndefined();
    expect(out2.costUsd).toBeUndefined();

    // Custom buildMessages override + empty prompt fallback on default target without systemPrompt.
    const minimalTarget = createRouterPromptTarget({
      id: "router-minimal",
      name: "Router Minimal",
      router: { complete: completeMock },
    });
    completeMock.mockResolvedValueOnce({
      route: { provider: "openai", model: "gpt-4o-mini" },
      text: "Empty input reply",
      toolCalls: [],
      finishReason: "stop",
    });
    await minimalTarget.execute(makeEvalCase({ input: {} }), makeTargetContext());
    expect(completeMock.mock.calls[2]![0].messages).toEqual([{ role: "user", content: "" }]);

    const customBuilderTarget = createRouterPromptTarget({
      id: "router-custom-builder",
      name: "Router Custom Builder",
      router: { complete: completeMock },
      buildMessages: (_c, ctx) => [{ role: "user", content: `case:${ctx.caseId}` }],
    });
    completeMock.mockResolvedValueOnce({
      route: { provider: "openai", model: "gpt-4o-mini" },
      text: "Custom reply",
      toolCalls: [],
      finishReason: "stop",
    });
    await customBuilderTarget.execute(makeEvalCase(), makeTargetContext({ caseId: "case-99" }));
    expect(completeMock.mock.calls[3]![0].messages).toEqual([{ role: "user", content: "case:case-99" }]);
  });

  it("createStructuredTarget invokes router.completeObject and emits EvalJsonArtifact, serialized text, and usage", async () => {
    interface IntentResult {
      intent: string;
      confidence: number;
    }

    const intentSchema: StandardSchemaV1<IntentResult> = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate(value: unknown) {
          if (
            typeof value === "object" &&
            value !== null &&
            typeof (value as { intent?: unknown }).intent === "string" &&
            typeof (value as { confidence?: unknown }).confidence === "number"
          ) {
            return { value: value as IntentResult };
          }
          return { issues: [{ message: "Expected { intent: string, confidence: number }" }] };
        },
      },
    };

    const completeObjectMock = vi.fn(
      async <T,>(request: StructuredRequest<T>): Promise<StructuredCompletion<T>> => {
        const raw = { intent: "play_playlist", confidence: 0.94 };
        const validated = await request.schema.validate(raw);
        return {
          value: validated,
          mode: "json_schema",
          completion: {
            route: { provider: "openai", model: "gpt-4o-mini" },
            text: JSON.stringify(validated),
            toolCalls: [],
            finishReason: "stop",
            usage: { inputTokens: 800, outputTokens: 120, totalTokens: 920 },
          },
        };
      },
    );

    const router: Pick<Router, "completeObject"> = {
      completeObject: completeObjectMock as Router["completeObject"],
    };

    const target = createStructuredTarget({
      id: "music-intent",
      name: "Music Intent Classifier",
      router,
      provider: "openai",
      model: "gpt-4o-mini",
      systemPrompt: "Classify the user's music request intent as JSON.",
      schemaName: "IntentResult",
      jsonSchema: {
        type: "object",
        required: ["intent", "confidence"],
        properties: {
          intent: { type: "string" },
          confidence: { type: "number" },
        },
      },
      schema: intentSchema,
    });

    const output = await target.execute(
      makeEvalCase({ input: { prompt: "Play my focus jazz playlist" } }),
      makeTargetContext(),
    );

    expect(completeObjectMock).toHaveBeenCalledTimes(1);
    const req = completeObjectMock.mock.calls[0]![0];
    expect(req.provider).toBe("openai");
    expect(req.model).toBe("gpt-4o-mini");
    expect(req.schema.name).toBe("IntentResult");
    // Ensure invalid input is rejected by the bridged StandardSchemaV1 validator.
    await expect(Promise.resolve().then(() => req.schema.validate({ bad: true }))).rejects.toThrow();

    expect(output.json).toEqual({ intent: "play_playlist", confidence: 0.94 });
    expect(output.text).toBe(JSON.stringify({ intent: "play_playlist", confidence: 0.94 }));
    const jsonArtifact = output.artifacts?.find(
      (artifact): artifact is EvalJsonArtifact => artifact.kind === "json",
    );
    expect(jsonArtifact).toBeDefined();
    expect(jsonArtifact?.value).toEqual({ intent: "play_playlist", confidence: 0.94 });
    expect(output.inputTokens).toBe(800);
    expect(output.outputTokens).toBe(120);
    expect(output.costUsd).toBeGreaterThan(0);
    expect(output.provider).toBe("openai");
    expect(output.model).toBe("gpt-4o-mini");
    expect(output.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it("createStructuredTarget treats StandardSchemaV1 { issues: [] } as a validation failure", async () => {
    const emptyIssuesSchema: StandardSchemaV1<{ ok: boolean }> = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate() {
          return { issues: [] };
        },
      },
    };

    const completeObjectMock = vi.fn(
      async <T,>(request: StructuredRequest<T>): Promise<StructuredCompletion<T>> => {
        const validated = await request.schema.validate({ ok: false });
        return {
          value: validated,
          mode: "json_schema",
          completion: {
            route: { provider: "openai", model: "gpt-4o-mini" },
            text: JSON.stringify(validated),
            toolCalls: [],
            finishReason: "stop",
          },
        };
      },
    );

    const target = createStructuredTarget({
      id: "empty-issues-target",
      name: "Empty Issues Target",
      router: { completeObject: completeObjectMock as Router["completeObject"] },
      schemaName: "StrictResult",
      jsonSchema: { type: "object" },
      schema: emptyIssuesSchema,
    });

    await expect(target.execute(makeEvalCase(), makeTargetContext())).rejects.toThrow(
      /Schema validation failed for "StrictResult"/,
    );
  });

  it("createStructuredTarget supports ZodLikeSchema, validator functions, undefined schema, and rejects invalid outputs", async () => {
    const makeRouterWithPayload = (rawPayload: unknown) => {
      const completeObjectMock = vi.fn(
        async <T,>(request: StructuredRequest<T>): Promise<StructuredCompletion<T>> => {
          const validated = await request.schema.validate(rawPayload);
          return {
            value: validated,
            mode: "json_schema",
            completion: {
              route: { provider: "openai", model: "gpt-4o-mini" },
              text: JSON.stringify(validated),
              toolCalls: [],
              finishReason: "stop",
            },
          };
        },
      );
      return {
        completeObjectMock,
        router: { completeObject: completeObjectMock as Router["completeObject"] },
      };
    };

    // 1. ZodLikeSchema success and failure
    const zodLike: ZodLikeSchema<{ tag: string }> = {
      safeParse(input: unknown) {
        if (
          typeof input === "object" &&
          input !== null &&
          typeof (input as { tag?: unknown }).tag === "string"
        ) {
          return { success: true, data: { tag: (input as { tag: string }).tag } };
        }
        return { success: false, error: new Error("Invalid tag") };
      },
    };

    const zodOk = makeRouterWithPayload({ tag: "jazz" });
    const zodTargetOk = createStructuredTarget({
      id: "struct-zod-ok",
      name: "Zod OK",
      router: zodOk.router,
      schemaName: "TagSchema",
      jsonSchema: { type: "object" },
      schema: zodLike,
      modes: ["json_schema"],
      temperature: 0,
      maxTokens: 64,
      fallback: false,
      buildMessages: () => [{ role: "user", content: "classify" }],
    });
    const outZod = await zodTargetOk.execute(makeEvalCase(), makeTargetContext());
    expect(outZod.json).toEqual({ tag: "jazz" });
    expect(zodOk.completeObjectMock.mock.calls[0]![0].modes).toEqual(["json_schema"]);
    expect(zodOk.completeObjectMock.mock.calls[0]![0].temperature).toBe(0);
    expect(zodOk.completeObjectMock.mock.calls[0]![0].maxTokens).toBe(64);
    expect(zodOk.completeObjectMock.mock.calls[0]![0].fallback).toBe(false);

    const zodBad = makeRouterWithPayload({ tag: 123 });
    const zodTargetBad = createStructuredTarget({
      id: "struct-zod-bad",
      name: "Zod Bad",
      router: zodBad.router,
      schemaName: "TagSchema",
      jsonSchema: { type: "object" },
      schema: zodLike,
    });
    await expect(zodTargetBad.execute(makeEvalCase(), makeTargetContext())).rejects.toThrow(
      /Schema validation failed for "TagSchema"/,
    );

    // 2. Validator function success and failure
    const fnValidator = (value: unknown): { score: number } => {
      if (
        typeof value === "object" &&
        value !== null &&
        typeof (value as { score?: unknown }).score === "number"
      ) {
        return { score: (value as { score: number }).score };
      }
      throw new Error("Expected numeric score");
    };

    const fnOk = makeRouterWithPayload({ score: 0.9 });
    const fnTargetOk = createStructuredTarget({
      id: "struct-fn-ok",
      name: "Fn OK",
      router: fnOk.router,
      schemaName: "ScoreSchema",
      jsonSchema: { type: "object" },
      schema: fnValidator,
    });
    const outFn = await fnTargetOk.execute(makeEvalCase(), makeTargetContext());
    expect(outFn.json).toEqual({ score: 0.9 });

    const fnBad = makeRouterWithPayload({ score: "high" });
    const fnTargetBad = createStructuredTarget({
      id: "struct-fn-bad",
      name: "Fn Bad",
      router: fnBad.router,
      schemaName: "ScoreSchema",
      jsonSchema: { type: "object" },
      schema: fnValidator,
    });
    await expect(fnTargetBad.execute(makeEvalCase(), makeTargetContext())).rejects.toThrow(
      /Expected numeric score/,
    );

    // 3. No schema provided passes value through directly
    const noSchema = makeRouterWithPayload({ raw: true });
    const noSchemaTarget = createStructuredTarget({
      id: "struct-none",
      name: "No Schema",
      router: noSchema.router,
      schemaName: "RawSchema",
      jsonSchema: { type: "object" },
    });
    const outNone = await noSchemaTarget.execute(makeEvalCase(), makeTargetContext());
    expect(outNone.json).toEqual({ raw: true });
  });

  it("createPassthroughTarget handles primitive outputs, empty cases, and full envelope metadata", async () => {
    const target = createPassthroughTarget({
      id: "passthrough-misc",
      name: "Passthrough Misc",
      metadata: { source: "offline" },
    });
    expect(target.descriptor.metadata).toEqual({ source: "offline" });

    // Non-string primitive variables.output -> json
    const numOut = await target.execute(
      makeEvalCase({
        input: {
          variables: { output: 42 },
          artifacts: [{ kind: "text", text: "note" }],
        },
      }),
      makeTargetContext(),
    );
    expect(numOut.json).toBe(42);
    expect(numOut.artifacts).toEqual([{ kind: "text", text: "note" }]);

    // Empty case with neither output nor artifacts
    const emptyOut = await target.execute(makeEvalCase({ input: {} }), makeTargetContext());
    expect(emptyOut.text).toBeUndefined();
    expect(emptyOut.json).toBeUndefined();
    expect(emptyOut.artifacts).toBeUndefined();
    expect(emptyOut.latencyMs).toBeGreaterThanOrEqual(0);

    // Envelope with provider, model, metadata, json, and non-array artifacts/toolCalls
    const fullOut = await target.execute(
      makeEvalCase({
        input: {
          artifacts: [{ kind: "text", text: "kept-fallback" }],
          variables: {
            output: {
              text: "hello",
              json: { nested: true },
              provider: "openai",
              model: "gpt-4o-mini",
              metadata: { traceId: "t-1" },
              artifacts: "not-an-array",
              toolCalls: "not-an-array",
            },
          },
        },
      }),
      makeTargetContext(),
    );
    expect(fullOut.json).toEqual({ nested: true });
    expect(fullOut.provider).toBe("openai");
    expect(fullOut.model).toBe("gpt-4o-mini");
    expect(fullOut.metadata).toEqual({ traceId: "t-1" });
    expect(fullOut.artifacts).toEqual([{ kind: "text", text: "kept-fallback" }]);
    expect(fullOut.toolCalls).toBeUndefined();
  });

  it("createHttpTarget sends POST JSON, parses EvalTargetOutput, enforces abort/timeout, and sanitizes non-2xx errors", async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>(async () => {
      const payload: Partial<EvalTargetOutput> = {
        text: "Remote service answer",
        json: { intent: "queue_track" },
        inputTokens: 250,
        outputTokens: 60,
        costUsd: 0.0005,
        provider: "remote",
        model: "music-v2",
      };
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const target = createHttpTarget({
      id: "http-target",
      name: "Remote Music Target",
      url: "https://eval-target.example.com/v1/run",
      headers: { "x-eval-client": "pelen" },
      timeoutMs: 1_000,
      fetch: fetchMock,
    });

    const evalCase = makeEvalCase();
    const out = await target.execute(evalCase, makeTargetContext());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0]!;
    expect(String(calledUrl)).toBe("https://eval-target.example.com/v1/run");
    expect(calledInit?.method).toBe("POST");
    const headers = new Headers(calledInit?.headers);
    expect(headers.get("content-type")).toContain("application/json");
    expect(headers.get("x-eval-client")).toBe("pelen");
    expect(calledInit?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(calledInit?.body))).toMatchObject({
      caseId: evalCase.id,
      input: evalCase.input,
    });

    expect(out.text).toBe("Remote service answer");
    expect(out.json).toEqual({ intent: "queue_track" });
    expect(out.inputTokens).toBe(250);
    expect(out.outputTokens).toBe(60);
    expect(out.costUsd).toBe(0.0005);
    expect(out.latencyMs).toBeGreaterThanOrEqual(0);

    // Non-2xx response throws sanitized EvalEngineError without leaking raw upstream body.
    const secretBody = "Upstream crash: Authorization: Bearer sk-ant-SECRET-UPSTREAM-TOKEN";
    const failingTarget = createHttpTarget({
      id: "http-fail",
      name: "Failing Remote Target",
      url: "https://eval-target.example.com/v1/fail",
      fetch: vi.fn<typeof globalThis.fetch>(
        async () => new Response(secretBody, { status: 502, statusText: "Bad Gateway" }),
      ),
    });

    let caughtError: unknown;
    try {
      await failingTarget.execute(evalCase, makeTargetContext());
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeInstanceOf(EvalEngineError);
    const engineErr = caughtError as EvalEngineError;
    expect(engineErr.message).not.toContain("sk-ant-");
    expect(engineErr.message).not.toContain("Bearer");
    expect(engineErr.message).not.toContain("SECRET-UPSTREAM-TOKEN");

    // Timeout enforcement via AbortSignal.
    const slowTarget = createHttpTarget({
      id: "http-timeout",
      name: "Slow Remote Target",
      url: "https://eval-target.example.com/v1/slow",
      timeoutMs: 30,
      fetch: vi.fn<typeof globalThis.fetch>((_url, init) => {
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (signal?.aborted) {
            reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
            return;
          }
          signal?.addEventListener(
            "abort",
            () => reject(signal.reason ?? new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
      }),
    });

    let timeoutCaught: unknown;
    try {
      await slowTarget.execute(evalCase, makeTargetContext());
    } catch (err) {
      timeoutCaught = err;
    }

    expect(timeoutCaught).toBeInstanceOf(EvalEngineError);
    expect(["timeout", "cancelled"]).toContain((timeoutCaught as EvalEngineError).code);
  });

  it("createHttpTarget distinguishes timeout vs cancelled and normalizes status, JSON, and size errors", async () => {
    const evalCase = makeEvalCase();

    const makeHangingFetch = () =>
      vi.fn<typeof globalThis.fetch>((_url, init) => {
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (signal?.aborted) {
            reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
            return;
          }
          signal?.addEventListener(
            "abort",
            () => reject(signal.reason ?? new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
      });

    // Distinct timeout error
    const timeoutTarget = createHttpTarget({
      id: "http-timeout-distinct",
      name: "Timeout Target",
      url: "https://eval-target.example.com/v1/timeout",
      timeoutMs: 25,
      fetch: makeHangingFetch(),
    });
    await expect(timeoutTarget.execute(evalCase, makeTargetContext())).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "timeout",
      status: 504,
      retryable: true,
    });

    // Distinct cancelled error when caller aborts before timeout fires
    const cancelTarget = createHttpTarget({
      id: "http-cancel-distinct",
      name: "Cancel Target",
      url: "https://eval-target.example.com/v1/cancel",
      timeoutMs: 5_000,
      fetch: makeHangingFetch(),
    });
    const abortController = new AbortController();
    setTimeout(() => abortController.abort(), 15);
    await expect(
      cancelTarget.execute(evalCase, makeTargetContext({ signal: abortController.signal })),
    ).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "cancelled",
      status: 499,
      retryable: false,
    });

    // Pre-aborted caller signal cancels immediately without invoking fetch
    const preAbortedFetch = makeHangingFetch();
    const preAbortedTarget = createHttpTarget({
      id: "http-preaborted",
      name: "Pre-aborted Target",
      url: "https://eval-target.example.com/v1/preaborted",
      timeoutMs: 20,
      fetch: preAbortedFetch,
    });
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      preAbortedTarget.execute(evalCase, makeTargetContext({ signal: preAborted.signal })),
    ).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "cancelled",
      status: 499,
      retryable: false,
    });
    expect(preAbortedFetch).not.toHaveBeenCalled();

    // 429 -> rate_limited retryable
    const rateLimitedTarget = createHttpTarget({
      id: "http-429",
      name: "Rate Limited Target",
      url: "https://eval-target.example.com/v1/429",
      fetch: vi.fn<typeof globalThis.fetch>(
        async () => new Response("rate limit details secret", { status: 429 }),
      ),
    });
    await expect(rateLimitedTarget.execute(evalCase, makeTargetContext())).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "rate_limited",
      status: 429,
      retryable: true,
    });

    // 408 -> timeout retryable
    const status408Target = createHttpTarget({
      id: "http-408",
      name: "408 Target",
      url: "https://eval-target.example.com/v1/408",
      fetch: vi.fn<typeof globalThis.fetch>(async () => new Response("timed out", { status: 408 })),
    });
    await expect(status408Target.execute(evalCase, makeTargetContext())).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "timeout",
      status: 504,
      retryable: true,
    });

    // 5xx -> 502 internal retryable without leaking upstream status/body
    const serverErrorTarget = createHttpTarget({
      id: "http-503",
      name: "503 Target",
      url: "https://eval-target.example.com/v1/503",
      fetch: vi.fn<typeof globalThis.fetch>(
        async () => new Response("secret-backend-trace", { status: 503 }),
      ),
    });
    let err503: unknown;
    try {
      await serverErrorTarget.execute(evalCase, makeTargetContext());
    } catch (err) {
      err503 = err;
    }
    expect(err503).toMatchObject({
      name: "EvalEngineError",
      code: "internal",
      status: 502,
      retryable: true,
    });
    expect((err503 as EvalEngineError).message).not.toContain("503");
    expect((err503 as EvalEngineError).message).not.toContain("secret-backend-trace");

    // Other non-2xx (e.g. 403) -> 502 internal non-retryable without leaking upstream status/body
    const forbiddenTarget = createHttpTarget({
      id: "http-403",
      name: "403 Target",
      url: "https://eval-target.example.com/v1/403",
      fetch: vi.fn<typeof globalThis.fetch>(
        async () => new Response("internal-auth-secret", { status: 403 }),
      ),
    });
    let err403: unknown;
    try {
      await forbiddenTarget.execute(evalCase, makeTargetContext());
    } catch (err) {
      err403 = err;
    }
    expect(err403).toMatchObject({
      name: "EvalEngineError",
      code: "internal",
      status: 502,
      retryable: false,
    });
    expect((err403 as EvalEngineError).message).not.toContain("403");
    expect((err403 as EvalEngineError).message).not.toContain("internal-auth-secret");

    // Invalid JSON -> 502 internal non-retryable
    const invalidJsonTarget = createHttpTarget({
      id: "http-invalid-json",
      name: "Invalid JSON Target",
      url: "https://eval-target.example.com/v1/bad-json",
      fetch: vi.fn<typeof globalThis.fetch>(
        async () =>
          new Response("{not-json", {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    });
    await expect(invalidJsonTarget.execute(evalCase, makeTargetContext())).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "internal",
      status: 502,
      retryable: false,
    });

    // Oversized response -> 413 payload_too_large non-retryable
    const oversizedTarget = createHttpTarget({
      id: "http-oversized",
      name: "Oversized Target",
      url: "https://eval-target.example.com/v1/big",
      maxResponseBytes: 64,
      fetch: vi.fn<typeof globalThis.fetch>(
        async () =>
          new Response(JSON.stringify({ text: "a".repeat(256) }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    });
    await expect(oversizedTarget.execute(evalCase, makeTargetContext())).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "payload_too_large",
      status: 413,
      retryable: false,
    });
  });

  it("createHttpTarget handles content-length fast-reject, non-stream fallback, network failure, non-object JSON, and body abort", async () => {
    const evalCase = makeEvalCase();

    // 1. content-length header fast-rejects before reading stream and cancels body
    const cancelSpy = vi.fn(async () => undefined);
    const contentLengthTarget = createHttpTarget({
      id: "http-content-length",
      name: "Content-Length Target",
      url: "https://eval-target.example.com/v1/cl",
      maxResponseBytes: 32,
      fetch: vi.fn<typeof globalThis.fetch>(async () => {
        const fakeResponse = {
          ok: true,
          status: 200,
          headers: new Headers({ "content-length": "1024" }),
          body: { cancel: cancelSpy },
        };
        return fakeResponse as unknown as Response;
      }),
    });
    await expect(contentLengthTarget.execute(evalCase, makeTargetContext())).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "payload_too_large",
      status: 413,
      retryable: false,
    });
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    // 2. Non-stream response fallback (body: null -> response.text()) both within and over maxResponseBytes
    const nonStreamOkTarget = createHttpTarget({
      id: "http-nonstream-ok",
      name: "Non-Stream OK Target",
      url: "https://eval-target.example.com/v1/nonstream-ok",
      headers: { "content-type": "application/json; charset=utf-8" },
      maxResponseBytes: 128,
      fetch: vi.fn<typeof globalThis.fetch>(async (_url, init) => {
        expect(new Headers(init?.headers).get("content-type")).toBe(
          "application/json; charset=utf-8",
        );
        expect(JSON.parse(String(init?.body))).toMatchObject({
          externalId: "ext-1",
          targetParams: { temperature: 0.1 },
        });
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          body: null,
          text: async () => JSON.stringify({ text: "fallback-text" }),
        } as unknown as Response;
      }),
    });
    const nonStreamOut = await nonStreamOkTarget.execute(
      evalCase,
      makeTargetContext({ targetParams: { temperature: 0.1 } }),
    );
    expect(nonStreamOut.text).toBe("fallback-text");

    const nonStreamTooLargeTarget = createHttpTarget({
      id: "http-nonstream-big",
      name: "Non-Stream Big Target",
      url: "https://eval-target.example.com/v1/nonstream-big",
      maxResponseBytes: 16,
      fetch: vi.fn<typeof globalThis.fetch>(async () => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        body: null,
        text: async () => JSON.stringify({ text: "exceeds-16-bytes-limit" }),
      }) as unknown as Response),
    });
    await expect(
      nonStreamTooLargeTarget.execute(evalCase, makeTargetContext()),
    ).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "payload_too_large",
      status: 413,
      retryable: false,
    });

    // 3. Network failure (fetch throws non-abort error) -> 502 internal retryable
    const networkFailTarget = createHttpTarget({
      id: "http-network-fail",
      name: "Network Fail Target",
      url: "https://eval-target.example.com/v1/netfail",
      fetch: vi.fn<typeof globalThis.fetch>(async () => {
        throw new TypeError("fetch failed: ECONNREFUSED");
      }),
    });
    await expect(networkFailTarget.execute(evalCase, makeTargetContext())).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "internal",
      status: 502,
      retryable: true,
    });

    // 4. Non-object JSON response (array / primitive) -> 502 internal non-retryable
    for (const nonObjectJson of ["[1,2,3]", '"plain-string"', "null"]) {
      const nonObjectTarget = createHttpTarget({
        id: "http-non-object",
        name: "Non-Object JSON Target",
        url: "https://eval-target.example.com/v1/non-obj",
        fetch: vi.fn<typeof globalThis.fetch>(
          async () => new Response(nonObjectJson, { status: 200 }),
        ),
      });
      await expect(nonObjectTarget.execute(evalCase, makeTargetContext())).rejects.toMatchObject({
        name: "EvalEngineError",
        code: "internal",
        status: 502,
        retryable: false,
      });
    }

    // 5. Body read aborts: caller abort, timeout during body read, and generic stream error
    const bodyAbortController = new AbortController();
    const bodyCallerAbortTarget = createHttpTarget({
      id: "http-body-cancel",
      name: "Body Cancel Target",
      url: "https://eval-target.example.com/v1/body-cancel",
      fetch: vi.fn<typeof globalThis.fetch>(async (_url, init) => {
        const stream = new ReadableStream<Uint8Array>({
          pull() {
            return new Promise((_resolve, reject) => {
              init?.signal?.addEventListener(
                "abort",
                () => reject(new DOMException("Aborted", "AbortError")),
                { once: true },
              );
              bodyAbortController.abort();
            });
          },
        });
        return new Response(stream, { status: 200 });
      }),
    });
    await expect(
      bodyCallerAbortTarget.execute(
        evalCase,
        makeTargetContext({ signal: bodyAbortController.signal }),
      ),
    ).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "cancelled",
      status: 499,
      retryable: false,
    });

    const bodyTimeoutTarget = createHttpTarget({
      id: "http-body-timeout",
      name: "Body Timeout Target",
      url: "https://eval-target.example.com/v1/body-timeout",
      timeoutMs: 20,
      fetch: vi.fn<typeof globalThis.fetch>(async (_url, init) => {
        const stream = new ReadableStream<Uint8Array>({
          pull() {
            return new Promise((_resolve, reject) => {
              init?.signal?.addEventListener(
                "abort",
                () => reject(new DOMException("Timed out", "TimeoutError")),
                { once: true },
              );
            });
          },
        });
        return new Response(stream, { status: 200 });
      }),
    });
    await expect(bodyTimeoutTarget.execute(evalCase, makeTargetContext())).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "timeout",
      status: 504,
      retryable: true,
    });

    const bodyStreamErrorTarget = createHttpTarget({
      id: "http-body-stream-err",
      name: "Body Stream Error Target",
      url: "https://eval-target.example.com/v1/body-err",
      fetch: vi.fn<typeof globalThis.fetch>(async () => {
        const stream = new ReadableStream<Uint8Array>({
          pull() {
            return Promise.reject(new Error("socket reset"));
          },
        });
        return new Response(stream, { status: 200 });
      }),
    });
    await expect(
      bodyStreamErrorTarget.execute(evalCase, makeTargetContext()),
    ).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "internal",
      status: 502,
      retryable: true,
    });
  });
});

describe("pelen/eval/server ingestion adapters", () => {
  it("createJsonlIngestionAdapter parses JSONL strings into EvalIngestionItem[] keyed by externalId", async () => {
    const adapter = createJsonlIngestionAdapter({
      id: "jsonl-import",
      name: "JSONL Import",
    });

    expect(adapter.id).toBe("jsonl-import");
    expect(adapter.name).toBe("JSONL Import");

    const jsonl = [
      JSON.stringify({
        externalId: "music-001",
        input: { prompt: "Play chill lo-fi beats" },
        expected: { requiredSubstrings: ["lo-fi"] },
        tags: ["music", "mood"],
        metadata: { source: "music-v1" },
      }),
      "",
      JSON.stringify({
        externalId: "telos-002",
        input: {
          prompt: "Check image resolution",
          artifacts: [{ kind: "image", url: "/assets/scene-2.png", width: 1920, height: 1080 }],
        },
        tags: ["broll"],
      }),
    ].join("\n");

    const items = await adapter.ingest(jsonl, {});
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      externalId: "music-001",
      input: { prompt: "Play chill lo-fi beats" },
      expected: { requiredSubstrings: ["lo-fi"] },
      tags: ["music", "mood"],
      metadata: { source: "music-v1" },
    });
    expect(items[1]?.externalId).toBe("telos-002");
    expect(items[1]?.input.artifacts?.[0]?.kind).toBe("image");

    await expect(
      Promise.resolve().then(() => adapter.ingest("{not-valid-json", {})),
    ).rejects.toBeInstanceOf(EvalEngineError);
  });

  it("createRecordMapperAdapter maps arbitrary host records, skips nulls, and deduplicates by externalId", async () => {
    interface TelosRecipeRecord {
      recipeId: string;
      prompt: string;
      imageUrl: string | null;
      width: number;
      height: number;
      category: string;
    }

    const adapter = createRecordMapperAdapter<TelosRecipeRecord>({
      id: "telos-recipes",
      name: "Telos B-Roll Recipes",
      description: "Syncs Telos Taste Lab recipes into EvalCases",
      mapRecord: (record): EvalIngestionItem | null => {
        if (!record.imageUrl) {
          return null;
        }
        return {
          externalId: `telos:${record.recipeId}`,
          input: {
            prompt: record.prompt,
            artifacts: [
              {
                kind: "image",
                url: record.imageUrl,
                width: record.width,
                height: record.height,
                hasTextOverlay: false,
              },
            ],
          },
          tags: ["telos", record.category],
          metadata: { recipeId: record.recipeId },
        };
      },
    });

    expect(adapter.id).toBe("telos-recipes");
    expect(adapter.name).toBe("Telos B-Roll Recipes");

    const records: TelosRecipeRecord[] = [
      {
        recipeId: "r-1",
        prompt: "Initial dark cinema shot",
        imageUrl: "/assets/r1-v1.png",
        width: 1920,
        height: 1080,
        category: "broll",
      },
      {
        recipeId: "r-skip",
        prompt: "Draft without rendered image",
        imageUrl: null,
        width: 0,
        height: 0,
        category: "draft",
      },
      {
        recipeId: "r-2",
        prompt: "Warm golden hour landscape",
        imageUrl: "/assets/r2.png",
        width: 1920,
        height: 1080,
        category: "establishing",
      },
      {
        recipeId: "r-1",
        prompt: "Updated dark cinema shot",
        imageUrl: "/assets/r1-v2.png",
        width: 1920,
        height: 1080,
        category: "broll",
      },
    ];

    const items = await adapter.ingest(records, {});
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.externalId)).toEqual(["telos:r-1", "telos:r-2"]);

    const r1 = items.find((item) => item.externalId === "telos:r-1");
    expect(r1?.input.prompt).toBe("Updated dark cinema shot");
    expect(r1?.input.artifacts?.[0]).toMatchObject({ kind: "image", url: "/assets/r1-v2.png" });

    const r2 = items.find((item) => item.externalId === "telos:r-2");
    expect(r2?.tags).toEqual(["telos", "establishing"]);
    expect(r2?.metadata).toEqual({ recipeId: "r-2" });
  });

  it("createJsonlIngestionAdapter trims externalId/id, falls back to id or jsonl-<n> when omitted, and rejects blank id/externalId", async () => {
    const adapter = createJsonlIngestionAdapter();
    const jsonl = [
      JSON.stringify({ externalId: "  ext-trimmed  ", input: { prompt: "First" } }),
      JSON.stringify({ id: "  id-fallback  ", input: { prompt: "Second" } }),
      JSON.stringify({ input: { prompt: "Third" } }),
    ].join("\n");

    const items = await adapter.ingest(jsonl, {});
    expect(items.map((item) => item.externalId)).toEqual([
      "ext-trimmed",
      "id-fallback",
      "jsonl-3",
    ]);

    await expect(
      adapter.ingest(JSON.stringify({ externalId: "   ", input: { prompt: "Blank" } }), {}),
    ).rejects.toMatchObject({ code: "bad_request", status: 400 });
    await expect(
      adapter.ingest(JSON.stringify({ id: "   ", input: { prompt: "Blank id" } }), {}),
    ).rejects.toMatchObject({ code: "bad_request", status: 400 });
  });

  it("createRecordMapperAdapter handles AsyncIterable, rejects strings, and honors pre-aborted signals", async () => {
    const mapRecord = vi.fn(
      (record: { id: string; prompt: string }): EvalIngestionItem => ({
        externalId: `  ${record.id}  `,
        input: { prompt: record.prompt },
      }),
    );

    const adapter = createRecordMapperAdapter({
      id: "async-mapper",
      name: "Async Mapper",
      mapRecord,
    });

    async function* generateRecords() {
      yield { id: "a-1", prompt: "First async" };
      yield { id: "a-2", prompt: "Second async" };
      yield { id: "a-1", prompt: "Updated async" };
    }

    const asyncItems = await adapter.ingest(generateRecords(), {});
    expect(asyncItems).toEqual([
      { externalId: "a-1", input: { prompt: "Updated async" } },
      { externalId: "a-2", input: { prompt: "Second async" } },
    ]);

    // Primitive strings must be rejected rather than iterated character-by-character.
    await expect(
      Promise.resolve().then(() => adapter.ingest("not-a-record-list" as never, {})),
    ).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "bad_request",
      status: 400,
    });

    // Pre-aborted signal must fail immediately even for an empty iterable without consuming it.
    mapRecord.mockClear();
    const aborted = new AbortController();
    aborted.abort();
    await expect(
      Promise.resolve().then(() => adapter.ingest([], { signal: aborted.signal })),
    ).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "cancelled",
      status: 499,
    });
    expect(mapRecord).not.toHaveBeenCalled();

    // JSONL adapter honors pre-aborted signal and rejects non-string input.
    const jsonlAdapter = createJsonlIngestionAdapter({ description: "JSONL desc" });
    await expect(jsonlAdapter.ingest("{}", { signal: aborted.signal })).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "cancelled",
      status: 499,
    });
    await expect(jsonlAdapter.ingest(123 as never, {})).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "bad_request",
      status: 400,
    });

    // Record mapper aborts mid-iteration and rejects blank mapped externalId.
    const midAbort = new AbortController();
    const abortingMapper = createRecordMapperAdapter({
      id: "mid-abort-mapper",
      name: "Mid Abort Mapper",
      mapRecord: (record: { id: string }, index) => {
        if (index === 0) {
          midAbort.abort();
        }
        return { externalId: record.id, input: { prompt: record.id } };
      },
    });
    await expect(
      abortingMapper.ingest([{ id: "first" }, { id: "second" }], { signal: midAbort.signal }),
    ).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "cancelled",
      status: 499,
    });

    const blankExternalIdMapper = createRecordMapperAdapter({
      id: "blank-id-mapper",
      name: "Blank ID Mapper",
      mapRecord: () => ({ externalId: "   ", input: { prompt: "invalid" } }),
    });
    await expect(blankExternalIdMapper.ingest([1], {})).rejects.toMatchObject({
      name: "EvalEngineError",
      code: "bad_request",
      status: 400,
    });
  });
});
