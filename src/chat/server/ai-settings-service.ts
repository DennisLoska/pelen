import { routeCooldowns } from "../../ai/status.js";
import type { ProviderRateLimits } from "../../ai/transports/rate-limits.js";
import type {
  Catalog,
  CatalogModel,
  Cooldown,
  ModelCapabilities,
  ProviderStatus,
  Router,
  RouterStatus,
} from "../../ai/types.js";
import type { ProviderUsageStatus } from "../../ai/usage/types.js";
import type {
  AiCapabilityTag,
  AiCatalogModel,
  AiModelOverride,
  AiProviderRateLimits,
  AiProviderStatus,
  AiProviderUsage,
  AiQuickPick,
  AiSettingsSnapshot,
} from "../protocol.js";

type MaybePromise<T> = T | Promise<T>;

/** Reason an {@link AiSettingsService} rejects a Model Override: a malformed value or a model outside the catalog/Allowlist. */
export type AiSettingsErrorCode = "invalid_request" | "unknown_model";

/**
 * Error an {@link AiSettingsService} raises when a Model Override is rejected.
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
   * Creates the error for a rejected Model Override.
   * @param code - Machine-readable rejection reason.
   * @param message - Client-safe message.
   * @param status - HTTP status for transports; defaults to `400`.
   */
  constructor(code: AiSettingsErrorCode, message: string, status = 400) {
    super(message);
    this.name = "AiSettingsError";
    this.code = code;
    this.status = status;
  }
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
 * @typeParam Ctx - Request context passed to the override callbacks.
 */
export interface CreateAiSettingsServiceOptions<Ctx = undefined> {
  /** Router whose status and model catalog the snapshots describe. */
  router: Router;
  /** Called to load the persisted Model Override for a context; when omitted, no override is ever active. */
  getOverride?: (ctx: Ctx) => MaybePromise<AiModelOverride | null>;
  /** Called to persist a validated Model Override, or `null` to clear it; required for writes. */
  setOverride?: (ctx: Ctx, override: AiModelOverride | null) => MaybePromise<void>;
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
 * Transport-neutral AI Settings Service for reading AI Settings Snapshots and managing Model Overrides.
 *
 * @typeParam Ctx - Request context passed to the override callbacks.
 */
export interface AiSettingsService<Ctx = undefined> {
  /** Resolves to the current AI Settings Snapshot for the context's Model Override. */
  get(ctx: Ctx): Promise<AiSettingsSnapshot>;
  /**
   * Validates and persists a Model Override, then resolves to the updated snapshot.
   * @throws {@link AiSettingsError} Rejects with `code` `"invalid_request"` for a malformed override or `"unknown_model"` when the model is not allowed by the Router catalog.
   */
  setOverride(ctx: Ctx, override: AiModelOverride): Promise<AiSettingsSnapshot>;
  /** Clears the Model Override and resolves to the snapshot computed from the defaults. */
  resetOverride(ctx: Ctx): Promise<AiSettingsSnapshot>;
}

const SERVICE_ERROR_MESSAGES = {
  invalidRequest: "Invalid AI settings request.",
  unknownModel: "Unknown or disallowed model.",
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

function toCatalogModel(entry: CatalogModel): AiCatalogModel {
  const model: AiCatalogModel = {
    provider: String(entry.provider),
    model: String(entry.id),
    capabilities: toCapabilityTags(entry.capabilities),
  };
  if (typeof entry.name === "string" && entry.name.length > 0) {
    model.label = entry.name;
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

function resolveEffectiveRoute(
  status: RouterStatus,
  ladder: readonly string[],
  catalog: readonly AiCatalogModel[],
  pinned?: AiModelOverride,
): AiModelOverride | null {
  function available(route: AiModelOverride): boolean {
    const entry = status.providers.find((provider) => provider.provider === route.provider);
    return (
      entry?.configured === true &&
      latestCooldownUntil(routeCooldowns(status, entry, route.model)) === undefined &&
      catalog.some((model) => model.provider === route.provider && model.model === route.model)
    );
  }
  if (pinned !== undefined) return available(pinned) ? cloneOverride(pinned) : null;
  for (const providerId of ladder) {
    const provider = status.providers.find((entry) => entry.provider === providerId);
    if (provider === undefined) continue;
    const route = { provider: providerId, model: provider.defaultModel };
    if (available(route)) return route;
  }
  return null;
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

function assembleAiSettingsSnapshot(
  status: RouterStatus,
  rawCatalog: Catalog,
  override: AiModelOverride | null,
  opts: BuildAiSettingsSnapshotOptions = {},
): AiSettingsSnapshot {
  const ladder =
    status.ladder !== undefined
      ? status.ladder.map((id) => String(id))
      : status.providers.map((entry) => String(entry.provider));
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
      routeCooldowns(status, entry, entry.defaultModel),
    ),
  );
  const catalog = rawCatalog.models
    .filter((entry) => entry.allowed === true)
    .map(toCatalogModel);
  const cleanOverride = override !== null ? cloneOverride(override) : null;
  const pinned = cleanOverride ?? opts.defaults;
  const effective = resolveEffectiveRoute(status, ladder, catalog, pinned);
  const target = effective ?? pinned;
  let effectiveStatus: AiSettingsSnapshot["effectiveStatus"];
  if (target !== undefined && target !== null) {
    const entry = status.providers.find((provider) => provider.provider === target.provider);
    if (
      entry === undefined ||
      !catalog.some((model) => model.provider === target.provider && model.model === target.model)
    ) {
      effectiveStatus = { state: "unconfigured" };
    } else {
      const { state, cooldownUntil } = toProviderStatus(
        entry,
        undefined,
        routeCooldowns(status, entry, target.model),
      );
      effectiveStatus = { state, ...(cooldownUntil !== undefined ? { cooldownUntil } : {}) };
    }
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
 * Creates a transport-neutral AI Settings Service over caller-provided Model Override persistence callbacks.
 *
 * @typeParam Ctx - Request context passed to the override callbacks.
 * @param opts - Router, override callbacks, Quick Picks and defaults.
 * @returns An {@link AiSettingsService}.
 * @remarks Server-only. `setOverride` and `resetOverride` reject with a plain `Error` when the
 * `setOverride` callback is not configured. Overrides are validated against the Router's model
 * catalog before they are persisted.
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
  const snapshotOpts: BuildAiSettingsSnapshotOptions = {
    ...(opts.quickPicks !== undefined ? { quickPicks: opts.quickPicks } : {}),
    ...(opts.defaults !== undefined ? { defaults: opts.defaults } : {}),
    ...(opts.now !== undefined ? { now: opts.now } : {}),
  };

  return {
    async get(ctx) {
      const override = opts.getOverride !== undefined ? await opts.getOverride(ctx) : null;
      return buildAiSettingsSnapshot(opts.router, override, snapshotOpts);
    },

    async setOverride(ctx, override) {
      if (opts.setOverride === undefined) {
        throw new Error("setOverride callback is not configured.");
      }

      const candidate = parseOverrideValue(override);
      if (candidate === null) {
        throw new AiSettingsError("invalid_request", SERVICE_ERROR_MESSAGES.invalidRequest, 400);
      }

      const rawCatalog = await opts.router.listModels();
      const allowed = rawCatalog.models.some(
        (entry) =>
          entry.allowed === true &&
          entry.provider === candidate.provider &&
          entry.id === candidate.model,
      );
      if (!allowed) {
        throw new AiSettingsError("unknown_model", SERVICE_ERROR_MESSAGES.unknownModel, 400);
      }

      const status = await opts.router.status();
      const snapshot = assembleAiSettingsSnapshot(status, rawCatalog, candidate, snapshotOpts);
      await opts.setOverride(ctx, candidate);
      return snapshot;
    },

    async resetOverride(ctx) {
      if (opts.setOverride === undefined) {
        throw new Error("setOverride callback is not configured.");
      }

      const snapshot = await buildAiSettingsSnapshot(opts.router, null, snapshotOpts);
      await opts.setOverride(ctx, null);
      return snapshot;
    },
  };
}
