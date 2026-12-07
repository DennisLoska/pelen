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

export type AiSettingsErrorCode = "invalid_request" | "unknown_model";

export class AiSettingsError extends Error {
  readonly code: AiSettingsErrorCode;
  readonly status: number;

  constructor(code: AiSettingsErrorCode, message: string, status = 400) {
    super(message);
    this.name = "AiSettingsError";
    this.code = code;
    this.status = status;
  }
}

export interface BuildAiSettingsSnapshotOptions {
  quickPicks?: readonly AiQuickPick[];
  defaults?: AiModelOverride;
  now?: () => Date;
}

export interface CreateAiSettingsServiceOptions<Ctx = undefined> {
  router: Router;
  getOverride?: (ctx: Ctx) => MaybePromise<AiModelOverride | null>;
  setOverride?: (ctx: Ctx, override: AiModelOverride | null) => MaybePromise<void>;
  quickPicks?: readonly AiQuickPick[];
  defaults?: AiModelOverride;
  now?: () => Date;
}

export interface AiSettingsService<Ctx = undefined> {
  get(ctx: Ctx): Promise<AiSettingsSnapshot>;
  setOverride(ctx: Ctx, override: AiModelOverride): Promise<AiSettingsSnapshot>;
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
 * Builds a sanitized, serializable AI Settings Snapshot from a `pelen/ai` Router and optional
 * active Model Override. Router objects are never spread so credentials cannot leak.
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
 * Creates a transport-neutral AI Settings service exposing `get`, `setOverride`, and
 * `resetOverride` over caller-provided override persistence callbacks.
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
