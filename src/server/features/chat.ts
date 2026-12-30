/**
 * `chatFeature`: the chat Pelen Feature (`POST {basePath}/chat` plus the chat sessions routes).
 *
 * @module
 */
import type { Router, SpeechTranscriber, TranscriptionRoute } from "../../ai/types.js";
import { acceptedTranscribeContentTypes } from "../../chat/transcribe-policy.js";
import {
  normalizeAttachmentBasePath,
  type ResolvedChatAttachmentService,
} from "../../chat/server/attachments.js";
import { handleAuthorizedAttachmentRequest } from "../../chat/server/attachments-handler.js";
import {
  chatEngineControls,
  createChatEngine,
  type ChatEngine,
  type CreateChatEngineOptions,
} from "../../chat/server/chat-engine.js";
import { createChatHandler } from "../../chat/server/handler.js";
import { createChatSessionsHandler } from "../../chat/server/sessions-handler.js";
import {
  handleAuthorizedTranscribeRequest,
  MULTIPART_TRANSCRIBE_OVERHEAD_BYTES,
  validateTranscribeLimits,
} from "../../chat/server/transcribe-handler.js";
import { JSON_ONLY, MOUNT, type InternalFeature, type InternalRoute, type MountEnv } from "../internal.js";
import type { PelenFeature, PelenFeatureName } from "../types.js";

type MaybePromise<T> = T | Promise<T>;

const DEFAULT_CHAT_MAX_BODY_BYTES = 1_000_000;
const SESSIONS_MAX_BODY_BYTES = 1_048_576;
/** `chatFeature` option keys that are not Chat Engine options. */
const FEATURE_ONLY_KEYS = ["sessions", "maxBodyBytes", "engine", "voice"] as const;

/**
 * Voice speech-to-text transcription options for {@link chatFeature} (`POST {basePath}/chat/transcribe`).
 *
 * @typeParam Ctx - The principal type resolved by the Pelen Server's `authorize`.
 */
export interface ChatVoiceFeatureOptions<Ctx = undefined> {
  /**
   * Custom {@link SpeechTranscriber} used for transcription requests.
   * @default undefined
   * Uses the chat feature's or Pelen Server's Router.
   */
  transcriber?: SpeechTranscriber;
  /**
   * Maximum accepted audio payload size in bytes (a positive safe integer).
   * @default 10_485_760
   */
  maxBytes?: number;
  /**
   * Replacement allowlist of accepted audio MIME types.
   * @default ALLOWED_TRANSCRIPTION_MIME_TYPES
   */
  allowedMimeTypes?: readonly string[];
  /**
   * Resolves an explicit transcription route per principal. When omitted and `aiSettingsFeature`
   * is mounted on the same Router, follows the principal's persisted voice override (`voice`), then
   * their saved transcription ladder (`capabilities.transcription`).
   * @default undefined
   */
  route?: (ctx: Ctx) => MaybePromise<TranscriptionRoute | null | undefined>;
  /**
   * Default Deadline in milliseconds forwarded to `transcriber.transcribe()`.
   * @default undefined
   */
  timeoutMs?: number;
}

/** Options shared by both {@link ChatFeatureOptions} modes. */
interface ChatFeatureCommonOptions<Ctx = undefined> {
  /**
   * Mount `GET {basePath}/chat/sessions` and `GET`/`PATCH`/`DELETE {basePath}/chat/sessions/:id`, backed by
   * the same Chat Engine as `POST {basePath}/chat`.
   * @default true
   */
  sessions?: boolean;
  /**
   * Declared and streamed request body cap for `POST {basePath}/chat`, in bytes (a positive
   * integer); larger bodies get 413.
   * @default 1_000_000
   */
  maxBodyBytes?: number;
  /**
   * Mount `POST {basePath}/chat/transcribe` for speech-to-text audio transcription. Pass `true`
   * for defaults (10 MiB cap, audio MIME allowlist, shared Router) or a
   * {@link ChatVoiceFeatureOptions} object.
   * @default false
   */
  voice?: boolean | ChatVoiceFeatureOptions<Ctx>;
}

/**
 * Engine mode: reuse a Chat Engine you built with `createChatEngine` (for example one shared with a
 * tRPC router). Its own `onError` stays in charge of engine-internal errors.
 */
interface ChatFeatureEngineOptions<Ctx> extends ChatFeatureCommonOptions<Ctx> {
  /** The Chat Engine (from `createChatEngine`) serving chat turns and sessions. */
  engine: ChatEngine<Ctx>;
  /**
   * Not used in engine mode.
   * @default undefined
   */
  router?: undefined;
}

/**
 * Router mode: the feature builds its own Chat Engine from these options (everything
 * `createChatEngine` accepts except `router` and `onError`, which come from the feature/server).
 */
type ChatFeatureRouterOptions<Ctx> = ChatFeatureCommonOptions<Ctx> & {
  /**
   * Not used in router mode.
   * @default undefined
   */
  engine?: undefined;
  /**
   * The Router for this feature; falls back to `createPelenServer({ router })`.
   * @default undefined — uses the Pelen Server's Router.
   */
  router?: Router;
} & Omit<CreateChatEngineOptions<Ctx>, "router" | "onError">;

/**
 * Options for {@link chatFeature}: engine mode (`{ engine }`) or router mode (Chat Engine options,
 * with an optional feature-level `router`).
 *
 * @typeParam Ctx - The principal type resolved by the Pelen Server's `authorize`.
 *
 * @example
 * ```ts
 * import type { ChatFeatureOptions } from "@pelen/kit/server";
 *
 * const options: ChatFeatureOptions = { system: "You are a concise assistant.", sessions: false };
 * ```
 */
export type ChatFeatureOptions<Ctx = undefined> = ChatFeatureEngineOptions<Ctx> | ChatFeatureRouterOptions<Ctx>;

function positiveInteger(value: unknown, name: string): void {
  if (value !== undefined && (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)) {
    throw new TypeError(`chatFeature: ${name} must be a positive integer.`);
  }
}

/**
 * Creates the chat Pelen Feature for the `chat` slot of `createPelenServer`. It mounts
 * `POST {basePath}/chat` (Chat Events over SSE, behind the JSON and chat protocol header gates and a
 * `maxBodyBytes` cap) and, unless `sessions: false`, the chat sessions routes
 * `GET {basePath}/chat/sessions` and `GET`/`PATCH`/`DELETE {basePath}/chat/sessions/:id` on the same Chat
 * Engine, so deleting a session aborts its running turn.
 *
 * Two modes:
 * - **Router mode** (default): the feature builds a Chat Engine from the options and the feature's or
 *   the server's `router`. Engine errors go to the server `onError` with `feature: "chat"`. When the
 *   AI settings feature is mounted on the **same Router instance**, and none of `route`,
 *   `resolveRouting`, or `agent.route` is set, chat follows the principal's explicit settings Model
 *   Override (or saved Ladder Override when `ladder` is enabled on settings); with no override
 *   (settings `defaults` are never pinned) the Router's fallback ladder decides. If chat and settings
 *   use different Routers there is no auto-routing: pass your own `route` or `resolveRouting`.
 * - **Engine mode** (`{ engine }`): reuses your Chat Engine (for example one shared with tRPC). Its
 *   own `onError` keeps engine-internal errors; the server `onError` gets handler errors.
 *
 * The principal from the server's `authorize` reaches every `Ctx` callback (`system`, `tools`,
 * `route`, the session store), and the server's `heartbeatMs` applies to the SSE stream. The
 * default in-memory session store scopes sessions by principal and only accepts `undefined` or
 * string principals: with an object principal pass
 * `store: memorySessionStore({ principal: (ctx) => ctx.userId })` (from `@pelen/kit/chat/server`).
 *
 * @typeParam Ctx - The principal type resolved by the Pelen Server's `authorize`.
 * @param options - Engine mode or router mode options. Defaults to `{}`.
 * @returns A Pelen Feature for `createPelenServer({ chat })`.
 * @remarks Throws a `TypeError` if the supplied engine was not created by `createChatEngine`
 * or `maxBodyBytes` is not a positive safe integer. In Router mode, {@link createPelenServer}
 * throws a `TypeError` at mount time if neither the feature nor the server supplies a Router.
 *
 * @example
 * ```ts
 * import { anthropic, pelen as createRouter } from "@pelen/kit/ai";
 * import { aiSettingsFeature, chatFeature, createPelenServer } from "@pelen/kit/server";
 *
 * // ANTHROPIC_API_KEY is read from the server environment at request time.
 * export const server = createPelenServer({
 *   router: createRouter({ providers: [anthropic({ defaultModel: "claude-sonnet-5-5" })] }),
 *   chat: chatFeature({ system: "You are a concise assistant." }),
 *   settings: aiSettingsFeature(), // chat follows the Model Override picked in AI Settings
 * });
 * ```
 */
export function chatFeature<Ctx = undefined>(
  options: ChatFeatureOptions<Ctx> = {} as ChatFeatureOptions<Ctx>,
): PelenFeature<"chat", Ctx> {
  const opts: ChatFeatureOptions<Ctx> = options ?? ({} as ChatFeatureOptions<Ctx>);
  positiveInteger(opts.maxBodyBytes, "maxBodyBytes");
  if (opts.engine !== undefined && chatEngineControls(opts.engine) === undefined) {
    throw new TypeError("chatFeature({ engine }) requires an engine created by createChatEngine().");
  }
  let voiceConfig:
    | {
        readonly transcriber?: SpeechTranscriber;
        readonly maxBytes: number;
        readonly allowedMimeTypes?: readonly string[];
        readonly route?: (ctx: Ctx) => MaybePromise<TranscriptionRoute | null | undefined>;
        readonly timeoutMs?: number;
      }
    | undefined;
  if (opts.voice !== undefined && opts.voice !== false) {
    if (opts.voice === true) {
      voiceConfig = validateTranscribeLimits({});
    } else if (typeof opts.voice === "object" && opts.voice !== null && !Array.isArray(opts.voice)) {
      if (opts.voice.transcriber !== undefined && typeof opts.voice.transcriber.transcribe !== "function") {
        throw new TypeError("chatFeature: voice.transcriber must implement transcribe().");
      }
      if (opts.voice.route !== undefined && typeof opts.voice.route !== "function") {
        throw new TypeError("chatFeature: voice.route must be a function.");
      }
      const limits = validateTranscribeLimits(opts.voice);
      voiceConfig = {
        ...limits,
        ...(opts.voice.transcriber !== undefined ? { transcriber: opts.voice.transcriber } : {}),
        ...(opts.voice.route !== undefined ? { route: opts.voice.route } : {}),
      };
    } else {
      throw new TypeError("chatFeature: voice must be a boolean or an options object.");
    }
  }
  const sessions = opts.sessions ?? true;
  const maxBodyBytes = opts.maxBodyBytes ?? DEFAULT_CHAT_MAX_BODY_BYTES;

  const buildEngine = (env: MountEnv): ChatEngine<Ctx> => {
    if (opts.engine !== undefined) return opts.engine;
    const { router: ownRouter, route, resolveRouting, attachments, ...rest } = opts;
    // Strip the feature-only keys so only Chat Engine options reach createChatEngine.
    const engineOptions: Record<string, unknown> &
      Omit<
        CreateChatEngineOptions<Ctx>,
        "router" | "onError" | "route" | "resolveRouting" | "attachments"
      > = {
      ...rest,
    };
    for (const key of FEATURE_ONLY_KEYS) delete engineOptions[key];
    const expectedAttachmentBasePath = `${env.basePath}/chat/attachments`;
    let resolvedAttachments = attachments;
    if (
      attachments !== undefined &&
      attachments !== null &&
      typeof attachments === "object" &&
      !Array.isArray(attachments)
    ) {
      if (attachments.basePath !== undefined) {
        const normalized = normalizeAttachmentBasePath(attachments.basePath);
        if (normalized !== expectedAttachmentBasePath) {
          throw new TypeError(
            `chatFeature: attachments.basePath (${JSON.stringify(normalized)}) must match the mounted attachment route "${expectedAttachmentBasePath}".`,
          );
        }
      }
      resolvedAttachments = { ...attachments, basePath: expectedAttachmentBasePath };
    }
    const router = ownRouter ?? env.router;
    if (router === undefined) {
      throw new TypeError("chatFeature() needs a router: pass createPelenServer({ router }) or chatFeature({ router }).");
    }
    const settings = env.settings;
    // Inherit settings routing only when targeting this same Router: an override or Ladder for
    // another Router's catalog could name a provider this Router does not have.
    const inheritSettings =
      route === undefined &&
      resolveRouting === undefined &&
      engineOptions.agent?.route === undefined &&
      settings !== undefined &&
      settings.router === router;
    const wiredResolveRouting =
      inheritSettings && settings.resolveRouting !== undefined
        ? (ctx: Ctx) => settings.resolveRouting!(ctx)
        : resolveRouting;
    const pinned =
      inheritSettings && settings.resolveRouting === undefined
        ? async (ctx: Ctx) => (await settings.getOverride(ctx)) ?? undefined
        : route;
    return createChatEngine<Ctx>({
      ...engineOptions,
      router,
      ...(resolvedAttachments !== undefined ? { attachments: resolvedAttachments } : {}),
      ...(pinned !== undefined ? { route: pinned } : {}),
      ...(wiredResolveRouting !== undefined ? { resolveRouting: wiredResolveRouting } : {}),
      onError: (err, ctx) => env.report(err, { feature: "chat", ctx }),
    });
  };

  const feature: InternalFeature = {
    name: "chat",
    [MOUNT]: (env) => {
      const engine = buildEngine(env);
      const ctxOf = (req: Request): Ctx => env.ctxOf(req) as Ctx;
      const chatHandler = createChatHandler<Ctx>({
        engine,
        ...(env.hasAuthorization ? { authorize: ctxOf } : {}),
        limits: { maxBodyBytes },
        heartbeatMs: env.heartbeatMs,
        onError: (err, ctx) => env.report(err, { feature: "chat", ctx }),
      });
      const routes: InternalRoute[] = [
        {
          feature: "chat",
          methods: ["POST"],
          pattern: "/chat",
          contentTypes: () => JSON_ONLY,
          chatProtocol: true,
          maxBodyBytes,
          handler: (req) => chatHandler(req),
        },
      ];
      const attachmentService = chatEngineControls(engine)?.attachments as
        | ResolvedChatAttachmentService<Ctx>
        | undefined;
      if (attachmentService !== undefined) {
        const expectedAttachmentBasePath = `${env.basePath}/chat/attachments`;
        if (attachmentService.basePath !== expectedAttachmentBasePath) {
          throw new TypeError(
            `chatFeature: engine attachment basePath (${JSON.stringify(attachmentService.basePath)}) must match the mounted attachment route "${expectedAttachmentBasePath}".`,
          );
        }
        const reportAttachmentError = (err: unknown, ctx: Ctx | undefined): void =>
          env.report(err, { feature: "chat", ctx });
        routes.push(
          {
            feature: "chat",
            methods: ["POST"],
            pattern: "/chat/attachments",
            contentTypes: () => attachmentService.limits.allowedMimeTypes,
            maxBodyBytes: attachmentService.limits.maxFileBytes,
            handler: (req) =>
              handleAuthorizedAttachmentRequest({
                service: attachmentService,
                ctx: ctxOf(req),
                request: req,
                action: "upload",
                onError: reportAttachmentError,
              }),
          },
          {
            feature: "chat",
            methods: ["GET", "HEAD", "DELETE"],
            pattern: "/chat/attachments/:id",
            maxBodyBytes: SESSIONS_MAX_BODY_BYTES,
            handler: (req, route) => {
              const method = req.method.toUpperCase();
              const action =
                method === "HEAD" ? "head" : method === "DELETE" ? "delete" : "get";
              return handleAuthorizedAttachmentRequest({
                service: attachmentService,
                ctx: ctxOf(req),
                request: req,
                action,
                id: route.params.id,
                onError: reportAttachmentError,
              });
            },
          },
        );
      }
      if (voiceConfig !== undefined) {
        const ownRouter = opts.engine === undefined ? opts.router : undefined;
        const transcriber = voiceConfig.transcriber ?? ownRouter ?? env.router;
        if (transcriber === undefined || typeof transcriber.transcribe !== "function") {
          throw new TypeError(
            "chatFeature({ voice }) needs a router or voice.transcriber: pass createPelenServer({ router }), chatFeature({ router }), or chatFeature({ voice: { transcriber } }).",
          );
        }
        // An explicit `voice.route` replaces everything the settings feature would resolve.
        const settings =
          voiceConfig.route === undefined && env.settings?.router === transcriber ? env.settings : undefined;
        const voiceRoute = voiceConfig.route ?? settings?.getVoiceOverride;
        const voiceRoutes = settings?.getTranscriptionRoutes;
        const transcribeContentTypes = acceptedTranscribeContentTypes(voiceConfig.allowedMimeTypes);
        const reportTranscribeError = (err: unknown, ctx: Ctx | undefined): void =>
          env.report(err, { feature: "chat", ctx });
        routes.push({
          feature: "chat",
          methods: ["POST"],
          pattern: "/chat/transcribe",
          contentTypes: () => transcribeContentTypes,
          maxBodyBytes: voiceConfig.maxBytes + MULTIPART_TRANSCRIBE_OVERHEAD_BYTES,
          handler: (req) =>
            handleAuthorizedTranscribeRequest({
              transcriber,
              ctx: ctxOf(req),
              request: req,
              maxBytes: voiceConfig.maxBytes,
              ...(voiceConfig.allowedMimeTypes !== undefined
                ? { allowedMimeTypes: voiceConfig.allowedMimeTypes }
                : {}),
              ...(voiceRoute !== undefined ? { route: voiceRoute } : {}),
              ...(voiceRoutes !== undefined ? { routes: voiceRoutes } : {}),
              ...(voiceConfig.timeoutMs !== undefined ? { timeoutMs: voiceConfig.timeoutMs } : {}),
              onError: reportTranscribeError,
            }),
        });
      }
      const features: PelenFeatureName[] = ["chat"];
      if (sessions) {
        const sessionsHandler = createChatSessionsHandler<Ctx>({
          engine,
          ...(env.hasAuthorization ? { authorize: ctxOf } : {}),
          basePath: `${env.basePath}/chat/sessions`,
          onError: (err, ctx) => env.report(err, { feature: "sessions", ctx }),
        });
        routes.push(
          {
            feature: "sessions",
            methods: ["GET"],
            pattern: "/chat/sessions",
            maxBodyBytes: SESSIONS_MAX_BODY_BYTES,
            handler: (req) => sessionsHandler(req),
          },
          {
            feature: "sessions",
            methods: ["GET", "PATCH", "DELETE"],
            pattern: "/chat/sessions/:id",
            contentTypes: () => JSON_ONLY,
            maxBodyBytes: SESSIONS_MAX_BODY_BYTES,
            handler: (req) => sessionsHandler(req),
          },
        );
        features.push("sessions");
      }
      return { routes, features };
    },
  };
  return feature as unknown as PelenFeature<"chat", Ctx>;
}
