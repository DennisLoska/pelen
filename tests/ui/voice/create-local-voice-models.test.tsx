import { createRoot } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createVoiceController, type VoiceController } from "../../../src/ui/voice/create-voice-controller.js";
import type { LocalVoiceModelsOptions } from "../../../src/ui/voice/create-local-voice-models.js";
import type { LocalWebGpuEngine } from "../../../src/ui/voice/local-webgpu-engine.js";
import {
  LOCAL_VOICE_MODELS,
  createMemoryModelStore,
  type DownloadLocalModelOptions,
} from "../../../src/ui/voice/local-models.js";
import type { LocalModelStore, LocalVoiceModel } from "../../../src/ui/voice/types.js";

const [parakeet, whisper] = [LOCAL_VOICE_MODELS[0]!, LOCAL_VOICE_MODELS.find(({ id }) => id === "whisper-base-int8")!];

async function install(store: LocalModelStore, model: LocalVoiceModel): Promise<void> {
  for (const file of model.files) await store.put(file.url, new Uint8Array([1]), file.contentType);
}

function fakeEngine(overrides: Partial<LocalWebGpuEngine> = {}): LocalWebGpuEngine {
  let model = parakeet;
  return {
    getModel: () => model,
    setModel: (next: string | LocalVoiceModel) => { if (typeof next !== "string") model = next; },
    getLoadedModelId: () => null,
    detectRuntime: vi.fn(async () => ({
      webgpuSupported: true, webgpuAdapterAvailable: true, wasmSupported: true,
      executionProvider: "webgpu" as const, statusMessage: "WebGPU ready",
    })),
    unload: vi.fn(async () => undefined),
    ...overrides,
  } as LocalWebGpuEngine;
}

/** A download that runs until the test ends it. */
function pendingDownload() {
  const calls: Array<{ options: DownloadLocalModelOptions; resolve: () => void; reject: (error: Error) => void }> = [];
  const download = vi.fn((_model: LocalVoiceModel, options: DownloadLocalModelOptions = {}) =>
    new Promise<Record<string, Uint8Array>>((resolve, reject) => {
      calls.push({ options, resolve: () => resolve({}), reject });
    }));
  return { calls, download };
}

const disposers: Array<() => void> = [];
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

function voiceWith(localModels: LocalVoiceModelsOptions, localEngine = fakeEngine()): VoiceController {
  return createRoot((dispose) => {
    disposers.push(dispose);
    return createVoiceController({ persistMode: false, localEngine, localModels });
  });
}

describe("voice.localModels", () => {
  it("checks the runtime once and the caches on every refresh, but nothing before", async () => {
    const store = createMemoryModelStore();
    const engine = fakeEngine();
    const voice = voiceWith({ store }, engine);
    expect(engine.detectRuntime).not.toHaveBeenCalled();
    // Not "unsupported": nobody knows yet.
    expect(voice.localModels.checkingRuntime()).toBe(true);
    expect(voice.localModels.status(parakeet.id)).toBeUndefined();

    const first = voice.localModels.refresh();
    expect(voice.localModels.checkingRuntime()).toBe(true);
    await first;
    expect(voice.localModels.checkingRuntime()).toBe(false);
    expect(voice.localRuntime()?.executionProvider).toBe("webgpu");
    expect(voice.localModels.status(parakeet.id)?.installed).toBe(false);

    await install(store, parakeet);
    await voice.localModels.refresh();
    expect(voice.localModels.status(parakeet.id)?.installed).toBe(true);
    expect(engine.detectRuntime).toHaveBeenCalledTimes(1);
  });

  it("survives a runtime check that fails", async () => {
    const voice = voiceWith({ store: createMemoryModelStore() }, fakeEngine({ detectRuntime: async () => { throw new Error("no"); } }));
    await voice.localModels.refresh();
    expect(voice.localModels.checkingRuntime()).toBe(false);
    expect(voice.localRuntime()).toBeNull();
  });

  it("reports progress and installs the model", async () => {
    const store = createMemoryModelStore();
    const { calls, download } = pendingDownload();
    const voice = voiceWith({ store, download });
    const done = voice.localModels.download(parakeet);
    expect(voice.localModels.progress(parakeet.id)?.percent).toBe(0);
    // A second click does not start a second download.
    void voice.localModels.download(parakeet);
    expect(download).toHaveBeenCalledTimes(1);

    calls[0]!.options.onProgress?.({ ...voice.localModels.progress(parakeet.id)!, percent: 42 });
    expect(voice.localModels.progress(parakeet.id)?.percent).toBe(42);
    await install(store, parakeet);
    calls[0]!.resolve();
    await done;
    expect(voice.localModels.progress(parakeet.id)).toBeUndefined();
    expect(voice.localModels.status(parakeet.id)?.installed).toBe(true);
  });

  it("keeps the progress of a restarted download when the cancelled one ends later", async () => {
    const { calls, download } = pendingDownload();
    const voice = voiceWith({ store: createMemoryModelStore(), download });
    const first = voice.localModels.download(parakeet);
    voice.localModels.cancelDownload(parakeet.id);
    expect(calls[0]!.options.signal?.aborted).toBe(true);
    void voice.localModels.download(parakeet);
    calls[0]!.reject(new Error("aborted"));
    await first;
    expect(voice.localModels.progress(parakeet.id)).toBeDefined();
    expect(voice.localModels.error()).toBeNull();
  });

  it("shows why a download failed until the next attempt", async () => {
    const { calls, download } = pendingDownload();
    const voice = voiceWith({ store: createMemoryModelStore(), download });
    const first = voice.localModels.download(parakeet);
    calls[0]!.reject(new Error("disk full"));
    await first;
    expect(voice.localModels.error()).toBe("disk full");
    void voice.localModels.download(parakeet);
    expect(voice.localModels.error()).toBeNull();
  });

  it("removes a model and unloads it", async () => {
    const store = createMemoryModelStore();
    await install(store, whisper);
    const engine = fakeEngine({ getLoadedModelId: () => whisper.id });
    const voice = voiceWith({ store }, engine);
    await voice.localModels.refresh();
    await voice.localModels.remove(whisper);
    expect(engine.unload).toHaveBeenCalled();
    expect(voice.localModels.status(whisper.id)?.installed).toBe(false);
  });

  it("aborts downloads with its voice controller", () => {
    const { calls, download } = pendingDownload();
    const voice = voiceWith({ store: createMemoryModelStore(), download });
    void voice.localModels.download(parakeet);
    for (const dispose of disposers.splice(0)) dispose();
    expect(calls[0]!.options.signal?.aborted).toBe(true);
  });

  it("uses the first model of a custom catalog", () => {
    const custom = { ...whisper, id: "custom-whisper", label: "Custom" };
    createRoot((dispose) => {
      const voice = createVoiceController({ persistMode: false, localModels: { models: [custom] } });
      expect(voice.localModels.models).toEqual([custom]);
      expect(voice.localModelId()).toBe("custom-whisper");
      dispose();
    });
  });
});
