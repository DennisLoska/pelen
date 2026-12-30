import { normalizeGeminiModelId } from "./transports/google-gemini-content.js";
import type { ModelCapabilities, ModelDefinition, ProviderConfig } from "./types.js";

/**
 * Sanitized discovery metadata extracted from live provider `/models` responses.
 * Stored out-of-band in a WeakMap so `ModelDefinition` serialization stays untouched.
 *
 * @internal
 */
export interface DiscoveredModelMetadata {
  readonly type?: string;
  readonly task?: string;
  readonly tasks?: readonly string[];
  readonly capabilities?: Readonly<Record<string, boolean | string>> | readonly string[];
  readonly modalities?: readonly string[];
  readonly inputModalities?: readonly string[];
  readonly outputModalities?: readonly string[];
  readonly endpoints?: readonly string[];
  readonly supportedGenerationMethods?: readonly string[];
  readonly displayName?: string;
}

const discoveryMetadataMap = new WeakMap<ModelDefinition, DiscoveredModelMetadata>();

const MAX_DISPLAY_NAME_LEN = 120;
const MAX_LIST_ITEMS = 32;
const MAX_TOKEN_LEN = 120;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function cleanString(value: unknown, maxLen = MAX_TOKEN_LEN): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen || hasControlChar(trimmed)) {
    return undefined;
  }
  return trimmed;
}

function cleanStringArray(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const entry of value) {
    if (out.length >= MAX_LIST_ITEMS) break;
    const cleaned = cleanString(entry);
    if (cleaned !== undefined) out.push(cleaned);
  }
  return out.length > 0 ? out : undefined;
}

function cleanCapabilities(
  value: unknown,
): Readonly<Record<string, boolean | string>> | readonly string[] | undefined {
  if (Array.isArray(value)) {
    return cleanStringArray(value);
  }
  if (!isRecord(value)) return undefined;
  const out: Record<string, boolean | string> = {};
  let count = 0;
  for (const [key, entry] of Object.entries(value)) {
    if (count >= MAX_LIST_ITEMS) break;
    if (key === "__proto__" || key.length === 0 || key.length > MAX_TOKEN_LEN) continue;
    if (typeof entry === "boolean") {
      Object.defineProperty(out, key, {
        value: entry,
        enumerable: true,
        writable: false,
        configurable: true,
      });
      count += 1;
    } else {
      const cleaned = cleanString(entry);
      if (cleaned !== undefined) {
        Object.defineProperty(out, key, {
          value: cleaned,
          enumerable: true,
          writable: false,
          configurable: true,
        });
        count += 1;
      }
    }
  }
  return count > 0 ? out : undefined;
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_]+/g, "-");
}

function cleanTypeField(raw: unknown): string | undefined {
  const cleaned = cleanString(raw);
  if (cleaned === undefined) return undefined;
  // Ignore generic OpenAI/Anthropic envelope discriminants ("model").
  if (cleaned.toLowerCase() === "model") return undefined;
  return cleaned;
}

function extractCommonDiscoveryMetadata(
  item: Record<string, unknown>,
  allowNameAsDisplayName: boolean,
): DiscoveredModelMetadata | undefined {
  const type =
    cleanTypeField(item.type) ??
    cleanTypeField(item.model_type) ??
    cleanTypeField(item.modelType) ??
    cleanTypeField(item.category) ??
    cleanTypeField(item.kind);
  const task =
    cleanString(item.task) ??
    cleanString(item.pipeline_tag) ??
    cleanString(item.pipelineTag);
  const tasks = cleanStringArray(item.tasks);
  const capabilities = cleanCapabilities(item.capabilities);
  const modalities = Array.isArray(item.modalities) ? cleanStringArray(item.modalities) : undefined;
  const modalitiesObj = isRecord(item.modalities) ? item.modalities : undefined;
  const architectureObj = isRecord(item.architecture) ? item.architecture : undefined;
  const inputModalities =
    cleanStringArray(item.input_modalities) ??
    cleanStringArray(item.inputModalities) ??
    cleanStringArray(modalitiesObj?.input) ??
    cleanStringArray(architectureObj?.input_modalities) ??
    cleanStringArray(architectureObj?.inputModalities);
  const outputModalities =
    cleanStringArray(item.output_modalities) ??
    cleanStringArray(item.outputModalities) ??
    cleanStringArray(modalitiesObj?.output) ??
    cleanStringArray(architectureObj?.output_modalities) ??
    cleanStringArray(architectureObj?.outputModalities);
  const endpoints =
    cleanStringArray(item.endpoints) ??
    cleanStringArray(item.supported_endpoints) ??
    cleanStringArray(item.supportedEndpoints);
  const displayName =
    cleanString(item.display_name, MAX_DISPLAY_NAME_LEN) ??
    cleanString(item.displayName, MAX_DISPLAY_NAME_LEN) ??
    (allowNameAsDisplayName ? cleanString(item.name, MAX_DISPLAY_NAME_LEN) : undefined);

  const meta: DiscoveredModelMetadata = {
    ...(type !== undefined ? { type } : {}),
    ...(task !== undefined ? { task } : {}),
    ...(tasks !== undefined ? { tasks } : {}),
    ...(capabilities !== undefined ? { capabilities } : {}),
    ...(modalities !== undefined ? { modalities } : {}),
    ...(inputModalities !== undefined ? { inputModalities } : {}),
    ...(outputModalities !== undefined ? { outputModalities } : {}),
    ...(endpoints !== undefined ? { endpoints } : {}),
    ...(displayName !== undefined ? { displayName } : {}),
  };
  return Object.keys(meta).length > 0 ? meta : undefined;
}

/**
 * Extracts explicit type, task, modality, capability, endpoint, and display-name fields
 * from an OpenAI or OpenAI-compatible `/v1/models` item without retaining secrets or raw payloads.
 *
 * @internal
 */
export function extractOpenAIDiscoveryMetadata(item: Record<string, unknown>): DiscoveredModelMetadata | undefined {
  return extractCommonDiscoveryMetadata(item, true);
}

/**
 * Extracts generation methods, display name, and any explicit modality/capability fields
 * from a Gemini `/v1beta/models` item. Never treats Gemini's `models/<id>` resource `name`
 * as a display label.
 *
 * @internal
 */
export function extractGeminiDiscoveryMetadata(item: Record<string, unknown>): DiscoveredModelMetadata | undefined {
  const base = extractCommonDiscoveryMetadata(item, false);
  const supportedGenerationMethods = cleanStringArray(item.supportedGenerationMethods);
  const meta: DiscoveredModelMetadata = {
    ...(base ?? {}),
    ...(supportedGenerationMethods !== undefined ? { supportedGenerationMethods } : {}),
  };
  return Object.keys(meta).length > 0 ? meta : undefined;
}

/** Attaches internal discovery metadata to a `ModelDefinition` instance. @internal */
export function attachDiscoveredModelMetadata(
  model: ModelDefinition,
  metadata: DiscoveredModelMetadata | undefined,
): ModelDefinition {
  if (metadata !== undefined) {
    discoveryMetadataMap.set(model, metadata);
  }
  return model;
}

/** Reads previously attached internal discovery metadata for a `ModelDefinition`. @internal */
export function getDiscoveredModelMetadata(
  model: ModelDefinition,
): DiscoveredModelMetadata | undefined {
  return discoveryMetadataMap.get(model);
}

const STT_CAPABILITY_KEYS = new Set([
  "transcription",
  "audio-transcription",
  "audiotranscription",
  "stt",
  "asr",
  "speech-to-text",
  "speechtotext",
  "automatic-speech-recognition",
  "automaticspeechrecognition",
]);

const STT_TOKENS = new Set([
  "asr",
  "stt",
  "transcription",
  "transcribe",
  "audio-transcription",
  "speech-to-text",
  "speech2text",
  "automatic-speech-recognition",
]);

const NON_STT_TASK_TOKENS = new Set([
  "text-generation",
  "chat",
  "chat-completion",
  "chat-completions",
  "completion",
  "completions",
  "llm",
  "vlm",
  "tts",
  "text-to-speech",
  "speech-synthesis",
  "audio-generation",
  "feature-extraction",
  "embedding",
  "embeddings",
  "image-generation",
  "text-to-image",
  "image-to-text",
  "image-text-to-text",
  "visual-question-answering",
  "video-generation",
  "moderation",
  "rerank",
  "reranker",
  "reranking",
  "audio-classification",
  "translation",
  "summarization",
]);

const NON_STT_TYPES = new Set([
  "llm",
  "vlm",
  "chat",
  "completion",
  "completions",
  "text",
  "text-generation",
  "embedding",
  "embeddings",
  "embed",
  "tts",
  "text-to-speech",
  "speech-synthesis",
  "audio-generation",
  "image",
  "images",
  "image-generation",
  "vision",
  "video",
  "video-generation",
  "moderation",
  "rerank",
  "reranker",
  "classifier",
  "classification",
]);

const EXCLUDED_NON_STT_ID_PATTERNS: readonly RegExp[] = [
  /(?:^|[-_/.:])(?:text-)?embed(?:ding)?s?(?:$|[-_/.:\d])/i,
  /(?:^|[-_/.:])(?:bge|e5|nomic-embed|mxbai-embed|gte)(?:$|[-_/.:\d])/i,
  /(?:^|[-_/.:])(?:tts|text-to-speech|speech-synthesis|kokoro|orpheus|chatterbox|xtts|bark|piper)(?:$|[-_/.:\d])/i,
  /(?:^|[-_/.:])moderation(?:$|[-_/.:\d])/i,
  /(?:^|[-_/.:])(?:dall-e|gpt-image|imagen|sora|veo|flux|stable-diffusion|sdxl|midjourney)(?:$|[-_/.:\d])/i,
  /(?:^|[-_/.:])(?:realtime|audio-preview)(?:$|[-_/.:\d])/i,
  /(?:^|[-_/.:])rerank(?:er)?(?:$|[-_/.:\d])/i,
];

const STT_ID_PATTERNS: readonly RegExp[] = [
  /(?:^|[-_/.:])transcri(?:be|ber|bing|ption)(?:$|[-_/.:\d])/i,
  /(?:^|[-_/.:])whisper(?:$|[-_/.:\d]|large|medium|small|base|tiny|turbo|v\d)/i,
  /(?:^|[-_/.:])(?:fun)?asr(?:$|[-_/.:\d])/i,
  /(?:^|[-_/.:])(?:stt|speech[-_]?to[-_]?text|speech2text)(?:$|[-_/.:\d])/i,
  /(?:^|[-_/.:])parakeet(?:$|[-_/.:\d])/i,
  /(?:^|[-_/.:])voxtral(?:$|[-_/.:\d])/i,
  /(?:^|[-_/.:])sense[-_]?voice(?:$|[-_/.:\d]|small|large|base|tiny)/i,
  /(?:^|[-_/.:])moonshine(?:$|[-_/.:\d])/i,
  /(?:^|[-_/.:])canary(?:$|[-_/.:\d])/i,
  /(?:^|[-_/.:])wav2vec(?:2)?(?:$|[-_/.:\d])/i,
];

const GEMINI_NON_STT_ID_PATTERNS: readonly RegExp[] = [
  /(?:^|[-_/.:])(?:image|imagen|veo|tts|robotics|computer-use|deep-research|live|aqa|gemma|learnlm|bison|gecko)(?:$|[-_/.:\d])/i,
  /^gemini-1\.0(?:$|[-_.])|^gemini-pro(?:-vision)?$/i,
];

const GEMINI_AUDIO_CAPABLE_ID_RE = /^gemini-(?:1\.5|[2-9]\d*(?:\.\d+)?)(?:$|[-_.])/i;

function isExcludedNonSttId(id: string): boolean {
  return EXCLUDED_NON_STT_ID_PATTERNS.some((pattern) => pattern.test(id));
}

function matchesSttIdPattern(id: string): boolean {
  return STT_ID_PATTERNS.some((pattern) => pattern.test(id));
}

function hasAudioModality(list: readonly string[]): boolean {
  return list.some((entry) => {
    const token = normalizeToken(entry);
    return token === "audio" || token === "speech";
  });
}

function isAudioOnlyModalities(list: readonly string[]): boolean {
  return list.length > 0 && list.every((entry) => {
    const token = normalizeToken(entry);
    return token === "audio" || token === "speech";
  });
}

function hasTextModality(list: readonly string[]): boolean {
  return list.some((entry) => normalizeToken(entry) === "text");
}

function isTranscriptionEndpoint(endpoint: string): boolean {
  const normalized = endpoint.trim().toLowerCase().replace(/^\/+|\/+$/g, "");
  return (
    normalized === "audio/transcriptions" ||
    normalized.endsWith("/audio/transcriptions") ||
    normalized === "audio/translations" ||
    normalized.endsWith("/audio/translations") ||
    normalized === "transcriptions" ||
    normalized === "audio-transcriptions"
  );
}

type MetadataVerdict = "stt" | "non-stt" | "unknown";

function classifyFromMetadata(
  id: string,
  metadata: DiscoveredModelMetadata | undefined,
  modelCapabilities: ModelCapabilities | undefined,
): MetadataVerdict {
  // 1. Explicit boolean capability flags.
  if (metadata?.capabilities !== undefined && !Array.isArray(metadata.capabilities)) {
    let sawExplicitFalse = false;
    for (const [rawKey, rawVal] of Object.entries(metadata.capabilities)) {
      const key = normalizeToken(rawKey);
      if (STT_CAPABILITY_KEYS.has(key)) {
        if (rawVal === true) return "stt";
        if (rawVal === false) sawExplicitFalse = true;
      }
    }
    if (sawExplicitFalse) return "non-stt";
  }
  if (modelCapabilities?.audioInput === false) {
    return "non-stt";
  }

  if (metadata === undefined) return "unknown";

  // 2. Explicit supported endpoint enumeration.
  if (metadata.endpoints !== undefined && metadata.endpoints.length > 0) {
    return metadata.endpoints.some(isTranscriptionEndpoint) ? "stt" : "non-stt";
  }

  // 3. Explicit task / pipeline_tag / capabilities string list.
  const taskTokens: string[] = [];
  if (metadata.task !== undefined) taskTokens.push(normalizeToken(metadata.task));
  if (metadata.tasks !== undefined) {
    for (const t of metadata.tasks) taskTokens.push(normalizeToken(t));
  }
  if (Array.isArray(metadata.capabilities)) {
    for (const c of metadata.capabilities) taskTokens.push(normalizeToken(c));
  }
  if (taskTokens.length > 0) {
    if (taskTokens.some((token) => STT_TOKENS.has(token))) return "stt";
    if (taskTokens.some((token) => NON_STT_TASK_TOKENS.has(token))) return "non-stt";
  }

  // 4. Explicit model type field.
  if (metadata.type !== undefined) {
    const normalizedType = normalizeToken(metadata.type);
    if (STT_TOKENS.has(normalizedType)) return "stt";
    if (NON_STT_TYPES.has(normalizedType)) return "non-stt";
    if (normalizedType === "audio") {
      const outputOnlyAudio =
        metadata.outputModalities !== undefined &&
        hasAudioModality(metadata.outputModalities) &&
        (metadata.inputModalities === undefined || !hasAudioModality(metadata.inputModalities));
      if (outputOnlyAudio || isExcludedNonSttId(id)) return "non-stt";
      return "stt";
    }
  }

  // 5. Explicit modality lists.
  if (metadata.inputModalities !== undefined && metadata.inputModalities.length > 0) {
    if (!hasAudioModality(metadata.inputModalities)) return "non-stt";
    if (isAudioOnlyModalities(metadata.inputModalities)) {
      if (
        metadata.outputModalities !== undefined &&
        hasAudioModality(metadata.outputModalities) &&
        !hasTextModality(metadata.outputModalities)
      ) {
        return "non-stt";
      }
      if (!isExcludedNonSttId(id)) return "stt";
    }
    return "unknown";
  }
  if (metadata.modalities !== undefined && metadata.modalities.length > 0) {
    if (!hasAudioModality(metadata.modalities)) return "non-stt";
    if (isAudioOnlyModalities(metadata.modalities) && !isExcludedNonSttId(id)) {
      return "stt";
    }
    return "unknown";
  }

  return "unknown";
}

/**
 * Classifies whether a live-discovered model supports speech-to-text transcription.
 * Explicit provider metadata takes precedence over model ID family heuristics.
 *
 * @internal
 */
export function classifyDiscoveredSttModel(
  providerKind: ProviderConfig["kind"],
  model: ModelDefinition,
  metadata: DiscoveredModelMetadata | undefined = getDiscoveredModelMetadata(model),
): boolean {
  const id = model.id;
  if (typeof id !== "string" || id.length === 0 || id !== id.trim()) {
    return false;
  }

  if (providerKind === "anthropic" || providerKind === "opencode-go") {
    return false;
  }

  if (providerKind === "gemini") {
    try {
      normalizeGeminiModelId(id);
    } catch {
      return false;
    }
    if (
      metadata?.supportedGenerationMethods !== undefined &&
      !metadata.supportedGenerationMethods.includes("generateContent")
    ) {
      return false;
    }
  }

  const verdict = classifyFromMetadata(id, metadata, model.capabilities);
  if (verdict === "stt") return true;
  if (verdict === "non-stt") return false;

  if (isExcludedNonSttId(id)) {
    return false;
  }

  if (providerKind === "gemini") {
    if (GEMINI_NON_STT_ID_PATTERNS.some((pattern) => pattern.test(id))) {
      return false;
    }
    return GEMINI_AUDIO_CAPABLE_ID_RE.test(id) || matchesSttIdPattern(id);
  }

  return matchesSttIdPattern(id);
}

interface CapabilityRules {
  /** Tokens accepted in type, task, tasks and capability fields. */
  readonly tokens: ReadonlySet<string>;
  readonly endpoint: RegExp;
  /** Gemini `supportedGenerationMethods` that can serve the capability. */
  readonly geminiMethods: readonly string[];
  readonly id: RegExp;
}

const CAPABILITY_RULES: Readonly<Record<"embedding" | "image", CapabilityRules>> = {
  embedding: {
    tokens: new Set([
      "embed", "embedding", "embeddings", "text-embedding", "text-embeddings", "feature-extraction",
      "sentence-similarity",
    ]),
    endpoint: /(?:^|\/)embeddings\/*$/i,
    geminiMethods: ["embedContent", "batchEmbedContents"],
    id: /(?:^|[-_/.:])(?:(?:text-)?embed(?:ding)?s?|bge|e5|gte|nomic-embed|mxbai-embed)(?:$|[-_/.:\d])/i,
  },
  image: {
    tokens: new Set(["image", "images", "image-generation", "text-to-image", "image-to-image", "diffusion"]),
    endpoint: /(?:^|\/)images\/(?:generations|edits)\/*$/i,
    geminiMethods: ["generateContent", "predict"],
    id: /(?:^|[-_/.:])(?:dall-e|gpt-image|chatgpt-image|imagen|nano-banana|flux|stable-diffusion|sdxl|midjourney|qwen-image|z-image)(?:$|[-_/.:\d])|^gemini-.*-image(?:$|[-_.:])/i,
  },
};

/** Types and tasks that rule a model out for embedding and image generation unless a rule token is also present. */
function isOtherKind(token: string): boolean {
  return NON_STT_TYPES.has(token) || NON_STT_TASK_TOKENS.has(token) || STT_TOKENS.has(token);
}

/**
 * Classifies whether a live-discovered model embeds text or generates images.
 * Explicit provider metadata takes precedence over model ID family heuristics.
 *
 * @internal
 */
export function classifyDiscoveredModel(
  capability: "embedding" | "image",
  providerKind: ProviderConfig["kind"],
  model: ModelDefinition,
  metadata: DiscoveredModelMetadata | undefined = getDiscoveredModelMetadata(model),
): boolean {
  if (providerKind === "anthropic" || (providerKind === "opencode-go" && capability !== "embedding")) return false;
  const rules = CAPABILITY_RULES[capability];

  if (providerKind === "gemini") {
    const methods = metadata?.supportedGenerationMethods;
    if (methods !== undefined && !methods.some((method) => rules.geminiMethods.includes(method))) return false;
    return rules.id.test(model.id) || (capability === "embedding" && methods !== undefined);
  }

  if (metadata?.endpoints !== undefined) return metadata.endpoints.some((endpoint) => rules.endpoint.test(endpoint));
  if (capability === "image" && metadata?.outputModalities?.some((entry) => normalizeToken(entry) === "image")) {
    return true;
  }
  const kinds = [metadata?.type, metadata?.task, ...(metadata?.tasks ?? [])]
    .flatMap((token) => (token === undefined ? [] : [normalizeToken(token)]));
  // `{ type: "vlm", capabilities: { images: true } }` reads images; it does not generate them.
  const readsImages = !kinds.some((token) => rules.tokens.has(token)) && kinds.some(isOtherKind);
  const claims = (token: string): boolean =>
    rules.tokens.has(token) && !(readsImages && (token === "image" || token === "images"));
  const flags = metadata?.capabilities;
  if (flags !== undefined && !Array.isArray(flags)) {
    const values = Object.entries(flags).flatMap(([key, value]) =>
      claims(normalizeToken(key)) && typeof value === "boolean" ? [value] : []);
    if (values.length > 0) return values.includes(true);
  }
  const listed = Array.isArray(flags) ? (flags as readonly string[]).map(normalizeToken) : [];
  const tokens = [...kinds, ...listed];
  if (tokens.some(claims)) return true;
  if (tokens.some(isOtherKind)) return false;
  // Rerankers share family names with embedding models but return scores, not vectors.
  if (/rerank/i.test(model.id)) return false;
  return rules.id.test(model.id);
}

/** Whether a Gemini listing entry can chat. Other providers do not report generation methods. @internal */
export function supportsGenerateContent(providerKind: ProviderConfig["kind"], model: ModelDefinition): boolean {
  const methods = getDiscoveredModelMetadata(model)?.supportedGenerationMethods;
  return providerKind !== "gemini" || methods === undefined || methods.includes("generateContent");
}
