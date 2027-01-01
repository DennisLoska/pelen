/**
 * Errors, messages and payload checks shared by the AI Settings Service, its capability sources and
 * the AI Settings transports.
 *
 * @internal
 * @module
 */

import type { Cooldown } from "../../ai/types.js";
import type { AiCapability, AiLadderWrite, AiModelEnabledWrite, AiModelsQuery, AiRoute } from "../protocol.js";
import { hasUniqueRoutes, isWithinLadderLimit } from "../ladder-routes.js";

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

/** @internal Fixed client messages shared by the AI Settings transports. */
export const SERVICE_ERROR_MESSAGES = {
  invalidRequest: "Invalid AI settings request.",
  unknownModel: "Unknown or disallowed model.",
  conflict: "The ladder changed. Reload and try again.",
  unavailable: "Ladder storage is temporarily unavailable.",
  modelDisabled: "This model is disabled. Enable it in Settings first.",
  modelInUse: "This model is in use. Remove it from the ladder first.",
  unverifiedModel: "Could not verify this model with its provider. Try again.",
  modelSettingsUnavailable: "Model settings are temporarily unavailable.",
  modelsNotFound: "AI Settings model management is unavailable.",
  capabilityNotFound: "AI Settings do not expose this capability.",
  mixedSpaces: "All embedding steps must share one Embedding Space.",
} as const;

export function latestCooldownUntil(cooldowns: readonly Cooldown[]): string | undefined {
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

const MAX_MODEL_LABEL_LEN = 500;

/** Trims and bounds a model label; `undefined` when nothing is left. */
export function modelLabel(name: unknown): string | undefined {
  const label = typeof name === "string" ? name.trim().slice(0, MAX_MODEL_LABEL_LEN).trim() : "";
  return label.length > 0 ? label : undefined;
}

export function copyRoute({ provider, model }: AiRoute): AiRoute {
  return { provider, model };
}

export function includesRoute(routes: readonly AiRoute[], route: AiRoute): boolean {
  return routes.some((entry) => entry.provider === route.provider && entry.model === route.model);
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

/** Every AI Capability, in display order. */
export const AI_CAPABILITIES: readonly AiCapability[] = ["chat", "embedding", "image", "transcription"];

/** @internal Checks that a value names an AI Capability. */
export function isAiCapability(value: unknown): value is AiCapability {
  return AI_CAPABILITIES.includes(value as AiCapability);
}

/** @internal Validates and copies a ladder write payload. */
export function parseLadderWrite(value: unknown): AiLadderWrite | null {
  if (
    !hasOnlyFields(value, "capability", "expectedRevision", "routes") ||
    !isAiCapability(value.capability) ||
    !isLadderId(value.expectedRevision)
  ) return null;
  const { capability, expectedRevision, routes } = value;
  if (routes === null) return { capability, expectedRevision, routes };
  if (!Array.isArray(routes) || routes.length === 0) return null;

  const parsed: AiRoute[] = [];
  for (const route of routes as unknown[]) {
    if (
      !hasOnlyFields(route, "provider", "model") ||
      !isLadderId(route.provider) ||
      !isLadderId(route.model)
    ) return null;
    parsed.push({ provider: route.provider, model: route.model });
  }
  if (!hasUniqueRoutes(parsed) || !isWithinLadderLimit(parsed)) return null;
  return { capability, expectedRevision, routes: parsed };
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

/** @internal Validates and copies the capability and provider of a model discovery request. */
export function parseModelsQuery(value: unknown): Pick<AiModelsQuery, "capability" | "provider"> | null {
  if (
    !hasOnlyFields(value, "capability", "provider") ||
    !isAiCapability(value.capability) ||
    !isLadderId(value.provider)
  ) return null;
  return { capability: value.capability, provider: value.provider };
}

export function invalidRequest(): AiSettingsError {
  return new AiSettingsError("invalid_request", SERVICE_ERROR_MESSAGES.invalidRequest);
}

export function ladderConflict(): AiSettingsError {
  return new AiSettingsError("conflict", SERVICE_ERROR_MESSAGES.conflict, 409);
}

export function ladderUnavailable(cause: unknown): AiSettingsError {
  return new AiSettingsError("unavailable", SERVICE_ERROR_MESSAGES.unavailable, 503, cause);
}

export type ModelVerdict = "ok" | "disabled" | "unverified" | "unknown";

/** Throws the client-safe error for a model that could not be confirmed. */
export function requireKnown(verdict: ModelVerdict): void {
  if (verdict === "disabled") {
    throw new AiSettingsError("model_disabled", SERVICE_ERROR_MESSAGES.modelDisabled);
  }
  if (verdict === "unverified") {
    throw new AiSettingsError("unavailable", SERVICE_ERROR_MESSAGES.unverifiedModel, 503);
  }
  if (verdict === "unknown") {
    throw new AiSettingsError("unknown_model", SERVICE_ERROR_MESSAGES.unknownModel);
  }
}
