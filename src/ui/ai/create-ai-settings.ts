import { createEffect, createSignal, getOwner, onCleanup, type Accessor } from "solid-js";
import {
  aiSettingsCapabilitiesEndpoint,
  aiSettingsLadderEndpoints,
  aiSettingsModelsEndpoint,
  aiSettingsVoiceEndpoint,
  chatEndpoints,
  type AiCapabilitiesClient,
  type AiCapabilityLadderWrite,
  type AiCapabilityModels,
  type AiLadderCapability,
  type AiLadderClient,
  type AiModelOverride,
  type AiModelsClient,
  type AiProviderModels,
  type AiSettingsClient,
  type AiSettingsLadderEndpoints,
  type AiSettingsSnapshot,
  type AiVoiceOverride,
  type AiVoiceSettingsClient,
} from "../../chat/index.js";
import { usePelenApi } from "../api/pelen-api.js";
import { httpCapabilitiesClient, requestSettingsJson } from "./capabilities-client.js";
import { createModelsController, type AiModelsController } from "./create-models-controller.js";
import { isAiCapabilityModels, isAiProviderModels, isAiSettingsSnapshot } from "./validate-snapshot.js";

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
      /**
       * Endpoint override for model discovery and Disabled Model changes.
       * @default undefined
       * Derives the URL from the AI Settings endpoint.
       */
      modelsEndpoint?: string;
      /**
       * Endpoint override for server-side voice transcription override writes (`PUT`/`DELETE`).
       * @default undefined
       * Derives the URL from the AI Settings endpoint.
       */
      voiceEndpoint?: string;
      /**
       * Endpoint override for the embedding, image and transcription ladders (`GET`/`PUT`/`POST`).
       * @default undefined
       * Derives the URL from the AI Settings endpoint.
       */
      capabilitiesEndpoint?: string;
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
      /** Not used when requests go through the client. */
      modelsEndpoint?: undefined;
      /** Not used when requests go through the client. */
      voiceEndpoint?: undefined;
      /** Not used when requests go through the client. */
      capabilitiesEndpoint?: undefined;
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
      /**
       * Endpoint override for model discovery and Disabled Model changes.
       * @default undefined
       * Derives the URL from the AI Settings endpoint.
       */
      modelsEndpoint?: string;
      /**
       * Endpoint override for server-side voice transcription override writes (`PUT`/`DELETE`).
       * @default undefined
       * Derives the URL from the AI Settings endpoint.
       */
      voiceEndpoint?: string;
      /**
       * Endpoint override for the embedding, image and transcription ladders (`GET`/`PUT`/`POST`).
       * @default undefined
       * Derives the URL from the AI Settings endpoint.
       */
      capabilitiesEndpoint?: string;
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
  /**
   * Shared model discovery and Disabled Model changes when the transport supports them.
   * Use it only when the snapshot contains `modelSettings`.
   */
  readonly models?: AiModelsController;
  /**
   * Server-side voice transcription override writes (`PUT`/`DELETE .../voice`) when supported by
   * the transport.
   */
  readonly voice?: AiVoiceSettingsClient;
  /**
   * Capability Ladder writes and model discovery for embedding, image and transcription
   * (`.../capabilities`) when supported by the transport.
   *
   * A save that overlaps another write changes only the state of its own AI Capability. The
   * controller then reads the snapshot once more after all writes have finished.
   */
  readonly capabilities?: AiCapabilitiesClient;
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

/** Takes only the state of one AI Capability from `data`. */
function withCapabilityFrom(
  current: AiSettingsSnapshot,
  data: AiSettingsSnapshot,
  capability: AiLadderCapability,
): AiSettingsSnapshot {
  if (capability !== "transcription") {
    return {
      ...current,
      capabilities: { ...current.capabilities, [capability]: data.capabilities?.[capability] },
    };
  }
  const { voiceSettings } = current;
  const next = data.voiceSettings;
  if (voiceSettings === undefined || next === undefined) return { ...current, voiceSettings: next };
  return {
    ...current,
    voiceSettings: {
      ...voiceSettings,
      routes: next.routes,
      ladderRoutes: next.ladderRoutes,
      ladderSettings: next.ladderSettings,
      // Without a Voice Override, the ladder decides which route is effective.
      ...(voiceSettings.override === null && next.override === null
        ? { effective: next.effective, effectiveStatus: next.effectiveStatus }
        : {}),
    },
  };
}

/**
 * Creates a reactive controller for a Fetch-standard AI Settings endpoint (`GET` / `PUT` / `DELETE`).
 * Cleans up in-flight requests on reactive disposal and never exposes raw response text on errors.
 *
 * The target is read on every request: `opts.client`, else `opts.endpoint`, else the AI Settings
 * endpoint of `apiBase`, the nearest `PelenApiProvider` (Pelen API Context) or `"/api"`.
 * Getter-backed options are resolved per request. The Pelen API Context is resolved at creation.
 * The controller requests only when its AI Settings, Ladder or model operations are called. After a
 * Disabled Model change fails or overlaps another write, it reads the snapshot once more.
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
  let snapshotVersion = 0;
  let activeGetController: AbortController | undefined;
  let activeMutationController: AbortController | undefined;
  let activeMutationSupersededRevisions: Set<string> | undefined;
  const ladderRequests = new Set<AbortController>();
  const ladderResults = new WeakSet<AiSettingsSnapshot>();

  const readTarget = () => {
    const client = currentClient();
    if (client !== undefined) {
      return {
        client,
        ladder: client.ladder,
        models: client.models,
        voice: client.voice,
        capabilities: client.capabilities,
        endpoint: undefined,
        ladderUrl: undefined,
        modelsUrl: undefined,
        providerModelsUrl: undefined,
        voiceUrl: undefined,
        capabilitiesUrl: undefined,
      };
    }
    const endpoints = opts?.ladderEndpoints;
    return {
      client,
      ladder: undefined,
      models: undefined,
      voice: undefined,
      capabilities: undefined,
      endpoint: currentEndpoint(),
      ladderUrl: endpoints?.ladder,
      modelsUrl: endpoints?.models,
      providerModelsUrl: opts?.modelsEndpoint,
      voiceUrl: opts?.voiceEndpoint,
      capabilitiesUrl: opts?.capabilitiesEndpoint,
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
    activeMutationSupersededRevisions = undefined;
    ladderRequests.clear();
    get?.abort();
    mutation?.abort();
    for (const request of ladder) request.abort();
  };

  const recordSupersededLadderRevision = (
    expectedRevision: string,
    committed: AiSettingsSnapshot,
  ): void => {
    if (
      committed.ladderSettings !== undefined &&
      committed.ladderSettings.revision !== expectedRevision
    ) {
      activeMutationSupersededRevisions?.add(expectedRevision);
    }
  };

  const syncTarget = (): typeof activeTarget => {
    if (disposed) return activeTarget;
    const next = readTarget();
    if (
      next.client !== activeTarget.client ||
      next.ladder !== activeTarget.ladder ||
      next.models !== activeTarget.models ||
      next.voice !== activeTarget.voice ||
      next.capabilities !== activeTarget.capabilities ||
      next.endpoint !== activeTarget.endpoint ||
      next.ladderUrl !== activeTarget.ladderUrl ||
      next.modelsUrl !== activeTarget.modelsUrl ||
      next.providerModelsUrl !== activeTarget.providerModelsUrl ||
      next.voiceUrl !== activeTarget.voiceUrl ||
      next.capabilitiesUrl !== activeTarget.capabilitiesUrl
    ) {
      activeTarget = next;
      abortRequests();
      models.reset();
      reconcileNeeded = false;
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
    snapshotVersion += 1;
    clearError();
    setSnapshot(data);
  };

  const commitReconciled = (data: AiSettingsSnapshot): void => {
    snapshotVersion += 1;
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
    models.reset();
  };

  if (getOwner()) {
    onCleanup(dispose);
    createEffect(syncTarget);
  }

  const withLadderAbort = <R>(
    run: (
      target: typeof activeTarget,
      signal: AbortSignal,
      detach: () => void,
    ) => Promise<R>,
    callerSignal?: AbortSignal,
  ): Promise<R> => {
    let target: typeof activeTarget;
    let controller: AbortController;
    let signal: AbortSignal;
    let abort: () => void;
    try {
      target = syncTarget();
      controller = new AbortController();
      ({ signal } = controller);
      abort = () => controller.abort();
      if (disposed || callerSignal?.aborted) abort();
      signal.throwIfAborted();
    } catch (error) {
      return Promise.reject(error);
    }
    callerSignal?.addEventListener("abort", abort, { once: true });
    ladderRequests.add(controller);

    return new Promise<R>((resolve, reject) => {
      let settled = false;
      let detached = false;
      const detach = (): void => {
        if (detached) return;
        detached = true;
        ladderRequests.delete(controller);
        callerSignal?.removeEventListener("abort", abort);
        signal.removeEventListener("abort", onAbort);
      };
      const resolveOnce = (value: R): void => {
        if (settled) return;
        settled = true;
        detach();
        resolve(value);
      };
      const rejectOnce = (error: unknown): void => {
        if (settled) return;
        settled = true;
        detach();
        reject(error);
      };
      const onAbort = (): void => rejectOnce(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });

      let pending: Promise<R>;
      try {
        pending = Promise.resolve(run(target, signal, detach));
      } catch (error) {
        rejectOnce(error);
        return;
      }

      pending.then(
        (value) => {
          if (settled) return;
          try {
            if (!detached) {
              syncTarget();
              if (signal.aborted) {
                rejectOnce(signal.reason);
                return;
              }
            }
            resolveOnce(value);
          } catch (syncError) {
            rejectOnce(syncError);
          }
        },
        (error) => {
          if (settled) return;
          try {
            if (!detached) {
              syncTarget();
              if (signal.aborted) {
                rejectOnce(signal.reason);
                return;
              }
            }
            rejectOnce(error);
          } catch (syncError) {
            rejectOnce(syncError);
          }
        },
      );
    });
  };

  const readLadderJson = (
    url: string,
    method: "GET" | "POST" | "PUT" | "DELETE",
    errorMessage: string,
    signal: AbortSignal | undefined,
    body?: unknown,
  ): Promise<unknown> => requestSettingsJson(fetchImpl, url, method, errorMessage, signal, body);

  const providerModels = (provider: string, refresh: boolean, callerSignal?: AbortSignal) =>
    withLadderAbort(async (target, signal) => {
      let data: unknown;
      if (target.ladder) {
        data = refresh
          ? await target.ladder.refreshModels(provider, signal)
          : await target.ladder.models(provider, signal);
      } else {
        if (target.endpoint === undefined) throw new Error("Model discovery is unavailable.");
        const endpoint = target.modelsUrl ?? aiSettingsLadderEndpoints(target.endpoint).models;
        data = refresh
          ? await readLadderJson(endpoint, "POST", "Could not refresh provider models.", signal, {
              provider,
            })
          : await readLadderJson(
              `${endpoint}?provider=${encodeURIComponent(provider)}`,
              "GET",
              "Could not load provider models.",
              signal,
            );
      }
      syncTarget();
      signal.throwIfAborted();
      if (!isAiProviderModels(data, provider)) throw new Error("Invalid provider models response.");
      return data;
    }, callerSignal);

  const readSettingsSnapshot = async (
    target: typeof activeTarget,
    signal: AbortSignal,
  ): Promise<AiSettingsSnapshot> => {
    let data: unknown;
    if (target.client) {
      data = await target.client.get(signal);
    } else {
      const response = await fetchImpl(target.endpoint, {
        method: "GET",
        headers: { accept: "application/json" },
        signal,
      });
      if (!response.ok) {
        throw new Error("Could not reconcile the saved fallback ladder.");
      }
      data = await response.json();
    }
    if (!isAiSettingsSnapshot(data)) {
      throw new Error("Could not reconcile the saved fallback ladder.");
    }
    return data;
  };

  let ladderWrites = 0;
  let voiceWrites = 0;
  let capabilityWrites = 0;
  /** Last write that had started when a save of the capability was committed. */
  const capabilityCommits = new Map<AiLadderCapability, number>();
  /** Latest committed save of the capability itself. */
  const capabilitySaves = new Map<AiLadderCapability, number>();
  let reconcileNeeded = false;

  const providerModelsUrl = (): string =>
    activeTarget.providerModelsUrl ?? aiSettingsModelsEndpoint(activeTarget.endpoint ?? "");
  // The models controller validates every response.
  const httpModels: AiModelsClient = {
    list: async (provider, signal) =>
      (await readLadderJson(
        `${providerModelsUrl()}?provider=${encodeURIComponent(provider)}`,
        "GET",
        "Could not load provider models.",
        signal,
      )) as AiProviderModels,
    refresh: async (provider, signal) =>
      (await readLadderJson(
        providerModelsUrl(),
        "POST",
        "Could not refresh provider models.",
        signal,
        { provider },
      )) as AiProviderModels,
    setEnabled: async (input, signal) =>
      (await readLadderJson(
        providerModelsUrl(),
        "PUT",
        "Could not update the model.",
        signal,
        input,
      )) as AiSettingsSnapshot,
  };

  /**
   * The response of write `seq` may predate capability saves that were committed while it was running.
   * Keeps their state, so that nothing jumps back until the final read.
   */
  const withNewerCapabilities = (data: AiSettingsSnapshot, seq: number): AiSettingsSnapshot => {
    const current = snapshot();
    if (current === undefined) return data;
    let merged = data;
    for (const [capability, committedAt] of capabilityCommits) {
      if (committedAt >= seq) merged = withCapabilityFrom(merged, current, capability);
    }
    return merged;
  };

  /** Reads the snapshot once, after every overlapping write has finished. */
  const settleReconcile = (): void => {
    if (
      disposed ||
      !reconcileNeeded ||
      ladderWrites > 0 ||
      voiceWrites > 0 ||
      capabilityWrites > 0 ||
      activeMutationController ||
      models.busy()
    ) {
      return;
    }
    const target = syncTarget();
    if (disposed || !reconcileNeeded) return;
    reconcileNeeded = false;
    abortGet();
    // This read replaces any pending refresh, which no longer clears its own loading state.
    setLoading(false);
    const request = new AbortController();
    activeGetController = request;
    const version = snapshotVersion;
    void readSettingsSnapshot(target, request.signal)
      .then((data) => {
        syncTarget();
        if (activeGetController === request && version === snapshotVersion) commitReconciled(data);
      })
      .catch(() => {
        // The last confirmed snapshot stays visible.
      })
      .finally(() => {
        if (activeGetController === request) activeGetController = undefined;
      });
  };

  const models = createModelsController({
    client() {
      const target = syncTarget();
      if (disposed) return undefined;
      return target.client === undefined ? httpModels : target.models;
    },
    snapshot,
    begin() {
      abortGet();
      setLoading(false);
      return snapshotVersion;
    },
    commit(data, version) {
      const current = snapshot();
      if (
        current === undefined ||
        (version === snapshotVersion &&
          !activeMutationController &&
          ladderWrites === 0 &&
          voiceWrites === 0 &&
          capabilityWrites === 0)
      ) {
        commitReconciled(data);
        return;
      }
      // Another write overlapped, so take only the model state from this response.
      reconcileNeeded = true;
      commitReconciled({
        ...current,
        catalog: data.catalog,
        quickPicks: data.quickPicks,
        modelSettings: data.modelSettings,
      });
    },
    settled(failed) {
      reconcileNeeded ||= failed;
      settleReconcile();
    },
  });

  const ladder: AiLadderClient = {
    save(input, callerSignal): Promise<AiSettingsSnapshot> {
      const pending = withLadderAbort(async (target, signal, detach): Promise<AiSettingsSnapshot> => {
        const myWriteSeq = ++writeSeq;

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

        if (!isAiSettingsSnapshot(data)) {
          throw new Error("Invalid AI settings response.");
        }

        if (myWriteSeq > committedWriteSeq) {
          // The panel can forward this response to applySnapshot after another write has committed.
          const result = { ...withNewerCapabilities(data, myWriteSeq) };
          ladderResults.add(result);
          detach();
          recordSupersededLadderRevision(input.expectedRevision, result);
          commitWrite(result, myWriteSeq);
          return result;
        }

        while (
          snapshot()?.ladderSettings?.revision === input.expectedRevision &&
          data.ladderSettings !== undefined &&
          data.ladderSettings.revision !== input.expectedRevision
        ) {
          const writeAtReconcileStart = committedWriteSeq;
          // Saves that start from now on, or still run, may be missing in the response.
          const seqAtReconcileStart = writeSeq;
          const versionAtReconcileStart = snapshotVersion;
          let reconciled: AiSettingsSnapshot;
          try {
            reconciled = await readSettingsSnapshot(target, signal);
          } catch {
            syncTarget();
            signal.throwIfAborted();
            if (snapshot()?.ladderSettings?.revision === input.expectedRevision) {
              throw new Error("Could not reconcile the saved fallback ladder.");
            }
            break;
          }

          syncTarget();
          signal.throwIfAborted();

          if (
            writeAtReconcileStart === committedWriteSeq &&
            (versionAtReconcileStart === snapshotVersion ||
              snapshot()?.ladderSettings?.revision === input.expectedRevision)
          ) {
            if (reconciled.ladderSettings?.revision === input.expectedRevision) {
              throw new Error("Could not reconcile the saved fallback ladder.");
            }
            const result = { ...withNewerCapabilities(reconciled, seqAtReconcileStart) };
            ladderResults.add(result);
            detach();
            recordSupersededLadderRevision(input.expectedRevision, result);
            commitReconciled(result);
            return result;
          }
        }

        const current = snapshot();
        const result = { ...(current !== undefined ? current : data) };
        ladderResults.add(result);
        detach();
        return result;
      }, callerSignal);
      ladderWrites += 1;
      const settled = (): void => {
        ladderWrites -= 1;
        settleReconcile();
      };
      pending.then(settled, settled);
      return pending;
    },
    models: (provider, signal) => providerModels(provider, false, signal),
    refreshModels: (provider, signal) => providerModels(provider, true, signal),
  };

  const runVoiceMutation = (
    method: "PUT" | "DELETE",
    override: AiVoiceOverride | undefined,
    callerSignal?: AbortSignal,
  ): Promise<AiSettingsSnapshot> => {
    const pending = withLadderAbort(async (target, signal, detach): Promise<AiSettingsSnapshot> => {
      const myWriteSeq = ++writeSeq;
      let data: unknown;
      if (target.client) {
        if (!target.voice) {
          throw new Error("Voice settings editing is unavailable.");
        }
        data =
          method === "PUT"
            ? await target.voice.save(override!, signal)
            : await target.voice.reset(signal);
      } else {
        if (target.endpoint === undefined) {
          throw new Error("Voice settings editing is unavailable.");
        }
        const endpoint = target.voiceUrl ?? aiSettingsVoiceEndpoint(target.endpoint);
        data = await readLadderJson(
          endpoint,
          method,
          "Could not update voice settings.",
          signal,
          method === "PUT" ? override : undefined,
        );
      }

      syncTarget();
      signal.throwIfAborted();
      if (!isAiSettingsSnapshot(data)) {
        throw new Error("Invalid AI settings response.");
      }
      if (myWriteSeq > committedWriteSeq) {
        // Clone and register so panel onVoiceSettingsSaved -> applySnapshot skips double-commit.
        const result = { ...withNewerCapabilities(data, myWriteSeq) };
        ladderResults.add(result);
        detach();
        commitWrite(result, myWriteSeq);
        return result;
      }

      // Another write committed after this voice mutation began; reconcile once active writes settle.
      reconcileNeeded = true;
      const current = snapshot();
      const result = { ...(current !== undefined ? current : data) };
      ladderResults.add(result);
      detach();
      return result;
    }, callerSignal);
    voiceWrites += 1;
    const settled = (): void => {
      voiceWrites -= 1;
      settleReconcile();
    };
    pending.then(settled, settled);
    return pending;
  };

  const voice: AiVoiceSettingsClient = {
    save: (override, signal) => runVoiceMutation("PUT", override, signal),
    reset: (signal) => runVoiceMutation("DELETE", undefined, signal),
  };

  const httpCapabilities = httpCapabilitiesClient(
    () => activeTarget.capabilitiesUrl ?? aiSettingsCapabilitiesEndpoint(activeTarget.endpoint ?? ""),
    fetchImpl,
  );
  const capabilitiesOf = (target: typeof activeTarget): AiCapabilitiesClient => {
    const client = target.client === undefined ? httpCapabilities : target.capabilities;
    if (client === undefined) throw new Error("Capability settings are unavailable.");
    return client;
  };

  const capabilityModels = (
    capability: AiLadderCapability,
    provider: string,
    refresh: boolean,
    callerSignal?: AbortSignal,
  ): Promise<AiCapabilityModels> =>
    withLadderAbort(async (target, signal) => {
      const client = capabilitiesOf(target);
      const data = refresh
        ? await client.refreshModels(capability, provider, signal)
        : await client.models(capability, provider, signal);
      if (!isAiCapabilityModels(data, capability, provider)) {
        throw new Error("Invalid provider models response.");
      }
      return data;
    }, callerSignal);

  const saveCapability = (
    input: AiCapabilityLadderWrite,
    callerSignal?: AbortSignal,
  ): Promise<AiSettingsSnapshot> => {
    const pending = withLadderAbort(async (target, signal, detach): Promise<AiSettingsSnapshot> => {
      const myWriteSeq = ++writeSeq;
      const versionAtStart = snapshotVersion;
      const data = await capabilitiesOf(target).save(input, signal);
      syncTarget();
      signal.throwIfAborted();
      if (!isAiSettingsSnapshot(data)) {
        throw new Error("Invalid AI settings response.");
      }
      const current = snapshot();
      const overlapped =
        versionAtStart !== snapshotVersion ||
        activeMutationController !== undefined ||
        ladderWrites > 0 ||
        voiceWrites > 0 ||
        capabilityWrites > 1 ||
        models.busy();
      // Clone and register so onSaved -> applySnapshot skips the double commit.
      // A newer save of the same capability may have been committed while this one was running.
      const newestSave = capabilitySaves.get(input.capability) ?? 0;
      const superseded = newestSave > myWriteSeq;
      const result =
        !overlapped || current === undefined
          ? { ...data }
          : superseded
            ? { ...current }
            : withCapabilityFrom(current, data, input.capability);
      ladderResults.add(result);
      detach();
      capabilityCommits.set(input.capability, writeSeq);
      capabilitySaves.set(input.capability, Math.max(newestSave, myWriteSeq));
      if (overlapped) {
        // Either response may predate the other write, so read the final state once both are done.
        reconcileNeeded = true;
        commitReconciled(result);
      } else {
        commitWrite(result, myWriteSeq);
      }
      return result;
    }, callerSignal);
    capabilityWrites += 1;
    const settled = (): void => {
      capabilityWrites -= 1;
      settleReconcile();
    };
    pending.then(settled, settled);
    return pending;
  };

  const capabilities: AiCapabilitiesClient = {
    save: saveCapability,
    models: (capability, provider, signal) => capabilityModels(capability, provider, false, signal),
    refreshModels: (capability, provider, signal) => capabilityModels(capability, provider, true, signal),
  };

  const runRefresh = async (): Promise<boolean> => {
    if (disposed) {
      return false;
    }
    const target = syncTarget();
    abortGet();
    const controller = new AbortController();
    activeGetController = controller;
    // A write or reconciliation that commits during this read makes its response stale.
    const writeAtStart = committedWriteSeq;
    const versionAtStart = snapshotVersion;
    setLoading(true);
    clearError();

    const isCurrentRefresh = (): boolean => {
      syncTarget();
      return (
        activeGetController === controller &&
        writeAtStart === committedWriteSeq &&
        versionAtStart === snapshotVersion
      );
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
      snapshotVersion += 1;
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
    const supersededLadderRevisions = new Set<string>();
    activeMutationController = controller;
    activeMutationSupersededRevisions = supersededLadderRevisions;
    const myWriteSeq = ++writeSeq;
    abortGet();
    setLoading(false);
    setSaving(true);
    clearError();

    const isCurrentMutation = (): boolean => {
      syncTarget();
      return activeMutationController === controller && myWriteSeq > committedWriteSeq;
    };

    const isStaleLadderRevision = (candidate: AiSettingsSnapshot): boolean =>
      candidate.ladderSettings !== undefined &&
      supersededLadderRevisions.has(candidate.ladderSettings.revision) &&
      snapshot()?.ladderSettings?.revision !== candidate.ladderSettings.revision;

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
      let resolved: AiSettingsSnapshot = data;
      if (isStaleLadderRevision(resolved)) {
        for (;;) {
          const supersededCount = supersededLadderRevisions.size;
          const reconciled = await readSettingsSnapshot(target, controller.signal);
          if (!isCurrentMutation()) {
            return false;
          }
          if (reconciled.ladderSettings !== undefined && !isStaleLadderRevision(reconciled)) {
            resolved = reconciled;
            break;
          }
          if (supersededCount === supersededLadderRevisions.size) {
            setFailure("mutate");
            return false;
          }
        }
      }
      commitWrite(withNewerCapabilities(resolved, myWriteSeq), myWriteSeq);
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
        activeMutationSupersededRevisions = undefined;
        setSaving(false);
        settleReconcile();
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
    snapshot: () => {
      const raw = snapshot();
      return raw === undefined ? undefined : models.view(raw);
    },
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
    get models() {
      const client = currentClient();
      return client === undefined || client.models !== undefined ? models : undefined;
    },
    get voice() {
      const client = currentClient();
      return client === undefined || client.voice !== undefined ? voice : undefined;
    },
    get capabilities() {
      const client = currentClient();
      return client === undefined || client.capabilities !== undefined ? capabilities : undefined;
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
