import { PelenError } from "../../ai/errors.js";
import { routeCooldowns } from "../../ai/status.js";
import { transcriptionRouteCooldowns } from "../../ai/transcription.js";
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
  RouterModelSettings,
  RouterStatus,
  RouterTranscriptionStatus,
} from "../../ai/types.js";
import type { ProviderUsageStatus } from "../../ai/usage/types.js";
import type {
  AiCapabilityTag,
  AiCatalogModel,
  AiLadderRouteStatus,
  AiLadderState,
  AiLadderWrite,
  AiModelEnabledWrite,
  AiModelInUse,
  AiModelOverride,
  AiProviderModelOption,
  AiProviderModels,
  AiProviderRateLimits,
  AiProviderStatus,
  AiProviderUsage,
  AiQuickPick,
  AiSettingsSnapshot,
  AiVoiceOverride,
  AiVoiceSettingsSnapshot,
} from "../protocol.js";
import { hasUniqueRoutes, isWithinLadderLimit } from "../ladder-routes.js";
import type { AiDisabledModelStore } from "./disabled-model-store.js";
import type { AiLadderStore, AiLadderWriteResult, StoredAiLadder } from "./ladder-store.js";

type MaybePromise<T> = T | Promise<T>;

/** Reason an {@link AiSettingsService} operation failed. */
export type AiSettingsErrorCode =
  | "invalid_request"
  | "unknown_model"
  | "model_disabled"
  | "model_in_use"
  | "conflict"
  | "unavailable";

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

/**
 * Principal-scoped model discovery and Disabled Model operations for the AI Settings Service.
 *
 * @typeParam Ctx - Request context identifying the principal.
 */
export interface AiModelsService<Ctx = undefined> {
  /** Whether a Disabled Model Store is configured, so changes can be persisted. */
  readonly editable: boolean;
  /** Lists every Eligible Model of a registered Provider, including Disabled Models. */
  list(
    ctx: Ctx,
    provider: string,
    options?: {
      /** Whether to request a refresh of the Provider's model inventory. */
      refresh?: boolean;
      /** Signal that cancels the caller's discovery lookup. */
      signal?: AbortSignal;
    },
  ): Promise<AiProviderModels>;
  /**
   * Enables or disables one model and resolves to the updated snapshot.
   * @throws {@link AiSettingsError} Rejects with `code` `"model_in_use"` for a model that active settings reference, `"unknown_model"` for a model that is not an Eligible Model, `"invalid_request"` for malformed input, or `"unavailable"` when the store or provider check fails.
   */
  setEnabled(ctx: Ctx, input: AiModelEnabledWrite, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
}

/**
 * Principal-scoped voice transcription override operations for the AI Settings Service.
 *
 * @typeParam Ctx - Request context identifying the principal.
 */
export interface AiVoiceService<Ctx = undefined> {
  /** Whether voice override writes can be persisted (`setVoiceOverride` is configured). */
  readonly editable: boolean;
  /**
   * Validates and persists a voice transcription override, then resolves to the updated snapshot.
   * @throws {@link AiSettingsError} Rejects with `code` `"invalid_request"` for malformed input or
   * `"unknown_model"` when the provider is not registered or does not support speech-to-text.
   */
  setOverride(ctx: Ctx, override: AiVoiceOverride, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  /** Clears the voice transcription override and resolves to the updated snapshot. */
  resetOverride(ctx: Ctx): Promise<AiSettingsSnapshot>;
  /** Resolves the persisted voice transcription override for a principal, or `null` when unset. */
  resolveOverride(ctx: Ctx): Promise<AiVoiceOverride | null>;
}

/** Options for {@link buildAiSettingsSnapshot}. */
export interface BuildAiSettingsSnapshotOptions {
  /**
   * Quick Picks offered in the AI Settings Snapshot.
   * @default []
   * The snapshot lists no Quick Picks.
   */
  quickPicks?: readonly AiQuickPick[];
  /**
   * Default route pinned when no Model Override is active.
   * @default undefined
   * The effective route is the first available provider default on the Ladder.
   */
  defaults?: AiModelOverride;
  /**
   * Active voice transcription override, or `null` when using the default STT ladder.
   * @default null
   */
  voiceOverride?: AiVoiceOverride | null;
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
  /** Called to load the persisted voice transcription override for a context; when omitted, no voice override is active. */
  getVoiceOverride?: (ctx: Ctx) => MaybePromise<AiVoiceOverride | null>;
  /** Called to persist a validated voice transcription override, or `null` to clear it; required for voice writes. */
  setVoiceOverride?: (ctx: Ctx, override: AiVoiceOverride | null) => MaybePromise<void>;
  /**
   * Store that enables Ladder Override editing and routing for this service.
   * @default undefined — Ladder editing is disabled.
   */
  ladderStore?: AiLadderStore<Ctx>;
  /**
   * Store that enables persisted Disabled Models for this service.
   * @default undefined — models can be discovered but not disabled.
   */
  disabledModelStore?: AiDisabledModelStore<Ctx>;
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
   * @throws {@link AiSettingsError} Rejects with `code` `"invalid_request"` for a malformed override, `"model_disabled"` for a Disabled Model, `"unknown_model"` for a model that is not an Eligible Model, or `"unavailable"` when the store or provider check fails.
   */
  setOverride(ctx: Ctx, override: AiModelOverride, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  /** Clears the Model Override and resolves to the snapshot for automatic routing. */
  resetOverride(ctx: Ctx): Promise<AiSettingsSnapshot>;
  /** Ladder editing and routing operations, available when a Ladder Store is configured. */
  ladder?: AiLadderService<Ctx>;
  /** Model discovery and Disabled Model operations, available when the Router has model settings. */
  models?: AiModelsService<Ctx>;
  /** Voice transcription override operations, available when the Router exposes transcription settings. */
  voice?: AiVoiceService<Ctx>;
}

/** @internal Fixed client messages shared by the AI Settings transports. */
export const SERVICE_ERROR_MESSAGES = {
  invalidRequest: "Invalid AI settings request.",
  unknownModel: "Unknown or disallowed model.",
  conflict: "The Ladder changed. Reload and try again.",
  unavailable: "Ladder storage is temporarily unavailable.",
  modelDisabled: "This model is disabled. Enable it in Settings first.",
  modelInUse: "This model is in use. Change the active route first.",
  unverifiedModel: "Could not verify this model with its provider. Try again.",
  modelSettingsUnavailable: "Model settings are temporarily unavailable.",
  modelsNotFound: "AI Settings model management is unavailable.",
  voiceNotFound: "AI Settings voice override editing is unavailable.",
  unsupportedVoiceProvider: "Selected provider does not support speech-to-text transcription.",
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
  const ids = status.ladder?.map(String) ?? status.providers.map((entry) => String(entry.provider));
  return [...new Set(ids)];
}

function deploymentRoutes(status: RouterStatus): AiModelOverride[] {
  if (status.routes !== undefined) {
    return status.routes.map(cloneOverride);
  }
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

function includesRoute(routes: readonly AiModelOverride[], route: AiModelOverride): boolean {
  return routes.some((entry) => entry.provider === route.provider && entry.model === route.model);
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
  for (const route of routes as unknown[]) {
    if (
      !hasOnlyFields(route, "provider", "model") ||
      !isLadderId(route.provider) ||
      !isLadderId(route.model)
    ) return null;
    parsed.push({ provider: route.provider, model: route.model });
  }
  if (!hasUniqueRoutes(parsed) || !isWithinLadderLimit(parsed)) return null;
  return { expectedRevision, routes: parsed };
}

/** @internal Validates and copies a Disabled Model write payload. */
export function parseModelEnabledWrite(value: unknown): AiModelEnabledWrite | null {
  if (
    !hasOnlyFields(value, "provider", "model", "enabled") ||
    !isLadderId(value.provider) ||
    !isLadderId(value.model) ||
    typeof value.enabled !== "boolean"
  ) return null;
  return { provider: value.provider, model: value.model, enabled: value.enabled };
}

/** @internal Validates and copies a voice transcription override write payload. */
export function parseVoiceOverrideWrite(value: unknown): AiVoiceOverride | null {
  if (
    !hasOnlyFields(value, "provider", "model") ||
    !isLadderId(value.provider) ||
    !isLadderId(value.model)
  ) return null;
  return { provider: value.provider, model: value.model };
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

function modelSettingsUnavailable(cause: unknown): AiSettingsError {
  return new AiSettingsError("unavailable", SERVICE_ERROR_MESSAGES.modelSettingsUnavailable, 503, cause);
}

function modelDisabled(): AiSettingsError {
  return new AiSettingsError("model_disabled", SERVICE_ERROR_MESSAGES.modelDisabled);
}

type ModelVerdict = "ok" | "disabled" | "unverified" | "unknown";

/** Throws the client-safe error for a model that could not be confirmed. */
function requireKnown(verdict: ModelVerdict): void {
  if (verdict === "disabled") throw modelDisabled();
  if (verdict === "unverified") {
    throw new AiSettingsError("unavailable", SERVICE_ERROR_MESSAGES.unverifiedModel, 503);
  }
  if (verdict === "unknown") {
    throw new AiSettingsError("unknown_model", SERVICE_ERROR_MESSAGES.unknownModel);
  }
}

interface SnapshotModels {
  editable: boolean;
  disabled: readonly AiModelOverride[];
}

async function readStoredLadder<Ctx>(store: AiLadderStore<Ctx>, ctx: Ctx): Promise<StoredAiLadder> {
  try {
    return await store.read(ctx);
  } catch (error) {
    throw ladderUnavailable(error);
  }
}

function assembleVoiceSettingsSnapshot(
  sttStatus: RouterTranscriptionStatus,
  voiceOverride: AiVoiceOverride | null,
  editable: boolean,
  allowsVoice?: (route: AiVoiceOverride) => boolean,
): AiVoiceSettingsSnapshot {
  const cleanOverride = voiceOverride !== null ? cloneOverride(voiceOverride) : null;
  const providers = sttStatus.providers.map((entry) => ({
    id: String(entry.provider),
    kind: String(entry.kind),
    configured: Boolean(entry.configured),
    state: entry.state,
    ...(entry.cooldownUntil !== undefined ? { cooldownUntil: entry.cooldownUntil } : {}),
    defaultModel: String(entry.defaultModel),
  }));
  const catalog = sttStatus.catalog.map((entry) => ({
    provider: String(entry.provider),
    model: String(entry.id),
    label: String(entry.label),
    ...(entry.description !== undefined ? { description: String(entry.description) } : {}),
    ...(entry.default === true ? { default: true } : {}),
  }));
  const routes = sttStatus.routes.map((route) => ({
    provider: String(route.provider),
    model: String(route.model),
  }));

  let effective: AiVoiceOverride | null = null;
  let effectiveStatus: AiVoiceSettingsSnapshot["effectiveStatus"];

  function getVoiceRouteStatus(
    route: AiVoiceOverride,
  ): NonNullable<AiVoiceSettingsSnapshot["effectiveStatus"]> {
    const provider = providers.find((entry) => entry.id === route.provider);
    if (provider === undefined || !provider.configured) {
      return { state: "unconfigured" };
    }
    const routeHits = transcriptionRouteCooldowns(sttStatus, route.provider, route.model);
    if (routeHits !== undefined) {
      const cooldownUntil = latestCooldownUntil(routeHits);
      if (cooldownUntil !== undefined) {
        return { state: "cooldown", cooldownUntil };
      }
      return { state: "ready" };
    }
    return {
      state: provider.state,
      ...(provider.cooldownUntil !== undefined ? { cooldownUntil: provider.cooldownUntil } : {}),
    };
  }

  if (cleanOverride !== null) {
    const allowed =
      allowsVoice !== undefined
        ? allowsVoice(cleanOverride)
        : catalog.some(
            (entry) =>
              entry.provider === cleanOverride.provider && entry.model === cleanOverride.model,
          );
    if (!allowed) {
      effectiveStatus = { state: "unconfigured" };
    } else {
      const routeStatus = getVoiceRouteStatus(cleanOverride);
      if (routeStatus.state === "ready") {
        effective = cloneOverride(cleanOverride);
      }
      effectiveStatus = routeStatus;
    }
  } else {
    for (const route of routes) {
      const routeStatus = getVoiceRouteStatus(route);
      if (routeStatus.state === "ready") {
        effective = cloneOverride(route);
        effectiveStatus = routeStatus;
        break;
      }
    }
  }

  return {
    source: cleanOverride !== null ? "override" : "defaults",
    editable,
    effective,
    ...(effectiveStatus !== undefined ? { effectiveStatus } : {}),
    override: cleanOverride,
    providers,
    catalog,
    routes,
  };
}

function assembleAiSettingsSnapshot(
  status: RouterStatus,
  rawCatalog: Catalog,
  override: AiModelOverride | null,
  opts: BuildAiSettingsSnapshotOptions = {},
  ladderSettings?: AiLadderState,
  models?: SnapshotModels,
  allows?: RouterModelSettings["allows"],
  voiceSettings?: AiVoiceSettingsSnapshot,
): AiSettingsSnapshot {
  const saved = ladderSettings?.invalid === false ? ladderSettings.saved : null;
  const ladder = saved !== null
    ? [...new Set(saved.map((route) => route.provider))]
    : providerOrder(status);
  const automaticRoutes = saved ?? deploymentRoutes(status);
  const stepsValidated = saved !== null || status.routes !== undefined;
  const ladderIndexById = new Map(ladder.map((id, index) => [id, index]));

  function providerCooldowns(entry: ProviderStatus): readonly Cooldown[] {
    const stepModels = automaticRoutes
      .filter((route) => route.provider === entry.provider)
      .map((route) => route.model);
    const modelsForProvider = stepModels.length > 0 ? stepModels : [entry.defaultModel];
    let bestCooldowns: readonly Cooldown[] = [];
    let bestUntil: string | undefined;
    for (const model of modelsForProvider) {
      const cooldowns = routeCooldowns(status, entry, model);
      const until = latestCooldownUntil(cooldowns) ?? "";
      if (bestUntil === undefined || until < bestUntil) {
        bestUntil = until;
        bestCooldowns = cooldowns;
      }
    }
    return bestCooldowns;
  }

  const providers = status.providers.map((entry) =>
    toProviderStatus(
      entry,
      ladderIndexById.get(String(entry.provider)),
      providerCooldowns(entry),
    ),
  );
  const selectable = (route: AiModelOverride): boolean =>
    models === undefined || !includesRoute(models.disabled, route);
  const catalog = rawCatalog.models
    .filter((entry) => entry.allowed === true)
    .map(toCatalogModel)
    .filter(selectable);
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

  const ladderRoutes: AiLadderRouteStatus[] = automaticRoutes.map((route) => ({
    ...cloneOverride(route),
    ...getRouteStatus(route, stepsValidated),
  }));

  let effective: AiModelOverride | null = null;
  let effectiveStatus: AiSettingsSnapshot["effectiveStatus"];
  for (const route of pinned === undefined ? automaticRoutes : [pinned]) {
    const policyValidated = pinned === undefined
      ? stepsValidated
      : cleanOverride !== null && allows?.(route) === true;
    const routeStatus = getRouteStatus(route, policyValidated);
    if (routeStatus.state === "ready") {
      effective = cloneOverride(route);
      effectiveStatus = routeStatus;
      break;
    }
    if (pinned !== undefined) effectiveStatus = routeStatus;
  }
  const inUse: AiModelInUse[] = [
    ...(cleanOverride !== null ? [{ ...cleanOverride, usedBy: "override" as const }] : []),
    ...automaticRoutes.map((route) => ({ ...cloneOverride(route), usedBy: "ladder" as const })),
  ];
  const now = opts.now ?? (() => new Date());

  return {
    source: cleanOverride !== null ? "override" : "defaults",
    effective,
    ...(effectiveStatus !== undefined ? { effectiveStatus } : {}),
    override: cleanOverride,
    ladder,
    ladderRoutes,
    providers,
    catalog,
    quickPicks: (opts.quickPicks ?? []).filter(selectable).map(cloneQuickPick),
    ...(ladderSettings !== undefined ? { ladderSettings } : {}),
    ...(models !== undefined
      ? { modelSettings: { editable: models.editable, disabled: models.disabled.map(cloneOverride), inUse } }
      : {}),
    ...(voiceSettings !== undefined ? { voiceSettings } : {}),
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
  const transcriptionSettings = router.transcriptionSettings;
  const [status, rawCatalog, sttStatus] = await Promise.all([
    router.status(),
    router.listModels(),
    transcriptionSettings !== undefined ? transcriptionSettings.status() : Promise.resolve(undefined),
  ]);
  const { modelSettings } = router;
  const voiceSettings =
    sttStatus !== undefined
      ? assembleVoiceSettingsSnapshot(
          sttStatus,
          opts.voiceOverride ?? null,
          false,
          transcriptionSettings === undefined ? undefined : (route) => transcriptionSettings.allows(route),
        )
      : undefined;
  return assembleAiSettingsSnapshot(
    status,
    rawCatalog,
    override,
    opts,
    undefined,
    undefined,
    modelSettings === undefined ? undefined : (route) => modelSettings.allows(route),
    voiceSettings,
  );
}

/**
 * Creates a transport-neutral AI Settings Service with optional routing override persistence.
 *
 * @typeParam Ctx - Request context passed to the persistence callbacks and store.
 * @param opts - Router, persistence options, Quick Picks and defaults.
 * @returns An {@link AiSettingsService}.
 * @remarks Server-only. Throws `TypeError` when a Ladder Store is configured for a Router without
 * Ladder settings, or a Disabled Model Store for a Router without model settings. `setOverride`
 * and `resetOverride` reject with a plain `Error` when the `setOverride` callback is missing. The
 * service checks Model Overrides against the Router's catalog, the principal's Disabled Models and
 * live discovery before persisting them.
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
  const { router, ladderStore, disabledModelStore, quickPicks, defaults, now } = opts;
  const snapshotOpts = { quickPicks, defaults, now };
  const settings = router.ladderSettings;
  if (ladderStore !== undefined && settings === undefined) {
    throw new TypeError("A Ladder Store requires a Router with Ladder settings.");
  }
  const modelSettings = router.modelSettings;
  if (disabledModelStore !== undefined && modelSettings === undefined) {
    throw new TypeError("A Disabled Model Store requires a Router with model settings.");
  }
  const transcriptionSettings = router.transcriptionSettings;

  const getOverride = async (ctx: Ctx) => (await opts.getOverride?.(ctx)) ?? null;
  const getVoiceOverride = async (ctx: Ctx): Promise<AiVoiceOverride | null> => {
    const raw = await opts.getVoiceOverride?.(ctx);
    return raw === undefined || raw === null ? null : parseOverrideValue(raw);
  };
  const readSttStatus = async (signal?: AbortSignal): Promise<RouterTranscriptionStatus | undefined> => {
    if (transcriptionSettings === undefined) return undefined;
    try {
      return await transcriptionSettings.status(signal === undefined ? undefined : { signal });
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    }
  };
  const readLadder = (ctx: Ctx) =>
    ladderStore === undefined ? undefined : readStoredLadder(ladderStore, ctx);

  const readDisabled = async (ctx: Ctx): Promise<readonly AiModelOverride[]> => {
    if (disabledModelStore === undefined) return [];
    try {
      return (await disabledModelStore.list(ctx)).map(cloneOverride);
    } catch (error) {
      throw modelSettingsUnavailable(error);
    }
  };

  /** Decides whether a Route may be selected. Only the last step can contact a provider. */
  async function checkSelectable(
    route: AiModelOverride,
    retained: readonly AiModelOverride[],
    catalog: Catalog,
    disabled: readonly AiModelOverride[],
    discovery: Pick<RouterModelSettings, "listProviderModels"> | undefined,
    signal: AbortSignal | undefined,
  ): Promise<ModelVerdict> {
    if (includesRoute(retained, route)) return "ok";
    if (includesRoute(disabled, route)) return "disabled";
    if (catalogAllows(catalog, route)) return "ok";
    if (discovery === undefined || modelSettings?.allows(route) === false) return "unknown";

    const result = await discovery.listProviderModels(route.provider, { signal });
    // A cancelled lookup resolves to a Catalog fallback with a "timeout" issue.
    signal?.throwIfAborted();
    if (result.models.some((entry) =>
      entry.allowed && entry.provider === route.provider && entry.id === route.model)) return "ok";
    return result.issues.some((issue) =>
      issue === "rate_limited" || issue === "timeout" || issue === "unavailable") ? "unverified" : "unknown";
  }

  async function snapshot(
    deployment: RouterStatus,
    catalog: Catalog,
    override: AiModelOverride | null,
    stored: StoredAiLadder | undefined,
    disabled: readonly AiModelOverride[],
    sttStatus: RouterTranscriptionStatus | undefined,
    voiceOverride: AiVoiceOverride | null,
  ): Promise<AiSettingsSnapshot> {
    const models = modelSettings === undefined ? undefined : {
      editable: disabledModelStore !== undefined,
      disabled,
    };
    const allows: RouterModelSettings["allows"] | undefined =
      modelSettings === undefined ? undefined : (route) => modelSettings.allows(route);
    const voiceSettings =
      sttStatus !== undefined
        ? assembleVoiceSettingsSnapshot(
            sttStatus,
            voiceOverride,
            opts.setVoiceOverride !== undefined,
            transcriptionSettings === undefined ? undefined : (route) => transcriptionSettings.allows(route),
          )
        : undefined;
    if (stored === undefined || settings === undefined) {
      return assembleAiSettingsSnapshot(
        deployment, catalog, override, snapshotOpts, undefined, models, allows, voiceSettings,
      );
    }

    const saved = validSavedRoutes(settings, stored.routes);
    const status = saved === undefined ? deployment : await router.status({ ladder: saved });
    return assembleAiSettingsSnapshot(status, catalog, override, snapshotOpts, {
      revision: stored.revision,
      deployment: deploymentRoutes(deployment),
      saved: saved ?? stored.routes?.map(cloneOverride) ?? null,
      invalid: stored.routes !== null && saved === undefined,
    }, models, allows, voiceSettings);
  }

  const service: AiSettingsService<Ctx> = {
    async get(ctx) {
      const [override, voiceOverride, status, catalog, stored, disabled, sttStatus] = await Promise.all([
        getOverride(ctx),
        getVoiceOverride(ctx),
        router.status(),
        router.listModels(),
        readLadder(ctx),
        readDisabled(ctx),
        readSttStatus(),
      ]);
      return snapshot(status, catalog, override, stored, disabled, sttStatus, voiceOverride);
    },

    async setOverride(ctx, override, signal) {
      if (opts.setOverride === undefined) {
        throw new Error("setOverride callback is not configured.");
      }

      const candidate = parseOverrideValue(override);
      if (candidate === null) {
        throw invalidRequest();
      }

      const [catalog, disabled] = await Promise.all([router.listModels(), readDisabled(ctx)]);
      if (includesRoute(disabled, candidate) || !catalogAllows(catalog, candidate)) {
        const current = modelSettings === undefined ? null : await getOverride(ctx);
        // Keeping the active override is fine, but never past a changed Allowlist.
        const retained =
          current !== null && (catalogAllows(catalog, current) || modelSettings?.allows(current) === true)
            ? [current]
            : [];
        requireKnown(await checkSelectable(candidate, retained, catalog, disabled, modelSettings, signal));
      }

      const [status, stored, sttStatus, voiceOverride] = await Promise.all([
        router.status(),
        readLadder(ctx),
        readSttStatus(signal),
        getVoiceOverride(ctx),
      ]);
      const updated = await snapshot(status, catalog, candidate, stored, disabled, sttStatus, voiceOverride);
      signal?.throwIfAborted();
      await opts.setOverride(ctx, candidate);
      return updated;
    },

    async resetOverride(ctx) {
      if (opts.setOverride === undefined) {
        throw new Error("setOverride callback is not configured.");
      }

      const [status, catalog, stored, disabled, sttStatus, voiceOverride] = await Promise.all([
        router.status(),
        router.listModels(),
        readLadder(ctx),
        readDisabled(ctx),
        readSttStatus(),
        getVoiceOverride(ctx),
      ]);
      const updated = await snapshot(status, catalog, null, stored, disabled, sttStatus, voiceOverride);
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

        const [status, catalog, override, disabled, sttStatus, voiceOverride] = await Promise.all([
          router.status(),
          router.listModels(),
          getOverride(ctx),
          readDisabled(ctx),
          readSttStatus(signal),
          getVoiceOverride(ctx),
        ]);
        if (write.routes !== null) {
          const defaults = deploymentRoutes(status);
          const retained = [
            ...(current.routes ?? []),
            ...(validSavedRoutes(settings, current.routes) ?? defaults),
          ];
          await Promise.all(write.routes.map(async (route) => {
            if (includesRoute(defaults, route) && !includesRoute(disabled, route)) return;
            const verdict = await checkSelectable(
              route, retained, catalog, disabled, modelSettings ?? settings, signal,
            );
            if (verdict === "disabled") throw modelDisabled();
            if (verdict !== "ok") throw invalidRequest();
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
        return snapshot(status, catalog, override, committed.value, disabled, sttStatus, voiceOverride);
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
        const [stored, disabled] = await Promise.all([readStoredLadder(ladderStore, ctx), readDisabled(ctx)]);
        const savedRoutes = (stored.routes ?? []).filter((route) => route.provider === provider);
        const savedModelIds = new Set(savedRoutes.map((route) => route.model));
        const models: AiProviderModelOption[] = discovery.models
          .filter((entry) => entry.allowed && entry.provider === provider && isLadderId(entry.id))
          .filter((entry) => savedModelIds.has(entry.id) || !includesRoute(disabled, { provider, model: entry.id }))
          .map((entry) => ({ ...toCatalogModel(entry), source: entry.source }));
        for (const saved of savedRoutes) {
          if (
            isLadderId(saved.model) &&
            !models.some((entry) => entry.model === saved.model) &&
            validSavedRoutes(settings, [saved]) !== undefined
          ) {
            models.push({ ...cloneOverride(saved), capabilities: [], source: "saved" });
          }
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

  if (modelSettings !== undefined) {
    service.models = {
      editable: disabledModelStore !== undefined,

      async list(_ctx, provider, options) {
        if (!isLadderId(provider)) throw invalidRequest();
        let discovery;
        try {
          discovery = await modelSettings.listProviderModels(provider, {
            refresh: options?.refresh,
            signal: options?.signal,
          });
        } catch (error) {
          if (isInvalidLadderError(error)) throw invalidRequest();
          throw error;
        }
        options?.signal?.throwIfAborted();
        return {
          provider,
          models: discovery.models
            .filter((entry) => entry.allowed && entry.provider === provider && isLadderId(entry.id))
            .map((entry) => ({ ...toCatalogModel(entry), source: entry.source })),
          issues: [...discovery.issues],
          checkedAt: discovery.checkedAt,
        };
      },

      async setEnabled(ctx, input, signal) {
        if (disabledModelStore === undefined) throw new Error("disabledModelStore is not configured.");
        const write = parseModelEnabledWrite(input);
        if (write === null) throw invalidRequest();
        signal?.throwIfAborted();

        const route = { provider: write.provider, model: write.model };
        if (!write.enabled) {
          const [status, catalog, override, stored, disabled, sttStatus, voiceOverride] = await Promise.all([
            router.status(),
            router.listModels(),
            getOverride(ctx),
            readLadder(ctx),
            readDisabled(ctx),
            readSttStatus(signal),
            getVoiceOverride(ctx),
          ]);
          const current = await snapshot(status, catalog, override, stored, disabled, sttStatus, voiceOverride);
          if (includesRoute(current.modelSettings?.inUse ?? [], route)) {
            throw new AiSettingsError("model_in_use", SERVICE_ERROR_MESSAGES.modelInUse, 409);
          }
          // An already disabled model is retained, so repeating the write succeeds.
          requireKnown(await checkSelectable(route, disabled, catalog, [], modelSettings, signal));
          signal?.throwIfAborted();
        }

        try {
          await disabledModelStore.setDisabled(ctx, route, !write.enabled);
        } catch (error) {
          throw modelSettingsUnavailable(error);
        }
        return service.get(ctx);
      },
    };
  }

  if (transcriptionSettings !== undefined) {
    service.voice = {
      editable: opts.setVoiceOverride !== undefined,

      async setOverride(ctx, override, signal) {
        if (opts.setVoiceOverride === undefined) {
          throw new Error("setVoiceOverride callback is not configured.");
        }
        const candidate = parseVoiceOverrideWrite(override);
        if (candidate === null) {
          throw invalidRequest();
        }
        signal?.throwIfAborted();
        let sttStatus: RouterTranscriptionStatus;
        try {
          sttStatus = await transcriptionSettings.status(
            signal === undefined ? undefined : { signal },
          );
        } catch (error) {
          signal?.throwIfAborted();
          throw error;
        }
        signal?.throwIfAborted();
        const inCatalog = sttStatus.catalog.some(
          (entry) => entry.provider === candidate.provider && entry.id === candidate.model,
        );
        if (!inCatalog || !transcriptionSettings.allows(candidate)) {
          throw new AiSettingsError(
            "unknown_model",
            SERVICE_ERROR_MESSAGES.unsupportedVoiceProvider,
          );
        }

        const [status, catalog, modelOverride, stored, disabled] = await Promise.all([
          router.status(),
          router.listModels(),
          getOverride(ctx),
          readLadder(ctx),
          readDisabled(ctx),
        ]);
        const updated = await snapshot(
          status,
          catalog,
          modelOverride,
          stored,
          disabled,
          sttStatus,
          candidate,
        );
        signal?.throwIfAborted();
        await opts.setVoiceOverride(ctx, candidate);
        return updated;
      },

      async resetOverride(ctx) {
        if (opts.setVoiceOverride === undefined) {
          throw new Error("setVoiceOverride callback is not configured.");
        }
        const [status, catalog, modelOverride, stored, disabled, sttStatus] = await Promise.all([
          router.status(),
          router.listModels(),
          getOverride(ctx),
          readLadder(ctx),
          readDisabled(ctx),
          readSttStatus(),
        ]);
        const updated = await snapshot(
          status,
          catalog,
          modelOverride,
          stored,
          disabled,
          sttStatus,
          null,
        );
        await opts.setVoiceOverride(ctx, null);
        return updated;
      },

      async resolveOverride(ctx) {
        const current = await getVoiceOverride(ctx);
        if (current === null) return null;
        if (transcriptionSettings.allows(current)) return current;
        const sttStatus = await transcriptionSettings.status();
        const inCatalog = sttStatus.catalog.some(
          (entry) => entry.provider === current.provider && entry.id === current.model,
        );
        return inCatalog && transcriptionSettings.allows(current) ? current : null;
      },
    };
  }

  return service;
}
