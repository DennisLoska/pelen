import type {
  AiCapability,
  AiCapabilityModel,
  AiCapabilityProviderStatus,
  AiCapabilityState,
  AiCapabilityTag,
  AiLadderRouteStatus,
  AiLadderState,
  AiModelSettings,
  AiProviderModelDiscoveryIssue,
  AiProviderModels,
  AiProviderModelSource,
  AiProviderRateLimits,
  AiProviderStatus,
  AiProviderUsage,
  AiRoute,
  AiSettingsSnapshot,
} from "../../chat/index.js";
import { AI_CAPABILITIES, routeKey } from "./merge-models.js";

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

function isRoute(value: unknown): value is AiRoute {
  return isRecord(value) && isNonEmptyString(value.provider) && isNonEmptyString(value.model);
}

function isRouteList(value: unknown): value is AiRoute[] {
  if (!Array.isArray(value)) return false;
  const seen = new Set<string>();
  for (const route of value) {
    if (!isRoute(route)) return false;
    const key = routeKey(route);
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

/**
 * The server reports a stored ladder it cannot use as `invalid` with the stored steps, which may be
 * empty or repeated, so that it can be reset.
 */
function isLadderState(value: unknown): value is AiLadderState {
  return (
    isRecord(value) &&
    isNonEmptyString(value.revision) &&
    typeof value.invalid === "boolean" &&
    isRouteList(value.deployment) &&
    (value.saved === null ||
      (value.invalid
        ? Array.isArray(value.saved) && value.saved.every(isRoute)
        : isRouteList(value.saved) && value.saved.length > 0))
  );
}

function isModelSettings(value: unknown): value is AiModelSettings {
  return (
    isRecord(value) &&
    typeof value.editable === "boolean" &&
    Array.isArray(value.disabled) &&
    value.disabled.every(isRoute) &&
    Array.isArray(value.inUse) &&
    value.inUse.every(
      (route: unknown) =>
        isRecord(route) &&
        isRoute(route) &&
        isNonEmptyString(route.capability),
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
    (value.usage === undefined || isProviderUsage(value.usage)) &&
    (value.rateLimits === undefined || isProviderRateLimits(value.rateLimits))
  );
}

function isEffectiveStatus(
  value: unknown,
): value is NonNullable<AiCapabilityState["effectiveStatus"]> {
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
    isRoute(value) &&
    isEffectiveStatus(value) &&
    (loaded === undefined || typeof loaded === "boolean")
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
    isRoute(value) &&
    isOptionalString(value.label) &&
    isCapabilityList(value.capabilities) &&
    isOptionalString(value.description) &&
    (value.default === undefined || typeof value.default === "boolean") &&
    (value.source === undefined || MODEL_SOURCES.has(value.source)) &&
    (value.loaded === undefined || typeof value.loaded === "boolean") &&
    (value.dimensions === undefined ||
      (Number.isSafeInteger(value.dimensions) && (value.dimensions as number) > 0)) &&
    (value.space === undefined || isNonEmptyString(value.space))
  );
}

function isCapabilityState(value: unknown, capability: AiCapability): value is AiCapabilityState {
  return (
    isRecord(value) &&
    value.capability === capability &&
    typeof value.editable === "boolean" &&
    (value.effective === null || isRoute(value.effective)) &&
    (value.effectiveStatus === undefined || isEffectiveStatus(value.effectiveStatus)) &&
    Array.isArray(value.providers) &&
    value.providers.every(isCapabilityProviderStatus) &&
    Array.isArray(value.catalog) &&
    value.catalog.every(isCapabilityModel) &&
    isRouteStatusList(value.routes) &&
    (value.ladder === undefined || isLadderState(value.ladder))
  );
}

/** Capabilities this version does not know are ignored, so a newer server keeps working. */
function isCapabilities(value: unknown): value is AiSettingsSnapshot["capabilities"] {
  return (
    isRecord(value) &&
    AI_CAPABILITIES.every(
      (capability) => value[capability] === undefined || isCapabilityState(value[capability], capability),
    )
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
export function isAiProviderModels(
  value: unknown,
  capability: AiCapability,
  provider: string,
): value is AiProviderModels {
  return (
    isRecord(value) &&
    value.capability === capability &&
    value.provider === provider &&
    Array.isArray(value.models) &&
    Array.from(value.models).every(
      (model: unknown) => isCapabilityModel(model) && model.source !== undefined,
    ) &&
    Array.isArray(value.issues) &&
    Array.from(value.issues).every((issue) => DISCOVERY_ISSUES.has(issue)) &&
    (value.checkedAt === null || isIsoTimestamp(value.checkedAt))
  );
}

/** Validates an untrusted payload against the {@link AiSettingsSnapshot} contract. */
export function isAiSettingsSnapshot(value: unknown): value is AiSettingsSnapshot {
  return (
    isRecord(value) &&
    isCapabilities(value.capabilities) &&
    Array.isArray(value.providers) &&
    value.providers.every(isProviderStatus) &&
    isModelSettings(value.models) &&
    isIsoTimestamp(value.updatedAt)
  );
}
