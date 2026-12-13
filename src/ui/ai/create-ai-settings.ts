import { createSignal, getOwner, onCleanup, type Accessor } from "solid-js";
import {
  chatEndpoints,
  type AiModelOverride,
  type AiSettingsClient,
  type AiSettingsSnapshot,
} from "../../chat/index.js";
import { usePelenApi } from "../api/pelen-api.js";
import { isAiSettingsSnapshot } from "./validate-snapshot.js";

/** Options for {@link createAiSettings}. */
export type CreateAiSettingsOptions =
  | {
      /** Endpoint supporting `GET`, `PUT`, and `DELETE` AI Settings Snapshot requests. */
      endpoint: string;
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
      /** Not used in client mode (`client` wins). */
      apiBase?: undefined;
    }
  | {
      /**
       * API Base whose AI Settings endpoint (`chatEndpoints(apiBase).aiSettings`) is used.
       * @default undefined — uses the nearest {@link PelenApiProvider} or `"/api"`.
       */
      apiBase?: string;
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
 * endpoint of `apiBase`, the nearest `PelenApiProvider` (Pelen API Context) or `"/api"`. Only that
 * API Base fallback resolves once at creation (the context is only readable there), so getter-backed
 * `client`/`endpoint` options (e.g. a tenant switch) take effect on the next request.
 * The controller never fetches on creation; it requests only on `refresh()`, `save()` or `reset()`.
 *
 * @param opts - {@link CreateAiSettingsOptions}; omit to use the Pelen API Context or `"/api"`.
 * @returns The reactive {@link AiSettingsController}.
 * @remarks Throws a `TypeError` when the resolved API Base contains `?` or `#`.
 * Failed requests and invalid snapshots set `error()` to `true`.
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
  // Only the API Base fallback needs the Pelen API Context, which is readable at creation only.
  // `client` and `endpoint` are read per request, as before API Base defaults existed.
  const fallbackEndpoint = chatEndpoints(opts?.apiBase ?? usePelenApi()?.apiBase).aiSettings;
  const currentClient = (): AiSettingsClient | undefined => opts?.client;
  const currentEndpoint = (): string => opts?.endpoint ?? fallbackEndpoint;
  const [snapshot, setSnapshot] = createSignal<AiSettingsSnapshot | undefined>(undefined);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal(false);
  const [errorKind, setErrorKind] = createSignal<AiSettingsErrorKind | undefined>(undefined);
  const [saving, setSaving] = createSignal(false);

  const fetchImpl: typeof fetch = opts?.fetch ?? ((input, init) => globalThis.fetch(input, init));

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
      const client = currentClient();
      if (client) {
        data = await client.get(controller.signal);
        if (!isCurrentRefresh()) {
          return false;
        }
      } else {
        const response = await fetchImpl(currentEndpoint(), {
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
      const client = currentClient();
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
        const response = await fetchImpl(currentEndpoint(), {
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
