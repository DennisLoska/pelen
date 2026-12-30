import { matchesModel } from "./config.js";
import { supportsCapability, type LadderCapability } from "./capabilities.js";
import {
  classifyDiscoveredModel,
  classifyDiscoveredSttModel,
  getDiscoveredModelMetadata,
  supportsGenerateContent,
} from "./discovery-metadata.js";
import { PelenError } from "./errors.js";
import { listNativeModels, type NativeModel } from "./lmstudio-models.js";
import { listKnownModels } from "./models.js";
import {
  DEFAULT_ANTHROPIC_BASE_URL,
  DEFAULT_GEMINI_BASE_URL,
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENCODE_GO_ANTHROPIC_BASE_URL,
  DEFAULT_OPENCODE_GO_OPENAI_BASE_URL,
  resolveOpenCodeProtocol,
} from "./providers/index.js";
import type { RuntimeProvider } from "./providers/index.js";
import { cancellable, createDeadline } from "./router/deadline.js";
import {
  KNOWN_TRANSCRIPTION_MODELS,
  type TranscriptionModelDefinition,
} from "./transcription-models.js";
import type {
  Clock,
  DiscoveredCatalogModel,
  ModelCapabilities,
  ModelDefinition,
  ProviderId,
  ProviderModelDiscovery,
  ProviderModelDiscoveryIssue,
  ProviderModelDiscoveryOptions,
  Route,
  RouterModelSettings,
  Transport,
} from "./types.js";

const DEADLINE_MS = 5_000;
/** The native LM Studio listing is optional, so a hanging one must not hold up `/v1/models`. */
const NATIVE_GRACE_MS = 500;
const FRESH_MS = 300_000;
const STALE_MS = 900_000;
const REFRESH_INTERVAL_MS = 5_000;
const FAILURE_BACKOFF_MS = 30_000;
const MAX_RETRY_AFTER_MS = 60_000;
const NON_CHAT_MODEL = /(?:^(?:text-embedding|whisper|tts|dall-e|gpt-image|omni-moderation|text-moderation|babbage|davinci|sora)-|(?:^|[-_/.:])embeddings?(?:$|[-_/.:\d]))/i;
const CAPABILITY_RECORD: Record<keyof ModelCapabilities, true> = {
  jsonSchema: true,
  jsonObject: true,
  tools: true,
  images: true,
  files: true,
  audioInput: true,
  videoInput: true,
  temperature: true,
  promptCache: true,
  promptCacheKey: true,
};
const CAPABILITY_KEYS = Object.keys(CAPABILITY_RECORD) as readonly (keyof ModelCapabilities)[];

const SHA256_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotateRight(word: number, bits: number): number {
  return (word >>> bits) | (word << (32 - bits));
}

function sha256(bytes: Uint8Array): string {
  const size = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(size);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const data = new DataView(padded.buffer);
  data.setBigUint64(size - 8, BigInt(bytes.length) * 8n);

  const state = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19] as const;
  let hash: readonly number[] = state;
  const words = new Uint32Array(64);
  for (let offset = 0; offset < size; offset += 64) {
    for (let i = 0; i < 16; i += 1) words[i] = data.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const earlier = words[i - 15]!;
      const later = words[i - 2]!;
      const small0 = rotateRight(earlier, 7) ^ rotateRight(earlier, 18) ^ (earlier >>> 3);
      const small1 = rotateRight(later, 17) ^ rotateRight(later, 19) ^ (later >>> 10);
      words[i] = words[i - 16]! + small0 + words[i - 7]! + small1;
    }

    let [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = hash;
    for (let i = 0; i < 64; i += 1) {
      const big1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choose = (e & f) ^ (~e & g);
      const first = h + big1 + choose + SHA256_CONSTANTS[i]! + words[i]!;
      const big0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      h = g;
      g = f;
      f = e;
      e = (d + first) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (first + big0 + majority) >>> 0;
    }
    hash = [a, b, c, d, e, f, g, h].map((word, i) => (hash[i]! + word) >>> 0);
  }
  return hash.map(word => word.toString(16).padStart(8, "0")).join("");
}

async function hashCredential(credential: string): Promise<string> {
  const bytes = new TextEncoder().encode(credential);
  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined) return sha256(bytes);
  const digest = await subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function usesDefaultEndpoint(value: string | undefined, defaultURL: string): boolean {
  const configured = value?.trim().replace(/\/+$/, "");
  return !configured || configured === defaultURL;
}

function knownCatalog(provider: RuntimeProvider): readonly ModelDefinition[] {
  const { config } = provider;
  const usesDefaults = config.kind === "openai" ? usesDefaultEndpoint(config.baseURL, DEFAULT_OPENAI_BASE_URL)
    : config.kind === "anthropic" ? usesDefaultEndpoint(config.baseURL, DEFAULT_ANTHROPIC_BASE_URL)
    : config.kind === "gemini" ? usesDefaultEndpoint(config.baseURL, DEFAULT_GEMINI_BASE_URL)
    : config.kind === "opencode-go" &&
      usesDefaultEndpoint(config.openaiBaseURL, DEFAULT_OPENCODE_GO_OPENAI_BASE_URL) &&
      usesDefaultEndpoint(config.anthropicBaseURL, DEFAULT_OPENCODE_GO_ANTHROPIC_BASE_URL);
  if (!usesDefaults || config.kind === "custom" || config.kind === "openai-compatible") return [];
  return listKnownModels({ provider: config.kind, lifecycle: "current" })
    .map(({ id, label }) => ({ id, name: label }));
}

function eligibleModels(
  provider: RuntimeProvider,
  models: readonly ModelDefinition[],
  source: DiscoveredCatalogModel["source"],
): readonly DiscoveredCatalogModel[] {
  const { config } = provider;
  const declared = new Map(config.models?.map(model => [model.id, model]));
  const eligible = new Map<string, DiscoveredCatalogModel>();
  for (const model of models) {
    if (typeof model?.id !== "string" || model.id.length === 0 || model.id !== model.id.trim()) continue;
    const { id } = model;
    const configured = declared.get(id);
    if (!supportsGenerateContent(config.kind, model)) continue;
    const discoveredType = getDiscoveredModelMetadata(model)?.type?.toLowerCase();
    const isNonChatType = discoveredType === "embedding" || discoveredType === "embeddings";
    if ((NON_CHAT_MODEL.test(id) || isNonChatType) && configured === undefined && id !== config.defaultModel) continue;

    const preferred = eligible.get(id);
    let protocol = configured?.protocol ?? preferred?.protocol ?? model.protocol;
    try {
      if (!matchesModel(id, config.allow)) continue;
      if (config.kind === "opencode-go") protocol = resolveOpenCodeProtocol(config, id);
      else if (config.kind === "gemini") protocol = "google-gemini";
    } catch {
      continue;
    }

    const name = configured?.name ?? preferred?.name ?? model.name;
    const capabilities: ModelCapabilities = {};
    for (const key of CAPABILITY_KEYS) {
      const value = configured?.capabilities?.[key] ?? preferred?.capabilities?.[key] ?? model.capabilities?.[key];
      if (typeof value === "boolean") capabilities[key] = value;
    }
    eligible.set(id, {
      id,
      provider: provider.id,
      allowed: true,
      source,
      ...(typeof name === "string" ? { name } : {}),
      ...(protocol === "openai-chat" || protocol === "anthropic-messages" || protocol === "google-gemini" ? { protocol } : {}),
      ...(Object.keys(capabilities).length > 0 ? { capabilities } : {}),
    });
  }
  return [...eligible.values()];
}

type AdapterResult =
  | { models: readonly ModelDefinition[] }
  | { issue: ProviderModelDiscoveryIssue; retryAfterMs?: number };

function discoveryIssue(error: unknown): ProviderModelDiscoveryIssue {
  if (error instanceof PelenError) {
    if (error.code === "aborted" || error.code === "timeout") return "timeout";
    if (error.status === 401 || error.status === 403 || error.code === "auth") return "unauthorized";
    if (error.status === 404 || error.status === 405 || error.code === "unsupported_capability") return "unsupported";
    if (error.status === 429 || error.code === "rate_limited") return "rate_limited";
  }
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) return "timeout";
  return "unavailable";
}

async function queryAdapter(adapter: () => Transport, signal: AbortSignal): Promise<AdapterResult> {
  try {
    return await cancellable(async () => {
      const transport = adapter();
      if (transport.listModels === undefined) return { issue: "unsupported" };
      const models = await transport.listModels({ signal });
      if (!Array.isArray(models)) return { issue: "unavailable" };
      return { models };
    }, signal);
  } catch (error) {
    const issue = signal.aborted ? "timeout" : discoveryIssue(error);
    const retryAfterMs = issue === "rate_limited" && error instanceof PelenError ? error.retryAfterMs : undefined;
    return { issue, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) };
  }
}

/** @internal Live-discovered speech-to-text model entry from provider discovery. */
export interface DiscoveredTranscriptionModel {
  readonly id: string;
  readonly provider: ProviderId;
  readonly label: string;
  readonly description?: string;
  readonly source: "live" | "stale" | "catalog";
}

/** @internal Live speech-to-text model discovery outcome for one provider. */
export interface ProviderTranscriptionDiscovery {
  readonly provider: ProviderId;
  readonly models: readonly DiscoveredTranscriptionModel[];
  readonly issues: readonly ProviderModelDiscoveryIssue[];
  readonly checkedAt: string | null;
  readonly source: "live" | "stale" | "catalog";
}

/** @internal Live-discovered embedding or image model from provider discovery. */
export interface DiscoveredCapabilityModel {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly source: "live" | "stale" | "catalog";
  /** Reported only by servers with a native model API (LM Studio). */
  readonly loaded?: boolean;
}

/** @internal Embedding or image discovery outcome for one provider. */
export interface ProviderCapabilityDiscovery {
  readonly provider: ProviderId;
  readonly models: readonly DiscoveredCapabilityModel[];
  readonly issues: readonly ProviderModelDiscoveryIssue[];
  readonly checkedAt: string | null;
  readonly source: "live" | "stale" | "catalog";
}

/** @internal Shared model discovery controller for one Router; every capability reads the same probe. */
export interface ProviderDiscoveryController {
  readonly listProviderModels: RouterModelSettings["listProviderModels"];
  listProviderTranscriptionModels(
    provider: ProviderId,
    options?: ProviderModelDiscoveryOptions,
  ): Promise<ProviderTranscriptionDiscovery>;
  getCachedTranscriptionModels(provider: ProviderId): ProviderTranscriptionDiscovery | undefined;
  listProviderCapabilityModels(
    capability: LadderCapability,
    provider: ProviderId,
    options?: ProviderModelDiscoveryOptions,
  ): Promise<ProviderCapabilityDiscovery>;
  getCachedCapabilityModels(
    capability: LadderCapability,
    provider: ProviderId,
  ): ProviderCapabilityDiscovery | undefined;
}

function knownTranscriptionMap(
  kind: RuntimeProvider["config"]["kind"],
): ReadonlyMap<string, TranscriptionModelDefinition> {
  if (kind === "openai") {
    return new Map(KNOWN_TRANSCRIPTION_MODELS.openai.map((entry) => [entry.id, entry]));
  }
  if (kind === "gemini") {
    return new Map(KNOWN_TRANSCRIPTION_MODELS.gemini.map((entry) => [entry.id, entry]));
  }
  return new Map();
}

function eligibleTranscriptionModels(
  provider: RuntimeProvider,
  models: readonly ModelDefinition[],
  source: "live" | "stale" | "catalog",
): readonly DiscoveredTranscriptionModel[] {
  const { config } = provider;
  const known = knownTranscriptionMap(config.kind);
  const declared = new Map(config.models?.map((model) => [model.id, model]));
  const discovered = new Map<string, DiscoveredTranscriptionModel>();
  for (const model of models) {
    if (typeof model?.id !== "string" || model.id.length === 0 || model.id !== model.id.trim()) {
      continue;
    }
    const metadata = getDiscoveredModelMetadata(model);
    if (!classifyDiscoveredSttModel(config.kind, model, metadata)) {
      continue;
    }
    if (discovered.has(model.id)) continue;
    const knownEntry = known.get(model.id);
    const configured = declared.get(model.id);
    const label =
      knownEntry?.label ??
      configured?.name ??
      metadata?.displayName ??
      model.name ??
      model.id;
    discovered.set(model.id, {
      id: model.id,
      provider: provider.id,
      label,
      ...(knownEntry?.description !== undefined ? { description: knownEntry.description } : {}),
      source,
    });
  }
  return [...discovered.values()];
}

function eligibleCapabilityModels(
  capability: LadderCapability,
  provider: RuntimeProvider,
  models: readonly ModelDefinition[],
  native: readonly NativeModel[] = [],
): readonly DiscoveredCapabilityModel[] {
  const { config } = provider;
  if (!supportsCapability(capability, config)) return [];
  const discovered = new Map<string, DiscoveredCapabilityModel>();
  const nativeById = new Map(native.map((model) => [model.id, model]));
  for (const model of models) {
    if (typeof model?.id !== "string" || model.id.length === 0 || model.id !== model.id.trim()) continue;
    // LM Studio's own model type beats every heuristic; its embedding models are added below.
    if (discovered.has(model.id) || nativeById.has(model.id)) continue;
    const metadata = getDiscoveredModelMetadata(model);
    if (!classifyDiscoveredModel(capability, config.kind, model, metadata)) continue;
    const configured = config.models?.find((entry) => entry.id === model.id);
    discovered.set(model.id, {
      id: model.id,
      label: configured?.name ?? metadata?.displayName ?? model.name ?? model.id,
      source: "live",
    });
  }
  if (capability === "embedding") {
    for (const { id, label, embedding, loaded } of nativeById.values()) {
      if (embedding) discovered.set(id, { id, label, source: "live", loaded });
    }
  }
  return [...discovered.values()];
}

interface ProbeBundle {
  readonly chat: ProviderModelDiscovery;
  readonly stt: ProviderTranscriptionDiscovery;
  readonly embedding: ProviderCapabilityDiscovery;
  readonly image: ProviderCapabilityDiscovery;
}

interface Inventory {
  at: number;
  bundle: ProbeBundle;
}

interface InFlight {
  expiresAt: number;
  result: Promise<ProbeBundle>;
}

interface Scope {
  hash: string;
  inFlight: Map<boolean, InFlight>;
  refreshAfter: number;
  retryAfter: number;
  failureBackoffUntil: number;
  latestCompleted: number;
  success?: Inventory;
  lastResult?: ProbeBundle;
}

function copyResult(result: ProviderModelDiscovery): ProviderModelDiscovery {
  return {
    ...result,
    issues: [...result.issues],
    models: result.models.map(model => ({
      ...model,
      ...(model.capabilities !== undefined ? { capabilities: { ...model.capabilities } } : {}),
    })),
  };
}

function copyBucket<T extends ProviderTranscriptionDiscovery | ProviderCapabilityDiscovery>(result: T): T {
  return {
    ...result,
    issues: [...result.issues],
    models: result.models.map((model) => ({ ...model })),
  };
}

function copyBundle(bundle: ProbeBundle): ProbeBundle {
  return {
    chat: copyResult(bundle.chat),
    stt: copyBucket(bundle.stt),
    embedding: copyBucket(bundle.embedding),
    image: copyBucket(bundle.image),
  };
}

function staleBucket<T extends ProviderTranscriptionDiscovery | ProviderCapabilityDiscovery>(
  prior: T,
  issues: readonly ProviderModelDiscoveryIssue[],
): T {
  return {
    ...prior,
    models: prior.models.map((model) => ({ ...model, source: "stale" })),
    issues: [...issues],
    source: "stale",
  };
}

interface ProviderDiscoveryEntry {
  probe(options?: ProviderModelDiscoveryOptions): Promise<ProbeBundle>;
  /** The last successful probe while it is still usable; never performs I/O. */
  cached(): ProbeBundle | undefined;
}

function providerDiscovery(
  provider: RuntimeProvider,
  clock: Clock,
): ProviderDiscoveryEntry {
  let scope: Scope | undefined;
  let customSuccess: Inventory | undefined;
  let customLatestCompleted = 0;
  let credentialLookup = 0;
  let appliedCredential = 0;
  let attemptNumber = 0;
  const timeoutMs = Math.min(DEADLINE_MS, provider.config.timeoutMs ?? Infinity);

  function fallback(issues: readonly ProviderModelDiscoveryIssue[]): ProbeBundle {
    const { defaultModel, models = [] } = provider.config;
    const empty = (): ProviderCapabilityDiscovery => ({
      provider: provider.id,
      models: [],
      issues: [...issues],
      checkedAt: null,
      source: "catalog",
    });
    return {
      chat: {
        provider: provider.id,
        models: eligibleModels(provider, [{ id: defaultModel }, ...models, ...knownCatalog(provider)], "catalog"),
        issues: [...issues],
        checkedAt: null,
      },
      stt: {
        provider: provider.id,
        models: [],
        issues: [...issues],
        checkedAt: null,
        source: "catalog",
      },
      embedding: empty(),
      image: empty(),
    };
  }

  const probe = async ({ signal, refresh = false }: ProviderModelDiscoveryOptions = {}): Promise<ProbeBundle> => {
    const expiresAt = performance.now() + timeoutMs;
    const deadline = createDeadline(timeoutMs, provider.config.kind === "custom" ? signal : undefined);
    const lookup = ++credentialLookup;
    let currentAttempt = 0;
    let ownsDeadline = true;
    const clearCustomCacheOnAbort =
      provider.config.kind === "custom"
        ? () => {
            if (currentAttempt === 0 || currentAttempt > customLatestCompleted) {
              if (currentAttempt > 0) customLatestCompleted = currentAttempt;
              customSuccess = undefined;
            }
          }
        : undefined;
    if (clearCustomCacheOnAbort !== undefined) {
      if (deadline.signal.aborted) {
        clearCustomCacheOnAbort();
      } else {
        deadline.signal.addEventListener("abort", clearCustomCacheOnAbort, { once: true });
      }
    }
    try {
      const credential = await cancellable(async () => {
        const key = await provider.credential();
        if (deadline.signal.aborted || signal?.aborted) throw new PelenError("timeout");
        const hash = key === undefined ? undefined : await hashCredential(key);
        return { key, hash };
      }, signal === undefined ? deadline.signal : AbortSignal.any([deadline.signal, signal]));

      if (deadline.signal.aborted || signal?.aborted) {
        if (provider.config.kind === "custom") customSuccess = undefined;
        return fallback(["timeout"]);
      }
      const { key, hash } = credential;
      // Earlier lookups can finish after a rotation. They cannot change the active scope.
      if (lookup >= appliedCredential) {
        appliedCredential = lookup;
        if (scope?.hash !== hash) {
          scope = hash === undefined ? undefined : {
            hash,
            inFlight: new Map(),
            refreshAfter: -Infinity,
            retryAfter: -Infinity,
            failureBackoffUntil: -Infinity,
            latestCompleted: 0,
          };
        }
      }
      if (key === undefined && provider.config.kind !== "custom") return fallback(["unconfigured"]);

      const active = scope?.hash === hash ? scope : undefined;
      const now = clock.now();
      const fresh = active?.success;
      if (!refresh && fresh !== undefined && now - fresh.at < FRESH_MS) {
        return copyBundle(fresh.bundle);
      }

      let pending = active?.inFlight.get(refresh);
      if (pending === undefined) {
        if (active !== undefined && active.lastResult !== undefined &&
            (now < active.retryAfter ||
              (!refresh && now < active.failureBackoffUntil) ||
              (refresh && now < active.refreshAfter))) {
          if (active.lastResult.chat.checkedAt !== null && active.lastResult.chat !== fresh?.bundle.chat &&
              (fresh === undefined || now - fresh.at >= STALE_MS)) {
            return fallback(active.lastResult.chat.issues);
          }
          return copyBundle(active.lastResult);
        }

        const attempt = ++attemptNumber;
        currentAttempt = attempt;
        if (refresh && active !== undefined) active.refreshAfter = now + REFRESH_INTERVAL_MS;
        const result = (async (): Promise<ProbeBundle> => {
          const nativeAbort = new AbortController();
          const nativeSignal = AbortSignal.any([deadline.signal, nativeAbort.signal]);
          const nativeListing = cancellable(
            () => listNativeModels(provider.config, key, nativeSignal),
            nativeSignal,
          ).catch(() => undefined);
          const probes = await Promise.all(
            provider.discoveryAdapters(key).map(adapter => queryAdapter(adapter, deadline.signal)),
          );
          // The native listing only enriches the embedding bucket, so it may not hold up a finished probe.
          const useful = probes.some(probe => "models" in probe);
          const grace = setTimeout(() => nativeAbort.abort(), useful ? NATIVE_GRACE_MS : 0);
          const native = await nativeListing.finally(() => clearTimeout(grace));
          const inventories = probes.flatMap(probe => "models" in probe ? [probe.models] : []);
          const issues = [...new Set(probes.flatMap(probe => "issue" in probe ? [probe.issue] : []))];
          const unauthorized = issues.includes("unauthorized");
          const at = clock.now();
          const prior = active?.success;

          let outcome: ProbeBundle;
          if (inventories.length > 0) {
            const flattened = inventories.flat();
            const checkedAt = new Date(at).toISOString();
            const bucket = (capability: LadderCapability): ProviderCapabilityDiscovery => ({
              provider: provider.id,
              models: eligibleCapabilityModels(capability, provider, flattened, native),
              issues,
              checkedAt,
              source: "live",
            });
            outcome = {
              chat: {
                provider: provider.id,
                models: eligibleModels(provider, flattened, "live"),
                issues,
                checkedAt,
              },
              stt: {
                provider: provider.id,
                models: eligibleTranscriptionModels(provider, flattened, "live"),
                issues,
                checkedAt,
                source: "live",
              },
              embedding: bucket("embedding"),
              image: bucket("image"),
            };
          } else if (prior !== undefined && at - prior.at < STALE_MS && !unauthorized &&
              issues.some(issue => issue === "rate_limited" || issue === "timeout" || issue === "unavailable")) {
            outcome = {
              chat: {
                ...prior.bundle.chat,
                models: prior.bundle.chat.models.map(model => ({
                  ...model,
                  ...(model.capabilities !== undefined ? { capabilities: { ...model.capabilities } } : {}),
                  source: "stale",
                })),
                issues: [...issues],
              },
              stt: staleBucket(prior.bundle.stt, issues),
              embedding: staleBucket(prior.bundle.embedding, issues),
              image: staleBucket(prior.bundle.image, issues),
            };
          } else {
            outcome = fallback(issues);
          }

          if (provider.config.kind === "custom") {
            if (attempt > customLatestCompleted) {
              customLatestCompleted = attempt;
              customSuccess = inventories.length > 0 ? { at, bundle: outcome } : undefined;
            }
          } else if (active !== undefined && scope === active) {
            for (const probe of probes) {
              if ("issue" in probe && probe.retryAfterMs !== undefined && Number.isFinite(probe.retryAfterMs)) {
                active.retryAfter = Math.max(active.retryAfter, at + Math.min(MAX_RETRY_AFTER_MS, probe.retryAfterMs));
              }
            }
            if (unauthorized) {
              // Detach outstanding attempts so they cannot restore an evicted inventory.
              scope = {
                ...active,
                inFlight: new Map(),
                failureBackoffUntil: -Infinity,
                latestCompleted: attempt,
                lastResult: fallback(issues),
              };
              delete scope.success;
              delete active.success;
            } else if (attempt >= active.latestCompleted) {
              active.latestCompleted = attempt;
              active.lastResult = outcome;
              if (inventories.length > 0) {
                active.failureBackoffUntil = -Infinity;
                active.success = { at, bundle: outcome };
              } else {
                if (issues.includes("unsupported")) {
                  delete active.success;
                }
                if (
                  issues.some((issue) => issue === "timeout" || issue === "unavailable" || issue === "unsupported")
                ) {
                  active.failureBackoffUntil = Math.max(active.failureBackoffUntil, at + FAILURE_BACKOFF_MS);
                }
              }
            }
          }
          return outcome;
        })().finally(() => {
          active?.inFlight.delete(refresh);
          deadline.dispose();
        });

        pending = { expiresAt, result };
        active?.inFlight.set(refresh, pending);
        ownsDeadline = false;
      }

      // The shared operation owns its deadline. Only an earlier waiter deadline
      // or this caller's abort can settle a waiter before the shared result.
      const waiterSignal = pending.expiresAt > expiresAt
        ? (signal === undefined ? deadline.signal : AbortSignal.any([deadline.signal, signal]))
        : signal;
      return copyBundle(await (waiterSignal === undefined
        ? pending.result
        : cancellable(() => pending.result, waiterSignal)));
    } catch {
      if (clearCustomCacheOnAbort !== undefined) {
        clearCustomCacheOnAbort();
      }
      return fallback([signal?.aborted || deadline.signal.aborted ? "timeout" : "unavailable"]);
    } finally {
      if (clearCustomCacheOnAbort !== undefined) {
        deadline.signal.removeEventListener("abort", clearCustomCacheOnAbort);
      }
      if (ownsDeadline) deadline.dispose();
    }
  };

  return {
    probe,
    cached() {
      const success = provider.config.kind === "custom" ? customSuccess : scope?.success;
      if (success === undefined) return undefined;
      const age = clock.now() - success.at;
      if (age >= STALE_MS) return undefined;
      // Same rule as `probe()`: a success stays live while it is fresh, even after a failed refresh.
      if (age < FRESH_MS) return copyBundle(success.bundle);
      const { chat, stt, embedding, image } = success.bundle;
      return copyBundle({
        chat,
        stt: staleBucket(stt, stt.issues),
        embedding: staleBucket(embedding, embedding.issues),
        image: staleBucket(image, image.issues),
      });
    },
  };
}

/** Checks registration, the Allowlist and OpenCode protocol rules. Never performs I/O. */
export function allowsRoute(
  providers: ReadonlyMap<ProviderId, RuntimeProvider>,
  route: Route,
): boolean {
  const provider = providers.get(route.provider);
  if (provider === undefined) return false;
  if (typeof route.model !== "string" || route.model.length === 0 || route.model !== route.model.trim()) return false;
  try {
    if (!matchesModel(route.model, provider.config.allow)) return false;
    if (provider.config.kind === "opencode-go") resolveOpenCodeProtocol(provider.config, route.model);
    return true;
  } catch {
    return false;
  }
}

export function createProviderDiscovery(
  providers: ReadonlyMap<ProviderId, RuntimeProvider>,
  clock: Clock,
): ProviderDiscoveryController {
  const lookups = new Map(
    [...providers].map(([id, provider]) => [id, providerDiscovery(provider, clock)] as const),
  );
  return {
    async listProviderModels(provider, options) {
      const lookup = lookups.get(provider);
      if (lookup === undefined) throw new PelenError("invalid_request");
      return (await lookup.probe(options)).chat;
    },
    async listProviderTranscriptionModels(provider, options) {
      const lookup = lookups.get(provider);
      if (lookup === undefined) throw new PelenError("invalid_request");
      return (await lookup.probe(options)).stt;
    },
    getCachedTranscriptionModels(provider) {
      return lookups.get(provider)?.cached()?.stt;
    },
    async listProviderCapabilityModels(capability, provider, options) {
      const lookup = lookups.get(provider);
      if (lookup === undefined) throw new PelenError("invalid_request");
      return (await lookup.probe(options))[capability];
    },
    getCachedCapabilityModels(capability, provider) {
      return lookups.get(provider)?.cached()?.[capability];
    },
  };
}

export function createModelDiscovery(
  providers: ReadonlyMap<ProviderId, RuntimeProvider>,
  clock: Clock,
): RouterModelSettings["listProviderModels"] {
  return createProviderDiscovery(providers, clock).listProviderModels;
}
