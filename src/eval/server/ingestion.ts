import {
  parseEvalDatasetJsonl,
  type EvalCaseExpected,
  type EvalCaseInput,
} from "../index.js";
import { EvalEngineError } from "./errors.js";

export interface EvalIngestionItem {
  externalId: string;
  input: EvalCaseInput;
  expected?: EvalCaseExpected;
  tags?: readonly string[];
  metadata?: Record<string, unknown>;
}

export interface EvalIngestionContext {
  signal?: AbortSignal;
  datasetId?: string;
  metadata?: Record<string, unknown>;
}

export interface EvalIngestionAdapter<TSource = unknown> {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  ingest(
    source: TSource,
    ctx?: EvalIngestionContext,
  ): Promise<readonly EvalIngestionItem[]> | readonly EvalIngestionItem[];
}

export interface CreateJsonlIngestionAdapterOptions {
  id?: string;
  name?: string;
  description?: string;
}

export interface CreateRecordMapperAdapterOptions<TRecord> {
  id: string;
  name: string;
  description?: string;
  mapRecord: (
    record: TRecord,
    index: number,
    ctx: EvalIngestionContext,
  ) => EvalIngestionItem | null | undefined | Promise<EvalIngestionItem | null | undefined>;
}

function isIterable<T>(value: unknown): value is Iterable<T> {
  return (
    value !== null &&
    value !== undefined &&
    typeof value !== "string" &&
    typeof (value as { [Symbol.iterator]?: unknown })[Symbol.iterator] === "function"
  );
}

function isAsyncIterable<T>(value: unknown): value is AsyncIterable<T> {
  return (
    value !== null &&
    value !== undefined &&
    typeof (value as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function"
  );
}

/**
 * Ingestion adapter that parses newline-delimited JSON (JSONL) payloads into
 * deduplicated `EvalIngestionItem[]` keyed by `externalId`.
 */
export function createJsonlIngestionAdapter(
  options: CreateJsonlIngestionAdapterOptions = {},
): EvalIngestionAdapter<string> {
  return {
    id: options.id ?? "jsonl",
    name: options.name ?? "JSONL Import",
    ...(options.description !== undefined ? { description: options.description } : {}),
    async ingest(source: string, ctx: EvalIngestionContext = {}): Promise<EvalIngestionItem[]> {
      if (ctx.signal?.aborted) {
        throw new EvalEngineError({
          code: "cancelled",
          status: 499,
          message: "JSONL ingestion was cancelled.",
          retryable: false,
        });
      }
      if (typeof source !== "string") {
        throw new EvalEngineError({
          code: "bad_request",
          status: 400,
          message: "JSONL ingestion expects a string payload.",
          retryable: false,
        });
      }

      let drafts;
      try {
        drafts = parseEvalDatasetJsonl(source);
      } catch (err) {
        throw new EvalEngineError({
          code: "bad_request",
          status: 400,
          message: err instanceof Error ? err.message : "Invalid JSONL payload.",
          retryable: false,
          cause: err,
        });
      }

      const byExternalId = new Map<string, EvalIngestionItem>();
      for (let i = 0; i < drafts.length; i += 1) {
        const draft = drafts[i]!;
        const trimmedExternalId =
          typeof draft.externalId === "string" ? draft.externalId.trim() : "";
        const trimmedId = typeof draft.id === "string" ? draft.id.trim() : "";
        const externalId =
          trimmedExternalId.length > 0
            ? trimmedExternalId
            : trimmedId.length > 0
              ? trimmedId
              : `jsonl-${i + 1}`;
        const item: EvalIngestionItem = {
          externalId,
          input: draft.input,
          ...(draft.expected !== undefined ? { expected: draft.expected } : {}),
          ...(draft.tags !== undefined ? { tags: [...draft.tags] } : {}),
          ...(draft.metadata !== undefined ? { metadata: draft.metadata } : {}),
        };
        byExternalId.set(externalId, item);
      }

      return Array.from(byExternalId.values());
    },
  };
}

/**
 * Ingestion adapter that maps arbitrary host application records into `EvalIngestionItem[]`,
 * skipping `null`/`undefined` returns and deduplicating by `externalId` (latest record wins,
 * preserving first-seen order).
 */
export function createRecordMapperAdapter<TRecord>(
  options: CreateRecordMapperAdapterOptions<TRecord>,
): EvalIngestionAdapter<Iterable<TRecord> | AsyncIterable<TRecord>> {
  return {
    id: options.id,
    name: options.name,
    ...(options.description !== undefined ? { description: options.description } : {}),
    async ingest(
      source: Iterable<TRecord> | AsyncIterable<TRecord>,
      ctx: EvalIngestionContext = {},
    ): Promise<EvalIngestionItem[]> {
      if (ctx.signal?.aborted) {
        throw new EvalEngineError({
          code: "cancelled",
          status: 499,
          message: "Record ingestion was cancelled.",
          retryable: false,
        });
      }

      const byExternalId = new Map<string, EvalIngestionItem>();

      const processRecord = async (record: TRecord, index: number): Promise<void> => {
        if (ctx.signal?.aborted) {
          throw new EvalEngineError({
            code: "cancelled",
            status: 499,
            message: "Record ingestion was cancelled.",
            retryable: false,
          });
        }
        const mapped = await options.mapRecord(record, index, ctx);
        if (mapped === null || mapped === undefined) {
          return;
        }
        if (typeof mapped.externalId !== "string" || mapped.externalId.trim().length === 0) {
          throw new EvalEngineError({
            code: "bad_request",
            status: 400,
            message: "Mapped ingestion item must include a non-empty externalId.",
            retryable: false,
          });
        }
        const externalId = mapped.externalId.trim();
        byExternalId.set(
          externalId,
          externalId === mapped.externalId ? mapped : { ...mapped, externalId },
        );
      };

      if (isIterable<TRecord>(source)) {
        let index = 0;
        for (const record of source) {
          await processRecord(record, index);
          index += 1;
        }
        return Array.from(byExternalId.values());
      }

      if (isAsyncIterable<TRecord>(source)) {
        let index = 0;
        for await (const record of source) {
          await processRecord(record, index);
          index += 1;
        }
        return Array.from(byExternalId.values());
      }

      throw new EvalEngineError({
        code: "bad_request",
        status: 400,
        message: "Record mapper ingestion expects an iterable or async iterable source.",
        retryable: false,
      });
    },
  };
}
