import { MIXED_SPACE_HINT } from "../../ai/capabilities.js";
import { PelenError } from "../../ai/errors.js";
import type { ProviderRateLimits } from "../../ai/transports/rate-limits.js";
import type { Router } from "../../ai/types.js";
import type { ProviderUsageStatus } from "../../ai/usage/types.js";
import type {
  AiCapability,
  AiCapabilityState,
  AiLadderRouteStatus,
  AiLadderWrite,
  AiModelEnabledWrite,
  AiModelInUse,
  AiModelsQuery,
  AiProviderModels,
  AiProviderRateLimits,
  AiProviderStatus,
  AiProviderUsage,
  AiRoute,
  AiSettingsSnapshot,
} from "../protocol.js";
import {
  catalogAllows,
  chatProviderAvailability,
  createCapabilitySource,
  ladderUses,
  type CapabilitySource,
  type CapabilityStatus,
  type DeploymentState,
} from "./ai-settings-capabilities.js";
import {
  AI_CAPABILITIES,
  AiSettingsError,
  copyRoute,
  includesRoute,
  invalidRequest,
  isAiCapability,
  isLadderId,
  ladderConflict,
  ladderUnavailable,
  parseLadderWrite,
  parseModelEnabledWrite,
  parseModelsQuery,
  requireKnown,
  SERVICE_ERROR_MESSAGES,
  type ModelVerdict,
} from "./ai-settings-shared.js";
import {
  memoryAiSettingsStore,
  type AiLadderWriteResult,
  type AiSettingsStore,
  type StoredAiLadder,
} from "./ai-settings-store.js";

export { AiSettingsError, type AiSettingsErrorCode } from "./ai-settings-shared.js";

type MaybePromise<T> = T | Promise<T>;

/** Capabilities whose saved ladders a Pelen Server applies by itself. */
const DEFAULT_CAPABILITIES: readonly AiCapability[] = ["chat", "transcription"];

/**
 * Options for {@link createAiSettingsService}.
 *
 * @typeParam Ctx - Request context passed to the store.
 */
export interface CreateAiSettingsServiceOptions<Ctx = undefined> {
  /** Router whose providers, models and deployment ladders the settings describe. */
  router: Router;
  /**
   * Persistence for saved ladders and Disabled Models.
   * @default memoryAiSettingsStore()
   * One in-memory state shared by every principal and lost on restart.
   */
  store?: AiSettingsStore<Ctx>;
  /**
   * AI Capabilities to expose. Add `"embedding"` and `"image"` only when the application passes
   * {@link AiSettingsService.routes} to its own embedding and image calls.
   * @default ["chat", "transcription"]
   */
  capabilities?: readonly AiCapability[];
  /**
   * Called when one capability could not be read for a snapshot. The snapshot is still returned, with
   * that capability read-only.
   * @default undefined
   */
  onCapabilityError?: (error: unknown, ctx: Ctx, capability: AiCapability) => void;
  /**
   * Clock used for the snapshot's `updatedAt`.
   * @default () => new Date()
   */
  now?: () => Date;
}

/**
 * Transport-neutral service for reading AI Settings Snapshots, saving ladders and choosing models.
 *
 * @typeParam Ctx - Request context passed to the store.
 */
export interface AiSettingsService<Ctx = undefined> {
  /** Resolves to the current AI Settings Snapshot for the principal. */
  get(ctx: Ctx, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  /**
   * Saves or resets the ladder of one capability and resolves to the committed snapshot.
   * @throws {@link AiSettingsError} Rejects with `code` `"conflict"` for a stale revision, `"model_disabled"` or `"unknown_model"` for a step that cannot be selected, `"invalid_request"` for a malformed ladder, mixed Embedding Spaces or a capability that is not exposed (`status` 404), or `"unavailable"` when the store or provider check fails.
   */
  saveLadder(ctx: Ctx, input: AiLadderWrite, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  /**
   * Lists or refreshes one provider's models for a capability, including Disabled Models and saved steps.
   * @throws {@link AiSettingsError} Rejects with `code` `"invalid_request"` for a provider that cannot serve the capability or a capability that is not exposed (`status` 404), or `"unavailable"` when the store cannot be read.
   */
  models(ctx: Ctx, query: AiModelsQuery, signal?: AbortSignal): Promise<AiProviderModels>;
  /**
   * Enables or disables one model and resolves to the updated snapshot.
   * @throws {@link AiSettingsError} Rejects with `code` `"model_in_use"` for a step of an active ladder, `"unknown_model"` for a model that no provider offers, `"invalid_request"` for malformed input, or `"unavailable"` when the store or provider check fails.
   */
  setModelEnabled(ctx: Ctx, input: AiModelEnabledWrite, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  /**
   * Resolves the saved ladder of a capability, or `undefined` to use the deployment ladder because
   * no saved step is usable or the capability is not exposed. Saved steps that deployment policy
   * rejects are left out. Pass it as `ladder` for chat and as
   * `routes` for the other capabilities. For embedding, compare `EmbeddingResult.space` with the space
   * of your index.
   * @throws {@link AiSettingsError} Rejects with `code` `"unavailable"` when the store cannot be read.
   */
  routes(ctx: Ctx, capability: AiCapability): Promise<readonly AiRoute[] | undefined>;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

function sanitizeProviderUsage(
  usage: ProviderUsageStatus | undefined,
): AiProviderUsage | undefined {
  if (usage === undefined || usage === null || typeof usage !== "object") {
    return undefined;
  }
  if (
    !isFiniteNumber(usage.requests) ||
    !isFiniteNumber(usage.inputTokens) ||
    !isFiniteNumber(usage.outputTokens) ||
    !isFiniteNumber(usage.estimatedCostUsd)
  ) {
    return undefined;
  }
  const clean: AiProviderUsage = {
    requests: usage.requests,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    estimatedCostUsd: usage.estimatedCostUsd,
  };
  if (isFiniteNumber(usage.capUsd)) clean.capUsd = usage.capUsd;
  if (isFiniteNumber(usage.utilization)) clean.utilization = usage.utilization;
  if (typeof usage.exceeded === "boolean") clean.exceeded = usage.exceeded;
  return clean;
}

function sanitizeProviderRateLimits(
  rateLimits: ProviderRateLimits | undefined,
): AiProviderRateLimits | undefined {
  if (rateLimits === undefined || rateLimits === null || typeof rateLimits !== "object") {
    return undefined;
  }
  const clean: AiProviderRateLimits = {};
  let hasAny = false;
  if (isFiniteNumber(rateLimits.limitRequests)) {
    clean.limitRequests = rateLimits.limitRequests;
    hasAny = true;
  }
  if (isFiniteNumber(rateLimits.remainingRequests)) {
    clean.remainingRequests = rateLimits.remainingRequests;
    hasAny = true;
  }
  if (isNonEmptyString(rateLimits.resetRequests)) {
    clean.resetRequests = rateLimits.resetRequests;
    hasAny = true;
  }
  if (isFiniteNumber(rateLimits.limitTokens)) {
    clean.limitTokens = rateLimits.limitTokens;
    hasAny = true;
  }
  if (isFiniteNumber(rateLimits.remainingTokens)) {
    clean.remainingTokens = rateLimits.remainingTokens;
    hasAny = true;
  }
  if (isNonEmptyString(rateLimits.resetTokens)) {
    clean.resetTokens = rateLimits.resetTokens;
    hasAny = true;
  }
  if (isNonEmptyString(rateLimits.resetAt)) {
    clean.resetAt = rateLimits.resetAt;
    hasAny = true;
  }
  if (isFiniteNumber(rateLimits.remainingCredits)) {
    clean.remainingCredits = rateLimits.remainingCredits;
    hasAny = true;
  }
  if (isFiniteNumber(rateLimits.balanceUsd)) {
    clean.balanceUsd = rateLimits.balanceUsd;
    hasAny = true;
  }
  if (isNonEmptyString(rateLimits.updatedAt)) {
    clean.updatedAt = rateLimits.updatedAt;
    hasAny = true;
  }
  return hasAny ? clean : undefined;
}

/**
 * Replaces steps without usable IDs by an empty ladder, which is invalid but keeps its revision, so
 * a client can still reset it. Stores return data that nothing has checked yet.
 */
function usableLadder(stored: StoredAiLadder): StoredAiLadder {
  if (typeof stored.revision !== "string") throw new TypeError("Malformed ladder revision.");
  const routes: unknown = stored.routes;
  if (routes === null) return { revision: stored.revision, routes };
  const usable = Array.isArray(routes) && routes.every((route: Partial<AiRoute> | null) =>
    isLadderId(route?.provider) && isLadderId(route?.model));
  return { revision: stored.revision, routes: usable ? (routes as AiRoute[]).map(copyRoute) : [] };
}

/** Whether current deployment policy accepts these steps. */
function accepts(source: CapabilitySource, routes: readonly AiRoute[]): boolean {
  try {
    source.validate(routes);
    return true;
  } catch (error) {
    if (!(error instanceof PelenError)) throw error;
    return false;
  }
}

/**
 * The saved steps to use: those deployment policy still accepts, in the saved order. A step it
 * rejects (its provider left the deployment) stays saved and is skipped. `undefined` when no
 * step is usable or the usable ones do not form a ladder, so that the deployment ladder applies.
 */
function validRoutes(source: CapabilitySource, routes: StoredAiLadder["routes"]): AiRoute[] | undefined {
  if (routes === null) return undefined;
  const usable = routes.filter((route) => accepts(source, [route]));
  return usable.length > 0 && accepts(source, usable) ? usable.map(copyRoute) : undefined;
}

function modelSettingsUnavailable(cause: unknown): AiSettingsError {
  return new AiSettingsError("unavailable", SERVICE_ERROR_MESSAGES.modelSettingsUnavailable, 503, cause);
}

/** What one snapshot knows about a capability. A missing part could not be read. */
interface LoadedCapability {
  readonly status?: CapabilityStatus;
  readonly stored?: StoredAiLadder;
}

/** Everything a snapshot is built from, read for one principal. */
interface SnapshotInputs extends DeploymentState {
  readonly disabled: readonly AiRoute[];
  readonly capabilities: ReadonlyMap<AiCapability, LoadedCapability>;
}

/**
 * Creates a transport-neutral AI Settings Service.
 *
 * @typeParam Ctx - Request context passed to the store.
 * @param opts - Router, store, exposed capabilities and clock.
 * @returns An {@link AiSettingsService}.
 * @remarks Server-only. Throws a `TypeError` when `capabilities` names an unknown capability or one
 * that the Router does not support. Each new ladder step is checked against the Router's policy, the
 * principal's Disabled Models and live discovery before it is saved.
 * @example
 * ```ts
 * import { createAiSettingsService } from "@pelen/kit/chat/server";
 * import type { Router } from "@pelen/kit/ai";
 *
 * declare const router: Router;
 *
 * const settings = createAiSettingsService({ router });
 * const { capabilities } = await settings.get(undefined);
 *
 * await settings.saveLadder(undefined, {
 *   capability: "chat",
 *   expectedRevision: capabilities.chat!.ladder!.revision,
 *   routes: [{ provider: "openai", model: "gpt-6.2-sol" }],
 * });
 * const ladder = await settings.routes(undefined, "chat");
 * ```
 */
export function createAiSettingsService<Ctx = undefined>(
  opts: CreateAiSettingsServiceOptions<Ctx>,
): AiSettingsService<Ctx> {
  const { router, store = memoryAiSettingsStore<Ctx>(), now = () => new Date() } = opts;
  const { modelSettings } = router;
  const sources = new Map<AiCapability, CapabilitySource>();
  const requested = opts.capabilities ?? DEFAULT_CAPABILITIES;
  for (const capability of requested) {
    if (!isAiCapability(capability)) {
      throw new TypeError(`Unknown AI Capability ${JSON.stringify(capability)}.`);
    }
    const source = createCapabilitySource(router, capability);
    if (source !== undefined) sources.set(capability, source);
    if (opts.capabilities !== undefined && source?.editable !== true) {
      throw new TypeError(`The Router does not support ${capability} settings.`);
    }
  }

  function report(error: unknown, ctx: Ctx, capability: AiCapability): void {
    try {
      void Promise.resolve(opts.onCapabilityError?.(error, ctx, capability)).catch(() => {});
    } catch {
      // Logging errors must never break the snapshot.
    }
  }

  function requireSource(capability: AiCapability): CapabilitySource {
    const source = sources.get(capability);
    if (source === undefined) {
      throw new AiSettingsError("invalid_request", SERVICE_ERROR_MESSAGES.capabilityNotFound, 404);
    }
    return source;
  }

  async function readLadder(ctx: Ctx, capability: AiCapability): Promise<StoredAiLadder> {
    try {
      return usableLadder(await store.readLadder(ctx, capability));
    } catch (error) {
      throw ladderUnavailable(error);
    }
  }

  async function readDisabled(ctx: Ctx): Promise<readonly AiRoute[]> {
    if (modelSettings === undefined) return [];
    try {
      return (await store.listDisabledModels(ctx)).map(copyRoute);
    } catch (error) {
      throw modelSettingsUnavailable(error);
    }
  }

  /** Reads everything a snapshot needs. `known` holds ladders that the caller has already read. */
  async function load(
    ctx: Ctx,
    signal: AbortSignal | undefined,
    known: Partial<Record<AiCapability, StoredAiLadder>> = {},
  ): Promise<SnapshotInputs> {
    const [status, catalog, disabled] = await Promise.all([router.status(), router.listModels(), readDisabled(ctx)]);
    const deployment = { status, catalog };
    const loaded = await Promise.all([...sources].map(async ([capability, source]) => {
      const attempt = async <T>(read: () => MaybePromise<T>): Promise<T | undefined> => {
        try {
          return await read();
        } catch (error) {
          signal?.throwIfAborted();
          report(error instanceof AiSettingsError ? error.cause : error, ctx, capability);
          return undefined;
        }
      };
      const [capabilityStatus, stored] = await Promise.all([
        attempt(() => source.status(deployment, signal)),
        !source.editable ? undefined : known[capability] ?? attempt(() => readLadder(ctx, capability)),
      ]);
      return [capability, { status: capabilityStatus, stored }] as const;
    }));
    signal?.throwIfAborted();
    return { ...deployment, disabled, capabilities: new Map(loaded) };
  }

  /** Steps in use, or `undefined` when they cannot be known. */
  function activeRoutes(source: CapabilitySource, { status, stored }: LoadedCapability): readonly AiRoute[] | undefined {
    if (source.editable && stored === undefined) return undefined;
    return (stored && validRoutes(source, stored.routes)) ?? status?.deployment;
  }

  function capabilityState(
    capability: AiCapability,
    source: CapabilitySource,
    loaded: LoadedCapability,
    disabled: readonly AiRoute[],
  ): AiCapabilityState {
    const { status, stored } = loaded;
    // Without a status, no step can be reported as ready.
    if (status === undefined) {
      return { capability, editable: false, effective: null, providers: [], catalog: [], routes: [] };
    }
    const active = activeRoutes(source, loaded) ?? [];
    // Skipped steps are listed too, as unavailable.
    const usable = stored && validRoutes(source, stored.routes);
    const saved = usable === undefined ? undefined : stored!.routes!;
    const routes = (saved ?? active).map((route): AiLadderRouteStatus => {
      const model = status.catalog.find((entry) => entry.provider === route.provider && entry.model === route.model);
      return {
        ...copyRoute(route),
        // A skipped step cannot answer, whatever its provider says.
        ...(usable !== undefined && !includesRoute(usable, route)
          ? { state: "unconfigured" as const }
          : status.availability(route, usable !== undefined)),
        ...(model?.loaded !== undefined ? { loaded: model.loaded } : {}),
      };
    });
    const effective = routes.find((route) => route.state === "ready" && route.loaded !== false);
    const described = effective ?? routes[0];
    return {
      capability,
      editable: stored !== undefined,
      effective: effective === undefined ? null : copyRoute(effective),
      ...(described !== undefined
        ? {
            effectiveStatus: {
              state: described.state,
              ...(described.cooldownUntil !== undefined ? { cooldownUntil: described.cooldownUntil } : {}),
            },
          }
        : {}),
      providers: status.providers(active),
      catalog: status.catalog.filter((entry) => !includesRoute(disabled, entry) || includesRoute(active, entry)),
      routes,
      ...(stored !== undefined
        ? {
            ladder: {
              revision: stored.revision,
              deployment: status.deployment.map(copyRoute),
              saved: stored.routes,
              invalid: stored.routes !== null && usable === undefined,
            },
          }
        : {}),
    };
  }

  function snapshot({ status, disabled, capabilities: loaded }: SnapshotInputs): AiSettingsSnapshot {
    const capabilities: AiSettingsSnapshot["capabilities"] = {};
    const inUse: AiModelInUse[] = [];
    for (const capability of AI_CAPABILITIES) {
      const source = sources.get(capability);
      const entry = loaded.get(capability);
      if (source === undefined || entry === undefined) continue;
      const state = capabilityState(capability, source, entry, disabled);
      capabilities[capability] = state;
      inUse.push(...state.routes.map((route) => ({ ...copyRoute(route), capability })));
    }
    const chatRoutes = capabilities.chat?.routes ?? [];
    return {
      capabilities,
      providers: status.providers.map((entry): AiProviderStatus => {
        const usage = sanitizeProviderUsage(entry.usage);
        const rateLimits = sanitizeProviderRateLimits(entry.rateLimits);
        return {
          id: String(entry.provider),
          ...chatProviderAvailability(status, entry, chatRoutes),
          ...(usage !== undefined ? { usage } : {}),
          ...(rateLimits !== undefined ? { rateLimits } : {}),
        };
      }),
      models: { editable: modelSettings !== undefined, disabled: disabled.map(copyRoute), inUse },
      updatedAt: now().toISOString(),
    };
  }

  /** Looks a model up in its provider's inventory, which can contact the provider. */
  async function verify(
    list: () => Promise<Pick<AiProviderModels, "issues"> & { models: readonly AiRoute[] }>,
    route: AiRoute,
    signal: AbortSignal | undefined,
  ): Promise<ModelVerdict> {
    const { models, issues } = await list();
    // A cancelled lookup resolves to a Catalog fallback with a "timeout" issue.
    signal?.throwIfAborted();
    if (includesRoute(models, route)) return "ok";
    return issues.some((issue) => issue === "rate_limited" || issue === "timeout" || issue === "unavailable")
      ? "unverified"
      : "unknown";
  }

  return {
    async get(ctx, signal) {
      return snapshot(await load(ctx, signal));
    },

    async saveLadder(ctx, input, signal) {
      const write = parseLadderWrite(input);
      if (write === null) throw invalidRequest();
      const { capability, expectedRevision, routes } = write;
      const source = requireSource(capability);
      if (!source.editable) {
        throw new AiSettingsError("invalid_request", SERVICE_ERROR_MESSAGES.capabilityNotFound, 404);
      }

      const current = await readLadder(ctx, capability);
      if (current.revision !== expectedRevision) throw ladderConflict();
      signal?.throwIfAborted();
      if (routes !== null) {
        // Skipped steps that are already saved may stay; everything else must be accepted.
        const added = routes.filter((route) => !includesRoute(current.routes ?? [], route) || accepts(source, [route]));
        try {
          source.validate(added);
          // A skipped step returns with its provider: only a usable saved step proves its Embedding Space.
          if (capability === "embedding" && added.length < routes.length) {
            const usable = (current.routes ?? []).filter((route) => accepts(source, [route]));
            if (usable.length === 0) throw new PelenError("invalid_request", { hint: MIXED_SPACE_HINT });
            source.validate([...added, ...usable.filter((route) => !includesRoute(added, route))]);
          }
        } catch (error) {
          if (!(error instanceof PelenError)) throw error;
          throw error.hint === MIXED_SPACE_HINT
            ? new AiSettingsError("invalid_request", SERVICE_ERROR_MESSAGES.mixedSpaces)
            : invalidRequest();
        }
      }

      const inputs = await load(ctx, signal, { [capability]: current });
      const loaded = inputs.capabilities.get(capability);
      if (routes !== null) {
        const deployment = loaded?.status?.deployment ?? [];
        // Steps in use can stay, even when they were disabled or removed from the inventory since.
        const retained = [
          ...(current.routes ?? []),
          ...(validRoutes(source, current.routes) === undefined ? deployment : []),
        ];
        await Promise.all(routes.map(async (route) => {
          if (includesRoute(retained, route)) return;
          if (includesRoute(inputs.disabled, route)) return requireKnown("disabled");
          if (includesRoute(deployment, route) || includesRoute(loaded?.status?.catalog ?? [], route)) return;
          requireKnown(await verify(() => source.listModels(route.provider, { signal }), route, signal));
        }));
      }

      signal?.throwIfAborted();
      let committed: AiLadderWriteResult;
      try {
        committed = await store.saveLadder(ctx, write);
      } catch (error) {
        throw ladderUnavailable(error);
      }
      if (!committed.ok) throw ladderConflict();
      const capabilities = new Map(inputs.capabilities);
      capabilities.set(capability, { ...loaded, stored: usableLadder(committed.value) });
      return snapshot({ ...inputs, capabilities });
    },

    async models(ctx, query, signal) {
      const { refresh, ...target } = query;
      const parsed = parseModelsQuery(target);
      if (parsed === null) throw invalidRequest();
      const { capability, provider } = parsed;
      const source = requireSource(capability);
      let listing;
      try {
        listing = await source.listModels(provider, { refresh, signal });
      } catch (error) {
        signal?.throwIfAborted();
        if (
          error instanceof PelenError &&
          (error.code === "invalid_request" || error.code === "unsupported_capability")
        ) throw invalidRequest();
        throw error;
      }
      signal?.throwIfAborted();
      const { models, issues, checkedAt } = listing;
      const saved = source.editable ? (await readLadder(ctx, capability)).routes ?? [] : [];
      for (const route of saved) {
        if (
          route.provider === provider &&
          !includesRoute(models, route) &&
          validRoutes(source, [route]) !== undefined
        ) models.push({ ...copyRoute(route), capabilities: [], source: "saved" });
      }
      return { capability, provider, models, issues, checkedAt };
    },

    async setModelEnabled(ctx, input, signal) {
      const write = parseModelEnabledWrite(input);
      if (write === null) throw invalidRequest();
      if (modelSettings === undefined) {
        throw new AiSettingsError("invalid_request", SERVICE_ERROR_MESSAGES.modelsNotFound, 404);
      }
      signal?.throwIfAborted();

      const route = copyRoute(write);
      if (!write.enabled) {
        const inputs = await load(ctx, signal);
        for (const [capability, source] of sources) {
          const loaded = inputs.capabilities.get(capability)!;
          const active = activeRoutes(source, loaded);
          if (active === undefined) throw ladderUnavailable(undefined);
          if (ladderUses(active, route, loaded.status?.providers(active))) {
            throw new AiSettingsError("model_in_use", SERVICE_ERROR_MESSAGES.modelInUse, 409);
          }
        }
        const known =
          // An already disabled model is known, so repeating the write succeeds.
          includesRoute(inputs.disabled, route) ||
          catalogAllows(inputs.catalog, route) ||
          [...inputs.capabilities.values()].some(({ status }) => includesRoute(status?.catalog ?? [], route));
        if (!known) {
          if (!modelSettings.allows(route)) requireKnown("unknown");
          requireKnown(await verify(async () => {
            const { models, issues } = await modelSettings.listProviderModels(route.provider, { signal });
            return {
              models: models.filter((entry) => entry.allowed).map((entry) => ({ provider: entry.provider, model: entry.id })),
              issues,
            };
          }, route, signal));
        }
        signal?.throwIfAborted();
      }

      try {
        await store.setModelDisabled(ctx, route, !write.enabled);
      } catch (error) {
        throw modelSettingsUnavailable(error);
      }
      return snapshot(await load(ctx, signal));
    },

    async routes(ctx, capability) {
      const source = sources.get(capability);
      return source?.editable === true
        ? validRoutes(source, (await readLadder(ctx, capability)).routes)
        : undefined;
    },
  };
}
