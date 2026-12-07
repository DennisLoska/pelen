import { createSignal, getOwner, onCleanup, type Accessor } from "solid-js";
import type {
  AiCapabilityTag,
  AiCatalogModel,
  AiModelOverride,
  AiProviderRateLimits,
  AiProviderStatus,
  AiProviderUsage,
  AiQuickPick,
  AiSettingsClient,
  AiSettingsSnapshot,
} from "../../chat/index.js";

/** Options for {@link createAiSettings}. */
export type CreateAiSettingsOptions =
  | {
      /** Endpoint supporting `GET`, `PUT`, and `DELETE` AI Settings Snapshot requests. */
      endpoint: string;
      /** Custom `fetch` implementation (defaults to `globalThis.fetch`). */
      fetch?: typeof fetch;
      /** Optional client transport; takes precedence over `endpoint` when provided. */
      client?: AiSettingsClient;
    }
  | {
      /** Client transport implementing `get`, `save`, and `reset` for AI Settings Snapshots. */
      client: AiSettingsClient;
      /** Optional fallback endpoint URL (unused when `client` is provided). */
      endpoint?: string;
      /** Optional custom `fetch` implementation (unused when `client` is provided). */
      fetch?: typeof fetch;
    };

/** Reactive AI Settings controller returned by {@link createAiSettings}. */
export interface AiSettingsController {
  /** Latest sanitized AI Settings Snapshot, or `undefined` before first load. */
  snapshot: Accessor<AiSettingsSnapshot | undefined>;
  /** `true` while a `GET` refresh is in flight. */
  loading: Accessor<boolean>;
  /** `true` when the latest request failed or returned an invalid payload. */
  error: Accessor<boolean>;
  /** `true` while a `PUT` save or `DELETE` reset is in flight. */
  saving: Accessor<boolean>;
  /** Fetches the latest AI Settings Snapshot via `GET`. */
  refresh(): Promise<void>;
  /** Persists a Model Override via `PUT` and updates the snapshot from the response. */
  save(o: AiModelOverride): Promise<void>;
  /** Clears the active Model Override via `DELETE` and updates the snapshot from the response. */
  reset(): Promise<void>;
}

/** Internal classification of the latest failed AI Settings request. */
export type AiSettingsErrorKind = "load" | "mutate";

/** Internal outcome-reporting actions for a controller created by {@link createAiSettings}. */
export interface AiSettingsInternalActions {
  refresh(): Promise<boolean>;
  save(o: AiModelOverride): Promise<boolean>;
  reset(): Promise<boolean>;
}

const errorKindAccessors = new WeakMap<
  AiSettingsController,
  Accessor<AiSettingsErrorKind | undefined>
>();

const internalActions = new WeakMap<AiSettingsController, AiSettingsInternalActions>();

/** @internal Reads whether the controller's active error came from a load/refresh or mutation. */
export function getAiSettingsErrorKind(
  controller: AiSettingsController,
): AiSettingsErrorKind | undefined {
  return errorKindAccessors.get(controller)?.();
}

/** @internal Returns outcome-reporting request runners for an active controller. */
export function getAiSettingsInternalActions(
  controller: AiSettingsController,
): AiSettingsInternalActions | undefined {
  return internalActions.get(controller);
}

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

function isEffectiveStatus(value: unknown): value is NonNullable<AiSettingsSnapshot["effectiveStatus"]> {
  if (!isRecord(value)) return false;
  const proto = Object.getPrototypeOf(value) as { constructor?: unknown } | null;
  const plain = proto === null || (Object.getPrototypeOf(proto) === null &&
    typeof proto.constructor === "function" &&
    Function.prototype.toString.call(proto.constructor) === Function.prototype.toString.call(Object));
  return (
    plain &&
    typeof value.state === "string" &&
    AI_PROVIDER_STATES.has(value.state) &&
    (value.cooldownUntil === undefined || isIsoTimestamp(value.cooldownUntil))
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

function isAiSettingsSnapshot(value: unknown): value is AiSettingsSnapshot {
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
    Array.isArray(value.providers) &&
    value.providers.every(isProviderStatus) &&
    Array.isArray(value.catalog) &&
    value.catalog.every(isCatalogModel) &&
    Array.isArray(value.quickPicks) &&
    value.quickPicks.every(isQuickPick) &&
    isIsoTimestamp(value.updatedAt)
  );
}

/**
 * Creates a reactive controller for a Fetch-standard AI Settings endpoint (`GET` / `PUT` / `DELETE`).
 * Cleans up in-flight requests on reactive disposal and never exposes raw response text on errors.
 */
export function createAiSettings(opts: CreateAiSettingsOptions): AiSettingsController {
  const [snapshot, setSnapshot] = createSignal<AiSettingsSnapshot | undefined>(undefined);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal(false);
  const [errorKind, setErrorKind] = createSignal<AiSettingsErrorKind | undefined>(undefined);
  const [saving, setSaving] = createSignal(false);

  const fetchImpl = opts.fetch ?? globalThis.fetch;

  let disposed = false;
  let refreshSeq = 0;
  let mutationSeq = 0;
  let stateSeq = 0;
  let latestWriteSeq = 0;
  let mutating = false;
  let activeGetController: AbortController | undefined;
  let activeMutationController: AbortController | undefined;

  const clearError = (): void => {
    setError(false);
    setErrorKind(undefined);
  };

  const setFailure = (kind: AiSettingsErrorKind): void => {
    setErrorKind(kind);
    setError(true);
  };

  const abortGet = (): void => {
    activeGetController?.abort();
    activeGetController = undefined;
  };

  const dispose = (): void => {
    disposed = true;
    refreshSeq += 1;
    mutationSeq += 1;
    latestWriteSeq = ++stateSeq;
    abortGet();
    activeMutationController?.abort();
    activeMutationController = undefined;
  };

  if (getOwner()) {
    onCleanup(dispose);
  }

  const runRefresh = async (): Promise<boolean> => {
    if (disposed) {
      return false;
    }
    abortGet();
    const controller = new AbortController();
    activeGetController = controller;
    const myRefreshSeq = ++refreshSeq;
    const myStateSeq = ++stateSeq;
    setLoading(true);
    clearError();

    const isCurrentRefresh = (): boolean =>
      !disposed && myRefreshSeq === refreshSeq && myStateSeq > latestWriteSeq;

    try {
      let data: unknown;
      if (opts.client) {
        data = await opts.client.get(controller.signal);
        if (!isCurrentRefresh()) {
          return false;
        }
      } else {
        if (opts.endpoint === undefined) {
          setFailure("load");
          return false;
        }
        const response = await fetchImpl(opts.endpoint, {
          method: "GET",
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        if (!isCurrentRefresh()) {
          return false;
        }
        if (!response.ok) {
          setFailure("load");
          return false;
        }
        data = await response.json();
        if (!isCurrentRefresh()) {
          return false;
        }
      }
      if (!isAiSettingsSnapshot(data)) {
        setFailure("load");
        return false;
      }
      latestWriteSeq = myStateSeq;
      clearError();
      setSnapshot(data);
      return true;
    } catch {
      if (!isCurrentRefresh()) {
        return false;
      }
      setFailure("load");
      return false;
    } finally {
      if (activeGetController === controller) {
        activeGetController = undefined;
      }
      if (!disposed && myRefreshSeq === refreshSeq) {
        setLoading(false);
      }
    }
  };

  type MutateAction = { kind: "save"; override: AiModelOverride } | { kind: "reset" };

  const runMutate = async (action: MutateAction): Promise<boolean> => {
    if (disposed || mutating) {
      return false;
    }
    mutating = true;
    abortGet();
    refreshSeq += 1;
    const controller = new AbortController();
    activeMutationController = controller;
    const myMutationSeq = ++mutationSeq;
    setLoading(false);
    setSaving(true);
    clearError();

    const isCurrentMutation = (): boolean => !disposed && myMutationSeq === mutationSeq;

    try {
      let data: unknown;
      if (opts.client) {
        data =
          action.kind === "save"
            ? await opts.client.save(
                { provider: action.override.provider, model: action.override.model },
                controller.signal,
              )
            : await opts.client.reset(controller.signal);
        if (!isCurrentMutation()) {
          return false;
        }
      } else {
        if (opts.endpoint === undefined) {
          latestWriteSeq = ++stateSeq;
          setFailure("mutate");
          return false;
        }
        const method = action.kind === "save" ? "PUT" : "DELETE";
        const body =
          action.kind === "save"
            ? JSON.stringify({ provider: action.override.provider, model: action.override.model })
            : undefined;
        const headers: Record<string, string> = { accept: "application/json" };
        if (body !== undefined) {
          headers["content-type"] = "application/json";
        }
        const response = await fetchImpl(opts.endpoint, {
          method,
          headers,
          ...(body !== undefined ? { body } : {}),
          signal: controller.signal,
        });
        if (!isCurrentMutation()) {
          return false;
        }
        if (!response.ok) {
          latestWriteSeq = ++stateSeq;
          setFailure("mutate");
          return false;
        }
        data = await response.json();
        if (!isCurrentMutation()) {
          return false;
        }
      }
      if (!isAiSettingsSnapshot(data)) {
        latestWriteSeq = ++stateSeq;
        setFailure("mutate");
        return false;
      }
      latestWriteSeq = ++stateSeq;
      clearError();
      setSnapshot(data);
      return true;
    } catch {
      if (!isCurrentMutation()) {
        return false;
      }
      latestWriteSeq = ++stateSeq;
      setFailure("mutate");
      return false;
    } finally {
      if (activeMutationController === controller) {
        activeMutationController = undefined;
      }
      mutating = false;
      if (!disposed && myMutationSeq === mutationSeq) {
        setSaving(false);
      }
    }
  };

  const runSave = (o: AiModelOverride): Promise<boolean> => runMutate({ kind: "save", override: o });

  const runReset = (): Promise<boolean> => runMutate({ kind: "reset" });

  const refresh = async (): Promise<void> => {
    await runRefresh();
  };

  const save = async (o: AiModelOverride): Promise<void> => {
    await runSave(o);
  };

  const reset = async (): Promise<void> => {
    await runReset();
  };

  const controller: AiSettingsController = {
    snapshot,
    loading,
    error,
    saving,
    refresh,
    save,
    reset,
  };
  errorKindAccessors.set(controller, errorKind);
  internalActions.set(controller, {
    refresh: runRefresh,
    save: runSave,
    reset: runReset,
  });
  return controller;
}
