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
    id: "ds-musy",
    name: "Musy Assistant",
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
    datasetId: "ds-musy",
    datasetRevision: 1,
    targetId: "musy-v1",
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
    datasetId: "ds-musy",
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
    datasetId: "ds-musy",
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
          externalId: "musy-01",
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
          externalId: "musy-01",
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
    expect(fetched?.name).toBe("Musy Assistant");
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
      id: "musy-gpt4o-mini",
      name: "Musy GPT-4o Mini",
      router,
      provider: "openai",
      model: "gpt-4o-mini",
      systemPrompt: "You are Musy, a concise music assistant.",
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
      { role: "system", content: "You are Musy, a concise music assistant." },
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
      id: "musy-intent",
      name: "Musy Intent Classifier",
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

  it("createHttpTarget sends POST JSON, parses EvalTargetOutput, enforces abort/timeout, and sanitizes non-2xx errors", async () => {
    const fetchMock = vi.fn<typeof globalThis.fetch>(async () => {
      const payload: Partial<EvalTargetOutput> = {
        text: "Remote service answer",
        json: { intent: "queue_track" },
        inputTokens: 250,
        outputTokens: 60,
        costUsd: 0.0005,
        provider: "remote",
        model: "musy-v2",
      };
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const target = createHttpTarget({
      id: "http-target",
      name: "Remote Musy Target",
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
        externalId: "musy-001",
        input: { prompt: "Play chill lo-fi beats" },
        expected: { requiredSubstrings: ["lo-fi"] },
        tags: ["music", "mood"],
        metadata: { source: "musy-v1" },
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
      externalId: "musy-001",
      input: { prompt: "Play chill lo-fi beats" },
      expected: { requiredSubstrings: ["lo-fi"] },
      tags: ["music", "mood"],
      metadata: { source: "musy-v1" },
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

  it("createJsonlIngestionAdapter trims externalId/id and falls back to jsonl-<n> when blank", async () => {
    const adapter = createJsonlIngestionAdapter();
    const jsonl = [
      JSON.stringify({ externalId: "  ext-trimmed  ", input: { prompt: "First" } }),
      JSON.stringify({ externalId: "   ", id: "  id-fallback  ", input: { prompt: "Second" } }),
      JSON.stringify({ externalId: "   ", id: "   ", input: { prompt: "Third" } }),
      JSON.stringify({ input: { prompt: "Fourth" } }),
    ].join("\n");

    const items = await adapter.ingest(jsonl, {});
    expect(items.map((item) => item.externalId)).toEqual([
      "ext-trimmed",
      "id-fallback",
      "jsonl-3",
      "jsonl-4",
    ]);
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
  });
});
