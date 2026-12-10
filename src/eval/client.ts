import {
  createEvalSSEParser,
  EVAL_PROTOCOL_HEADER,
  EVAL_PROTOCOL_VERSION,
} from "./protocol.js";
import { evalEndpoints } from "./endpoints.js";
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

export type EvalHeadersOption =
  | HeadersInit
  | (() => HeadersInit | Promise<HeadersInit>);

/** Options for {@link createEvalClient}. */
export interface CreateEvalClientOptions {
  /**
   * Eval root URL (e.g. `"/api/eval"`). Wins over `apiBase` when both are given;
   * trailing slashes are ignored.
   *
   * @default evalEndpoints(apiBase).base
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
   * @default undefined (the fetch default)
   */
  credentials?: RequestCredentials;
}

export class EvalClientError extends Error {
  readonly status: number;
  readonly code?: string;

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

async function parseErrorResponse(response: Response): Promise<EvalClientError> {
  const fallback = `Eval request failed: HTTP ${response.status}${
    response.statusText ? ` ${response.statusText}` : ""
  }`;
  let text: string;
  try {
    text = await response.text();
  } catch {
    return new EvalClientError(fallback, response.status);
  }

  if (text.length === 0) {
    return new EvalClientError(fallback, response.status);
  }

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
    // Non-JSON error body; fall through to plain text.
  }

  return new EvalClientError(text, response.status);
}

/**
 * Creates a Fetch-based `EvalClient` communicating with a `pelen/eval/server` HTTP/SSE endpoint.
 *
 * @param options - Endpoint, fetch, headers and credentials overrides.
 * @default {}
 * @returns An `EvalClient` rooted at `options.baseUrl`, or at `evalEndpoints(options.apiBase).base`
 *   (`"/api/eval"` by default).
 * @throws {TypeError} At creation, when `baseUrl` is omitted and `apiBase` contains `?` or `#`.
 * @example
 * ```ts
 * import { createEvalClient } from "@pelen/kit/eval";
 *
 * const client = createEvalClient(); // requests go to "/api/eval/*"
 * const datasets = await client.listDatasets();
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
        await reader.cancel().catch(() => {});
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
