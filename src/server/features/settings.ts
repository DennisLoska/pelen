/**
 * `aiSettingsFeature`: the AI settings Pelen Feature (`GET {basePath}/ai/settings`,
 * `PUT {basePath}/ai/settings/ladders` and `GET`/`POST`/`PUT {basePath}/ai/settings/models`).
 *
 * @module
 */
import type { Router } from "../../ai/types.js";
import { aiSettingsEndpoints } from "../../chat/endpoints.js";
import type { AiCapability } from "../../chat/protocol.js";
import { createAiSettingsRouteHandlers } from "../../chat/server/ai-settings.js";
import { createAiSettingsService } from "../../chat/server/ai-settings-service.js";
import { isAiCapability } from "../../chat/server/ai-settings-shared.js";
import type { AiSettingsStore } from "../../chat/server/ai-settings-store.js";
import { JSON_ONLY, MOUNT, type InternalFeature, type InternalRoute } from "../internal.js";
import type { PelenFeature } from "../types.js";

const SETTINGS_PATH = "/ai/settings";
const SETTINGS_MAX_BODY_BYTES = 16_384;
const STORE_METHODS = ["readLadder", "saveLadder", "listDisabledModels", "setModelDisabled"] as const;

/**
 * Options for {@link aiSettingsFeature}.
 *
 * @typeParam Ctx - The principal type resolved by the Pelen Server's `authorize`.
 *
 * @example
 * ```ts
 * import type { AiSettingsFeatureOptions } from "@pelen/kit/server";
 * import type { AiSettingsStore } from "@pelen/kit/chat/server";
 *
 * declare const store: AiSettingsStore<{ userId: string }>;
 * const options: AiSettingsFeatureOptions<{ userId: string }> = { store };
 * ```
 */
export interface AiSettingsFeatureOptions<Ctx = undefined> {
  /**
   * The Router whose providers, models and ladders the settings describe; falls back to
   * `createPelenServer({ router })`.
   * @default undefined
   * Uses the Pelen Server's Router.
   */
  router?: Router;
  /**
   * Persistence for saved ladders and Disabled Models, keyed by the principal (an `AiSettingsStore`
   * from `@pelen/kit/chat/server`).
   * @default memoryAiSettingsStore()
   * One in-memory state shared by all users until restart.
   */
  store?: AiSettingsStore<Ctx>;
  /**
   * AI Capabilities to expose. The Pelen Server applies saved chat and transcription ladders itself.
   * Add `"embedding"` and `"image"` only when your application passes their saved routes to its own
   * calls, with `createAiSettingsService({ router, store, capabilities }).routes(ctx, capability)` on
   * the same store.
   * @default ["chat", "transcription"]
   */
  capabilities?: readonly AiCapability[];
  /**
   * Clock for the snapshot's `updatedAt`.
   * @default () => new Date()
   */
  now?: () => Date;
}

/**
 * Creates the AI settings Pelen Feature for the `settings` slot of `createPelenServer`. It mounts
 * `GET {basePath}/ai/settings` (snapshot), `PUT {basePath}/ai/settings/ladders` (save or reset one
 * capability's ladder) and `GET`/`POST`/`PUT {basePath}/ai/settings/models` (list, refresh and
 * enable or disable models). JSON bodies are capped at 16 KiB, declared and streamed.
 *
 * When the chat feature runs in router mode without a `route`, `resolveLadder`, or `agent.route`
 * and resolves to the **same Router instance** as this feature, chat turns use the principal's saved
 * chat ladder. Transcription (`chatFeature({ voice })`) follows the saved transcription ladder the
 * same way. With nothing saved, or with a different Router, the Router's own ladders decide.
 *
 * **Warning:** Without a `store`, all users share one in-memory state until restart. For multi-user
 * apps, provide a `store` backed by your own storage and keyed by the authenticated principal.
 *
 * Internal failures are reported to the server `onError` with `feature: "settings"` and the principal.
 *
 * @typeParam Ctx - The principal type resolved by the Pelen Server's `authorize`.
 * @param options - Router, store and exposed capabilities. Defaults to `{}`.
 * @returns A Pelen Feature for `createPelenServer({ settings })`.
 * @remarks Throws a `TypeError` if `store` lacks a method of `AiSettingsStore` or `capabilities` is
 * not an array of AI Capabilities. {@link createPelenServer} throws a `TypeError` at mount time if
 * neither the feature nor the server supplies a Router, or if `capabilities` names a capability that
 * the Router does not support.
 *
 * @example
 * ```ts
 * import { anthropic, pelen as createRouter } from "@pelen/kit/ai";
 * import type { AiSettingsStore } from "@pelen/kit/chat/server";
 * import { aiSettingsFeature, createPelenServer } from "@pelen/kit/server";
 *
 * type User = { userId: string };
 * declare function verifySession(req: Request): Promise<User | null>;
 * declare const store: AiSettingsStore<User>;
 *
 * export const server = createPelenServer<User>({
 *   router: createRouter({ providers: [anthropic({ defaultModel: "claude-sonnet-5-5" })] }),
 *   authorize: verifySession,
 *   settings: aiSettingsFeature<User>({ store }),
 * });
 * ```
 */
export function aiSettingsFeature<Ctx = undefined>(
  options: AiSettingsFeatureOptions<Ctx> = {},
): PelenFeature<"settings", Ctx> {
  const { router: ownRouter, store, capabilities, now } = options ?? {};
  if (store !== undefined && !STORE_METHODS.every((method) => typeof store?.[method] === "function")) {
    throw new TypeError(`aiSettingsFeature: store must implement ${STORE_METHODS.join(", ")}.`);
  }
  if (capabilities !== undefined && !(Array.isArray(capabilities) && capabilities.every(isAiCapability))) {
    throw new TypeError(
      "aiSettingsFeature: capabilities accepts only chat, embedding, image and transcription.",
    );
  }

  const feature: InternalFeature = {
    name: "settings",
    [MOUNT]: (env) => {
      const router = ownRouter ?? env.router;
      if (router === undefined) {
        throw new TypeError(
          "aiSettingsFeature() needs a router: pass createPelenServer({ router }) or aiSettingsFeature({ router }).",
        );
      }
      const report = (err: unknown, ctx: Ctx): void => env.report(err, { feature: "settings", ctx });
      const service = createAiSettingsService<Ctx>({
        router,
        store,
        capabilities,
        onCapabilityError: report,
        now,
      });
      const handlers = createAiSettingsRouteHandlers<Ctx>({
        service,
        ...(env.hasAuthorization ? { authorize: (req: Request) => env.ctxOf(req) as Ctx } : {}),
        onError: report,
        maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
      });
      const endpoints = aiSettingsEndpoints(SETTINGS_PATH);
      const common = {
        feature: "settings",
        contentTypes: (method) => (method === "GET" ? undefined : JSON_ONLY),
        maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
      } satisfies Partial<InternalRoute>;
      return {
        routes: [
          { ...common, methods: ["GET"], pattern: SETTINGS_PATH, handler: handlers.settings },
          { ...common, methods: ["PUT"], pattern: endpoints.ladders, handler: handlers.ladders },
          { ...common, methods: ["GET", "POST", "PUT"], pattern: endpoints.models, handler: handlers.models },
        ],
        features: ["settings"],
        settings: { router, routes: (ctx, capability) => service.routes(ctx as Ctx, capability) },
      };
    },
  };
  return feature as unknown as PelenFeature<"settings", Ctx>;
}
