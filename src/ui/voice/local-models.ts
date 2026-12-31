import type {
  LocalModelDownloadProgress,
  LocalModelStatus,
  LocalModelStore,
  LocalVoiceModel,
  LocalVoiceModelFileRole,
  LocalVoiceRuntimeInfo,
} from "./types.js";

/** Default CacheStorage bucket name for downloaded voice models. */
export const DEFAULT_LOCAL_MODEL_CACHE_NAME = "pelen-voice-models-v1";

/** Default IndexedDB database name for environments without CacheStorage. */
export const DEFAULT_LOCAL_MODEL_DB_NAME = "pelen-voice-models";

const DEFAULT_LOCAL_MODEL_IDB_STORE = "files";

/**
 * Curated catalog of downloadable ONNX speech-to-text models for in-browser
 * WebGPU/WASM execution.
 *
 * File sizes and URLs match the upstream Hugging Face repositories:
 * - `istupakov/parakeet-tdt-0.6b-v2-onnx` (CC-BY-4.0, recommended)
 * - `onnx-community/whisper-base` (MIT, multilingual fallback)
 * - `onnx-community/whisper-tiny` (MIT, compact multilingual fallback)
 */
export const LOCAL_VOICE_MODELS: readonly LocalVoiceModel[] = Object.freeze([
  {
    id: "parakeet-tdt-0.6b-v2-int8",
    label: "NVIDIA Parakeet TDT 0.6B v2 (INT8)",
    description:
      "Highest accuracy for English with punctuation and capitalization (~616 MB download).",
    architecture: "parakeet-tdt",
    recommended: true,
    license: "CC-BY-4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    sourceRepo: "istupakov/parakeet-tdt-0.6b-v2-onnx",
    languages: ["en"],
    quantization: "int8",
    // Dynamic INT8 ONNX graphs (DynamicQuantizeLinear/MatMulInteger/ConvInteger) are silently
    // corrupted by onnxruntime-web's WebGPU EP and run slower than WASM; run on WASM for accuracy.
    supportsWebGpu: false,
    supportsWasm: true,
    totalBytes: 646_112_798,
    files: [
      {
        role: "encoder",
        filename: "encoder-model.int8.onnx",
        url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/main/encoder-model.int8.onnx",
        sizeBytes: 636_386_400,
        contentType: "application/octet-stream",
      },
      {
        role: "decoder_joint",
        filename: "decoder_joint-model.int8.onnx",
        url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/main/decoder_joint-model.int8.onnx",
        sizeBytes: 9_716_793,
        contentType: "application/octet-stream",
      },
      {
        role: "vocab",
        filename: "vocab.txt",
        url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/main/vocab.txt",
        sizeBytes: 9_384,
        contentType: "text/plain; charset=utf-8",
      },
      {
        role: "config",
        filename: "config.json",
        url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/main/config.json",
        sizeBytes: 221,
        contentType: "application/json",
      },
    ],
    config: {
      sampleRate: 16_000,
      featuresSize: 128,
      subsamplingFactor: 8,
      encoderHiddenSize: 1024,
      decoderLayers: 2,
      decoderHiddenSize: 640,
      blankTokenId: 1024,
      durations: [0, 1, 2, 3, 4],
      maxTokensPerStep: 10,
    },
  },
  {
    id: "parakeet-tdt-0.6b-v2-fp16",
    label: "NVIDIA Parakeet TDT 0.6B v2 (FP16)",
    description:
      "WebGPU-accelerated English transcription with punctuation and capitalization (~1.3 GB download).",
    architecture: "parakeet-tdt",
    recommended: false,
    license: "CC-BY-4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    sourceRepo: "istupakov/parakeet-tdt-0.6b-v2-onnx",
    languages: ["en"],
    quantization: "fp16",
    supportsWebGpu: true,
    supportsWasm: true,
    totalBytes: 1_429_191_434,
    files: [
      {
        role: "encoder",
        filename: "encoder-model.fp16.onnx",
        url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/main/encoder-model.fp16.onnx",
        sizeBytes: 1_393_389_769,
        contentType: "application/octet-stream",
      },
      {
        role: "decoder_joint",
        filename: "decoder_joint-model.fp16.onnx",
        url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/main/decoder_joint-model.fp16.onnx",
        sizeBytes: 35_792_060,
        contentType: "application/octet-stream",
      },
      {
        role: "vocab",
        filename: "vocab.txt",
        url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/main/vocab.txt",
        sizeBytes: 9_384,
        contentType: "text/plain; charset=utf-8",
      },
      {
        role: "config",
        filename: "config.json",
        url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/main/config.json",
        sizeBytes: 221,
        contentType: "application/json",
      },
    ],
    config: {
      sampleRate: 16_000,
      featuresSize: 128,
      subsamplingFactor: 8,
      encoderHiddenSize: 1024,
      decoderLayers: 2,
      decoderHiddenSize: 640,
      blankTokenId: 1024,
      durations: [0, 1, 2, 3, 4],
      maxTokensPerStep: 10,
    },
  },
  {
    id: "whisper-base-fp16",
    label: "Whisper Base (FP16)",
    description:
      "WebGPU-accelerated multilingual transcription with balanced size and speed (~141 MB download).",
    architecture: "whisper",
    recommended: false,
    license: "MIT",
    licenseUrl: "https://opensource.org/licenses/MIT",
    sourceRepo: "onnx-community/whisper-base",
    languages: ["multilingual"],
    quantization: "fp16",
    supportsWebGpu: true,
    supportsWasm: true,
    totalBytes: 148_211_495,
    files: [
      {
        role: "encoder",
        filename: "encoder_model_fp16.onnx",
        url: "https://huggingface.co/onnx-community/whisper-base/resolve/main/onnx/encoder_model_fp16.onnx",
        sizeBytes: 41_332_612,
        contentType: "application/octet-stream",
      },
      {
        role: "decoder",
        filename: "decoder_model_fp16.onnx",
        url: "https://huggingface.co/onnx-community/whisper-base/resolve/main/onnx/decoder_model_fp16.onnx",
        sizeBytes: 104_396_174,
        contentType: "application/octet-stream",
      },
      {
        role: "tokenizer",
        filename: "tokenizer.json",
        url: "https://huggingface.co/onnx-community/whisper-base/resolve/main/tokenizer.json",
        sizeBytes: 2_480_466,
        contentType: "application/json",
      },
      {
        role: "config",
        filename: "config.json",
        url: "https://huggingface.co/onnx-community/whisper-base/resolve/main/config.json",
        sizeBytes: 2_243,
        contentType: "application/json",
      },
    ],
    config: {
      sampleRate: 16_000,
      featuresSize: 80,
      chunkLengthSec: 30,
      nFft: 400,
      hopLength: 160,
      maxFrames: 3000,
      bosTokenId: 50258,
      eosTokenId: 50257,
      transcribeTokenId: 50359,
      noTimestampsTokenId: 50363,
      englishTokenId: 50259,
      maxTokens: 448,
    },
  },
  {
    id: "whisper-base-int8",
    label: "Whisper Base (INT8)",
    description:
      "Lighter multilingual fallback suitable for lower-RAM or CPU/WASM devices (~75 MB download).",
    architecture: "whisper",
    recommended: false,
    license: "MIT",
    licenseUrl: "https://opensource.org/licenses/MIT",
    sourceRepo: "onnx-community/whisper-base",
    languages: ["multilingual"],
    quantization: "int8",
    // Dynamic INT8 ONNX graphs (DynamicQuantizeLinear/MatMulInteger/ConvInteger) are silently
    // corrupted by onnxruntime-web's WebGPU EP and run slower than WASM; run on WASM for accuracy.
    supportsWebGpu: false,
    supportsWasm: true,
    totalBytes: 78_994_184,
    files: [
      {
        role: "encoder",
        filename: "encoder_model_int8.onnx",
        url: "https://huggingface.co/onnx-community/whisper-base/resolve/main/onnx/encoder_model_int8.onnx",
        sizeBytes: 23_201_297,
        contentType: "application/octet-stream",
      },
      {
        role: "decoder",
        filename: "decoder_model_int8.onnx",
        url: "https://huggingface.co/onnx-community/whisper-base/resolve/main/onnx/decoder_model_int8.onnx",
        sizeBytes: 53_310_178,
        contentType: "application/octet-stream",
      },
      {
        role: "tokenizer",
        filename: "tokenizer.json",
        url: "https://huggingface.co/onnx-community/whisper-base/resolve/main/tokenizer.json",
        sizeBytes: 2_480_466,
        contentType: "application/json",
      },
      {
        role: "config",
        filename: "config.json",
        url: "https://huggingface.co/onnx-community/whisper-base/resolve/main/config.json",
        sizeBytes: 2_243,
        contentType: "application/json",
      },
    ],
    config: {
      sampleRate: 16_000,
      featuresSize: 80,
      chunkLengthSec: 30,
      nFft: 400,
      hopLength: 160,
      maxFrames: 3000,
      bosTokenId: 50258,
      eosTokenId: 50257,
      transcribeTokenId: 50359,
      noTimestampsTokenId: 50363,
      englishTokenId: 50259,
      maxTokens: 448,
    },
  },
  {
    id: "whisper-tiny-fp16",
    label: "Whisper Tiny (FP16)",
    description:
      "Fastest WebGPU-accelerated multilingual model for low-latency transcription (~75 MB download).",
    architecture: "whisper",
    recommended: false,
    license: "MIT",
    licenseUrl: "https://opensource.org/licenses/MIT",
    sourceRepo: "onnx-community/whisper-tiny",
    languages: ["multilingual"],
    quantization: "fp16",
    supportsWebGpu: true,
    supportsWasm: true,
    totalBytes: 78_371_950,
    files: [
      {
        role: "encoder",
        filename: "encoder_model_fp16.onnx",
        url: "https://huggingface.co/onnx-community/whisper-tiny/resolve/main/onnx/encoder_model_fp16.onnx",
        sizeBytes: 16_519_192,
        contentType: "application/octet-stream",
      },
      {
        role: "decoder",
        filename: "decoder_model_fp16.onnx",
        url: "https://huggingface.co/onnx-community/whisper-tiny/resolve/main/onnx/decoder_model_fp16.onnx",
        sizeBytes: 59_370_049,
        contentType: "application/octet-stream",
      },
      {
        role: "tokenizer",
        filename: "tokenizer.json",
        url: "https://huggingface.co/onnx-community/whisper-tiny/resolve/main/tokenizer.json",
        sizeBytes: 2_480_466,
        contentType: "application/json",
      },
      {
        role: "config",
        filename: "config.json",
        url: "https://huggingface.co/onnx-community/whisper-tiny/resolve/main/config.json",
        sizeBytes: 2_243,
        contentType: "application/json",
      },
    ],
    config: {
      sampleRate: 16_000,
      featuresSize: 80,
      chunkLengthSec: 30,
      nFft: 400,
      hopLength: 160,
      maxFrames: 3000,
      bosTokenId: 50258,
      eosTokenId: 50257,
      transcribeTokenId: 50359,
      noTimestampsTokenId: 50363,
      englishTokenId: 50259,
      maxTokens: 448,
    },
  },
  {
    id: "whisper-tiny-int8",
    label: "Whisper Tiny (INT8)",
    description:
      "Fastest compact multilingual fallback for constrained hardware (~41 MB download).",
    architecture: "whisper",
    recommended: false,
    license: "MIT",
    licenseUrl: "https://opensource.org/licenses/MIT",
    sourceRepo: "onnx-community/whisper-tiny",
    languages: ["multilingual"],
    quantization: "int8",
    // Dynamic INT8 ONNX graphs (DynamicQuantizeLinear/MatMulInteger/ConvInteger) are silently
    // corrupted by onnxruntime-web's WebGPU EP and run slower than WASM; run on WASM for accuracy.
    supportsWebGpu: false,
    supportsWasm: true,
    totalBytes: 43_068_757,
    files: [
      {
        role: "encoder",
        filename: "encoder_model_int8.onnx",
        url: "https://huggingface.co/onnx-community/whisper-tiny/resolve/main/onnx/encoder_model_int8.onnx",
        sizeBytes: 10_124_977,
        contentType: "application/octet-stream",
      },
      {
        role: "decoder",
        filename: "decoder_model_int8.onnx",
        url: "https://huggingface.co/onnx-community/whisper-tiny/resolve/main/onnx/decoder_model_int8.onnx",
        sizeBytes: 30_461_071,
        contentType: "application/octet-stream",
      },
      {
        role: "tokenizer",
        filename: "tokenizer.json",
        url: "https://huggingface.co/onnx-community/whisper-tiny/resolve/main/tokenizer.json",
        sizeBytes: 2_480_466,
        contentType: "application/json",
      },
      {
        role: "config",
        filename: "config.json",
        url: "https://huggingface.co/onnx-community/whisper-tiny/resolve/main/config.json",
        sizeBytes: 2_243,
        contentType: "application/json",
      },
    ],
    config: {
      sampleRate: 16_000,
      featuresSize: 80,
      chunkLengthSec: 30,
      nFft: 400,
      hopLength: 160,
      maxFrames: 3000,
      bosTokenId: 50258,
      eosTokenId: 50257,
      transcribeTokenId: 50359,
      noTimestampsTokenId: 50363,
      englishTokenId: 50259,
      maxTokens: 448,
    },
  },
]);

/**
 * Looks up a model in {@link LOCAL_VOICE_MODELS} by its catalog ID.
 *
 * @param id - Model catalog identifier.
 * @returns The matching {@link LocalVoiceModel}, or `undefined` if unknown.
 * @example
 * ```ts
 * import { getLocalVoiceModel } from "@pelen/kit/ui";
 *
 * const model = getLocalVoiceModel("parakeet-tdt-0.6b-v2-int8");
 * ```
 */
export function getLocalVoiceModel(id: string): LocalVoiceModel | undefined {
  return LOCAL_VOICE_MODELS.find((model) => model.id === id);
}

/** Injectable runtime environment for {@link detectLocalVoiceRuntime}. */
export interface LocalVoiceRuntimeEnv {
  /** Navigator subset exposing `gpu`. */
  navigator?: {
    /** WebGPU API entry point when available. */
    gpu?: {
      /** Requests a WebGPU adapter, resolving to `null` when unavailable. */
      requestAdapter?: () => Promise<{
        info?: { vendor?: string; architecture?: string; description?: string };
      } | null>;
    };
  };
  /** WebAssembly capability override for tests. */
  wasmSupported?: boolean;
  /** Whether the browsing context is secure (`https:` or `localhost`). */
  isSecureContext?: boolean;
}

/**
 * Detects real WebGPU adapter availability and reports whether local ONNX
 * inference will run on WebGPU or fall back to WASM CPU execution.
 *
 * @param env - Optional injectable environment for tests.
 * @returns Resolves to a {@link LocalVoiceRuntimeInfo} status summary.
 * @example
 * ```ts
 * import { detectLocalVoiceRuntime } from "@pelen/kit/ui";
 *
 * const runtime = await detectLocalVoiceRuntime();
 * console.log(runtime.executionProvider, runtime.statusMessage);
 * ```
 */
export async function detectLocalVoiceRuntime(
  env?: LocalVoiceRuntimeEnv,
): Promise<LocalVoiceRuntimeInfo> {
  const nav =
    env && "navigator" in env
      ? env.navigator
      : typeof navigator !== "undefined"
        ? (navigator as unknown as LocalVoiceRuntimeEnv["navigator"])
        : undefined;
  const wasmSupported =
    env?.wasmSupported ??
    (typeof WebAssembly === "object" && typeof WebAssembly.instantiate === "function");
  const isSecureContext =
    env?.isSecureContext ??
    (typeof globalThis !== "undefined" &&
    "isSecureContext" in globalThis &&
    typeof (globalThis as { isSecureContext?: unknown }).isSecureContext === "boolean"
      ? (globalThis as { isSecureContext: boolean }).isSecureContext
      : undefined);

  if (isSecureContext === false) {
    return {
      webgpuSupported: false,
      webgpuAdapterAvailable: false,
      wasmSupported,
      executionProvider: wasmSupported ? "wasm" : "none",
      statusMessage: wasmSupported
        ? "WebGPU and microphone access require HTTPS or localhost (this page is served over insecure HTTP); using WASM CPU fallback (slower)."
        : "WebGPU and microphone access require HTTPS or localhost (this page is served over insecure HTTP), and WebAssembly is unavailable.",
    };
  }

  const gpu = nav?.gpu;
  const webgpuSupported = typeof gpu?.requestAdapter === "function";

  if (webgpuSupported && gpu?.requestAdapter) {
    try {
      const adapter = await gpu.requestAdapter();
      if (adapter) {
        const info = adapter.info;
        const adapterDescription = [info?.description, info?.vendor, info?.architecture]
          .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
          .join(" ")
          .trim();
        return {
          webgpuSupported: true,
          webgpuAdapterAvailable: true,
          wasmSupported,
          executionProvider: "webgpu",
          statusMessage: adapterDescription
            ? `WebGPU acceleration available (${adapterDescription}).`
            : "WebGPU acceleration available.",
          ...(adapterDescription ? { adapterDescription } : {}),
        };
      }
      return {
        webgpuSupported: true,
        webgpuAdapterAvailable: false,
        wasmSupported,
        executionProvider: wasmSupported ? "wasm" : "none",
        statusMessage: wasmSupported
          ? "WebGPU adapter unavailable; falling back to WASM CPU inference (slower)."
          : "WebGPU adapter and WebAssembly are unavailable on this device.",
      };
    } catch {
      return {
        webgpuSupported: true,
        webgpuAdapterAvailable: false,
        wasmSupported,
        executionProvider: wasmSupported ? "wasm" : "none",
        statusMessage: wasmSupported
          ? "WebGPU initialization failed; falling back to WASM CPU inference (slower)."
          : "WebGPU initialization failed and WebAssembly is unavailable on this device.",
      };
    }
  }

  return {
    webgpuSupported: false,
    webgpuAdapterAvailable: false,
    wasmSupported,
    executionProvider: wasmSupported ? "wasm" : "none",
    statusMessage: wasmSupported
      ? "WebGPU is not supported in this browser; using WASM CPU fallback (slower)."
      : "Neither WebGPU nor WebAssembly is available for local speech recognition.",
  };
}

/**
 * Creates an in-memory {@link LocalModelStore} useful for SSR fallbacks and unit tests.
 *
 * @returns An isolated in-memory {@link LocalModelStore}.
 * @example
 * ```ts
 * import { createMemoryModelStore } from "@pelen/kit/ui";
 *
 * const store = createMemoryModelStore();
 * ```
 */
export function createMemoryModelStore(): LocalModelStore {
  const entries = new Map<string, Uint8Array>();
  return {
    kind: "memory",
    async get(url) {
      const value = entries.get(url);
      return value ? value.slice() : null;
    },
    async has(url) {
      return entries.has(url);
    },
    async size(url) {
      return entries.get(url)?.byteLength ?? null;
    },
    async put(url, bytes) {
      entries.set(url, bytes.slice());
    },
    async delete(url) {
      entries.delete(url);
    },
    async list() {
      return [...entries.keys()];
    },
    async clear() {
      entries.clear();
    },
  };
}

/**
 * Creates a {@link LocalModelStore} backed by the Web CacheStorage API.
 *
 * @param cacheName - Cache bucket name.
 * @param cacheStorage - Optional injectable `CacheStorage` implementation for tests.
 * @returns A CacheStorage-backed {@link LocalModelStore}.
 * @remarks Throws a plain `Error` if CacheStorage is unavailable.
 * @example
 * ```ts
 * import { createCacheStorageModelStore } from "@pelen/kit/ui";
 *
 * const store = createCacheStorageModelStore();
 * ```
 */
export function createCacheStorageModelStore(
  cacheName = DEFAULT_LOCAL_MODEL_CACHE_NAME,
  cacheStorage?: CacheStorage,
): LocalModelStore {
  const storage = cacheStorage ?? (typeof caches !== "undefined" ? caches : undefined);
  if (!storage || typeof storage.open !== "function") {
    throw new Error("CacheStorage is not available in this environment.");
  }
  const openCache = () => storage.open(cacheName);
  return {
    kind: "cache-storage",
    async get(url) {
      const cache = await openCache();
      const response = await cache.match(url);
      if (!response) {
        return null;
      }
      return new Uint8Array(await response.arrayBuffer());
    },
    async has(url) {
      const cache = await openCache();
      return (await cache.match(url)) !== undefined;
    },
    async size(url) {
      const cache = await openCache();
      const response = await cache.match(url);
      if (!response) {
        return null;
      }
      const header = response.headers.get("content-length");
      const parsed = header ? Number.parseInt(header, 10) : Number.NaN;
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
    },
    async put(url, bytes, contentType = "application/octet-stream") {
      const cache = await openCache();
      const body =
        bytes.byteOffset === 0 &&
        bytes.byteLength === bytes.buffer.byteLength &&
        bytes.buffer instanceof ArrayBuffer
          ? bytes.buffer
          : bytes.slice().buffer;
      await cache.put(
        url,
        new Response(body, {
          status: 200,
          headers: {
            "content-type": contentType,
            "content-length": String(bytes.byteLength),
          },
        }),
      );
    },
    async delete(url) {
      const cache = await openCache();
      await cache.delete(url);
    },
    async list() {
      const cache = await openCache();
      const keys = await cache.keys();
      return keys.map((req) => (typeof req === "string" ? req : req.url));
    },
    async clear() {
      await storage.delete(cacheName);
    },
  };
}

/**
 * Creates a {@link LocalModelStore} backed by IndexedDB.
 *
 * @param dbName - IndexedDB database name.
 * @param factory - Optional injectable `IDBFactory` implementation for tests.
 * @returns An IndexedDB-backed {@link LocalModelStore}.
 * @remarks Throws a plain `Error` if IndexedDB is unavailable.
 * @example
 * ```ts
 * import { createIndexedDbModelStore } from "@pelen/kit/ui";
 *
 * const store = createIndexedDbModelStore();
 * ```
 */
export function createIndexedDbModelStore(
  dbName = DEFAULT_LOCAL_MODEL_DB_NAME,
  factory?: IDBFactory,
): LocalModelStore {
  const idb = factory ?? (typeof indexedDB !== "undefined" ? indexedDB : undefined);
  if (!idb || typeof idb.open !== "function") {
    throw new Error("IndexedDB is not available in this environment.");
  }

  let dbPromise: Promise<IDBDatabase> | null = null;
  const openDb = (): Promise<IDBDatabase> => {
    if (dbPromise !== null) {
      return dbPromise;
    }
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = idb.open(dbName, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DEFAULT_LOCAL_MODEL_IDB_STORE)) {
          db.createObjectStore(DEFAULT_LOCAL_MODEL_IDB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onblocked = () => {
        dbPromise = null;
        reject(new Error("IndexedDB model store upgrade is blocked by another tab."));
      };
      request.onerror = () => {
        dbPromise = null;
        reject(request.error ?? new Error("Failed to open IndexedDB model store."));
      };
    });
    return dbPromise;
  };

  const runTx = async <T>(
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const db = await openDb();
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(DEFAULT_LOCAL_MODEL_IDB_STORE, mode);
      let settled = false;
      let hasResult = false;
      let resultValue!: T;
      const fail = (err: unknown): void => {
        if (settled) {
          return;
        }
        settled = true;
        reject(err ?? new Error("IndexedDB model store transaction failed."));
      };
      const succeed = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        resolve(resultValue);
      };
      tx.oncomplete = () => {
        if (hasResult || mode === "readwrite") {
          succeed();
        }
      };
      tx.onabort = () => fail(tx.error ?? new Error("IndexedDB model store transaction aborted."));
      tx.onerror = () => fail(tx.error ?? new Error("IndexedDB model store transaction failed."));
      const request = fn(tx.objectStore(DEFAULT_LOCAL_MODEL_IDB_STORE));
      request.onsuccess = () => {
        resultValue = request.result;
        hasResult = true;
        if (mode === "readonly") {
          succeed();
        }
      };
      request.onerror = () => fail(request.error ?? new Error("IndexedDB model store request failed."));
    });
  };

  return {
    kind: "indexed-db",
    async get(url) {
      const raw = await runTx<ArrayBuffer | Uint8Array | undefined>("readonly", (store) =>
        store.get(url),
      );
      if (!raw) {
        return null;
      }
      if (raw instanceof Uint8Array) {
        return raw.slice();
      }
      return new Uint8Array(raw.slice(0));
    },
    async has(url) {
      const key = await runTx<IDBValidKey | undefined>("readonly", (store) => store.getKey(url));
      return key !== undefined;
    },
    async put(url, bytes) {
      const payload =
        bytes.byteOffset === 0 &&
        bytes.byteLength === bytes.buffer.byteLength &&
        bytes.buffer instanceof ArrayBuffer
          ? bytes.buffer
          : bytes.slice().buffer;
      await runTx("readwrite", (store) => store.put(payload, url));
    },
    async delete(url) {
      await runTx("readwrite", (store) => store.delete(url));
    },
    async list() {
      const keys = await runTx<IDBValidKey[]>("readonly", (store) => store.getAllKeys());
      return keys.map((key) => String(key));
    },
    async clear() {
      await runTx("readwrite", (store) => store.clear());
    },
  };
}

/**
 * Selects the best persistent {@link LocalModelStore} available in the current
 * browser, preferring CacheStorage and falling back to IndexedDB (or memory).
 *
 * @returns A {@link LocalModelStore} instance safe to use in any environment.
 * @example
 * ```ts
 * import { createDefaultModelStore } from "@pelen/kit/ui";
 *
 * const store = createDefaultModelStore();
 * ```
 */
export function createDefaultModelStore(): LocalModelStore {
  try {
    if (typeof caches !== "undefined" && typeof caches.open === "function") {
      return createCacheStorageModelStore();
    }
  } catch {
    // Sandboxed iframes or restricted environments may throw SecurityError on caches access.
  }
  try {
    if (typeof indexedDB !== "undefined" && typeof indexedDB.open === "function") {
      return createIndexedDbModelStore();
    }
  } catch {
    // Sandboxed iframes or restricted environments may throw SecurityError on indexedDB access.
  }
  return createMemoryModelStore();
}

/** Options for {@link getLocalModelStatus}, {@link deleteLocalModel}, and {@link clearLocalModelCache}. */
export interface LocalModelCacheOptions {
  /** Model storage backend. @default undefined */
  store?: LocalModelStore;
}

/** Options for {@link downloadLocalModel}. */
export interface DownloadLocalModelOptions extends LocalModelCacheOptions {
  /** Abort signal used to cancel in-flight downloads. @default undefined */
  signal?: AbortSignal;
  /** Re-download files even if they already exist in cache. @default false */
  force?: boolean;
  /** Custom `fetch` implementation for tests or proxies. @default undefined */
  fetchFn?: typeof fetch;
  /** Called as bytes arrive or cached files are accounted for. */
  onProgress?: (progress: LocalModelDownloadProgress) => void;
}

function createAbortError(): Error {
  const err = new Error("Model download was aborted.");
  err.name = "AbortError";
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) {
    return;
  }
  if (signal.reason instanceof Error) {
    throw signal.reason;
  }
  throw createAbortError();
}

function concatChunks(chunks: readonly Uint8Array[], totalBytes: number): Uint8Array {
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Inspects which files of a {@link LocalVoiceModel} are currently stored in cache.
 *
 * @param model - Model metadata entry from {@link LOCAL_VOICE_MODELS}.
 * @param options - Optional cache store override.
 * @returns Resolves to a {@link LocalModelStatus} summary.
 * @example
 * ```ts
 * import { LOCAL_VOICE_MODELS, getLocalModelStatus } from "@pelen/kit/ui";
 *
 * const status = await getLocalModelStatus(LOCAL_VOICE_MODELS[0]!);
 * ```
 */
export async function getLocalModelStatus(
  model: LocalVoiceModel,
  options: LocalModelCacheOptions = {},
): Promise<LocalModelStatus> {
  const store = options.store ?? createDefaultModelStore();
  const installedFiles: LocalVoiceModelFileRole[] = [];
  const missingFiles: LocalVoiceModelFileRole[] = [];
  let bytesStored = 0;

  for (const file of model.files) {
    const present = await store.has(file.url);
    if (present) {
      installedFiles.push(file.role);
      const knownSize = store.size ? await store.size(file.url) : null;
      bytesStored += knownSize !== null && knownSize >= 0 ? knownSize : file.sizeBytes;
    } else {
      missingFiles.push(file.role);
    }
  }

  return {
    modelId: model.id,
    installed: missingFiles.length === 0,
    installedFiles,
    missingFiles,
    bytesStored,
    totalBytes: model.totalBytes,
  };
}

/**
 * Downloads every required file for a {@link LocalVoiceModel} using streaming
 * `fetch`, reporting byte-level progress and persisting completed files only so
 * aborted downloads never leave corrupt partial entries in cache.
 *
 * @param model - Model metadata entry from {@link LOCAL_VOICE_MODELS}.
 * @param options - Store, `fetch`, abort signal, force flag, and progress callback.
 * @returns Resolves to a map from file role to cached bytes.
 * @remarks Rejects with an `Error` on non-OK HTTP responses, empty bodies, or abort.
 * @example
 * ```ts
 * import { LOCAL_VOICE_MODELS, downloadLocalModel } from "@pelen/kit/ui";
 *
 * await downloadLocalModel(LOCAL_VOICE_MODELS[0]!, {
 *   onProgress: (p) => console.log(`${p.percent}%`),
 * });
 * ```
 */
export async function downloadLocalModel(
  model: LocalVoiceModel,
  options: DownloadLocalModelOptions = {},
): Promise<Record<string, Uint8Array>> {
  const store = options.store ?? createDefaultModelStore();
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new Error("Fetch API is not available to download local voice models.");
  }

  const totalBytes = model.files.reduce((sum, file) => sum + file.sizeBytes, 0);
  const fileCount = model.files.length;
  const result: Record<string, Uint8Array> = {};
  let completedBytes = 0;

  for (let fileIndex = 0; fileIndex < fileCount; fileIndex += 1) {
    throwIfAborted(options.signal);
    const file = model.files[fileIndex]!;

    if (!options.force) {
      const existing = await store.get(file.url);
      if (existing && existing.byteLength > 0) {
        result[file.role] = existing;
        completedBytes += file.sizeBytes;
        const loaded = Math.min(totalBytes, completedBytes);
        options.onProgress?.({
          modelId: model.id,
          fileRole: file.role,
          fileUrl: file.url,
          fileIndex,
          fileCount,
          fileLoadedBytes: existing.byteLength,
          fileTotalBytes: existing.byteLength,
          loadedBytes: loaded,
          totalBytes: Math.max(totalBytes, loaded),
          percent: totalBytes > 0 ? Math.min(100, Math.round((loaded / totalBytes) * 100)) : 100,
          fromCache: true,
        });
        continue;
      }
    }

    const response = await fetchFn(file.url, options.signal ? { signal: options.signal } : undefined);
    if (!response.ok) {
      throw new Error(
        `Failed to download model file "${file.filename}" (HTTP ${response.status}).`,
      );
    }

    const contentLengthHeader = response.headers.get("content-length");
    const parsedLength = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : Number.NaN;
    const fileTotalBytes =
      Number.isFinite(parsedLength) && parsedLength > 0 ? parsedLength : file.sizeBytes;
    const effectiveTotalBytes = Math.max(totalBytes, completedBytes + fileTotalBytes);

    let fileBytes: Uint8Array;
    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let fileLoadedBytes = 0;
      try {
        while (true) {
          throwIfAborted(options.signal);
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          if (value && value.byteLength > 0) {
            chunks.push(value);
            fileLoadedBytes += value.byteLength;
            const loadedBytes = completedBytes + fileLoadedBytes;
            const denom = Math.max(effectiveTotalBytes, loadedBytes);
            options.onProgress?.({
              modelId: model.id,
              fileRole: file.role,
              fileUrl: file.url,
              fileIndex,
              fileCount,
              fileLoadedBytes,
              fileTotalBytes: Math.max(fileTotalBytes, fileLoadedBytes),
              loadedBytes,
              totalBytes: denom,
              percent: denom > 0 ? Math.min(100, Math.round((loadedBytes / denom) * 100)) : 100,
              fromCache: false,
            });
          }
        }
      } catch (err) {
        try {
          await reader.cancel();
        } catch {
          // Ignore stream cancel errors after abort/failure.
        }
        throw err;
      }
      fileBytes = concatChunks(chunks, fileLoadedBytes);
    } else {
      throwIfAborted(options.signal);
      fileBytes = new Uint8Array(await response.arrayBuffer());
      const loadedBytes = completedBytes + fileBytes.byteLength;
      const denom = Math.max(effectiveTotalBytes, loadedBytes);
      options.onProgress?.({
        modelId: model.id,
        fileRole: file.role,
        fileUrl: file.url,
        fileIndex,
        fileCount,
        fileLoadedBytes: fileBytes.byteLength,
        fileTotalBytes: Math.max(fileTotalBytes, fileBytes.byteLength),
        loadedBytes,
        totalBytes: denom,
        percent: denom > 0 ? Math.min(100, Math.round((loadedBytes / denom) * 100)) : 100,
        fromCache: false,
      });
    }

    throwIfAborted(options.signal);
    if (fileBytes.byteLength === 0) {
      throw new Error(`Downloaded model file "${file.filename}" was empty.`);
    }
    await store.put(file.url, fileBytes, file.contentType);
    result[file.role] = fileBytes;
    completedBytes += file.sizeBytes;
  }

  return result;
}

/**
 * Deletes every cached file belonging to a {@link LocalVoiceModel}.
 *
 * @param model - Model metadata entry to remove.
 * @param options - Optional cache store override.
 * @example
 * ```ts
 * import { LOCAL_VOICE_MODELS, deleteLocalModel } from "@pelen/kit/ui";
 *
 * await deleteLocalModel(LOCAL_VOICE_MODELS[0]!);
 * ```
 */
export async function deleteLocalModel(
  model: LocalVoiceModel,
  options: LocalModelCacheOptions = {},
): Promise<void> {
  const store = options.store ?? createDefaultModelStore();
  for (const file of model.files) {
    await store.delete(file.url);
  }
}

/**
 * Clears every cached local voice model file from the store.
 *
 * @param options - Optional cache store override.
 * @example
 * ```ts
 * import { clearLocalModelCache } from "@pelen/kit/ui";
 *
 * await clearLocalModelCache();
 * ```
 */
export async function clearLocalModelCache(options: LocalModelCacheOptions = {}): Promise<void> {
  const store = options.store ?? createDefaultModelStore();
  await store.clear();
}
