import { describe, expect, it, vi } from "vitest";
import { formatBytes } from "../../../src/ui/chat/attachment-strip.js";
import {
  LOCAL_VOICE_MODELS,
  clearLocalModelCache,
  createCacheStorageModelStore,
  createIndexedDbModelStore,
  createMemoryModelStore,
  deleteLocalModel,
  detectLocalVoiceRuntime,
  downloadLocalModel,
  getLocalModelStatus,
  getLocalVoiceModel,
} from "../../../src/ui/voice/local-models.js";
import type { LocalVoiceModel } from "../../../src/ui/voice/types.js";

function makeTinyModel(): LocalVoiceModel {
  return {
    id: "tiny-test",
    label: "Tiny Test Model",
    description: "Synthetic fixture model",
    architecture: "parakeet-tdt",
    recommended: false,
    license: "MIT",
    licenseUrl: "https://opensource.org/licenses/MIT",
    sourceRepo: "test/tiny",
    languages: ["en"],
    quantization: "int8",
    supportsWebGpu: true,
    supportsWasm: true,
    totalBytes: 20,
    files: [
      {
        role: "encoder",
        filename: "encoder.onnx",
        url: "https://example.com/encoder.onnx",
        sizeBytes: 12,
        contentType: "application/octet-stream",
      },
      {
        role: "vocab",
        filename: "vocab.txt",
        url: "https://example.com/vocab.txt",
        sizeBytes: 8,
        contentType: "text/plain",
      },
    ],
    config: {
      sampleRate: 16_000,
      featuresSize: 128,
      subsamplingFactor: 8,
      encoderHiddenSize: 4,
      decoderLayers: 1,
      decoderHiddenSize: 4,
      blankTokenId: 2,
      durations: [0, 1, 2],
      maxTokensPerStep: 5,
    },
  };
}

function makeChunkedResponse(chunks: Uint8Array[], status = 200, contentLength?: number): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
  const headers = new Headers();
  if (contentLength !== undefined) {
    headers.set("content-length", String(contentLength));
  }
  return new Response(stream, { status, headers });
}

describe("LOCAL_VOICE_MODELS catalog", () => {
  it("marks NVIDIA Parakeet TDT 0.6B v2 INT8 as recommended with CC-BY-4.0, routes INT8 catalog models to WASM, and includes Whisper MIT fallback", () => {
    const parakeet = getLocalVoiceModel("parakeet-tdt-0.6b-v2-int8");
    expect(parakeet).toBeDefined();
    expect(parakeet?.recommended).toBe(true);
    expect(parakeet?.license).toBe("CC-BY-4.0");
    expect(parakeet?.architecture).toBe("parakeet-tdt");
    // Dynamic INT8 ONNX models must not use onnxruntime-web WebGPU EP (corrupts activations).
    expect(parakeet?.supportsWebGpu).toBe(false);
    expect(parakeet?.supportsWasm).toBe(true);
    expect(parakeet?.totalBytes).toBeGreaterThan(600_000_000);
    expect(parakeet?.totalBytes).toBeLessThan(700_000_000);
    expect(parakeet?.files.reduce((sum, f) => sum + f.sizeBytes, 0)).toBe(parakeet?.totalBytes);
    for (const file of parakeet?.files ?? []) {
      expect(file.url.startsWith("https://huggingface.co/")).toBe(true);
    }

    const whisperBase = getLocalVoiceModel("whisper-base-int8");
    expect(whisperBase).toBeDefined();
    expect(whisperBase?.license).toBe("MIT");
    expect(whisperBase?.architecture).toBe("whisper");
    expect(whisperBase?.supportsWebGpu).toBe(false);
    expect(whisperBase?.supportsWasm).toBe(true);
    expect(whisperBase?.totalBytes).toBeGreaterThan(70_000_000);
    expect(whisperBase?.totalBytes).toBeLessThan(150_000_000);
    expect(whisperBase?.files.reduce((sum, f) => sum + f.sizeBytes, 0)).toBe(
      whisperBase?.totalBytes,
    );

    const whisperTiny = getLocalVoiceModel("whisper-tiny-int8");
    expect(whisperTiny).toBeDefined();
    expect(whisperTiny?.supportsWebGpu).toBe(false);
    expect(whisperTiny?.supportsWasm).toBe(true);

    for (const entry of LOCAL_VOICE_MODELS) {
      if (entry.quantization === "int8") {
        expect(entry.supportsWebGpu).toBe(false);
        expect(entry.supportsWasm).toBe(true);
      } else if (entry.quantization === "fp16") {
        expect(entry.supportsWebGpu).toBe(true);
        expect(entry.supportsWasm).toBe(true);
        expect(entry.files.reduce((sum, f) => sum + f.sizeBytes, 0)).toBe(entry.totalBytes);
      }
    }

    expect(getLocalVoiceModel("parakeet-tdt-0.6b-v2-fp16")?.supportsWebGpu).toBe(true);
    expect(getLocalVoiceModel("whisper-base-fp16")?.supportsWebGpu).toBe(true);
    expect(getLocalVoiceModel("whisper-tiny-fp16")?.supportsWebGpu).toBe(true);

    expect(LOCAL_VOICE_MODELS.filter((m) => m.recommended)).toHaveLength(1);
    expect(getLocalVoiceModel("missing-model")).toBeUndefined();
  });

  it("keeps model descriptions consistent with formatBytes(totalBytes) pills", () => {
    for (const model of LOCAL_VOICE_MODELS) {
      const formatted = formatBytes(model.totalBytes);
      const pillMatch = /^(\d+(?:\.\d+)?)\s*(MB|GB)$/.exec(formatted);
      expect(pillMatch, `${model.id} formatted size ${formatted} should be in MB or GB`).not.toBeNull();
      const unit = pillMatch![2]!;
      const descMatch = new RegExp(`~?(\\d+(?:\\.\\d+)?)\\s*${unit}`, "i").exec(model.description);
      expect(descMatch, `${model.id} description should state a matching ${unit} size`).not.toBeNull();
      const expected = unit === "GB" ? Number(pillMatch![1]) : Math.round(Number(pillMatch![1]));
      expect(Number(descMatch![1])).toBe(expected);
    }

    const parakeet = getLocalVoiceModel("parakeet-tdt-0.6b-v2-int8")!;
    expect(formatBytes(parakeet.totalBytes)).toBe("616.2 MB");
    expect(parakeet.description).toContain("~616 MB");
    expect(parakeet.description).not.toContain("646 MB");
  });
});

describe("detectLocalVoiceRuntime", () => {
  it("reports WebGPU when adapter is returned", async () => {
    const info = await detectLocalVoiceRuntime({
      navigator: {
        gpu: {
          requestAdapter: async () => ({
            info: { vendor: "amd", description: "Radeon 8060S" },
          }),
        },
      },
      wasmSupported: true,
    });

    expect(info.webgpuSupported).toBe(true);
    expect(info.webgpuAdapterAvailable).toBe(true);
    expect(info.executionProvider).toBe("webgpu");
    expect(info.statusMessage).toContain("Radeon 8060S");
  });

  it("explains HTTPS or localhost requirement when isSecureContext is false", async () => {
    const wasmFallback = await detectLocalVoiceRuntime({
      navigator: {},
      wasmSupported: true,
      isSecureContext: false,
    });
    expect(wasmFallback.webgpuSupported).toBe(false);
    expect(wasmFallback.webgpuAdapterAvailable).toBe(false);
    expect(wasmFallback.executionProvider).toBe("wasm");
    expect(wasmFallback.statusMessage).toContain("HTTPS");
    expect(wasmFallback.statusMessage).toContain("localhost");
    expect(wasmFallback.statusMessage.toLowerCase()).toContain("wasm");
    expect(wasmFallback.statusMessage).not.toContain("WebGPU is not supported in this browser");

    const noWasm = await detectLocalVoiceRuntime({
      navigator: {},
      wasmSupported: false,
      isSecureContext: false,
    });
    expect(noWasm.webgpuSupported).toBe(false);
    expect(noWasm.executionProvider).toBe("none");
    expect(noWasm.statusMessage).toContain("HTTPS");
    expect(noWasm.statusMessage).toContain("localhost");
    expect(noWasm.statusMessage).toContain("WebAssembly");
    expect(noWasm.statusMessage).not.toContain("WebGPU is not supported in this browser");

    // Reads globalThis.isSecureContext when env.isSecureContext is omitted.
    vi.stubGlobal("isSecureContext", false);
    try {
      const fromGlobal = await detectLocalVoiceRuntime({
        navigator: {},
        wasmSupported: true,
      });
      expect(fromGlobal.executionProvider).toBe("wasm");
      expect(fromGlobal.statusMessage).toContain("HTTPS");
      expect(fromGlobal.statusMessage).toContain("localhost");
      expect(fromGlobal.statusMessage).not.toContain("WebGPU is not supported in this browser");
    } finally {
      vi.unstubAllGlobals();
    }

    // Insecure context takes precedence even if navigator.gpu is mocked.
    const mockedGpuInsecure = await detectLocalVoiceRuntime({
      navigator: {
        gpu: {
          requestAdapter: async () => ({ info: { description: "Mock GPU" } }),
        },
      },
      wasmSupported: true,
      isSecureContext: false,
    });
    expect(mockedGpuInsecure.webgpuSupported).toBe(false);
    expect(mockedGpuInsecure.executionProvider).toBe("wasm");
    expect(mockedGpuInsecure.statusMessage).toContain("HTTPS");

    // Secure context without navigator.gpu still reports browser WebGPU unsupported.
    const secureMissing = await detectLocalVoiceRuntime({
      navigator: {},
      wasmSupported: true,
      isSecureContext: true,
    });
    expect(secureMissing.executionProvider).toBe("wasm");
    expect(secureMissing.statusMessage).toContain("WebGPU is not supported in this browser");
  });

  it("falls back to WASM when WebGPU is missing, returns null, or throws", async () => {
    const missing = await detectLocalVoiceRuntime({ navigator: {}, wasmSupported: true });
    expect(missing.executionProvider).toBe("wasm");
    expect(missing.statusMessage.toLowerCase()).toContain("wasm");

    const nullAdapter = await detectLocalVoiceRuntime({
      navigator: { gpu: { requestAdapter: async () => null } },
      wasmSupported: true,
    });
    expect(nullAdapter.webgpuSupported).toBe(true);
    expect(nullAdapter.webgpuAdapterAvailable).toBe(false);
    expect(nullAdapter.executionProvider).toBe("wasm");

    const rejected = await detectLocalVoiceRuntime({
      navigator: {
        gpu: {
          requestAdapter: async () => {
            throw new Error("GPU lost");
          },
        },
      },
      wasmSupported: true,
    });
    expect(rejected.executionProvider).toBe("wasm");

    const none = await detectLocalVoiceRuntime({ navigator: {}, wasmSupported: false });
    expect(none.executionProvider).toBe("none");
  });
});

describe("downloadLocalModel and cache stores", () => {
  it("streams chunks with byte-level progress, skips cached files, deletes, and clears", async () => {
    const model = makeTinyModel();
    const store = createMemoryModelStore();
    const progressEvents: Array<{ role: string; loadedBytes: number; percent: number; fromCache: boolean }> = [];

    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("encoder.onnx")) {
        return makeChunkedResponse(
          [new Uint8Array([1, 2, 3, 4, 5, 6]), new Uint8Array([7, 8, 9, 10, 11, 12])],
          200,
          12,
        );
      }
      return makeChunkedResponse([new Uint8Array([65, 66, 67, 68, 69, 70, 71, 72])], 200, 8);
    }) as unknown as typeof fetch;

    const first = await downloadLocalModel(model, {
      store,
      fetchFn,
      onProgress: (p) =>
        progressEvents.push({
          role: p.fileRole,
          loadedBytes: p.loadedBytes,
          percent: p.percent,
          fromCache: p.fromCache,
        }),
    });

    expect(first.encoder).toHaveLength(12);
    expect(first.vocab).toHaveLength(8);
    expect(progressEvents[0]?.loadedBytes).toBe(6);
    expect(progressEvents[progressEvents.length - 1]?.percent).toBe(100);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    const getSpy = vi.spyOn(store, "get");
    const status = await getLocalModelStatus(model, { store });
    expect(status.installed).toBe(true);
    expect(status.missingFiles).toEqual([]);
    expect(status.bytesStored).toBe(20);
    expect(getSpy).not.toHaveBeenCalled();
    getSpy.mockRestore();

    // Second call skips network and serves from cache.
    const cachedProgress: boolean[] = [];
    await downloadLocalModel(model, {
      store,
      fetchFn,
      onProgress: (p) => cachedProgress.push(p.fromCache),
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(cachedProgress).toEqual([true, true]);

    // force re-downloads.
    await downloadLocalModel(model, { store, fetchFn, force: true });
    expect(fetchFn).toHaveBeenCalledTimes(4);

    await deleteLocalModel(model, { store });
    const afterDelete = await getLocalModelStatus(model, { store });
    expect(afterDelete.installed).toBe(false);
    expect(afterDelete.missingFiles).toEqual(["encoder", "vocab"]);

    await store.put("https://example.com/other.bin", new Uint8Array([1]));
    await clearLocalModelCache({ store });
    expect(await store.list()).toEqual([]);
  });

  it("aborts cleanly without persisting partial files and rejects HTTP failures", async () => {
    const model = makeTinyModel();
    const store = createMemoryModelStore();
    const ac = new AbortController();

    const abortFetch = vi.fn(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3, 4]));
          ac.abort(new Error("User cancelled"));
          controller.enqueue(new Uint8Array([5, 6, 7, 8]));
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers: { "content-length": "12" } });
    }) as unknown as typeof fetch;

    await expect(
      downloadLocalModel(model, { store, fetchFn: abortFetch, signal: ac.signal }),
    ).rejects.toThrow("User cancelled");
    expect(await store.list()).toEqual([]);

    const errorFetch = vi.fn(async () => new Response("nope", { status: 404 })) as unknown as typeof fetch;
    await expect(downloadLocalModel(model, { store, fetchFn: errorFetch })).rejects.toThrow("HTTP 404");

    const emptyFetch = vi.fn(async () => new Response(new Uint8Array(0), { status: 200 })) as unknown as typeof fetch;
    await expect(downloadLocalModel(model, { store, fetchFn: emptyFetch })).rejects.toThrow("empty");
  });

  it("supports CacheStorage and IndexedDB adapters", async () => {
    const buckets = new Map<string, Map<string, Response>>();
    const fakeCacheStorage = {
      async open(name: string) {
        let bucket = buckets.get(name);
        if (!bucket) {
          bucket = new Map();
          buckets.set(name, bucket);
        }
        return {
          async match(url: RequestInfo | URL) {
            return bucket!.get(String(url))?.clone();
          },
          async put(url: RequestInfo | URL, response: Response) {
            bucket!.set(String(url), response.clone());
          },
          async delete(url: RequestInfo | URL) {
            return bucket!.delete(String(url));
          },
          async keys() {
            return [...bucket!.keys()].map((url) => new Request(url));
          },
        } as unknown as Cache;
      },
      async delete(name: string) {
        return buckets.delete(name);
      },
    } as unknown as CacheStorage;

    const csStore = createCacheStorageModelStore("test-cache", fakeCacheStorage);
    await csStore.put("https://example.com/a", new Uint8Array([9, 8, 7]), "application/octet-stream");
    expect(await csStore.has("https://example.com/a")).toBe(true);
    expect([...((await csStore.get("https://example.com/a")) ?? [])]).toEqual([9, 8, 7]);
    expect(await csStore.list()).toEqual(["https://example.com/a"]);
    await csStore.delete("https://example.com/a");
    expect(await csStore.has("https://example.com/a")).toBe(false);
    await csStore.put("https://example.com/b", new Uint8Array([1]));
    await csStore.clear();
    expect(await csStore.list()).toEqual([]);

    const rows = new Map<string, unknown>();
    let abortNextWrite = false;
    const makeReq = <T,>(compute: () => T, tx?: { oncomplete: (() => void) | null; onabort: (() => void) | null; error: Error | null }, mode?: IDBTransactionMode): IDBRequest<T> => {
      const req = {
        result: undefined as unknown as T,
        error: null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
      };
      queueMicrotask(() => {
        if (mode === "readwrite" && abortNextWrite) {
          abortNextWrite = false;
          if (tx) {
            tx.error = new Error("QuotaExceededError");
            tx.onabort?.();
          }
          return;
        }
        req.result = compute();
        req.onsuccess?.(new Event("success"));
        if (mode === "readwrite") {
          tx?.oncomplete?.();
        }
      });
      return req as unknown as IDBRequest<T>;
    };
    const fakeIdb = {
      open() {
        const db = {
          objectStoreNames: { contains: () => true },
          createObjectStore: vi.fn(),
          transaction(_storeName: string, mode: IDBTransactionMode) {
            const tx = {
              error: null as Error | null,
              oncomplete: null as (() => void) | null,
              onabort: null as (() => void) | null,
              onerror: null as (() => void) | null,
              objectStore() {
                return {
                  get: (k: string) => makeReq(() => rows.get(k), tx, mode),
                  getKey: (k: string) => makeReq(() => (rows.has(k) ? k : undefined), tx, mode),
                  put: (v: unknown, k: string) =>
                    makeReq(() => {
                      rows.set(k, v);
                      return k;
                    }, tx, mode),
                  delete: (k: string) =>
                    makeReq(() => {
                      rows.delete(k);
                      return undefined;
                    }, tx, mode),
                  getAllKeys: () => makeReq(() => [...rows.keys()], tx, mode),
                  clear: () =>
                    makeReq(() => {
                      rows.clear();
                      return undefined;
                    }, tx, mode),
                };
              },
            };
            return tx;
          },
        };
        const openReq = {
          result: db,
          error: null,
          onupgradeneeded: null as (() => void) | null,
          onblocked: null as (() => void) | null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
        };
        queueMicrotask(() => {
          openReq.onupgradeneeded?.();
          openReq.onsuccess?.();
        });
        return openReq as unknown as IDBOpenDBRequest;
      },
    } as unknown as IDBFactory;

    const idbStore = createIndexedDbModelStore("test-db", fakeIdb);
    await idbStore.put("https://example.com/x", new Uint8Array([3, 4, 5]));
    expect(await idbStore.has("https://example.com/x")).toBe(true);
    expect([...((await idbStore.get("https://example.com/x")) ?? [])]).toEqual([3, 4, 5]);
    expect(await idbStore.list()).toEqual(["https://example.com/x"]);
    abortNextWrite = true;
    await expect(
      idbStore.put("https://example.com/big", new Uint8Array([1, 2, 3])),
    ).rejects.toThrow("QuotaExceededError");
    await idbStore.delete("https://example.com/x");
    expect(await idbStore.has("https://example.com/x")).toBe(false);
    await idbStore.put("https://example.com/y", new Uint8Array([2]));
    await idbStore.clear();
    expect(await idbStore.list()).toEqual([]);

    expect(await csStore.size?.("https://example.com/missing")).toBeNull();
    await csStore.put("https://example.com/sized", new Uint8Array([1, 2, 3, 4]), "application/octet-stream");
    expect(await csStore.size?.("https://example.com/sized")).toBe(4);
  });
});
