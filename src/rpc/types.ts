import type { AnyTRPCRouter, inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import type { z } from "zod";
import type { AiModelOverride, AiSettingsSnapshot, ChatRequest } from "../chat/index.js";
import type {
  EvalBaselineComparison,
  EvalCase,
  EvalConcordanceMetrics,
  EvalDataset,
  EvalEvent,
  EvalHumanReview,
  EvalIngestionSummary,
  EvalRun,
  EvalRunDetail,
  EvalScorerPreviewResult,
  EvalScorerSpec,
  EvalTargetDescriptor,
} from "../eval/index.js";
import type { SystemSnapshot } from "../system/index.js";
import type {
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
  EvalScorerSpecSchema,
  EvalStartRunInputSchema,
  EvalSubmitReviewInputSchema,
  EvalUpsertCasesInputSchema,
} from "./eval-schemas.js";

export type { inferRouterInputs, inferRouterOutputs };

/**
 * Type-only alias for any tRPC router composed via `createPelenRouter` (or extended with
 * application-specific procedures). Keeps `pelen/rpc` free of runtime `@trpc/server` imports.
 */
export type PelenRouter = AnyTRPCRouter;

export interface TrpcCallOptions {
  signal?: AbortSignal;
}

export interface ChatTrpcClientLike {
  chat: {
    send: {
      mutate(input: ChatRequest, opts?: TrpcCallOptions): Promise<AsyncIterable<unknown>>;
    };
  };
}

export interface AiSettingsTrpcClientLike {
  aiSettings: {
    get: {
      query(input?: void, opts?: TrpcCallOptions): Promise<AiSettingsSnapshot>;
    };
    setOverride: {
      mutate(input: AiModelOverride, opts?: TrpcCallOptions): Promise<AiSettingsSnapshot>;
    };
    resetOverride: {
      mutate(input?: void, opts?: TrpcCallOptions): Promise<AiSettingsSnapshot>;
    };
  };
}

export interface SystemTelemetryTrpcClientLike {
  system: {
    snapshot: {
      query(input?: void, opts?: TrpcCallOptions): Promise<SystemSnapshot>;
    };
    stream?: {
      query(
        input?: { intervalMs?: number },
        opts?: TrpcCallOptions,
      ): Promise<AsyncIterable<SystemSnapshot>>;
    };
  };
}

type TrpcSerialized<T> = T extends readonly (infer U)[]
  ? readonly TrpcSerialized<U>[]
  : T extends object
    ? {
        [K in keyof T as undefined extends T[K] ? never : K]: TrpcSerialized<T[K]>;
      } & {
        [K in keyof T as undefined extends T[K] ? K : never]?: TrpcSerialized<T[K]>;
      }
    : T;

export interface EvalTrpcClientLike {
  listDatasets: {
    query(input?: void, opts?: TrpcCallOptions): Promise<TrpcSerialized<EvalDataset[]>>;
  };
  getDataset: {
    query(
      input: z.input<typeof EvalDatasetIdInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalDataset>>;
  };
  createDataset: {
    mutate(
      input: z.input<typeof EvalDatasetInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalDataset>>;
  };
  deleteDataset: {
    mutate(input: z.input<typeof EvalDatasetIdInputSchema>, opts?: TrpcCallOptions): Promise<unknown>;
  };
  listCases: {
    query(
      input: z.input<typeof EvalListCasesInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalCase[]>>;
  };
  upsertCases: {
    mutate(
      input: z.input<typeof EvalUpsertCasesInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalCase[]>>;
  };
  deleteCase: {
    mutate(input: z.input<typeof EvalDeleteCaseInputSchema>, opts?: TrpcCallOptions): Promise<unknown>;
  };
  importJsonl: {
    mutate(
      input: z.input<typeof EvalImportJsonlInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<{ dataset: TrpcSerialized<EvalDataset>; imported: number }>;
  };
  exportJsonl: {
    query(input: z.input<typeof EvalDatasetIdInputSchema>, opts?: TrpcCallOptions): Promise<string>;
  };
  ingest: {
    mutate(
      input: z.input<typeof EvalIngestInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalIngestionSummary>>;
  };
  listScorers: {
    query(input?: void, opts?: TrpcCallOptions): Promise<TrpcSerialized<EvalScorerSpec[]>>;
  };
  saveScorer: {
    mutate(
      input: z.input<typeof EvalScorerSpecSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalScorerSpec>>;
  };
  deleteScorer: {
    mutate(input: z.input<typeof EvalScorerIdInputSchema>, opts?: TrpcCallOptions): Promise<unknown>;
  };
  previewScorer: {
    mutate(
      input: z.input<typeof EvalScorerPreviewInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalScorerPreviewResult>>;
  };
  listTargets: {
    query(input?: void, opts?: TrpcCallOptions): Promise<TrpcSerialized<EvalTargetDescriptor[]>>;
  };
  listRuns: {
    query(
      input?: z.input<typeof EvalListRunsInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalRun[]>>;
  };
  getRun: {
    query(
      input: z.input<typeof EvalRunIdInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalRunDetail>>;
  };
  startRun: {
    mutate(
      input: z.input<typeof EvalStartRunInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalRun>>;
  };
  cancelRun: {
    mutate(
      input: z.input<typeof EvalRunIdInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalRun>>;
  };
  stream: {
    query(
      input: z.input<typeof EvalRunIdInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<AsyncIterable<TrpcSerialized<EvalEvent>>>;
  };
  compareRuns: {
    query(
      input: z.input<typeof EvalCompareRunsInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalBaselineComparison>>;
  };
  pinBaseline: {
    mutate(
      input: z.input<typeof EvalPinBaselineInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalDataset>>;
  };
  listReviews: {
    query(
      input: z.input<typeof EvalRunIdInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalHumanReview[]>>;
  };
  submitReview: {
    mutate(
      input: z.input<typeof EvalSubmitReviewInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalHumanReview>>;
  };
  getConcordance: {
    query(
      input: z.input<typeof EvalRunIdInputSchema>,
      opts?: TrpcCallOptions,
    ): Promise<TrpcSerialized<EvalConcordanceMetrics>>;
  };
}

/**
 * Structurally compatible with `pelen/ai`'s `StructuredSchema<T>` without importing `pelen/ai`
 * into the isomorphic `pelen/rpc` Entry Point.
 */
export interface ZodStructuredSchema<T> {
  readonly name: string;
  readonly jsonSchema: Record<string, unknown>;
  validate(raw: unknown): T;
}
