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
  const [saving, setSaving] = createSignal(false);

  const fetchImpl = opts.fetch ?? globalThis.fetch;

  let disposed = false;
  let requestSeq = 0;
  let mutating = false;
  let activeGetController: AbortController | undefined;
  let activeMutationController: AbortController | undefined;

  const abortGet = (): void => {
    activeGetController?.abort();
    activeGetController = undefined;
  };

  const dispose = (): void => {
    disposed = true;
    requestSeq += 1;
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
    const seq = ++requestSeq;
    setLoading(true);
    setError(false);

    try {
      const response = await fetchImpl(opts.endpoint, {
        method: "GET",
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      if (disposed || seq !== requestSeq) {
        return;
      }
      if (!response.ok) {
        setError(true);
        return;
      }
      const data: unknown = await response.json();
      if (disposed || seq !== requestSeq) {
        return;
      }
      if (!isAiSettingsSnapshot(data)) {
        setError(true);
        return;
      }
      setSnapshot(data);
    } catch {
      if (disposed || seq !== requestSeq) {
        return;
      }
      setError(true);
    } finally {
      if (activeGetController === controller) {
        activeGetController = undefined;
      }
      if (!disposed && seq === requestSeq) {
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
    const controller = new AbortController();
    activeMutationController = controller;
    const seq = ++requestSeq;
    setLoading(false);
    setSaving(true);
    setError(false);

    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
    }

    try {
      const response = await fetchImpl(opts.endpoint, {
        method,
        headers,
        ...(body !== undefined ? { body } : {}),
        signal: controller.signal,
      });
      if (disposed || seq !== requestSeq) {
        return;
      }
      if (!response.ok) {
        setError(true);
        return;
      }
      const data: unknown = await response.json();
      if (disposed || seq !== requestSeq) {
        return;
      }
      if (!isAiSettingsSnapshot(data)) {
        setError(true);
        return;
      }
      setSnapshot(data);
    } catch {
      if (disposed || seq !== requestSeq) {
        return;
      }
      setError(true);
    } finally {
      if (activeMutationController === controller) {
        activeMutationController = undefined;
      }
      mutating = false;
      if (!disposed && seq === requestSeq) {
        setSaving(false);
      }
    }
  };

  const save = (o: AiModelOverride): Promise<void> =>
    mutate("PUT", JSON.stringify({ provider: o.provider, model: o.model }));

  const reset = (): Promise<void> => mutate("DELETE");

  return {
    snapshot,
    loading,
    error,
    saving,
    refresh,
    save,
    reset,
  };
}
