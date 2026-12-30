import {
  capabilityScope,
  resolveCapabilityCatalog,
  supportsCapability,
  unsupportedCapabilityError,
  validateCapabilityRoutes,
  type LadderCapability,
} from "./capabilities.js";
import type { NormalizedRouterConfig } from "./config.js";
import type {
  ProviderCapabilityDiscovery,
  ProviderDiscoveryController,
  ProviderTranscriptionDiscovery,
} from "./discovery.js";
import { PelenError } from "./errors.js";
import type { RuntimeProvider } from "./providers/index.js";
import { cancellable, checkDeadline, requestDeadline } from "./router/deadline.js";
import {
  buildTranscriptionStatus,
  resolveProviderTranscriptionCatalog,
  supportsTranscription,
  unsupportedTranscriptionHint,
  validateTranscriptionRoutes,
} from "./transcription.js";
import type { TranscriptionModelDefinition } from "./transcription-models.js";
import type {
  CapabilityModel,
  CapabilityProviderStatus,
  CapabilitySettings,
  CooldownStore,
  ProviderId,
  RouterCapabilitySettings,
} from "./types.js";

interface CapabilityContext {
  readonly runtimes: readonly RuntimeProvider[];
  readonly config: NormalizedRouterConfig;
  readonly cooldowns: CooldownStore;
  readonly discovery: ProviderDiscoveryController;
}

function ladderSettings(capability: LadderCapability, context: CapabilityContext): CapabilitySettings {
  const { runtimes, config, cooldowns, discovery } = context;
  const ladder = config[capability];
  const providerOf = (id: ProviderId) => config.providers.find((provider) => provider.id === id);

  return {
    async status(options = {}) {
      const deadline = requestDeadline(options.timeoutMs ?? ladder.timeoutMs ?? config.timeoutMs, options.signal);
      try {
        checkDeadline(deadline, options.signal);
        const active = (await cancellable(() => cooldowns.list(), deadline.signal))
          .filter((entry) => entry.until > config.clock.now());
        const entries = await Promise.all(runtimes.map(async (runtime) => {
          const provider = providerOf(runtime.id)!;
          if (!supportsCapability(capability, provider)) return undefined;
          const configured = await cancellable(() => runtime.isConfigured(), deadline.signal);
          let discovered: ProviderCapabilityDiscovery | undefined;
          try {
            // Also runs without a credential, so that a removed key evicts its cached inventory.
            discovered = await cancellable(
              () => discovery.listProviderCapabilityModels(capability, provider.id, {
                signal: deadline.signal,
                ...(options.refresh === true ? { refresh: true } : {}),
              }),
              deadline.signal,
            );
          } catch {
            // One slow provider must not fail the whole status; a caller abort is rethrown below.
          }
          if (discovered === undefined || (discovered.source === "catalog" && discovered.issues.includes("timeout"))) {
            discovered = discovery.getCachedCapabilityModels(capability, provider.id) ?? discovered;
          }
          const catalog = resolveCapabilityCatalog(ladder, provider, discovered);
          if (catalog.length === 0) return undefined;

          // A live listing can lack the known default; never name a default that cannot be selected.
          const defaultModel = catalog.find((model) => model.default === true)?.id;
          const steps = ladder.routes.filter((route) => route.provider === provider.id);
          const models = steps.length > 0 ? steps.map((route) => route.model) : [defaultModel ?? catalog[0]!.id];
          // The provider is cooling down only when every one of its steps is; report the first to recover.
          const until = Math.min(...models.map((model) => {
            const key = capabilityScope(capability, provider, { provider: provider.id, model });
            return Math.max(0, ...active.filter((entry) => entry.key === key).map((entry) => entry.until));
          }));
          const status: CapabilityProviderStatus = {
            provider: provider.id,
            kind: provider.kind,
            configured,
            state: !configured ? "unconfigured" : until > 0 ? "cooldown" : "ready",
            ...(configured && until > 0 ? { cooldownUntil: new Date(until).toISOString() } : {}),
            ...(defaultModel !== undefined ? { defaultModel } : {}),
          };
          return { status, catalog };
        }));
        if (options.signal?.aborted) checkDeadline(deadline, options.signal);
        const supported = entries.filter((entry) => entry !== undefined);
        return {
          capability,
          providers: supported.map((entry) => entry.status),
          catalog: supported.flatMap((entry) => entry.catalog),
          routes: ladder.routes.map((route) => ({ ...route })),
        };
      } catch (error) {
        checkDeadline(deadline, options.signal);
        throw error;
      } finally {
        deadline.dispose();
      }
    },
    validateRoutes(routes) {
      validateCapabilityRoutes(ladder, config.providers, routes);
    },
    async listProviderModels(id, options) {
      const provider = providerOf(id);
      if (provider === undefined) throw new PelenError("invalid_request");
      if (!supportsCapability(capability, provider)) {
        throw unsupportedCapabilityError(capability);
      }
      const discovered = await discovery.listProviderCapabilityModels(capability, id, options);
      return {
        provider: id,
        models: resolveCapabilityCatalog(ladder, provider, discovered),
        issues: discovered.issues,
        checkedAt: discovered.checkedAt,
      };
    },
  };
}

/** Presents the existing transcription ladder through the shared facade shape. */
function transcriptionCapability(context: CapabilityContext): CapabilitySettings {
  const { runtimes, config, cooldowns, discovery } = context;
  return {
    async status(options) {
      // Labels come from the listings the status was built on, not from a second look at the cache.
      const used = new Map<ProviderId, ProviderTranscriptionDiscovery>();
      const status = await buildTranscriptionStatus(runtimes, config, cooldowns, config.clock, options, {
        async listProviderTranscriptionModels(id, listOptions) {
          const listing = await discovery.listProviderTranscriptionModels(id, listOptions);
          // A listing that times out late must not replace the cached one that status() fell back to.
          if (!used.has(id)) used.set(id, listing);
          return listing;
        },
        getCachedTranscriptionModels(id) {
          const listing = discovery.getCachedTranscriptionModels(id);
          if (listing !== undefined) used.set(id, listing);
          return listing;
        },
      });
      const describe = (entry: TranscriptionModelDefinition): CapabilityModel => ({
        ...entry,
        source: used.get(entry.provider)?.models.find((model) => model.id === entry.id)?.source ?? "catalog",
      });
      return {
        capability: "transcription",
        providers: status.providers,
        catalog: status.catalog.map(describe),
        routes: status.routes,
      };
    },
    validateRoutes(routes) {
      validateTranscriptionRoutes(config, routes);
    },
    async listProviderModels(id, options) {
      const provider = config.providers.find((entry) => entry.id === id);
      if (provider === undefined) throw new PelenError("invalid_request");
      if (!supportsTranscription(provider)) {
        throw new PelenError("unsupported_capability", { hint: unsupportedTranscriptionHint(provider) });
      }
      const discovered = await discovery.listProviderTranscriptionModels(id, options);
      // Like the other capabilities, list any provider that `validateRoutes` accepts, on the ladder or not.
      const listed = { ...config.transcription, restrictedProviders: new Set([id]) };
      const sources = new Map(discovered.models.map((model) => [model.id, model.source]));
      return {
        provider: id,
        models: resolveProviderTranscriptionCatalog(provider, listed, discovered)
          .map((entry) => ({ ...entry, source: sources.get(entry.id) ?? "catalog" })),
        issues: discovered.issues,
        checkedAt: discovered.checkedAt,
      };
    },
  };
}

export function createCapabilitySettings(context: CapabilityContext): RouterCapabilitySettings {
  return {
    embedding: ladderSettings("embedding", context),
    image: ladderSettings("image", context),
    transcription: transcriptionCapability(context),
  };
}
