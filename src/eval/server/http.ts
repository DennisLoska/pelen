import { createStandaloneOriginGuard, CROSS_ORIGIN_MESSAGE } from "../../ai/origin-guard.js";
import type { EvalModality, EvalScorerSpec } from "../index.js";
import type { EvalEngine } from "./engine.js";
import { readTextCapped } from "./body.js";
import { EvalEngineError } from "./errors.js";
import {
  authorizeEvalRequest,
  createEvalRunSSEResponse,
  evalErrorResponse,
  evalJsonErrorResponse,
  resolveEvalEngine,
  type EvalAuthorizeFn,
  type EvalEngineForRequest,
} from "./sse.js";
import type { EvalCaseListFilter } from "./stores/types.js";
import {
  badRequest,
  isRecord,
  VALID_MODALITIES,
  validateCaseDraft,
  validateDatasetInput,
  validateDatasetPatch,
  validateHumanReviewInput,
  validateScorerPreviewRequest,
  validateStartRunRequest,
} from "./validation.js";

const DEFAULT_BASE_PATH = "/api/eval";
const DEFAULT_MAX_BODY_BYTES = 2_097_152;
const DEFAULT_HEARTBEAT_MS = 15_000;

/**
 * Fetch-standard Eval Handler that serves every Eval Client endpoint, created by {@link createEvalHandler}.
 */
export type EvalHandler = (req: Request) => Promise<Response>;

/**
 * Options for {@link createEvalHandler}.
 */
export interface CreateEvalHandlerOptions {
  /** Eval Engine that serves every request, or a function that returns the one for a request. */
  engine: EvalEngine | EvalEngineForRequest;
  /**
   * URL path prefix the routes are mounted under; `""` or `"/"` mounts them at the root.
   *
   * @default "/api/eval"
   */
  basePath?: string;
  /** Called before each request to allow or reject it; every request is allowed when omitted. */
  authorize?: EvalAuthorizeFn;
  /**
   * Opt-in Origin Guard, checked before `authorize` and before the body is read.
   *
   * `{}` accepts only same-origin unsafe requests, `allowedOrigins` adds exact browser origins, and
   * `allowedHosts` restricts the request host on every method. Rejected requests get a `403`. Leave
   * it unset inside `createPelenServer`, which already applies its own Origin Guard.
   * @default undefined
   * No Origin Guard runs, so cross-origin requests are accepted.
   */
  csrf?:
    | false
    | {
        /**
         * Extra exact `http(s)://host[:port]` origins accepted on unsafe methods.
         * @default []
         */
        allowedOrigins?: readonly string[];
        /**
         * Exact `host` or `host:port` authorities accepted on every method.
         * @default undefined
         * Every host is accepted.
         */
        allowedHosts?: readonly string[];
      };
  /**
   * Maximum request body size in bytes, enforced before parsing.
   *
   * @default 2_097_152
   */
  maxBodyBytes?: number;
  /**
   * Interval in milliseconds between SSE `: keepalive` comment frames on run streams; `0` disables them.
   *
   * @default 15_000
   */
  heartbeatMs?: number;
  /** Called with unexpected (non-{@link EvalEngineError}) errors before they are masked. */
  onError?: (err: unknown) => void;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function noContentResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "cache-control": "no-store",
    },
  });
}

function methodNotAllowed(allow: string): Response {
  return evalJsonErrorResponse(405, "bad_request", "Method not allowed.", false, { allow });
}

function normalizeBasePath(basePath: string | undefined): string {
  const raw = (basePath ?? DEFAULT_BASE_PATH).trim();
  if (raw.length === 0 || raw === "/") {
    return "";
  }
  const withLeading = raw.startsWith("/") ? raw : `/${raw}`;
  return withLeading.replace(/\/+$/, "");
}

function decodePrefixSegment(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const value = decodeURIComponent(raw);
    if (value.includes("/") || value.includes("\\") || value === "." || value === "..") return null;
    return value;
  } catch {
    return null;
  }
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch (err) {
    throw new EvalEngineError({
      code: "bad_request",
      status: 400,
      message: "Malformed URL path segment.",
      cause: err,
    });
  }
}

function readTextBounded(req: Request, maxBytes: number): Promise<string> {
  return readTextCapped(
    req,
    maxBytes,
    () =>
      new EvalEngineError({
        code: "payload_too_large",
        status: 413,
        message: `Request body exceeds maximum allowed size of ${maxBytes} bytes.`,
      }),
  );
}

async function readJsonBody(req: Request, maxBytes: number): Promise<unknown> {
  const raw = await readTextBounded(req, maxBytes);
  if (raw.trim().length === 0) {
    throw new EvalEngineError({
      code: "bad_request",
      status: 400,
      message: "Request body must not be empty.",
    });
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new EvalEngineError({
      code: "bad_request",
      status: 400,
      message: "Invalid JSON request body.",
      cause: err,
    });
  }
}

function parseCaseFilter(searchParams: URLSearchParams): EvalCaseListFilter | undefined {
  const filter: EvalCaseListFilter = {};
  let hasAny = false;

  const tagParams = searchParams.getAll("tag").flatMap((t) =>
    t
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const tagsParam = searchParams.get("tags");
  if (tagsParam !== null) {
    for (const t of tagsParam.split(",")) {
      const trimmed = t.trim();
      if (trimmed.length > 0) {
        tagParams.push(trimmed);
      }
    }
  }
  if (tagParams.length > 0) {
    filter.tags = tagParams;
    hasAny = true;
  }

  const modality = searchParams.get("modality");
  if (modality !== null && modality.trim().length > 0) {
    if (!VALID_MODALITIES.has(modality as EvalModality)) {
      throw new EvalEngineError({
        code: "bad_request",
        status: 400,
        message: `Unsupported modality filter "${modality}".`,
      });
    }
    filter.modality = modality as EvalModality;
    hasAny = true;
  }

  const search = searchParams.get("search");
  if (search !== null && search.trim().length > 0) {
    filter.search = search;
    hasAny = true;
  }

  const limitRaw = searchParams.get("limit");
  if (limitRaw !== null && limitRaw.trim().length > 0) {
    const parsed = Number(limitRaw);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new EvalEngineError({
        code: "bad_request",
        status: 400,
        message: "Query parameter limit must be a non-negative integer.",
      });
    }
    filter.limit = parsed;
    hasAny = true;
  }

  return hasAny ? filter : undefined;
}

/**
 * Creates a Fetch-standard Eval Handler that exposes an Eval Engine as the REST and SSE API used by `createEvalClient`.
 *
 * @param options - Eval Engine, base path, authorization hook, body size limit, heartbeat interval and error callback.
 * @returns An {@link EvalHandler} that accepts a Fetch `Request` and resolves to a `Response`.
 * @remarks Routes under `basePath`: `/datasets` (with `/cases`, `/import.jsonl`, `/export.jsonl`, `/ingest/:adapterId` and `/baseline`), `/scorers` (with `/preview`), `/custom-scorers`, `/scorer-sources/:key` (read-only), `/targets`, `/runs` (with `/cancel`, `/stream`, `/reviews` and `/concordance`) and `/compare`. JSON responses use `cache-control: no-store`; errors are `{ error: { code, message, retryable } }` built by {@link sanitizeEvalError}, so internal errors never leak. Run streams follow the Eval Protocol like {@link createEvalSSEHandler}. Request bodies are decoded with `TextDecoder`. Throws a `TypeError` when `csrf` is invalid; requests its Origin Guard rejects get a `403` with code `forbidden`.
 * @example
 * ```ts
 * import { createEvalEngine, createEvalHandler } from "@pelen/kit/eval/server";
 * import { fileEvalStore } from "@pelen/kit/eval/fs";
 *
 * const engine = createEvalEngine({ store: fileEvalStore({ dir: "./data/evals" }) });
 * const handleEval = createEvalHandler({
 *   engine,
 *   basePath: "/api/eval",
 *   maxBodyBytes: 5_000_000,
 *   authorize: (req) => req.headers.get("authorization") === `Bearer ${process.env.EVAL_TOKEN}`,
 * });
 *
 * export default {
 *   fetch: (req: Request) =>
 *     new URL(req.url).pathname.startsWith("/api/eval")
 *       ? handleEval(req)
 *       : new Response("Not found", { status: 404 }),
 * };
 * ```
 */
export function createEvalHandler(options: CreateEvalHandlerOptions): EvalHandler {
  const originGuard = createStandaloneOriginGuard(options.csrf);
  const basePath = normalizeBasePath(options.basePath).split("/").slice(1).map(decodePrefixSegment);
  const maxBodyBytes =
    options.maxBodyBytes !== undefined &&
    Number.isFinite(options.maxBodyBytes) &&
    options.maxBodyBytes > 0
      ? Math.floor(options.maxBodyBytes)
      : DEFAULT_MAX_BODY_BYTES;
  const heartbeatMs =
    options.heartbeatMs !== undefined && Number.isFinite(options.heartbeatMs)
      ? Math.max(0, Math.floor(options.heartbeatMs))
      : DEFAULT_HEARTBEAT_MS;

  return async (req: Request): Promise<Response> => {
    if (!originGuard(req)) {
      try {
        void req.body?.cancel().catch(() => undefined);
      } catch {
        // Body may already be locked or disturbed.
      }
      return evalJsonErrorResponse(403, "forbidden", CROSS_ORIGIN_MESSAGE);
    }
    const denied = await authorizeEvalRequest(req, options.authorize, options.onError);
    if (denied !== undefined) {
      return denied;
    }

    try {
      const url = new URL(req.url);

      // Bad prefix encoding is a route miss. Invalid encoding inside the route remains a 400.
      const parts = url.pathname.split("/");
      if (parts[0] === "") parts.shift();
      else if (basePath.length > 0) return evalJsonErrorResponse(404, "not_found", "Not found.");
      if (!basePath.every((value, i) => value !== null && decodePrefixSegment(parts[i]) === value)) {
        return evalJsonErrorResponse(404, "not_found", "Not found.");
      }

      const segments = parts
        .slice(basePath.length)
        .filter((segment) => segment.length > 0)
        .map(decodeSegment);

      const method = req.method.toUpperCase();
      const engine = await resolveEvalEngine(options.engine, req);

      // /datasets
      if (segments.length === 1 && segments[0] === "datasets") {
        if (method === "GET") {
          return jsonResponse(await engine.listDatasets());
        }
        if (method === "POST") {
          const body = await readJsonBody(req, maxBodyBytes);
          const input = validateDatasetInput(body);
          const created = await engine.createDataset(input);
          return jsonResponse(created, 201);
        }
        return methodNotAllowed("GET, POST");
      }

      // /datasets/:datasetId
      if (segments.length === 2 && segments[0] === "datasets") {
        const datasetId = segments[1]!;
        if (method === "GET") {
          return jsonResponse(await engine.getDataset(datasetId));
        }
        if (method === "PUT") {
          const body = await readJsonBody(req, maxBodyBytes);
          const patch = validateDatasetPatch(body);
          return jsonResponse(await engine.updateDataset(datasetId, patch));
        }
        if (method === "DELETE") {
          await engine.deleteDataset(datasetId);
          return noContentResponse();
        }
        return methodNotAllowed("GET, PUT, DELETE");
      }

      // /datasets/:datasetId/cases
      if (segments.length === 3 && segments[0] === "datasets" && segments[2] === "cases") {
        const datasetId = segments[1]!;
        if (method === "GET") {
          const filter = parseCaseFilter(url.searchParams);
          return jsonResponse(await engine.listCases(datasetId, filter));
        }
        if (method === "POST") {
          const body = await readJsonBody(req, maxBodyBytes);
          const rawCases = Array.isArray(body)
            ? body
            : isRecord(body) && Array.isArray(body.cases)
              ? body.cases
              : null;
          if (rawCases === null) {
            throw badRequest('Request body must include a "cases" array.');
          }
          const cases = rawCases.map((draft, index) => validateCaseDraft(draft, `cases[${index}]`));
          return jsonResponse(await engine.upsertCases(datasetId, cases));
        }
        return methodNotAllowed("GET, POST");
      }

      // /datasets/:datasetId/cases/:caseId
      if (segments.length === 4 && segments[0] === "datasets" && segments[2] === "cases") {
        const datasetId = segments[1]!;
        const caseId = segments[3]!;
        if (method === "DELETE") {
          await engine.deleteCase(datasetId, caseId);
          return noContentResponse();
        }
        return methodNotAllowed("DELETE");
      }

      // /datasets/:datasetId/import.jsonl
      if (
        segments.length === 3 &&
        segments[0] === "datasets" &&
        segments[2] === "import.jsonl"
      ) {
        const datasetId = segments[1]!;
        if (method !== "POST") {
          return methodNotAllowed("POST");
        }
        const rawContentType = req.headers.get("content-type") ?? "";
        const mediaType = rawContentType.split(";")[0]?.trim().toLowerCase() ?? "";
        let jsonl: string;
        if (mediaType === "application/json") {
          const body = await readJsonBody(req, maxBodyBytes);
          if (!isRecord(body) || typeof body.jsonl !== "string") {
            throw badRequest('Request body must include a string "jsonl" field.');
          }
          jsonl = body.jsonl;
        } else {
          jsonl = await readTextBounded(req, maxBodyBytes);
        }
        return jsonResponse(await engine.importJsonl(datasetId, jsonl));
      }

      // /datasets/:datasetId/export.jsonl
      if (
        segments.length === 3 &&
        segments[0] === "datasets" &&
        segments[2] === "export.jsonl"
      ) {
        const datasetId = segments[1]!;
        if (method !== "GET") {
          return methodNotAllowed("GET");
        }
        const payload = await engine.exportJsonl(datasetId);
        return new Response(payload, {
          status: 200,
          headers: {
            "content-type": "application/x-ndjson; charset=utf-8",
            "cache-control": "no-store",
          },
        });
      }

      // /datasets/:datasetId/ingest/:adapterId
      if (segments.length === 4 && segments[0] === "datasets" && segments[2] === "ingest") {
        const datasetId = segments[1]!;
        const adapterId = segments[3]!;
        if (method !== "POST") {
          return methodNotAllowed("POST");
        }
        const body = await readJsonBody(req, maxBodyBytes);
        const source = isRecord(body) && "source" in body ? body.source : body;
        return jsonResponse(await engine.ingest(datasetId, adapterId, source, req.signal));
      }

      // /datasets/:datasetId/baseline
      if (segments.length === 3 && segments[0] === "datasets" && segments[2] === "baseline") {
        const datasetId = segments[1]!;
        if (method !== "PUT") {
          return methodNotAllowed("PUT");
        }
        const body = await readJsonBody(req, maxBodyBytes);
        if (
          !isRecord(body) ||
          !("runId" in body) ||
          (body.runId !== null && typeof body.runId !== "string")
        ) {
          throw badRequest('Request body must include "runId" (string or null).');
        }
        return jsonResponse(await engine.pinBaseline(datasetId, body.runId));
      }

      // /scorers
      if (segments.length === 1 && segments[0] === "scorers") {
        if (method === "GET") {
          return jsonResponse(await engine.listScorers());
        }
        if (method === "POST") {
          const body = await readJsonBody(req, maxBodyBytes);
          return jsonResponse(await engine.saveScorer(body as EvalScorerSpec));
        }
        return methodNotAllowed("GET, POST");
      }

      // /scorers/preview
      if (segments.length === 2 && segments[0] === "scorers" && segments[1] === "preview") {
        if (method !== "POST") {
          return methodNotAllowed("POST");
        }
        const body = await readJsonBody(req, maxBodyBytes);
        const previewRequest = validateScorerPreviewRequest(body);
        return jsonResponse(await engine.previewScorer(previewRequest, req.signal));
      }

      // /scorers/:scorerId
      if (segments.length === 2 && segments[0] === "scorers") {
        const scorerId = segments[1]!;
        if (method === "GET") {
          return jsonResponse(await engine.getScorer(scorerId));
        }
        if (method === "PUT") {
          const body = await readJsonBody(req, maxBodyBytes);
          if (!isRecord(body)) {
            throw badRequest("Scorer payload must be a JSON object.");
          }
          return jsonResponse(
            await engine.saveScorer({ ...body, id: scorerId } as unknown as EvalScorerSpec),
          );
        }
        if (method === "DELETE") {
          await engine.deleteScorer(scorerId);
          return noContentResponse();
        }
        return methodNotAllowed("GET, PUT, DELETE");
      }

      // /custom-scorers
      if (segments.length === 1 && segments[0] === "custom-scorers") {
        if (method !== "GET") {
          return methodNotAllowed("GET");
        }
        return jsonResponse(engine.listCustomScorers());
      }

      // /scorer-sources/:key
      if (segments.length === 2 && segments[0] === "scorer-sources") {
        if (method !== "GET") {
          return methodNotAllowed("GET");
        }
        return jsonResponse(await engine.getScorerSource(segments[1]!));
      }

      // /targets
      if (segments.length === 1 && segments[0] === "targets") {
        if (method !== "GET") {
          return methodNotAllowed("GET");
        }
        return jsonResponse(engine.listTargets());
      }

      // /runs
      if (segments.length === 1 && segments[0] === "runs") {
        if (method === "GET") {
          const datasetId = url.searchParams.get("datasetId") ?? undefined;
          return jsonResponse(await engine.listRuns(datasetId));
        }
        if (method === "POST") {
          const body = await readJsonBody(req, maxBodyBytes);
          const startRequest = validateStartRunRequest(body);
          const started = await engine.startRun(startRequest);
          return jsonResponse(started, 201);
        }
        return methodNotAllowed("GET, POST");
      }

      // /runs/:runId
      if (segments.length === 2 && segments[0] === "runs") {
        const runId = segments[1]!;
        if (method === "GET") {
          return jsonResponse(await engine.getRun(runId));
        }
        if (method === "DELETE") {
          await engine.deleteRun(runId);
          return noContentResponse();
        }
        return methodNotAllowed("GET, DELETE");
      }

      // /runs/:runId/cancel
      if (segments.length === 3 && segments[0] === "runs" && segments[2] === "cancel") {
        const runId = segments[1]!;
        if (method !== "POST") {
          return methodNotAllowed("POST");
        }
        return jsonResponse(await engine.cancelRun(runId));
      }

      // /runs/:runId/stream
      if (segments.length === 3 && segments[0] === "runs" && segments[2] === "stream") {
        const runId = segments[1]!;
        if (method !== "GET") {
          return methodNotAllowed("GET");
        }
        const detail = await engine.getRun(runId);
        return createEvalRunSSEResponse(engine, detail, req, heartbeatMs);
      }

      // /runs/:runId/reviews
      if (segments.length === 3 && segments[0] === "runs" && segments[2] === "reviews") {
        const runId = segments[1]!;
        if (method === "GET") {
          return jsonResponse(await engine.listReviews(runId));
        }
        if (method === "POST") {
          const body = await readJsonBody(req, maxBodyBytes);
          const reviewInput = validateHumanReviewInput(body);
          const review = await engine.submitReview(runId, reviewInput);
          return jsonResponse(review, 201);
        }
        return methodNotAllowed("GET, POST");
      }

      // /runs/:runId/concordance
      if (segments.length === 3 && segments[0] === "runs" && segments[2] === "concordance") {
        const runId = segments[1]!;
        if (method !== "GET") {
          return methodNotAllowed("GET");
        }
        return jsonResponse(await engine.getConcordance(runId));
      }

      // /compare?baseline=...&candidate=...
      if (segments.length === 1 && segments[0] === "compare") {
        if (method !== "GET") {
          return methodNotAllowed("GET");
        }
        const baseline = url.searchParams.get("baseline")?.trim() ?? "";
        const candidate = url.searchParams.get("candidate")?.trim() ?? "";
        if (baseline.length === 0 || candidate.length === 0) {
          throw badRequest('Query parameters "baseline" and "candidate" are required.');
        }
        return jsonResponse(await engine.compareRuns(baseline, candidate));
      }

      return evalJsonErrorResponse(404, "not_found", "Not found.");
    } catch (err) {
      return evalErrorResponse(err, options.onError);
    }
  };
}
