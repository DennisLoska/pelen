import type {
  AiCapabilityModel,
  AiCapabilityModels,
  AiCapabilityProviderStatus,
  AiCapabilityState,
  AiCapabilityTag,
  AiCatalogModel,
  AiLadderCapability,
  AiLadderRouteStatus,
  AiLadderState,
  AiModelOverride,
  AiModelSettings,
  AiProviderModelDiscoveryIssue,
  AiProviderModels,
  AiProviderModelSource,
  AiProviderRateLimits,
  AiProviderStatus,
  AiProviderUsage,
  AiQuickPick,
  AiSettingsSnapshot,
  AiVoiceCatalogModel,
  AiVoiceProviderStatus,
  AiVoiceSettingsSnapshot,
} from "../../chat/index.js";
import { routeKey } from "./merge-models.js";

const AI_CAPABILITY_TAGS: ReadonlySet<string> = new Set<AiCapabilityTag>([
  "vision",
  "tools",
  "json",
]);

const AI_PROVIDER_STATES: ReadonlySet<string> = new Set<AiProviderStatus["state"]>([
  "ready",
  "cooldown",
  "unconfigured",
]);

const MODEL_SOURCES: ReadonlySet<unknown> = new Set<AiProviderModelSource>([
  "live", "stale", "catalog", "saved",
]);

const DISCOVERY_ISSUES: ReadonlySet<unknown> = new Set<AiProviderModelDiscoveryIssue>([
  "unconfigured", "unsupported", "unauthorized", "rate_limited", "timeout", "unavailable",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

const ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-](\d{2}):(\d{2}))$/;

function isIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  const match = ISO_TIMESTAMP_RE.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) {
    return false;
  }
  if (match[7] !== undefined && match[8] !== undefined) {
    const tzHour = Number(match[7]);
    const tzMinute = Number(match[8]);
    if (tzHour > 23 || tzMinute > 59) {
      return false;
    }
  }
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return false;
  }
  return !Number.isNaN(Date.parse(value));
}

function isCapabilityList(value: unknown): value is AiCapabilityTag[] {
  return (
    Array.isArray(value) &&
    value.every((tag) => typeof tag === "string" && AI_CAPABILITY_TAGS.has(tag))
  );
}

function isModelOverride(value: unknown): value is AiModelOverride {
  return isRecord(value) && isNonEmptyString(value.provider) && isNonEmptyString(value.model);
}

function isRouteList(value: unknown): value is AiModelOverride[] {
  if (!Array.isArray(value)) return false;
  const seen = new Set<string>();
  for (const route of value) {
    if (!isModelOverride(route)) return false;
    const key = routeKey(route);
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

function isLadderState(value: unknown): value is AiLadderState {
  return (
    isRecord(value) &&
    isNonEmptyString(value.revision) &&
    typeof value.invalid === "boolean" &&
    isRouteList(value.deployment) &&
    (value.saved === null || (isRouteList(value.saved) && value.saved.length > 0))
  );
}

/**
 * Validates the ladder of a capability other than chat. The server reports a stored ladder it cannot
 * use as `invalid` with the stored steps, which may be empty or repeated, so that it can be reset.
 */
function isCapabilityLadderState(value: unknown): value is AiLadderState {
  return (
    isLadderState(value) ||
    (isRecord(value) &&
      value.invalid === true &&
      isNonEmptyString(value.revision) &&
      isRouteList(value.deployment) &&
      Array.isArray(value.saved) &&
      value.saved.every(isModelOverride))
  );
}

function isModelSettings(value: unknown): value is AiModelSettings {
  return (
    isRecord(value) &&
    typeof value.editable === "boolean" &&
    Array.isArray(value.disabled) &&
    value.disabled.every(isModelOverride) &&
    Array.isArray(value.inUse) &&
    value.inUse.every(
      (route: unknown) =>
        isRecord(route) &&
        isModelOverride(route) &&
        (route.usedBy === "override" || route.usedBy === "ladder"),
    )
  );
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isOptionalFiniteNumber(value: unknown): value is number | undefined {
  return value === undefined || isFiniteNumber(value);
}

function isProviderUsage(value: unknown): value is AiProviderUsage {
  return (
    isRecord(value) &&
    isFiniteNumber(value.requests) &&
    isFiniteNumber(value.inputTokens) &&
    isFiniteNumber(value.outputTokens) &&
    isFiniteNumber(value.estimatedCostUsd) &&
    isOptionalFiniteNumber(value.capUsd) &&
    isOptionalFiniteNumber(value.utilization) &&
    (value.exceeded === undefined || typeof value.exceeded === "boolean")
  );
}

function isProviderRateLimits(value: unknown): value is AiProviderRateLimits {
  return (
    isRecord(value) &&
    isOptionalFiniteNumber(value.limitRequests) &&
    isOptionalFiniteNumber(value.remainingRequests) &&
    isOptionalString(value.resetRequests) &&
    isOptionalFiniteNumber(value.limitTokens) &&
    isOptionalFiniteNumber(value.remainingTokens) &&
    isOptionalString(value.resetTokens) &&
    isOptionalString(value.resetAt) &&
    isOptionalFiniteNumber(value.remainingCredits) &&
    isOptionalFiniteNumber(value.balanceUsd) &&
    isOptionalString(value.updatedAt)
  );
}

function isProviderStatus(value: unknown): value is AiProviderStatus {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    isOptionalString(value.label) &&
    typeof value.state === "string" &&
    AI_PROVIDER_STATES.has(value.state) &&
    (value.cooldownUntil === undefined || isIsoTimestamp(value.cooldownUntil)) &&
    (value.ladderIndex === undefined || isFiniteNumber(value.ladderIndex)) &&
    (value.usage === undefined || isProviderUsage(value.usage)) &&
    (value.rateLimits === undefined || isProviderRateLimits(value.rateLimits))
  );
}

function isEffectiveStatus(
  value: unknown,
): value is NonNullable<AiSettingsSnapshot["effectiveStatus"]> {
  if (!isRecord(value)) return false;
  const proto = Object.getPrototypeOf(value) as { constructor?: unknown } | null;
  const plain =
    proto === null ||
    (Object.getPrototypeOf(proto) === null &&
      typeof proto.constructor === "function" &&
      Function.prototype.toString.call(proto.constructor) ===
        Function.prototype.toString.call(Object));
  return (
    plain &&
    typeof value.state === "string" &&
    AI_PROVIDER_STATES.has(value.state) &&
    (value.cooldownUntil === undefined || isIsoTimestamp(value.cooldownUntil))
  );
}

function isLadderRouteStatus(value: unknown): value is AiLadderRouteStatus {
  if (!isRecord(value)) return false;
  const loaded = value.loaded;
  return (
    isModelOverride(value) &&
    isEffectiveStatus(value) &&
    (loaded === undefined || typeof loaded === "boolean")
  );
}

function isCatalogModel(value: unknown): value is AiCatalogModel {
  return (
    isRecord(value) &&
    typeof value.provider === "string" &&
    typeof value.model === "string" &&
    isOptionalString(value.label) &&
    isCapabilityList(value.capabilities)
  );
}

function isQuickPick(value: unknown): value is AiQuickPick {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.label === "string" &&
    isOptionalString(value.description) &&
    typeof value.provider === "string" &&
    typeof value.model === "string" &&
    (value.capabilities === undefined || isCapabilityList(value.capabilities))
  );
}

/**
 * Validates an untrusted Eligible Model discovery response.
 *
 * @param value - Discovery response to check.
 * @param expectedProvider - Provider ID requested by the caller, when known.
 * @returns Whether the response matches the discovery contract and requested provider.
 */
export function isAiProviderModels(value: unknown, expectedProvider?: string): value is AiProviderModels {
  return (
    isRecord(value) &&
    isNonEmptyString(value.provider) &&
    (expectedProvider === undefined || value.provider === expectedProvider) &&
    Array.isArray(value.models) &&
    Array.from(value.models).every(
      (model: unknown) =>
        isRecord(model) &&
        MODEL_SOURCES.has(model.source) &&
        isModelOverride(model) &&
        isCatalogModel(model),
    ) &&
    Array.isArray(value.issues) &&
    Array.from(value.issues).every((issue) => DISCOVERY_ISSUES.has(issue)) &&
    (value.checkedAt === null || isIsoTimestamp(value.checkedAt))
  );
}

function isVoiceProviderStatus(value: unknown): value is AiVoiceProviderStatus {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.kind) &&
    typeof value.configured === "boolean" &&
    typeof value.state === "string" &&
    AI_PROVIDER_STATES.has(value.state) &&
    (value.cooldownUntil === undefined || isIsoTimestamp(value.cooldownUntil)) &&
    isNonEmptyString(value.defaultModel)
  );
}

function isVoiceCatalogModel(value: unknown): value is AiVoiceCatalogModel {
  return (
    isRecord(value) &&
    isNonEmptyString(value.provider) &&
    isNonEmptyString(value.model) &&
    isNonEmptyString(value.label) &&
    isOptionalString(value.description) &&
    (value.default === undefined || typeof value.default === "boolean")
  );
}

function isRouteStatusList(value: unknown): value is AiLadderRouteStatus[] {
  return Array.isArray(value) && Array.from(value).every(isLadderRouteStatus);
}

function isCapabilityProviderStatus(value: unknown): value is AiCapabilityProviderStatus {
  return (
    isRecord(value) &&
    isNonEmptyString(value.id) &&
    isOptionalString(value.label) &&
    isOptionalString(value.kind) &&
    isOptionalString(value.defaultModel) &&
    typeof value.state === "string" &&
    AI_PROVIDER_STATES.has(value.state) &&
    (value.cooldownUntil === undefined || isIsoTimestamp(value.cooldownUntil)) &&
    (value.loaded === undefined || typeof value.loaded === "boolean")
  );
}

function isCapabilityModel(value: unknown): value is AiCapabilityModel {
  return (
    isRecord(value) &&
    isModelOverride(value) &&
    isCatalogModel(value) &&
    isOptionalString(value.description) &&
    (value.default === undefined || typeof value.default === "boolean") &&
    (value.source === undefined || MODEL_SOURCES.has(value.source)) &&
    (value.loaded === undefined || typeof value.loaded === "boolean") &&
    (value.dimensions === undefined ||
      (Number.isSafeInteger(value.dimensions) && (value.dimensions as number) > 0)) &&
    (value.space === undefined || isNonEmptyString(value.space))
  );
}

function isCapabilityState(value: unknown): value is AiCapabilityState {
  return (
    isRecord(value) &&
    typeof value.editable === "boolean" &&
    (value.effective === null || isModelOverride(value.effective)) &&
    (value.effectiveStatus === undefined || isEffectiveStatus(value.effectiveStatus)) &&
    (value.override === null || isModelOverride(value.override)) &&
    Array.isArray(value.providers) &&
    value.providers.every(isCapabilityProviderStatus) &&
    Array.isArray(value.catalog) &&
    value.catalog.every(isCapabilityModel) &&
    isRouteStatusList(value.routes) &&
    (value.ladder === undefined || isCapabilityLadderState(value.ladder))
  );
}

/** Capabilities this version does not know are ignored, so a newer server keeps working. */
function isCapabilities(value: unknown): value is NonNullable<AiSettingsSnapshot["capabilities"]> {
  return (
    isRecord(value) &&
    (value.embedding === undefined || isCapabilityState(value.embedding)) &&
    (value.image === undefined || isCapabilityState(value.image))
  );
}

/**
 * Validates an untrusted model discovery response of one AI Capability.
 *
 * @param value - Discovery response to check.
 * @param capability - AI Capability requested by the caller.
 * @param provider - Provider ID requested by the caller.
 * @returns Whether the response matches the contract, capability and provider.
 */
export function isAiCapabilityModels(
  value: unknown,
  capability: AiLadderCapability,
  provider: string,
): value is AiCapabilityModels {
  return (
    isAiProviderModels(value, provider) &&
    (value as { capability?: unknown }).capability === capability &&
    value.models.every(isCapabilityModel)
  );
}

function isVoiceSettingsSnapshot(value: unknown): value is AiVoiceSettingsSnapshot {
  return (
    isRecord(value) &&
    (value.source === "override" || value.source === "defaults") &&
    typeof value.editable === "boolean" &&
    (value.effective === null || isModelOverride(value.effective)) &&
    (value.effectiveStatus === undefined || isEffectiveStatus(value.effectiveStatus)) &&
    (value.override === null || isModelOverride(value.override)) &&
    Array.isArray(value.providers) &&
    value.providers.every(isVoiceProviderStatus) &&
    Array.isArray(value.catalog) &&
    value.catalog.every(isVoiceCatalogModel) &&
    Array.isArray(value.routes) &&
    value.routes.every(isModelOverride) &&
    (value.ladderRoutes === undefined || isRouteStatusList(value.ladderRoutes)) &&
    (value.ladderSettings === undefined || isCapabilityLadderState(value.ladderSettings))
  );
}

/** Validates an untrusted payload against the {@link AiSettingsSnapshot} contract. */
export function isAiSettingsSnapshot(value: unknown): value is AiSettingsSnapshot {
  if (!isRecord(value)) {
    return false;
  }
  return (
    (value.source === "override" || value.source === "defaults") &&
    (value.effective === null || isModelOverride(value.effective)) &&
    (value.effectiveStatus === undefined || isEffectiveStatus(value.effectiveStatus)) &&
    (value.override === null || isModelOverride(value.override)) &&
    Array.isArray(value.ladder) &&
    value.ladder.every((item) => typeof item === "string") &&
    (value.ladderRoutes === undefined || isRouteStatusList(value.ladderRoutes)) &&
    Array.isArray(value.providers) &&
    value.providers.every(isProviderStatus) &&
    Array.isArray(value.catalog) &&
    value.catalog.every(isCatalogModel) &&
    Array.isArray(value.quickPicks) &&
    value.quickPicks.every(isQuickPick) &&
    (value.ladderSettings === undefined || isLadderState(value.ladderSettings)) &&
    (value.modelSettings === undefined || isModelSettings(value.modelSettings)) &&
    (value.voiceSettings === undefined || isVoiceSettingsSnapshot(value.voiceSettings)) &&
    (value.capabilities === undefined || isCapabilities(value.capabilities)) &&
    isIsoTimestamp(value.updatedAt)
  );
}
