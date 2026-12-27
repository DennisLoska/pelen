import { isRouteId, routeKey } from "./config.js";
import type { NormalizedProviderConfig, NormalizedRouterConfig } from "./config.js";
import type {
  ProviderDiscoveryController,
  ProviderTranscriptionDiscovery,
} from "./discovery.js";
import { PelenError } from "./errors.js";
import type { RuntimeProvider } from "./providers/index.js";
import { cancellable, checkDeadline, requestDeadline } from "./router/deadline.js";
import {
  KNOWN_TRANSCRIPTION_MODELS,
  type TranscriptionModelDefinition,
} from "./transcription-models.js";
import { normalizeGeminiModelId } from "./transports/google-gemini-content.js";
import type {
  AudioInput,
  Clock,
  Cooldown,
  CooldownStore,
  ProviderConfig,
  ProviderId,
  RouterTranscriptionStatus,
  StatusOptions,
  TranscriptionConfig,
  TranscriptionProviderStatus,
  TranscriptionRequest,
  TranscriptionRoute,
} from "./types.js";

export const ANTHROPIC_STT_UNSUPPORTED_HINT =
  "Anthropic does not support speech-to-text transcription. Use OpenAI, Google Gemini, or an OpenAI-compatible provider instead.";
export const OPENCODE_GO_STT_UNSUPPORTED_HINT =
  "OpenCode Go does not support speech-to-text transcription. Use OpenAI, Google Gemini, or an OpenAI-compatible provider instead.";
export const CUSTOM_STT_UNSUPPORTED_HINT =
  "This custom provider does not implement audio transcription.";
export const NO_STT_PROVIDER_HINT =
  "No registered provider supports speech-to-text transcription. Configure OpenAI, Google Gemini, or an OpenAI-compatible provider.";

const MIME_ESSENCE_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
const MIME_ALIASES: Readonly<Record<string, string>> = {
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/mp3": "audio/mpeg",
  "audio/m4a": "audio/mp4",
  "audio/x-m4a": "audio/mp4",
  "audio/x-flac": "audio/flac",
};
const ALLOWED_AUDIO_MIMES: ReadonlySet<string> = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/wav",
  "audio/mpeg",
  "audio/mp4",
  "audio/flac",
  "audio/aac",
]);
const MIME_TO_EXT: Readonly<Record<string, string>> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/flac": "flac",
  "audio/aac": "aac",
};

const MAX_LANGUAGE_LEN = 35;
const MAX_PROMPT_LEN = 4_000;
const LANGUAGE_RE = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/;

export interface NormalizedTranscriptionRouteStep {
  readonly route: TranscriptionRoute;
  readonly bareProvider: boolean;
}

export interface NormalizedTranscriptionConfig {
  readonly routes: readonly TranscriptionRoute[];
  readonly explicitRouteSteps?: readonly NormalizedTranscriptionRouteStep[];
  readonly restrictedProviders?: ReadonlySet<ProviderId>;
  readonly bareOptInProviders?: ReadonlySet<ProviderId>;
  readonly explicitModelsByProvider: ReadonlyMap<ProviderId, readonly TranscriptionModelDefinition[]>;
  readonly catalog: readonly TranscriptionModelDefinition[];
  readonly defaultsByProvider: ReadonlyMap<ProviderId, string>;
  readonly timeoutMs?: number;
}

export interface NormalizedTranscriptionAudio {
  readonly audio: Uint8Array;
  readonly mimeType: string;
  readonly filename: string;
  readonly language?: string;
  readonly prompt?: string;
}

export interface TranscriptionRouteSelection {
  readonly routes: readonly TranscriptionRoute[];
  readonly pinned: boolean;
}

export function supportsTranscription(provider: ProviderConfig): boolean {
  switch (provider.kind) {
    case "openai":
    case "gemini":
    case "openai-compatible":
      return true;
    case "custom":
      return typeof provider.transport.transcribe === "function";
    case "anthropic":
    case "opencode-go":
      return false;
  }
}

export function unsupportedTranscriptionHint(provider: ProviderConfig): string {
  switch (provider.kind) {
    case "anthropic":
      return ANTHROPIC_STT_UNSUPPORTED_HINT;
    case "opencode-go":
      return OPENCODE_GO_STT_UNSUPPORTED_HINT;
    case "custom":
      return CUSTOM_STT_UNSUPPORTED_HINT;
    default:
      return NO_STT_PROVIDER_HINT;
  }
}

function isBlobLike(value: unknown): value is Blob {
  return (
    typeof Blob !== "undefined" &&
    value instanceof Blob
  );
}

function isFileLike(value: unknown): value is File {
  return (
    typeof File !== "undefined" &&
    value instanceof File
  );
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function normalizeAudioMimeType(raw: string | undefined): string | null {
  if (typeof raw !== "string" || raw.length === 0 || hasControlChar(raw)) {
    return null;
  }
  const semi = raw.indexOf(";");
  const essence = (semi === -1 ? raw : raw.slice(0, semi)).trim().toLowerCase();
  if (!MIME_ESSENCE_RE.test(essence)) {
    return null;
  }
  const canonical = MIME_ALIASES[essence] ?? essence;
  return ALLOWED_AUDIO_MIMES.has(canonical) ? canonical : null;
}

function sanitizeFilename(raw: string | undefined, mimeType: string): string {
  const fallback = `audio.${MIME_TO_EXT[mimeType] ?? "bin"}`;
  if (typeof raw !== "string") {
    return fallback;
  }
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 255 ||
    trimmed === "." ||
    trimmed === ".." ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    hasControlChar(trimmed)
  ) {
    return fallback;
  }
  return trimmed;
}

export function toIso639Language(language: string | undefined): string | undefined {
  if (language === undefined) return undefined;
  const primary = language.split(/[-_]/, 1)[0]?.trim().toLowerCase();
  return primary && primary.length >= 2 && primary.length <= 3 ? primary : undefined;
}

export async function normalizeTranscriptionAudio(
  request: TranscriptionRequest,
): Promise<NormalizedTranscriptionAudio> {
  if (request === null || typeof request !== "object") {
    throw new PelenError("invalid_request", { hint: "Transcription request must be an object." });
  }

  const rawAudio: AudioInput | undefined = request.audio;
  let bytes: Uint8Array;
  let inferredMime: string | undefined;
  let inferredFilename: string | undefined;

  if (rawAudio instanceof Uint8Array) {
    bytes = rawAudio;
  } else if (rawAudio instanceof ArrayBuffer) {
    bytes = new Uint8Array(rawAudio);
  } else if (isBlobLike(rawAudio)) {
    inferredMime = rawAudio.type || undefined;
    if (isFileLike(rawAudio) && rawAudio.name.trim().length > 0) {
      inferredFilename = rawAudio.name;
    }
    try {
      bytes = new Uint8Array(await rawAudio.arrayBuffer());
    } catch {
      throw new PelenError("invalid_request", { hint: "Could not read audio bytes." });
    }
  } else {
    throw new PelenError("invalid_request", {
      hint: "Audio payload must be a Uint8Array, ArrayBuffer, or Blob.",
    });
  }

  if (bytes.byteLength === 0) {
    throw new PelenError("invalid_request", { hint: "Audio payload must not be empty." });
  }

  const rawMime = request.mimeType ?? inferredMime;
  const mimeType = normalizeAudioMimeType(rawMime);
  if (mimeType === null) {
    throw new PelenError("invalid_request", {
      hint: "Unsupported or missing audio MIME type.",
    });
  }

  let language: string | undefined;
  if (request.language !== undefined) {
    if (typeof request.language !== "string") {
      throw new PelenError("invalid_request", { hint: "Language must be a string." });
    }
    const trimmed = request.language.trim();
    if (trimmed.length > 0) {
      if (trimmed.length > MAX_LANGUAGE_LEN || !LANGUAGE_RE.test(trimmed)) {
        throw new PelenError("invalid_request", { hint: "Invalid language tag." });
      }
      language = trimmed;
    }
  }

  let prompt: string | undefined;
  if (request.prompt !== undefined) {
    if (typeof request.prompt !== "string") {
      throw new PelenError("invalid_request", { hint: "Prompt must be a string." });
    }
    const trimmed = request.prompt.trim();
    if (trimmed.length > MAX_PROMPT_LEN) {
      throw new PelenError("invalid_request", {
        hint: "Transcription prompt exceeds maximum length.",
      });
    }
    if (trimmed.length > 0) {
      prompt = trimmed;
    }
  }

  const filename = sanitizeFilename(request.filename ?? inferredFilename, mimeType);
  return {
    audio: bytes,
    mimeType,
    filename,
    ...(language !== undefined ? { language } : {}),
    ...(prompt !== undefined ? { prompt } : {}),
  };
}

function builtInModelsFor(provider: NormalizedProviderConfig): readonly TranscriptionModelDefinition[] {
  if (provider.kind === "openai") {
    return KNOWN_TRANSCRIPTION_MODELS.openai.map((entry) => ({
      ...entry,
      provider: provider.id,
    }));
  }
  if (provider.kind === "gemini") {
    return KNOWN_TRANSCRIPTION_MODELS.gemini.map((entry) => ({
      ...entry,
      provider: provider.id,
    }));
  }
  return [];
}

function knownDefaultModelIdFor(provider: NormalizedProviderConfig): string | undefined {
  if (provider.kind === "openai") {
    return KNOWN_TRANSCRIPTION_MODELS.openai.find((entry) => entry.default === true)?.id;
  }
  if (provider.kind === "gemini") {
    return KNOWN_TRANSCRIPTION_MODELS.gemini.find((entry) => entry.default === true)?.id;
  }
  return undefined;
}

function pickDefaultSttModelId(
  provider: NormalizedProviderConfig,
  models: readonly TranscriptionModelDefinition[],
  explicitModels: readonly TranscriptionModelDefinition[],
  explicitRouteSteps?: readonly NormalizedTranscriptionRouteStep[],
): string {
  const modelIds = new Set(models.map((entry) => entry.id));

  const explicitDefault = explicitModels.find((entry) => entry.default === true && modelIds.has(entry.id));
  if (explicitDefault !== undefined) return explicitDefault.id;

  const pinnedRoute = explicitRouteSteps?.find(
    (step) => !step.bareProvider && step.route.provider === provider.id && modelIds.has(step.route.model),
  );
  if (pinnedRoute !== undefined) return pinnedRoute.route.model;

  const knownDefault = knownDefaultModelIdFor(provider);
  if (knownDefault !== undefined && modelIds.has(knownDefault)) return knownDefault;

  if (provider.kind === "openai") {
    const transcribePreferred = models.find((entry) => /transcrib/i.test(entry.id));
    if (transcribePreferred !== undefined) return transcribePreferred.id;
  } else if (provider.kind === "gemini") {
    const flashPreferred =
      models.find((entry) => /flash/i.test(entry.id) && !/lite/i.test(entry.id)) ??
      models.find((entry) => /flash/i.test(entry.id));
    if (flashPreferred !== undefined) return flashPreferred.id;
  } else if (provider.kind === "openai-compatible" && modelIds.has(provider.defaultModel)) {
    return provider.defaultModel;
  }

  const flagged = models.find((entry) => entry.default === true);
  if (flagged !== undefined) return flagged.id;
  return models[0]!.id;
}

function withSingleDefault(
  models: readonly TranscriptionModelDefinition[],
  defaultId: string,
): TranscriptionModelDefinition[] {
  return models.map((entry) => {
    const copy: TranscriptionModelDefinition = {
      provider: entry.provider,
      id: entry.id,
      label: entry.label,
      ...(entry.description !== undefined ? { description: entry.description } : {}),
      ...(entry.id === defaultId ? { default: true } : {}),
    };
    return copy;
  });
}

function mergeUniqueCatalog(
  ...groups: readonly (readonly TranscriptionModelDefinition[])[]
): TranscriptionModelDefinition[] {
  const out: TranscriptionModelDefinition[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    for (const entry of group) {
      const key = routeKey({ provider: entry.provider, model: entry.id });
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
  }
  return out;
}

export function resolveProviderTranscriptionCatalog(
  provider: NormalizedProviderConfig,
  transcription: NormalizedTranscriptionConfig,
  discovered?: ProviderTranscriptionDiscovery,
): readonly TranscriptionModelDefinition[] {
  if (!supportsTranscription(provider)) return [];
  if (
    transcription.restrictedProviders !== undefined &&
    !transcription.restrictedProviders.has(provider.id)
  ) {
    return [];
  }

  const explicit = transcription.explicitModelsByProvider.get(provider.id) ?? [];
  const hasLiveOrStale = discovered !== undefined && discovered.source !== "catalog";

  let rawEntries: TranscriptionModelDefinition[];
  if (hasLiveOrStale) {
    const discoveredDefs: TranscriptionModelDefinition[] = discovered.models.map((entry) => ({
      provider: provider.id,
      id: entry.id,
      label: entry.label,
      ...(entry.description !== undefined ? { description: entry.description } : {}),
    }));
    rawEntries = mergeUniqueCatalog(explicit, discoveredDefs);
    if (rawEntries.length === 0 && provider.kind === "custom") {
      rawEntries = [{
        provider: provider.id,
        id: provider.defaultModel,
        label: provider.defaultModel,
        default: true,
      }];
    }
  } else {
    const builtIns = builtInModelsFor(provider);
    rawEntries = mergeUniqueCatalog(explicit, builtIns);
    if (
      rawEntries.length === 0 &&
      (provider.kind === "custom" ||
        (provider.kind === "openai-compatible" &&
          transcription.bareOptInProviders?.has(provider.id) === true))
    ) {
      rawEntries = [{
        provider: provider.id,
        id: provider.defaultModel,
        label: provider.defaultModel,
        default: true,
      }];
    }
  }

  if (rawEntries.length === 0) return [];
  const defaultId = pickDefaultSttModelId(
    provider,
    rawEntries,
    explicit,
    transcription.explicitRouteSteps,
  );
  return withSingleDefault(rawEntries, defaultId);
}

export function snapshotTranscriptionConfig(
  config: TranscriptionConfig | undefined,
): TranscriptionConfig | undefined {
  if (config === undefined) return undefined;
  const copy: TranscriptionConfig = {};
  if (config.routes !== undefined) {
    copy.routes = Array.from(config.routes, (step) =>
      typeof step === "string"
        ? step
        : step && typeof step === "object" && !Array.isArray(step)
          ? { ...step }
          : step,
    );
  }
  if (config.models !== undefined) {
    copy.models = config.models.map((entry) => ({ ...entry }));
  }
  if (config.timeoutMs !== undefined) {
    copy.timeoutMs = config.timeoutMs;
  }
  return copy;
}

function validateProviderTranscriptionModel(
  provider: NormalizedProviderConfig,
  model: string,
): void {
  if (provider.kind === "gemini") {
    try {
      normalizeGeminiModelId(model);
    } catch {
      throw new PelenError("configuration", {
        route: { provider: provider.id, model },
        hint: `Invalid Gemini transcription model ID "${model}".`,
      });
    }
  }
}

export function normalizeTranscriptionConfig(
  input: TranscriptionConfig | undefined,
  providers: readonly NormalizedProviderConfig[],
): NormalizedTranscriptionConfig {
  if (input !== undefined && (typeof input !== "object" || input === null || Array.isArray(input))) {
    throw new PelenError("configuration");
  }
  if (input?.timeoutMs !== undefined) {
    if (!Number.isFinite(input.timeoutMs) || input.timeoutMs <= 0) {
      throw new PelenError("configuration");
    }
  }

  const providersById = new Map(providers.map((provider) => [provider.id, provider]));
  const sttProviders = providers.filter(supportsTranscription);
  const explicitModelsByProvider = new Map<ProviderId, TranscriptionModelDefinition[]>();

  const addExplicitModel = (entry: TranscriptionModelDefinition): void => {
    const list = explicitModelsByProvider.get(entry.provider) ?? [];
    if (list.some((existing) => existing.id === entry.id)) return;
    list.push(entry);
    explicitModelsByProvider.set(entry.provider, list);
  };

  if (input?.models !== undefined) {
    if (!Array.isArray(input.models)) {
      throw new PelenError("configuration");
    }
    const seen = new Set<string>();
    for (const entry of input.models) {
      if (
        typeof entry !== "object" ||
        entry === null ||
        Array.isArray(entry) ||
        !isRouteId(entry.provider) ||
        !isRouteId(entry.id) ||
        typeof entry.label !== "string" ||
        entry.label.trim().length === 0
      ) {
        throw new PelenError("configuration");
      }
      const provider = providersById.get(entry.provider);
      if (provider === undefined) {
        throw new PelenError("configuration");
      }
      if (!supportsTranscription(provider)) {
        throw new PelenError("configuration", {
          route: { provider: entry.provider, model: entry.id },
          hint: unsupportedTranscriptionHint(provider),
        });
      }
      validateProviderTranscriptionModel(provider, entry.id);
      const key = routeKey({ provider: entry.provider, model: entry.id });
      if (seen.has(key)) {
        throw new PelenError("configuration");
      }
      seen.add(key);
      addExplicitModel({
        provider: entry.provider,
        id: entry.id,
        label: entry.label.trim(),
        ...(typeof entry.description === "string" && entry.description.trim().length > 0
          ? { description: entry.description.trim() }
          : {}),
        ...(entry.default === true ? { default: true } : {}),
      });
    }
  }

  let explicitRouteSteps: NormalizedTranscriptionRouteStep[] | undefined;
  let restrictedProviders: Set<ProviderId> | undefined;
  let bareOptInProviders: Set<ProviderId> | undefined;
  let routes: TranscriptionRoute[];

  if (input?.routes !== undefined) {
    if (!Array.isArray(input.routes) || input.routes.length === 0) {
      throw new PelenError("configuration");
    }
    restrictedProviders = new Set<ProviderId>(explicitModelsByProvider.keys());

    // Pass 1: validate every step and collect explicit { provider, model } entries first so
    // any bare provider step referencing the same provider sees those explicit models.
    for (const step of input.routes) {
      if (typeof step === "string") {
        const provider = providersById.get(step);
        if (provider === undefined) throw new PelenError("configuration");
        if (!supportsTranscription(provider)) {
          throw new PelenError("configuration", {
            route: { provider: provider.id, model: provider.defaultModel },
            hint: unsupportedTranscriptionHint(provider),
          });
        }
        continue;
      }
      if (
        typeof step !== "object" ||
        step === null ||
        Array.isArray(step) ||
        !isRouteId(step.provider) ||
        !isRouteId(step.model)
      ) {
        throw new PelenError("configuration");
      }
      const provider = providersById.get(step.provider);
      if (provider === undefined) throw new PelenError("configuration");
      if (!supportsTranscription(provider)) {
        throw new PelenError("configuration", {
          route: { provider: step.provider, model: step.model },
          hint: unsupportedTranscriptionHint(provider),
        });
      }
      validateProviderTranscriptionModel(provider, step.model);
      const builtInMatch = builtInModelsFor(provider).find((entry) => entry.id === step.model);
      addExplicitModel(
        builtInMatch !== undefined
          ? { ...builtInMatch }
          : {
              provider: step.provider,
              id: step.model,
              label: step.model,
            },
      );
    }

    // Pass 2: build ordered route steps without blindly promoting openai-compatible chat
    // defaultModels into explicitModelsByProvider (track bare opt-ins separately so live
    // discovery overrides them cleanly).
    const seen = new Set<string>();
    explicitRouteSteps = input.routes.map((step): NormalizedTranscriptionRouteStep => {
      let route: TranscriptionRoute;
      let bareProvider = false;
      if (typeof step === "string") {
        const provider = providersById.get(step)!;
        bareProvider = true;
        const explicit = explicitModelsByProvider.get(provider.id) ?? [];
        const builtIns = builtInModelsFor(provider);
        const candidates = mergeUniqueCatalog(explicit, builtIns);
        const model =
          candidates.length > 0
            ? pickDefaultSttModelId(provider, candidates, explicit)
            : provider.defaultModel;
        route = { provider: provider.id, model };
        if (provider.kind === "openai-compatible" && explicit.length === 0) {
          bareOptInProviders ??= new Set<ProviderId>();
          bareOptInProviders.add(provider.id);
        }
      } else {
        route = { provider: step.provider, model: step.model };
      }
      const key = routeKey(route);
      if (seen.has(key)) throw new PelenError("configuration");
      seen.add(key);
      restrictedProviders!.add(route.provider);
      return { route, bareProvider };
    });
    routes = explicitRouteSteps.map((step) => step.route);
  } else {
    routes = [];
  }

  const catalog: TranscriptionModelDefinition[] = [];
  const defaultsByProvider = new Map<ProviderId, string>();
  const draftConfig: NormalizedTranscriptionConfig = {
    routes,
    ...(explicitRouteSteps !== undefined ? { explicitRouteSteps } : {}),
    ...(restrictedProviders !== undefined ? { restrictedProviders } : {}),
    ...(bareOptInProviders !== undefined ? { bareOptInProviders } : {}),
    explicitModelsByProvider,
    catalog,
    defaultsByProvider,
    ...(input?.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
  };

  const activeStaticProviders: NormalizedProviderConfig[] = [];
  for (const provider of sttProviders) {
    const providerCatalog = resolveProviderTranscriptionCatalog(provider, draftConfig);
    if (providerCatalog.length === 0) continue;
    activeStaticProviders.push(provider);
    for (const entry of providerCatalog) catalog.push(entry);
    const defaultEntry = providerCatalog.find((entry) => entry.default === true) ?? providerCatalog[0]!;
    defaultsByProvider.set(provider.id, defaultEntry.id);
  }

  if (input?.routes === undefined) {
    // Prioritize native built-in / custom STT providers ahead of openai-compatible endpoints.
    // Generic openai-compatible providers without explicit transcription.models are omitted here
    // and only participate when live API model discovery confirms STT-compatible models.
    const nativeFirst = [
      ...activeStaticProviders.filter((p) => p.kind !== "openai-compatible"),
      ...activeStaticProviders.filter((p) => p.kind === "openai-compatible"),
    ];
    routes = nativeFirst.map((provider) => ({
      provider: provider.id,
      model: defaultsByProvider.get(provider.id)!,
    }));
  }

  return {
    routes,
    ...(explicitRouteSteps !== undefined ? { explicitRouteSteps } : {}),
    ...(restrictedProviders !== undefined ? { restrictedProviders } : {}),
    ...(bareOptInProviders !== undefined ? { bareOptInProviders } : {}),
    explicitModelsByProvider,
    catalog,
    defaultsByProvider,
    ...(input?.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
  };
}

export function validateTranscriptionRoutes(
  config: NormalizedRouterConfig,
  routes: readonly TranscriptionRoute[],
): void {
  if (!Array.isArray(routes) || routes.length === 0) {
    throw new PelenError("invalid_request", {
      hint: "Transcription routes must be a non-empty array.",
    });
  }
  const providers = new Map(config.providers.map((provider) => [provider.id, provider]));
  const seen = new Set<string>();
  for (const route of routes) {
    if (
      typeof route !== "object" ||
      route === null ||
      Array.isArray(route) ||
      !isRouteId(route.provider) ||
      !isRouteId(route.model)
    ) {
      throw new PelenError("invalid_request", {
        hint: "Each transcription route must have valid provider and model IDs.",
      });
    }
    const provider = providers.get(route.provider);
    if (provider === undefined) {
      throw new PelenError("route_unresolved");
    }
    if (!supportsTranscription(provider)) {
      throw new PelenError("unsupported_capability", {
        route,
        hint: unsupportedTranscriptionHint(provider),
      });
    }
    const key = routeKey(route);
    if (seen.has(key)) {
      throw new PelenError("invalid_request", {
        hint: "Each provider and model pair may appear only once in transcription routes.",
      });
    }
    seen.add(key);
  }
}

export function selectTranscriptionRoutes(
  config: NormalizedRouterConfig,
  request: TranscriptionRequest,
  extra?: {
    readonly routes?: readonly TranscriptionRoute[];
    readonly catalog?: readonly TranscriptionModelDefinition[];
    readonly defaultsByProvider?: ReadonlyMap<ProviderId, string>;
  },
): TranscriptionRouteSelection {
  if (request.routes !== undefined) {
    validateTranscriptionRoutes(config, request.routes);
  }

  const providers = new Map(config.providers.map((provider) => [provider.id, provider]));
  const baseRoutes =
    request.routes ??
    extra?.routes ??
    config.transcription.routes;
  const steps: TranscriptionRoute[] = baseRoutes.map(({ provider, model }) => ({ provider, model }));
  const catalogEntries = extra?.catalog ?? config.transcription.catalog;

  let selected: TranscriptionRoute | undefined;

  if (request.provider !== undefined) {
    const provider = providers.get(request.provider);
    if (provider === undefined) {
      throw new PelenError("route_unresolved");
    }
    const prefix = `${provider.id}/`;
    const rawModel = request.model;
    const stripped =
      rawModel !== undefined && rawModel.startsWith(prefix)
        ? rawModel.slice(prefix.length)
        : rawModel;
    const stepModel = steps.find((step) => step.provider === provider.id)?.model;
    const model =
      stripped ??
      stepModel ??
      extra?.defaultsByProvider?.get(provider.id) ??
      config.transcription.defaultsByProvider.get(provider.id) ??
      provider.defaultModel;
    if (!supportsTranscription(provider)) {
      throw new PelenError("unsupported_capability", {
        route: { provider: provider.id, model },
        hint: unsupportedTranscriptionHint(provider),
      });
    }
    if (!isRouteId(model)) {
      throw new PelenError("route_unresolved");
    }
    selected = { provider: provider.id, model };
  } else if (request.model !== undefined) {
    const model = request.model;
    const prefixed = config.providers.filter((provider) => model.startsWith(`${provider.id}/`));
    if (prefixed.length === 1) {
      const owner = prefixed[0]!;
      const bare = model.slice(owner.id.length + 1);
      if (!isRouteId(bare)) {
        throw new PelenError("route_unresolved");
      }
      if (!supportsTranscription(owner)) {
        throw new PelenError("unsupported_capability", {
          route: { provider: owner.id, model: bare },
          hint: unsupportedTranscriptionHint(owner),
        });
      }
      selected = { provider: owner.id, model: bare };
    } else if (prefixed.length > 1) {
      throw new PelenError("route_unresolved");
    } else {
      const matchingProviders = new Set<ProviderId>();
      for (const step of steps) {
        if (step.model === model) matchingProviders.add(step.provider);
      }
      for (const entry of catalogEntries) {
        if (entry.id === model) matchingProviders.add(entry.provider);
      }
      if (matchingProviders.size !== 1) {
        throw new PelenError("route_unresolved");
      }
      const [ownerId] = matchingProviders;
      selected = { provider: ownerId!, model };
    }
  } else {
    if (steps.length === 0) {
      throw new PelenError("unsupported_capability", {
        hint: NO_STT_PROVIDER_HINT,
      });
    }
    if (request.fallback === false) {
      return { routes: [steps[0]!], pinned: true };
    }
    return { routes: steps, pinned: false };
  }

  if (request.fallback !== true) {
    return { routes: [selected], pinned: true };
  }

  const siblings = steps.filter((step) => step.provider === selected.provider).length;
  const rest = steps.filter(
    (step) => step.provider !== selected.provider || (siblings > 1 && step.model !== selected.model),
  );
  return { routes: [selected, ...rest], pinned: false };
}

export function allowsTranscriptionRoute(
  config: NormalizedRouterConfig,
  route: TranscriptionRoute,
  discovery?: Pick<ProviderDiscoveryController, "getCachedTranscriptionModels">,
): boolean {
  if (
    typeof route !== "object" ||
    route === null ||
    !isRouteId(route.provider) ||
    !isRouteId(route.model)
  ) {
    return false;
  }
  const provider = config.providers.find((entry) => entry.id === route.provider);
  if (provider === undefined || !supportsTranscription(provider)) {
    return false;
  }
  if (provider.kind === "gemini") {
    try {
      normalizeGeminiModelId(route.model);
    } catch {
      return false;
    }
  }
  const cached = discovery?.getCachedTranscriptionModels(route.provider);
  const activeCatalog = resolveProviderTranscriptionCatalog(provider, config.transcription, cached);
  return activeCatalog.some(
    (entry) => entry.provider === route.provider && entry.id === route.model,
  );
}

// Internal per-route cooldown resolver kept off the serializable RouterTranscriptionStatus.
const transcriptionRouteCooldownResolver = new WeakMap<
  RouterTranscriptionStatus,
  (providerId: string, model: string) => readonly Cooldown[]
>();

export function transcriptionRouteCooldowns(
  status: RouterTranscriptionStatus,
  providerId: string,
  model: string,
): readonly Cooldown[] | undefined {
  const resolve = transcriptionRouteCooldownResolver.get(status);
  return resolve?.(providerId, model);
}

export async function buildTranscriptionStatus(
  runtimes: readonly RuntimeProvider[],
  config: NormalizedRouterConfig,
  cooldowns: CooldownStore,
  clock: Clock,
  options: Pick<StatusOptions, "signal" | "timeoutMs"> & { refresh?: boolean } = {},
  discovery?: Pick<
    ProviderDiscoveryController,
    "listProviderTranscriptionModels" | "getCachedTranscriptionModels"
  >,
): Promise<RouterTranscriptionStatus> {
  const deadline = requestDeadline(
    options.timeoutMs ?? config.transcription.timeoutMs ?? config.timeoutMs,
    options.signal,
  );
  try {
    checkDeadline(deadline, options.signal);
    const activeCooldowns = await cancellable(() => cooldowns.list(), deadline.signal);
    const now = clock.now();

    const normalizedById = new Map(config.providers.map((provider) => [provider.id, provider]));
    const sttRuntimes = runtimes.filter((runtime) => {
      if (!supportsTranscription(runtime.config)) return false;
      if (
        config.transcription.restrictedProviders !== undefined &&
        !config.transcription.restrictedProviders.has(runtime.id)
      ) {
        return false;
      }
      return true;
    });
    const runtimesById = new Map(sttRuntimes.map((runtime) => [runtime.id, runtime]));

    const cooldownsForRoute = (runtime: RuntimeProvider, model: string): readonly Cooldown[] => {
      const scopeKey = runtime.config.quotaScope?.({ provider: runtime.id, model }) ?? runtime.id;
      return activeCooldowns.filter((entry) => entry.until > now && entry.key === scopeKey);
    };

    const resolvedProviders = await Promise.all(
      sttRuntimes.map(async (runtime) => {
        const normalizedProvider = normalizedById.get(runtime.id)!;
        const configured = await cancellable(() => runtime.isConfigured(), deadline.signal);

        let discovered: ProviderTranscriptionDiscovery | undefined;
        if (discovery !== undefined) {
          // Always invoke discovery even when `!configured` so a removed credential evicts any
          // cached live inventory in discovery.ts with zero network I/O, keeping status() and
          // allows() strictly aligned.
          try {
            discovered = await cancellable(
              () =>
                discovery.listProviderTranscriptionModels(runtime.id, {
                  signal: deadline.signal,
                  ...(options.refresh === true ? { refresh: true } : {}),
                }),
              deadline.signal,
            );
          } catch (error) {
            if (options.signal?.aborted) throw error;
            // Per-provider discovery timeout under a tight status deadline degrades cleanly.
            discovered = undefined;
          }
          // Under a tight status deadline (timeoutMs < DEADLINE_MS), a per-provider timeout after
          // FRESH_MS can settle with source="catalog" while scope.success is still within STALE_MS.
          // Reuse the valid cached inventory for keyed/compatible providers so status() and
          // allows() never disagree. Custom providers do not retain a stale cache across timeouts.
          if (
            !options.signal?.aborted &&
            normalizedProvider.kind !== "custom" &&
            (discovered === undefined ||
              (discovered.source === "catalog" && discovered.issues.includes("timeout")))
          ) {
            const cached = discovery.getCachedTranscriptionModels(runtime.id);
            if (cached !== undefined) {
              discovered = cached;
            }
          }
        }

        const providerCatalog = resolveProviderTranscriptionCatalog(
          normalizedProvider,
          config.transcription,
          discovered,
        );
        if (providerCatalog.length === 0) {
          return undefined;
        }

        const defaultEntry =
          providerCatalog.find((entry) => entry.default === true) ?? providerCatalog[0]!;
        const defaultModel = defaultEntry.id;

        const configuredRouteModels =
          config.transcription.explicitRouteSteps !== undefined
            ? config.transcription.explicitRouteSteps
                .filter((step) => step.route.provider === runtime.id)
                .map((step) => (step.bareProvider ? defaultModel : step.route.model))
            : [];
        const modelsForProvider =
          configuredRouteModels.length > 0 ? configuredRouteModels : [defaultModel];

        let earliestReadyAt: number | undefined;
        let hasReadyRoute = false;
        for (const model of modelsForProvider) {
          const hits = cooldownsForRoute(runtime, model);
          if (hits.length === 0) {
            hasReadyRoute = true;
            break;
          }
          let routeUntil = hits[0]!.until;
          for (let i = 1; i < hits.length; i += 1) {
            if (hits[i]!.until > routeUntil) routeUntil = hits[i]!.until;
          }
          if (earliestReadyAt === undefined || routeUntil < earliestReadyAt) {
            earliestReadyAt = routeUntil;
          }
        }

        const state: TranscriptionProviderStatus["state"] = !configured
          ? "unconfigured"
          : !hasReadyRoute && earliestReadyAt !== undefined
            ? "cooldown"
            : "ready";

        const statusEntry: TranscriptionProviderStatus = {
          provider: runtime.id,
          kind: runtime.config.kind,
          configured,
          state,
          ...(state === "cooldown" && earliestReadyAt !== undefined
            ? { cooldownUntil: new Date(earliestReadyAt).toISOString() }
            : {}),
          defaultModel,
        };

        return {
          status: statusEntry,
          catalog: providerCatalog,
        };
      }),
    );

    if (options.signal?.aborted) {
      checkDeadline(deadline, options.signal);
    }

    const activeEntries = resolvedProviders.filter(
      (entry): entry is NonNullable<typeof entry> => entry !== undefined,
    );
    const providers = activeEntries.map((entry) => entry.status);
    const catalog = activeEntries.flatMap((entry) => entry.catalog.map((model) => ({ ...model })));
    const activeDefaults = new Map(providers.map((entry) => [entry.provider, entry.defaultModel]));

    let routes: TranscriptionRoute[];
    if (config.transcription.explicitRouteSteps !== undefined) {
      routes = [];
      const seen = new Set<string>();
      for (const step of config.transcription.explicitRouteSteps) {
        if (!activeDefaults.has(step.route.provider)) continue;
        const resolvedRoute: TranscriptionRoute = {
          provider: step.route.provider,
          model: step.bareProvider ? activeDefaults.get(step.route.provider)! : step.route.model,
        };
        const key = routeKey(resolvedRoute);
        if (seen.has(key)) continue;
        seen.add(key);
        routes.push(resolvedRoute);
      }
    } else {
      const nativeFirst = [
        ...providers.filter((entry) => entry.kind !== "openai-compatible"),
        ...providers.filter((entry) => entry.kind === "openai-compatible"),
      ];
      routes = nativeFirst.map((entry) => ({
        provider: entry.provider,
        model: entry.defaultModel,
      }));
    }

    const status: RouterTranscriptionStatus = {
      providers,
      catalog,
      routes,
    };
    transcriptionRouteCooldownResolver.set(status, (providerId, model) => {
      const runtime = runtimesById.get(providerId);
      if (runtime === undefined) return [];
      return cooldownsForRoute(runtime, model);
    });
    return status;
  } catch (error) {
    checkDeadline(deadline, options.signal);
    throw error;
  } finally {
    deadline.dispose();
  }
}
