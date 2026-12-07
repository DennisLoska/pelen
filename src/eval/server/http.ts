import type {
  EvalCaseDraft,
  EvalDatasetInput,
  EvalHumanReviewInput,
  EvalHumanVerdict,
  EvalModality,
  EvalScorerPreviewRequest,
  EvalScorerSpec,
  EvalStartRunRequest,
} from "../index.js";
import type { EvalEngine } from "./engine.js";
import { EvalEngineError } from "./errors.js";
import {
  authorizeEvalRequest,
  createEvalRunSSEResponse,
  evalErrorResponse,
  evalJsonErrorResponse,
  type EvalAuthorizeFn,
} from "./sse.js";
import type { EvalCaseListFilter } from "./stores/types.js";

const DEFAULT_BASE_PATH = "/api/eval";
const DEFAULT_MAX_BODY_BYTES = 2_097_152;
const DEFAULT_HEARTBEAT_MS = 15_000;

const VALID_MODALITIES: ReadonlySet<EvalModality> = new Set([
  "text",
  "image",
  "audio",
  "video",
  "transition",
  "json",
  "trace",
]);

const VALID_HUMAN_VERDICTS: ReadonlySet<EvalHumanVerdict> = new Set(["pass", "fail", "skip"]);

export type EvalHandler = (req: Request) => Promise<Response>;

export interface CreateEvalHandlerOptions {
  engine: EvalEngine;
  basePath?: string;
  authorize?: EvalAuthorizeFn;
  maxBodyBytes?: number;
  heartbeatMs?: number;
  onError?: (err: unknown) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function badRequest(message: string): EvalEngineError {
  return new EvalEngineError({
    code: "bad_request",
    status: 400,
    message,
  });
}

function assertNonEmptyString(value: unknown, field: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw badRequest(`Field "${field}" must be a non-empty string.`);
  }
}

function assertOptionalString(value: unknown, field: string): void {
  if (value !== undefined && typeof value !== "string") {
    throw badRequest(`Field "${field}" must be a string.`);
  }
}

function assertOptionalRecord(value: unknown, field: string): void {
  if (value !== undefined && !isRecord(value)) {
    throw badRequest(`Field "${field}" must be an object.`);
  }
}

function assertOptionalFiniteNumber(value: unknown, field: string): void {
  if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value))) {
    throw badRequest(`Field "${field}" must be a finite number.`);
  }
}

function assertOptionalStringArray(value: unknown, field: string): void {
  if (value === undefined) {
    return;
  }
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw badRequest(`Field "${field}" must be an array of strings.`);
  }
}

function validateDatasetInputBody(body: unknown): EvalDatasetInput {
  if (!isRecord(body)) {
    throw badRequest("Dataset payload must be a JSON object.");
  }
  assertNonEmptyString(body.name, "name");
  assertOptionalString(body.description, "description");
  assertOptionalStringArray(body.tags, "tags");
  assertOptionalRecord(body.metadata, "metadata");
  return body as unknown as EvalDatasetInput;
}

function validateCaseDraft(draft: unknown, fieldPrefix: string): EvalCaseDraft {
  if (!isRecord(draft)) {
    throw badRequest(`${fieldPrefix} must be an object.`);
  }
  assertOptionalString(draft.id, `${fieldPrefix}.id`);
  assertOptionalString(draft.externalId, `${fieldPrefix}.externalId`);
  if (!isRecord(draft.input)) {
    throw badRequest(`${fieldPrefix}.input must be an object.`);
  }
  assertOptionalRecord(draft.expected, `${fieldPrefix}.expected`);
  assertOptionalStringArray(draft.tags, `${fieldPrefix}.tags`);
  assertOptionalRecord(draft.metadata, `${fieldPrefix}.metadata`);
  return draft as unknown as EvalCaseDraft;
}

function validateScorerPreviewBody(body: unknown): EvalScorerPreviewRequest {
  if (!isRecord(body)) {
    throw badRequest("Scorer preview payload must be a JSON object.");
  }
  if (!isRecord(body.scorer)) {
    throw badRequest('Field "scorer" must be an object.');
  }
  validateCaseDraft(body.caseDraft, "caseDraft");
  if (!isRecord(body.output)) {
    throw badRequest('Field "output" must be an object.');
  }
  return body as unknown as EvalScorerPreviewRequest;
}

function validateStartRunBody(body: unknown): EvalStartRunRequest {
  if (!isRecord(body)) {
    throw badRequest("Run start payload must be a JSON object.");
  }
  assertNonEmptyString(body.datasetId, "datasetId");
  assertNonEmptyString(body.targetId, "targetId");
  assertOptionalStringArray(body.scorerIds, "scorerIds");
  assertOptionalString(body.label, "label");
  assertOptionalRecord(body.metadata, "metadata");
  if (body.config !== undefined) {
    if (!isRecord(body.config)) {
      throw badRequest('Field "config" must be an object.');
    }
    assertOptionalFiniteNumber(body.config.concurrency, "config.concurrency");
    assertOptionalFiniteNumber(body.config.passThreshold, "config.passThreshold");
    assertOptionalFiniteNumber(body.config.caseTimeoutMs, "config.caseTimeoutMs");
    assertOptionalStringArray(body.config.caseIds, "config.caseIds");
    assertOptionalStringArray(body.config.tags, "config.tags");
    assertOptionalFiniteNumber(body.config.limit, "config.limit");
    assertOptionalRecord(body.config.targetParams, "config.targetParams");
    assertOptionalRecord(body.config.metadata, "config.metadata");
  }
  return body as unknown as EvalStartRunRequest;
}

function validateHumanReviewBody(body: unknown): EvalHumanReviewInput {
  if (!isRecord(body)) {
    throw badRequest("Human review payload must be a JSON object.");
  }
  assertNonEmptyString(body.caseId, "caseId");
  assertOptionalString(body.reviewerId, "reviewerId");
  if (typeof body.verdict !== "string" || !VALID_HUMAN_VERDICTS.has(body.verdict as EvalHumanVerdict)) {
    throw badRequest('Field "verdict" must be "pass", "fail", or "skip".');
  }
  assertOptionalFiniteNumber(body.score, "score");
  if (typeof body.score === "number" && (body.score < 0 || body.score > 1)) {
    throw badRequest('Field "score" must be between 0 and 1.');
  }
  assertOptionalStringArray(body.defectTags, "defectTags");
  assertOptionalString(body.notes, "notes");
  return body as unknown as EvalHumanReviewInput;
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

async function readTextBounded(req: Request, maxBytes: number): Promise<string> {
  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await req.body?.cancel().catch(() => {});
      throw new EvalEngineError({
        code: "payload_too_large",
        status: 413,
        message: `Request body exceeds maximum allowed size of ${maxBytes} bytes.`,
      });
    }
  }

  if (req.body !== null && typeof req.body.getReader === "function") {
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new EvalEngineError({
              code: "payload_too_large",
              status: 413,
              message: `Request body exceeds maximum allowed size of ${maxBytes} bytes.`,
            });
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks, totalBytes).toString("utf8");
  }

  const text = await req.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new EvalEngineError({
      code: "payload_too_large",
      status: 413,
      message: `Request body exceeds maximum allowed size of ${maxBytes} bytes.`,
    });
  }
  return text;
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
 * Creates a Fetch-standard HTTP/SSE handler implementing every `pelen/eval` endpoint,
 * enforcing authorization, pre-parse body byte limits, `cache-control: no-store` on JSON,
 * Eval Protocol v1 SSE headers, and sanitized error responses.
 */
export function createEvalHandler(options: CreateEvalHandlerOptions): EvalHandler {
  const { engine } = options;
  const basePath = normalizeBasePath(options.basePath);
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
    const denied = await authorizeEvalRequest(req, options.authorize, options.onError);
    if (denied !== undefined) {
      return denied;
    }

    try {
      const url = new URL(req.url);

      let relPath = url.pathname;
      if (basePath.length > 0) {
        if (relPath === basePath) {
          relPath = "";
        } else if (relPath.startsWith(`${basePath}/`)) {
          relPath = relPath.slice(basePath.length);
        } else {
          return evalJsonErrorResponse(404, "not_found", "Not found.");
        }
      }

      const segments = relPath
        .split("/")
        .filter((segment) => segment.length > 0)
        .map(decodeSegment);

      const method = req.method.toUpperCase();

      // /datasets
      if (segments.length === 1 && segments[0] === "datasets") {
        if (method === "GET") {
          return jsonResponse(await engine.listDatasets());
        }
        if (method === "POST") {
          const body = await readJsonBody(req, maxBodyBytes);
          const input = validateDatasetInputBody(body);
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
        if (method === "DELETE") {
          await engine.deleteDataset(datasetId);
          return noContentResponse();
        }
        return methodNotAllowed("GET, DELETE");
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
        const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
        let jsonl: string;
        if (contentType.includes("application/json")) {
          const body = await readJsonBody(req, maxBodyBytes);
          if (!isRecord(body) || typeof body.jsonl !== "string") {
            throw new EvalEngineError({
              code: "bad_request",
              status: 400,
              message: 'Request body must include a string "jsonl" field.',
            });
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
          throw new EvalEngineError({
            code: "bad_request",
            status: 400,
            message: 'Request body must include "runId" (string or null).',
          });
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
          if (!isRecord(body)) {
            throw badRequest("Scorer payload must be a JSON object.");
          }
          assertOptionalString(body.description, "description");
          return jsonResponse(await engine.saveScorer(body as unknown as EvalScorerSpec));
        }
        return methodNotAllowed("GET, POST");
      }

      // /scorers/preview
      if (segments.length === 2 && segments[0] === "scorers" && segments[1] === "preview") {
        if (method !== "POST") {
          return methodNotAllowed("POST");
        }
        const body = await readJsonBody(req, maxBodyBytes);
        const previewRequest = validateScorerPreviewBody(body);
        return jsonResponse(await engine.previewScorer(previewRequest, req.signal));
      }

      // /scorers/:scorerId
      if (segments.length === 2 && segments[0] === "scorers") {
        const scorerId = segments[1]!;
        if (method === "DELETE") {
          await engine.deleteScorer(scorerId);
          return noContentResponse();
        }
        if (method === "GET") {
          return jsonResponse(await engine.getScorer(scorerId));
        }
        return methodNotAllowed("GET, DELETE");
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
          const startRequest = validateStartRunBody(body);
          const started = await engine.startRun(startRequest);
          return jsonResponse(started, 201);
        }
        return methodNotAllowed("GET, POST");
      }

      // /runs/:runId
      if (segments.length === 2 && segments[0] === "runs") {
        const runId = segments[1]!;
        if (method !== "GET") {
          return methodNotAllowed("GET");
        }
        return jsonResponse(await engine.getRun(runId));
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
          const reviewInput = validateHumanReviewBody(body);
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
          throw new EvalEngineError({
            code: "bad_request",
            status: 400,
            message: 'Query parameters "baseline" and "candidate" are required.',
          });
        }
        return jsonResponse(await engine.compareRuns(baseline, candidate));
      }

      return evalJsonErrorResponse(404, "not_found", "Not found.");
    } catch (err) {
      return evalErrorResponse(err, options.onError);
    }
  };
}
