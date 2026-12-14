import { PelenError } from "../../ai/errors.js";
import { routeCooldowns } from "../../ai/status.js";
import type { ProviderRateLimits } from "../../ai/transports/rate-limits.js";
import type {
  Catalog,
  CatalogModel,
  Cooldown,
  ModelCapabilities,
  ProviderStatus,
  RouteLadder,
  Router,
  RouterLadderSettings,
  RouterStatus,
} from "../../ai/types.js";
import type { ProviderUsageStatus } from "../../ai/usage/types.js";
import type {
  AiCapabilityTag,
  AiCatalogModel,
  AiLadderState,
  AiLadderWrite,
  AiModelOverride,
  AiProviderModelOption,
  AiProviderModels,
  AiProviderRateLimits,
  AiProviderStatus,
  AiProviderUsage,
  AiQuickPick,
  AiSettingsSnapshot,
} from "../protocol.js";
import type { AiLadderStore, AiLadderWriteResult, StoredAiLadder } from "./ladder-store.js";

type MaybePromise<T> = T | Promise<T>;

/** Reason an {@link AiSettingsService} operation failed. */
export type AiSettingsErrorCode = "invalid_request" | "unknown_model" | "conflict" | "unavailable";

/**
 * Client-safe error raised by an {@link AiSettingsService} operation.
 *
 * @remarks {@link createAiSettingsHandler} turns it into a JSON `{ error }` response with
 * {@link AiSettingsError.status}; its message is safe to show to clients.
 */
export class AiSettingsError extends Error {
  /** Machine-readable rejection reason. */
  readonly code: AiSettingsErrorCode;
  /** HTTP status a transport should answer with. */
  readonly status: number;

  /**
   * Creates an error for a failed AI Settings operation.
   * @param code - Machine-readable rejection reason.
   * @param message - Client-safe message.
   * @param status - HTTP status for transports. Defaults to `400`.
   * @param cause - Original failure for server-side logging, when available.
   */
  constructor(code: AiSettingsErrorCode, message: string, status = 400, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "AiSettingsError";
    this.code = code;
    this.status = status;
  }
}

/** Principal routing settings resolved for one chat turn. */
export interface AiChatRouting {
  /** Model Override that pins the turn to one Route. */
  override?: AiModelOverride;
  /** Ladder Override used for automatic routing when there is no Model Override. */
  ladder?: RouteLadder;
}

/**
 * Principal-scoped Ladder Override operations for the AI Settings Service.
 *
 * @typeParam Ctx - Request context identifying the principal.
 */
export interface AiLadderService<Ctx = undefined> {
  /** Saves or clears the Ladder Override at the expected revision and returns the committed snapshot. */
  save(ctx: Ctx, input: AiLadderWrite, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  /** Lists Eligible Models and any saved model for a Provider on the deployment Ladder. */
  models(
    ctx: Ctx,
    provider: string,
    options?: {
      /** Whether to request a refresh of the Provider's model inventory. */
      refresh?: boolean;
      /** Signal that cancels the caller's discovery lookup. */
      signal?: AbortSignal;
    },
  ): Promise<AiProviderModels>;
  /** Resolves a Model Override, a valid saved Ladder, or empty settings for deployment routing. */
  resolveRouting(ctx: Ctx): Promise<AiChatRouting>;
}

/** Options for {@link buildAiSettingsSnapshot}. */
export interface BuildAiSettingsSnapshotOptions {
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
}

/**
 * Options for {@link createAiSettingsService}.
 *
 * @typeParam Ctx - Request context passed to the persistence callbacks and store.
 */
export interface CreateAiSettingsServiceOptions<Ctx = undefined> {
  /** Router whose status and model catalog the snapshots describe. */
  router: Router;
  /** Called to load the persisted Model Override for a context; when omitted, no override is ever active. */
  getOverride?: (ctx: Ctx) => MaybePromise<AiModelOverride | null>;
  /** Called to persist a validated Model Override, or `null` to clear it; required for writes. */
  setOverride?: (ctx: Ctx, override: AiModelOverride | null) => MaybePromise<void>;
  /**
   * Store that enables Ladder Override editing and routing for this service.
   * @default undefined — Ladder editing is disabled.
   */
  ladderStore?: AiLadderStore<Ctx>;
  /**
   * Quick Picks offered in the AI Settings Snapshot.
   * @default [] — the snapshot lists no Quick Picks.
   */
  quickPicks?: readonly AiQuickPick[];
  /**
   * Snapshot-only default route pinned when neither override applies.
   * @default undefined — the effective route is the first available provider default on the Ladder.
   */
  defaults?: AiModelOverride;
  /** Clock used for the snapshot's `updatedAt`; defaults to `() => new Date()`. */
  now?: () => Date;
}

/**
 * Transport-neutral service for reading AI Settings Snapshots and managing routing overrides.
 *
 * @typeParam Ctx - Request context passed to the persistence callbacks and store.
 */
export interface AiSettingsService<Ctx = undefined> {
  /** Resolves to the current AI Settings Snapshot for the principal. */
  get(ctx: Ctx): Promise<AiSettingsSnapshot>;
  /**
   * Validates and persists a Model Override, then resolves to the updated snapshot.
   * @throws {@link AiSettingsError} Rejects with `code` `"invalid_request"` for a malformed override or `"unknown_model"` when the model is not allowed by the Router catalog.
   */
  setOverride(ctx: Ctx, override: AiModelOverride): Promise<AiSettingsSnapshot>;
  /** Clears the Model Override and resolves to the snapshot for automatic routing. */
  resetOverride(ctx: Ctx): Promise<AiSettingsSnapshot>;
  /** Ladder editing and routing operations, available when a Ladder Store is configured. */
  ladder?: AiLadderService<Ctx>;
}

/** @internal Fixed client messages shared by the AI Settings transports. */
export const SERVICE_ERROR_MESSAGES = {
  invalidRequest: "Invalid AI settings request.",
  unknownModel: "Unknown or disallowed model.",
  conflict: "The Ladder changed. Reload and try again.",
  unavailable: "Ladder storage is temporarily unavailable.",
} as const;

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

function latestCooldownUntil(cooldowns: readonly Cooldown[]): string | undefined {
  let maxUntil: number | undefined;
  for (const entry of cooldowns) {
    if (typeof entry.until === "number" && Number.isFinite(entry.until)) {
      if (maxUntil === undefined || entry.until > maxUntil) {
        maxUntil = entry.until;
      }
    }
  }
  return maxUntil !== undefined ? new Date(maxUntil).toISOString() : undefined;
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

function toProviderStatus(
  entry: ProviderStatus,
  ladderIndex: number | undefined,
  cooldowns: readonly Cooldown[],
): AiProviderStatus {
  const id = String(entry.provider);
  const ladderPart = ladderIndex !== undefined ? { ladderIndex } : {};
  const usage = sanitizeProviderUsage(entry.usage);
  const rateLimits = sanitizeProviderRateLimits(entry.rateLimits);
  const telemetryPart = {
    ...(usage !== undefined ? { usage } : {}),
    ...(rateLimits !== undefined ? { rateLimits } : {}),
  };
  if (!entry.configured) {
    return { id, state: "unconfigured", ...ladderPart, ...telemetryPart };
  }
  const cooldownUntil = latestCooldownUntil(cooldowns);
  if (cooldownUntil !== undefined) {
    return { id, state: "cooldown", cooldownUntil, ...ladderPart, ...telemetryPart };
  }
  return { id, state: "ready", ...ladderPart, ...telemetryPart };
}

function toCapabilityTags(capabilities?: ModelCapabilities): AiCapabilityTag[] {
  const tags: AiCapabilityTag[] = [];
  if (capabilities === undefined) {
    return tags;
  }
  if (capabilities.images === true) {
    tags.push("vision");
  }
  if (capabilities.tools === true) {
    tags.push("tools");
  }
  if (capabilities.jsonSchema === true || capabilities.jsonObject === true) {
    tags.push("json");
  }
  return tags;
}

const MAX_MODEL_LABEL_LEN = 500;

function toCatalogModel(entry: CatalogModel): AiCatalogModel {
  const model: AiCatalogModel = {
    provider: String(entry.provider),
    model: String(entry.id),
    capabilities: toCapabilityTags(entry.capabilities),
  };
  if (typeof entry.name === "string") {
    const label = entry.name.trim().slice(0, MAX_MODEL_LABEL_LEN).trim();
    if (label.length > 0) {
      model.label = label;
    }
  }
  return model;
}

function cloneOverride(override: AiModelOverride): AiModelOverride {
  return { provider: override.provider, model: override.model };
}

function cloneQuickPick(pick: AiQuickPick): AiQuickPick {
  const copy: AiQuickPick = {
    id: pick.id,
    label: pick.label,
    provider: pick.provider,
    model: pick.model,
  };
  if (pick.description !== undefined) {
    copy.description = pick.description;
  }
  if (pick.capabilities !== undefined) {
    copy.capabilities = [...pick.capabilities];
  }
  return copy;
}

function providerOrder(status: RouterStatus): string[] {
  return status.ladder?.map(String) ?? status.providers.map((entry) => String(entry.provider));
}

function deploymentRoutes(status: RouterStatus): AiModelOverride[] {
  const providers = new Map(status.providers.map((entry) => [entry.provider, entry.defaultModel]));
  return providerOrder(status).flatMap((provider) => {
    const model = providers.get(provider);
    return model !== undefined ? [{ provider, model }] : [];
  });
}

function catalogAllows(catalog: Catalog, { provider, model }: AiModelOverride): boolean {
  return catalog.models.some(
    (entry) => entry.allowed === true && entry.provider === provider && entry.id === model,
  );
}

function parseOverrideValue(value: unknown): AiModelOverride | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.provider !== "string" ||
    record.provider.trim().length === 0 ||
    typeof record.model !== "string" ||
    record.model.trim().length === 0
  ) {
    return null;
  }
  return { provider: record.provider, model: record.model };
}

/** @internal Checks the shared format for Ladder IDs and revision tokens. */
export function isLadderId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 200 && value === value.trim();
}

/** @internal Checks that a JSON object contains exactly the given fields. */
export function hasOnlyFields(value: unknown, ...fields: string[]): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Reflect.ownKeys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field))
  );
}

/** @internal Validates and copies the shared Ladder write payload. */
export function parseLadderWrite(value: unknown): AiLadderWrite | null {
  if (!hasOnlyFields(value, "expectedRevision", "routes") || !isLadderId(value.expectedRevision)) {
    return null;
  }
  const { expectedRevision, routes } = value;
  if (routes === null) return { expectedRevision, routes };
  if (!Array.isArray(routes) || routes.length === 0) return null;

  const parsed: AiModelOverride[] = [];
  const providers = new Set<string>();
  for (const route of routes as unknown[]) {
    if (
      !hasOnlyFields(route, "provider", "model") ||
      !isLadderId(route.provider) ||
      !isLadderId(route.model) ||
      providers.has(route.provider)
    ) return null;
    providers.add(route.provider);
    parsed.push({ provider: route.provider, model: route.model });
  }
  return { expectedRevision, routes: parsed };
}

function isInvalidLadderError(error: unknown): boolean {
  return error instanceof PelenError && error.code === "invalid_request";
}

function validSavedRoutes(
  settings: RouterLadderSettings,
  routes: StoredAiLadder["routes"],
): readonly AiModelOverride[] | undefined {
  if (routes === null) return undefined;
  try {
    settings.validateLadder(routes);
  } catch (error) {
    if (!isInvalidLadderError(error)) throw error;
    return undefined;
  }
  return routes.map(cloneOverride);
}

function invalidRequest(): AiSettingsError {
  return new AiSettingsError("invalid_request", SERVICE_ERROR_MESSAGES.invalidRequest);
}

function ladderConflict(): AiSettingsError {
  return new AiSettingsError("conflict", SERVICE_ERROR_MESSAGES.conflict, 409);
}

function ladderUnavailable(cause: unknown): AiSettingsError {
  return new AiSettingsError("unavailable", SERVICE_ERROR_MESSAGES.unavailable, 503, cause);
}

async function readStoredLadder<Ctx>(store: AiLadderStore<Ctx>, ctx: Ctx): Promise<StoredAiLadder> {
  try {
    return await store.read(ctx);
  } catch (error) {
    throw ladderUnavailable(error);
  }
}

function assembleAiSettingsSnapshot(
  status: RouterStatus,
  rawCatalog: Catalog,
  override: AiModelOverride | null,
  opts: BuildAiSettingsSnapshotOptions = {},
  ladderSettings?: AiLadderState,
): AiSettingsSnapshot {
  const saved = ladderSettings?.invalid === false ? ladderSettings.saved : null;
  const ladder = saved?.map((route) => route.provider) ?? providerOrder(status);
  const automaticRoutes = saved ?? deploymentRoutes(status);
  const savedModels = new Map(saved?.map(({ provider, model }) => [provider, model]));
  const ladderIndexById = new Map<string, number>();
  ladder.forEach((id, index) => {
    if (!ladderIndexById.has(id)) {
      ladderIndexById.set(id, index);
    }
  });
  const providers = status.providers.map((entry) =>
    toProviderStatus(
      entry,
      ladderIndexById.get(String(entry.provider)),
      routeCooldowns(status, entry, savedModels.get(entry.provider) ?? entry.defaultModel),
    ),
  );
  const catalog = rawCatalog.models
    .filter((entry) => entry.allowed === true)
    .map(toCatalogModel);
  const cleanOverride = override !== null ? cloneOverride(override) : null;
  const pinned = cleanOverride ?? (saved === null ? opts.defaults : undefined);

  function getRouteStatus(
    route: AiModelOverride,
    policyValidated: boolean,
  ): NonNullable<AiSettingsSnapshot["effectiveStatus"]> {
    const entry = status.providers.find((provider) => provider.provider === route.provider);
    if (
      entry === undefined ||
      (!policyValidated && !catalogAllows(rawCatalog, route))
    ) {
      return { state: "unconfigured" };
    }
    const { state, cooldownUntil } = toProviderStatus(
      entry,
      undefined,
      routeCooldowns(status, entry, route.model),
    );
    return { state, ...(cooldownUntil !== undefined ? { cooldownUntil } : {}) };
  }

  let effective: AiModelOverride | null = null;
  let effectiveStatus: AiSettingsSnapshot["effectiveStatus"];
  for (const route of pinned === undefined ? automaticRoutes : [pinned]) {
    const routeStatus = getRouteStatus(route, pinned === undefined && saved !== null);
    if (routeStatus.state === "ready") {
      effective = cloneOverride(route);
      effectiveStatus = routeStatus;
      break;
    }
    if (pinned !== undefined) effectiveStatus = routeStatus;
  }
  const now = opts.now ?? (() => new Date());

  return {
    source: cleanOverride !== null ? "override" : "defaults",
    effective,
    ...(effectiveStatus !== undefined ? { effectiveStatus } : {}),
    override: cleanOverride,
    ladder,
    providers,
    catalog,
    quickPicks: (opts.quickPicks ?? []).map(cloneQuickPick),
    ...(ladderSettings !== undefined ? { ladderSettings } : {}),
    updatedAt: now().toISOString(),
  };
}

/**
 * Builds a sanitized, serializable AI Settings Snapshot from a Router and an optional active Model Override.
 *
 * Router objects are never spread into the snapshot, so credentials cannot leak.
 *
 * @param router - Router whose status and model catalog are described.
 * @param override - Active Model Override, or `null` to use the defaults and the Ladder.
 * @param opts - Quick Picks, default route and clock.
 * @returns Resolves to the AI Settings Snapshot.
 * @remarks Server-only. When the pinned route (override or `defaults`) is unconfigured, on
 * Cooldown or missing from the catalog, `effective` is `null` rather than falling back to the Ladder.
 * @example
 * ```ts
 * import { buildAiSettingsSnapshot } from "@pelen/kit/chat/server";
 * import type { Router } from "@pelen/kit/ai";
 *
 * declare const router: Router;
 *
 * const snapshot = await buildAiSettingsSnapshot(router, null, {
 *   quickPicks: [{ id: "fast", label: "Fast", provider: "openai", model: "gpt-6-luna" }],
 * });
 * console.log(snapshot.effective, snapshot.providers.length);
 * ```
 */
export async function buildAiSettingsSnapshot(
  router: Router,
  override: AiModelOverride | null,
  opts: BuildAiSettingsSnapshotOptions = {},
): Promise<AiSettingsSnapshot> {
  const [status, rawCatalog] = await Promise.all([router.status(), router.listModels()]);
  return assembleAiSettingsSnapshot(status, rawCatalog, override, opts);
}

/**
 * Creates a transport-neutral AI Settings Service with optional routing override persistence.
 *
 * @typeParam Ctx - Request context passed to the persistence callbacks and store.
 * @param opts - Router, persistence options, Quick Picks and defaults.
 * @returns An {@link AiSettingsService}.
 * @remarks Server-only. Throws `TypeError` when a Ladder Store is configured for a Router without
 * Ladder settings. `setOverride` and `resetOverride` reject with a plain `Error` when the
 * `setOverride` callback is missing. The service validates Model Overrides against the Router's
 * catalog before persisting them.
 * @example
 * ```ts
 * import { createAiSettingsService } from "@pelen/kit/chat/server";
 * import type { Router } from "@pelen/kit/ai";
 * import type { AiModelOverride } from "@pelen/kit/chat";
 *
 * declare const router: Router;
 * const overrides = new Map<string, AiModelOverride>();
 *
 * const settings = createAiSettingsService<{ userId: string }>({
 *   router,
 *   getOverride: (ctx) => overrides.get(ctx.userId) ?? null,
 *   setOverride: (ctx, override) => {
 *     if (override === null) overrides.delete(ctx.userId);
 *     else overrides.set(ctx.userId, override);
 *   },
 * });
 *
 * const snapshot = await settings.setOverride({ userId: "user-1" }, { provider: "openai", model: "gpt-6.2-sol" });
 * ```
 */
export function createAiSettingsService<Ctx = undefined>(
  opts: CreateAiSettingsServiceOptions<Ctx>,
): AiSettingsService<Ctx> {
  const { router, ladderStore, quickPicks, defaults, now } = opts;
  const snapshotOpts = { quickPicks, defaults, now };
  const settings = router.ladderSettings;
  if (ladderStore !== undefined && settings === undefined) {
    throw new TypeError("A Ladder Store requires a Router with Ladder settings.");
  }

  const getOverride = async (ctx: Ctx) => (await opts.getOverride?.(ctx)) ?? null;
  const readLadder = (ctx: Ctx) =>
    ladderStore === undefined ? undefined : readStoredLadder(ladderStore, ctx);

  async function snapshot(
    deployment: RouterStatus,
    catalog: Catalog,
    override: AiModelOverride | null,
    stored: StoredAiLadder | undefined,
  ): Promise<AiSettingsSnapshot> {
    if (stored === undefined || settings === undefined) {
      return assembleAiSettingsSnapshot(deployment, catalog, override, snapshotOpts);
    }

    const saved = validSavedRoutes(settings, stored.routes);
    const status = saved === undefined ? deployment : await router.status({ ladder: saved });
    return assembleAiSettingsSnapshot(status, catalog, override, snapshotOpts, {
      revision: stored.revision,
      deployment: deploymentRoutes(deployment),
      saved: saved ?? stored.routes?.map(cloneOverride) ?? null,
      invalid: stored.routes !== null && saved === undefined,
    });
  }

  const service: AiSettingsService<Ctx> = {
    async get(ctx) {
      const override = await getOverride(ctx);
      const [status, catalog, stored] = await Promise.all([
        router.status(), router.listModels(), readLadder(ctx),
      ]);
      return snapshot(status, catalog, override, stored);
    },

    async setOverride(ctx, override) {
      if (opts.setOverride === undefined) {
        throw new Error("setOverride callback is not configured.");
      }

      const candidate = parseOverrideValue(override);
      if (candidate === null) {
        throw invalidRequest();
      }

      const catalog = await router.listModels();
      if (!catalogAllows(catalog, candidate)) {
        throw new AiSettingsError("unknown_model", SERVICE_ERROR_MESSAGES.unknownModel, 400);
      }

      const [status, stored] = await Promise.all([router.status(), readLadder(ctx)]);
      const updated = await snapshot(status, catalog, candidate, stored);
      await opts.setOverride(ctx, candidate);
      return updated;
    },

    async resetOverride(ctx) {
      if (opts.setOverride === undefined) {
        throw new Error("setOverride callback is not configured.");
      }

      const [status, catalog, stored] = await Promise.all([
        router.status(), router.listModels(), readLadder(ctx),
      ]);
      const updated = await snapshot(status, catalog, null, stored);
      await opts.setOverride(ctx, null);
      return updated;
    },
  };

  if (ladderStore !== undefined && settings !== undefined) {
    service.ladder = {
      async save(ctx, input, signal) {
        const write = parseLadderWrite(input);
        if (write === null) throw invalidRequest();

        const current = await readStoredLadder(ladderStore, ctx);
        if (current.revision !== write.expectedRevision) throw ladderConflict();

        signal?.throwIfAborted();
        if (write.routes !== null) {
          try {
            settings.validateLadder(write.routes);
          } catch (error) {
            if (isInvalidLadderError(error)) throw invalidRequest();
            throw error;
          }
        }

        const [status, catalog, override] = await Promise.all([
          router.status(), router.listModels(), getOverride(ctx),
        ]);
        if (write.routes !== null) {
          const defaultModels = new Map(
            deploymentRoutes(status).map(({ provider, model }) => [provider, model]),
          );
          const saved = new Map(
            current.routes?.map(({ provider, model }) => [provider, model]),
          );
          await Promise.all(write.routes.map(async (route) => {
            const { provider, model } = route;
            if (
              saved.get(provider) === model ||
              defaultModels.get(provider) === model ||
              catalogAllows(catalog, route)
            ) return;

            const discovery = await settings.listProviderModels(provider, { signal });
            signal?.throwIfAborted();
            if (!discovery.models.some((entry) => entry.allowed && entry.provider === provider && entry.id === model)) {
              throw invalidRequest();
            }
          }));
        }

        signal?.throwIfAborted();
        let committed: AiLadderWriteResult;
        try {
          committed = await ladderStore.compareAndSet(ctx, write);
        } catch (error) {
          throw ladderUnavailable(error);
        }
        if (!committed.ok) throw ladderConflict();
        return snapshot(status, catalog, override, committed.value);
      },

      async models(ctx, provider, options) {
        if (!isLadderId(provider)) {
          throw invalidRequest();
        }
        let discovery;
        try {
          discovery = await settings.listProviderModels(provider, {
            refresh: options?.refresh,
            signal: options?.signal,
          });
        } catch (error) {
          if (isInvalidLadderError(error)) throw invalidRequest();
          throw error;
        }
        options?.signal?.throwIfAborted();
        const stored = await readStoredLadder(ladderStore, ctx);
        const models: AiProviderModelOption[] = discovery.models
          .filter((entry) => entry.allowed && entry.provider === provider && isLadderId(entry.id))
          .map((entry) => ({ ...toCatalogModel(entry), source: entry.source }));
        const saved = stored.routes?.find((route) => route.provider === provider);
        if (
          saved !== undefined &&
          isLadderId(saved.model) &&
          !models.some((entry) => entry.model === saved.model) &&
          validSavedRoutes(settings, [saved]) !== undefined
        ) {
          models.push({ ...cloneOverride(saved), capabilities: [], source: "saved" });
        }
        return { provider, models, issues: [...discovery.issues], checkedAt: discovery.checkedAt };
      },

      async resolveRouting(ctx) {
        const [override, stored] = await Promise.all([getOverride(ctx), ladderStore.read(ctx)]);
        const candidate = parseOverrideValue(override);
        if (candidate !== null) {
          return { override: candidate };
        }
        const ladder = validSavedRoutes(settings, stored.routes);
        return ladder === undefined ? {} : { ladder };
      },
    };
  }
  return service;
}
