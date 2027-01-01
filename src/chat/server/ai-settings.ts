import {
  AiSettingsError,
  parseLadderWrite,
  parseModelEnabledWrite,
  parseModelsQuery,
  SERVICE_ERROR_MESSAGES,
} from "./ai-settings-shared.js";
import type { AiSettingsService } from "./ai-settings-service.js";
import type { ChatErrorCode } from "../protocol.js";
import { cancelBodyQuietly, jsonResponse, requestCancelled } from "./http-internal.js";
import { createStandaloneOriginGuard, CROSS_ORIGIN_MESSAGE } from "./origin-guard.js";
import { readBody, TOO_LARGE } from "./read-body.js";

type MaybePromise<T> = T | Promise<T>;

/**
 * Options for {@link createAiSettingsHandler}.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 */
export interface CreateAiSettingsHandlerOptions<Ctx = undefined> {
  /** AI Settings Service that reads and saves the settings. */
  service: AiSettingsService<Ctx>;
  /**
   * Mount path of the snapshot; `/ladders` and `/models` are served below it.
   * @default "/api/ai/settings"
   */
  basePath?: string;
  /**
   * Resolves the request context. Return `null` or `undefined` to reject with 401.
   * @default undefined
   * Every request is authorized with an `undefined` context.
   */
  authorize?: (req: Request) => MaybePromise<Ctx | null | undefined>;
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
   * Receives original errors for server-side logging, including store failures and internal abort
   * failures while the request remains active. Validation rejections, malformed or oversized bodies
   * and confirmed client cancellations (answered with 499) are not reported. Throws are swallowed.
   * @default undefined
   */
  onError?: (err: unknown, ctx: Ctx) => void;
  /**
   * Maximum size of a JSON request body, in bytes.
   * @default 16_384
   */
  maxBodyBytes?: number;
}

/** Fetch-standard handler for AI Settings requests and JSON responses. */
export type AiSettingsHandler = (req: Request) => Promise<Response>;

/** @internal One handler per AI Settings path, for hosts that already matched the path. */
export interface AiSettingsRouteHandlers {
  readonly settings: AiSettingsHandler;
  readonly ladders: AiSettingsHandler;
  readonly models: AiSettingsHandler;
}

const MAX_BODY_BYTES = 16_384;

const ERROR_MESSAGES = {
  methodNotAllowed: "Method not allowed.",
  unauthorized: "Unauthorized.",
  tooLarge: "Request body is too large.",
  invalidRequest: SERVICE_ERROR_MESSAGES.invalidRequest,
  notFound: "Not found.",
  internal: "Something went wrong. Please try again.",
} as const;

function jsonError(
  status: number,
  code: ChatErrorCode,
  message: string,
  headers?: HeadersInit,
): Response {
  return jsonResponse(status, { error: { code, message, retryable: code === "unavailable" } }, headers);
}

function cancelledResponse(): Response {
  return jsonError(499, "bad_request", "Request cancelled.");
}

async function readJsonBody(req: Request, maxBytes: number, report: (err: unknown) => void): Promise<unknown> {
  let raw: string | typeof TOO_LARGE;
  try {
    raw = await readBody(req, maxBytes);
  } catch (error) {
    if (requestCancelled(req, error)) return cancelledResponse();
    report(error);
    return jsonError(400, "bad_request", ERROR_MESSAGES.invalidRequest);
  }
  if (raw === TOO_LARGE) return jsonError(413, "bad_request", ERROR_MESSAGES.tooLarge);
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return jsonError(400, "bad_request", ERROR_MESSAGES.invalidRequest);
  }
}

function settingsHandler<Ctx>(
  opts: Pick<CreateAiSettingsHandlerOptions<Ctx>, "authorize" | "csrf" | "onError">,
  methods: readonly string[],
  respond: (req: Request, ctx: Ctx, report: (err: unknown) => void) => Promise<Response>,
): AiSettingsHandler {
  const originGuard = createStandaloneOriginGuard(opts.csrf);
  const report = (err: unknown, ctx: Ctx): void => {
    try {
      const pending: unknown = opts.onError?.(err, ctx);
      if (
        pending !== null &&
        (typeof pending === "object" || typeof pending === "function") &&
        typeof (pending as PromiseLike<unknown>).then === "function"
      ) {
        void Promise.resolve(pending).catch(() => {});
      }
    } catch {
      // Logging errors must never break the response.
    }
  };

  return async (req) => {
    if (req.signal.aborted) return cancelledResponse();

    if (!methods.includes(req.method)) {
      return jsonError(405, "bad_request", ERROR_MESSAGES.methodNotAllowed, {
        allow: methods.join(", "),
      });
    }

    if (!originGuard(req)) {
      cancelBodyQuietly(req);
      return jsonError(403, "unauthorized", CROSS_ORIGIN_MESSAGE);
    }

    let ctx = undefined as Ctx;
    try {
      if (opts.authorize !== undefined) {
        const authorized = await opts.authorize(req);
        if (authorized === null || authorized === undefined) {
          return jsonError(401, "unauthorized", ERROR_MESSAGES.unauthorized);
        }
        ctx = authorized;
      }
    } catch (error) {
      if (requestCancelled(req, error)) return cancelledResponse();
      report(error, ctx);
      return jsonError(500, "internal", ERROR_MESSAGES.internal);
    }

    if (req.signal.aborted) return cancelledResponse();

    try {
      return await respond(req, ctx, (error) => report(error, ctx));
    } catch (error) {
      if (requestCancelled(req, error)) return cancelledResponse();
      if (error instanceof AiSettingsError) {
        if (error.code === "unavailable") {
          const cause = Object.hasOwn(error, "cause") ? error.cause : error;
          if (requestCancelled(req, cause)) return cancelledResponse();
          report(cause, ctx);
          return jsonError(503, "unavailable", error.message);
        }
        if (error.code === "conflict" || error.code === "model_in_use") {
          return jsonError(409, "bad_request", error.message);
        }
        return jsonError(error.status, "bad_request", error.message);
      }
      report(error, ctx);
      return jsonError(500, "internal", ERROR_MESSAGES.internal);
    }
  };
}

/** @internal Creates the handler of every AI Settings path. */
export function createAiSettingsRouteHandlers<Ctx = undefined>(
  opts: CreateAiSettingsHandlerOptions<Ctx>,
): AiSettingsRouteHandlers {
  const { service, maxBodyBytes = MAX_BODY_BYTES } = opts;
  const invalidRequest = () => jsonError(400, "bad_request", ERROR_MESSAGES.invalidRequest);
  const respondWith = (req: Request, result: unknown) =>
    req.signal.aborted ? cancelledResponse() : jsonResponse(200, result);

  return {
    settings: settingsHandler(opts, ["GET"], async (req, ctx) => respondWith(req, await service.get(ctx, req.signal))),

    ladders: settingsHandler(opts, ["PUT"], async (req, ctx, report) => {
      const body = await readJsonBody(req, maxBodyBytes, report);
      if (body instanceof Response) return body;
      if (req.signal.aborted) return cancelledResponse();
      const input = parseLadderWrite(body);
      return input === null ? invalidRequest() : respondWith(req, await service.saveLadder(ctx, input, req.signal));
    }),

    models: settingsHandler(opts, ["GET", "POST", "PUT"], async (req, ctx, report) => {
      let input: unknown;
      if (req.method === "GET") {
        const params = [...new URL(req.url).searchParams];
        input = Object.fromEntries(params);
        // Repeated parameters would collapse silently.
        if (params.length !== 2) return invalidRequest();
      } else {
        input = await readJsonBody(req, maxBodyBytes, report);
        if (input instanceof Response) return input;
        if (req.signal.aborted) return cancelledResponse();
      }
      if (req.method === "PUT") {
        const write = parseModelEnabledWrite(input);
        return write === null
          ? invalidRequest()
          : respondWith(req, await service.setModelEnabled(ctx, write, req.signal));
      }
      const query = parseModelsQuery(input);
      return query === null
        ? invalidRequest()
        : respondWith(req, await service.models(ctx, { ...query, refresh: req.method === "POST" }, req.signal));
    }),
  };
}

/**
 * Creates the Fetch-standard AI Settings handler for the snapshot, ladders and models.
 *
 * Routes, relative to {@link CreateAiSettingsHandlerOptions.basePath}:
 * - `GET /` returns the AI Settings Snapshot.
 * - `PUT /ladders` with `{ capability, expectedRevision, routes }` saves a ladder, or resets it with
 *   `routes: null`, and returns the updated snapshot.
 * - `GET /models?capability=<id>&provider=<id>` lists a provider's models for a capability, and
 *   `POST /models` with `{ capability, provider }` refreshes them.
 * - `PUT /models` with `{ provider, model, enabled }` enables or disables a model and returns the
 *   updated snapshot.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 * @param opts - AI Settings Service with HTTP options.
 * @returns An {@link AiSettingsHandler}.
 * @remarks Server-only. Throws a `TypeError` when `csrf` is invalid. The handler never throws:
 * failures become JSON `{ error }` responses (`405` with an `allow` header, `403` when the opt-in
 * Origin Guard rejects the request, `401` when `authorize` returns `null` or `undefined`, `413` for
 * oversized bodies, `400` for invalid input, `404` for an unknown path or a capability that is not
 * exposed, `409` for a stale revision or a model in use, `499` for confirmed client cancellations and
 * `503` for store or provider failures), all with `cache-control: no-store`.
 * @example
 * ```ts
 * import { createAiSettingsHandler, createAiSettingsService } from "@pelen/kit/chat/server";
 * import type { Router } from "@pelen/kit/ai";
 *
 * declare const router: Router;
 *
 * export const aiSettings = createAiSettingsHandler({
 *   service: createAiSettingsService({ router }),
 *   onError: (err) => console.error("ai settings failed", err),
 * });
 * ```
 */
export function createAiSettingsHandler<Ctx = undefined>(
  opts: CreateAiSettingsHandlerOptions<Ctx>,
): AiSettingsHandler {
  const handlers = createAiSettingsRouteHandlers(opts);
  const base = `/${opts.basePath ?? "/api/ai/settings"}`.replace(/\/+/g, "/").replace(/\/$/, "");
  const routes = new Map([
    [base, handlers.settings],
    [`${base}/ladders`, handlers.ladders],
    [`${base}/models`, handlers.models],
  ]);
  return async (req) => {
    const handler = routes.get(new URL(req.url).pathname.replace(/\/+$/, ""));
    if (handler !== undefined) return handler(req);
    cancelBodyQuietly(req);
    return jsonError(404, "bad_request", ERROR_MESSAGES.notFound);
  };
}
