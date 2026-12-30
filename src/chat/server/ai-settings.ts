import type { Router } from "../../ai/types.js";
import type { AiModelOverride, AiQuickPick, AiSettingsSnapshot, ChatErrorCode } from "../protocol.js";
import { AiSettingsError, hasOnlyFields, isLadderId, parseLadderWrite, SERVICE_ERROR_MESSAGES } from "./ai-settings-shared.js";
import { isLadderCapability, parseCapabilityLadderWrite } from "./capability-ladders.js";
import {
  buildAiSettingsSnapshot,
  createAiSettingsService,
  parseModelEnabledWrite,
  parseVoiceOverrideWrite,
  type AiSettingsService,
  type BuildAiSettingsSnapshotOptions,
} from "./ai-settings-service.js";
import { cancelBodyQuietly, jsonResponse, requestCancelled } from "./http-internal.js";
import { createStandaloneOriginGuard, CROSS_ORIGIN_MESSAGE } from "./origin-guard.js";
import { readBody, TOO_LARGE } from "./read-body.js";

export { buildAiSettingsSnapshot, type BuildAiSettingsSnapshotOptions };

type MaybePromise<T> = T | Promise<T>;

/**
 * Options for {@link createAiSettingsHandler}.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 */
export interface CreateAiSettingsHandlerOptions<Ctx = undefined> {
  /** Router whose status and model catalog the snapshots describe. */
  router: Router;
  /**
   * Resolves the request context; return `null` or `undefined` to reject with 401.
   *
   * @default undefined — every request is authorized with an `undefined` context.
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
  /** Called to load the persisted Model Override for a context. */
  getOverride: (ctx: Ctx) => MaybePromise<AiModelOverride | null>;
  /** Called to persist a validated Model Override, or `null` to clear it. */
  setOverride: (ctx: Ctx, override: AiModelOverride | null) => MaybePromise<void>;
  /**
   * Quick Picks offered in the AI Settings Snapshot.
   * @default [] — the snapshot lists no Quick Picks.
   */
  quickPicks?: readonly AiQuickPick[];
  /**
   * Default route pinned when no Model Override is active.
   * @default undefined — the effective route is the first available provider default on the Ladder.
   */
  defaults?: AiModelOverride;
  /** Clock used for the snapshot's `updatedAt`; defaults to `() => new Date()`. */
  now?: () => Date;
  /**
   * Receives the original (unsanitized) error for server-side logging. `AiSettingsError`
   * validation rejections (unknown or disallowed models), malformed JSON bodies (answered with
   * 400), oversized bodies (answered with 413) and confirmed client cancellations (answered with
   * 499) are not reported. Errors thrown by `authorize` (reported with an `undefined` ctx), `GET`
   * and `DELETE` failures, request body stream read failures (answered with 400), internal abort
   * failures while the request remains active and other unexpected `PUT` failures are reported.
   * Throws from `onError` itself are swallowed.
   *
   * @default undefined
   */
  onError?: (err: unknown, ctx: Ctx) => void;
}

/**
 * Handler options for serving a shared AI Settings Service.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 */
export interface CreateAiSettingsServiceHandlerOptions<Ctx = undefined> {
  /** Service that manages Snapshots, Model Overrides and optional Ladder Overrides. */
  service: AiSettingsService<Ctx>;
  /**
   * Resolves the request context. Return `null` or `undefined` to reject with 401.
   * @default undefined — every request is authorized with an `undefined` context.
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
   * Receives original errors for server-side logging, including failures from the Ladder Store and
   * internal abort failures while the request remains active. Confirmed client cancellations
   * (answered with 499) bypass `onError`.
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

/** Fetch-standard handlers for editing a Ladder Override and listing Eligible Models. */
export interface AiSettingsLadderHandlers {
  /** Handles `PUT` requests that replace or reset the Ladder Override. */
  ladder: AiSettingsHandler;
  /** Handles `GET` and `POST` requests that list or refresh Eligible Models. */
  models: AiSettingsHandler;
}

const MAX_BODY_BYTES = 16_384;

const ERROR_MESSAGES = {
  methodNotAllowed: "Method not allowed.",
  unauthorized: "Unauthorized.",
  tooLarge: "Request body is too large.",
  invalidRequest: SERVICE_ERROR_MESSAGES.invalidRequest,
  notFound: "AI Settings Ladder editing is unavailable.",
  internal: "Something went wrong. Please try again.",
} as const;

function stripModelSettings(snapshot: AiSettingsSnapshot): AiSettingsSnapshot {
  if (!("modelSettings" in snapshot)) return snapshot;
  const copy: AiSettingsSnapshot = { ...snapshot };
  delete copy.modelSettings;
  return copy;
}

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
  opts: Pick<CreateAiSettingsServiceHandlerOptions<Ctx>, "authorize" | "csrf" | "onError">,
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

/**
 * Creates a Fetch-standard AI Settings handler over a service or Model Override callbacks.
 *
 * `GET` returns the current AI Settings Snapshot, `PUT` with an `{ provider, model }` JSON body
 * validates and saves a Model Override, and `DELETE` resets to the defaults; each responds with
 * the resulting snapshot.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 * @param opts - Shared service or legacy Router and override callbacks, with HTTP options.
 * @returns An {@link AiSettingsHandler}.
 * @remarks Server-only. Never throws: failures become JSON `{ error }` responses (`405` with an
 * `allow` header, `403` when the opt-in `csrf` Origin Guard rejects the request, `401` when
 * `authorize` returns `null` or `undefined`, `413` for oversized bodies,
 * `400` for invalid input, `499` for confirmed client cancellations and `503` for Ladder Store
 * failures), all with `cache-control: no-store`. Confirmed client cancellations bypass `onError`,
 * while internal failures (including internal abort failures while the request remains active) are
 * passed to `onError` before the sanitized response is returned. Creating the handler throws a
 * `TypeError` when `csrf` is invalid.
 * @example
 * ```ts
 * import { createAiSettingsHandler } from "@pelen/kit/chat/server";
 * import type { Router } from "@pelen/kit/ai";
 * import type { AiModelOverride } from "@pelen/kit/chat";
 *
 * declare const router: Router;
 * let saved: AiModelOverride | null = null;
 *
 * export const aiSettings = createAiSettingsHandler({
 *   router,
 *   getOverride: () => saved,
 *   setOverride: (_ctx, override) => {
 *     saved = override;
 *   },
 *   onError: (err) => console.error("ai settings failed", err),
 *   quickPicks: [{ id: "fast", label: "Fast", provider: "openai", model: "gpt-6-luna" }],
 * });
 * ```
 */
export function createAiSettingsHandler<Ctx = undefined>(
  opts: CreateAiSettingsHandlerOptions<Ctx>,
): AiSettingsHandler;
export function createAiSettingsHandler<Ctx = undefined>(
  opts: CreateAiSettingsServiceHandlerOptions<Ctx>,
): AiSettingsHandler;
export function createAiSettingsHandler<Ctx = undefined>(
  opts: CreateAiSettingsHandlerOptions<Ctx> | CreateAiSettingsServiceHandlerOptions<Ctx>,
): AiSettingsHandler {
  const serviceBacked = "service" in opts;
  const service = serviceBacked ? opts.service : createAiSettingsService<Ctx>(opts);
  const maxBytes = (serviceBacked ? opts.maxBodyBytes : undefined) ?? MAX_BODY_BYTES;
  const respondSnapshot = (snapshot: AiSettingsSnapshot) =>
    jsonResponse(200, serviceBacked ? snapshot : stripModelSettings(snapshot));
  return settingsHandler(opts, ["GET", "PUT", "DELETE"], async (req, ctx, report) => {
    if (req.method !== "PUT") {
      try {
        const snapshot = req.method === "GET" ? await service.get(ctx) : await service.resetOverride(ctx);
        if (req.signal.aborted) return cancelledResponse();
        return respondSnapshot(snapshot);
      } catch (error) {
        if (serviceBacked || requestCancelled(req, error)) throw error;
        report(error);
        return jsonError(500, "internal", ERROR_MESSAGES.internal);
      }
    }

    const body = await readJsonBody(req, maxBytes, report);
    if (body instanceof Response) return body;
    if (req.signal.aborted) return cancelledResponse();
    const snapshot = await service.setOverride(ctx, body as AiModelOverride, req.signal);
    if (req.signal.aborted) return cancelledResponse();
    return respondSnapshot(snapshot);
  });
}

/**
 * Creates Fetch-standard handlers for saving a Ladder Override and discovering Eligible Models.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 * @param opts - Shared AI Settings Service, authorization, logging and body size limit.
 * @returns The Ladder Override and model discovery handlers.
 * @remarks Throws a `TypeError` when `csrf` is invalid. Both endpoints return 404 after
 * authorization when the service lacks Ladder editing.
 * Confirmed client cancellations return a sanitized HTTP 499 (`cache-control: no-store`) and
 * bypass `onError`, while internal abort failures while the request remains active follow normal
 * error handling. Every response uses `cache-control: no-store`.
 * @example
 * ```ts
 * import { createAiSettingsLadderHandlers } from "@pelen/kit/chat/server";
 * import type { AiSettingsService } from "@pelen/kit/chat/server";
 *
 * declare const service: AiSettingsService;
 * const { ladder, models } = createAiSettingsLadderHandlers({ service });
 * ```
 */
export function createAiSettingsLadderHandlers<Ctx = undefined>(
  opts: CreateAiSettingsServiceHandlerOptions<Ctx>,
): AiSettingsLadderHandlers {
  const maxBytes = opts.maxBodyBytes ?? MAX_BODY_BYTES;
  const notFound = () => jsonError(404, "bad_request", ERROR_MESSAGES.notFound);
  const invalidRequest = () => jsonError(400, "bad_request", ERROR_MESSAGES.invalidRequest);

  return {
    ladder: settingsHandler(opts, ["PUT"], async (req, ctx, report) => {
      const ladder = opts.service.ladder;
      if (ladder === undefined) return notFound();

      const body = await readJsonBody(req, maxBytes, report);
      if (body instanceof Response) return body;
      if (req.signal.aborted) return cancelledResponse();
      const input = parseLadderWrite(body);
      if (input === null) return invalidRequest();

      const snapshot = await ladder.save(ctx, input, req.signal);
      if (req.signal.aborted) return cancelledResponse();
      return jsonResponse(200, snapshot);
    }),

    models: settingsHandler(opts, ["GET", "POST"], async (req, ctx, report) => {
      const ladder = opts.service.ladder;
      if (ladder === undefined) return notFound();

      if (req.method === "GET") {
        const providers = new URL(req.url).searchParams.getAll("provider");
        const provider = providers[0];
        if (providers.length !== 1 || !isLadderId(provider)) return invalidRequest();
        const result = await ladder.models(ctx, provider, { signal: req.signal });
        if (req.signal.aborted) return cancelledResponse();
        return jsonResponse(200, result);
      }

      const body = await readJsonBody(req, maxBytes, report);
      if (body instanceof Response) return body;
      if (req.signal.aborted) return cancelledResponse();
      if (!hasOnlyFields(body, "provider") || !isLadderId(body.provider)) return invalidRequest();
      const result = await ladder.models(ctx, body.provider, {
        refresh: true,
        signal: req.signal,
      });
      if (req.signal.aborted) return cancelledResponse();
      return jsonResponse(200, result);
    }),
  };
}

/**
 * Creates a Fetch-standard handler for discovering Eligible Models and changing Disabled Models.
 *
 * `GET ?provider=<id>` lists a provider's models, `POST { provider }` refreshes them, and
 * `PUT { provider, model, enabled }` enables or disables one model and returns the updated snapshot.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 * @param opts - Shared AI Settings Service, authorization, logging and body size limit.
 * @returns An {@link AiSettingsHandler}.
 * @remarks Server-only. Throws a `TypeError` when `csrf` is invalid. Returns 404 after
 * authorization when the service has no model settings, and
 * for `PUT` when it has no Disabled Model Store. Disabling a model in use returns 409. Confirmed
 * client cancellations return 499 and bypass `onError`. Every response uses `cache-control: no-store`.
 * @example
 * ```ts
 * import { createAiSettingsModelsHandler } from "@pelen/kit/chat/server";
 * import type { AiSettingsService } from "@pelen/kit/chat/server";
 *
 * declare const service: AiSettingsService;
 * export const models = createAiSettingsModelsHandler({ service });
 * ```
 */
export function createAiSettingsModelsHandler<Ctx = undefined>(
  opts: CreateAiSettingsServiceHandlerOptions<Ctx>,
): AiSettingsHandler {
  const maxBytes = opts.maxBodyBytes ?? MAX_BODY_BYTES;
  const notFound = () => jsonError(404, "bad_request", SERVICE_ERROR_MESSAGES.modelsNotFound);
  const invalidRequest = () => jsonError(400, "bad_request", ERROR_MESSAGES.invalidRequest);

  return settingsHandler(opts, ["GET", "POST", "PUT"], async (req, ctx, report) => {
    const models = opts.service.models;
    if (models === undefined || (req.method === "PUT" && !models.editable)) return notFound();

    let result: unknown;
    if (req.method === "GET") {
      const providers = new URL(req.url).searchParams.getAll("provider");
      const provider = providers[0];
      if (providers.length !== 1 || !isLadderId(provider)) return invalidRequest();
      result = await models.list(ctx, provider, { signal: req.signal });
    } else {
      const body = await readJsonBody(req, maxBytes, report);
      if (body instanceof Response) return body;
      if (req.signal.aborted) return cancelledResponse();
      if (req.method === "POST") {
        if (!hasOnlyFields(body, "provider") || !isLadderId(body.provider)) return invalidRequest();
        result = await models.list(ctx, body.provider, { refresh: true, signal: req.signal });
      } else {
        const input = parseModelEnabledWrite(body);
        if (input === null) return invalidRequest();
        result = await models.setEnabled(ctx, input, req.signal);
      }
    }
    if (req.signal.aborted) return cancelledResponse();
    return jsonResponse(200, result);
  });
}

/**
 * Creates a Fetch-standard handler for saving (`PUT`) and resetting (`DELETE`) server-side voice
 * transcription overrides (`{basePath}/ai/settings/voice`).
 *
 * `PUT { provider, model }` validates and persists the voice transcription override and returns
 * the updated AI Settings Snapshot; `DELETE` clears it back to defaults and returns the updated
 * snapshot.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 * @param opts - Shared AI Settings Service, authorization, logging, and body size limit.
 * @returns An {@link AiSettingsHandler}.
 * @remarks Server-only. Throws a `TypeError` when `csrf` is invalid. Returns 404 after
 * authorization when the service has no editable voice
 * settings (`service.voice?.editable !== true`), 405 for methods other than `PUT`/`DELETE`, 400
 * for invalid or unsupported providers (such as Anthropic), 413 for oversized bodies, and 499 for
 * confirmed client cancellations (bypassing `onError`). Every response uses `cache-control: no-store`.
 * @example
 * ```ts
 * import { createAiSettingsVoiceHandler } from "@pelen/kit/chat/server";
 * import type { AiSettingsService } from "@pelen/kit/chat/server";
 *
 * declare const service: AiSettingsService;
 * export const voiceSettings = createAiSettingsVoiceHandler({ service });
 * ```
 */
export function createAiSettingsVoiceHandler<Ctx = undefined>(
  opts: CreateAiSettingsServiceHandlerOptions<Ctx>,
): AiSettingsHandler {
  const maxBytes = opts.maxBodyBytes ?? MAX_BODY_BYTES;
  const notFound = () => jsonError(404, "bad_request", SERVICE_ERROR_MESSAGES.voiceNotFound);
  const invalidRequest = () => jsonError(400, "bad_request", ERROR_MESSAGES.invalidRequest);

  return settingsHandler(opts, ["PUT", "DELETE"], async (req, ctx, report) => {
    const voice = opts.service.voice;
    if (voice === undefined || !voice.editable) return notFound();

    if (req.method === "DELETE") {
      const snapshot = await voice.resetOverride(ctx);
      if (req.signal.aborted) return cancelledResponse();
      return jsonResponse(200, snapshot);
    }

    const body = await readJsonBody(req, maxBytes, report);
    if (body instanceof Response) return body;
    if (req.signal.aborted) return cancelledResponse();
    const input = parseVoiceOverrideWrite(body);
    if (input === null) return invalidRequest();
    const snapshot = await voice.setOverride(ctx, input, req.signal);
    if (req.signal.aborted) return cancelledResponse();
    return jsonResponse(200, snapshot);
  });
}

/**
 * Creates a Fetch-standard handler for the embedding, image and transcription ladders
 * (`{basePath}/ai/settings/capabilities`).
 *
 * `GET ?capability=<id>&provider=<id>` lists a provider's models for a capability,
 * `POST { capability, provider }` refreshes them, and `PUT { capability, expectedRevision, routes }`
 * saves (or, with `routes: null`, resets) a Capability Ladder and returns the updated snapshot.
 *
 * @typeParam Ctx - Request context returned by `authorize`.
 * @param opts - Shared AI Settings Service, authorization, logging and body size limit.
 * @returns An {@link AiSettingsHandler}.
 * @remarks Server-only. Throws a `TypeError` when `csrf` is invalid. Returns 404 after authorization
 * when the service has no store for the capability, 409 for a stale revision, and 400 for unknown
 * fields, unknown or disabled models and mixed Embedding Spaces. Confirmed client cancellations
 * return 499 and bypass `onError`. Every response uses `cache-control: no-store`.
 * @example
 * ```ts
 * import { createAiSettingsCapabilitiesHandler } from "@pelen/kit/chat/server";
 * import type { AiSettingsService } from "@pelen/kit/chat/server";
 *
 * declare const service: AiSettingsService;
 * export const capabilities = createAiSettingsCapabilitiesHandler({ service });
 * ```
 */
export function createAiSettingsCapabilitiesHandler<Ctx = undefined>(
  opts: CreateAiSettingsServiceHandlerOptions<Ctx>,
): AiSettingsHandler {
  const maxBytes = opts.maxBodyBytes ?? MAX_BODY_BYTES;
  const invalidRequest = () => jsonError(400, "bad_request", ERROR_MESSAGES.invalidRequest);

  return settingsHandler(opts, ["GET", "PUT", "POST"], async (req, ctx, report) => {
    const { capabilities } = opts.service;
    if (capabilities === undefined) {
      return jsonError(404, "bad_request", SERVICE_ERROR_MESSAGES.capabilityNotFound);
    }

    let query: unknown;
    if (req.method === "GET") {
      const params = [...new URL(req.url).searchParams];
      query = Object.fromEntries(params);
      if (params.length !== 2) return invalidRequest();
    } else {
      query = await readJsonBody(req, maxBytes, report);
      if (query instanceof Response) return query;
      if (req.signal.aborted) return cancelledResponse();
    }

    let result: unknown;
    if (req.method === "PUT") {
      const input = parseCapabilityLadderWrite(query);
      if (input === null) return invalidRequest();
      result = await capabilities.save(ctx, input, req.signal);
    } else {
      if (
        !hasOnlyFields(query, "capability", "provider") ||
        !isLadderCapability(query.capability) ||
        !isLadderId(query.provider)
      ) return invalidRequest();
      result = await capabilities.models(ctx, query.capability, query.provider, {
        refresh: req.method === "POST",
        signal: req.signal,
      });
    }
    if (req.signal.aborted) return cancelledResponse();
    return jsonResponse(200, result);
  });
}
