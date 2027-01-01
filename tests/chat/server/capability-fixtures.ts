import {
  createRouter,
  custom,
  type CooldownStore,
  type EmbeddingConfig,
  type ProviderConfig,
  type Router,
  type Transport,
} from "../../../src/ai/index.js";
import type { AiCapability, AiRoute } from "../../../src/chat/protocol.js";
import {
  createAiSettingsService,
  memoryAiSettingsStore,
  type AiSettingsStore,
  type CreateAiSettingsServiceOptions,
} from "../../../src/chat/server/index.js";

export const chatA = { provider: "alpha", model: "chat-a" };
export const chatB = { provider: "beta", model: "chat-b" };
export const small = { provider: "alpha", model: "embed-small" };
/** Same weights as `small` on another host. */
export const twin = { provider: "beta", model: "embed-small-q8" };
export const large = { provider: "alpha", model: "embed-large" };
export const paint = { provider: "alpha", model: "paint-1" };
export const sketch = { provider: "beta", model: "sketch-1" };
export const hear = { provider: "alpha", model: "hear-1" };
export const listen = { provider: "beta", model: "listen-1" };

export const ALL_CAPABILITIES: readonly AiCapability[] = ["chat", "embedding", "image", "transcription"];

/** Each capability of {@link capabilityRouter} with its deployment ladder and a ladder to save. */
export const LADDERS: { capability: AiCapability; deployment: AiRoute[]; saved: AiRoute[] }[] = [
  { capability: "chat", deployment: [chatA, chatB], saved: [chatB, chatA] },
  { capability: "embedding", deployment: [small], saved: [twin, small] },
  { capability: "image", deployment: [paint], saved: [sketch, paint] },
  { capability: "transcription", deployment: [hear, listen], saved: [listen, hear] },
];

export const NOW = "2026-12-30T00:00:00.000Z";

const unused = (): never => { throw new Error("unused"); };

/** Transport whose chat calls fail, with the given overrides. */
export const transport = (overrides: Partial<Transport> = {}): Transport => ({
  complete: async () => unused(),
  stream: unused,
  ...overrides,
});

const capabilityTransport = (id: string) => transport({
  complete: async ({ route }) => ({ route, text: `${id}:${route.model}`, toolCalls: [], finishReason: "stop" }),
  async *stream({ route }) {
    yield { type: "start", route };
    yield { type: "text-delta", text: `${id}:${route.model}` };
    yield { type: "finish", route, reason: "stop" };
  },
  embed: async ({ input }) => ({ embeddings: input.map(() => [1, 0]) }),
  transcribe: async ({ route }) => ({ route, text: `heard by ${route.model}` }),
});

export const EMBEDDING: EmbeddingConfig = {
  models: [
    { ...small, id: small.model, label: "Small", dimensions: 64, default: true },
    { provider: twin.provider, id: twin.model, label: "Small Q8", space: small.model, dimensions: 64 },
    { provider: large.provider, id: large.model, label: "Large", dimensions: 256 },
  ],
};

/** Router with two providers that serve chat, embeddings, images and speech-to-text. */
export function capabilityRouter(
  options: { embedding?: EmbeddingConfig; extra?: ProviderConfig[]; cooldowns?: CooldownStore } = {},
) {
  return createRouter({
    providers: [
      custom({ id: "alpha", defaultModel: "chat-a", models: [{ id: "chat-a" }], transport: capabilityTransport("alpha") }),
      custom({ id: "beta", defaultModel: "chat-b", models: [{ id: "chat-b" }], transport: capabilityTransport("beta") }),
      ...(options.extra ?? []),
    ],
    env: {},
    ...(options.cooldowns !== undefined ? { cooldowns: options.cooldowns } : {}),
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

/** Minimal Router without any settings surface, like a hand-written one. */
export function bareRouter(
  status: Router["status"] = async () => ({ providers: [] }),
  listModels: Router["listModels"] = async () => ({ models: [] }),
): Router {
  return {
    status,
    listModels,
    complete: async () => unused(),
    stream: unused,
    completeObject: async () => unused(),
    transcribe: async () => unused(),
  } as unknown as Router;
}

/** Service that exposes all four capabilities of {@link capabilityRouter}. */
export function capabilityService<Ctx = undefined>(options: Partial<CreateAiSettingsServiceOptions<Ctx>> = {}) {
  return createAiSettingsService<Ctx>({
    router: capabilityRouter(),
    capabilities: ALL_CAPABILITIES,
    now: () => new Date(NOW),
    ...options,
  });
}

/** Store whose ladder of one capability always reads as the given row. */
export function storeWith<Ctx = undefined>(capability: AiCapability, row: unknown): AiSettingsStore<Ctx> {
  const inner = memoryAiSettingsStore<Ctx>();
  return {
    ...inner,
    readLadder: (ctx, requested) =>
      (requested === capability ? row : inner.readLadder(ctx, requested)) as ReturnType<AiSettingsStore["readLadder"]>,
  };
}

/** Store whose ladder reads fail for the given capabilities until `heal()` is called. */
export function brokenStore<Ctx = undefined>(...capabilities: AiCapability[]) {
  const inner = memoryAiSettingsStore<Ctx>();
  const error = new Error("db down sk-STORE-SECRET");
  let broken = true;
  const store: AiSettingsStore<Ctx> = {
    ...inner,
    readLadder(ctx, capability) {
      if (broken && capabilities.includes(capability)) throw error;
      return inner.readLadder(ctx, capability);
    },
  };
  return { store, error, heal: () => { broken = false; } };
}

/** Store whose writes fail. */
export function readOnlyStore<Ctx = undefined>(error = new Error("db down sk-STORE-SECRET")) {
  const fail = async () => { throw error; };
  const store: AiSettingsStore<Ctx> = { ...memoryAiSettingsStore<Ctx>(), saveLadder: fail, setModelDisabled: fail };
  return { store, error };
}

/** Principal shared by the multi-user tests. */
export interface UserCtx {
  userId: string;
}
export const alice: UserCtx = { userId: "alice" };
export const bob: UserCtx = { userId: "bob" };

/** Keyed store with separate state per user, which records the principals it was called with. */
export function principalStore() {
  const users = new Map<string, AiSettingsStore<UserCtx>>();
  const seen: UserCtx[] = [];
  const of = (ctx: UserCtx) => {
    seen.push(ctx);
    const existing = users.get(ctx.userId) ?? memoryAiSettingsStore<UserCtx>();
    users.set(ctx.userId, existing);
    return existing;
  };
  const store: AiSettingsStore<UserCtx> = {
    readLadder: (ctx, capability) => of(ctx).readLadder(ctx, capability),
    saveLadder: (ctx, write) => of(ctx).saveLadder(ctx, write),
    listDisabledModels: (ctx) => of(ctx).listDisabledModels(ctx),
    setModelDisabled: (ctx, route, disabled) => of(ctx).setModelDisabled(ctx, route, disabled),
  };
  return { store, seen };
}

export const live = { provider: "alpha", model: "alpha-live" };
export const alphaDefault = { provider: "alpha", model: "alpha-default" };
export const betaDefault = { provider: "beta", model: "beta-default" };

/** What the chat discovery of {@link liveRouter} answers, changeable between calls. */
export interface LiveState {
  /** Models that `alpha` reports, or the error its discovery fails with. */
  alpha: (string | { id: string; name?: string })[] | Error;
  /** Allowlist of `alpha`. */
  allow: string[];
  /** Discovery requests sent to `alpha`. */
  calls: number;
}

/** Chat Router with a live model (`alpha-live`) that its Catalog does not list. */
export function liveRouter(patch: Partial<LiveState> = {}, options: { fallback?: string[] } = {}) {
  const state: LiveState = { alpha: ["alpha-default", "alpha-live"], allow: ["alpha-*"], calls: 0, ...patch };
  const router = createRouter({
    providers: [
      custom({
        id: "alpha",
        defaultModel: "alpha-default",
        models: [{ id: "alpha-default" }],
        allow: state.allow,
        transport: transport({
          async listModels() {
            state.calls += 1;
            if (state.alpha instanceof Error) throw state.alpha;
            return state.alpha.map((entry) => typeof entry === "string" ? { id: entry } : entry);
          },
        }),
      }),
      custom({
        id: "beta",
        defaultModel: "beta-default",
        models: [{ id: "beta-default" }],
        allow: ["beta-*"],
        transport: transport(),
      }),
    ],
    env: {},
    ...(options.fallback !== undefined ? { fallback: options.fallback } : {}),
  });
  return { router, state };
}
