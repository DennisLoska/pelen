import { createRouter, custom, type EmbeddingConfig, type ProviderConfig, type Transport } from "../../../src/ai/index.js";
import {
  createAiSettingsService,
  memoryLadderStore,
  type AiLadderStore,
  type CreateAiSettingsServiceOptions,
} from "../../../src/chat/server/index.js";

export const small = { provider: "alpha", model: "embed-small" };
/** Same weights as `small` on another host. */
export const twin = { provider: "beta", model: "embed-small-q8" };
export const large = { provider: "alpha", model: "embed-large" };
export const paint = { provider: "alpha", model: "paint-1" };
export const sketch = { provider: "beta", model: "sketch-1" };
export const hear = { provider: "alpha", model: "hear-1" };
export const listen = { provider: "beta", model: "listen-1" };

const transport = (overrides: Partial<Transport> = {}): Transport => ({
  complete: async () => { throw new Error("unused"); },
  stream: () => { throw new Error("unused"); },
  embed: async ({ input }) => ({ embeddings: input.map(() => [1, 0]) }),
  transcribe: async ({ route }) => ({ route, text: `heard by ${route.model}` }),
  ...overrides,
});

export const EMBEDDING: EmbeddingConfig = {
  models: [
    { ...small, id: small.model, label: "Small", dimensions: 64, default: true },
    { provider: twin.provider, id: twin.model, label: "Small Q8", space: small.model, dimensions: 64 },
    { provider: large.provider, id: large.model, label: "Large", dimensions: 256 },
  ],
};

/** Router with two providers that serve chat, embeddings, images and speech-to-text. */
export function capabilityRouter(options: { embedding?: EmbeddingConfig; extra?: ProviderConfig[] } = {}) {
  return createRouter({
    providers: [
      custom({ id: "alpha", defaultModel: "chat-a", models: [{ id: "chat-a" }], transport: transport() }),
      custom({ id: "beta", defaultModel: "chat-b", models: [{ id: "chat-b" }], transport: transport() }),
      ...(options.extra ?? []),
    ],
    env: {},
    embedding: options.embedding ?? EMBEDDING,
    image: {
      models: [
        { provider: paint.provider, id: paint.model, label: "Paint", default: true },
        { provider: sketch.provider, id: sketch.model, label: "Sketch" },
      ],
    },
    transcription: {
      models: [
        { provider: hear.provider, id: hear.model, label: "Hear", default: true },
        { provider: listen.provider, id: listen.model, label: "Listen", default: true },
      ],
    },
  });
}

/** Ladder Store whose reads fail until `heal()` is called. */
export function brokenStore<Ctx = undefined>(error = new Error("db down sk-STORE-SECRET")) {
  const inner = memoryLadderStore<Ctx>();
  let broken = true;
  const store: AiLadderStore<Ctx> = {
    read: (ctx) => {
      if (broken) throw error;
      return inner.read(ctx);
    },
    compareAndSet: (ctx, input) => inner.compareAndSet(ctx, input),
  };
  return { store, error, heal: () => { broken = false; } };
}

/** Service with a store for all three capabilities. */
export function capabilityService(options: Partial<CreateAiSettingsServiceOptions> = {}) {
  return createAiSettingsService({
    router: capabilityRouter(),
    capabilityLadders: {
      embedding: memoryLadderStore(),
      image: memoryLadderStore(),
      transcription: memoryLadderStore(),
    },
    now: () => new Date("2026-12-30T00:00:00.000Z"),
    ...options,
  });
}
