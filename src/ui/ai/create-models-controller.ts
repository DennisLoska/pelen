import { batch, createSignal, untrack } from "solid-js";
import type {
  AiCapability,
  AiModelEnabledWrite,
  AiProviderModels,
  AiRoute,
  AiSettingsSnapshot,
} from "../../chat/index.js";
import { applyModelToggles, routeKey } from "./merge-models.js";
import { isAiProviderModels } from "./validate-snapshot.js";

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
  pending(route: AiRoute): boolean;
  /** Message for the latest failed change of `provider`, if any. */
  error(provider: string): string | undefined;
}

/** Requests of one AI Capability that an {@link AiModelsController} sends. */
export interface ModelsTransport {
  readonly capability: AiCapability;
  list(provider: string, signal: AbortSignal): Promise<AiProviderModels>;
  refresh(provider: string, signal: AbortSignal): Promise<AiProviderModels>;
  /** Resolves after the accepted change became part of the snapshot. Omit when nothing can change. */
  setEnabled?(input: AiModelEnabledWrite): Promise<unknown>;
}

/** Connects the controller to the state that owns the AI Settings Snapshot. */
export interface ModelsControllerHost {
  /** Returns the current transport, resetting the controller first if the target changed. */
  transport(): ModelsTransport | undefined;
  snapshot(): AiSettingsSnapshot | undefined;
  /** Runs when no change is pending any more; `failed` reports whether any of them failed. */
  settled(failed: boolean): void;
}

export interface InternalModelsController extends AiModelsController {
  /** Applies changes that the server has not confirmed yet. */
  view(snapshot: AiSettingsSnapshot): AiSettingsSnapshot;
  reset(): void;
}

const IDLE: AiProviderDiscoveryState = Object.freeze({ loading: false, refreshing: false, failed: false });

function isConflict(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null) return false;
  const { status, data } = cause as { status?: unknown; data?: { code?: unknown } };
  return status === 409 || data?.code === "CONFLICT";
}

const errorKindAccessors = new WeakMap<
  AiModelsController,
  (provider: string) => "in_use" | "update_failed" | undefined
>();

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
  const [errors, setErrors] = createSignal<ReadonlyMap<string, "in_use" | "update_failed">>(new Map());
  const lookups = new Map<string, { refresh: boolean; request: AbortController; done: Promise<void> }>();
  let generation = 0;
  let queued = 0;
  let failed = false;
  let cached: {
    raw: AiSettingsSnapshot;
    toggles: ReadonlyMap<string, AiModelEnabledWrite>;
    value: AiSettingsSnapshot;
  } | undefined;

  const load = (provider: string, refresh: boolean): Promise<void> => {
    const transport = host.transport();
    if (transport === undefined) return Promise.resolve();
    const active = lookups.get(provider);
    if (active !== undefined && (active.refresh || !refresh)) return active.done;
    active?.request.abort();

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
        const result = await (refresh ? transport.refresh(provider, signal) : transport.list(provider, signal));
        if (!isAiProviderModels(result, transport.capability, provider)) {
          throw new Error("Invalid provider models response.");
        }
        next = { ...IDLE, result };
      } catch {
        next = { ...IDLE, result: previous, failed: true };
      }
      untrack(() => host.transport());
      // A reset or a newer lookup owns the entry now.
      if (lookups.get(provider) !== lookup) return;
      lookups.delete(provider);
      setEntries((map) => withEntry(map, provider, next));
    })();
    return lookup.done;
  };

  const controller: InternalModelsController = {
    entry: (provider) => entries().get(provider) ?? IDLE,
    ensure: (providers) => untrack(() => {
      host.transport();
      for (const provider of providers) {
        if (!entries().has(provider)) void load(provider, false);
      }
    }),
    refresh: (provider) => untrack(() => load(provider, true)),
    setEnabled: ({ provider, model, enabled }) => untrack(async () => {
      const transport = host.transport();
      if (transport?.setEnabled === undefined || host.snapshot()?.models.editable !== true) return false;
      const write = { provider, model, enabled };
      const key = routeKey(write);
      const run = generation;
      batch(() => {
        setToggles((map) => withEntry(map, key, write));
        setErrors((map) => withEntry(map, provider, undefined));
      });
      queued += 1;
      let failure: "in_use" | "update_failed" | undefined;
      try {
        await transport.setEnabled({ ...write });
      } catch (cause) {
        failure = isConflict(cause) ? "in_use" : "update_failed";
      }
      if (run !== generation) return false;
      batch(() => {
        // A newer click on the same model keeps its own optimistic state.
        setToggles((map) => (map.get(key) === write ? withEntry(map, key, undefined) : map));
        if (failure !== undefined) setErrors((map) => withEntry(map, provider, failure));
      });
      failed ||= failure !== undefined;
      queued -= 1;
      if (queued === 0) {
        const anyFailed = failed;
        failed = false;
        host.settled(anyFailed);
      }
      return failure === undefined;
    }),
    pending: (route) => toggles().has(routeKey(route)),
    error(provider) {
      const kind = errors().get(provider);
      if (kind === undefined) return undefined;
      return kind === "in_use"
        ? "This model is in use. Change the active route first."
        : "Could not update this model. Try again.";
    },
    view(raw) {
      const current = toggles();
      if (cached === undefined || cached.raw !== raw || cached.toggles !== current) {
        cached = { raw, toggles: current, value: applyModelToggles(raw, current) };
      }
      return cached.value;
    },
    reset() {
      generation += 1;
      queued = 0;
      failed = false;
      const requests = [...lookups.values()].map(({ request }) => request);
      lookups.clear();
      batch(() => {
        setEntries(new Map());
        setToggles(new Map());
        setErrors(new Map());
      });
      for (const request of requests) request.abort();
    },
  };
  errorKindAccessors.set(controller, (provider) => errors().get(provider));
  return controller;
}
