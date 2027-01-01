import { describe, expect, it } from "vitest";
import type { EvalEvent } from "../../src/eval/index.js";
import { createEvalWorkspaces, memoryEvalStore } from "../../src/eval/server/index.js";
import { createEvalTrpcRouter, createPelenRouter } from "../../src/rpc/server/index.js";
import { ALICE, BOB, makeWorkspaces, seedRuns, type TestUser } from "../eval/helpers.js";
import { makeTrpcPair } from "./trpc-fixtures.js";

describe("createEvalTrpcRouter({ workspaces })", () => {
  it("fails with NOT_FOUND for foreign ids in every procedure", async () => {
    const { workspaces } = makeWorkspaces();
    const ids = await seedRuns(workspaces.for(ALICE));
    const router = createEvalTrpcRouter({ workspaces });
    const bob = router.createCaller(BOB);
    const alice = router.createCaller(ALICE);
    const { datasetId, caseId, doneId, activeId, scorerId } = ids;

    expect(await bob.listDatasets()).toEqual([]);
    expect(await bob.listScorers()).toEqual([]);
    expect(await bob.listRuns()).toEqual([]);
    const calls: Record<string, () => Promise<unknown>> = {
      getDataset: () => bob.getDataset({ datasetId }),
      updateDataset: () => bob.updateDataset({ datasetId, patch: { name: "Taken" } }),
      deleteDataset: () => bob.deleteDataset({ datasetId }),
      listCases: () => bob.listCases({ datasetId }),
      upsertCases: () => bob.upsertCases({ datasetId, cases: [{ input: { prompt: "x" } }] }),
      deleteCase: () => bob.deleteCase({ datasetId, caseId }),
      importJsonl: () => bob.importJsonl({ datasetId, jsonl: '{"input":{"prompt":"x"}}' }),
      exportJsonl: () => bob.exportJsonl({ datasetId }),
      deleteScorer: () => bob.deleteScorer({ scorerId }),
      getRun: () => bob.getRun({ runId: doneId }),
      startRun: () => bob.startRun({ datasetId, targetId: "echo" }),
      cancelRun: () => bob.cancelRun({ runId: activeId }),
      deleteRun: () => bob.deleteRun({ runId: activeId }),
      pinBaseline: () => bob.pinBaseline({ datasetId, runId: doneId }),
      compareRuns: () => bob.compareRuns({ baselineRunId: doneId, candidateRunId: doneId }),
      listReviews: () => bob.listReviews({ runId: doneId }),
      submitReview: () => bob.submitReview({ runId: doneId, review: { caseId, verdict: "fail" } }),
      getConcordance: () => bob.getConcordance({ runId: doneId }),
      stream: async () => { for await (const event of await bob.stream({ runId: activeId })) void event; },
    };
    for (const [name, call] of Object.entries(calls)) {
      await expect(call(), name).rejects.toMatchObject({ code: "NOT_FOUND" });
    }

    const review = await alice.submitReview({ runId: doneId, review: { caseId, verdict: "pass", reviewerId: "bob" } });
    expect(review.reviewerId).toBe("alice");
    const events: EvalEvent[] = [];
    const stream = await alice.stream({ runId: activeId });
    await alice.cancelRun({ runId: activeId });
    for await (const event of stream) events.push(event);
    expect(events.at(-1)?.type).toBe("run_aborted");
  });

  it("fails with UNAUTHORIZED when the context has no principal", async () => {
    const { workspaces, opened } = makeWorkspaces();
    const caller = createEvalTrpcRouter({ workspaces }).createCaller({} as TestUser);
    await expect(caller.listDatasets()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(opened).toEqual([]);
  });

  it("gives a context-free workspace undefined when the fetch handler has no createContext", async () => {
    const seen: unknown[] = [];
    const workspaces = createEvalWorkspaces({
      scopeOf: (ctx) => { seen.push(ctx); return "local"; },
      store: () => memoryEvalStore(),
    });
    const router = createPelenRouter({ eval: createEvalTrpcRouter({ workspaces }) });
    const { client } = makeTrpcPair({ router });
    expect(await client.eval.listDatasets.query()).toEqual([]);
    expect(seen).toEqual([undefined]);
  });

  it("requires exactly one of engine and workspaces", () => {
    const { workspaces } = makeWorkspaces();
    expect(() => createEvalTrpcRouter({} as never)).toThrow(TypeError);
    expect(() => createEvalTrpcRouter({ workspaces, engine: workspaces.for(ALICE) } as never)).toThrow(TypeError);
  });
});
