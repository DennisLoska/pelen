import {
  batch,
  createEffect,
  createMemo,
  createRoot,
  createSignal,
  getOwner,
  onCleanup,
  untrack,
  type Accessor,
} from "solid-js";
import {
  chatEndpoints,
  type AiCapability,
  type AiModelEnabledWrite,
  type AiSettingsClient,
  type AiSettingsSnapshot,
} from "../../chat/index.js";
import { usePelenApi } from "../api/pelen-api.js";
import {
  createCapabilitySettings,
  ladderFailure,
  type AiCapabilityController,
  type InternalCapabilityController,
} from "./create-capability-settings.js";
import { applyModelToggles, routeKey } from "./merge-models.js";
import { httpSettingsClient } from "./settings-client.js";
import { isAiProviderModels, isAiSettingsSnapshot } from "./validate-snapshot.js";

/** Options for {@link createAiSettings}. */
export type CreateAiSettingsOptions =
  | {
      /** AI Settings endpoint URL; the ladder and model URLs derive from it. */
      endpoint: string;
      /** Custom `fetch` implementation. @default globalThis.fetch */
      fetch?: typeof fetch;
      /** Not used in endpoint mode. */
      client?: undefined;
      /** Not used in endpoint mode. */
      apiBase?: undefined;
    }
  | {
      /**
       * API Base whose AI Settings endpoint (`chatEndpoints(apiBase).aiSettings`) is used.
       * @default undefined
       * Uses the nearest {@link PelenApiProvider} or `"/api"`.
       */
      apiBase?: string;
      /** Custom `fetch` implementation. @default globalThis.fetch */
      fetch?: typeof fetch;
      /** Not used in API Base mode. */
      client?: undefined;
      /** Not used in API Base mode. */
      endpoint?: undefined;
    }
  | {
      /** Custom AI Settings transport, such as the tRPC client. */
      client: AiSettingsClient;
      /** Not used in client mode. */
      endpoint?: undefined;
      /** Not used in client mode. */
      apiBase?: undefined;
      /** Not used in client mode. */
      fetch?: undefined;
    };

/**
 * Result of {@link AiSettingsController.setModelEnabled}: `"in_use"` means that an active ladder contains the
 * model, `"aborted"` that the target changed or the settings were disposed before the change was done.
 */
export type AiModelEnabledResult = "saved" | "in_use" | "unavailable" | "aborted";

/** Reactive AI Settings returned by {@link createAiSettings}, shared by every block that shows them. */
export interface AiSettingsController {
  /** Latest sanitized AI Settings Snapshot, or `undefined` before the first load. */
  snapshot: Accessor<AiSettingsSnapshot | undefined>;
  /** `true` while {@link AiSettingsController.refresh} is in flight. */
  loading: Accessor<boolean>;
  /** `true` when the latest refresh failed or returned an invalid payload. */
  error: Accessor<boolean>;
  /** Fetches the latest AI Settings Snapshot; a failure sets `error`. */
  refresh(): Promise<void>;
  /** Display name of a provider, or its ID when the server sent no label. */
  providerName(id: string): string;
  /** Settings and ladder draft of one AI Capability. Every call returns the same object. */
  capability(capability: AiCapability): AiCapabilityController;
  /** Enables or disables one model. `snapshot` shows the change before the server confirms it. */
  setModelEnabled(input: AiModelEnabledWrite): Promise<AiModelEnabledResult>;
}

/** Everything that belongs to one client or endpoint; a new target starts with a new session. */
interface Session {
  readonly target: AiSettingsClient | string;
  readonly client: AiSettingsClient;
  readonly abort: AbortController;
  /** Settles after every write that was requested so far. */
  writes: Promise<unknown>;
}

/**
 * Creates a reactive controller for the AI Settings of a Pelen Server.
 *
 * The target is read on every request: `client`, else `endpoint`, else the AI Settings endpoint of
 * `apiBase`, the nearest `PelenApiProvider` (Pelen API Context) or `"/api"`. When a getter-backed
 * target changes, the controller aborts its requests and drops its snapshot.
 *
 * Writes are sent one at a time, in call order, and each response becomes the snapshot. A refresh that
 * began before such a response is dropped.
 *
 * @param opts - {@link CreateAiSettingsOptions}; omit to use the Pelen API Context or `"/api"`.
 * @returns The reactive {@link AiSettingsController}.
 * @remarks Throws a `TypeError` when the resolved API Base contains `?` or `#`. The controller
 * requests nothing until one of its operations is called or a block shows it, and it aborts on
 * reactive disposal. Errors never contain response text.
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
 * function TextModel() {
 *   const settings = createAiSettings();
 *   void settings.refresh();
 *   const text = settings.capability("chat");
 *   return (
 *     <p>
 *       {text.state()?.effective?.model ?? "No active model"}
 *       <button disabled={text.saving()} onClick={() => void text.reset()}>Reset to defaults</button>
 *     </p>
 *   );
 * }
 * ```
 */
export function createAiSettings(opts?: CreateAiSettingsOptions): AiSettingsController {
  const context = usePelenApi();
  const fetchImpl: typeof fetch = opts?.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const [snapshot, setSnapshot] = createSignal<AiSettingsSnapshot>();
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal(false);
  const reactiveOwner = getOwner();
  let disposed = false;
  let activeGet: AbortController | undefined;

  const readTarget = (): AiSettingsClient | string =>
    opts?.client ?? opts?.endpoint ?? chatEndpoints(opts?.apiBase ?? context?.apiBase).aiSettings;
  const open = (target: AiSettingsClient | string): Session => ({
    target,
    client: typeof target === "string" ? httpSettingsClient(target, fetchImpl) : target,
    abort: new AbortController(),
    writes: Promise.resolve(),
  });
  let session = open(readTarget());

  const capabilities = new Map<AiCapability, InternalCapabilityController>();
  const disposals: (() => void)[] = [];
  const [toggles, setToggles] = createSignal<ReadonlyMap<string, AiModelEnabledWrite>>(new Map());
  let pendingToggles = 0;
  let toggleFailed = false;

  const dropGet = (): void => {
    const request = activeGet;
    activeGet = undefined;
    setLoading(false);
    request?.abort();
  };
  /** Stops and forgets everything that belongs to `previous`. */
  const close = (previous: Session): void => {
    batch(() => {
      dropGet();
      setToggles(new Map());
      for (const entry of capabilities.values()) entry.clear();
    });
    pendingToggles = 0;
    toggleFailed = false;
    previous.abort.abort();
  };
  /** Returns the current session, after a reset if the target changed. */
  const current = (): Session => {
    if (disposed) return session;
    const target = readTarget();
    if (target !== session.target) {
      const previous = session;
      session = open(target);
      batch(() => {
        setError(false);
        setSnapshot(undefined);
        close(previous);
      });
    }
    return session;
  };
  const ensureActive = (owner: Session): void => {
    if (disposed || untrack(current) !== owner) {
      throw new DOMException("The AI settings target changed.", "AbortError");
    }
  };

  const commit = (data: unknown, onCommit?: (snapshot: AiSettingsSnapshot) => void): AiSettingsSnapshot => {
    if (!isAiSettingsSnapshot(data)) throw new Error("Invalid AI settings response.");
    batch(() => {
      dropGet();
      setError(false);
      setSnapshot(data);
      onCommit?.(data);
      for (const entry of capabilities.values()) entry.reconcile(data);
    });
    return data;
  };

  const write = (
    send: (client: AiSettingsClient, signal: AbortSignal) => Promise<AiSettingsSnapshot>,
    onCommit?: (snapshot: AiSettingsSnapshot) => void,
  ): Promise<AiSettingsSnapshot> => {
    const owner = untrack(current);
    const result = owner.writes.then(async () => {
      ensureActive(owner);
      const data = await send(owner.client, owner.abort.signal);
      ensureActive(owner);
      return commit(data, onCommit);
    });
    owner.writes = result.catch(() => undefined);
    return result;
  };

  const refresh = async (): Promise<void> => {
    if (disposed) return;
    const owner = untrack(current);
    dropGet();
    const request = new AbortController();
    activeGet = request;
    setLoading(true);
    setError(false);
    const isCurrent = (): boolean => untrack(current) === owner && activeGet === request;
    try {
      const data = await owner.client.get(request.signal);
      if (isCurrent()) commit(data);
    } catch {
      if (isCurrent()) {
        dropGet();
        setError(true);
      }
    }
  };

  const view = createRoot((dispose) => {
    disposals.push(dispose);
    return createMemo(() => {
      const raw = snapshot();
      return raw && applyModelToggles(raw, toggles());
    });
  }, reactiveOwner);
  const providerName = (id: string): string =>
    view()?.providers.find((provider) => provider.id === id)?.label ?? id;

  const setModelEnabled: AiSettingsController["setModelEnabled"] = async ({ provider, model, enabled }) => {
    const owner = untrack(current);
    if (disposed || untrack(snapshot)?.models.editable !== true) return "unavailable";
    const input = { provider, model, enabled };
    const key = routeKey(input);
    setToggles((map) => new Map(map).set(key, input));
    pendingToggles += 1;
    let result: AiModelEnabledResult = "saved";
    try {
      await write((client, signal) => client.setModelEnabled({ ...input }, signal));
    } catch (cause) {
      result = ladderFailure(cause) === "conflict" ? "in_use" : "unavailable";
    }
    if (disposed || owner !== session) return "aborted";
    // A newer click on the same model keeps its own optimistic state.
    setToggles((map) => {
      if (map.get(key) !== input) return map;
      const next = new Map(map);
      next.delete(key);
      return next;
    });
    toggleFailed ||= result !== "saved";
    pendingToggles -= 1;
    if (pendingToggles === 0 && toggleFailed) {
      toggleFailed = false;
      void refresh();
    }
    return result;
  };

  const capability = (id: AiCapability): AiCapabilityController => {
    const known = capabilities.get(id);
    if (known !== undefined) return known;
    // Belongs to this controller, not to the block that asks first, so the draft outlives the block.
    const created = createRoot((dispose) => {
      disposals.push(dispose);
      return createCapabilitySettings(id, {
        sync: () => void current(),
        snapshot: view,
        providerName,
        refresh,
        write,
        async models(query, signal) {
          const owner = untrack(current);
          ensureActive(owner);
          const data = await owner.client.models(query, signal);
          ensureActive(owner);
          if (!isAiProviderModels(data, query.capability, query.provider)) {
            throw new Error("Invalid provider models response.");
          }
          return data;
        },
      });
    }, reactiveOwner);
    capabilities.set(id, created);
    return created;
  };

  if (reactiveOwner) {
    onCleanup(() => {
      disposed = true;
      close(session);
      for (const dispose of disposals) dispose();
    });
    createEffect(() => void current());
  }

  return { snapshot: view, loading, error, refresh, providerName, capability, setModelEnabled };
}
