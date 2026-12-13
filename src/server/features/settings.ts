/**
 * `aiSettingsFeature`: the AI settings Pelen Feature (`GET`/`PUT`/`DELETE {basePath}/ai/settings`).
 *
 * @module
 */
import type { Router } from "../../ai/types.js";
import { createAiSettingsHandler } from "../../chat/server/ai-settings.js";
import type { AiModelOverride, AiQuickPick } from "../../chat/protocol.js";
import { JSON_ONLY, MOUNT, type InternalFeature } from "../internal.js";
import type { PelenFeature } from "../types.js";

type MaybePromise<T> = T | Promise<T>;

const SETTINGS_MAX_BODY_BYTES = 16_384;

/** Options shared by both {@link AiSettingsFeatureOptions} storage modes. */
interface AiSettingsFeatureCommonOptions {
  /**
   * The Router whose catalog and provider status the settings describe; falls back to
   * `createPelenServer({ router })`.
   * @default the server's `router`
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
   * @default undefined (the Router's own fallback ladder decides)
   */
  defaults?: AiModelOverride;
  /**
   * Clock for the snapshot's `updatedAt`.
   * @default () => new Date()
   */
  now?: () => Date;
}

/** Per-principal storage: you persist the Model Override (recommended for multi-user apps). */
interface AiSettingsFeatureStorageOptions<Ctx> extends AiSettingsFeatureCommonOptions {
  /** Reads the Model Override for the request principal (`null` = none). */
  getOverride: (ctx: Ctx) => MaybePromise<AiModelOverride | null>;
  /** Stores the Model Override for the request principal (`null` clears it). */
  setOverride: (ctx: Ctx, override: AiModelOverride | null) => MaybePromise<void>;
}

/** Default storage: one process-wide in-memory Model Override (single-tenant). */
interface AiSettingsFeatureMemoryOptions extends AiSettingsFeatureCommonOptions {
  /**
   * Omit both callbacks to use the process-wide in-memory override.
   * @default undefined
   */
  getOverride?: undefined;
  /**
   * Omit both callbacks to use the process-wide in-memory override.
   * @default undefined
   */
  setOverride?: undefined;
}

/**
 * Options for {@link aiSettingsFeature}: pass both `getOverride` and `setOverride` to store the Model
 * Override per principal, or neither for the process-wide in-memory default.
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
  | AiSettingsFeatureMemoryOptions;

/**
 * Creates the AI settings Pelen Feature for the `settings` slot of `createPelenServer`. It mounts
 * `GET {basePath}/ai/settings` (snapshot), `PUT` (set the Model Override; JSON body up to 16 KiB,
 * declared and streamed) and `DELETE` (reset it). When the chat feature runs in router mode without
 * its own `route` and resolves to the **same Router instance** as this feature, chat turns use the
 * principal's explicit Model Override as their pinned route; with no override set (`defaults` are
 * never pinned) or with a different chat Router, chat keeps the Router's fallback ladder.
 *
 * **Warning:** without `getOverride`/`setOverride` the override lives in one process-wide in-memory
 * slot shared by every user and request (single-tenant, lost on restart). For multi-user apps pass
 * ctx-keyed `getOverride`/`setOverride` backed by your own storage.
 *
 * Errors are reported to the server `onError` with `feature: "settings"` and the principal.
 *
 * @typeParam Ctx - The principal type resolved by the Pelen Server's `authorize`.
 * @param options - Router, quick picks, defaults and Model Override storage. @default {}
 * @returns A Pelen Feature for `createPelenServer({ settings })`.
 * @throws {TypeError} When only one of `getOverride`/`setOverride` is a function.
 * @throws {TypeError} (at `createPelenServer`) When neither this feature nor the server has a
 *   `router`.
 *
 * @example
 * ```ts
 * import { anthropic, pelen as createRouter } from "@pelen/kit/ai";
 * import { aiSettingsFeature, createPelenServer } from "@pelen/kit/server";
 *
 * type User = { userId: string };
 * const overrides = new Map<string, { provider: string; model: string }>();
 *
 * export const server = createPelenServer<User>({
 *   router: createRouter({ providers: [anthropic({ defaultModel: "claude-sonnet-5-5" })] }),
 *   authorize: (req) => {
 *     const userId = req.headers.get("x-user-id");
 *     return userId === null ? null : { userId };
 *   },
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
  let memory: AiModelOverride | null = null;
  const getOverride: (ctx: Ctx) => MaybePromise<AiModelOverride | null> =
    opts.getOverride !== undefined ? (ctx) => opts.getOverride!(ctx) : () => memory;
  const setOverride: (ctx: Ctx, override: AiModelOverride | null) => MaybePromise<void> =
    opts.setOverride !== undefined
      ? (ctx, override) => opts.setOverride!(ctx, override)
      : (_ctx, override) => {
          memory = override;
        };

  const feature: InternalFeature = {
    name: "settings",
    [MOUNT]: (env) => {
      const router = opts.router ?? env.router;
      if (router === undefined) {
        throw new TypeError(
          "aiSettingsFeature() needs a router: pass createPelenServer({ router }) or aiSettingsFeature({ router }).",
        );
      }
      const handler = createAiSettingsHandler<Ctx>({
        router,
        authorize: (req) => env.ctxOf(req) as Ctx,
        getOverride,
        setOverride,
        ...(opts.quickPicks !== undefined ? { quickPicks: opts.quickPicks } : {}),
        ...(opts.defaults !== undefined ? { defaults: opts.defaults } : {}),
        ...(opts.now !== undefined ? { now: opts.now } : {}),
        onError: (err, ctx) => env.report(err, { feature: "settings", ctx }),
      });
      return {
        routes: [
          {
            feature: "settings",
            methods: ["GET", "PUT", "DELETE"],
            pattern: "/ai/settings",
            contentTypes: (method) => (method === "PUT" ? JSON_ONLY : undefined),
            maxBodyBytes: SETTINGS_MAX_BODY_BYTES,
            handler: (req) => handler(req),
          },
        ],
        features: ["settings"],
        // Share only the explicit Model Override: pinning `defaults` on chat would disable the
        // Router's fallback ladder for every principal that never picked a model.
        settings: { router, getOverride: async (ctx) => (await getOverride(ctx as Ctx)) ?? null },
      };
    },
  };
  return feature as unknown as PelenFeature<"settings", Ctx>;
}
