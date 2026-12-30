import { isRouteId, routeKey } from "./config.js";
import type { NormalizedProviderConfig } from "./config.js";
import type { ProviderCapabilityDiscovery } from "./discovery.js";
import { KNOWN_EMBEDDING_MODELS } from "./embedding-models.js";
import { PelenError } from "./errors.js";
import { KNOWN_IMAGE_MODELS } from "./image-models.js";
import { normalizeGeminiModelId } from "./transports/google-gemini-content.js";
import type {
  AiCapability,
  CapabilityModel,
  EmbeddingConfig,
  EmbeddingModelDefinition,
  ImageConfig,
  ProviderConfig,
  ProviderId,
  Route,
} from "./types.js";

/** Capabilities whose ladder this module normalizes; chat and transcription keep their own modules. */
export type LadderCapability = Extract<AiCapability, "embedding" | "image">;

/** Superset of the embedding and image definitions, so both share one code path. */
type ModelEntry = EmbeddingModelDefinition;

const KNOWN: Readonly<Record<LadderCapability, Readonly<Partial<Record<ProviderConfig["kind"], readonly ModelEntry[]>>>>> = {
  embedding: {
    openai: KNOWN_EMBEDDING_MODELS.openai,
    gemini: KNOWN_EMBEDDING_MODELS.gemini,
    "opencode-go": KNOWN_EMBEDDING_MODELS["opencode-go"],
  },
  image: { openai: KNOWN_IMAGE_MODELS.openai, gemini: KNOWN_IMAGE_MODELS.gemini },
};

const UNSUPPORTED_HINTS: Readonly<Record<LadderCapability, string>> = {
  embedding:
    "This provider does not support text embeddings. Use OpenAI, Google Gemini, OpenCode Go, an OpenAI-compatible provider, or a custom transport with embed().",
  image:
    "This provider does not support image generation. Use OpenAI, Google Gemini, an OpenAI-compatible provider, or a custom transport.",
};

export const MIXED_SPACE_HINT =
  "All embedding routes must share one Embedding Space. Use the same model on every step, or declare the same `space` and `dimensions` in embedding.models for identical model weights.";

export const INVALID_GEMINI_ID_HINT = "A Gemini model ID must look like \"<id>\" or \"models/<id>\".";

export interface NormalizedCapabilityConfig {
  readonly capability: LadderCapability;
  /** Deployment ladder; empty when nothing is configured and no registered provider has a known model. */
  readonly routes: readonly Route[];
  readonly explicitModels: ReadonlyMap<ProviderId, readonly ModelEntry[]>;
  readonly timeoutMs?: number;
}

export function supportsCapability(capability: LadderCapability, provider: ProviderConfig): boolean {
  switch (provider.kind) {
    case "openai":
    case "gemini":
    case "openai-compatible":
      return true;
    case "opencode-go":
      return capability === "embedding";
    case "custom":
      return capability === "image" || typeof provider.transport.embed === "function";
    case "anthropic":
      return false;
  }
}

export function unsupportedCapabilityError(capability: LadderCapability, route?: Route): PelenError {
  return new PelenError("unsupported_capability", {
    ...(route !== undefined ? { route } : {}),
    hint: UNSUPPORTED_HINTS[capability],
  });
}

/** Cooldown key of a route: an explicit `quotaScope` wins, otherwise the capability gets its own scope. */
export function capabilityScope(
  capability: LadderCapability,
  provider: Pick<ProviderConfig, "quotaScope">,
  route: Route,
): string {
  return provider.quotaScope?.(route) ?? `${route.provider}:${capability}`;
}

/** Whether `key` is a default non-chat scope of `provider`, which must not count as a chat Cooldown. */
export function isCapabilityScope(provider: ProviderId, key: string): boolean {
  return key === `${provider}:embedding` || key === `${provider}:image`;
}

/** Gemini accepts `models/<id>` and `<id>` for the same model; every other ID is compared verbatim. */
function canonicalId(provider: NormalizedProviderConfig, model: string): string {
  if (provider.kind !== "gemini") return model;
  try {
    return normalizeGeminiModelId(model);
  } catch {
    return model;
  }
}

/** Whether a Transport of `provider` accepts the model ID; only Gemini puts it into the request path. */
export function isUsableModelId(provider: NormalizedProviderConfig, model: string): boolean {
  if (provider.kind !== "gemini") return true;
  try {
    normalizeGeminiModelId(model);
    return true;
  } catch {
    return false;
  }
}

function knownEntries(capability: LadderCapability, provider: NormalizedProviderConfig): readonly ModelEntry[] {
  return (KNOWN[capability][provider.kind] ?? []).map((entry) => ({ ...entry, provider: provider.id }));
}

/** Finds a model's metadata; an explicit entry overrides the known one field by field. */
function findEntry(
  config: NormalizedCapabilityConfig,
  provider: NormalizedProviderConfig,
  model: string,
): ModelEntry | undefined {
  const id = canonicalId(provider, model);
  const matches = (entry: ModelEntry): boolean => canonicalId(provider, entry.id) === id;
  const known = knownEntries(config.capability, provider).find(matches);
  const explicit = config.explicitModels.get(provider.id)?.find(matches);
  return explicit !== undefined ? { ...known, ...explicit } : known;
}

export function defaultCapabilityModel(
  config: NormalizedCapabilityConfig,
  provider: NormalizedProviderConfig,
): string | undefined {
  if (!supportsCapability(config.capability, provider)) return undefined;
  const explicit = config.explicitModels.get(provider.id) ?? [];
  return (
    explicit.find((entry) => entry.default === true)?.id ??
    config.routes.find((route) => route.provider === provider.id)?.model ??
    knownEntries(config.capability, provider).find((entry) => entry.default === true)?.id ??
    explicit[0]?.id
  );
}

/** Embedding Space of a route's vectors, with requested dimensions as a suffix. */
export function embeddingSpace(
  config: NormalizedCapabilityConfig,
  provider: NormalizedProviderConfig,
  model: string,
  dimensions?: number,
): string {
  const space = findEntry(config, provider, model)?.space ?? canonicalId(provider, model);
  return dimensions === undefined ? space : `${space}@${dimensions}`;
}

function sharesOneSpace(
  config: NormalizedCapabilityConfig,
  providers: ReadonlyMap<ProviderId, NormalizedProviderConfig>,
  routes: readonly Route[],
): boolean {
  if (config.capability !== "embedding") return true;
  const spaces = new Set<string>();
  const lengths = new Set<number>();
  for (const route of routes) {
    const provider = providers.get(route.provider)!;
    spaces.add(embeddingSpace(config, provider, route.model));
    const length = findEntry(config, provider, route.model)?.dimensions;
    if (length !== undefined) lengths.add(length);
  }
  // Vectors of different lengths cannot be compared, whatever `space` claims.
  return spaces.size <= 1 && lengths.size <= 1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRoute(value: unknown): value is Route {
  return isRecord(value) && isRouteId(value.provider) && isRouteId(value.model);
}

export function snapshotCapabilityConfig<T extends EmbeddingConfig | ImageConfig>(config: T): T {
  if (!isRecord(config)) return config;
  const { routes, models } = config as EmbeddingConfig;
  return {
    ...config,
    ...(Array.isArray(routes)
      ? { routes: routes.map((step: ProviderId | Route) => (typeof step === "string" ? step : { ...step })) }
      : {}),
    ...(Array.isArray(models)
      ? { models: models.map((entry: ModelEntry) => ({ ...entry })) }
      : {}),
  };
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function normalizeEntry(entry: unknown): ModelEntry {
  if (
    !isRecord(entry) ||
    !isRouteId(entry.provider) ||
    !isRouteId(entry.id) ||
    typeof entry.label !== "string" ||
    entry.label.trim().length === 0 ||
    (entry.dimensions !== undefined && !isPositiveInteger(entry.dimensions)) ||
    (entry.space !== undefined && !isRouteId(entry.space))
  ) {
    throw new PelenError("configuration");
  }
  const description = typeof entry.description === "string" ? entry.description.trim() : "";
  return {
    provider: entry.provider,
    id: entry.id,
    label: entry.label.trim(),
    ...(description.length > 0 ? { description } : {}),
    ...(entry.dimensions !== undefined ? { dimensions: entry.dimensions } : {}),
    ...(entry.space !== undefined ? { space: entry.space } : {}),
    ...(entry.default === true ? { default: true } : {}),
  };
}

export function normalizeCapabilityConfig(
  capability: LadderCapability,
  input: EmbeddingConfig | ImageConfig | undefined,
  providers: readonly NormalizedProviderConfig[],
): NormalizedCapabilityConfig {
  if (input !== undefined && !isRecord(input)) throw new PelenError("configuration");
  const timeoutMs = (input as EmbeddingConfig | undefined)?.timeoutMs;
  if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) {
    throw new PelenError("configuration");
  }

  const providersById = new Map(providers.map((provider) => [provider.id, provider]));
  const supported = (id: string, model?: string): NormalizedProviderConfig => {
    const provider = providersById.get(id);
    if (provider === undefined) throw new PelenError("configuration");
    if (!supportsCapability(capability, provider)) {
      throw new PelenError("configuration", {
        route: { provider: id, model: model ?? provider.defaultModel },
        hint: UNSUPPORTED_HINTS[capability],
      });
    }
    if (model !== undefined && !isUsableModelId(provider, model)) {
      throw new PelenError("configuration", { hint: INVALID_GEMINI_ID_HINT });
    }
    return provider;
  };

  const explicitModels = new Map<ProviderId, ModelEntry[]>();
  const configured: ModelEntry[] = [];
  if (input?.models !== undefined) {
    if (!Array.isArray(input.models)) throw new PelenError("configuration");
    for (const raw of input.models as readonly unknown[]) {
      const entry = normalizeEntry(raw);
      const provider = supported(entry.provider, entry.id);
      const entries = explicitModels.get(provider.id) ?? [];
      if (entries.some((other) => canonicalId(provider, other.id) === canonicalId(provider, entry.id))) {
        throw new PelenError("configuration");
      }
      entries.push(entry);
      configured.push(entry);
      explicitModels.set(provider.id, entries);
    }
  }

  const base: NormalizedCapabilityConfig = {
    capability,
    routes: [],
    explicitModels,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  };

  if (input?.routes === undefined) {
    // Configured models beat built-in ones, so text meant for a local model never goes to a cloud default.
    const chosen = configured.find((entry) => entry.default === true) ?? configured[0];
    if (chosen !== undefined) return { ...base, routes: [{ provider: chosen.provider, model: chosen.id }] };
    // One step only: joining several providers would mix models the caller never chose.
    for (const provider of providers) {
      const model = defaultCapabilityModel(base, provider);
      if (model !== undefined) return { ...base, routes: [{ provider: provider.id, model }] };
    }
    return base;
  }

  if (!Array.isArray(input.routes) || input.routes.length === 0) throw new PelenError("configuration");
  const routes = (input.routes as readonly unknown[]).map((step): Route => {
    if (typeof step === "string") {
      const provider = supported(step);
      const model = defaultCapabilityModel(base, provider);
      if (model === undefined) {
        throw new PelenError("configuration", {
          hint: `The ${capability} ladder names a provider without a known ${capability} model. Use a { provider, model } step.`,
        });
      }
      return { provider: provider.id, model };
    }
    if (!isRoute(step)) throw new PelenError("configuration");
    supported(step.provider, step.model);
    return { provider: step.provider, model: step.model };
  });
  if (hasDuplicates(providersById, routes)) throw new PelenError("configuration");
  if (!sharesOneSpace(base, providersById, routes)) {
    throw new PelenError("configuration", { hint: MIXED_SPACE_HINT });
  }
  return { ...base, routes };
}

function hasDuplicates(
  providers: ReadonlyMap<ProviderId, NormalizedProviderConfig>,
  routes: readonly Route[],
): boolean {
  const keys = routes.map(({ provider, model }) =>
    routeKey({ provider, model: canonicalId(providers.get(provider)!, model) }));
  return new Set(keys).size !== keys.length;
}

/** Validates a caller-supplied ladder; mirrors the error codes of `validateTranscriptionRoutes`. */
export function validateCapabilityRoutes(
  config: NormalizedCapabilityConfig,
  providers: readonly NormalizedProviderConfig[],
  routes: readonly Route[],
): void {
  const { capability } = config;
  const candidates: readonly unknown[] = Array.isArray(routes) ? routes : [];
  if (candidates.length === 0) {
    throw new PelenError("invalid_request", { hint: `The ${capability} ladder must be a non-empty array.` });
  }
  const providersById = new Map(providers.map((provider) => [provider.id, provider]));
  const checked = candidates.map((route) => {
    if (!isRoute(route)) {
      throw new PelenError("invalid_request", {
        hint: `Each ${capability} route must have valid provider and model IDs.`,
      });
    }
    const provider = providersById.get(route.provider);
    if (provider === undefined) throw new PelenError("route_unresolved");
    if (!supportsCapability(capability, provider)) throw unsupportedCapabilityError(capability, route);
    if (!isUsableModelId(provider, route.model)) {
      throw new PelenError("invalid_request", { hint: INVALID_GEMINI_ID_HINT });
    }
    return route;
  });
  if (hasDuplicates(providersById, checked)) {
    throw new PelenError("invalid_request", {
      hint: `Each provider and model pair may appear only once in the ${capability} ladder.`,
    });
  }
  if (!sharesOneSpace(config, providersById, checked)) {
    throw new PelenError("invalid_request", { hint: MIXED_SPACE_HINT });
  }
}

/**
 * Merges configured, ladder and discovered models. A live listing replaces the static known models,
 * because it shows what the credential can reach.
 */
export function resolveCapabilityCatalog(
  config: NormalizedCapabilityConfig,
  provider: NormalizedProviderConfig,
  discovered?: ProviderCapabilityDiscovery,
): readonly CapabilityModel[] {
  const { capability } = config;
  if (!supportsCapability(capability, provider)) return [];
  const listed = discovered !== undefined && discovered.source !== "catalog" ? discovered.models : undefined;
  const ids = [
    ...(config.explicitModels.get(provider.id) ?? []).map((entry) => entry.id),
    ...config.routes.filter((route) => route.provider === provider.id).map((route) => route.model),
    ...(listed ?? knownEntries(capability, provider)).map((entry) => entry.id),
  ];
  const defaultModel = defaultCapabilityModel(config, provider);
  const catalog = new Map<string, CapabilityModel>();
  for (const id of ids) {
    const key = canonicalId(provider, id);
    if (catalog.has(key)) continue;
    const entry = findEntry(config, provider, id);
    const live = listed?.find((model) => canonicalId(provider, model.id) === key);
    const description = entry?.description ?? live?.description;
    catalog.set(key, {
      provider: provider.id,
      id,
      label: entry?.label ?? live?.label ?? id,
      ...(description !== undefined ? { description } : {}),
      ...(defaultModel !== undefined && canonicalId(provider, defaultModel) === key ? { default: true } : {}),
      source: live?.source ?? "catalog",
      ...(live?.loaded !== undefined ? { loaded: live.loaded } : {}),
      ...(capability === "embedding"
        ? {
            ...(entry?.dimensions !== undefined ? { dimensions: entry.dimensions } : {}),
            space: embeddingSpace(config, provider, id),
          }
        : {}),
    });
  }
  return [...catalog.values()];
}

/** Providers that serve `model` through the given steps or a catalog entry. */
export function capabilityModelOwners(
  config: NormalizedCapabilityConfig,
  providers: readonly NormalizedProviderConfig[],
  steps: readonly Route[],
  model: string,
  discovered: (provider: ProviderId) => ProviderCapabilityDiscovery | undefined,
): readonly NormalizedProviderConfig[] {
  return providers.filter((provider) => {
    if (!supportsCapability(config.capability, provider)) return false;
    const id = canonicalId(provider, model);
    return (
      steps.some((step) => step.provider === provider.id && canonicalId(provider, step.model) === id) ||
      findEntry(config, provider, model) !== undefined ||
      discovered(provider.id)?.models.some((entry) => canonicalId(provider, entry.id) === id) === true
    );
  });
}
