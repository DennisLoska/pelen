/**
 * Known Transcription Models: static catalog of curated speech-to-text models shipped by pelen.
 *
 * Pure data with zero imports so it runs unchanged on Node, Bun, Deno, edge workers, and browsers.
 *
 * @module
 */

/** Built-in provider kinds with curated Known Transcription Models. */
export type KnownTranscriptionProvider = "openai" | "gemini";

/** Metadata describing a speech-to-text model supported for audio transcription. */
export interface TranscriptionModelDefinition {
  /** Provider ID or built-in provider kind that serves this transcription model. */
  readonly provider: string;
  /** Model ID sent to the provider's transcription API. */
  readonly id: string;
  /** Human-readable display label. */
  readonly label: string;
  /** Optional concise description of accuracy, speed, or cost trade-offs. */
  readonly description?: string;
  /** Whether this is the provider's default transcription model when none is specified. */
  readonly default?: boolean;
}

/** Shape of {@link KNOWN_TRANSCRIPTION_MODELS}: curated speech-to-text models by provider kind. */
export interface KnownTranscriptionModelsTable {
  /** OpenAI Audio Transcriptions models (`openai()`). */
  readonly openai: readonly TranscriptionModelDefinition[];
  /** Google Gemini multimodal transcription models (`gemini()`). */
  readonly gemini: readonly TranscriptionModelDefinition[];
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
}

const OPENAI_TRANSCRIPTION_MODELS: readonly TranscriptionModelDefinition[] = [
  {
    provider: "openai",
    id: "gpt-4o-mini-transcribe",
    label: "GPT-4o mini Transcribe",
    description: "Fast, low-cost speech-to-text.",
    default: true,
  },
  {
    provider: "openai",
    id: "gpt-4o-transcribe",
    label: "GPT-4o Transcribe",
    description: "High-accuracy speech-to-text.",
  },
  {
    provider: "openai",
    id: "whisper-1",
    label: "Whisper v2",
    description: "OpenAI Whisper v2 transcription model.",
  },
];

const GEMINI_TRANSCRIPTION_MODELS: readonly TranscriptionModelDefinition[] = [
  {
    provider: "gemini",
    id: "gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    description: "Fast multimodal audio transcription.",
    default: true,
  },
  {
    provider: "gemini",
    id: "gemini-2.5-flash-lite",
    label: "Gemini 2.5 Flash-Lite",
    description: "Lightweight, low-cost audio transcription.",
  },
];

/**
 * Curated speech-to-text models for built-in providers that support audio transcription,
 * keyed by provider kind. Deep-frozen.
 *
 * Anthropic is intentionally excluded because it does not offer a speech-to-text API.
 *
 * @example
 * ```ts
 * import { KNOWN_TRANSCRIPTION_MODELS } from "@pelen/kit/ai";
 *
 * const defaultOpenAiStt = KNOWN_TRANSCRIPTION_MODELS.openai.find((model) => model.default);
 * console.log(defaultOpenAiStt?.id);
 * ```
 */
export const KNOWN_TRANSCRIPTION_MODELS: KnownTranscriptionModelsTable = deepFreeze({
  openai: OPENAI_TRANSCRIPTION_MODELS,
  gemini: GEMINI_TRANSCRIPTION_MODELS,
});
