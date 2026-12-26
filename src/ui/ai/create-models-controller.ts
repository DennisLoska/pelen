import { batch, createSignal, untrack } from "solid-js";
import type {
  AiModelEnabledWrite,
  AiModelOverride,
  AiModelsClient,
  AiProviderModels,
  AiSettingsSnapshot,
} from "../../chat/index.js";
import { applyModelToggles, routeKey } from "./merge-models.js";
import { isAiProviderModels, isAiSettingsSnapshot } from "./validate-snapshot.js";

/** Discovery state of one provider in an {@link AiModelsController}. */
export interface AiProviderDiscoveryState {
  /** Latest valid discovery result. */
  result?: AiProviderModels;
  /** Whether the first lookup is in flight. */
  loading: boolean;
  /** Whether a user-requested refresh is in flight. */
  refreshing: boolean;
  /** Whether the latest lookup failed. */
  failed: boolean;
}

/** Shared reactive model discovery cache and Disabled Model changes for AI Settings components. */
export interface AiModelsController {
  /** Reads the discovery state of `provider` reactively. */
  entry(provider: string): AiProviderDiscoveryState;
  /** Loads providers that have not been requested yet, in parallel. */
  ensure(providers: readonly string[]): void;
  /** Refreshes one provider; failures are reported through {@link AiModelsController.entry}. */
  refresh(provider: string): Promise<void>;
  /** Changes one model optimistically and resolves to whether the server accepted it. */
  setEnabled(input: AiModelEnabledWrite): Promise<boolean>;
  /** Whether a change to this model is waiting for the server. */
  pending(route: AiModelOverride): boolean;
  /** Message for the latest failed change of `provider`, if any. */
  error(provider: string): string | undefined;
}

/** Connects the controller to the state that owns the AI Settings Snapshot. */
export interface ModelsControllerHost {
  /** Returns the current transport, resetting the controller first if the target changed. */
  client(): AiModelsClient | undefined;
  snapshot(): AiSettingsSnapshot | undefined;
  /** Runs before a write and returns a version passed to `commit`. */
  begin(): number;
  commit(snapshot: AiSettingsSnapshot, version: number): void;
  /** Runs when the queue is empty; `failed` reports whether any write in it failed. */
  settled(failed: boolean): void;
}

export interface InternalModelsController extends AiModelsController {
  view(snapshot: AiSettingsSnapshot): AiSettingsSnapshot;
  busy(): boolean;
  reset(): void;
}

const IDLE: AiProviderDiscoveryState = Object.freeze({ loading: false, refreshing: false, failed: false });

function isConflict(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null) return false;
  const { status, data } = cause as { status?: unknown; data?: { code?: unknown } };
  return status === 409 || data?.code === "CONFLICT";
}

function isNotFound(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null) return false;
  const { status, data } = cause as {
    status?: unknown;
    data?: { code?: unknown; httpStatus?: unknown };
  };
  return status === 404 || data?.code === "NOT_FOUND" || data?.httpStatus === 404;
}

const unsupportedAccessors = new WeakMap<AiModelsController, () => boolean>();
const errorKindAccessors = new WeakMap<
  AiModelsController,
  (provider: string) => "in_use" | "update_failed" | undefined
>();

/** @internal Reports whether the controller's models endpoint responded with 404 / NOT_FOUND. */
export function isModelsControllerUnsupported(controller: AiModelsController): boolean {
  return unsupportedAccessors.get(controller)?.() ?? false;
}

/** @internal Returns the structured error kind for a provider's latest failed model toggle. */
export function getModelsControllerErrorKind(
  controller: AiModelsController,
  provider: string,
): "in_use" | "update_failed" | undefined {
  return errorKindAccessors.get(controller)?.(provider);
}

function withEntry<V>(map: ReadonlyMap<string, V>, key: string, value: V | undefined): ReadonlyMap<string, V> {
  const next = new Map(map);
  if (value === undefined) next.delete(key);
  else next.set(key, value);
  return next;
}

export function createModelsController(host: ModelsControllerHost): InternalModelsController {
  const [entries, setEntries] = createSignal<ReadonlyMap<string, AiProviderDiscoveryState>>(new Map());
  const [toggles, setToggles] = createSignal<ReadonlyMap<string, AiModelEnabledWrite>>(new Map());
  const [errors, setErrors] = createSignal<ReadonlyMap<string, string>>(new Map());
  const [errorKinds, setErrorKinds] = createSignal<
    ReadonlyMap<string, "in_use" | "update_failed">
  >(new Map());
  // Older servers send `modelSettings` without serving the models endpoint.
  const [unsupported, setUnsupported] = createSignal(false);
  const lookups = new Map<string, { refresh: boolean; request: AbortController; done: Promise<void> }>();
  const writes = new Set<AbortController>();
  let generation = 0;
  let queue: Promise<unknown> = Promise.resolve();
  let queued = 0;
  let failed = false;
  let cached: {
    raw: AiSettingsSnapshot;
    toggles: ReadonlyMap<string, AiModelEnabledWrite>;
    value: AiSettingsSnapshot;
  } | undefined;

  const load = (provider: string, refresh: boolean): Promise<void> => {
    const client = host.client();
    if (client === undefined || untrack(unsupported)) return Promise.resolve();
    const active = lookups.get(provider);
    if (active !== undefined && (active.refresh || !refresh)) return active.done;
    active?.request.abort();

    const run = generation;
    const previous = untrack(entries).get(provider)?.result;
    const lookup = { refresh, request: new AbortController(), done: Promise.resolve() };
    lookups.set(provider, lookup);
    setEntries((map) => withEntry(map, provider, {
      result: previous, loading: !refresh, refreshing: refresh, failed: false,
    }));
    lookup.done = (async () => {
      let next: AiProviderDiscoveryState;
      try {
        const { signal } = lookup.request;
        const result = await (refresh ? client.refresh(provider, signal) : client.list(provider, signal));
        if (!isAiProviderModels(result, provider)) throw new Error("Invalid provider models response.");
        next = { ...IDLE, result };
      } catch (cause) {
        if (isNotFound(cause)) {
          host.client();
          if (run !== generation || lookups.get(provider) !== lookup) return;
          lookups.delete(provider);
          const others = [...lookups.values()].map(({ request }) => request);
          lookups.clear();
          batch(() => {
            setUnsupported(true);
            setEntries(new Map());
          });
          for (const request of others) request.abort();
          return;
        }
        next = { ...IDLE, result: previous, failed: true };
      }
      host.client();
      if (run !== generation || lookups.get(provider) !== lookup) return;
      lookups.delete(provider);
      setEntries((map) => withEntry(map, provider, next));
    })();
    return lookup.done;
  };

  const send = async (write: AiModelEnabledWrite, run: number): Promise<boolean> => {
    const key = routeKey(write);
    // A newer click on the same model keeps its own optimistic state.
    const settle = () => setToggles((map) => (map.get(key) === write ? withEntry(map, key, undefined) : map));
    const request = new AbortController();
    let ok = false;
    try {
      const client = host.client();
      if (run !== generation) return false;
      if (client === undefined) {
        settle();
        return false;
      }
      writes.add(request);
      const version = host.begin();
      try {
        const data = await client.setEnabled({ ...write }, request.signal);
        if (!isAiSettingsSnapshot(data)) throw new Error("Invalid AI settings response.");
        host.client();
        if (run !== generation) return false;
        batch(() => {
          host.commit(data, version);
          settle();
        });
        ok = true;
      } catch (cause) {
        host.client();
        if (run !== generation) return false;
        failed = true;
        batch(() => {
          settle();
          const conflict = isConflict(cause);
          setErrorKinds((map) => withEntry(map, write.provider, conflict ? "in_use" : "update_failed"));
          setErrors((map) => withEntry(map, write.provider, conflict
            ? "This model is in use. Change the active route first."
            : "Could not update this model. Try again."));
        });
      }
    } finally {
      writes.delete(request);
      if (run === generation) queued -= 1;
    }
    return ok;
  };

  const controller: InternalModelsController = {
    entry: (provider) => entries().get(provider) ?? IDLE,
    ensure: (providers) => untrack(() => {
      host.client();
      if (unsupported()) return;
      for (const provider of providers) {
        if (!entries().has(provider)) void load(provider, false);
      }
    }),
    refresh: (provider) => untrack(() => load(provider, true)),
    setEnabled: ({ provider, model, enabled }) => untrack(() => {
      if (
        host.client() === undefined ||
        unsupported() ||
        host.snapshot()?.modelSettings?.editable !== true
      ) {
        return Promise.resolve(false);
      }
      const write = { provider, model, enabled };
      const run = generation;
      batch(() => {
        setToggles((map) => withEntry(map, routeKey(write), write));
        setErrors((map) => withEntry(map, provider, undefined));
        setErrorKinds((map) => withEntry(map, provider, undefined));
      });
      queued += 1;
      const result = queue.then(() => send(write, run));
      const drain = (): void => {
        if (run === generation && queued === 0) {
          const anyFailed = failed;
          failed = false;
          host.settled(anyFailed);
        }
      };
      queue = result.then(drain, drain);
      return result;
    }),
    pending: (route) => toggles().has(routeKey(route)),
    error: (provider) => errors().get(provider),
    view(raw) {
      const current = toggles();
      if (cached === undefined || cached.raw !== raw || cached.toggles !== current) {
        cached = { raw, toggles: current, value: applyModelToggles(raw, current) };
      }
      return cached.value;
    },
    busy: () => queued > 0,
    reset() {
      generation += 1;
      queued = 0;
      failed = false;
      queue = Promise.resolve();
      const requests = [...[...lookups.values()].map(({ request }) => request), ...writes];
      lookups.clear();
      writes.clear();
      batch(() => {
        setUnsupported(false);
        setEntries(new Map());
        setToggles(new Map());
        setErrors(new Map());
        setErrorKinds(new Map());
      });
      for (const request of requests) request.abort();
    },
  };
  unsupportedAccessors.set(controller, unsupported);
  errorKindAccessors.set(controller, (provider) => errorKinds().get(provider));
  return controller;
}
