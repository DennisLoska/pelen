import { createSignal, getOwner, onCleanup, type Accessor } from "solid-js";
import type { AiModelOverride, AiSettingsSnapshot } from "../../chat/index.js";

/** Options for {@link createAiSettings}. */
export interface CreateAiSettingsOptions {
  /** Endpoint supporting `GET`, `PUT`, and `DELETE` AI Settings Snapshot requests. */
  endpoint: string;
  /** Custom `fetch` implementation (defaults to `globalThis.fetch`). */
  fetch?: typeof fetch;
}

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

const errorKindAccessors = new WeakMap<
  AiSettingsController,
  Accessor<AiSettingsErrorKind | undefined>
>();

/** @internal Reads whether the controller's active error came from a load/refresh or mutation. */
export function getAiSettingsErrorKind(
  controller: AiSettingsController,
): AiSettingsErrorKind | undefined {
  return errorKindAccessors.get(controller)?.();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isModelOverride(value: unknown): value is AiModelOverride {
  return isRecord(value) && typeof value.provider === "string" && typeof value.model === "string";
}

function isAiSettingsSnapshot(value: unknown): value is AiSettingsSnapshot {
  if (!isRecord(value)) {
    return false;
  }
  return (
    (value.source === "override" || value.source === "defaults") &&
    (value.effective === null || isModelOverride(value.effective)) &&
    (value.override === null || isModelOverride(value.override)) &&
    Array.isArray(value.ladder) &&
    Array.isArray(value.providers) &&
    Array.isArray(value.catalog) &&
    Array.isArray(value.quickPicks) &&
    typeof value.updatedAt === "string"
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

  const refresh = async (): Promise<void> => {
    if (disposed) {
      return;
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
      const response = await fetchImpl(opts.endpoint, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      if (!isCurrentRefresh()) {
        return;
      }
      if (!response.ok) {
        setFailure("load");
        return;
      }
      const data: unknown = await response.json();
      if (!isCurrentRefresh()) {
        return;
      }
      if (!isAiSettingsSnapshot(data)) {
        setFailure("load");
        return;
      }
      latestWriteSeq = myStateSeq;
      clearError();
      setSnapshot(data);
    } catch {
      if (!isCurrentRefresh()) {
        return;
      }
      setFailure("load");
    } finally {
      if (activeGetController === controller) {
        activeGetController = undefined;
      }
      if (!disposed && myRefreshSeq === refreshSeq) {
        setLoading(false);
      }
    }
  };

  const mutate = async (method: "PUT" | "DELETE", body?: string): Promise<void> => {
    if (disposed || mutating) {
      return;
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

    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
    }

    const isCurrentMutation = (): boolean => !disposed && myMutationSeq === mutationSeq;

    try {
      const response = await fetchImpl(opts.endpoint, {
        method,
        headers,
        ...(body !== undefined ? { body } : {}),
        signal: controller.signal,
      });
      if (!isCurrentMutation()) {
        return;
      }
      if (!response.ok) {
        latestWriteSeq = ++stateSeq;
        setFailure("mutate");
        return;
      }
      const data: unknown = await response.json();
      if (!isCurrentMutation()) {
        return;
      }
      if (!isAiSettingsSnapshot(data)) {
        latestWriteSeq = ++stateSeq;
        setFailure("mutate");
        return;
      }
      latestWriteSeq = ++stateSeq;
      clearError();
      setSnapshot(data);
    } catch {
      if (!isCurrentMutation()) {
        return;
      }
      latestWriteSeq = ++stateSeq;
      setFailure("mutate");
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

  const save = (o: AiModelOverride): Promise<void> =>
    mutate("PUT", JSON.stringify({ provider: o.provider, model: o.model }));

  const reset = (): Promise<void> => mutate("DELETE");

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
  return controller;
}
