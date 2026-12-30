import {
  INVALID_GEMINI_ID_HINT,
  capabilityModelOwners,
  defaultCapabilityModel,
  embeddingSpace,
  isPositiveInteger,
  isUsableModelId,
  supportsCapability,
  unsupportedCapabilityError,
  validateCapabilityRoutes,
} from "./capabilities.js";
import { isRouteId } from "./config.js";
import type { NormalizedRouterConfig } from "./config.js";
import type { ProviderCapabilityDiscovery } from "./discovery.js";
import { PelenError } from "./errors.js";
import type {
  EmbeddingRequest,
  EmbeddingResult,
  EmbeddingTransportResult,
  ProviderId,
  Route,
} from "./types.js";

const NO_EMBEDDING_MODEL_HINT =
  "No embedding model is configured. Set RouterConfig.embedding.routes; chat models are never used for embeddings.";

/** A validated request whose steps all share one Embedding Space. */
export interface PreparedEmbedding {
  readonly input: readonly string[];
  readonly dimensions?: number;
  readonly routes: readonly Route[];
  readonly pinned: boolean;
}

export function embeddingSpaceOf(config: NormalizedRouterConfig, route: Route, dimensions?: number): string {
  const provider = config.providers.find((entry) => entry.id === route.provider)!;
  return embeddingSpace(config.embedding, provider, route.model, dimensions);
}

function selectRoute(
  config: NormalizedRouterConfig,
  request: EmbeddingRequest,
  steps: readonly Route[],
  discovered: (provider: ProviderId) => ProviderCapabilityDiscovery | undefined,
): Route {
  const { embedding, providers } = config;
  let owner = request.provider !== undefined
    ? providers.find((provider) => provider.id === request.provider)
    : undefined;
  let model = request.model;
  if (request.provider === undefined && model !== undefined) {
    const prefixed = providers.filter((provider) => model!.startsWith(`${provider.id}/`));
    const owners = prefixed.length > 0
      ? prefixed
      : capabilityModelOwners(embedding, providers, steps, model, discovered);
    owner = owners.length === 1 ? owners[0] : undefined;
  }
  if (owner === undefined) throw new PelenError("route_unresolved");
  const prefix = `${owner.id}/`;
  if (model?.startsWith(prefix)) model = model.slice(prefix.length);
  if (!supportsCapability("embedding", owner)) {
    throw unsupportedCapabilityError("embedding", { provider: owner.id, model: model ?? "" });
  }
  model ??= steps.find((step) => step.provider === owner.id)?.model ?? defaultCapabilityModel(embedding, owner);
  if (model === undefined) throw new PelenError("route_unresolved", { hint: NO_EMBEDDING_MODEL_HINT });
  if (!isRouteId(model)) throw new PelenError("route_unresolved");
  if (!isUsableModelId(owner, model)) throw new PelenError("invalid_request", { hint: INVALID_GEMINI_ID_HINT });
  return { provider: owner.id, model };
}

/** Validates an embedding request and resolves its ladder without any I/O. */
export function prepareEmbedding(
  config: NormalizedRouterConfig,
  request: EmbeddingRequest,
  discovered: (provider: ProviderId) => ProviderCapabilityDiscovery | undefined,
): PreparedEmbedding {
  if (typeof request !== "object" || request === null) {
    throw new PelenError("invalid_request", { hint: "Embedding request must be an object." });
  }
  const raw: unknown = request.input;
  const input: readonly unknown[] = typeof raw === "string" ? [raw] : Array.isArray(raw) ? [...raw] : [];
  if (input.length === 0 || !input.every((text): text is string => typeof text === "string" && text.length > 0)) {
    throw new PelenError("invalid_request", {
      hint: "Embedding input must be a non-empty string or a non-empty array of non-empty strings.",
    });
  }
  const { dimensions } = request;
  if (dimensions !== undefined && !isPositiveInteger(dimensions)) {
    throw new PelenError("invalid_request", { hint: "Embedding dimensions must be a positive integer." });
  }
  for (const value of [request.provider, request.model]) {
    if (value !== undefined && !isRouteId(value)) throw new PelenError("route_unresolved");
  }
  if (request.routes !== undefined) {
    validateCapabilityRoutes(config.embedding, config.providers, request.routes);
  }

  const steps = (request.routes ?? config.embedding.routes).map(({ provider, model }) => ({ provider, model }));
  const shared = { input, ...(dimensions !== undefined ? { dimensions } : {}) };
  if (request.provider !== undefined || request.model !== undefined) {
    return { ...shared, routes: [selectRoute(config, request, steps, discovered)], pinned: true };
  }
  if (steps.length === 0) {
    throw new PelenError("unsupported_capability", { hint: NO_EMBEDDING_MODEL_HINT });
  }
  return { ...shared, routes: steps, pinned: false };
}

/** Indexed on purpose: `every()` skips the holes of a sparse array. */
function isFiniteVector(vector: readonly unknown[]): boolean {
  for (let index = 0; index < vector.length; index += 1) {
    if (!Number.isFinite(vector[index])) return false;
  }
  return true;
}

/**
 * Checks the vectors a Transport returned. A wrong count or length would silently corrupt an index,
 * so it is an `invalid_output` failure for built-in and custom Transports alike.
 */
export function finishEmbedding(
  config: NormalizedRouterConfig,
  prepared: PreparedEmbedding,
  route: Route,
  output: EmbeddingTransportResult,
): EmbeddingResult {
  const invalid = (hint: string): PelenError => new PelenError("invalid_output", { route, hint });
  const embeddings: unknown = output?.embeddings;
  if (!Array.isArray(embeddings) || embeddings.length !== prepared.input.length) {
    throw invalid("The provider did not return one embedding per input.");
  }
  const vectors = embeddings as readonly (readonly number[])[];
  const length = Array.isArray(vectors[0]) ? vectors[0].length : 0;
  if (
    length === 0 ||
    !Array.from(vectors).every((vector) =>
      Array.isArray(vector) && vector.length === length && isFiniteVector(vector))
  ) {
    throw invalid("The provider returned malformed embedding vectors.");
  }
  if (prepared.dimensions !== undefined && length !== prepared.dimensions) {
    throw invalid("The provider ignored the requested embedding dimensions.");
  }
  return {
    embeddings: vectors,
    route: { provider: route.provider, model: route.model },
    dimensions: length,
    space: embeddingSpaceOf(config, route, prepared.dimensions),
    ...(output.usage !== undefined ? { usage: { ...output.usage, outputTokens: 0 } } : {}),
  };
}
