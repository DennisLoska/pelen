/**
 * `aiSettingsFeature`: the AI settings Pelen Feature (`GET`/`PUT`/`DELETE {basePath}/ai/settings`,
 * `GET`/`POST`/`PUT {basePath}/ai/settings/models` when the Router supports model settings,
 * plus optional Ladder Override routes when `ladder` is enabled and Capability Ladder routes when
 * `capabilities` is set).
 *
 * @module
 */
import type { Router } from "../../ai/types.js";
import {
  aiSettingsCapabilitiesEndpoint,
  aiSettingsLadderEndpoints,
  aiSettingsModelsEndpoint,
  aiSettingsVoiceEndpoint,
} from "../../chat/endpoints.js";
import type { AiLadderCapability, AiModelOverride, AiQuickPick, AiVoiceOverride } from "../../chat/protocol.js";
import {
  createAiSettingsCapabilitiesHandler,
  createAiSettingsHandler,
  createAiSettingsLadderHandlers,
  createAiSettingsModelsHandler,
  createAiSettingsVoiceHandler,
} from "../../chat/server/ai-settings.js";
import { createAiSettingsService } from "../../chat/server/ai-settings-service.js";
import {
  isLadderCapability,
  type AiCapabilityLadderStores,
} from "../../chat/server/capability-ladders.js";
import {
  memoryDisabledModelStore,
  type AiDisabledModelStore,
} from "../../chat/server/disabled-model-store.js";
import { memoryLadderStore, type AiLadderStore } from "../../chat/server/ladder-store.js";
import { JSON_ONLY, MOUNT, type InternalFeature, type InternalRoute } from "../internal.js";
import type { PelenFeature } from "../types.js";

type MaybePromise<T> = T | Promise<T>;

const SETTINGS_PATH = "/ai/settings";
const SETTINGS_MAX_BODY_BYTES = 16_384;

/** Options shared by both {@link AiSettingsFeatureOptions} storage modes. */
interface AiSettingsFeatureCommonOptions<Ctx = unknown> {
  /**
   * The Router whose catalog and provider status the settings describe; falls back to
   * `createPelenServer({ router })`.
   * @default undefined — uses the Pelen Server's Router.
   */
  router?: Router;
  /**
   * One-click model choices shown in AI Settings.
   * @default []
   */
  quickPicks?: readonly AiQuickPick[];
  /**
   * The route AI Settings reports as the default when no Model Override is set. Never pinned on
   * chat turns: without an explicit Model Override chat keeps the Router's fallback ladder.
   * The snapshot's `effective` route can therefore differ from the route chat uses. To pin
   * `defaults` too, pass `route: async (ctx) => (await getOverride(ctx)) ?? defaults` to `chatFeature`.
   * @default undefined — the snapshot uses the first available provider default on the Ladder.
   */
  defaults?: AiModelOverride;
  /**
   * Clock for the snapshot's `updatedAt`.
   * @default () => new Date()
   */
  now?: () => Date;
  /**
   * Enables editable Ladder Override routes (`PUT {basePath}/ai/settings/ladder` and
   * `GET`/`POST {basePath}/ai/settings/ladder/models`) and adds `ladderSettings` to the snapshot.
   * Pass `true` for a single-tenant in-memory store, or `{ store }` for a principal-keyed
   * `AiLadderStore` (from `@pelen/kit/chat/server`).
   * @default undefined — Ladder Override routes and `ladderSettings` are omitted.
   */
  ladder?:
    | true
    | {
        /** Persistence store for the principal's Ladder Override. */
        store: AiLadderStore<Ctx>;
      };
  /**
   * Persists Disabled Models changed through `PUT {basePath}/ai/settings/models`. Pass `true` for a
   * single-tenant in-memory store, or `{ store }` for a principal-keyed `AiDisabledModelStore`
   * (from `@pelen/kit/chat/server`). Model discovery works without it.
   * @default undefined — in memory when `getOverride` and `setOverride` are omitted; otherwise read-only.
   */
  models?:
    | true
    | {
        /** Persistence store for the principal's Disabled Models. */
        store: AiDisabledModelStore<Ctx>;
      };
  /**
   * Enables persisted voice transcription override routes (`PUT`/`DELETE {basePath}/ai/settings/voice`)
   * and marks `voiceSettings.editable` as `true`. Pass `true` for a single-tenant in-memory
   * override, or `{ getOverride, setOverride }` keyed by the authenticated principal.
   * @default undefined
   * Voice override write routes are omitted and `voiceSettings.editable` is `false`.
   */
  voice?:
    | true
    | {
        /** Reads the voice transcription override for the request principal (`null` = none). */
        getOverride: (ctx: Ctx) => MaybePromise<AiVoiceOverride | null>;
        /** Stores the voice transcription override for the request principal (`null` clears it). */
        setOverride: (ctx: Ctx, override: AiVoiceOverride | null) => MaybePromise<void>;
      };
  /**
   * Makes the ladders of other AI Capabilities editable (`GET`/`PUT`/`POST
   * {basePath}/ai/settings/capabilities`) and adds their state to the snapshot. For each capability
   * pass `true` for a single-tenant in-memory store, or `{ store }` for a principal-keyed
   * `AiLadderStore` (from `@pelen/kit/chat/server`). Every capability needs its own store instance.
   * @default undefined
   * Only the chat ladder can be edited.
   */
  capabilities?: {
    /**
     * Embedding ladder. Pass the resolved routes to `router.embed({ routes })` yourself.
     * @default undefined
     * The embedding ladder cannot be edited and is not in the snapshot.
     */
    embedding?: true | {
      /** Persistence store for the principal's embedding ladder. */
      store: AiLadderStore<Ctx>;
    };
    /**
     * Image generation ladder. The application generates the images.
     * @default undefined
     * The image ladder cannot be edited and is not in the snapshot.
     */
    image?: true | {
      /** Persistence store for the principal's image ladder. */
      store: AiLadderStore<Ctx>;
    };
    /**
     * Speech-to-text ladder, followed by `chatFeature({ voice })` when no voice override is set.
     * @default undefined
     * Transcription uses the voice override or the deployment ladder.
     */
    transcription?: true | {
      /** Persistence store for the principal's transcription ladder. */
      store: AiLadderStore<Ctx>;
    };
  };
}

/** Per-principal storage: you persist the Model Override (recommended for multi-user apps). */
interface AiSettingsFeatureStorageOptions<Ctx> extends AiSettingsFeatureCommonOptions<Ctx> {
  /** Reads the Model Override for the request principal (`null` = none). */
  getOverride: (ctx: Ctx) => MaybePromise<AiModelOverride | null>;
  /** Stores the Model Override for the request principal (`null` clears it). */
  setOverride: (ctx: Ctx, override: AiModelOverride | null) => MaybePromise<void>;
}

/** Default storage: one in-memory Model Override (single-tenant). */
interface AiSettingsFeatureMemoryOptions<Ctx> extends AiSettingsFeatureCommonOptions<Ctx> {
  /**
   * Omit both callbacks to use the in-memory override.
   * @default undefined
   */
  getOverride?: undefined;
  /**
   * Omit both callbacks to use the in-memory override.
   * @default undefined
   */
  setOverride?: undefined;
}

/**
 * Options for {@link aiSettingsFeature}: pass both `getOverride` and `setOverride` to store the Model
 * Override per principal, or neither for the in-memory default.
 *
 * @typeParam Ctx - The principal type resolved by the Pelen Server's `authorize`.
 *
 * @example
 * ```ts
 * import type { AiSettingsFeatureOptions } from "@pelen/kit/server";
 *
 * const overrides = new Map<string, { provider: string; model: string }>();
 * const options: AiSettingsFeatureOptions<{ userId: string }> = {
 *   getOverride: (ctx) => overrides.get(ctx.userId) ?? null,
 *   setOverride: (ctx, override) => {
 *     if (override === null) overrides.delete(ctx.userId);
 *     else overrides.set(ctx.userId, override);
 *   },
 * };
 * ```
 */
export type AiSettingsFeatureOptions<Ctx = undefined> =
  | AiSettingsFeatureStorageOptions<Ctx>
  | AiSettingsFeatureMemoryOptions<Ctx>;

/**
 * Creates the AI settings Pelen Feature for the `settings` slot of `createPelenServer`. It mounts
 * `GET {basePath}/ai/settings` (snapshot), `PUT` (set the Model Override; JSON body up to 16 KiB,
 * declared and streamed) and `DELETE` (reset it). When the Router supports model settings, it also
 * mounts `GET`/`POST`/`PUT {basePath}/ai/settings/models` (list, refresh and enable/disable
 * Eligible Models; `PUT` requires a Disabled Model Store via `models` or the default in-memory
 * override mode). When `ladder` is enabled, it also mounts `PUT {basePath}/ai/settings/ladder` and
 * `GET`/`POST {basePath}/ai/settings/ladder/models` behind the same authorization, Origin Guard,
 * JSON Content-Type gate and 16 KiB body cap. When `capabilities` names a capability, it mounts
 * `GET`/`PUT`/`POST {basePath}/ai/settings/capabilities` the same way.
 *
 * When the chat feature runs in router mode without a `route`, `resolveRouting`, or `agent.route`
 * and resolves to the **same Router instance** as this feature, chat turns use the principal's
 * explicit Model Override (or saved Ladder Override when `ladder` is enabled); with no override set
 * (`defaults` are never pinned) or with a different chat Router, chat keeps the Router's fallback
 * ladder.
 *
 * **Warning:** Each feature instance stores one in-memory Model Override (plus one in-memory
 * Disabled Model Store when overrides are omitted or `models: true`, and one in-memory Ladder
 * Override with `ladder: true` and one per capability set to `true`) shared by all users until
 * restart. For multi-user apps, provide `getOverride`, `setOverride`, `models: { store }`,
 * `ladder: { store }` and `capabilities: { embedding: { store } }` backed by your own storage and
 * keyed by the authenticated principal.
 *
 * Internal failures are reported to the server `onError` with `feature: "settings"` and the principal.
 *
 * @typeParam Ctx - The principal type resolved by the Pelen Server's `authorize`.
 * @param options - Router, quick picks, defaults, Model Override storage, model settings and optional Ladder editing. Defaults to `{}`.
 * @returns A Pelen Feature for `createPelenServer({ settings })`.
 * @remarks Throws a `TypeError` unless `getOverride` and `setOverride` are both functions
 * or both omitted, if `ladder`, `models` or an entry of `capabilities` is neither `true` nor
 * `{ store }`, or if `capabilities` has an unknown key. {@link createPelenServer} throws a `TypeError` at mount time if neither
 * the feature nor the server supplies a Router, if `ladder` is enabled for a Router without
 * Ladder settings, if `models` is enabled for a Router without model settings, if `capabilities` is
 * enabled for a Router without capability settings, or if two ladders share one store.
 *
 * @example
 * ```ts
 * import { anthropic, pelen as createRouter } from "@pelen/kit/ai";
 * import { aiSettingsFeature, createPelenServer } from "@pelen/kit/server";
 *
 * type User = { userId: string };
 * declare function verifySession(req: Request): Promise<User | null>;
 * const overrides = new Map<string, { provider: string; model: string }>();
 *
 * export const server = createPelenServer<User>({
 *   router: createRouter({ providers: [anthropic({ defaultModel: "claude-sonnet-5-5" })] }),
 *   authorize: verifySession,
 *   settings: aiSettingsFeature<User>({
 *     getOverride: (ctx) => overrides.get(ctx.userId) ?? null,
 *     setOverride: (ctx, override) => {
 *       if (override === null) overrides.delete(ctx.userId);
 *       else overrides.set(ctx.userId, override);
 *     },
 *   }),
 * });
 * ```
 */
export function aiSettingsFeature<Ctx = undefined>(
  options: AiSettingsFeatureOptions<Ctx> = {},
): PelenFeature<"settings", Ctx> {
  const opts: AiSettingsFeatureOptions<Ctx> = options ?? {};
  const hasGet = typeof opts.getOverride === "function";
  const hasSet = typeof opts.setOverride === "function";
  if (hasGet !== hasSet || (!hasGet && (opts.getOverride !== undefined || opts.setOverride !== undefined))) {
    throw new TypeError("aiSettingsFeature: pass both getOverride and setOverride as functions, or neither.");
  }
  if (opts.ladder !== undefined && opts.ladder !== true) {
    if (
      typeof opts.ladder !== "object" ||
      opts.ladder === null ||
      typeof opts.ladder.store?.read !== "function" ||
      typeof opts.ladder.store?.compareAndSet !== "function"
    ) {
      throw new TypeError("aiSettingsFeature: ladder must be true or { store }.");
    }
  }
  if (opts.models !== undefined && opts.models !== true) {
    if (
      typeof opts.models !== "object" ||
      opts.models === null ||
      typeof opts.models.store?.list !== "function" ||
      typeof opts.models.store?.setDisabled !== "function"
    ) {
      throw new TypeError("aiSettingsFeature: models must be true or { store }.");
    }
  }
  if (opts.voice !== undefined && opts.voice !== true) {
    if (
      typeof opts.voice !== "object" ||
      opts.voice === null ||
      typeof opts.voice.getOverride !== "function" ||
      typeof opts.voice.setOverride !== "function"
    ) {
      throw new TypeError("aiSettingsFeature: voice must be true or { getOverride, setOverride }.");
    }
  }
  if (opts.capabilities !== undefined) {
    const { capabilities } = opts;
    if (
      typeof capabilities !== "object" ||
      capabilities === null ||
      Array.isArray(capabilities) ||
      !Object.keys(capabilities).every(isLadderCapability)
    ) {
      throw new TypeError("aiSettingsFeature: capabilities accepts only embedding, image and transcription.");
    }
    for (const [capability, entry] of Object.entries(capabilities)) {
      if (
        entry !== undefined &&
        entry !== true &&
        (typeof entry?.store?.read !== "function" || typeof entry.store.compareAndSet !== "function")
      ) {
        throw new TypeError(`aiSettingsFeature: capabilities.${capability} must be true or { store }.`);
      }
    }
  }
  let memory: AiModelOverride | null = null;
  let voiceMemory: AiVoiceOverride | null = null;
  const getOverride: (ctx: Ctx) => MaybePromise<AiModelOverride | null> =
    opts.getOverride !== undefined ? (ctx) => opts.getOverride!(ctx) : () => memory;
  const setOverride: (ctx: Ctx, override: AiModelOverride | null) => MaybePromise<void> =
    opts.setOverride !== undefined
      ? (ctx, override) => opts.setOverride!(ctx, override)
      : (_ctx, override) => {
          memory = override;
        };
  const voiceEnabled = opts.voice !== undefined;
  const getVoiceOverride: ((ctx: Ctx) => MaybePromise<AiVoiceOverride | null>) | undefined =
    opts.voice === true
      ? () => voiceMemory
      : opts.voice !== undefined
        ? (ctx) => (opts.voice as { getOverride: (c: Ctx) => MaybePromise<AiVoiceOverride | null> }).getOverride(ctx)
        : undefined;
  const setVoiceOverride: ((ctx: Ctx, override: AiVoiceOverride | null) => MaybePromise<void>) | undefined =
    opts.voice === true
      ? (_ctx, override) => {
          voiceMemory = override;
        }
      : opts.voice !== undefined
        ? (ctx, override) =>
            (opts.voice as { setOverride: (c: Ctx, o: AiVoiceOverride | null) => MaybePromise<void> }).setOverride(
              ctx,
              override,
            )
        : undefined;

  const feature: InternalFeature = {
    name: "settings",
    [MOUNT]: (env) => {
      const router = opts.router ?? env.router;
      if (router === undefined) {
        throw new TypeError(
          "aiSettingsFeature() needs a router: pass createPelenServer({ router }) or aiSettingsFeature({ router }).",
        );
      }
      const ladderStore: AiLadderStore<Ctx> | undefined =
        opts.ladder === true
          ? memoryLadderStore<Ctx>()
          : typeof opts.ladder === "object" && opts.ladder !== null
            ? opts.ladder.store
            : undefined;
      const disabledModelStore: AiDisabledModelStore<Ctx> | undefined =
        typeof opts.models === "object"
          ? opts.models.store
          : opts.models === true || (!hasGet && !hasSet && router.modelSettings !== undefined)
            ? memoryDisabledModelStore<Ctx>()
            : undefined;
      if (voiceEnabled && router.transcriptionSettings === undefined) {
        throw new TypeError(
          "aiSettingsFeature({ voice }) requires a Router with transcription settings.",
        );
      }
      const storeOf = (capability: AiLadderCapability): AiLadderStore<Ctx> | undefined => {
        const entry = opts.capabilities?.[capability];
        return entry === true ? memoryLadderStore<Ctx>() : entry?.store;
      };
      const capabilityLadders: AiCapabilityLadderStores<Ctx> = {
        embedding: storeOf("embedding"),
        image: storeOf("image"),
        transcription: storeOf("transcription"),
      };
      const service = createAiSettingsService<Ctx>({
        router,
        getOverride,
        setOverride,
        ...(getVoiceOverride !== undefined ? { getVoiceOverride } : {}),
        ...(setVoiceOverride !== undefined ? { setVoiceOverride } : {}),
        ...(ladderStore !== undefined ? { ladderStore } : {}),
        ...(disabledModelStore !== undefined ? { disabledModelStore } : {}),
        capabilityLadders,
        onCapabilityError: (err, ctx) => env.report(err, { feature: "settings", ctx }),
        ...(opts.quickPicks !== undefined ? { quickPicks: opts.quickPicks } : {}),
        ...(opts.defaults !== undefined ? { defaults: opts.defaults } : {}),
        ...(opts.now !== undefined ? { now: opts.now } : {}),
      });
      const authorize = (req: Request): Ctx => env.ctxOf(req) as Ctx;
      const onError = (err: unknown, ctx: Ctx): void => env.report(err, { feature: "settings", ctx });
      const handler = createAiSettingsHandler<Ctx>({
        service,
        ...(env.hasAuthorization ? { authorize } : {}),
        onError,
        maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
      });
      const routes: InternalRoute[] = [
        {
          feature: "settings",
          methods: ["GET", "PUT", "DELETE"],
          pattern: SETTINGS_PATH,
          contentTypes: (method) => (method === "PUT" ? JSON_ONLY : undefined),
          maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
          handler: (req) => handler(req),
        },
      ];
      if (service.models !== undefined) {
        const modelsHandler = createAiSettingsModelsHandler<Ctx>({
          service,
          ...(env.hasAuthorization ? { authorize } : {}),
          onError,
          maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
        });
        routes.push({
          feature: "settings",
          methods: ["GET", "POST", "PUT"],
          pattern: aiSettingsModelsEndpoint(SETTINGS_PATH),
          contentTypes: (method) => (method === "GET" ? undefined : JSON_ONLY),
          maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
          handler: (req) => modelsHandler(req),
        });
      }
      if (ladderStore !== undefined) {
        const endpoints = aiSettingsLadderEndpoints(SETTINGS_PATH);
        const { ladder, models } = createAiSettingsLadderHandlers<Ctx>({
          service,
          ...(env.hasAuthorization ? { authorize } : {}),
          onError,
          maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
        });
        routes.push(
          {
            feature: "settings",
            methods: ["PUT"],
            pattern: endpoints.ladder,
            contentTypes: () => JSON_ONLY,
            maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
            handler: (req) => ladder(req),
          },
          {
            feature: "settings",
            methods: ["GET", "POST"],
            pattern: endpoints.models,
            contentTypes: (method) => (method === "POST" ? JSON_ONLY : undefined),
            maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
            handler: (req) => models(req),
          },
        );
      }
      if (voiceEnabled && service.voice !== undefined) {
        const voiceHandler = createAiSettingsVoiceHandler<Ctx>({
          service,
          ...(env.hasAuthorization ? { authorize } : {}),
          onError,
          maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
        });
        routes.push({
          feature: "settings",
          methods: ["PUT", "DELETE"],
          pattern: aiSettingsVoiceEndpoint(SETTINGS_PATH),
          contentTypes: (method) => (method === "PUT" ? JSON_ONLY : undefined),
          maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
          handler: (req) => voiceHandler(req),
        });
      }
      if (service.capabilities !== undefined) {
        const capabilitiesHandler = createAiSettingsCapabilitiesHandler<Ctx>({
          service,
          ...(env.hasAuthorization ? { authorize } : {}),
          onError,
          maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
        });
        routes.push({
          feature: "settings",
          methods: ["GET", "PUT", "POST"],
          pattern: aiSettingsCapabilitiesEndpoint(SETTINGS_PATH),
          contentTypes: (method) => (method === "GET" ? undefined : JSON_ONLY),
          maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
          handler: (req) => capabilitiesHandler(req),
        });
      }
      const ladderService = service.ladder;
      const voiceService = service.voice;
      const capabilitiesService = service.capabilities;
      return {
        routes,
        features: ["settings"],
        // Share only explicit routing overrides: pinning `defaults` on chat would disable the
        // Router's fallback ladder for every principal that never picked a model.
        settings: {
          router,
          getOverride: async (ctx) => (await getOverride(ctx as Ctx)) ?? null,
          ...(ladderService !== undefined
            ? { resolveRouting: (ctx: unknown) => ladderService.resolveRouting(ctx as Ctx) }
            : {}),
          ...(voiceEnabled && voiceService !== undefined
            ? { getVoiceOverride: (ctx: unknown) => voiceService.resolveOverride(ctx as Ctx) }
            : {}),
          ...(capabilitiesService !== undefined && capabilityLadders.transcription !== undefined
            ? {
                getTranscriptionRoutes: (ctx: unknown) =>
                  capabilitiesService.resolveRoutes(ctx as Ctx, "transcription"),
              }
            : {}),
        },
      };
    },
  };
  return feature as unknown as PelenFeature<"settings", Ctx>;
}
