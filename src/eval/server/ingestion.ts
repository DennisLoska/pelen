import {
  parseEvalDatasetJsonl,
  type EvalCaseExpected,
  type EvalCaseInput,
} from "../index.js";
import { EvalEngineError } from "./errors.js";

/**
 * One Eval Case produced by an Eval Ingestion Adapter, keyed by a stable `externalId` for repeatable synchronization.
 */
export interface EvalIngestionItem {
  /** Stable key from the source system; re-ingesting the same key updates the existing case. */
  externalId: string;
  /** Case input sent to the Eval Target. */
  input: EvalCaseInput;
  /** Optional ground truth for scorers. */
  expected?: EvalCaseExpected;
  /** Tags used to filter cases and runs. */
  tags?: readonly string[];
  /** Free-form metadata stored on the case. */
  metadata?: Record<string, unknown>;
}

/**
 * Context passed to {@link EvalIngestionAdapter.ingest}.
 */
export interface EvalIngestionContext {
  /** Aborts the ingestion. */
  signal?: AbortSignal;
  /** Id of the Eval Dataset being ingested into; set by {@link EvalEngine.ingest}. */
  datasetId?: string;
  /** Free-form metadata from the caller. */
  metadata?: Record<string, unknown>;
}

/**
 * Host-supplied mapping boundary that converts external records into Eval Cases with stable `externalId` keys.
 *
 * @typeParam TSource - Type of the source payload the adapter accepts.
 * @remarks Register adapters in {@link CreateEvalEngineOptions.adapters} and run them with {@link EvalEngine.ingest}, or build one with {@link createJsonlIngestionAdapter} or {@link createRecordMapperAdapter}.
 */
export interface EvalIngestionAdapter<TSource = unknown> {
  /** Adapter id passed to {@link EvalEngine.ingest}. */
  readonly id: string;
  /** Human-readable adapter name. */
  readonly name: string;
  /** Optional longer description shown in tooling. */
  readonly description?: string;
  /** Converts a source payload into ingestion items; rejecting aborts the whole ingestion. */
  ingest(
    source: TSource,
    ctx?: EvalIngestionContext,
  ): Promise<readonly EvalIngestionItem[]> | readonly EvalIngestionItem[];
}

/**
 * Options for {@link createJsonlIngestionAdapter}.
 */
export interface CreateJsonlIngestionAdapterOptions {
  /**
   * Adapter id passed to {@link EvalEngine.ingest}.
   *
   * @default "jsonl"
   */
  id?: string;
  /**
   * Human-readable adapter name.
   *
   * @default "JSONL Import"
   */
  name?: string;
  /**
   * Longer description shown in tooling.
   *
   * @default undefined — the adapter has no description.
   */
  description?: string;
}

/**
 * Options for {@link createRecordMapperAdapter}.
 *
 * @typeParam TRecord - Type of one source record.
 */
export interface CreateRecordMapperAdapterOptions<TRecord> {
  /** Adapter id passed to {@link EvalEngine.ingest}. */
  id: string;
  /** Human-readable adapter name. */
  name: string;
  /**
   * Longer description shown in tooling.
   *
   * @default undefined — the adapter has no description.
   */
  description?: string;
  /** Called for each record; return `null` or `undefined` to skip it. */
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
 * Creates an Eval Ingestion Adapter that parses a JSONL string of case drafts into ingestion items.
 *
 * @param options - Adapter id, name and description.
 * @returns An {@link EvalIngestionAdapter} that accepts a JSONL string.
 * @throws {@link EvalEngineError} `ingest` rejects with code `bad_request` for a non-string or malformed payload, or `cancelled` when the signal is already aborted.
 * @remarks Each line's `externalId` is used, falling back to its `id` and then to `jsonl-<n>`, where `n` is the record's 1-based position among parsed records (blank lines are skipped, so `n` is not the line number); duplicate keys keep the last record.
 * @example
 * ```ts
 * import { createEvalEngine, createJsonlIngestionAdapter } from "@pelen/kit/eval/server";
 *
 * const engine = createEvalEngine({ adapters: [createJsonlIngestionAdapter()] });
 * const dataset = await engine.createDataset({ name: "Imported" });
 * const jsonl = '{"externalId":"t-1","input":{"prompt":"Hi"},"expected":{"text":"Hello"}}';
 * const summary = await engine.ingest(dataset.id, "jsonl", jsonl);
 * console.log(summary.inserted, summary.updated);
 * ```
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
 * Creates an Eval Ingestion Adapter that maps host application records into ingestion items.
 *
 * @typeParam TRecord - Type of one source record.
 * @param options - Adapter id, name, description and the `mapRecord` callback.
 * @returns An {@link EvalIngestionAdapter} that accepts an iterable or async iterable of records.
 * @throws {@link EvalEngineError} `ingest` rejects with code `bad_request` when a mapped item has an empty `externalId` or the source is not iterable, or `cancelled` when the signal aborts.
 * @remarks Records are mapped sequentially. Duplicate `externalId` values keep the latest item in first-seen order.
 * @example
 * ```ts
 * import { createRecordMapperAdapter } from "@pelen/kit/eval/server";
 *
 * interface Ticket {
 *   id: number;
 *   question: string;
 *   resolution?: string;
 * }
 *
 * const tickets = createRecordMapperAdapter<Ticket>({
 *   id: "tickets",
 *   name: "Support tickets",
 *   mapRecord: (ticket) =>
 *     ticket.resolution === undefined
 *       ? null
 *       : {
 *           externalId: `ticket-${ticket.id}`,
 *           input: { prompt: ticket.question },
 *           expected: { text: ticket.resolution },
 *         },
 * });
 * ```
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
