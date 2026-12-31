import { describe, expect, it, vi } from "vitest";
import { createMemoryModelStore, getLocalVoiceModel } from "../../../src/ui/voice/local-models.js";
import {
  createLocalWebGpuEngine,
  decodeParakeetTokens,
  decodeWhisperTokens,
  loadOnnxRuntimeWeb,
  parseParakeetVocab,
  parseWhisperTokenizer,
  runParakeetTdtGreedyDecode,
  runWhisperGreedyDecode,
  type OnnxInferenceSessionLike,
  type OnnxRuntimeWebLike,
  type OnnxTensorDtype,
  type OnnxTensorLike,
} from "../../../src/ui/voice/local-webgpu-engine.js";

class FakeTensor implements OnnxTensorLike {
  readonly type: OnnxTensorDtype;
  readonly data: Float32Array | Int32Array | BigInt64Array;
  readonly dims: readonly number[];

  constructor(
    type: OnnxTensorDtype,
    data: Float32Array | Int32Array | BigInt64Array,
    dims: readonly number[],
  ) {
    this.type = type;
    this.data = data;
    this.dims = dims;
  }
}

const createTensor = (
  dtype: OnnxTensorDtype,
  data: Float32Array | Int32Array | BigInt64Array,
  dims: readonly number[],
) => new FakeTensor(dtype, data, dims);

const WHISPER_OK_TOKENIZER = JSON.stringify({
  model: { vocab: { "Ġok": 7 } },
  added_tokens: [{ id: 50257, content: "<|endoftext|>", special: true }],
});

const webGpuRuntime = async () => ({
  webgpuSupported: true,
  webgpuAdapterAvailable: true,
  wasmSupported: true,
  executionProvider: "webgpu" as const,
  statusMessage: "WebGPU ready",
});

const wasmRuntime = async (statusMessage = "WASM") => ({
  webgpuSupported: false,
  webgpuAdapterAvailable: false,
  wasmSupported: true,
  executionProvider: "wasm" as const,
  statusMessage,
});

async function seedParakeet(
  store: ReturnType<typeof createMemoryModelStore>,
  model: NonNullable<ReturnType<typeof getLocalVoiceModel>>,
  vocabText = "<unk> 0\n▁Hi 1\n<blk> 2\n",
) {
  const enc = new TextEncoder();
  for (const file of model.files) {
    const bytes =
      file.role === "encoder"
        ? new Uint8Array([1])
        : file.role === "decoder_joint"
          ? new Uint8Array([2])
          : file.role === "vocab"
            ? enc.encode(vocabText)
            : enc.encode("{}");
    await store.put(file.url, bytes);
  }
}

async function seedWhisper(
  store: ReturnType<typeof createMemoryModelStore>,
  model: NonNullable<ReturnType<typeof getLocalVoiceModel>>,
  encByte = 1,
  decByte = 2,
) {
  const enc = new TextEncoder();
  for (const file of model.files) {
    const bytes =
      file.role === "encoder"
        ? new Uint8Array([encByte])
        : file.role === "decoder"
          ? new Uint8Array([decByte])
          : file.role === "tokenizer"
            ? enc.encode(WHISPER_OK_TOKENIZER)
            : enc.encode("{}");
    await store.put(file.url, bytes);
  }
}

describe("Parakeet vocab and Whisper tokenizer decoding", () => {
  it("parses NeMo vocab.txt and removes spaces before punctuation", () => {
    const vocab = parseParakeetVocab(
      ["<unk> 0", "▁Hello 1", ", 2", "▁world 3", "! 4", "<blk> 5"].join("\n"),
    );
    expect(vocab.blankTokenId).toBe(5);
    expect(decodeParakeetTokens([5, 1, 2, 0, 3, 4, 5], vocab)).toBe("Hello, world!");
  });

  it("parses Whisper tokenizer.json and reverses GPT-2 byte-level BPE including UTF-8", () => {
    // "Ġcafé" in GPT-2 byte encoding: space=Ġ, c=c, a=a, f=f, 0xc3=Ã, 0xa9=©
    const tokenizerJson = JSON.stringify({
      model: {
        vocab: {
          "ĠcafÃ©": 10,
          "!": 11,
        },
      },
      added_tokens: [
        { id: 50257, content: "<|endoftext|>", special: true },
        { id: 50259, content: "<|en|>", special: true },
        { id: 50261, content: "<|de|>", special: true },
      ],
    });
    const tok = parseWhisperTokenizer(tokenizerJson);
    expect(tok.languageTokenIds.de).toBe(50261);
    expect(decodeWhisperTokens([50259, 10, 11, 50257], tok)).toBe("café!");
  });
});

describe("runParakeetTdtGreedyDecode", () => {
  it("handles duration skips, LSTM state preservation across blanks, length clamping, and loop guards", async () => {
    const calls: Array<{
      target: number;
      state1Val: number;
      frameVal: number;
      targetType: string;
    }> = [];

    // 4 frames, encoderHiddenSize=2; frame values are [10, 20, 30, 40] in channel 0.
    const encoderOutputs = new Float32Array([10, 20, 30, 40, 0, 0, 0, 0]);
    const vocabSize = 4; // 0: unk, 1: A, 2: B, 3: <blk>
    const blank = 3;
    const durations = [0, 1, 2]; // logits length = 7

    let callIdx = 0;
    const decoderSession: OnnxInferenceSessionLike = {
      async run(feeds) {
        const frameVal = Number(feeds.encoder_outputs!.data[0]);
        const target = Number(feeds.targets!.data[0]);
        const state1Val = Number(feeds.input_states_1!.data[0]);
        calls.push({
          target,
          state1Val,
          frameVal,
          targetType: feeds.targets!.type ?? "",
        });

        const logits = new Float32Array(vocabSize + durations.length);
        let nextState1 = state1Val;
        if (callIdx === 0) {
          // Frame 0: emit token 1 with duration 0 (stay on frame 0, state updates to 11).
          logits[1] = 10;
          logits[vocabSize + 0] = 10;
          nextState1 = 11;
        } else if (callIdx === 1) {
          // Frame 0: emit blank with duration 0 (infinite-loop guard must advance to frame 1, state stays 11).
          logits[blank] = 10;
          logits[vocabSize + 0] = 10;
          nextState1 = 999; // Must be ignored on blank!
        } else if (callIdx === 2) {
          // Frame 1: emit token 2 with duration 2 (jump straight to frame 3, state updates to 22).
          logits[2] = 10;
          logits[vocabSize + 2] = 10;
          nextState1 = 22;
        } else {
          // Frame 3: emit blank with duration 1 (ends).
          logits[blank] = 10;
          logits[vocabSize + 1] = 10;
        }
        callIdx += 1;

        return {
          outputs: createTensor("float32", logits, [1, 1, 1, logits.length]),
          output_states_1: createTensor("float32", new Float32Array([nextState1, 0]), [1, 1, 2]),
          output_states_2: createTensor("float32", new Float32Array([nextState1, 0]), [1, 1, 2]),
        };
      },
    };

    const result = await runParakeetTdtGreedyDecode({
      encoderOutputs,
      encoderHiddenSize: 2,
      encodedLength: 99, // Overestimated length must clamp to maxFrames = 4.
      maxFrames: 4,
      decoderSession,
      createTensor,
      vocabSize,
      blankTokenId: blank,
      durations,
      decoderLayers: 1,
      decoderHiddenSize: 2,
      maxTokensPerStep: 5,
      targetDtype: "int64",
    });

    expect(result.tokenIds).toEqual([1, 2]);
    expect(result.tokenDurations).toEqual([0, 2]);
    expect(calls).toEqual([
      { target: blank, state1Val: 0, frameVal: 10, targetType: "int64" },
      { target: 1, state1Val: 11, frameVal: 10, targetType: "int64" },
      { target: 1, state1Val: 11, frameVal: 20, targetType: "int64" },
      { target: 2, state1Val: 22, frameVal: 40, targetType: "int64" },
    ]);
  });

  it("enforces maxTokensPerStep and honours AbortSignal", async () => {
    const decoderSession: OnnxInferenceSessionLike = {
      async run() {
        const logits = new Float32Array([0, 10, 0, 10, 0]); // Always emits token 1 with duration 0.
        return {
          outputs: createTensor("float32", logits, [1, 1, 1, 5]),
          output_states_1: createTensor("float32", new Float32Array([1]), [1, 1, 1]),
          output_states_2: createTensor("float32", new Float32Array([1]), [1, 1, 1]),
        };
      },
    };

    const capped = await runParakeetTdtGreedyDecode({
      encoderOutputs: new Float32Array([1]),
      encoderHiddenSize: 1,
      encodedLength: 1,
      maxFrames: 1,
      decoderSession,
      createTensor,
      vocabSize: 3,
      blankTokenId: 2,
      durations: [0, 1],
      decoderLayers: 1,
      decoderHiddenSize: 1,
      maxTokensPerStep: 3,
    });
    expect(capped.tokenIds).toEqual([1, 1, 1]);

    const ac = new AbortController();
    ac.abort(new Error("cancelled"));
    await expect(
      runParakeetTdtGreedyDecode({
        encoderOutputs: new Float32Array([1]),
        encoderHiddenSize: 1,
        encodedLength: 1,
        maxFrames: 1,
        decoderSession,
        createTensor,
        vocabSize: 3,
        blankTokenId: 2,
        durations: [0, 1],
        decoderLayers: 1,
        decoderHiddenSize: 1,
        maxTokensPerStep: 3,
        signal: ac.signal,
      }),
    ).rejects.toThrow("cancelled");
  });
});

describe("runWhisperGreedyDecode", () => {
  it("runs encoder once and autoregressively decodes until EOS", async () => {
    const encRun = vi.fn().mockResolvedValue({
      last_hidden_state: createTensor("float32", new Float32Array([1, 2]), [1, 1, 2]),
    });
    const emitted = [10, 11, 50];
    let step = 0;
    const decRun = vi.fn(async () => {
      const next = emitted[step++]!;
      const logits = new Float32Array(60);
      logits[next] = 100;
      return { logits: createTensor("float32", logits, [1, 1, 60]) };
    });

    const ids = await runWhisperGreedyDecode({
      inputFeatures: new Float32Array(80 * 3000),
      numMels: 80,
      numFrames: 3000,
      encoderSession: { run: encRun },
      decoderSession: { run: decRun },
      createTensor,
      promptTokenIds: [1, 2, 3, 4],
      eosTokenId: 50,
      maxTokens: 20,
    });

    expect(encRun).toHaveBeenCalledTimes(1);
    expect(decRun).toHaveBeenCalledTimes(3);
    expect(ids).toEqual([10, 11]);
  });
});

describe("createLocalWebGpuEngine", () => {
  it("routes built-in INT8 Parakeet and Whisper models directly to WASM even when WebGPU is available, and releases sessions", async () => {
    const store = createMemoryModelStore();
    const parakeet = getLocalVoiceModel("parakeet-tdt-0.6b-v2-int8")!;
    const whisperBase = getLocalVoiceModel("whisper-base-int8")!;
    await seedParakeet(store, parakeet, "<unk> 0\n▁Hi 1\n! 2\n<blk> 3\n");
    await seedWhisper(store, whisperBase, 3, 4);

    const encRelease = vi.fn();
    const decRelease = vi.fn();
    const providersTried: string[][] = [];
    let decStep = 0;
    let wStep = 0;

    const fakeOrt: OnnxRuntimeWebLike = {
      Tensor: FakeTensor,
      InferenceSession: {
        async create(bytes, opts) {
          providersTried.push([...(opts?.executionProviders ?? [])]);
          if (bytes[0] === 1) {
            return {
              release: encRelease,
              async run() {
                return {
                  outputs: createTensor("float32", new Float32Array([0, 0, 0, 0]), [1, 2, 2]),
                  encoded_lengths: createTensor("int64", BigInt64Array.from([2n]), [1]),
                };
              },
            };
          }
          if (bytes[0] === 2) {
            return {
              inputMetadata: [
                { name: "encoder_outputs", type: "float32" },
                { name: "targets", type: "int32" },
                { name: "target_length", type: "int32" },
              ],
              release: decRelease,
              async run(feeds) {
                expect(feeds.targets?.type).toBe("int32");
                const logits = new Float32Array(9); // 4 vocab + 5 durations
                if (decStep === 0) {
                  logits[1] = 10;
                  logits[4 + 1] = 10;
                } else {
                  logits[2] = 10;
                  logits[4 + 1] = 10;
                }
                decStep += 1;
                return {
                  outputs: createTensor("float32", logits, [1, 1, 1, 9]),
                  prednet_lengths: createTensor("int32", new Int32Array([1]), [1]),
                  output_states_1: createTensor("float32", new Float32Array(2 * 640), [2, 1, 640]),
                  output_states_2: createTensor("float32", new Float32Array(2 * 640), [2, 1, 640]),
                };
              },
            };
          }
          if (bytes[0] === 3) {
            return {
              async run() {
                return {
                  last_hidden_state: createTensor("float32", new Float32Array([0]), [1, 1, 1]),
                };
              },
            };
          }
          return {
            async run() {
              const logits = new Float32Array(50260);
              logits[wStep++ === 0 ? 7 : 50257] = 100;
              return { logits: createTensor("float32", logits, [1, 1, 50260]) };
            },
          };
        },
      },
    };

    const engine = createLocalWebGpuEngine({
      model: parakeet,
      store,
      ort: fakeOrt,
      detectRuntime: webGpuRuntime,
    });

    const result = await engine.transcribe(new Float32Array(1600));
    expect(result).toEqual({ text: "Hi!", language: "en" });
    expect(engine.getActiveExecutionProvider()).toBe("wasm");
    expect(providersTried).toEqual([["wasm"], ["wasm"]]);

    // Switching to Whisper Base INT8 also avoids WebGPU EP.
    const wRes = await engine.transcribe(new Float32Array(1600), { model: whisperBase });
    expect(wRes).toEqual({ text: "ok" });
    expect(engine.getActiveExecutionProvider()).toBe("wasm");
    expect(providersTried).toEqual([["wasm"], ["wasm"], ["wasm"], ["wasm"]]);

    // Defense-in-depth: even a custom/stale INT8 model with supportsWebGpu: true routes to WASM.
    providersTried.length = 0;
    decStep = 0;
    const staleInt8Model = {
      ...parakeet,
      id: "parakeet-custom-stale-int8",
      supportsWebGpu: true,
    };
    const staleRes = await engine.transcribe(new Float32Array(1600), { model: staleInt8Model });
    expect(staleRes).toEqual({ text: "Hi!", language: "en" });
    expect(engine.getActiveExecutionProvider()).toBe("wasm");
    expect(providersTried).toEqual([["wasm"], ["wasm"]]);

    await engine.dispose();
    expect(encRelease).toHaveBeenCalledTimes(2);
    expect(decRelease).toHaveBeenCalledTimes(2);
    expect(engine.getLoadedModelId()).toBeNull();
  }, 15_000);

  it("uses WebGPU for compatible float models, falls back to WASM on session failure, and rejects when no compatible provider is available", async () => {
    const store = createMemoryModelStore();
    const baseParakeet = getLocalVoiceModel("parakeet-tdt-0.6b-v2-int8")!;
    const fp16Model = {
      ...baseParakeet,
      id: "parakeet-tdt-fp16-custom",
      quantization: "fp16",
      supportsWebGpu: true,
      supportsWasm: true,
    };
    await seedParakeet(store, fp16Model);

    const providersTried: string[][] = [];
    let failWebGpu = false;
    const fakeOrt: OnnxRuntimeWebLike = {
      Tensor: FakeTensor,
      InferenceSession: {
        async create(bytes, opts) {
          providersTried.push([...(opts?.executionProviders ?? [])]);
          if (failWebGpu && opts?.executionProviders?.includes("webgpu")) {
            throw new Error("WebGPU shader compile failed");
          }
          if (bytes[0] === 1) {
            return {
              async run() {
                return {
                  outputs: createTensor("float32", new Float32Array([0, 0]), [1, 2, 1]),
                  encoded_lengths: createTensor("int64", BigInt64Array.from([1n]), [1]),
                };
              },
            };
          }
          return {
            async run() {
              return {
                outputs: createTensor("float32", new Float32Array([0, 10, 0, 0, 10, 0, 0, 0]), [
                  1, 1, 1, 8,
                ]),
                output_states_1: createTensor("float32", new Float32Array(2 * 640), [2, 1, 640]),
                output_states_2: createTensor("float32", new Float32Array(2 * 640), [2, 1, 640]),
              };
            },
          };
        },
      },
    };

    // 1. Float/FP16 model uses WebGPU when healthy.
    const okEngine = createLocalWebGpuEngine({
      model: fp16Model,
      store,
      ort: fakeOrt,
      detectRuntime: webGpuRuntime,
    });
    expect((await okEngine.transcribe(new Float32Array(1600))).text).toBe("Hi");
    expect(okEngine.getActiveExecutionProvider()).toBe("webgpu");
    expect(providersTried).toEqual([
      ["webgpu", "wasm"],
      ["webgpu", "wasm"],
    ]);
    await okEngine.dispose();

    // 2. Float/FP16 model falls back from WebGPU to WASM when WebGPU session creation fails.
    providersTried.length = 0;
    failWebGpu = true;
    const fallbackEngine = createLocalWebGpuEngine({
      model: fp16Model,
      store,
      ort: fakeOrt,
      detectRuntime: webGpuRuntime,
    });
    expect((await fallbackEngine.transcribe(new Float32Array(1600))).text).toBe("Hi");
    expect(fallbackEngine.getActiveExecutionProvider()).toBe("wasm");
    expect(providersTried[0]).toContain("webgpu");
    expect(providersTried[1]).toEqual(["wasm"]);
    await fallbackEngine.dispose();

    // 3. INT8 model without WASM support rejects explicitly instead of silently running WebGPU/WASM.
    const noWasmEngine = createLocalWebGpuEngine({
      model: baseParakeet,
      store,
      ort: fakeOrt,
      detectRuntime: async () => ({
        webgpuSupported: true,
        webgpuAdapterAvailable: true,
        wasmSupported: false,
        executionProvider: "webgpu",
        statusMessage: "WebGPU only",
      }),
    });
    await expect(noWasmEngine.transcribe(new Float32Array(1600))).rejects.toThrow(/WebAssembly/i);
    await noWasmEngine.dispose();
  });

  it("transcribes with Whisper and reports clear error when model is missing or onnxruntime-web absent", async () => {
    const store = createMemoryModelStore();
    const whisper = getLocalVoiceModel("whisper-tiny-int8")!;

    const engineMissing = createLocalWebGpuEngine({ model: whisper, store });
    await expect(engineMissing.transcribe(new Float32Array(1600))).rejects.toThrow("not downloaded");

    await seedWhisper(store, whisper);

    let step = 0;
    const fakeOrt: OnnxRuntimeWebLike = {
      Tensor: FakeTensor,
      InferenceSession: {
        async create(bytes) {
          if (bytes[0] === 1) {
            return {
              async run() {
                return {
                  last_hidden_state: createTensor("float32", new Float32Array([0]), [1, 1, 1]),
                };
              },
            };
          }
          return {
            async run() {
              const logits = new Float32Array(50260);
              logits[step++ === 0 ? 7 : 50257] = 100;
              return { logits: createTensor("float32", logits, [1, 1, 50260]) };
            },
          };
        },
      },
    };

    const whisperEngine = createLocalWebGpuEngine({
      model: whisper,
      store,
      ort: fakeOrt,
      detectRuntime: () => wasmRuntime("WASM fallback"),
    });

    expect(await whisperEngine.transcribe(new Float32Array(1600), { language: "en-US" })).toEqual({
      text: "ok",
      language: "en-US",
    });

    await expect(loadOnnxRuntimeWeb()).rejects.toThrow("loadOrt");
  }, 15_000);

  it("supports array inputMetadata for int64 targets, skips <1-hop Parakeet audio, deduplicates concurrent loads, and defers release during active decode", async () => {
    const store = createMemoryModelStore();
    const model = getLocalVoiceModel("parakeet-tdt-0.6b-v2-int8")!;
    await seedParakeet(store, model);

    let createCalls = 0;
    let encRuns = 0;
    let releaseCalls = 0;
    let sawTargetType = "";
    let releaseEncGate: (() => void) | undefined;

    const fakeOrt: OnnxRuntimeWebLike = {
      Tensor: FakeTensor,
      InferenceSession: {
        async create(bytes) {
          createCalls += 1;
          await Promise.resolve();
          if (bytes[0] === 1) {
            return {
              release: () => {
                releaseCalls += 1;
              },
              async run() {
                encRuns += 1;
                if (encRuns === 1) {
                  await new Promise<void>((res) => {
                    releaseEncGate = res;
                  });
                }
                return {
                  outputs: createTensor("float32", new Float32Array([0, 0]), [1, 2, 1]),
                  encoded_lengths: createTensor("int64", BigInt64Array.from([1n]), [1]),
                };
              },
            };
          }
          return {
            inputMetadata: [{ name: "targets", type: "tensor(int64)" }],
            release: () => {
              releaseCalls += 1;
            },
            async run(feeds) {
              sawTargetType = feeds.targets?.type ?? "";
              const logits = new Float32Array([0, 10, 0, 0, 10, 0, 0, 0]);
              return {
                outputs: createTensor("float32", logits, [1, 1, 1, 8]),
                output_states_1: createTensor("float32", new Float32Array(2 * 640), [2, 1, 640]),
                output_states_2: createTensor("float32", new Float32Array(2 * 640), [2, 1, 640]),
              };
            },
          };
        },
      },
    };

    const engine = createLocalWebGpuEngine({
      model,
      store,
      ort: fakeOrt,
      detectRuntime: wasmRuntime,
    });

    // Sub-hop audio (<160 samples) must return empty without running encoderSession.run().
    expect(await engine.transcribe(new Float32Array(10))).toEqual({ text: "" });
    expect(encRuns).toBe(0);
    // Reset so we test concurrent initial session loads too.
    await engine.unload();
    createCalls = 0;
    releaseCalls = 0;

    // Concurrent transcribe() calls share one session pair allocation.
    const t1 = engine.transcribe(new Float32Array(1600));
    const t2 = engine.transcribe(new Float32Array(1600));
    await vi.waitFor(() => expect(encRuns).toBeGreaterThanOrEqual(1));
    expect(createCalls).toBe(2); // 1 encoder + 1 decoder only

    // unload() during active transcription defers release() until active runs finish.
    const unloadPromise = engine.unload();
    expect(releaseCalls).toBe(0);
    releaseEncGate?.();
    const [r1, r2] = await Promise.all([t1, t2]);
    await unloadPromise;
    expect(r1.text).toBe("Hi");
    expect(r2.text).toBe("Hi");
    expect(sawTargetType).toBe("int64");
    expect(releaseCalls).toBe(2);
  });

  it("protects warm fast-path transcribe() from synchronous unload(), coalesces model switches during async release, and isolates per-waiter aborts", async () => {
    const store = createMemoryModelStore();
    const parakeet = getLocalVoiceModel("parakeet-tdt-0.6b-v2-int8")!;
    const whisper = getLocalVoiceModel("whisper-tiny-int8")!;
    await seedParakeet(store, parakeet);
    await seedWhisper(store, whisper, 3, 4);

    let parakeetReleased = false;
    const pendingReleases: Array<() => void> = [];
    let whisperCreateCalls = 0;
    const pendingWhisperCreates: Array<() => void> = [];
    let wStep = 0;

    const fakeOrt: OnnxRuntimeWebLike = {
      Tensor: FakeTensor,
      InferenceSession: {
        async create(bytes) {
          if (bytes[0] === 1) {
            return {
              release: () =>
                new Promise<void>((res) => {
                  pendingReleases.push(() => {
                    parakeetReleased = true;
                    res();
                  });
                }),
              async run() {
                if (parakeetReleased) throw new Error("Ran on released Parakeet session!");
                return {
                  outputs: createTensor("float32", new Float32Array([0, 0]), [1, 2, 1]),
                  encoded_lengths: createTensor("int64", BigInt64Array.from([1n]), [1]),
                };
              },
            };
          }
          if (bytes[0] === 2) {
            return {
              async run() {
                return {
                  outputs: createTensor("float32", new Float32Array([0, 10, 0, 0, 10, 0, 0, 0]), [1, 1, 1, 8]),
                  output_states_1: createTensor("float32", new Float32Array(2 * 640), [2, 1, 640]),
                  output_states_2: createTensor("float32", new Float32Array(2 * 640), [2, 1, 640]),
                };
              },
            };
          }
          whisperCreateCalls += 1;
          if (bytes[0] === 3 && whisperCreateCalls === 1) {
            await new Promise<void>((res) => {
              pendingWhisperCreates.push(res);
            });
          }
          if (bytes[0] === 3) {
            return {
              async run() {
                return {
                  last_hidden_state: createTensor("float32", new Float32Array([0]), [1, 1, 1]),
                };
              },
            };
          }
          return {
            async run() {
              const logits = new Float32Array(50260);
              logits[wStep++ % 2 === 0 ? 7 : 50257] = 100;
              return { logits: createTensor("float32", logits, [1, 1, 50260]) };
            },
          };
        },
      },
    };

    const engine = createLocalWebGpuEngine({
      model: parakeet,
      store,
      ort: fakeOrt,
      detectRuntime: wasmRuntime,
    });

    // Warm up Parakeet.
    expect((await engine.transcribe(new Float32Array(1600))).text).toBe("Hi");

    // 1. Synchronous unload() right after warm transcribe() must NOT release before encoderSession.run() finishes.
    const warmCall = engine.transcribe(new Float32Array(1600));
    const unloadWarm = engine.unload();
    expect(parakeetReleased).toBe(false);
    await vi.waitFor(() => expect(pendingReleases.length).toBeGreaterThan(0));
    pendingReleases.shift()?.();
    const [warmResult] = await Promise.all([warmCall, unloadWarm]);
    expect(warmResult.text).toBe("Hi");
    expect(parakeetReleased).toBe(true);

    // 2. Concurrent switches to Whisper while Parakeet release() is pending coalesce into one load,
    //    and aborting caller 1 does NOT abort caller 2.
    parakeetReleased = false;
    pendingReleases.length = 0;
    expect((await engine.transcribe(new Float32Array(1600))).text).toBe("Hi");

    const ac1 = new AbortController();
    const w1 = engine.transcribe(new Float32Array(1600), { model: whisper, signal: ac1.signal });
    const w2 = engine.transcribe(new Float32Array(1600), { model: whisper });
    ac1.abort(new Error("caller1 aborted"));
    await expect(w1).rejects.toThrow("caller1 aborted");
    await vi.waitFor(() => expect(pendingReleases.length).toBeGreaterThan(0));
    pendingReleases.shift()?.();
    await vi.waitFor(() => expect(pendingWhisperCreates.length).toBeGreaterThan(0));
    pendingWhisperCreates.shift()?.();
    expect((await w2).text).toBe("ok");
    expect(whisperCreateCalls).toBe(2); // 1 encoder + 1 decoder only
  }, 15_000);

  it("uses WebGPU for built-in FP16 models and enables ort.env.wasm.proxy when Worker is available", async () => {
    const store = createMemoryModelStore();
    const parakeetFp16 = getLocalVoiceModel("parakeet-tdt-0.6b-v2-fp16")!;
    const whisperBaseFp16 = getLocalVoiceModel("whisper-base-fp16")!;
    await seedParakeet(store, parakeetFp16, "<unk> 0\n▁Hi 1\n<blk> 2\n");
    await seedWhisper(store, whisperBaseFp16, 3, 4);

    const providersTried: string[][] = [];
    const wasmEnv: { proxy?: boolean } = {};
    let wStep = 0;

    const fakeOrt: OnnxRuntimeWebLike = {
      env: { wasm: wasmEnv },
      Tensor: FakeTensor,
      InferenceSession: {
        async create(bytes, opts) {
          providersTried.push([...(opts?.executionProviders ?? [])]);
          if (bytes[0] === 1) {
            return {
              async run() {
                return {
                  outputs: createTensor("float32", new Float32Array([0, 0]), [1, 2, 1]),
                  encoded_lengths: createTensor("int64", BigInt64Array.from([1n]), [1]),
                };
              },
            };
          }
          if (bytes[0] === 2) {
            return {
              async run() {
                const logits = new Float32Array(8);
                logits[1] = 10;
                logits[3 + 1] = 10;
                return {
                  outputs: createTensor("float32", logits, [1, 1, 1, 8]),
                  output_states_1: createTensor("float32", new Float32Array(2 * 640), [2, 1, 640]),
                  output_states_2: createTensor("float32", new Float32Array(2 * 640), [2, 1, 640]),
                };
              },
            };
          }
          if (bytes[0] === 3) {
            return {
              async run() {
                return {
                  last_hidden_state: createTensor("float32", new Float32Array([0]), [1, 1, 1]),
                };
              },
            };
          }
          return {
            async run() {
              const logits = new Float32Array(50260);
              logits[wStep++ % 2 === 0 ? 7 : 50257] = 100;
              return { logits: createTensor("float32", logits, [1, 1, 50260]) };
            },
          };
        },
      },
    };

    const hadWorker = "Worker" in globalThis;
    const prevWorker = (globalThis as { Worker?: unknown }).Worker;
    if (!hadWorker) {
      vi.stubGlobal("Worker", class FakeWorker {});
    }
    try {
      const engine = createLocalWebGpuEngine({
        model: parakeetFp16,
        store,
        loadOrt: async () => fakeOrt,
        detectRuntime: webGpuRuntime,
      });

      const pRes = await engine.transcribe(new Float32Array(1600));
      expect(pRes.text).toBe("Hi");
      expect(engine.getActiveExecutionProvider()).toBe("webgpu");
      expect(wasmEnv.proxy).toBe(true);

      const wRes = await engine.transcribe(new Float32Array(1600), { model: whisperBaseFp16 });
      expect(wRes.text).toBe("ok");
      expect(engine.getActiveExecutionProvider()).toBe("webgpu");
      expect(providersTried).toEqual([
        ["webgpu", "wasm"],
        ["webgpu", "wasm"],
        ["webgpu", "wasm"],
        ["webgpu", "wasm"],
      ]);

      // Respects enableWasmProxy: false
      const disabledEnv: { proxy?: boolean } = {};
      const engineNoProxy = createLocalWebGpuEngine({
        model: parakeetFp16,
        store,
        enableWasmProxy: false,
        loadOrt: async () => ({ ...fakeOrt, env: { wasm: disabledEnv } }),
        detectRuntime: webGpuRuntime,
      });
      await engineNoProxy.transcribe(new Float32Array(1600));
      expect(disabledEnv.proxy).toBeUndefined();
    } finally {
      if (!hadWorker) {
        vi.unstubAllGlobals();
      } else if (prevWorker !== undefined) {
        (globalThis as { Worker?: unknown }).Worker = prevWorker;
      }
    }
  });

  it("chunks audio longer than 30 seconds for both Parakeet and Whisper", async () => {
    const store = createMemoryModelStore();
    const parakeet = getLocalVoiceModel("parakeet-tdt-0.6b-v2-int8")!;
    const whisper = getLocalVoiceModel("whisper-tiny-int8")!;
    await seedParakeet(store, parakeet, "<unk> 0\n▁Hi 1\n<blk> 2\n");
    await seedWhisper(store, whisper, 3, 4);

    let parakeetEncCalls = 0;
    let whisperEncCalls = 0;
    let wStep = 0;

    const fakeOrt: OnnxRuntimeWebLike = {
      Tensor: FakeTensor,
      InferenceSession: {
        async create(bytes) {
          if (bytes[0] === 1) {
            return {
              async run() {
                parakeetEncCalls += 1;
                return {
                  outputs: createTensor("float32", new Float32Array([0, 0]), [1, 2, 1]),
                  encoded_lengths: createTensor("int64", BigInt64Array.from([1n]), [1]),
                };
              },
            };
          }
          if (bytes[0] === 2) {
            return {
              async run() {
                const logits = new Float32Array(8);
                logits[1] = 10;
                logits[3 + 1] = 10;
                return {
                  outputs: createTensor("float32", logits, [1, 1, 1, 8]),
                  output_states_1: createTensor("float32", new Float32Array(2 * 640), [2, 1, 640]),
                  output_states_2: createTensor("float32", new Float32Array(2 * 640), [2, 1, 640]),
                };
              },
            };
          }
          if (bytes[0] === 3) {
            return {
              async run() {
                whisperEncCalls += 1;
                return {
                  last_hidden_state: createTensor("float32", new Float32Array([0]), [1, 1, 1]),
                };
              },
            };
          }
          return {
            async run() {
              const logits = new Float32Array(50260);
              logits[wStep++ % 2 === 0 ? 7 : 50257] = 100;
              return { logits: createTensor("float32", logits, [1, 1, 50260]) };
            },
          };
        },
      },
    };

    const engine = createLocalWebGpuEngine({
      model: parakeet,
      store,
      ort: fakeOrt,
      detectRuntime: wasmRuntime,
    });

    // 31 seconds at 16 kHz = 496,000 samples -> 2 chunks (30s + 1s).
    const longPcm = new Float32Array(16_000 * 31);
    const pRes = await engine.transcribe(longPcm);
    expect(parakeetEncCalls).toBe(2);
    expect(pRes.text).toBe("Hi Hi");

    const wRes = await engine.transcribe(longPcm, { model: whisper });
    expect(whisperEncCalls).toBe(2);
    expect(wRes.text).toBe("ok ok");
  }, 15_000);
});
