import { MIXED_SPACE_HINT } from "../../ai/capabilities.js";
import { PelenError } from "../../ai/errors.js";
import type {
  CapabilityModel,
  RouterCapabilitySettings,
  RouterCapabilityStatus,
  RouterTranscriptionStatus,
} from "../../ai/types.js";
import type {
  AiCapabilityLadderWrite,
  AiCapabilityModel,
  AiCapabilityModelOption,
  AiCapabilityModels,
  AiCapabilityState,
  AiLadderCapability,
  AiLadderRouteStatus,
  AiLadderState,
  AiModelOverride,
  AiSettingsSnapshot,
} from "../protocol.js";
import {
  AiSettingsError,
  cloneOverride,
  hasOnlyFields,
  includesRoute,
  invalidRequest,
  isLadderId,
  ladderConflict,
  ladderUnavailable,
  modelLabel,
  parseLadderWrite,
  readStoredLadder,
  requireKnown,
  SERVICE_ERROR_MESSAGES,
  type ModelVerdict,
} from "./ai-settings-shared.js";
import type { AiLadderStore, AiLadderWriteResult, StoredAiLadder } from "./ladder-store.js";

type MaybePromise<T> = T | Promise<T>;

/**
 * Ladder Stores that make Capability Ladders editable, one per AI Capability.
 *
 * Each capability needs its own store instance, because a store holds one ladder per principal.
 *
 * @typeParam Ctx - Request context identifying the principal.
 */
export interface AiCapabilityLadderStores<Ctx = undefined> {
  /** Store for the embedding ladder. */
  embedding?: AiLadderStore<Ctx>;
  /** Store for the image generation ladder. */
  image?: AiLadderStore<Ctx>;
  /** Store for the speech-to-text ladder, used when no Voice Override is set. */
  transcription?: AiLadderStore<Ctx>;
}

/**
 * Principal-scoped Capability Ladder operations for the AI Settings Service.
 *
 * @typeParam Ctx - Request context identifying the principal.
 */
export interface AiCapabilitiesService<Ctx = undefined> {
  /**
   * Saves or clears one Capability Ladder at the expected revision and returns the committed snapshot.
   * @throws {@link AiSettingsError} Rejects with `code` `"conflict"` for a stale revision, `"model_disabled"` or `"unknown_model"` for a step that cannot be selected, `"invalid_request"` for a malformed ladder, mixed Embedding Spaces or a capability without a store (`status` 404), or `"unavailable"` when the store or provider check fails.
   */
  save(ctx: Ctx, input: AiCapabilityLadderWrite, signal?: AbortSignal): Promise<AiSettingsSnapshot>;
  /** Lists the models of one Provider for a capability, plus any saved step that is still valid. */
  models(
    ctx: Ctx,
    capability: AiLadderCapability,
    provider: string,
    options?: {
      /** Whether to request a refresh of the Provider's model inventory. */
      refresh?: boolean;
      /** Signal that cancels the caller's discovery lookup. */
      signal?: AbortSignal;
    },
  ): Promise<AiCapabilityModels>;
  /**
   * Resolves the saved ladder to pass as `routes`, or `undefined` to use the deployment ladder when
   * nothing valid is saved. For embedding, compare `EmbeddingResult.space` with the space of your index.
   * @throws {@link AiSettingsError} Rejects with `code` `"unavailable"` when the store cannot be read.
   */
  resolveRoutes(ctx: Ctx, capability: AiLadderCapability): Promise<readonly AiModelOverride[] | undefined>;
}

/** What one snapshot knows about a capability. A missing part could not be read. */
interface LoadedCapability {
  /** Status of the embedding or image capability; transcription reports its own. */
  status?: RouterCapabilityStatus;
  stored?: StoredAiLadder;
}

/** Loaded parts of every capability that has a store. */
export type LoadedCapabilities = Partial<Record<AiLadderCapability, LoadedCapability>>;

/** Ladders already read from their stores. */
export type KnownLadders = Partial<Record<AiLadderCapability, StoredAiLadder>>;

/** What is known about the speech-to-text ladder when its store is configured. */
export interface SavedTranscription {
  /** Steps in use, or `undefined` when the store could not be read. */
  routes?: readonly AiModelOverride[];
  ladder?: AiLadderState;
}

interface CapabilityLadderDeps<Ctx> {
  readonly settings: RouterCapabilitySettings;
  readonly stores: AiCapabilityLadderStores<Ctx>;
  readonly onError: ((error: unknown, ctx: Ctx, capability: AiLadderCapability) => void) | undefined;
}

const CAPABILITIES: readonly AiLadderCapability[] = ["embedding", "image", "transcription"];

/** @internal Checks that a value names a capability with its own Ladder Store. */
export function isLadderCapability(value: unknown): value is AiLadderCapability {
  return CAPABILITIES.includes(value as AiLadderCapability);
}

/** @internal Validates and copies a Capability Ladder write payload. */
export function parseCapabilityLadderWrite(value: unknown): AiCapabilityLadderWrite | null {
  if (!hasOnlyFields(value, "capability", "expectedRevision", "routes") || !isLadderCapability(value.capability)) {
    return null;
  }
  const { capability, expectedRevision, routes } = value;
  const write = parseLadderWrite({ expectedRevision, routes });
  return write === null ? null : { capability, ...write };
}

/** Rejects missing Router support and a store that would hold the ladders of two capabilities. */
export function assertCapabilityStores<Ctx>(
  settings: RouterCapabilitySettings | undefined,
  hasTranscription: boolean,
  stores: AiCapabilityLadderStores<Ctx>,
  chatStore: AiLadderStore<Ctx> | undefined,
): asserts settings is RouterCapabilitySettings {
  if (settings === undefined || (stores.transcription !== undefined && !hasTranscription)) {
    throw new TypeError("Capability Ladder Stores require a Router with capability settings.");
  }
  const used = [chatStore, stores.embedding, stores.image, stores.transcription].filter((store) => store !== undefined);
  if (new Set(used).size !== used.length) {
    throw new TypeError("Each AI Capability needs its own Ladder Store instance.");
  }
}

function toCapabilityModel(entry: CapabilityModel): AiCapabilityModelOption {
  const label = modelLabel(entry.label);
  return {
    provider: entry.provider,
    model: entry.id,
    ...(label !== undefined ? { label } : {}),
    capabilities: [],
    ...(entry.description !== undefined ? { description: entry.description } : {}),
    ...(entry.default === true ? { default: true } : {}),
    source: entry.source,
    ...(entry.loaded !== undefined ? { loaded: entry.loaded } : {}),
    ...(entry.dimensions !== undefined ? { dimensions: entry.dimensions } : {}),
    ...(entry.space !== undefined ? { space: entry.space } : {}),
  };
}

/**
 * Replaces steps without usable IDs by an empty ladder, which is invalid but keeps its revision, so
 * a client can still reset it. Stores return data that nothing has checked yet.
 */
function withUsableSteps(stored: StoredAiLadder): StoredAiLadder {
  const routes: unknown = stored.routes;
  const usable = routes === null || (Array.isArray(routes) && routes.every((route: Partial<AiModelOverride> | null) =>
    isLadderId(route?.provider) && isLadderId(route?.model)));
  return usable ? stored : { revision: stored.revision, routes: [] };
}

async function readCapabilityLadder<Ctx>(store: AiLadderStore<Ctx>, ctx: Ctx): Promise<StoredAiLadder> {
  return withUsableSteps(await readStoredLadder(store, ctx));
}

function notConfigured(): AiSettingsError {
  return new AiSettingsError("invalid_request", SERVICE_ERROR_MESSAGES.capabilityNotFound, 404);
}

/**
 * Reads, validates and describes the Capability Ladders of a principal. A capability that cannot be
 * read degrades alone.
 */
export function createCapabilityLadders<Ctx>({ settings, stores, onError }: CapabilityLadderDeps<Ctx>) {
  const configured = CAPABILITIES.filter((capability) => stores[capability] !== undefined);

  function report(error: unknown, ctx: Ctx, capability: AiLadderCapability): void {
    try {
      void Promise.resolve(onError?.(error, ctx, capability)).catch(() => {});
    } catch {
      // Logging errors must never break the snapshot.
    }
  }

  /** Copies the saved ladder when current deployment policy still accepts it. */
  function validRoutes(
    capability: AiLadderCapability,
    routes: StoredAiLadder["routes"],
  ): readonly AiModelOverride[] | undefined {
    if (routes === null) return undefined;
    try {
      settings[capability].validateRoutes(routes);
    } catch (error) {
      if (!(error instanceof PelenError)) throw error;
      return undefined;
    }
    return routes.map(cloneOverride);
  }

  /** `known` holds ladders that the caller has already read. */
  async function load(ctx: Ctx, signal?: AbortSignal, known: KnownLadders = {}): Promise<LoadedCapabilities> {
    const loaded = await Promise.all(configured.map(async (capability) => {
      const attempt = async <T>(read: () => MaybePromise<T>): Promise<T | undefined> => {
        try {
          return await read();
        } catch (error) {
          signal?.throwIfAborted();
          report(error, ctx, capability);
          return undefined;
        }
      };
      const [status, stored] = await Promise.all([
        capability === "transcription"
          ? undefined
          : attempt(() => settings[capability].status(signal === undefined ? undefined : { signal })),
        known[capability] ?? attempt(async (): Promise<StoredAiLadder> => {
          const stored = await stores[capability]!.read(ctx);
          if (typeof stored.revision !== "string") throw new TypeError("Malformed Ladder revision.");
          const { revision, routes } = withUsableSteps(stored);
          if (routes !== stored.routes) report(new TypeError("Malformed saved Ladder."), ctx, capability);
          return { revision, routes: routes === null ? null : routes.map(cloneOverride) };
        }),
      ]);
      return [capability, { status, stored }] as const;
    }));
    return Object.fromEntries(loaded);
  }

  /** Steps in use, or `undefined` when they cannot be known. */
  function activeRoutes(
    capability: AiLadderCapability,
    stored: StoredAiLadder | undefined,
    deployment: readonly AiModelOverride[] | undefined,
  ): readonly AiModelOverride[] | undefined {
    return stored === undefined ? undefined : validRoutes(capability, stored.routes) ?? deployment;
  }

  function ladderState(
    capability: AiLadderCapability,
    stored: StoredAiLadder,
    deployment: readonly AiModelOverride[],
  ): AiLadderState {
    const saved = validRoutes(capability, stored.routes);
    return {
      revision: stored.revision,
      deployment: deployment.map(cloneOverride),
      saved: saved ?? stored.routes,
      invalid: stored.routes !== null && saved === undefined,
    };
  }

  function providerLoaded(
    providerId: string,
    active: readonly AiModelOverride[],
    catalog: readonly AiCapabilityModel[],
  ): boolean | undefined {
    const models = catalog.filter((entry) => entry.provider === providerId);
    if (!models.some((entry) => entry.loaded !== undefined)) return undefined;
    const steps = active.filter((route) => route.provider === providerId);
    if (steps.length > 0) {
      const known = steps.map((step) => models.find((entry) => entry.model === step.model)?.loaded);
      if (known.some((loaded) => loaded === true)) return true;
      if (known.every((loaded) => loaded === false)) return false;
      return undefined;
    }
    return models.some((entry) => entry.loaded === true);
  }

  function state(
    capability: "embedding" | "image",
    { status, stored }: LoadedCapability,
    isConfigured: (provider: string) => boolean,
    disabled: readonly AiModelOverride[],
  ): AiCapabilityState {
    // Without a status, no step can be reported as ready.
    const active = status === undefined ? [] : activeRoutes(capability, stored, status.routes) ?? [];
    const catalog: AiCapabilityModel[] = (status?.catalog ?? [])
      .filter((entry) => isLadderId(entry.id))
      .map(toCapabilityModel)
      .filter((entry) => !includesRoute(disabled, entry) || includesRoute(active, entry));
    const providers = (status?.providers ?? []).map((entry) => {
      const loaded = providerLoaded(entry.provider, active, catalog);
      return {
        id: entry.provider,
        kind: entry.kind,
        state: entry.state,
        ...(entry.cooldownUntil !== undefined ? { cooldownUntil: entry.cooldownUntil } : {}),
        ...(entry.defaultModel !== undefined ? { defaultModel: entry.defaultModel } : {}),
        ...(loaded !== undefined ? { loaded } : {}),
      };
    });
    const routes = active.map((route): AiLadderRouteStatus => {
      const provider = providers.find((entry) => entry.id === route.provider);
      const model = catalog.find((entry) => entry.provider === route.provider && entry.model === route.model);
      return {
        ...cloneOverride(route),
        // A provider without any listed model is absent from the status but can still serve a saved step.
        state: provider?.state ?? (isConfigured(route.provider) ? "ready" : "unconfigured"),
        ...(provider?.cooldownUntil !== undefined ? { cooldownUntil: provider.cooldownUntil } : {}),
        ...(model?.loaded !== undefined ? { loaded: model.loaded } : {}),
      };
    });
    const effective = routes.find((route) => route.state === "ready" && route.loaded !== false);
    const ladder = status !== undefined && stored !== undefined
      ? ladderState(capability, stored, status.routes)
      : undefined;
    return {
      editable: ladder !== undefined,
      effective: effective === undefined ? null : cloneOverride(effective),
      ...(effective !== undefined ? { effectiveStatus: { state: effective.state } } : {}),
      override: null,
      providers,
      catalog,
      routes,
      ...(ladder !== undefined ? { ladder } : {}),
    };
  }

  return {
    load,

    /** Builds the `capabilities` part of a snapshot, or `undefined` without an embedding or image store. */
    states(
      loaded: LoadedCapabilities,
      isConfigured: (provider: string) => boolean,
      disabled: readonly AiModelOverride[],
    ): AiSettingsSnapshot["capabilities"] {
      const states: NonNullable<AiSettingsSnapshot["capabilities"]> = {};
      for (const capability of ["embedding", "image"] as const) {
        const entry = loaded[capability];
        if (entry !== undefined) states[capability] = state(capability, entry, isConfigured, disabled);
      }
      return Object.keys(states).length > 0 ? states : undefined;
    },

    /** Describes the speech-to-text ladder, or `undefined` when it has no store. */
    transcription(
      loaded: LoadedCapabilities,
      deployment: readonly AiModelOverride[],
    ): SavedTranscription | undefined {
      const entry = loaded.transcription;
      if (entry === undefined) return undefined;
      if (entry.stored === undefined) return {};
      return {
        routes: activeRoutes("transcription", entry.stored, deployment),
        ladder: ladderState("transcription", entry.stored, deployment),
      };
    },

    /** Whether a configured Capability Ladder uses the Route. Fails when a ladder cannot be read. */
    uses(
      loaded: LoadedCapabilities,
      transcription: RouterTranscriptionStatus | undefined,
      route: AiModelOverride,
    ): boolean {
      return configured.some((capability) => {
        const entry = loaded[capability];
        const status = capability === "transcription" ? transcription : entry?.status;
        const active = activeRoutes(capability, entry?.stored, status?.routes);
        if (active === undefined) throw ladderUnavailable(undefined);
        if (includesRoute(active, route)) return true;
        // Gemini accepts `models/<id>` and `<id>` for the same model. Without a status, the kind is unknown.
        const kind = status?.providers.find((provider) => provider.provider === route.provider)?.kind;
        if (kind !== undefined && kind !== "gemini") return false;
        const bare = route.model.replace(/^models\//, "");
        return includesRoute(active, { ...route, model: bare }) ||
          includesRoute(active, { ...route, model: `models/${bare}` });
      });
    },

    /** Creates the public operations on top of the service's snapshot plumbing. */
    service<Inputs extends { capabilities: LoadedCapabilities; disabled: readonly AiModelOverride[] }>(host: {
      load(ctx: Ctx, signal: AbortSignal | undefined, known: KnownLadders): Promise<Inputs>;
      transcriptionRoutes(inputs: Inputs): readonly AiModelOverride[];
      snapshot(inputs: Inputs): Promise<AiSettingsSnapshot>;
      readDisabled(ctx: Ctx): Promise<readonly AiModelOverride[]>;
    }): AiCapabilitiesService<Ctx> {
      /** Looks a new step up in its provider's inventory. Disabled Models are checked by the caller. */
      async function verify(
        capability: AiLadderCapability,
        route: AiModelOverride,
        signal: AbortSignal | undefined,
      ): Promise<ModelVerdict> {
        const { models, issues } = await settings[capability].listProviderModels(route.provider, { signal });
        // A cancelled lookup resolves to a Catalog fallback with a "timeout" issue.
        signal?.throwIfAborted();
        if (models.some((entry) => entry.id === route.model)) return "ok";
        return issues.some((issue) => issue === "rate_limited" || issue === "timeout" || issue === "unavailable")
          ? "unverified"
          : "unknown";
      }

      return {
        async save(ctx, input, signal) {
          const write = parseCapabilityLadderWrite(input);
          if (write === null) throw invalidRequest();
          const { capability, ...ladder } = write;
          const store = stores[capability];
          if (store === undefined) throw notConfigured();

          const current = await readCapabilityLadder(store, ctx);
          if (current.revision !== ladder.expectedRevision) throw ladderConflict();
          signal?.throwIfAborted();
          if (ladder.routes !== null) {
            try {
              settings[capability].validateRoutes(ladder.routes);
            } catch (error) {
              if (!(error instanceof PelenError)) throw error;
              throw error.hint === MIXED_SPACE_HINT
                ? new AiSettingsError("invalid_request", SERVICE_ERROR_MESSAGES.mixedSpaces)
                : invalidRequest();
            }
          }

          const inputs = await host.load(ctx, signal, { [capability]: current });
          if (ladder.routes !== null) {
            const deployment = capability === "transcription"
              ? host.transcriptionRoutes(inputs)
              : inputs.capabilities[capability]?.status?.routes ?? [];
            const saved = current.routes ?? [];
            const retained = [...saved, ...(validRoutes(capability, current.routes) === undefined ? deployment : [])];
            await Promise.all(ladder.routes.map(async (route) => {
              if (includesRoute(retained, route)) return;
              if (includesRoute(inputs.disabled, route)) return requireKnown("disabled");
              if (includesRoute(deployment, route)) return;
              requireKnown(await verify(capability, route, signal));
            }));
          }

          signal?.throwIfAborted();
          let committed: AiLadderWriteResult;
          try {
            committed = await store.compareAndSet(ctx, ladder);
          } catch (error) {
            throw ladderUnavailable(error);
          }
          if (!committed.ok) throw ladderConflict();
          return host.snapshot({
            ...inputs,
            capabilities: {
              ...inputs.capabilities,
              [capability]: { ...inputs.capabilities[capability], stored: committed.value },
            },
          });
        },

        async models(ctx, capability, provider, options) {
          if (!isLadderCapability(capability) || !isLadderId(provider)) throw invalidRequest();
          const store = stores[capability];
          if (store === undefined) throw notConfigured();
          let discovery;
          try {
            discovery = await settings[capability].listProviderModels(provider, {
              refresh: options?.refresh,
              signal: options?.signal,
            });
          } catch (error) {
            options?.signal?.throwIfAborted();
            if (
              error instanceof PelenError &&
              (error.code === "invalid_request" || error.code === "unsupported_capability")
            ) throw invalidRequest();
            throw error;
          }
          options?.signal?.throwIfAborted();
          const [stored, disabled] = await Promise.all([readCapabilityLadder(store, ctx), host.readDisabled(ctx)]);
          const saved = (stored.routes ?? []).filter((route) => route.provider === provider);
          const models = discovery.models
            .filter((entry) => isLadderId(entry.id))
            .map(toCapabilityModel)
            .filter((entry) => !includesRoute(disabled, entry) || includesRoute(saved, entry));
          for (const route of saved) {
            if (!includesRoute(models, route) && validRoutes(capability, [route]) !== undefined) {
              models.push({ ...cloneOverride(route), capabilities: [], source: "saved" });
            }
          }
          return { capability, provider, models, issues: [...discovery.issues], checkedAt: discovery.checkedAt };
        },

        async resolveRoutes(ctx, capability) {
          const store = stores[capability];
          return store === undefined
            ? undefined
            : validRoutes(capability, (await readCapabilityLadder(store, ctx)).routes);
        },
      };
    },
  };
}
