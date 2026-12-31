import type { Accessor } from "solid-js";
import type { ComposerVoice } from "../chat/chat-composer.js";
import type { VoiceRecorderState } from "../chat/create-voice-recorder.js";

/** Voice transcription mode supported by {@link createVoiceController}. */
export type VoiceMode = "browser" | "provider" | "local";

/** Continuous Voice Activity Detection (VAD) lifecycle state. */
export type VoiceVadState = "off" | "listening" | "speech" | "transcribing";

/** Default anchor placement for {@link FloatingVadButton}. */
export type FloatingVadPosition = "bottom-left" | "above-chat";

/** Detected browser family for capability messaging. */
export type VoiceBrowserFamily = "chrome" | "edge" | "safari" | "firefox" | "other";

/** Normalized microphone permission state. */
export type MicrophonePermissionState = "granted" | "denied" | "prompt" | "unknown";

/** Chrome on-device SODA speech recognition pack availability. */
export type OnDeviceSpeechAvailability =
  | "available"
  | "downloadable"
  | "downloading"
  | "unavailable";

/** Support details for Chrome on-device speech recognition (`processLocally`). */
export interface OnDeviceSpeechSupport {
  /** Whether the browser exposes `SpeechRecognition.available`. */
  supported: boolean;
  /** Whether the browser exposes `SpeechRecognition.install`. */
  canInstall: boolean;
  /** Whether `processLocally` appears supported by the constructor prototype or API. */
  processLocallySupported: boolean;
}

/** Capability detection result for the Browser Web Speech API. */
export interface BrowserSpeechSupport {
  /** Whether speech recognition can be instantiated in this environment. */
  supported: boolean;
  /** Underlying global constructor variant found. */
  engine: "standard" | "webkit" | "none";
  /** Detected browser family used to tailor unsupported messages. */
  browser: VoiceBrowserFamily;
  /** Machine-readable reason when `supported` is `false`. */
  reason?: "ssr" | "insecure_context" | "unsupported_browser" | "missing_api";
  /** Human-readable status message suitable for settings UI. */
  message: string;
  /** Chrome on-device SODA capability details. */
  onDevice: OnDeviceSpeechSupport;
}

/** Supported model architectures for local browser ONNX inference. */
export type LocalVoiceModelArchitecture = "parakeet-tdt" | "whisper";

/** Role identifier for a downloadable model file. */
export type LocalVoiceModelFileRole =
  | "encoder"
  | "decoder_joint"
  | "decoder"
  | "vocab"
  | "tokenizer"
  | "config";

/** Metadata for a single downloadable file belonging to a {@link LocalVoiceModel}. */
export interface LocalVoiceModelFile {
  /** Semantic role of this file in the inference pipeline. */
  role: LocalVoiceModelFileRole;
  /** Canonical filename stored and displayed in UI. */
  filename: string;
  /** Canonical HTTPS URL to fetch the file from. */
  url: string;
  /** Expected byte size reported by the upstream repository. */
  sizeBytes: number;
  /** MIME type hint used when storing the file in CacheStorage. */
  contentType: string;
}

/** Parameter bundle for Parakeet TDT mel extraction and greedy decoding. */
export interface ParakeetTdtModelConfig {
  /** Expected input audio sample rate in Hz. */
  sampleRate: number;
  /** Number of log-mel filterbank bins (`128` for `nemo128`). */
  featuresSize: number;
  /** Encoder time subsampling factor. */
  subsamplingFactor: number;
  /** Encoder output channel dimension. */
  encoderHiddenSize: number;
  /** Number of LSTM layers in the decoder prediction network. */
  decoderLayers: number;
  /** Hidden dimension of each decoder LSTM layer. */
  decoderHiddenSize: number;
  /** Token ID reserved for `<blk>`. */
  blankTokenId: number;
  /** Discrete frame-skip durations indexed by duration logits argmax. */
  durations: readonly number[];
  /** Upper bound on non-blank tokens emitted at a single encoder frame. */
  maxTokensPerStep: number;
}

/** Parameter bundle for Whisper mel extraction and greedy decoding. */
export interface WhisperModelConfig {
  /** Expected input audio sample rate in Hz. */
  sampleRate: number;
  /** Number of log-mel filterbank bins (`80` for base/tiny). */
  featuresSize: number;
  /** Fixed chunk length in seconds expected by the encoder. */
  chunkLengthSec: number;
  /** FFT size for STFT framing. */
  nFft: number;
  /** Hop length in samples between STFT frames. */
  hopLength: number;
  /** Fixed number of mel frames produced for a chunk. */
  maxFrames: number;
  /** `<|startoftranscript|>` token ID. */
  bosTokenId: number;
  /** `<|endoftext|>` token ID. */
  eosTokenId: number;
  /** `<|transcribe|>` task token ID. */
  transcribeTokenId: number;
  /** `<|notimestamps|>` token ID. */
  noTimestampsTokenId: number;
  /** Default `<|en|>` language token ID. */
  englishTokenId: number;
  /** Maximum decoder token count including prompt tokens. */
  maxTokens: number;
}

/** Curated metadata for an in-browser local speech-to-text ONNX model. */
export interface LocalVoiceModel {
  /** Stable catalog identifier. */
  id: string;
  /** Human-readable model name for UI cards and pickers. */
  label: string;
  /** Short one-line summary describing trade-offs. */
  description: string;
  /** Model architecture used to dispatch preprocessing and decoding. */
  architecture: LocalVoiceModelArchitecture;
  /** Whether this model is highlighted as the recommended default. */
  recommended: boolean;
  /** SPDX license identifier for the model weights. */
  license: string;
  /** Canonical license URL for attribution badges. */
  licenseUrl: string;
  /** Source Hugging Face repository identifier. */
  sourceRepo: string;
  /** Supported language codes or `"multilingual"`. */
  languages: readonly string[];
  /** Quantization precision label (for example `"int8"`). */
  quantization: string;
  /** Whether this model supports the WebGPU execution provider. */
  supportsWebGpu: boolean;
  /** Whether this model supports the WASM CPU execution provider. */
  supportsWasm: boolean;
  /** Sum of `sizeBytes` across all required files. */
  totalBytes: number;
  /** Required downloadable model files. */
  files: readonly LocalVoiceModelFile[];
  /** Architecture-specific preprocessing and decoding configuration. */
  config: ParakeetTdtModelConfig | WhisperModelConfig;
}

/** Detected browser execution capabilities for local ONNX inference. */
export interface LocalVoiceRuntimeInfo {
  /** Whether `navigator.gpu` is exposed. */
  webgpuSupported: boolean;
  /** Whether `navigator.gpu.requestAdapter()` returned a usable adapter. */
  webgpuAdapterAvailable: boolean;
  /** Whether WebAssembly is available for CPU fallback execution. */
  wasmSupported: boolean;
  /** Preferred execution provider selected for this device. */
  executionProvider: "webgpu" | "wasm" | "none";
  /** Human-readable runtime status explaining WebGPU or WASM fallback. */
  statusMessage: string;
  /** Optional adapter description when exposed by WebGPU. */
  adapterDescription?: string;
}

/** Byte-level progress payload emitted by {@link downloadLocalModel}. */
export interface LocalModelDownloadProgress {
  /** Model ID being downloaded. */
  modelId: string;
  /** Role of the file currently downloading. */
  fileRole: LocalVoiceModelFileRole;
  /** Canonical URL of the file currently downloading. */
  fileUrl: string;
  /** Zero-based index of the current file. */
  fileIndex: number;
  /** Total number of files required by the model. */
  fileCount: number;
  /** Bytes loaded for the current file. */
  fileLoadedBytes: number;
  /** Total bytes expected for the current file. */
  fileTotalBytes: number;
  /** Aggregate bytes loaded across all files in the model. */
  loadedBytes: number;
  /** Aggregate bytes expected across all files in the model. */
  totalBytes: number;
  /** Percentage completion in `[0, 100]`. */
  percent: number;
  /** Whether this file was satisfied from cache without downloading. */
  fromCache: boolean;
}

/** Installed cache state for a {@link LocalVoiceModel}. */
export interface LocalModelStatus {
  /** Model ID inspected. */
  modelId: string;
  /** Whether every required file is present in cache. */
  installed: boolean;
  /** Roles of files currently cached. */
  installedFiles: readonly LocalVoiceModelFileRole[];
  /** Roles of files missing from cache. */
  missingFiles: readonly LocalVoiceModelFileRole[];
  /** Total bytes of cached files belonging to this model. */
  bytesStored: number;
  /** Total expected bytes across all required files. */
  totalBytes: number;
}

/** Minimal byte-storage interface for caching downloaded model files. */
export interface LocalModelStore {
  /** Storage backend identifier. */
  readonly kind: "cache-storage" | "indexed-db" | "memory" | "custom";
  /** Reads cached bytes for a file URL, or `null` if absent. */
  get(url: string): Promise<Uint8Array | null>;
  /** Checks whether a file URL is present in storage. */
  has(url: string): Promise<boolean>;
  /** Returns the stored byte length without loading file contents into memory when supported. */
  size?(url: string): Promise<number | null>;
  /** Persists bytes for a file URL with an optional MIME type. */
  put(url: string, bytes: Uint8Array, contentType?: string): Promise<void>;
  /** Removes a cached file URL if present. */
  delete(url: string): Promise<void>;
  /** Lists all cached file URLs in this store. */
  list(): Promise<string[]>;
  /** Deletes every cached file in this store. */
  clear(): Promise<void>;
}

/** Result returned by transcription calls. */
export interface VoiceTranscriptionResult {
  /** Final transcribed text. */
  text: string;
  /** Optional language tag associated with the transcription. */
  language?: string;
}

/** Availability summary for one mode in {@link VoiceController}. */
export interface VoiceModeSupport {
  /** Whether this mode can be used in the current environment. */
  supported: boolean;
  /** Human-readable explanation when unsupported or degraded. */
  reason?: string;
}

/** Shared reactive contract exposed by voice recognizers and {@link VoiceController}. */
export interface VoiceLevelState {
  /** Current lifecycle state (`"idle"`, `"recording"`, or `"transcribing"`). */
  state: Accessor<VoiceRecorderState>;
  /** Elapsed recording duration in milliseconds. */
  elapsedMs: Accessor<number>;
  /** Normalized live waveform bar levels in `[0, 1]`. */
  levels: Accessor<readonly number[]>;
  /** Reactive {@link ComposerVoice} adapter ready to pass to `<ChatComposer>`. */
  composerVoice: Accessor<ComposerVoice>;
}
