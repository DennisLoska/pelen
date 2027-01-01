import { TRPCError } from "@trpc/server";
import type { EvalEvent, EvalRunDetail } from "../../../eval/index.js";
import { EvalEngineError, type EvalEngine, type EvalEngineSource } from "../../../eval/server/index.js";
import { evalEngineLookup } from "../../../eval/server/engine-source.js";
import {
  EvalCompareRunsInputSchema,
  EvalDatasetIdInputSchema,
  EvalDatasetInputSchema,
  EvalDeleteCaseInputSchema,
  EvalImportJsonlInputSchema,
  EvalIngestInputSchema,
  EvalListCasesInputSchema,
  EvalListRunsInputSchema,
  EvalPinBaselineInputSchema,
  EvalRunIdInputSchema,
  EvalScorerIdInputSchema,
  EvalScorerPreviewInputSchema,
  EvalScorerSourceInputSchema,
  EvalScorerSpecSchema,
  EvalStartRunInputSchema,
  EvalSubmitReviewInputSchema,
  EvalUpdateDatasetInputSchema,
  EvalUpsertCasesInputSchema,
} from "../../eval-schemas.js";
import {
  createPelenTrpc,
  resolveServiceContext,
  type PelenTrpcContext,
  type PelenTrpcInstance,
} from "../trpc.js";

/** Procedure name passed to {@link CreateEvalTrpcRouterOptions} `authorize`. */
export type EvalTrpcAction =
  | "listDatasets"
  | "getDataset"
  | "createDataset"
  | "updateDataset"
  | "deleteDataset"
  | "listCases"
  | "upsertCases"
  | "deleteCase"
  | "importJsonl"
  | "exportJsonl"
  | "ingest"
  | "listScorers"
  | "saveScorer"
  | "deleteScorer"
  | "previewScorer"
  | "listCustomScorers"
  | "getScorerSource"
  | "listTargets"
  | "listRuns"
  | "getRun"
  | "startRun"
  | "cancelRun"
  | "deleteRun"
  | "stream"
  | "pinBaseline"
  | "compareRuns"
  | "listReviews"
  | "submitReview"
  | "getConcordance";

/**
 * Options for {@link createEvalTrpcRouter}: one shared `engine`, or `workspaces` that give each principal their own
 * data.
 *
 * @typeParam Ctx - Request context type, which is also the principal passed to `workspaces`.
 */
export type CreateEvalTrpcRouterOptions<
  Ctx extends object | undefined = Record<string, unknown>,
> = EvalEngineSource<Ctx> & {
  /**
   * Shared root instance from {@link createPelenTrpc}.
   * @default undefined — a new instance is created.
   */
  trpc?: PelenTrpcInstance<PelenTrpcContext<Ctx>>;
  /**
   * Called before every procedure with the request context and action; returning `false`
   * fails the call with a tRPC `UNAUTHORIZED` error, and a thrown error is mapped like an engine
   * error.
   */
  authorize?: (
    ctx: PelenTrpcContext<Ctx>,
    action: EvalTrpcAction,
  ) => void | boolean | Promise<void | boolean>;
};

function mapEvalError(err: unknown): TRPCError {
  if (err instanceof TRPCError) {
    return err;
  }
  if (err instanceof EvalEngineError) {
    switch (err.code) {
      case "bad_request":
        return new TRPCError({ code: "BAD_REQUEST", message: err.message });
      case "unauthorized":
        return new TRPCError({ code: "UNAUTHORIZED", message: err.message });
      case "forbidden":
        return new TRPCError({ code: "FORBIDDEN", message: err.message });
      case "not_found":
        return new TRPCError({ code: "NOT_FOUND", message: err.message });
      case "conflict":
        return new TRPCError({ code: "CONFLICT", message: err.message });
      case "payload_too_large":
        return new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: err.message });
      case "rate_limited":
        return new TRPCError({ code: "TOO_MANY_REQUESTS", message: err.message });
      case "timeout":
        return new TRPCError({ code: "TIMEOUT", message: err.message });
      default:
        return new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Internal server error.",
        });
    }
  }
  return new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message: "Internal server error.",
    cause: err,
  });
}

function isTerminalEvent(event: EvalEvent): boolean {
  return (
    event.type === "run_done" || event.type === "run_aborted" || event.type === "run_error"
  );
}

function synthesizeCompletedEvents(detail: EvalRunDetail): EvalEvent[] {
  const { run, results } = detail;
  const events: EvalEvent[] = [
    {
      type: "eval_run_start",
      runId: run.id,
      datasetId: run.datasetId,
      datasetRevision: run.datasetRevision,
      totalCases: run.metrics?.totalCases ?? results.length,
      startedAt: run.startedAt ?? run.createdAt,
    },
  ];
  for (const res of results) {
    events.push({ type: "case_result", runId: run.id, result: res });
  }
  if (run.metrics !== undefined) {
    events.push({ type: "run_summary", runId: run.id, metrics: run.metrics });
  }
  const completedAt = run.completedAt ?? new Date().toISOString();
  if (run.status === "cancelled") {
    events.push({
      type: "run_aborted",
      runId: run.id,
      reason: run.error ?? "Cancelled.",
      completedAt,
    });
  } else if (run.status === "failed") {
    events.push({
      type: "run_error",
      runId: run.id,
      code: "internal",
      message: run.error ?? "Evaluation run failed.",
      retryable: false,
    });
  } else {
    events.push({
      type: "run_done",
      runId: run.id,
      status: "completed",
      completedAt,
      ...(run.metrics !== undefined ? { metrics: run.metrics } : {}),
    });
  }
  return events;
}

/**
 * Creates an Eval RPC Router backed by an Eval Engine or by Eval Workspaces.
 *
 * It exposes dataset, case, scorer, target, run, review and comparison procedures (see
 * {@link EvalTrpcAction}) and a streamed `stream({ runId })` query yielding the run's Eval
 * Events until a terminal event. Finished runs replay their buffered events while the engine
 * still holds the run's buffer (including `case_start`), or events synthesized from stored
 * results when no buffer remains (e.g. after a restart); a run that is neither live nor finished
 * yields one `run_error` with code `stream_unavailable`.
 *
 * @typeParam Ctx - Request context type.
 * @param opts - Eval Engine or Eval Workspaces, optional authorization hook and shared root instance.
 * @returns The Eval RPC Router, to mount as `eval` in {@link createPelenRouter}.
 * @remarks Server-only. Requires the Optional Peers `@trpc/server` and `zod`. With `workspaces`, the request
 * context selects the workspace after `authorize` allowed the call. An
 * {@link EvalEngineError} fails the procedure with the matching tRPC error (`bad_request` becomes
 * `BAD_REQUEST`, `not_found` `NOT_FOUND`, `rate_limited` `TOO_MANY_REQUESTS`, and so on);
 * unknown errors become `INTERNAL_SERVER_ERROR` without their message.
 * @example
 * ```ts
 * import { createEvalEngine } from "@pelen/kit/eval/server";
 * import { createEvalTrpcRouter, createPelenRouter } from "@pelen/kit/rpc/server";
 *
 * interface AppContext {
 *   role: "admin" | "viewer";
 * }
 *
 * const evalRouter = createEvalTrpcRouter<AppContext>({
 *   engine: createEvalEngine(),
 *   authorize: (ctx, action) =>
 *     ctx.role === "admin" || action.startsWith("list") || action.startsWith("get"),
 * });
 *
 * export const appRouter = createPelenRouter({ eval: evalRouter });
 * ```
 */
export function createEvalTrpcRouter<
  Ctx extends object | undefined = Record<string, unknown>,
>(opts: CreateEvalTrpcRouterOptions<Ctx>) {
  const t = opts.trpc ?? createPelenTrpc<PelenTrpcContext<Ctx>>();
  const engineFor = evalEngineLookup<Ctx>(opts, "createEvalTrpcRouter");

  async function invoke<T>(
    ctx: unknown,
    action: EvalTrpcAction,
    fn: (engine: EvalEngine) => T | Promise<T>,
  ): Promise<T> {
    try {
      if (opts.authorize !== undefined) {
        const verdict = await opts.authorize(ctx as PelenTrpcContext<Ctx>, action);
        if (verdict === false) {
          throw new TRPCError({ code: "UNAUTHORIZED", message: "Unauthorized." });
        }
      }
      return await fn(engineFor(resolveServiceContext<Ctx>(ctx)));
    } catch (err) {
      throw mapEvalError(err);
    }
  }

  return t.router({
    listDatasets: t.procedure.query(({ ctx }) =>
      invoke(ctx, "listDatasets", (engine) => engine.listDatasets()),
    ),

    getDataset: t.procedure
      .input(EvalDatasetIdInputSchema)
      .query(({ ctx, input }) =>
        invoke(ctx, "getDataset", (engine) => engine.getDataset(input.datasetId)),
      ),

    createDataset: t.procedure
      .input(EvalDatasetInputSchema)
      .mutation(({ ctx, input }) =>
        invoke(ctx, "createDataset", (engine) => engine.createDataset(input)),
      ),

    updateDataset: t.procedure
      .input(EvalUpdateDatasetInputSchema)
      .mutation(({ ctx, input }) =>
        invoke(ctx, "updateDataset", (engine) => engine.updateDataset(input.datasetId, input.patch)),
      ),

    deleteDataset: t.procedure
      .input(EvalDatasetIdInputSchema)
      .mutation(({ ctx, input }) =>
        invoke(ctx, "deleteDataset", async (engine) => {
          await engine.deleteDataset(input.datasetId);
          return { deleted: true as const };
        }),
      ),

    listCases: t.procedure.input(EvalListCasesInputSchema).query(({ ctx, input }) =>
      invoke(ctx, "listCases", (engine) => {
        const hasFilter =
          input.caseIds !== undefined ||
          input.tags !== undefined ||
          input.modality !== undefined ||
          input.search !== undefined ||
          input.limit !== undefined;
        return engine.listCases(
          input.datasetId,
          hasFilter
            ? {
                ...(input.caseIds !== undefined ? { caseIds: input.caseIds } : {}),
                ...(input.tags !== undefined ? { tags: input.tags } : {}),
                ...(input.modality !== undefined ? { modality: input.modality } : {}),
                ...(input.search !== undefined ? { search: input.search } : {}),
                ...(input.limit !== undefined ? { limit: input.limit } : {}),
              }
            : undefined,
        );
      }),
    ),

    upsertCases: t.procedure
      .input(EvalUpsertCasesInputSchema)
      .mutation(({ ctx, input }) =>
        invoke(ctx, "upsertCases", (engine) => engine.upsertCases(input.datasetId, input.cases)),
      ),

    deleteCase: t.procedure
      .input(EvalDeleteCaseInputSchema)
      .mutation(({ ctx, input }) =>
        invoke(ctx, "deleteCase", async (engine) => {
          await engine.deleteCase(input.datasetId, input.caseId);
          return { deleted: true as const };
        }),
      ),

    importJsonl: t.procedure
      .input(EvalImportJsonlInputSchema)
      .mutation(({ ctx, input }) =>
        invoke(ctx, "importJsonl", (engine) => engine.importJsonl(input.datasetId, input.jsonl)),
      ),

    exportJsonl: t.procedure
      .input(EvalDatasetIdInputSchema)
      .query(({ ctx, input }) =>
        invoke(ctx, "exportJsonl", (engine) => engine.exportJsonl(input.datasetId)),
      ),

    ingest: t.procedure
      .input(EvalIngestInputSchema)
      .mutation(({ ctx, input, signal }) =>
        invoke(ctx, "ingest", (engine) =>
          engine.ingest(input.datasetId, input.adapterId, input.source, signal),
        ),
      ),

    listScorers: t.procedure.query(({ ctx }) =>
      invoke(ctx, "listScorers", (engine) => engine.listScorers()),
    ),

    saveScorer: t.procedure
      .input(EvalScorerSpecSchema)
      .mutation(({ ctx, input }) =>
        invoke(ctx, "saveScorer", (engine) => engine.saveScorer(input)),
      ),

    deleteScorer: t.procedure
      .input(EvalScorerIdInputSchema)
      .mutation(({ ctx, input }) =>
        invoke(ctx, "deleteScorer", async (engine) => {
          await engine.deleteScorer(input.scorerId);
          return { deleted: true as const };
        }),
      ),

    previewScorer: t.procedure
      .input(EvalScorerPreviewInputSchema)
      .mutation(({ ctx, input, signal }) =>
        invoke(ctx, "previewScorer", (engine) => engine.previewScorer(input, signal)),
      ),

    listCustomScorers: t.procedure.query(({ ctx }) =>
      invoke(ctx, "listCustomScorers", (engine) => engine.listCustomScorers()),
    ),

    getScorerSource: t.procedure
      .input(EvalScorerSourceInputSchema)
      .query(({ ctx, input }) =>
        invoke(ctx, "getScorerSource", (engine) => engine.getScorerSource(input.key)),
      ),

    listTargets: t.procedure.query(({ ctx }) =>
      invoke(ctx, "listTargets", (engine) => engine.listTargets()),
    ),

    listRuns: t.procedure
      .input(EvalListRunsInputSchema)
      .query(({ ctx, input }) =>
        invoke(ctx, "listRuns", (engine) => engine.listRuns(input?.datasetId)),
      ),

    getRun: t.procedure
      .input(EvalRunIdInputSchema)
      .query(({ ctx, input }) => invoke(ctx, "getRun", (engine) => engine.getRun(input.runId))),

    startRun: t.procedure
      .input(EvalStartRunInputSchema)
      .mutation(({ ctx, input }) =>
        invoke(ctx, "startRun", (engine) => engine.startRun(input)),
      ),

    cancelRun: t.procedure
      .input(EvalRunIdInputSchema)
      .mutation(({ ctx, input }) =>
        invoke(ctx, "cancelRun", (engine) => engine.cancelRun(input.runId)),
      ),

    deleteRun: t.procedure
      .input(EvalRunIdInputSchema)
      .mutation(({ ctx, input }) =>
        invoke(ctx, "deleteRun", async (engine) => {
          await engine.deleteRun(input.runId);
          return { deleted: true as const };
        }),
      ),

    stream: t.procedure.input(EvalRunIdInputSchema).query(async function* ({
      ctx,
      input,
      signal,
    }): AsyncGenerator<EvalEvent> {
      const { engine, detail } = await invoke(ctx, "stream", async (engine) => ({
        engine,
        detail: await engine.getRun(input.runId),
      }));

      if (signal?.aborted) {
        return;
      }

      const queue: EvalEvent[] = [];
      let notify: (() => void) | undefined;
      let done = false;
      let emittedCount = 0;

      const wake = (): void => {
        const fn = notify;
        notify = undefined;
        fn?.();
      };

      const push = (event: EvalEvent): void => {
        if (done) {
          return;
        }
        emittedCount += 1;
        queue.push(event);
        if (isTerminalEvent(event)) {
          done = true;
        }
        wake();
      };

      const onAbort = (): void => {
        done = true;
        wake();
      };

      let unsubscribe: (() => void) | undefined;

      try {
        signal?.addEventListener("abort", onAbort, { once: true });
        unsubscribe = engine.subscribeRun(input.runId, push, signal);

        if (emittedCount === 0 && !signal?.aborted) {
          if (
            detail.run.status === "completed" ||
            detail.run.status === "failed" ||
            detail.run.status === "cancelled"
          ) {
            for (const ev of synthesizeCompletedEvents(detail)) {
              push(ev);
            }
          } else {
            push({
              type: "run_error",
              runId: input.runId,
              code: "stream_unavailable",
              message: "Live stream is unavailable for this evaluation run.",
              retryable: false,
            });
          }
          done = true;
        }

        while (true) {
          while (queue.length > 0) {
            if (signal?.aborted) {
              return;
            }
            const next = queue.shift();
            if (next !== undefined) {
              yield next;
              if (isTerminalEvent(next)) {
                return;
              }
            }
          }
          if (done || signal?.aborted) {
            return;
          }
          await new Promise<void>((resolve) => {
            notify = resolve;
          });
        }
      } catch (err) {
        throw mapEvalError(err);
      } finally {
        done = true;
        signal?.removeEventListener("abort", onAbort);
        unsubscribe?.();
      }
    }),

    pinBaseline: t.procedure
      .input(EvalPinBaselineInputSchema)
      .mutation(({ ctx, input }) =>
        invoke(ctx, "pinBaseline", (engine) => engine.pinBaseline(input.datasetId, input.runId)),
      ),

    compareRuns: t.procedure
      .input(EvalCompareRunsInputSchema)
      .query(({ ctx, input }) =>
        invoke(ctx, "compareRuns", (engine) =>
          engine.compareRuns(
            input.baselineRunId,
            input.candidateRunId,
            input.scoreDeltaThreshold !== undefined
              ? { scoreDeltaThreshold: input.scoreDeltaThreshold }
              : undefined,
          ),
        ),
      ),

    listReviews: t.procedure
      .input(EvalRunIdInputSchema)
      .query(({ ctx, input }) =>
        invoke(ctx, "listReviews", (engine) => engine.listReviews(input.runId)),
      ),

    submitReview: t.procedure
      .input(EvalSubmitReviewInputSchema)
      .mutation(({ ctx, input }) =>
        invoke(ctx, "submitReview", (engine) => engine.submitReview(input.runId, input.review)),
      ),

    getConcordance: t.procedure
      .input(EvalRunIdInputSchema)
      .query(({ ctx, input }) =>
        invoke(ctx, "getConcordance", (engine) => engine.getConcordance(input.runId)),
      ),
  });
}

/**
 * Eval RPC Router returned by {@link createEvalTrpcRouter}.
 *
 * @typeParam Ctx - Request context type.
 */
export type EvalTrpcRouter<Ctx extends object | undefined = Record<string, unknown>> = ReturnType<
  typeof createEvalTrpcRouter<Ctx>
>;
