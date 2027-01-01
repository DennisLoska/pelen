import { expect, vi } from "vitest";

import type { StructuredCompletion, StructuredRequest } from "../../src/ai/index.js";
import {
  createEvalSSEParser,
  type EvalCase,
  type EvalCaseResult,
  type EvalDataset,
  type EvalEvent,
  type EvalRun,
  type EvalRunDetail,
  type EvalScorerKind,
  type EvalScorerResult,
  type EvalScorerSpec,
  type EvalStartRunRequest,
  type EvalTargetOutput,
} from "../../src/eval/index.js";
import {
  createEvalWorkspaces,
  createFunctionTarget,
  memoryEvalStore,
  type CreateEvalWorkspacesOptions,
  type EvalEngine,
  type EvalJudgeRouter,
  type EvalStore,
  type EvalWorkspaces,
} from "../../src/eval/server/index.js";
import type { EvalScorerContext } from "../../src/eval/server/scorers/types.js";

const NOW = "2026-12-07T12:00:00.000Z";

export function makeCase(overrides: Partial<EvalCase> = {}): EvalCase {
  return {
    id: "case-1",
    datasetId: "ds-1",
    input: { prompt: "Test input prompt" },
    expected: {},
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

export function makeDataset(overrides: Partial<EvalDataset> = {}): EvalDataset {
  return {
    id: "ds-1",
    name: "Dataset",
    revision: 1,
    caseCount: 1,
    baselineRunId: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

export function makeOutput(overrides: Partial<EvalTargetOutput> = {}): EvalTargetOutput {
  return { text: "", latencyMs: 120, ...overrides };
}

/** An enabled soft scorer with weight 1, threshold 0.7 and an empty config. */
export function makeSpec(
  kind: EvalScorerKind,
  overrides: Partial<EvalScorerSpec> = {},
): EvalScorerSpec {
  return {
    id: `scorer-${kind}`,
    name: `Scorer ${kind}`,
    kind,
    weight: 1,
    threshold: 0.7,
    hardFail: false,
    enabled: true,
    config: {},
    ...overrides,
  };
}

export function makeCtx(
  spec: EvalScorerSpec,
  overrides: Partial<Omit<EvalScorerContext, "spec">> = {},
): EvalScorerContext {
  return {
    evalCase: makeCase(),
    output: makeOutput(),
    spec,
    signal: new AbortController().signal,
    ...overrides,
  };
}

/** A passing result that carries the identity of `spec`. */
export function makeScorerResult(
  spec: Pick<EvalScorerSpec, "id" | "name" | "kind">,
  overrides: Partial<EvalScorerResult> = {},
): EvalScorerResult {
  return {
    scorerId: spec.id,
    scorerName: spec.name,
    kind: spec.kind,
    score: 1,
    passed: true,
    hardFail: false,
    reason: "ok",
    latencyMs: 1,
    ...overrides,
  };
}

/** A passed case result without output or scorer results. */
export function makeCaseResult(overrides: Partial<EvalCaseResult> = {}): EvalCaseResult {
  return {
    runId: "run-1",
    caseId: "case-1",
    status: "passed",
    score: 1,
    hardFailed: false,
    scorerResults: [],
    latencyMs: 5,
    completedAt: NOW,
    ...overrides,
  };
}

/** A completed run without metrics or scorers. */
export function makeRun(overrides: Partial<EvalRun> = {}): EvalRun {
  return {
    id: "run-1",
    datasetId: "ds-1",
    datasetRevision: 1,
    targetId: "target-v1",
    scorerIds: [],
    status: "completed",
    config: { concurrency: 1, passThreshold: 0.7, caseTimeoutMs: 5_000 },
    createdAt: NOW,
    ...overrides,
  };
}

/** Judge router whose verdicts come from `handler` and pass through the request schema. */
export function makeJudgeRouter(
  handler: (req: StructuredRequest<unknown>) => Promise<{ score: number; reason: string }>,
): EvalJudgeRouter & { completeObject: ReturnType<typeof vi.fn> } {
  const completeObject = vi.fn(
    async (req: StructuredRequest<unknown>): Promise<StructuredCompletion<unknown>> => {
      const value = await req.schema.validate(await handler(req));
      return {
        value,
        mode: "json_schema",
        completion: {
          text: JSON.stringify(value),
          toolCalls: [],
          finishReason: "stop",
          route: { provider: req.provider ?? "openai", model: req.model ?? "gpt-4o-mini" },
          usage: { inputTokens: 100, outputTokens: 30 },
        },
      };
    },
  );
  return {
    completeObject: completeObject as unknown as EvalJudgeRouter["completeObject"] &
      ReturnType<typeof vi.fn>,
  };
}

const ENDED_STATUSES: ReadonlySet<EvalRun["status"]> = new Set([
  "completed",
  "failed",
  "cancelled",
]);

const TERMINAL_EVENTS: ReadonlySet<EvalEvent["type"]> = new Set([
  "run_done",
  "run_aborted",
  "run_error",
]);

/**
 * Returns an ended run at once, otherwise waits for its terminal event and then reads it.
 * Rejects for an unknown run, and after 3 seconds without a terminal event.
 */
export async function waitForRunCompletion(
  engine: EvalEngine,
  runId: string,
): Promise<EvalRunDetail> {
  const initial = await engine.getRun(runId);
  if (ENDED_STATUSES.has(initial.run.status)) return initial;
  const subscription = new AbortController();
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      deadline = setTimeout(
        () => reject(new Error(`Timed out waiting for eval run "${runId}" to complete.`)),
        3_000,
      );
      engine.subscribeRun(
        runId,
        (event) => {
          if (TERMINAL_EVENTS.has(event.type)) resolve();
        },
        subscription.signal,
      );
    });
  } finally {
    clearTimeout(deadline);
    subscription.abort();
  }
  return engine.getRun(runId);
}

export async function runToCompletion(
  engine: EvalEngine,
  request: EvalStartRunRequest,
): Promise<EvalRunDetail> {
  const run = await engine.startRun(request);
  return waitForRunCompletion(engine, run.id);
}

/** Never resolves; rejects once `signal` aborts, after calling `onAbort`. */
export function hangUntilAborted(signal: AbortSignal, onAbort?: () => void): Promise<never> {
  return new Promise((_resolve, reject) => {
    const abort = (): void => {
      onAbort?.();
      reject(new Error("aborted"));
    };
    if (signal.aborted) {
      abort();
      return;
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

export async function collectSSEEvents(response: Response): Promise<EvalEvent[]> {
  expect(response.body).not.toBeNull();
  const reader = response.body!.getReader();
  const events: EvalEvent[] = [];
  let parseErr: Error | undefined;
  const parser = createEvalSSEParser({
    onEvent: (event) => {
      events.push(event);
    },
    onError: (err) => {
      parseErr = err;
    },
  });

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      parser.feed(value);
    }
    parser.flush();
  } finally {
    reader.releaseLock();
  }

  if (parseErr !== undefined) {
    throw parseErr;
  }
  return events;
}

/** A `fetch` that calls a Fetch-standard handler in process. */
export function createFetchFromHandler(
  handler: (req: Request) => Promise<Response>,
): typeof fetch {
  return (input, init) =>
    handler(input instanceof Request ? new Request(input, init) : new Request(String(input), init));
}

/** Sends requests to a handler mounted at `http://local/api/eval`; `json` sets body and media type. */
export function requestTo(handler: (req: Request) => Promise<Response>) {
  return (path: string, init: RequestInit & { json?: unknown } = {}): Promise<Response> => {
    const { json, ...rest } = init;
    if (json !== undefined) {
      rest.method ??= "POST";
      rest.body = JSON.stringify(json);
      rest.headers = { "content-type": "application/json", ...rest.headers };
    }
    return handler(new Request(`http://local/api/eval${path}`, rest));
  };
}

/** Principal used by the Eval Workspace tests. */
export interface TestUser {
  userId: string;
}

export const ALICE: TestUser = { userId: "alice" };
export const BOB: TestUser = { userId: "bob" };

/**
 * Eval Workspaces per `userId` over in-memory stores. The `held` target runs until its run is aborted,
 * the `echo` target answers at once.
 */
export function makeWorkspaces(
  overrides: Partial<CreateEvalWorkspacesOptions<TestUser>> = {},
): { workspaces: EvalWorkspaces<TestUser>; opened: string[] } {
  const stores = new Map<string, EvalStore>();
  const opened: string[] = [];
  const workspaces = createEvalWorkspaces<TestUser>({
    scopeOf: (user) => user.userId,
    store: (scope) => {
      opened.push(scope);
      const store = stores.get(scope) ?? memoryEvalStore();
      stores.set(scope, store);
      return store;
    },
    targets: [
      createFunctionTarget({ id: "echo", name: "Echo", execute: ({ input }) => ({ text: input.prompt ?? "" }) }),
      createFunctionTarget({ id: "held", name: "Held", execute: (_case, ctx) => hangUntilAborted(ctx.signal) }),
    ],
    ...overrides,
  });
  return { workspaces, opened };
}

/** A dataset with one case, a finished run and a run that stays active until it is aborted. */
export async function seedRuns(engine: EvalEngine) {
  const dataset = await engine.createDataset({ name: "Private" });
  const [item] = await engine.upsertCases(dataset.id, [{ input: { prompt: "secret prompt" } }]);
  const scorer = await engine.saveScorer(makeSpec("latency_budget", { id: "mine", config: { maxLatencyMs: 9_000 } }));
  const done = await runToCompletion(engine, { datasetId: dataset.id, targetId: "echo" });
  const active = await engine.startRun({ datasetId: dataset.id, targetId: "held" });
  return { datasetId: dataset.id, caseId: item!.id, scorerId: scorer.id, doneId: done.run.id, activeId: active.id };
}
