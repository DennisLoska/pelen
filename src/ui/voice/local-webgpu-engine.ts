import { getOwner, onCleanup } from "solid-js";
import {
  decodeAudioBlobToPcm,
  extractParakeetLogMelFeatures,
  extractWhisperLogMelFeatures,
} from "./audio-dsp.js";
import {
  createDefaultModelStore,
  detectLocalVoiceRuntime,
  downloadLocalModel,
  getLocalVoiceModel,
} from "./local-models.js";
import type {
  LocalModelDownloadProgress,
  LocalModelStore,
  LocalVoiceModel,
  LocalVoiceRuntimeInfo,
  ParakeetTdtModelConfig,
  VoiceTranscriptionResult,
  WhisperModelConfig,
} from "./types.js";

/** Supported numeric tensor element types used by local STT models. */
export type OnnxTensorDtype = "float32" | "int32" | "int64";

/** Minimal structural shape matching `onnxruntime-web`'s `Tensor`. */
export interface OnnxTensorLike {
  /** Element data type. */
  readonly type?: string;
  /** Underlying typed array or string buffer. */
  readonly data:
    | Float32Array
    | Int32Array
    | BigInt64Array
    | readonly string[]
    | ArrayLike<number | bigint | string>;
  /** Tensor dimension sizes. */
  readonly dims: readonly number[];
}

/** Minimal structural metadata for a session input. */
export interface OnnxInputMetadataLike {
  /** Input tensor name (present in `onnxruntime-web` array metadata). */
  readonly name?: string;
  /** Optional input element type (for example `"int64"` or `"int32"`). */
  readonly type?: string;
}

/** Minimal structural shape matching `onnxruntime-web`'s `InferenceSession`. */
export interface OnnxInferenceSessionLike {
  /** Ordered list of input tensor names expected by the session. */
  readonly inputNames?: readonly string[];
  /** Ordered list of output tensor names produced by the session. */
  readonly outputNames?: readonly string[];
  /** Optional metadata as `onnxruntime-web`'s array or a record keyed by input name. */
  readonly inputMetadata?:
    | readonly OnnxInputMetadataLike[]
    | Readonly<Record<string, OnnxInputMetadataLike>>;
  /** Runs inference on the provided input tensors and resolves output tensors. */
  run(feeds: Record<string, OnnxTensorLike>): Promise<Record<string, OnnxTensorLike>>;
  /** Releases underlying WASM/WebGPU allocations when supported. */
  release?: () => Promise<void> | void;
}

/** Session creation options compatible with `onnxruntime-web`. */
export interface OnnxSessionCreateOptionsLike {
  /** Execution providers ordered by preference. */
  executionProviders?: readonly string[];
  /** Graph optimization level supported by ONNX Runtime. */
  graphOptimizationLevel?: "disabled" | "basic" | "extended" | "all";
}

/** Minimal structural shape matching `onnxruntime-web` module exports. */
export interface OnnxRuntimeWebLike {
  /** Optional runtime environment configuration (for example `env.wasm.proxy`). */
  readonly env?: {
    /** WebAssembly execution provider configuration. */
    wasm?: {
      /** When `true`, offloads WASM session creation and inference to ONNX Runtime's Web Worker. */
      proxy?: boolean;
      /** Worker thread count when cross-origin isolated. */
      numThreads?: number;
    };
  };
  /** `Tensor` constructor matching `new ort.Tensor(type, data, dims)` overloads. */
  readonly Tensor: {
    /** Creates a numeric float32/int32 tensor. */
    new (type: "float32" | "int32", data: Float32Array | Int32Array, dims: readonly number[]): OnnxTensorLike;
    /** Creates an int64 tensor. */
    new (type: "int64", data: BigInt64Array, dims: readonly number[]): OnnxTensorLike;
  };
  /** `InferenceSession.create` factory for loading ONNX model bytes. */
  readonly InferenceSession: {
    /** Creates an inference session from ONNX model bytes and execution provider options. */
    create(
      modelBytes: Uint8Array,
      options?: OnnxSessionCreateOptionsLike,
    ): Promise<OnnxInferenceSessionLike>;
  };
}

/** Parsed vocabulary table for NeMo Parakeet TDT SentencePiece tokens. */
export interface ParakeetVocab {
  /** Token string indexed by numeric token ID. */
  readonly tokens: readonly string[];
  /** Token ID assigned to `<blk>`. */
  readonly blankTokenId: number;
}

/** Parsed tokenizer table for Whisper Hugging Face `tokenizer.json`. */
export interface WhisperTokenizer {
  /** Token string indexed by numeric token ID. */
  readonly idToToken: readonly string[];
  /** Set of special token IDs stripped during text decoding. */
  readonly specialTokenIds: ReadonlySet<number>;
  /** Mapping from BCP-47 base language code (for example `"en"`, `"de"`) to language token ID. */
  readonly languageTokenIds: Readonly<Record<string, number>>;
}

/** Parameters for {@link runParakeetTdtGreedyDecode}. */
export interface ParakeetTdtDecodeParams {
  /** Flattened encoder output in `[1, encoderHiddenSize, maxFrames]` layout. */
  encoderOutputs: Float32Array;
  /** Channel size (`1024` for Parakeet TDT 0.6B v2). */
  encoderHiddenSize: number;
  /** Encoder-reported valid output length before clamping. */
  encodedLength: number;
  /** Total frame dimension of `encoderOutputs`. */
  maxFrames: number;
  /** Loaded `decoder_joint` ONNX session. */
  decoderSession: OnnxInferenceSessionLike;
  /** Factory creating backend tensors. */
  createTensor: (
    dtype: OnnxTensorDtype,
    data: Float32Array | Int32Array | BigInt64Array,
    dims: readonly number[],
  ) => OnnxTensorLike;
  /** Vocabulary size excluding duration logits (includes `<blk>`). */
  vocabSize: number;
  /** Token ID reserved for `<blk>`. */
  blankTokenId: number;
  /** Discrete frame-skip durations indexed by duration logit argmax. */
  durations: readonly number[];
  /** Number of LSTM layers in the decoder prediction network. */
  decoderLayers: number;
  /** Hidden dimension of each decoder LSTM layer. */
  decoderHiddenSize: number;
  /** Upper bound on non-blank emissions per encoder frame. */
  maxTokensPerStep: number;
  /** Element type expected for `targets` and `target_length`. @default "int32" */
  targetDtype?: "int32" | "int64";
  /** Optional abort signal checked between decoding steps. @default undefined */
  signal?: AbortSignal;
}

/** Result returned by {@link runParakeetTdtGreedyDecode}. */
export interface ParakeetTdtDecodeResult {
  /** Emitted non-blank token IDs. */
  readonly tokenIds: number[];
  /** Duration skip predicted for each emitted token. */
  readonly tokenDurations: number[];
}

/** Parameters for {@link runWhisperGreedyDecode}. */
export interface WhisperDecodeParams {
  /** Flattened Whisper log-mel input in `[1, numMels, numFrames]` layout. */
  inputFeatures: Float32Array;
  /** Mel bin count (`80`). */
  numMels: number;
  /** Frame count (`3000`). */
  numFrames: number;
  /** Loaded Whisper encoder ONNX session. */
  encoderSession: OnnxInferenceSessionLike;
  /** Loaded Whisper decoder ONNX session. */
  decoderSession: OnnxInferenceSessionLike;
  /** Factory creating backend tensors. */
  createTensor: (
    dtype: OnnxTensorDtype,
    data: Float32Array | Int32Array | BigInt64Array,
    dims: readonly number[],
  ) => OnnxTensorLike;
  /** Initial prompt token IDs (`[bos, lang, transcribe, no_timestamps]`). */
  promptTokenIds: readonly number[];
  /** `<|endoftext|>` stop token ID. */
  eosTokenId: number;
  /** Maximum total sequence length including prompt tokens. */
  maxTokens: number;
  /** Optional abort signal checked between decoding steps. @default undefined */
  signal?: AbortSignal;
}

/** Options for {@link createLocalWebGpuEngine}. */
export interface LocalWebGpuEngineOptions {
  /**
   * Default catalog model ID or metadata entry.
   * @default "parakeet-tdt-0.6b-v2-int8"
   */
  model?: string | LocalVoiceModel;
  /** Custom model cache store. @default undefined */
  store?: LocalModelStore;
  /** Custom `fetch` implementation forwarded to {@link downloadLocalModel}. @default undefined */
  fetchFn?: typeof fetch;
  /** Pre-loaded `onnxruntime-web` module bypassing dynamic import. @default undefined */
  ort?: OnnxRuntimeWebLike;
  /** Custom loader for `onnxruntime-web` (useful in Vite apps and tests). */
  loadOrt?: () => Promise<OnnxRuntimeWebLike>;
  /** Custom audio decoder converting a `Blob` into 16 kHz mono PCM. */
  decodeAudio?: (blob: Blob, sampleRate: number) => Promise<Float32Array>;
  /** Custom runtime detector overriding {@link detectLocalVoiceRuntime}. */
  detectRuntime?: () => Promise<LocalVoiceRuntimeInfo>;
  /** Automatically download missing model files during `transcribe()`. @default false */
  autoDownload?: boolean;
  /**
   * Automatically enable `ort.env.wasm.proxy = true` in browsers with Web Worker
   * support so WASM inference runs off the main UI thread.
   * @default true
   */
  enableWasmProxy?: boolean;
  /** Called with byte-level download progress when downloading model files. */
  onDownloadProgress?: (progress: LocalModelDownloadProgress) => void;
}

/** Options accepted by {@link LocalWebGpuEngine.transcribe}. */
export interface LocalTranscribeOptions {
  /** Optional BCP-47 language hint (used by multilingual Whisper models). @default undefined */
  language?: string;
  /** Optional abort signal cancelling download or decoding. @default undefined */
  signal?: AbortSignal;
  /** Override model ID for this call. @default undefined */
  model?: string | LocalVoiceModel;
}

/** Handle returned by {@link createLocalWebGpuEngine}. */
export interface LocalWebGpuEngine {
  /** Detects WebGPU vs WASM fallback capabilities for this environment. */
  detectRuntime(): Promise<LocalVoiceRuntimeInfo>;
  /** Returns the currently selected {@link LocalVoiceModel}. */
  getModel(): LocalVoiceModel;
  /** Selects a different model from {@link LOCAL_VOICE_MODELS} or custom metadata. */
  setModel(model: string | LocalVoiceModel): void;
  /** Returns the model ID whose ONNX sessions are currently loaded, or `null`. */
  getLoadedModelId(): string | null;
  /** Returns the execution provider used by the loaded sessions, or `null`. */
  getActiveExecutionProvider(): "webgpu" | "wasm" | null;
  /** Downloads all files for the active (or specified) model into the cache store. */
  downloadModel(
    options?: { model?: string | LocalVoiceModel; signal?: AbortSignal; force?: boolean; onProgress?: (progress: LocalModelDownloadProgress) => void },
  ): Promise<void>;
  /** Transcribes an audio `Blob` or pre-decoded 16 kHz mono `Float32Array`. */
  transcribe(
    input: Blob | Float32Array,
    options?: LocalTranscribeOptions,
  ): Promise<VoiceTranscriptionResult>;
  /** Releases loaded ONNX inference sessions without deleting cached files. */
  unload(): Promise<void>;
  /** Releases sessions and prevents further lazy loads. */
  dispose(): Promise<void>;
}

const ONNX_RUNTIME_SPECIFIER = "onnxruntime-web";

/**
 * Dynamically imports the optional `onnxruntime-web` peer dependency.
 *
 * @returns Resolves to the loaded {@link OnnxRuntimeWebLike} module.
 * @remarks Rejects with an `Error` explaining how to supply `ort` or
 * `loadOrt: () => import("onnxruntime-web")` in bundled browser apps when the
 * bare specifier cannot be resolved dynamically.
 * @example
 * ```ts
 * import { loadOnnxRuntimeWeb } from "@pelen/kit/ui";
 *
 * async function load() {
 *   return await loadOnnxRuntimeWeb();
 * }
 * ```
 */
export async function loadOnnxRuntimeWeb(): Promise<OnnxRuntimeWebLike> {
  try {
    // Variable specifier keeps optional onnxruntime-web out of Vite/Rollup static graphs when absent.
    const raw = (await import(/* @vite-ignore */ ONNX_RUNTIME_SPECIFIER)) as
      | (Partial<OnnxRuntimeWebLike> & { default?: Partial<OnnxRuntimeWebLike> })
      | undefined;
    const mod =
      typeof raw?.Tensor === "function" && typeof raw?.InferenceSession?.create === "function"
        ? raw
        : raw?.default;
    if (typeof mod?.Tensor !== "function" || typeof mod?.InferenceSession?.create !== "function") {
      throw new Error("Loaded onnxruntime-web module is missing Tensor or InferenceSession.create.");
    }
    return mod as OnnxRuntimeWebLike;
  } catch (err) {
    const detail = err instanceof Error && err.message ? ` (${err.message})` : "";
    throw new Error(
      `Optional dependency "onnxruntime-web" could not be loaded${detail}. Install it with "npm install onnxruntime-web"; in Vite/Rollup browser apps pass "ort" or a "loadOrt" callback.`,
      { cause: err },
    );
  }
}

/**
 * Parses NeMo `vocab.txt` (`<token> <id>` per line) into a token table.
 *
 * @param vocabText - Raw UTF-8 contents of `vocab.txt`.
 * @param fallbackBlankTokenId - Fallback blank ID if `<blk>` is absent.
 * @returns A {@link ParakeetVocab} mapping IDs to token pieces and blank ID.
 * @example
 * ```ts
 * import { parseParakeetVocab } from "@pelen/kit/ui";
 *
 * const vocab = parseParakeetVocab("<unk> 0\n▁hello 1\n<blk> 2\n");
 * ```
 */
export function parseParakeetVocab(
  vocabText: string,
  fallbackBlankTokenId?: number,
): ParakeetVocab {
  const entries: Array<{ id: number; token: string }> = [];
  let maxId = -1;
  let blankTokenId = fallbackBlankTokenId ?? -1;

  for (const rawLine of vocabText.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line) {
      continue;
    }
    const splitIdx = line.lastIndexOf(" ");
    if (splitIdx <= 0) {
      continue;
    }
    const idStr = line.slice(splitIdx + 1).trim();
    const id = Number.parseInt(idStr, 10);
    if (!Number.isInteger(id) || id < 0) {
      continue;
    }
    const token = line.slice(0, splitIdx);
    entries.push({ id, token });
    if (id > maxId) {
      maxId = id;
    }
    if (token === "<blk>") {
      blankTokenId = id;
    }
  }

  const tokens = Array.from({ length: maxId + 1 }, () => "");
  for (const { id, token } of entries) {
    tokens[id] = token;
  }
  if (blankTokenId < 0) {
    blankTokenId = Math.max(0, tokens.length - 1);
  }
  return { tokens, blankTokenId };
}

/**
 * Decodes Parakeet TDT SentencePiece token IDs into readable text, expanding
 * word-boundary markers (`▁`) and removing spaces immediately before punctuation.
 *
 * @param tokenIds - Sequence of emitted token IDs.
 * @param vocab - Parsed {@link ParakeetVocab}.
 * @returns Trimmed decoded transcript string.
 * @example
 * ```ts
 * import { decodeParakeetTokens, parseParakeetVocab } from "@pelen/kit/ui";
 *
 * const vocab = parseParakeetVocab("<unk> 0\n▁Hello 1\n, 2\n▁world 3\n! 4\n<blk> 5");
 * decodeParakeetTokens([1, 2, 3, 4], vocab); // "Hello, world!"
 * ```
 */
export function decodeParakeetTokens(
  tokenIds: readonly number[],
  vocab: ParakeetVocab,
): string {
  let raw = "";
  for (const id of tokenIds) {
    if (id === vocab.blankTokenId) {
      continue;
    }
    const piece = vocab.tokens[id];
    if (!piece || piece === "<unk>" || piece === "<blk>" || piece === "<pad>") {
      continue;
    }
    raw += piece.replaceAll("\u2581", " ");
  }
  return raw
    .replace(/\s+([.,!?;:])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function buildGpt2ByteDecoder(): Map<string, number> {
  const bs: number[] = [];
  for (let b = 33; b <= 126; b += 1) bs.push(b);
  for (let b = 161; b <= 172; b += 1) bs.push(b);
  for (let b = 174; b <= 255; b += 1) bs.push(b);
  const cs = [...bs];
  let n = 0;
  for (let b = 0; b < 256; b += 1) {
    if (!bs.includes(b)) {
      bs.push(b);
      cs.push(256 + n);
      n += 1;
    }
  }
  const map = new Map<string, number>();
  for (let i = 0; i < bs.length; i += 1) {
    map.set(String.fromCharCode(cs[i]!), bs[i]!);
  }
  return map;
}

const GPT2_BYTE_DECODER = buildGpt2ByteDecoder();
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: false });
const UTF8_ENCODER = new TextEncoder();

/**
 * Parses a Hugging Face Whisper `tokenizer.json` file into ID-to-token and
 * special/language token lookup tables.
 *
 * @param jsonText - Raw JSON string of `tokenizer.json`.
 * @returns A {@link WhisperTokenizer} for decoding generated token IDs.
 * @example
 * ```ts
 * import { parseWhisperTokenizer } from "@pelen/kit/ui";
 *
 * const tokenizer = parseWhisperTokenizer('{"model":{"vocab":{"hello":1}},"added_tokens":[]}');
 * ```
 */
export function parseWhisperTokenizer(jsonText: string): WhisperTokenizer {
  const parsed = JSON.parse(jsonText) as {
    model?: { vocab?: Record<string, number> };
    added_tokens?: Array<{ id?: number; content?: string; special?: boolean }>;
  };

  let maxId = -1;
  const vocab = parsed.model?.vocab ?? {};
  for (const id of Object.values(vocab)) {
    if (typeof id === "number" && id > maxId) {
      maxId = id;
    }
  }
  const added = Array.isArray(parsed.added_tokens) ? parsed.added_tokens : [];
  for (const entry of added) {
    if (typeof entry.id === "number" && entry.id > maxId) {
      maxId = entry.id;
    }
  }

  const idToToken = Array.from({ length: maxId + 1 }, () => "");
  const specialTokenIds = new Set<number>();
  const languageTokenIds: Record<string, number> = {};

  for (const [token, id] of Object.entries(vocab)) {
    if (typeof id === "number" && id >= 0) {
      idToToken[id] = token;
    }
  }
  for (const entry of added) {
    if (typeof entry.id === "number" && entry.id >= 0 && typeof entry.content === "string") {
      idToToken[entry.id] = entry.content;
      if (entry.special !== false) {
        specialTokenIds.add(entry.id);
      }
      const langMatch = /^<\|([a-z]{2,3})\|>$/.exec(entry.content);
      if (langMatch?.[1]) {
        languageTokenIds[langMatch[1]] = entry.id;
      }
    }
  }

  return { idToToken, specialTokenIds, languageTokenIds };
}

/**
 * Decodes Whisper token IDs produced by greedy decoding into UTF-8 text using
 * GPT-2 byte-level BPE reversal while omitting special tokens.
 *
 * @param tokenIds - Generated Whisper token IDs.
 * @param tokenizer - Parsed {@link WhisperTokenizer}.
 * @returns Trimmed decoded transcript string.
 * @example
 * ```ts
 * import { decodeWhisperTokens, parseWhisperTokenizer } from "@pelen/kit/ui";
 *
 * const tok = parseWhisperTokenizer('{"model":{"vocab":{"Ġhi":10}},"added_tokens":[{"id":50257,"content":"<|endoftext|>","special":true}]}');
 * decodeWhisperTokens([10, 50257], tok); // "hi"
 * ```
 */
export function decodeWhisperTokens(
  tokenIds: readonly number[],
  tokenizer: WhisperTokenizer,
): string {
  const bytes: number[] = [];
  for (const id of tokenIds) {
    if (tokenizer.specialTokenIds.has(id)) {
      continue;
    }
    const token = tokenizer.idToToken[id];
    if (!token || /^<\|.*\|>$/.test(token)) {
      continue;
    }
    for (const ch of token) {
      const mapped = GPT2_BYTE_DECODER.get(ch);
      if (mapped !== undefined) {
        bytes.push(mapped);
      } else {
        for (const extra of UTF8_ENCODER.encode(ch)) {
          bytes.push(extra);
        }
      }
    }
  }
  return UTF8_DECODER.decode(new Uint8Array(bytes)).trim();
}

const FRAME_BUDGET_MS = 16;
const PARAKEET_MAX_CHUNK_SEC = 30;

function nowMs(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function yieldToMainThread(): Promise<void> {
  const g = globalThis as { scheduler?: { yield?: () => Promise<void> } };
  if (typeof g.scheduler?.yield === "function") {
    return g.scheduler.yield();
  }
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) {
    return;
  }
  const err = signal.reason instanceof Error ? signal.reason : new Error("Transcription aborted.");
  if (!(signal.reason instanceof Error)) {
    err.name = "AbortError";
  }
  throw err;
}

function toNumberArray(data: OnnxTensorLike["data"]): Float32Array {
  if (data instanceof Float32Array) {
    return data;
  }
  const out = new Float32Array(data.length);
  for (let i = 0; i < data.length; i += 1) {
    out[i] = Number(data[i] ?? 0);
  }
  return out;
}

function argmaxRange(data: Float32Array, start: number, end: number): number {
  let bestIdx = start;
  let bestVal = -Infinity;
  for (let i = start; i < end; i += 1) {
    const val = data[i]!;
    if (val > bestVal) {
      bestVal = val;
      bestIdx = i;
    }
  }
  return bestIdx - start;
}

function makeIntTensor(
  createTensor: ParakeetTdtDecodeParams["createTensor"],
  dtype: "int32" | "int64",
  values: readonly number[],
  dims: readonly number[],
): OnnxTensorLike {
  if (dtype === "int64") {
    return createTensor(
      "int64",
      BigInt64Array.from(values, (v) => BigInt(v)),
      dims,
    );
  }
  return createTensor("int32", Int32Array.from(values), dims);
}

function pickOutput(
  outputs: Record<string, OnnxTensorLike>,
  candidates: readonly string[],
  fallbackIndex = 0,
): OnnxTensorLike | undefined {
  for (const name of candidates) {
    if (name in outputs && outputs[name]) {
      return outputs[name];
    }
  }
  const values = Object.values(outputs);
  return values[fallbackIndex];
}

/**
 * Executes greedy Token-and-Duration Transducer (TDT) decoding over FastConformer
 * encoder outputs for NVIDIA Parakeet TDT models.
 *
 * Correctly preserves LSTM decoder states across blank frames, updates states
 * only on non-blank emissions, clamps overestimated encoder lengths to
 * `maxFrames`, advances by predicted TDT durations, and guards against
 * blank-with-duration-0 infinite loops and excessive emissions per frame.
 *
 * @param params - Encoder outputs, decoder session, tensor factory, and model config.
 * @returns Resolves to emitted non-blank token IDs and their predicted durations.
 * @example
 * ```ts
 * import type { ParakeetTdtDecodeParams } from "@pelen/kit/ui";
 * import { runParakeetTdtGreedyDecode } from "@pelen/kit/ui";
 *
 * declare const params: ParakeetTdtDecodeParams;
 * const result = await runParakeetTdtGreedyDecode(params);
 * ```
 */
export async function runParakeetTdtGreedyDecode(
  params: ParakeetTdtDecodeParams,
): Promise<ParakeetTdtDecodeResult> {
  const {
    encoderOutputs,
    encoderHiddenSize,
    maxFrames,
    decoderSession,
    createTensor,
    vocabSize,
    blankTokenId,
    durations,
    decoderLayers,
    decoderHiddenSize,
    maxTokensPerStep,
    signal,
  } = params;

  const targetDtype = params.targetDtype ?? "int32";
  // Low-precision INT8 encoders can overestimate encoded_lengths beyond maxFrames.
  const validFrames = Math.max(0, Math.min(Math.trunc(params.encodedLength), maxFrames));
  const stateSize = decoderLayers * decoderHiddenSize;
  const stateDims = [decoderLayers, 1, decoderHiddenSize] as const;

  let state1 = new Float32Array(stateSize);
  let state2 = new Float32Array(stateSize);
  let prevToken = blankTokenId;
  let frameIndex = 0;
  let tokensAtCurrentFrame = 0;

  const tokenIds: number[] = [];
  const tokenDurations: number[] = [];
  const frameSlice = new Float32Array(encoderHiddenSize);
  let lastYield = nowMs();

  while (frameIndex < validFrames) {
    throwIfAborted(signal);
    if (nowMs() - lastYield >= FRAME_BUDGET_MS) {
      await yieldToMainThread();
      lastYield = nowMs();
      throwIfAborted(signal);
    }

    for (let c = 0; c < encoderHiddenSize; c += 1) {
      frameSlice[c] = encoderOutputs[c * maxFrames + frameIndex] ?? 0;
    }

    const outputs = await decoderSession.run({
      encoder_outputs: createTensor("float32", frameSlice.slice(), [1, encoderHiddenSize, 1]),
      targets: makeIntTensor(createTensor, targetDtype, [prevToken], [1, 1]),
      target_length: makeIntTensor(createTensor, targetDtype, [1], [1]),
      input_states_1: createTensor("float32", state1, stateDims),
      input_states_2: createTensor("float32", state2, stateDims),
    });

    const logitsTensor = pickOutput(outputs, ["outputs", "logits"], 0);
    if (!logitsTensor) {
      throw new Error("Parakeet decoder_joint session returned no output logits tensor.");
    }
    const logits = toNumberArray(logitsTensor.data);
    const tokenEnd = Math.min(vocabSize, logits.length);
    if (tokenEnd === 0) {
      throw new Error("Parakeet decoder_joint logits tensor is empty.");
    }
    const predictedToken = argmaxRange(logits, 0, tokenEnd);

    let step = 1;
    if (logits.length > vocabSize && durations.length > 0) {
      const durationEnd = Math.min(logits.length, vocabSize + durations.length);
      const durationIdx = argmaxRange(logits, vocabSize, durationEnd);
      step = Math.max(0, Math.trunc(durations[durationIdx] ?? 1));
    }

    if (predictedToken !== blankTokenId) {
      tokenIds.push(predictedToken);
      tokenDurations.push(step);
      prevToken = predictedToken;
      tokensAtCurrentFrame += 1;
      const nextState1 = pickOutput(outputs, ["output_states_1"], 1);
      const nextState2 = pickOutput(outputs, ["output_states_2"], 2);
      if (nextState1) {
        state1 = toNumberArray(nextState1.data).slice();
      }
      if (nextState2) {
        state2 = toNumberArray(nextState2.data).slice();
      }
    }

    if (step > 0) {
      frameIndex += step;
      tokensAtCurrentFrame = 0;
    } else if (predictedToken === blankTokenId || tokensAtCurrentFrame >= maxTokensPerStep) {
      // Prevent stalling when blank emits duration 0 or a frame hits maxTokensPerStep.
      frameIndex += 1;
      tokensAtCurrentFrame = 0;
    }
  }

  return { tokenIds, tokenDurations };
}

/**
 * Executes greedy autoregressive decoding for Whisper encoder/decoder ONNX sessions.
 *
 * @param params - Log-mel features, encoder/decoder sessions, prompt tokens, and limits.
 * @returns Resolves to the generated token IDs (excluding the initial prompt).
 * @example
 * ```ts
 * import type { WhisperDecodeParams } from "@pelen/kit/ui";
 * import { runWhisperGreedyDecode } from "@pelen/kit/ui";
 *
 * declare const params: WhisperDecodeParams;
 * const ids = await runWhisperGreedyDecode(params);
 * ```
 */
export async function runWhisperGreedyDecode(
  params: WhisperDecodeParams,
): Promise<number[]> {
  const {
    inputFeatures,
    numMels,
    numFrames,
    encoderSession,
    decoderSession,
    createTensor,
    promptTokenIds,
    eosTokenId,
    maxTokens,
    signal,
  } = params;

  throwIfAborted(signal);
  const encOutputs = await encoderSession.run({
    input_features: createTensor("float32", inputFeatures, [1, numMels, numFrames]),
  });
  const hiddenStates = pickOutput(encOutputs, ["last_hidden_state", "encoder_hidden_states"], 0);
  if (!hiddenStates) {
    throw new Error("Whisper encoder session returned no hidden states tensor.");
  }

  const sequence = [...promptTokenIds];
  const generated: number[] = [];
  let lastYield = nowMs();

  while (sequence.length < maxTokens) {
    throwIfAborted(signal);
    if (nowMs() - lastYield >= FRAME_BUDGET_MS) {
      await yieldToMainThread();
      lastYield = nowMs();
      throwIfAborted(signal);
    }
    const decOutputs = await decoderSession.run({
      input_ids: createTensor("int64", BigInt64Array.from(sequence, (id) => BigInt(id)), [
        1,
        sequence.length,
      ]),
      encoder_hidden_states: hiddenStates,
    });
    const logitsTensor = pickOutput(decOutputs, ["logits"], 0);
    if (!logitsTensor) {
      throw new Error("Whisper decoder session returned no logits tensor.");
    }
    const logits = toNumberArray(logitsTensor.data);
    const dims = logitsTensor.dims;
    const vocabSize = Number(dims[dims.length - 1] ?? 0);
    if (vocabSize <= 0 || logits.length < vocabSize) {
      throw new Error("Whisper decoder logits tensor has invalid dimensions.");
    }
    const lastStepOffset = logits.length - vocabSize;
    const nextToken = argmaxRange(logits, lastStepOffset, logits.length);
    if (nextToken === eosTokenId) {
      break;
    }
    sequence.push(nextToken);
    generated.push(nextToken);
  }

  return generated;
}

interface LoadedModelBundle {
  readonly modelId: string;
  readonly executionProvider: "webgpu" | "wasm";
  readonly encoderSession: OnnxInferenceSessionLike;
  readonly decoderSession: OnnxInferenceSessionLike;
  readonly parakeetVocab?: ParakeetVocab;
  readonly whisperTokenizer?: WhisperTokenizer;
}

function resolveModel(model: string | LocalVoiceModel | undefined): LocalVoiceModel {
  if (!model) {
    const found = getLocalVoiceModel("parakeet-tdt-0.6b-v2-int8");
    if (!found) {
      throw new Error("Default local voice model is missing from LOCAL_VOICE_MODELS.");
    }
    return found;
  }
  if (typeof model === "string") {
    const found = getLocalVoiceModel(model);
    if (!found) {
      throw new Error(`Unknown local voice model "${model}".`);
    }
    return found;
  }
  return model;
}

function detectTargetDtype(session: OnnxInferenceSessionLike): "int32" | "int64" {
  const meta = session.inputMetadata;
  let type: string | undefined;
  if (Array.isArray(meta)) {
    const targetEntry = meta.find((entry) => entry?.name === "targets");
    type = targetEntry?.type;
  } else if (meta && typeof meta === "object") {
    type = (meta as Readonly<Record<string, OnnxInputMetadataLike>>).targets?.type;
  }
  return type && type.toLowerCase().includes("int64") ? "int64" : "int32";
}

function isDynamicInt8Quantization(quantization: string): boolean {
  const normalized = quantization.trim().toLowerCase();
  return (
    normalized === "int8" ||
    normalized === "uint8" ||
    normalized === "qint8" ||
    normalized === "quint8"
  );
}

function selectExecutionProvider(
  model: LocalVoiceModel,
  runtime: LocalVoiceRuntimeInfo,
): "webgpu" | "wasm" {
  if (runtime.executionProvider === "none") {
    throw new Error(runtime.statusMessage);
  }
  const int8Model = isDynamicInt8Quantization(model.quantization);
  if (runtime.executionProvider === "webgpu" && model.supportsWebGpu && !int8Model) {
    return "webgpu";
  }
  if (runtime.wasmSupported && model.supportsWasm) {
    return "wasm";
  }
  if ((int8Model || !model.supportsWebGpu) && model.supportsWasm && !runtime.wasmSupported) {
    throw new Error(
      `Model "${model.label}" (${model.quantization.toUpperCase()}) requires WebAssembly for accurate local inference, and WebAssembly is unavailable on this device.`,
    );
  }
  throw new Error(
    `Model "${model.label}" cannot run on this device: no compatible execution provider (WebGPU/WASM) is available.`,
  );
}

function resolveWhisperPrompt(
  config: WhisperModelConfig,
  tokenizer: WhisperTokenizer,
  language?: string,
): number[] {
  const baseLang = language?.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  const langToken =
    (baseLang && tokenizer.languageTokenIds[baseLang]) || config.englishTokenId;
  return [
    config.bosTokenId,
    langToken,
    config.transcribeTokenId,
    config.noTimestampsTokenId,
  ];
}

/**
 * Creates an in-browser local speech-to-text engine backed by `onnxruntime-web`
 * supporting both NVIDIA Parakeet TDT (recommended) and Whisper ONNX models
 * with automatic WebGPU-to-WASM fallback and persistent model caching.
 *
 * @param options - Model selection, cache store, optional `ort` loader, and callbacks.
 * @returns A {@link LocalWebGpuEngine} handle.
 * @remarks Dynamically imports `onnxruntime-web` only when transcribing unless
 * `ort` or `loadOrt` is supplied, keeping `openai` as the sole hard runtime dependency.
 * Dynamically quantized INT8 models (including the built-in Parakeet and Whisper INT8
 * catalog entries) are routed to the WASM execution provider because `onnxruntime-web`'s
 * WebGPU EP silently corrupts INT8 quantized operator graphs; float/FP16/Q4 models with
 * `supportsWebGpu: true` use WebGPU with automatic fallback to WASM.
 * Recordings longer than 30 seconds are automatically split into chunks so Parakeet
 * avoids quadratic attention slowdowns and Whisper transcribes past 30 seconds.
 * @example
 * ```ts
 * import { createLocalWebGpuEngine } from "@pelen/kit/ui";
 *
 * const engine = createLocalWebGpuEngine({ model: "parakeet-tdt-0.6b-v2-int8" });
 * const runtime = await engine.detectRuntime();
 * console.log(runtime.executionProvider);
 * ```
 */
export function createLocalWebGpuEngine(
  options: LocalWebGpuEngineOptions = {},
): LocalWebGpuEngine {
  interface LoadWaiter {
    aborted: boolean;
    resolve: (bundle: LoadedModelBundle) => void;
    reject: (err: unknown) => void;
    cleanup: () => void;
  }
  interface InFlightLoad {
    readonly modelId: string;
    readonly generation: number;
    readonly controller: AbortController;
    readonly waiters: Set<LoadWaiter>;
  }

  const store = options.store ?? createDefaultModelStore();
  let activeModel = resolveModel(options.model);
  let loaded: LoadedModelBundle | null = null;
  let loadGeneration = 0;
  let inFlightLoad: InFlightLoad | null = null;
  let ortModule: OnnxRuntimeWebLike | null = options.ort ?? null;
  let disposed = false;
  const activeBundleCounts = new WeakMap<LoadedModelBundle, number>();
  const deferredReleases = new Set<LoadedModelBundle>();

  const detectRuntime = (): Promise<LocalVoiceRuntimeInfo> =>
    options.detectRuntime ? options.detectRuntime() : detectLocalVoiceRuntime();

  const ensureOrt = async (): Promise<OnnxRuntimeWebLike> => {
    if (ortModule) {
      return ortModule;
    }
    const loader = options.loadOrt ?? loadOnnxRuntimeWeb;
    const loadedOrt = await loader();
    if (
      options.enableWasmProxy !== false &&
      typeof Worker === "function" &&
      loadedOrt.env?.wasm &&
      loadedOrt.env.wasm.proxy === undefined
    ) {
      try {
        loadedOrt.env.wasm.proxy = true;
      } catch {
        // Ignore read-only env objects supplied by custom runtimes.
      }
    }
    ortModule = loadedOrt;
    return ortModule;
  };

  const releaseBundle = async (bundle: LoadedModelBundle | null): Promise<void> => {
    if (!bundle) {
      return;
    }
    try {
      await bundle.encoderSession.release?.();
    } catch {
      // Ignore release errors during teardown.
    }
    try {
      await bundle.decoderSession.release?.();
    } catch {
      // Ignore release errors during teardown.
    }
  };

  const scheduleRelease = async (bundle: LoadedModelBundle | null): Promise<void> => {
    if (!bundle) {
      return;
    }
    if ((activeBundleCounts.get(bundle) ?? 0) > 0) {
      deferredReleases.add(bundle);
      return;
    }
    deferredReleases.delete(bundle);
    await releaseBundle(bundle);
  };

  const retainBundle = (bundle: LoadedModelBundle): void => {
    activeBundleCounts.set(bundle, (activeBundleCounts.get(bundle) ?? 0) + 1);
  };

  const releaseBundleUsage = async (bundle: LoadedModelBundle): Promise<void> => {
    const remaining = Math.max(0, (activeBundleCounts.get(bundle) ?? 1) - 1);
    activeBundleCounts.set(bundle, remaining);
    if (remaining === 0 && deferredReleases.has(bundle)) {
      deferredReleases.delete(bundle);
      await releaseBundle(bundle);
    }
  };

  const abortInFlightLoad = (load: InFlightLoad | null, reason: Error): void => {
    if (!load) {
      return;
    }
    load.controller.abort(reason);
    const waiters = [...load.waiters];
    load.waiters.clear();
    for (const waiter of waiters) {
      waiter.aborted = true;
      waiter.cleanup();
      waiter.reject(reason);
    }
  };

  const unload = async (): Promise<void> => {
    loadGeneration += 1;
    const superseded = inFlightLoad;
    inFlightLoad = null;
    abortInFlightLoad(
      superseded,
      new Error(
        disposed
          ? "Local WebGPU speech engine has been disposed."
          : "Local WebGPU model load was superseded by unload or model change.",
      ),
    );
    const previous = loaded;
    loaded = null;
    await scheduleRelease(previous);
  };

  const dispose = async (): Promise<void> => {
    disposed = true;
    await unload();
  };

  const downloadModel = async (
    dlOptions: {
      model?: string | LocalVoiceModel;
      signal?: AbortSignal;
      force?: boolean;
      onProgress?: (progress: LocalModelDownloadProgress) => void;
    } = {},
  ): Promise<void> => {
    const target = resolveModel(dlOptions.model ?? activeModel);
    const onProgress = dlOptions.onProgress ?? options.onDownloadProgress;
    await downloadLocalModel(target, {
      store,
      ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
      ...(dlOptions.signal ? { signal: dlOptions.signal } : {}),
      ...(dlOptions.force !== undefined ? { force: dlOptions.force } : {}),
      ...(onProgress ? { onProgress } : {}),
    });
  };

  const loadModelFiles = async (
    model: LocalVoiceModel,
    signal?: AbortSignal,
  ): Promise<Record<string, Uint8Array>> => {
    const files: Record<string, Uint8Array> = {};
    let missing = false;
    for (const file of model.files) {
      throwIfAborted(signal);
      const cached = await store.get(file.url);
      if (cached && cached.byteLength > 0) {
        files[file.role] = cached;
      } else {
        missing = true;
      }
    }
    if (!missing) {
      return files;
    }
    if (!options.autoDownload) {
      throw new Error(
        `Model "${model.label}" is not downloaded yet. Download it before transcribing locally.`,
      );
    }
    return await downloadLocalModel(model, {
      store,
      ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
      ...(signal ? { signal } : {}),
      ...(options.onDownloadProgress ? { onProgress: options.onDownloadProgress } : {}),
    });
  };

  const createSessionPair = async (
    ort: OnnxRuntimeWebLike,
    encoderBytes: Uint8Array,
    decoderBytes: Uint8Array,
    provider: "webgpu" | "wasm",
  ): Promise<{ encoder: OnnxInferenceSessionLike; decoder: OnnxInferenceSessionLike }> => {
    const sessionOpts: OnnxSessionCreateOptionsLike = {
      executionProviders: provider === "webgpu" ? ["webgpu", "wasm"] : ["wasm"],
      graphOptimizationLevel: "all",
    };
    const encoder = await ort.InferenceSession.create(encoderBytes, sessionOpts);
    try {
      const decoder = await ort.InferenceSession.create(decoderBytes, sessionOpts);
      return { encoder, decoder };
    } catch (err) {
      try {
        await encoder.release?.();
      } catch {
        // Ignore release errors when decoder fails to load.
      }
      throw err;
    }
  };

  const attachWaiter = (load: InFlightLoad, signal?: AbortSignal): Promise<LoadedModelBundle> => {
    if (signal?.aborted) {
      return Promise.reject(
        signal.reason instanceof Error
          ? signal.reason
          : Object.assign(new Error("Transcription aborted."), { name: "AbortError" }),
      );
    }
    return new Promise<LoadedModelBundle>((resolve, reject) => {
      let onAbort: (() => void) | undefined;
      const waiter: LoadWaiter = {
        aborted: false,
        resolve,
        reject,
        cleanup: () => {
          if (signal && onAbort) {
            signal.removeEventListener("abort", onAbort);
            onAbort = undefined;
          }
        },
      };
      if (signal) {
        onAbort = () => {
          if (waiter.aborted) {
            return;
          }
          waiter.aborted = true;
          waiter.cleanup();
          load.waiters.delete(waiter);
          if (load.waiters.size === 0 && inFlightLoad === load) {
            loadGeneration += 1;
            inFlightLoad = null;
            load.controller.abort(
              signal.reason instanceof Error
                ? signal.reason
                : Object.assign(new Error("Transcription aborted."), { name: "AbortError" }),
            );
          }
          waiter.reject(
            signal.reason instanceof Error
              ? signal.reason
              : Object.assign(new Error("Transcription aborted."), { name: "AbortError" }),
          );
        };
        signal.addEventListener("abort", onAbort, { once: true });
      }
      load.waiters.add(waiter);
    });
  };

  const runLoad = async (
    model: LocalVoiceModel,
    load: InFlightLoad,
    previous: LoadedModelBundle | null,
  ): Promise<void> => {
    const rejectRemaining = (err: unknown): void => {
      if (inFlightLoad === load) {
        inFlightLoad = null;
      }
      const waiters = [...load.waiters];
      load.waiters.clear();
      for (const waiter of waiters) {
        waiter.aborted = true;
        waiter.cleanup();
        waiter.reject(err);
      }
    };

    try {
      if (previous) {
        await scheduleRelease(previous);
      }
      if (disposed || load.generation !== loadGeneration || load.controller.signal.aborted) {
        throw new Error(
          disposed
            ? "Local WebGPU speech engine has been disposed."
            : "Local WebGPU model load was superseded by unload or model change.",
        );
      }

      const files = await loadModelFiles(model, load.controller.signal);
      const ort = await ensureOrt();
      const runtime = await detectRuntime();
      let executionProvider: "webgpu" | "wasm" = selectExecutionProvider(model, runtime);
      if (disposed || load.generation !== loadGeneration || load.controller.signal.aborted) {
        throw new Error(
          disposed
            ? "Local WebGPU speech engine has been disposed."
            : "Local WebGPU model load was superseded by unload or model change.",
        );
      }

      const encoderBytes = files.encoder;
      const decoderBytes =
        model.architecture === "parakeet-tdt" ? files.decoder_joint : files.decoder;
      if (!encoderBytes || !decoderBytes) {
        throw new Error(`Model "${model.label}" is missing required ONNX weight files.`);
      }

      let sessions: { encoder: OnnxInferenceSessionLike; decoder: OnnxInferenceSessionLike };

      try {
        sessions = await createSessionPair(ort, encoderBytes, decoderBytes, executionProvider);
      } catch (err) {
        if (executionProvider === "webgpu" && runtime.wasmSupported && model.supportsWasm) {
          executionProvider = "wasm";
          sessions = await createSessionPair(ort, encoderBytes, decoderBytes, "wasm");
        } else {
          throw err;
        }
      }

      const textDecoder = new TextDecoder("utf-8");
      let bundle: LoadedModelBundle;
      if (model.architecture === "parakeet-tdt") {
        const cfg = model.config as ParakeetTdtModelConfig;
        const vocabBytes = files.vocab;
        if (!vocabBytes) {
          await releaseBundle({
            modelId: model.id,
            executionProvider,
            encoderSession: sessions.encoder,
            decoderSession: sessions.decoder,
          });
          throw new Error(`Model "${model.label}" is missing vocab.txt.`);
        }
        bundle = {
          modelId: model.id,
          executionProvider,
          encoderSession: sessions.encoder,
          decoderSession: sessions.decoder,
          parakeetVocab: parseParakeetVocab(textDecoder.decode(vocabBytes), cfg.blankTokenId),
        };
      } else {
        const tokenizerBytes = files.tokenizer;
        if (!tokenizerBytes) {
          await releaseBundle({
            modelId: model.id,
            executionProvider,
            encoderSession: sessions.encoder,
            decoderSession: sessions.decoder,
          });
          throw new Error(`Model "${model.label}" is missing tokenizer.json.`);
        }
        bundle = {
          modelId: model.id,
          executionProvider,
          encoderSession: sessions.encoder,
          decoderSession: sessions.decoder,
          whisperTokenizer: parseWhisperTokenizer(textDecoder.decode(tokenizerBytes)),
        };
      }

      if (disposed || load.generation !== loadGeneration || load.controller.signal.aborted) {
        await releaseBundle(bundle);
        throw new Error(
          disposed
            ? "Local WebGPU speech engine has been disposed."
            : "Local WebGPU model load was superseded by unload or model change.",
        );
      }

      // Synchronously publish, retain for every surviving waiter, and resolve without yielding.
      const surviving = [...load.waiters].filter((waiter) => !waiter.aborted);
      load.waiters.clear();
      if (inFlightLoad === load) {
        inFlightLoad = null;
      }
      if (surviving.length === 0) {
        await releaseBundle(bundle);
        return;
      }
      loaded = bundle;
      for (const waiter of surviving) {
        waiter.cleanup();
        retainBundle(bundle);
        waiter.resolve(bundle);
      }
    } catch (err) {
      rejectRemaining(err);
    }
  };

  const acquireRetainedBundle = (
    model: LocalVoiceModel,
    signal?: AbortSignal,
  ): Promise<LoadedModelBundle> => {
    if (disposed) {
      return Promise.reject(new Error("Local WebGPU speech engine has been disposed."));
    }
    if (loaded && loaded.modelId === model.id) {
      retainBundle(loaded);
      return Promise.resolve(loaded);
    }
    if (inFlightLoad && inFlightLoad.modelId === model.id) {
      return attachWaiter(inFlightLoad, signal);
    }

    const superseded = inFlightLoad;
    const previous = loaded;
    loaded = null;
    const generation = ++loadGeneration;
    const load: InFlightLoad = {
      modelId: model.id,
      generation,
      controller: new AbortController(),
      waiters: new Set(),
    };
    inFlightLoad = load;
    abortInFlightLoad(
      superseded,
      new Error("Local WebGPU model load was superseded by unload or model change."),
    );

    const waiterPromise = attachWaiter(load, signal);
    void runLoad(model, load, previous);
    return waiterPromise;
  };

  const transcribe = async (
    input: Blob | Float32Array,
    txOptions: LocalTranscribeOptions = {},
  ): Promise<VoiceTranscriptionResult> => {
    const model = resolveModel(txOptions.model ?? activeModel);
    throwIfAborted(txOptions.signal);
    const bundle = await acquireRetainedBundle(model, txOptions.signal);
    try {
      throwIfAborted(txOptions.signal);
      const ort = await ensureOrt();
      const createTensor = (
        dtype: OnnxTensorDtype,
        data: Float32Array | Int32Array | BigInt64Array,
        dims: readonly number[],
      ): OnnxTensorLike =>
        dtype === "int64"
          ? new ort.Tensor("int64", data as BigInt64Array, dims)
          : new ort.Tensor(dtype, data as Float32Array | Int32Array, dims);

      const sampleRate = model.config.sampleRate;
      const decodeAudio = options.decodeAudio ?? decodeAudioBlobToPcm;
      const pcm = input instanceof Float32Array ? input : await decodeAudio(input, sampleRate);
      throwIfAborted(txOptions.signal);

      if (pcm.length === 0) {
        return { text: "", ...(txOptions.language ? { language: txOptions.language } : {}) };
      }

      if (model.architecture === "parakeet-tdt") {
        const cfg = model.config as ParakeetTdtModelConfig;
        const vocab = bundle.parakeetVocab!;
        const targetDtype = detectTargetDtype(bundle.decoderSession);
        const maxChunkSamples = Math.max(1, Math.round(cfg.sampleRate * PARAKEET_MAX_CHUNK_SEC));
        const segments: string[] = [];
        let ranAnyChunk = false;

        for (let offset = 0; offset < pcm.length; offset += maxChunkSamples) {
          throwIfAborted(txOptions.signal);
          if (offset > 0) {
            await yieldToMainThread();
            throwIfAborted(txOptions.signal);
          }
          const chunk =
            offset === 0 && pcm.length <= maxChunkSamples
              ? pcm
              : pcm.subarray(offset, Math.min(pcm.length, offset + maxChunkSamples));
          const features = extractParakeetLogMelFeatures(chunk, {
            sampleRate: cfg.sampleRate,
            numMels: cfg.featuresSize,
          });
          if (features.numFrames === 0 || features.validFrames === 0) {
            continue;
          }
          ranAnyChunk = true;

          const encOut = await bundle.encoderSession.run({
            audio_signal: createTensor("float32", features.data, [
              1,
              features.numMels,
              features.numFrames,
            ]),
            length: createTensor("int64", BigInt64Array.from([BigInt(features.validFrames)]), [1]),
          });

          const outputsTensor = pickOutput(encOut, ["outputs", "encoder_outputs"], 0);
          const lengthsTensor = pickOutput(encOut, ["encoded_lengths"], 1);
          if (!outputsTensor) {
            throw new Error("Parakeet encoder session returned no outputs tensor.");
          }
          const encData = toNumberArray(outputsTensor.data);
          const encHidden = Number(outputsTensor.dims[1] ?? cfg.encoderHiddenSize);
          const maxFrames = Number(
            outputsTensor.dims[2] ?? Math.floor(encData.length / Math.max(1, encHidden)),
          );
          const rawEncodedLen = lengthsTensor
            ? Number(lengthsTensor.data[0] ?? maxFrames)
            : maxFrames;

          const decoded = await runParakeetTdtGreedyDecode({
            encoderOutputs: encData,
            encoderHiddenSize: encHidden,
            encodedLength: rawEncodedLen,
            maxFrames,
            decoderSession: bundle.decoderSession,
            createTensor,
            vocabSize: vocab.tokens.length,
            blankTokenId: vocab.blankTokenId,
            durations: cfg.durations,
            decoderLayers: cfg.decoderLayers,
            decoderHiddenSize: cfg.decoderHiddenSize,
            maxTokensPerStep: cfg.maxTokensPerStep,
            targetDtype,
            ...(txOptions.signal ? { signal: txOptions.signal } : {}),
          });
          const text = decodeParakeetTokens(decoded.tokenIds, vocab);
          if (text.length > 0) {
            segments.push(text);
          }
        }
        if (!ranAnyChunk) {
          return { text: "", ...(txOptions.language ? { language: txOptions.language } : {}) };
        }
        return {
          text: segments.join(" ").trim(),
          language: "en",
        };
      }

      const cfg = model.config as WhisperModelConfig;
      const tokenizer = bundle.whisperTokenizer!;
      const promptTokenIds = resolveWhisperPrompt(cfg, tokenizer, txOptions.language);
      const chunkSamples = Math.max(1, Math.round(cfg.sampleRate * cfg.chunkLengthSec));
      const segments: string[] = [];

      for (let offset = 0; offset < pcm.length; offset += chunkSamples) {
        throwIfAborted(txOptions.signal);
        if (offset > 0) {
          await yieldToMainThread();
          throwIfAborted(txOptions.signal);
        }
        const chunk =
          offset === 0 && pcm.length <= chunkSamples
            ? pcm
            : pcm.subarray(offset, Math.min(pcm.length, offset + chunkSamples));
        const features = extractWhisperLogMelFeatures(chunk, {
          sampleRate: cfg.sampleRate,
          numMels: cfg.featuresSize,
          nFft: cfg.nFft,
          hopLength: cfg.hopLength,
          chunkLengthSec: cfg.chunkLengthSec,
        });
        const tokenIds = await runWhisperGreedyDecode({
          inputFeatures: features.data,
          numMels: features.numMels,
          numFrames: features.numFrames,
          encoderSession: bundle.encoderSession,
          decoderSession: bundle.decoderSession,
          createTensor,
          promptTokenIds,
          eosTokenId: cfg.eosTokenId,
          maxTokens: cfg.maxTokens,
          ...(txOptions.signal ? { signal: txOptions.signal } : {}),
        });
        const text = decodeWhisperTokens(tokenIds, tokenizer);
        if (text.length > 0) {
          segments.push(text);
        }
      }
      return {
        text: segments.join(" ").trim(),
        ...(txOptions.language ? { language: txOptions.language } : {}),
      };
    } finally {
      await releaseBundleUsage(bundle);
    }
  };

  if (getOwner()) {
    onCleanup(() => {
      void dispose();
    });
  }

  return {
    detectRuntime,
    getModel: () => activeModel,
    setModel: (model) => {
      activeModel = resolveModel(model);
    },
    getLoadedModelId: () => loaded?.modelId ?? null,
    getActiveExecutionProvider: () => loaded?.executionProvider ?? null,
    downloadModel,
    transcribe,
    unload,
    dispose,
  };
}
