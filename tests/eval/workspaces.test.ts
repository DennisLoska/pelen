import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { fileEvalStore } from "../../src/eval/fs/index.js";
import {
  createEvalCopilotAgent,
  createEvalCopilotTools,
  createEvalHandler,
  createEvalSSEHandler,
  createEvalWorkspaces,
  memoryEvalStore,
  type EvalEngine,
  type EvalWorkspaces,
} from "../../src/eval/server/index.js";
import {
  ALICE,
  BOB,
  collectSSEEvents,
  makeWorkspaces,
  requestTo,
  runToCompletion,
  seedRuns,
  waitForRunCompletion,
  type TestUser,
} from "./helpers.js";

const notFound = { code: "not_found", status: 404 };

describe("createEvalWorkspaces", () => {
  it("hides every record of another principal and leaves it untouched", async () => {
    const { workspaces } = makeWorkspaces();
    const alice = workspaces.for(ALICE);
    const bob = workspaces.for(BOB);
    const ids = await seedRuns(alice);

    expect(await bob.listDatasets()).toEqual([]);
    expect(await bob.listScorers()).toEqual([]);
    expect(await bob.listRuns()).toEqual([]);
    expect(await bob.listRuns(ids.datasetId)).toEqual([]);
    const calls: Record<string, (engine: EvalEngine) => Promise<unknown>> = {
      getDataset: (e) => e.getDataset(ids.datasetId),
      updateDataset: (e) => e.updateDataset(ids.datasetId, { name: "Taken" }),
      deleteDataset: (e) => e.deleteDataset(ids.datasetId),
      listCases: (e) => e.listCases(ids.datasetId),
      upsertCases: (e) => e.upsertCases(ids.datasetId, [{ input: { prompt: "x" } }]),
      deleteCase: (e) => e.deleteCase(ids.datasetId, ids.caseId),
      importJsonl: (e) => e.importJsonl(ids.datasetId, '{"input":{"prompt":"x"}}'),
      exportJsonl: (e) => e.exportJsonl(ids.datasetId),
      getScorer: (e) => e.getScorer(ids.scorerId),
      deleteScorer: (e) => e.deleteScorer(ids.scorerId),
      getRun: (e) => e.getRun(ids.doneId),
      startRun: (e) => e.startRun({ datasetId: ids.datasetId, targetId: "echo" }),
      cancelRun: (e) => e.cancelRun(ids.activeId),
      deleteRun: (e) => e.deleteRun(ids.activeId),
      pinBaseline: (e) => e.pinBaseline(ids.datasetId, ids.doneId),
      compareRuns: (e) => e.compareRuns(ids.doneId, ids.doneId),
      listReviews: (e) => e.listReviews(ids.doneId),
      submitReview: (e) => e.submitReview(ids.doneId, { caseId: ids.caseId, verdict: "fail" }),
      getConcordance: (e) => e.getConcordance(ids.doneId),
    };
    for (const [name, call] of Object.entries(calls)) {
      await expect(call(bob), name).rejects.toMatchObject(notFound);
    }
    const seen = vi.fn();
    bob.subscribeRun(ids.activeId, seen);
    expect(seen).not.toHaveBeenCalled();

    expect((await alice.getDataset(ids.datasetId)).name).toBe("Private");
    expect(await alice.listCases(ids.datasetId)).toHaveLength(1);
    expect((await alice.getRun(ids.activeId)).run.status).toBe("running");
    expect(await alice.listReviews(ids.doneId)).toEqual([]);
    await alice.cancelRun(ids.activeId);
  });

  it("records the principal as the reviewer, whatever the client sends", async () => {
    const { workspaces } = makeWorkspaces();
    const alice = workspaces.for(ALICE);
    const { doneId, caseId, activeId } = await seedRuns(alice);
    const review = await alice.submitReview(doneId, { caseId, verdict: "pass", reviewerId: "mallory" });
    expect(review.reviewerId).toBe("alice");
    await alice.cancelRun(activeId);

    const team = makeWorkspaces({ scopeOf: () => "team", reviewerIdOf: (user) => user.userId }).workspaces;
    const shared = await seedRuns(team.for(ALICE));
    await team.for(ALICE).submitReview(shared.doneId, { caseId: shared.caseId, verdict: "pass" });
    await team.for(BOB).submitReview(shared.doneId, { caseId: shared.caseId, verdict: "fail", reviewerId: "alice" });
    const reviews = await team.for(ALICE).listReviews(shared.doneId);
    expect(reviews.map((item) => [item.reviewerId, item.verdict])).toEqual([["alice", "pass"], ["bob", "fail"]]);
    await team.for(ALICE).cancelRun(shared.activeId);
  });

  it("names the reviewer id of the caller on a run", async () => {
    const team = makeWorkspaces({ scopeOf: () => "team", reviewerIdOf: (user) => user.userId }).workspaces;
    const shared = await seedRuns(team.for(ALICE));
    expect((await team.for(ALICE).getRun(shared.doneId)).reviewerId).toBe("alice");
    expect((await team.for(BOB).getRun(shared.doneId)).reviewerId).toBe("bob");
    await team.for(ALICE).cancelRun(shared.activeId);
  });

  it("answers unauthorized for a missing principal, unless the scope does not depend on one", () => {
    const missing = undefined as unknown as TestUser;
    expect(() => makeWorkspaces().workspaces.for(missing)).toThrow(
      expect.objectContaining({ code: "unauthorized", status: 401 }),
    );
    expect(() => makeWorkspaces({ scopeOf: () => "local" }).workspaces.for(missing)).not.toThrow();
  });

  it("works with a host class that implements EvalWorkspaces", async () => {
    class Wrapped implements EvalWorkspaces<TestUser> {
      constructor(private readonly inner: EvalWorkspaces<TestUser>) {}
      for(user: TestUser): EvalEngine {
        return this.inner.for(user);
      }
    }
    const agent = createEvalCopilotAgent({ workspaces: new Wrapped(makeWorkspaces().workspaces) });
    const list = agent.tools.find((tool) => tool.name === "eval_list_datasets")!;
    expect(await list.run({}, ALICE)).toEqual({ datasets: [] });
  });

  it.each([undefined, "", "  ", 7, Promise.resolve("alice")])("refuses %s as a scope", (scope) => {
    const { workspaces, opened } = makeWorkspaces({ scopeOf: () => scope as string });
    expect(() => workspaces.for(ALICE)).toThrow(expect.objectContaining({ code: "unauthorized", status: 401 }));
    expect(opened).toEqual([]);
  });

  it("refuses a blank reviewer", () => {
    const { workspaces } = makeWorkspaces({ reviewerIdOf: () => " " });
    expect(() => workspaces.for(ALICE)).toThrow(expect.objectContaining({ code: "unauthorized" }));
  });

  it("rejects invalid limits", () => {
    for (const limits of [{ maxActiveRunsTotal: 0 }, { maxOpenWorkspaces: 1.5 }]) {
      expect(() => makeWorkspaces(limits)).toThrow(TypeError);
    }
  });

  describe("seed", () => {
    it("runs once per workspace, before the first answer", async () => {
      const seed = vi.fn(async (engine: EvalEngine, scope: string) => {
        const dataset = await engine.createDataset({ name: `Starter for ${scope}` });
        await engine.upsertCases(dataset.id, [{ input: { prompt: "hi" } }]);
        await runToCompletion(engine, { datasetId: dataset.id, targetId: "echo" });
      });
      const { workspaces } = makeWorkspaces({ seed });
      const alice = workspaces.for(ALICE);
      const [first, second] = await Promise.all([alice.listDatasets(), workspaces.for(ALICE).listDatasets()]);
      expect(first.map((dataset) => dataset.name)).toEqual(["Starter for alice"]);
      expect(second).toEqual(first);
      expect((await workspaces.for(BOB).listDatasets()).map((dataset) => dataset.name)).toEqual(["Starter for bob"]);
      expect(seed.mock.calls.map(([, scope]) => scope)).toEqual(["alice", "bob"]);
    });

    it("fails the request and runs again on the next one", async () => {
      const seed = vi.fn().mockRejectedValueOnce(new Error("no disk"));
      const { workspaces, opened } = makeWorkspaces({ seed });
      await expect(workspaces.for(ALICE).listDatasets()).rejects.toThrow("no disk");
      expect(await workspaces.for(ALICE).listDatasets()).toEqual([]);
      expect(seed).toHaveBeenCalledTimes(2);
      expect(opened).toEqual(["alice"]);
    });
  });

  describe("limits", () => {
    it("counts active runs across workspaces", async () => {
      const { workspaces } = makeWorkspaces({ maxActiveRunsTotal: 1 });
      const alice = workspaces.for(ALICE);
      const bob = workspaces.for(BOB);
      const { activeId } = await seedRuns(alice);
      const dataset = await bob.createDataset({ name: "Bob" });
      const start = () => bob.startRun({ datasetId: dataset.id, targetId: "echo" });
      await expect(start()).rejects.toMatchObject({ code: "rate_limited", status: 429, retryable: true });
      await alice.cancelRun(activeId);
      await waitForRunCompletion(bob, (await start()).id);
    });

    it("does not let parallel starts pass the total", async () => {
      const { workspaces } = makeWorkspaces({ maxActiveRunsTotal: 1 });
      const users = [ALICE, BOB].map((user) => workspaces.for(user));
      const datasets = await Promise.all(users.map((engine) => engine.createDataset({ name: "D" })));
      await Promise.all(users.map((engine, i) => engine.upsertCases(datasets[i]!.id, [{ input: { prompt: "x" } }])));
      const starts = await Promise.allSettled(
        users.map((engine, i) => engine.startRun({ datasetId: datasets[i]!.id, targetId: "held" })),
      );
      expect(starts.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
      await Promise.all(starts.map((r, i) => (r.status === "fulfilled" ? users[i]!.cancelRun(r.value.id) : undefined)));
    });

    it("closes the least recently used idle workspace and reopens it with its data", async () => {
      const { workspaces, opened } = makeWorkspaces({ maxOpenWorkspaces: 1 });
      const alice = workspaces.for(ALICE);
      const dataset = await alice.createDataset({ name: "Kept" });
      await workspaces.for(BOB).listDatasets();
      expect(opened).toEqual(["alice", "bob"]);
      expect((await alice.getDataset(dataset.id)).name).toBe("Kept");
      expect(opened).toEqual(["alice", "bob", "alice"]);
    });

    it("keeps a workspace with an active run, its subscribers and its cancel handle", async () => {
      const { workspaces, opened } = makeWorkspaces({ maxOpenWorkspaces: 1 });
      const alice = workspaces.for(ALICE);
      const { activeId } = await seedRuns(alice);
      const events: string[] = [];
      alice.subscribeRun(activeId, (event) => events.push(event.type));
      await workspaces.for(BOB).listDatasets();
      await workspaces.for({ userId: "carol" }).listDatasets();
      expect((await alice.cancelRun(activeId)).status).toBe("cancelled");
      expect(events.at(-1)).toBe("run_aborted");
      expect(opened).toEqual(["alice", "bob", "carol"]);
    });

    it("keeps a workspace while a request is still running", async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const { workspaces, opened } = makeWorkspaces({
        maxOpenWorkspaces: 1,
        seed: (_engine, scope) => (scope === "alice" ? gate : undefined),
      });
      const pending = workspaces.for(ALICE).listDatasets();
      await workspaces.for(BOB).listDatasets();
      const second = workspaces.for(ALICE).listDatasets();
      release();
      await Promise.all([pending, second]);
      expect(opened).toEqual(["alice", "bob"]);
    });
  });
});

describe("Eval Workspaces over HTTP", () => {
  const userOf = (req: Request): TestUser => ({ userId: req.headers.get("x-user") ?? "" });
  const as = (user: TestUser) => ({ headers: { "x-user": user.userId } });

  it("answers 404 for foreign ids on REST and SSE routes", async () => {
    const { workspaces } = makeWorkspaces();
    const ids = await seedRuns(workspaces.for(ALICE));
    const send = requestTo(createEvalHandler({ engine: (req) => workspaces.for(userOf(req)) }));
    const dataset = `/datasets/${ids.datasetId}`;
    const routes: [method: string, path: string, json?: unknown][] = [
      ["GET", dataset],
      ["PUT", dataset, { name: "Taken" }],
      ["DELETE", dataset],
      ["GET", `${dataset}/cases`],
      ["GET", `${dataset}/export.jsonl`],
      ["GET", `/scorers/${ids.scorerId}`],
      ["DELETE", `/scorers/${ids.scorerId}`],
      ["GET", `/runs/${ids.doneId}`],
      ["DELETE", `/runs/${ids.doneId}`],
      ["POST", `/runs/${ids.activeId}/cancel`],
      ["GET", `/runs/${ids.activeId}/stream`],
      ["GET", `/runs/${ids.doneId}/reviews`],
      ["POST", `/runs/${ids.doneId}/reviews`, { caseId: ids.caseId, verdict: "fail" }],
      ["GET", `/compare?baseline=${ids.doneId}&candidate=${ids.doneId}`],
    ];
    for (const [method, path, json] of routes) {
      const res = await send(path, { method, json, ...as(BOB) });
      expect(res.status, `${method} ${path}`).toBe(404);
      expect(await res.text()).not.toContain("secret prompt");
    }
    expect(await (await send("/runs", as(BOB))).json()).toEqual([]);

    const stream = await send(`/runs/${ids.activeId}/stream`, as(ALICE));
    expect(stream.status).toBe(200);
    expect((await send(`/runs/${ids.activeId}/cancel`, { method: "POST", ...as(ALICE) })).status).toBe(200);
    expect((await collectSSEEvents(stream)).at(-1)?.type).toBe("run_aborted");
  });

  it("scopes the standalone SSE handler", async () => {
    const { workspaces } = makeWorkspaces();
    const ids = await seedRuns(workspaces.for(ALICE));
    const send = requestTo(createEvalSSEHandler({ engine: async (req) => workspaces.for(userOf(req)) }));
    expect((await send(`/runs/${ids.doneId}/stream`, as(BOB))).status).toBe(404);
    expect((await send(`/runs/${ids.doneId}/stream`)).status).toBe(401);
    expect((await collectSSEEvents(await send(`/runs/${ids.doneId}/stream`, as(ALICE)))).at(-1)?.type).toBe("run_done");
    await workspaces.for(ALICE).cancelRun(ids.activeId);
  });

  it("resolves the engine only after authorization and masks its errors", async () => {
    const engine = vi.fn(() => { throw new Error("token sk-live-123"); });
    const onError = vi.fn();
    const denied = requestTo(createEvalHandler({ engine, authorize: () => false }));
    expect((await denied("/datasets")).status).toBe(401);
    expect(engine).not.toHaveBeenCalled();
    const failed = await requestTo(createEvalHandler({ engine, onError }))("/datasets");
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain("sk-live");
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe("Eval Copilot over Eval Workspaces", () => {
  it("uses the workspace of the principal on every tool call", async () => {
    const { workspaces } = makeWorkspaces();
    const ids = await seedRuns(workspaces.for(ALICE));
    const agent = createEvalCopilotAgent({ workspaces });
    const call = (name: string, args: unknown, user: TestUser) =>
      agent.tools.find((tool) => tool.name === name)!.run(args, user);

    expect(await call("eval_list_datasets", {}, ALICE)).toMatchObject({ datasets: [{ id: ids.datasetId }] });
    expect(await call("eval_list_datasets", {}, BOB)).toEqual({ datasets: [] });
    const foreign: [string, unknown][] = [
      ["eval_list_cases", { datasetId: ids.datasetId }],
      ["eval_draft_cases", { datasetId: ids.datasetId, cases: [{ input: { prompt: "x" } }] }],
      ["eval_upsert_cases", { datasetId: ids.datasetId, cases: [{ input: { prompt: "x" } }] }],
      ["eval_inspect_run_failures", { runId: ids.doneId }],
      ["eval_compare_runs", { baselineRunId: ids.doneId, candidateRunId: ids.doneId }],
    ];
    for (const [name, args] of foreign) {
      await expect(call(name, args, BOB), name).rejects.toMatchObject(notFound);
    }
    await call("eval_upsert_scorer", { id: "mine", name: "Bob's", kind: "exact_match" }, BOB);
    expect((await workspaces.for(ALICE).getScorer("mine")).kind).toBe("latency_budget");
    await workspaces.for(ALICE).cancelRun(ids.activeId);
  });

  it("needs exactly one source", () => {
    const { workspaces } = makeWorkspaces();
    expect(() => createEvalCopilotTools({} as never)).toThrow(TypeError);
    expect(() => createEvalCopilotTools({ workspaces, engine: workspaces.for(ALICE) } as never)).toThrow(TypeError);
  });
});

describe("fileEvalStore scope", () => {
  it("keeps scopes apart without putting them in a path", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pelen-scope-"));
    try {
      const workspaces = createEvalWorkspaces<string>({
        scopeOf: (user) => user,
        store: (scope) => fileEvalStore({ dir, scope }),
      });
      const names = ["../escape", "a/b", "A", "a"];
      for (const name of names) await workspaces.for(name).createDataset({ name });
      for (const name of names) {
        expect((await workspaces.for(name).listDatasets()).map((dataset) => dataset.name)).toEqual([name]);
      }
      expect(await fileEvalStore({ dir }).listDatasets()).toEqual([]);
      const folders = readdirSync(join(dir, "scopes"));
      expect(folders).toHaveLength(names.length);
      expect(folders.every((folder) => /^[0-9a-f]{64}$/.test(folder))).toBe(true);
      expect(() => fileEvalStore({ dir, scope: " " })).toThrow(expect.objectContaining({ code: "bad_request" }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("does not require a file store", async () => {
    const workspaces = createEvalWorkspaces({ scopeOf: () => "only", store: () => memoryEvalStore() });
    expect(await workspaces.for(undefined).listDatasets()).toEqual([]);
  });
});
