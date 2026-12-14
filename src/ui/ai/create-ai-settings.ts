import { createEffect, createSignal, getOwner, onCleanup, type Accessor } from "solid-js";
import {
  aiSettingsLadderEndpoints,
  chatEndpoints,
  type AiLadderClient,
  type AiModelOverride,
  type AiSettingsClient,
  type AiSettingsLadderEndpoints,
  type AiSettingsSnapshot,
} from "../../chat/index.js";
import { usePelenApi } from "../api/pelen-api.js";
import { isAiProviderModels, isAiSettingsSnapshot } from "./validate-snapshot.js";

/** Options for {@link createAiSettings}. */
export type CreateAiSettingsOptions =
  | {
      /** Endpoint supporting `GET`, `PUT`, and `DELETE` AI Settings Snapshot requests. */
      endpoint: string;
      /**
       * Endpoint overrides for Ladder Override writes and Eligible Model discovery.
       * @default undefined — derives both URLs from the AI Settings endpoint.
       */
      ladderEndpoints?: AiSettingsLadderEndpoints;
      /** Custom `fetch` implementation (defaults to `globalThis.fetch`). */
      fetch?: typeof fetch;
      /**
       * Optional AI Settings Client; takes precedence over `endpoint` when provided.
       * @default undefined — requests go to `endpoint` via `fetch`.
       */
      client?: AiSettingsClient;
      /** Not used in endpoint mode (`endpoint` wins). */
      apiBase?: undefined;
    }
  | {
      /** Client transport implementing `get`, `save`, and `reset` for AI Settings Snapshots. */
      client: AiSettingsClient;
      /**
       * Optional fallback endpoint URL (unused when `client` is provided).
       * @default undefined — every request goes through `client`.
       */
      endpoint?: string;
      /** Optional custom `fetch` implementation (unused when `client` is provided). */
      fetch?: typeof fetch;
      /** Ladder endpoint overrides are unused when requests go through the client. */
      ladderEndpoints?: undefined;
      /** Not used in client mode (`client` wins). */
      apiBase?: undefined;
    }
  | {
      /**
       * API Base whose AI Settings endpoint (`chatEndpoints(apiBase).aiSettings`) is used.
       * @default undefined — uses the nearest {@link PelenApiProvider} or `"/api"`.
       */
      apiBase?: string;
      /**
       * Endpoint overrides for Ladder Override writes and Eligible Model discovery.
       * @default undefined — derives both URLs from the API Base's AI Settings endpoint.
       */
      ladderEndpoints?: AiSettingsLadderEndpoints;
      /** Custom `fetch` implementation. @default globalThis.fetch */
      fetch?: typeof fetch;
      /** Not used in API Base mode. */
      client?: undefined;
      /** Not used in API Base mode. */
      endpoint?: undefined;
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
  /**
   * Ladder Override and Eligible Model operations when the transport supports them.
   *
   * A successful ladder save returns the accepted AI Settings Snapshot used by the controller
   * so an overlapping Model Override cannot leave an editor with a different acknowledged revision.
   */
  readonly ladder?: AiLadderClient;
  /** Applies a valid AI Settings Snapshot and supersedes older pending refreshes. */
  applySnapshot(snapshot: AiSettingsSnapshot): void;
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

/**
 * Creates a reactive controller for a Fetch-standard AI Settings endpoint (`GET` / `PUT` / `DELETE`).
 * Cleans up in-flight requests on reactive disposal and never exposes raw response text on errors.
 *
 * The target is read on every request: `opts.client`, else `opts.endpoint`, else the AI Settings
 * endpoint of `apiBase`, the nearest `PelenApiProvider` (Pelen API Context) or `"/api"`.
 * Getter-backed options are resolved per request. The Pelen API Context is resolved at creation.
 * The controller requests only when its AI Settings or Ladder operations are called.
 *
 * @param opts - {@link CreateAiSettingsOptions}; omit to use the Pelen API Context or `"/api"`.
 * @returns The reactive {@link AiSettingsController}.
 * @remarks Throws a `TypeError` when the resolved API Base contains `?` or `#`.
 * AI Settings loading and Model Override failures set `error()` to `true`.
 * Ladder operations reject on failure, with a numeric `status` on HTTP response errors.
 * A successful ladder save returns the accepted AI Settings Snapshot used by the controller
 * so an overlapping Model Override cannot leave an editor with a different acknowledged revision.
 * @example
 * ```ts
 * import { createAiSettings } from "@pelen/kit/ui";
 *
 * const settings = createAiSettings({ apiBase: "/api" }); // "/api/ai/settings"
 * void settings.refresh();
 * ```
 * @example
 * ```tsx
 * import { createAiSettings } from "@pelen/kit/ui";
 *
 * function ActiveModel() {
 *   const settings = createAiSettings({ endpoint: "https://example.com/api/ai-settings" });
 *   void settings.refresh();
 *   const effective = () => settings.snapshot()?.effective;
 *   return (
 *     <p>
 *       {effective() ? `${effective()?.provider}/${effective()?.model}` : "Loading…"}
 *       <button onClick={() => void settings.reset()} disabled={settings.saving()}>
 *         Reset to defaults
 *       </button>
 *     </p>
 *   );
 * }
 * ```
 */
export function createAiSettings(opts?: CreateAiSettingsOptions): AiSettingsController {
  const context = usePelenApi();
  const initialApiBase = opts?.apiBase ?? context?.apiBase;
  const initialApiEndpoint = chatEndpoints(initialApiBase).aiSettings;
  const currentClient = (): AiSettingsClient | undefined => opts?.client;
  const currentEndpoint = (): string => {
    if (opts?.endpoint !== undefined) return opts.endpoint;
    const apiBase = opts?.apiBase ?? context?.apiBase;
    return apiBase === initialApiBase ? initialApiEndpoint : chatEndpoints(apiBase).aiSettings;
  };
  const [snapshot, setSnapshot] = createSignal<AiSettingsSnapshot | undefined>(undefined);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal(false);
  const [errorKind, setErrorKind] = createSignal<AiSettingsErrorKind | undefined>(undefined);
  const [saving, setSaving] = createSignal(false);

  const fetchImpl: typeof fetch = opts?.fetch ?? ((input, init) => globalThis.fetch(input, init));

  let disposed = false;
  let writeSeq = 0;
  let committedWriteSeq = 0;
  let activeGetController: AbortController | undefined;
  let activeMutationController: AbortController | undefined;
  const ladderRequests = new Set<AbortController>();
  const ladderResults = new WeakSet<AiSettingsSnapshot>();

  const readTarget = () => {
    const client = currentClient();
    if (client !== undefined) {
      return {
        client,
        ladder: client.ladder,
        endpoint: undefined,
        ladderUrl: undefined,
        modelsUrl: undefined,
      };
    }
    const endpoints = opts?.ladderEndpoints;
    return {
      client,
      ladder: undefined,
      endpoint: currentEndpoint(),
      ladderUrl: endpoints?.ladder,
      modelsUrl: endpoints?.models,
    };
  };
  let activeTarget = readTarget();

  const abortGet = (): void => {
    const request = activeGetController;
    activeGetController = undefined;
    request?.abort();
  };

  const abortRequests = (): void => {
    const get = activeGetController;
    const mutation = activeMutationController;
    const ladder = [...ladderRequests];
    activeGetController = undefined;
    activeMutationController = undefined;
    ladderRequests.clear();
    get?.abort();
    mutation?.abort();
    for (const request of ladder) request.abort();
  };

  const syncTarget = (): typeof activeTarget => {
    if (disposed) return activeTarget;
    const next = readTarget();
    if (
      next.client !== activeTarget.client ||
      next.ladder !== activeTarget.ladder ||
      next.endpoint !== activeTarget.endpoint ||
      next.ladderUrl !== activeTarget.ladderUrl ||
      next.modelsUrl !== activeTarget.modelsUrl
    ) {
      activeTarget = next;
      abortRequests();
      setLoading(activeGetController !== undefined);
      setSaving(activeMutationController !== undefined);
    }
    return activeTarget;
  };

  const clearError = (): void => {
    setError(false);
    setErrorKind(undefined);
  };

  const setFailure = (kind: AiSettingsErrorKind): void => {
    setErrorKind(kind);
    setError(true);
  };

  const commitWrite = (data: AiSettingsSnapshot, seq: number): void => {
    committedWriteSeq = seq;
    clearError();
    setSnapshot(data);
  };

  const applySnapshot = (data: AiSettingsSnapshot): void => {
    if (disposed || ladderResults.has(data)) return;
    if (isAiSettingsSnapshot(data)) {
      commitWrite(data, ++writeSeq);
    } else {
      setFailure("mutate");
    }
  };

  const dispose = (): void => {
    disposed = true;
    abortRequests();
  };

  if (getOwner()) {
    onCleanup(dispose);
    createEffect(syncTarget);
  }

  const runLadder = async <T, R>(
    request: (target: typeof activeTarget, signal: AbortSignal) => Promise<T>,
    accept: (data: T) => R,
    callerSignal?: AbortSignal,
  ): Promise<R> => {
    const target = syncTarget();
    const controller = new AbortController();
    const { signal } = controller;
    const abort = () => controller.abort();
    if (disposed || callerSignal?.aborted) abort();
    signal.throwIfAborted();
    callerSignal?.addEventListener("abort", abort, { once: true });
    ladderRequests.add(controller);
    let cancel!: () => void;
    const cancelled = new Promise<never>((_, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
    });
    try {
      const data = await Promise.race([request(target, signal), cancelled]);
      syncTarget();
      signal.throwIfAborted();
      return accept(data);
    } catch (error) {
      syncTarget();
      signal.throwIfAborted();
      throw error;
    } finally {
      ladderRequests.delete(controller);
      callerSignal?.removeEventListener("abort", abort);
      signal.removeEventListener("abort", cancel);
    }
  };

  const readLadderJson = async (
    url: string,
    method: "GET" | "POST" | "PUT",
    errorMessage: string,
    signal: AbortSignal,
    body?: unknown,
  ): Promise<unknown> => {
    const response = await fetchImpl(url, {
      method,
      signal,
      ...(body === undefined
        ? { headers: { accept: "application/json" } }
        : {
            headers: { accept: "application/json", "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
    });
    if (!response.ok) throw Object.assign(new Error(errorMessage), { status: response.status });
    return response.json().catch(() => {
      throw new Error(errorMessage);
    });
  };

  const providerModels = (provider: string, refresh: boolean, callerSignal?: AbortSignal) =>
    runLadder(
      async (target, signal) => {
        if (target.ladder) {
          return refresh ? target.ladder.refreshModels(provider, signal) : target.ladder.models(provider, signal);
        }
        if (target.endpoint === undefined) throw new Error("Model discovery is unavailable.");
        const endpoint = target.modelsUrl ?? aiSettingsLadderEndpoints(target.endpoint).models;
        if (refresh) {
          return readLadderJson(endpoint, "POST", "Could not refresh provider models.", signal, { provider });
        }
        return readLadderJson(
          `${endpoint}?provider=${encodeURIComponent(provider)}`,
          "GET",
          "Could not load provider models.",
          signal,
        );
      },
      (data) => {
        if (!isAiProviderModels(data, provider)) throw new Error("Invalid provider models response.");
        return data;
      },
      callerSignal,
    );

  const ladder: AiLadderClient = {
    save(input, callerSignal) {
      let myWriteSeq = 0;
      return runLadder(
        async (target, signal) => {
          myWriteSeq = ++writeSeq;

          let data: unknown;
          if (target.ladder) {
            data = await target.ladder.save(input, signal);
          } else {
            if (target.endpoint === undefined) {
              throw new Error("Ladder editing is unavailable.");
            }
            const endpoint = target.ladderUrl ?? aiSettingsLadderEndpoints(target.endpoint).ladder;
            data = await readLadderJson(
              endpoint,
              "PUT",
              "Could not save the fallback ladder.",
              signal,
              input,
            );
          }

          syncTarget();
          signal.throwIfAborted();

          if (
            isAiSettingsSnapshot(data) &&
            myWriteSeq <= committedWriteSeq &&
            snapshot()?.ladderSettings?.revision === input.expectedRevision &&
            data.ladderSettings !== undefined &&
            data.ladderSettings.revision !== input.expectedRevision
          ) {
            const refreshed = await runRefresh();
            syncTarget();
            signal.throwIfAborted();
            if (!refreshed && snapshot()?.ladderSettings?.revision === input.expectedRevision) {
              throw new Error("Could not reconcile the saved fallback ladder.");
            }
          }

          return data;
        },
        (data) => {
          if (!isAiSettingsSnapshot(data)) {
            throw new Error("Invalid AI settings response.");
          }
          // The panel can forward this response to applySnapshot after another write has committed.
          const current = snapshot();
          const superseded = myWriteSeq <= committedWriteSeq;
          const result = { ...(superseded && current !== undefined ? current : data) };
          ladderResults.add(result);
          if (!superseded) commitWrite(result, myWriteSeq);
          return result;
        },
        callerSignal,
      );
    },
    models: (provider, signal) => providerModels(provider, false, signal),
    refreshModels: (provider, signal) => providerModels(provider, true, signal),
  };

  const runRefresh = async (): Promise<boolean> => {
    if (disposed) {
      return false;
    }
    const target = syncTarget();
    abortGet();
    const controller = new AbortController();
    activeGetController = controller;
    // A write that commits during this read makes its response stale.
    const writeAtStart = committedWriteSeq;
    setLoading(true);
    clearError();

    const isCurrentRefresh = (): boolean => {
      syncTarget();
      return activeGetController === controller && writeAtStart === committedWriteSeq;
    };

    try {
      let data: unknown;
      const { client, endpoint } = target;
      if (client) {
        data = await client.get(controller.signal);
        if (!isCurrentRefresh()) {
          return false;
        }
      } else {
        const response = await fetchImpl(endpoint, {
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
        setLoading(false);
      }
    }
  };

  type MutateAction = { kind: "save"; override: AiModelOverride } | { kind: "reset" };

  const runMutate = async (action: MutateAction): Promise<boolean> => {
    if (disposed) {
      return false;
    }
    const target = syncTarget();
    if (activeMutationController) {
      return false;
    }
    const controller = new AbortController();
    activeMutationController = controller;
    const myWriteSeq = ++writeSeq;
    abortGet();
    setLoading(false);
    setSaving(true);
    clearError();

    const isCurrentMutation = (): boolean => {
      syncTarget();
      return activeMutationController === controller && myWriteSeq > committedWriteSeq;
    };

    try {
      let data: unknown;
      const { client, endpoint } = target;
      if (client) {
        data =
          action.kind === "save"
            ? await client.save(
                { provider: action.override.provider, model: action.override.model },
                controller.signal,
              )
            : await client.reset(controller.signal);
        if (!isCurrentMutation()) {
          return false;
        }
      } else {
        const method = action.kind === "save" ? "PUT" : "DELETE";
        const body =
          action.kind === "save"
            ? JSON.stringify({ provider: action.override.provider, model: action.override.model })
            : undefined;
        const headers: Record<string, string> = { accept: "application/json" };
        if (body !== undefined) {
          headers["content-type"] = "application/json";
        }
        const response = await fetchImpl(endpoint, {
          method,
          headers,
          ...(body !== undefined ? { body } : {}),
          signal: controller.signal,
        });
        if (!isCurrentMutation()) {
          return false;
        }
        if (!response.ok) {
          setFailure("mutate");
          return false;
        }
        data = await response.json();
        if (!isCurrentMutation()) {
          return false;
        }
      }
      if (!isAiSettingsSnapshot(data)) {
        setFailure("mutate");
        return false;
      }
      commitWrite(data, myWriteSeq);
      return true;
    } catch {
      if (!isCurrentMutation()) {
        return false;
      }
      setFailure("mutate");
      return false;
    } finally {
      if (activeMutationController === controller) {
        activeMutationController = undefined;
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
    get ladder() {
      const client = currentClient();
      return client === undefined || client.ladder !== undefined ? ladder : undefined;
    },
    applySnapshot,
  };
  errorKindAccessors.set(controller, errorKind);
  internalActions.set(controller, {
    refresh: runRefresh,
    save: runSave,
    reset: runReset,
  });
  return controller;
}
