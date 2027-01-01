import {
  createEvalSSEParser,
  EVAL_PROTOCOL_HEADER,
  EVAL_PROTOCOL_VERSION,
} from "./protocol.js";
import { evalEndpoints } from "./endpoints.js";
import type { EvalCustomScorerDescriptor } from "./custom-scorers.js";
import type { EvalScorerSource } from "./scorer-source.js";
import type {
  EvalBaselineComparison,
  EvalCase,
  EvalCaseDraft,
  EvalClient,
  EvalConcordanceMetrics,
  EvalDataset,
  EvalDatasetInput,
  EvalEvent,
  EvalHumanReview,
  EvalHumanReviewInput,
  EvalIngestionSummary,
  EvalRun,
  EvalRunDetail,
  EvalScorerPreviewRequest,
  EvalScorerPreviewResult,
  EvalScorerSpec,
  EvalStartRunRequest,
  EvalTargetDescriptor,
} from "./types.js";

/**
 * Request headers for an Eval Client: a static `HeadersInit`, or a function resolved before every request.
 *
 * Use the function form for short-lived credentials such as refreshed bearer tokens.
 */
export type EvalHeadersOption =
  | HeadersInit
  | (() => HeadersInit | Promise<HeadersInit>);

/** Options for {@link createEvalClient}. */
export interface CreateEvalClientOptions {
  /**
   * Eval root URL (e.g. `"/api/eval"`). Wins over `apiBase` when both are given;
   * trailing slashes are ignored.
   *
   * @default undefined — uses `evalEndpoints(apiBase).base`.
   */
  baseUrl?: string;
  /**
   * API Base the eval root is derived from when `baseUrl` is omitted.
   *
   * @default "/api"
   */
  apiBase?: string;
  /**
   * Fetch implementation used for every request.
   *
   * @default globalThis.fetch
   */
  fetch?: typeof globalThis.fetch;
  /**
   * Extra request headers, or a (possibly async) function resolving them per request.
   *
   * @default undefined
   */
  headers?: EvalHeadersOption;
  /**
   * `RequestInit.credentials` applied to every request.
   *
   * @default undefined — the `fetch` default (`"same-origin"` in browsers).
   */
  credentials?: RequestCredentials;
}

/**
 * Error raised by {@link EvalClient} methods when the Eval Handler answers with a non-2xx status or an incompatible stream.
 *
 * The message and `code` come from the JSON error body (`{ error: { code, message } }`,
 * `{ error }` or `{ code, message }`) when present, else from a short single-line plain-text body or
 * the HTTP status. At most 65,536 bytes of the body are read.
 */
export class EvalClientError extends Error {
  /** HTTP status of the failed response. */
  readonly status: number;
  /** Machine-readable error code from the response body, or `"invalid_content_type"` / `"protocol_mismatch"` for incompatible streams. */
  readonly code?: string;

  /**
   * Creates the error for a failed Eval Client request.
   * @param message - Human-readable error message.
   * @param status - HTTP status of the failed response.
   * @param code - Machine-readable error code, when the server sent one.
   */
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "EvalClientError";
    this.status = status;
    if (code !== undefined) {
      this.code = code;
    }
  }
}

type FetchFn = (...args: Parameters<typeof globalThis.fetch>) => ReturnType<typeof globalThis.fetch>;

const MAX_ERROR_RESPONSE_BYTES = 65_536;
const MAX_ERROR_MESSAGE_CHARS = 200;

const defaultFetch: FetchFn = (input, init) => globalThis.fetch(input, init);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function resolveHeaders(
  headerOption: EvalHeadersOption | undefined,
  extra?: Record<string, string>,
): Promise<Headers> {
  const baseHeaders =
    typeof headerOption === "function" ? await headerOption() : headerOption;
  const headers = new Headers(baseHeaders);
  if (extra !== undefined) {
    for (const [key, value] of Object.entries(extra)) {
      headers.set(key, value);
    }
  }
  return headers;
}

/** Reads an error body as text, or resolves to `""` when it is too large or unreadable. */
async function readErrorText(response: Response): Promise<string> {
  try {
    if (response.body === null) {
      return "";
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let totalBytes = 0;
    let text = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        return text + decoder.decode();
      }
      totalBytes += value.byteLength;
      if (totalBytes > MAX_ERROR_RESPONSE_BYTES) {
        void reader.cancel().catch(() => {});
        return "";
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return "";
  }
}

/** Whether a non-JSON error body is safe to show as a message, unlike an HTML page or stack trace. */
function isShortPlainText(text: string, contentType: string | null): boolean {
  return (
    (contentType === null || /^\s*text\/plain\s*(;|$)/i.test(contentType)) &&
    text.length > 0 &&
    text.length <= MAX_ERROR_MESSAGE_CHARS &&
    !text.startsWith("<") &&
    !/[\p{Cc}\u2028\u2029]/u.test(text)
  );
}

async function parseErrorResponse(response: Response): Promise<EvalClientError> {
  const fallback = `Eval request failed: HTTP ${response.status}${
    response.statusText ? ` ${response.statusText}` : ""
  }`;
  const text = await readErrorText(response);

  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed)) {
      if (isRecord(parsed.error) && typeof parsed.error.message === "string") {
        const code = typeof parsed.error.code === "string" ? parsed.error.code : undefined;
        return new EvalClientError(parsed.error.message, response.status, code);
      }
      if (typeof parsed.error === "string") {
        return new EvalClientError(parsed.error, response.status);
      }
      if (typeof parsed.message === "string") {
        const code = typeof parsed.code === "string" ? parsed.code : undefined;
        return new EvalClientError(parsed.message, response.status, code);
      }
    }
  } catch {
    const message = text.trim();
    return new EvalClientError(
      isShortPlainText(message, response.headers.get("content-type")) ? message : fallback,
      response.status,
    );
  }

  return new EvalClientError(text, response.status);
}

/**
 * Creates an isomorphic Eval Client for an Eval Handler mounted at `baseUrl` or `evalEndpoints(apiBase).base` (`"/api/eval"` by default).
 *
 * @param options - Base URL or API Base, `fetch` implementation, headers and credentials.
 * @returns An {@link EvalClient} whose methods send JSON requests and stream Eval Events over SSE.
 * @remarks Throws a `TypeError` at creation when `baseUrl` is omitted and `apiBase` contains `?` or `#`.
 * Client requests reject with {@link EvalClientError} when the Eval Handler answers with a non-2xx status, or when {@link EvalClient.streamRun} receives a response that is not an Eval Protocol stream.
 * Isomorphic: runs in browsers, Node, Bun and edge runtimes with a Fetch-standard `fetch`.
 * Pair it with `createEvalHandler` from `@pelen/kit/eval/server`.
 * @example
 * ```ts
 * import { createEvalClient, EvalClientError } from "@pelen/kit/eval";
 *
 * const client = createEvalClient({
 *   baseUrl: "https://example.com/api/eval",
 *   headers: async () => ({ authorization: `Bearer ${process.env.EVAL_API_TOKEN}` }),
 * });
 *
 * try {
 *   const [dataset] = await client.listDatasets();
 *   if (dataset !== undefined) {
 *     const run = await client.startRun({ datasetId: dataset.id, targetId: "support-bot" });
 *     for await (const event of client.streamRun(run.id)) {
 *       if (event.type === "case_result") console.log(event.result.caseId, event.result.status);
 *     }
 *   }
 * } catch (error) {
 *   if (error instanceof EvalClientError) console.error(error.status, error.code);
 * }
 * ```
 */
export function createEvalClient(options: CreateEvalClientOptions = {}): EvalClient {
  const baseUrl = (options.baseUrl ?? evalEndpoints(options.apiBase).base).replace(/\/+$/, "");
  const getFetch = (): FetchFn => options.fetch ?? defaultFetch;

  async function requestJson<T>(
    path: string,
    init: {
      method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
      body?: unknown;
      signal?: AbortSignal;
    },
  ): Promise<T> {
    const extra: Record<string, string> = { accept: "application/json" };
    if (init.body !== undefined) {
      extra["content-type"] = "application/json";
    }
    const headers = await resolveHeaders(options.headers, extra);

    const response = await getFetch()(`${baseUrl}${path}`, {
      method: init.method,
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      ...(options.credentials !== undefined ? { credentials: options.credentials } : {}),
      ...(init.signal !== undefined ? { signal: init.signal } : {}),
    });

    if (!response.ok) {
      throw await parseErrorResponse(response);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  async function requestText(
    path: string,
    init: {
      method: "GET" | "POST";
      body?: string;
      contentType?: string;
      accept?: string;
      signal?: AbortSignal;
    },
  ): Promise<string> {
    const extra: Record<string, string> = {
      accept: init.accept ?? "text/plain",
    };
    if (init.contentType !== undefined) {
      extra["content-type"] = init.contentType;
    }
    const headers = await resolveHeaders(options.headers, extra);

    const response = await getFetch()(`${baseUrl}${path}`, {
      method: init.method,
      headers,
      ...(init.body !== undefined ? { body: init.body } : {}),
      ...(options.credentials !== undefined ? { credentials: options.credentials } : {}),
      ...(init.signal !== undefined ? { signal: init.signal } : {}),
    });

    if (!response.ok) {
      throw await parseErrorResponse(response);
    }

    return response.text();
  }

  async function* streamRun(
    runId: string,
    signal?: AbortSignal,
  ): AsyncIterable<EvalEvent> {
    if (signal?.aborted) {
      return;
    }

    const headers = await resolveHeaders(options.headers, {
      accept: "text/event-stream",
      [EVAL_PROTOCOL_HEADER]: String(EVAL_PROTOCOL_VERSION),
    });

    let response: Response;
    try {
      response = await getFetch()(
        `${baseUrl}/runs/${encodeURIComponent(runId)}/stream`,
        {
          method: "GET",
          headers,
          ...(options.credentials !== undefined
            ? { credentials: options.credentials }
            : {}),
          ...(signal !== undefined ? { signal } : {}),
        },
      );
    } catch (err) {
      if (signal?.aborted) {
        return;
      }
      throw err;
    }

    if (signal?.aborted) {
      await response.body?.cancel().catch(() => {});
      return;
    }

    if (!response.ok) {
      throw await parseErrorResponse(response);
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("text/event-stream")) {
      await response.body?.cancel().catch(() => {});
      throw new EvalClientError(
        `Expected text/event-stream response, received "${contentType || "missing content-type"}"`,
        response.status,
        "invalid_content_type",
      );
    }

    const protocolHeader = response.headers.get(EVAL_PROTOCOL_HEADER);
    if (
      protocolHeader !== null &&
      protocolHeader.trim() !== String(EVAL_PROTOCOL_VERSION)
    ) {
      await response.body?.cancel().catch(() => {});
      throw new EvalClientError(
        `Unsupported eval protocol version "${protocolHeader}" (expected "${EVAL_PROTOCOL_VERSION}")`,
        response.status,
        "protocol_mismatch",
      );
    }

    if (response.body === null) {
      return;
    }

    const reader = response.body.getReader();
    const queue: EvalEvent[] = [];
    let parseError: Error | undefined;
    const parser = createEvalSSEParser({
      onEvent: (event) => {
        queue.push(event);
      },
      onError: (err) => {
        if (parseError === undefined) {
          parseError = err;
        }
      },
    });

    let doneReading = false;
    const onAbort = (): void => {
      void reader.cancel().catch(() => {});
    };

    if (signal !== undefined) {
      if (signal.aborted) {
        await reader.cancel().catch(() => {});
        try {
          reader.releaseLock();
        } catch {
          // Lock already released.
        }
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    try {
      while (!signal?.aborted) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch (err) {
          if (signal?.aborted) {
            return;
          }
          throw err;
        }
        if (chunk.done) {
          doneReading = true;
          break;
        }
        parser.feed(chunk.value);
        while (queue.length > 0) {
          const next = queue.shift();
          if (next !== undefined) {
            yield next;
            if (signal?.aborted) {
              return;
            }
          }
        }
        if (parseError !== undefined) {
          throw parseError;
        }
      }

      if (doneReading && !signal?.aborted) {
        parser.flush();
        while (queue.length > 0) {
          const next = queue.shift();
          if (next !== undefined) {
            yield next;
            if (signal?.aborted) {
              return;
            }
          }
        }
        if (parseError !== undefined) {
          throw parseError;
        }
      }
    } finally {
      signal?.removeEventListener("abort", onAbort);
      if (!doneReading) {
        void reader.cancel().catch(() => {});
      }
      try {
        reader.releaseLock();
      } catch {
        // Lock already released.
      }
    }
  }

  return {
    listDatasets: (signal) => requestJson<EvalDataset[]>("/datasets", { method: "GET", signal }),
    getDataset: (datasetId, signal) =>
      requestJson<EvalDataset>(`/datasets/${encodeURIComponent(datasetId)}`, {
        method: "GET",
        signal,
      }),
    createDataset: (input: EvalDatasetInput, signal) =>
      requestJson<EvalDataset>("/datasets", { method: "POST", body: input, signal }),
    deleteDataset: (datasetId, signal) =>
      requestJson<void>(`/datasets/${encodeURIComponent(datasetId)}`, {
        method: "DELETE",
        signal,
      }),
    listCases: (datasetId, signal) =>
      requestJson<EvalCase[]>(`/datasets/${encodeURIComponent(datasetId)}/cases`, {
        method: "GET",
        signal,
      }),
    upsertCases: (datasetId, cases: readonly EvalCaseDraft[], signal) =>
      requestJson<EvalCase[]>(`/datasets/${encodeURIComponent(datasetId)}/cases`, {
        method: "POST",
        body: { cases },
        signal,
      }),
    deleteCase: (datasetId, caseId, signal) =>
      requestJson<void>(
        `/datasets/${encodeURIComponent(datasetId)}/cases/${encodeURIComponent(caseId)}`,
        { method: "DELETE", signal },
      ),
    importJsonl: (datasetId, jsonl, signal) =>
      requestJson<{ dataset: EvalDataset; imported: number }>(
        `/datasets/${encodeURIComponent(datasetId)}/import.jsonl`,
        { method: "POST", body: { jsonl }, signal },
      ),
    exportJsonl: (datasetId, signal) =>
      requestText(`/datasets/${encodeURIComponent(datasetId)}/export.jsonl`, {
        method: "GET",
        accept: "application/x-ndjson, text/plain;q=0.9",
        signal,
      }),
    ingest: (datasetId, adapterId, source, signal) =>
      requestJson<EvalIngestionSummary>(
        `/datasets/${encodeURIComponent(datasetId)}/ingest/${encodeURIComponent(adapterId)}`,
        { method: "POST", body: { source }, signal },
      ),
    listScorers: (signal) =>
      requestJson<EvalScorerSpec[]>("/scorers", { method: "GET", signal }),
    saveScorer: (scorer, signal) =>
      requestJson<EvalScorerSpec>("/scorers", { method: "POST", body: scorer, signal }),
    deleteScorer: (scorerId, signal) =>
      requestJson<void>(`/scorers/${encodeURIComponent(scorerId)}`, {
        method: "DELETE",
        signal,
      }),
    previewScorer: (request: EvalScorerPreviewRequest, signal) =>
      requestJson<EvalScorerPreviewResult>("/scorers/preview", {
        method: "POST",
        body: request,
        signal,
      }),
    listCustomScorers: (signal) =>
      requestJson<EvalCustomScorerDescriptor[]>("/custom-scorers", {
        method: "GET",
        signal,
      }),
    getScorerSource: (key, signal) =>
      requestJson<EvalScorerSource>(`/scorer-sources/${encodeURIComponent(key)}`, {
        method: "GET",
        signal,
      }),
    listTargets: (signal) =>
      requestJson<EvalTargetDescriptor[]>("/targets", { method: "GET", signal }),
    listRuns: (datasetId, signal) => {
      const qs =
        datasetId !== undefined
          ? `?datasetId=${encodeURIComponent(datasetId)}`
          : "";
      return requestJson<EvalRun[]>(`/runs${qs}`, { method: "GET", signal });
    },
    getRun: (runId, signal) =>
      requestJson<EvalRunDetail>(`/runs/${encodeURIComponent(runId)}`, {
        method: "GET",
        signal,
      }),
    startRun: (request: EvalStartRunRequest, signal) =>
      requestJson<EvalRun>("/runs", { method: "POST", body: request, signal }),
    cancelRun: (runId, signal) =>
      requestJson<EvalRun>(`/runs/${encodeURIComponent(runId)}/cancel`, {
        method: "POST",
        signal,
      }),
    streamRun,
    compareRuns: (baselineRunId, candidateRunId, signal) =>
      requestJson<EvalBaselineComparison>(
        `/compare?baseline=${encodeURIComponent(baselineRunId)}&candidate=${encodeURIComponent(candidateRunId)}`,
        { method: "GET", signal },
      ),
    pinBaseline: (datasetId, runId, signal) =>
      requestJson<EvalDataset>(
        `/datasets/${encodeURIComponent(datasetId)}/baseline`,
        { method: "PUT", body: { runId }, signal },
      ),
    listReviews: (runId, signal) =>
      requestJson<EvalHumanReview[]>(`/runs/${encodeURIComponent(runId)}/reviews`, {
        method: "GET",
        signal,
      }),
    submitReview: (runId, review: EvalHumanReviewInput, signal) =>
      requestJson<EvalHumanReview>(`/runs/${encodeURIComponent(runId)}/reviews`, {
        method: "POST",
        body: review,
        signal,
      }),
    getConcordance: (runId, signal) =>
      requestJson<EvalConcordanceMetrics>(
        `/runs/${encodeURIComponent(runId)}/concordance`,
        { method: "GET", signal },
      ),
  };
}
