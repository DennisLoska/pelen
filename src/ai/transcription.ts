import { isRouteId, routeKey } from "./config.js";
import type { NormalizedProviderConfig, NormalizedRouterConfig } from "./config.js";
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

export interface NormalizedTranscriptionConfig {
  readonly routes: readonly TranscriptionRoute[];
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

function defaultModelFromCatalog(
  provider: NormalizedProviderConfig,
  models: readonly TranscriptionModelDefinition[],
): string {
  const flagged = models.find((entry) => entry.default === true);
  if (flagged !== undefined) return flagged.id;
  if (models.length > 0) return models[0]!.id;
  return provider.defaultModel;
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
  const customModelsByProvider = new Map<ProviderId, TranscriptionModelDefinition[]>();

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
      const list = customModelsByProvider.get(entry.provider) ?? [];
      list.push({
        provider: entry.provider,
        id: entry.id,
        label: entry.label.trim(),
        ...(typeof entry.description === "string" && entry.description.trim().length > 0
          ? { description: entry.description.trim() }
          : {}),
        ...(entry.default === true ? { default: true } : {}),
      });
      customModelsByProvider.set(entry.provider, list);
    }
  }

  const catalog: TranscriptionModelDefinition[] = [];
  const catalogKeys = new Set<string>();
  const defaultsByProvider = new Map<ProviderId, string>();

  const addCatalogModel = (entry: TranscriptionModelDefinition): void => {
    const key = routeKey({ provider: entry.provider, model: entry.id });
    if (catalogKeys.has(key)) return;
    catalogKeys.add(key);
    catalog.push(entry);
  };

  for (const provider of sttProviders) {
    const customModels = customModelsByProvider.get(provider.id) ?? [];
    const builtIns = builtInModelsFor(provider);
    const merged = [...customModels, ...builtIns];
    if (merged.length > 0) {
      for (const entry of merged) addCatalogModel(entry);
      defaultsByProvider.set(provider.id, defaultModelFromCatalog(provider, merged));
    } else {
      const modelId = provider.defaultModel;
      addCatalogModel({
        provider: provider.id,
        id: modelId,
        label: modelId,
        default: true,
      });
      defaultsByProvider.set(provider.id, modelId);
    }
  }

  let routes: TranscriptionRoute[];
  if (input?.routes !== undefined) {
    if (!Array.isArray(input.routes) || input.routes.length === 0) {
      throw new PelenError("configuration");
    }
    const seen = new Set<string>();
    routes = input.routes.map((step): TranscriptionRoute => {
      let route: TranscriptionRoute;
      if (typeof step === "string") {
        const provider = providersById.get(step);
        if (provider === undefined) throw new PelenError("configuration");
        if (!supportsTranscription(provider)) {
          throw new PelenError("configuration", {
            route: { provider: provider.id, model: provider.defaultModel },
            hint: unsupportedTranscriptionHint(provider),
          });
        }
        route = {
          provider: provider.id,
          model: defaultsByProvider.get(provider.id) ?? provider.defaultModel,
        };
      } else {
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
        route = { provider: step.provider, model: step.model };
      }
      const key = routeKey(route);
      if (seen.has(key)) throw new PelenError("configuration");
      seen.add(key);
      // Ensure explicitly configured route models appear in the STT catalog too.
      addCatalogModel({
        provider: route.provider,
        id: route.model,
        label: route.model,
      });
      return route;
    });
  } else {
    // Prioritize native built-in / custom STT providers ahead of generic openai-compatible endpoints
    // (such as LM Studio, which serves chat completions rather than /audio/transcriptions by default).
    const nativeFirst = [
      ...sttProviders.filter((p) => p.kind !== "openai-compatible"),
      ...sttProviders.filter((p) => p.kind === "openai-compatible"),
    ];
    routes = nativeFirst.map((provider) => ({
      provider: provider.id,
      model: defaultsByProvider.get(provider.id) ?? provider.defaultModel,
    }));
  }

  return {
    routes,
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
): TranscriptionRouteSelection {
  if (request.routes !== undefined) {
    validateTranscriptionRoutes(config, request.routes);
  }

  const providers = new Map(config.providers.map((provider) => [provider.id, provider]));
  const steps: TranscriptionRoute[] = (request.routes ?? config.transcription.routes).map(
    ({ provider, model }) => ({ provider, model }),
  );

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
      for (const entry of config.transcription.catalog) {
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
  return config.transcription.catalog.some(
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
  options: Pick<StatusOptions, "signal" | "timeoutMs"> = {},
): Promise<RouterTranscriptionStatus> {
  const deadline = requestDeadline(
    options.timeoutMs ?? config.transcription.timeoutMs ?? config.timeoutMs,
    options.signal,
  );
  try {
    checkDeadline(deadline, options.signal);
    const activeCooldowns = await cancellable(() => cooldowns.list(), deadline.signal);
    const now = clock.now();

    const sttRuntimes = runtimes.filter((runtime) => supportsTranscription(runtime.config));
    const runtimesById = new Map(sttRuntimes.map((runtime) => [runtime.id, runtime]));

    const cooldownsForRoute = (runtime: RuntimeProvider, model: string): readonly Cooldown[] => {
      const scopeKey = runtime.config.quotaScope?.({ provider: runtime.id, model }) ?? runtime.id;
      return activeCooldowns.filter((entry) => entry.until > now && entry.key === scopeKey);
    };

    const providers = await Promise.all(
      sttRuntimes.map(async (runtime): Promise<TranscriptionProviderStatus> => {
        const configured = await cancellable(() => runtime.isConfigured(), deadline.signal);
        const defaultModel =
          config.transcription.defaultsByProvider.get(runtime.id) ?? runtime.config.defaultModel;
        const routeModels = config.transcription.routes
          .filter((route) => route.provider === runtime.id)
          .map((route) => route.model);
        const modelsForProvider = routeModels.length > 0 ? routeModels : [defaultModel];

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

        return {
          provider: runtime.id,
          kind: runtime.config.kind,
          configured,
          state,
          ...(state === "cooldown" && earliestReadyAt !== undefined
            ? { cooldownUntil: new Date(earliestReadyAt).toISOString() }
            : {}),
          defaultModel,
        };
      }),
    );

    checkDeadline(deadline, options.signal);
    const status: RouterTranscriptionStatus = {
      providers,
      catalog: config.transcription.catalog.map((entry) => ({ ...entry })),
      routes: config.transcription.routes.map((route) => ({ ...route })),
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
