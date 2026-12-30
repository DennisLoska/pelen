import { describe, expect, it, vi } from "vitest";

import { createBuilder } from "../../src/ai/builder.js";
import { createRouter, openai, pelen } from "../../src/ai/index.js";
import { testClock } from "../../src/testing/clock.js";
import { recordingUsageLedger } from "../../src/testing/stores.js";
import type {
  Cooldown,
  CooldownStore,
  ModelCapabilities,
  ModelDefinition,
  ModelMatcher,
  ProviderConfig,
  Router,
  RouterConfig,
  RouterHooks,
  StreamEvent,
  TextEmbedder,
  Transport,
} from "../../src/ai/types.js";
import { createRecordingFetch } from "./helpers/fetch.js";

async function* emptyStream(): AsyncGenerator<StreamEvent> {
  yield* [] as StreamEvent[];
}

const testTransport: Transport = {
  complete: async () => ({
    route: { provider: "custom", model: "model-1" },
    text: "",
    toolCalls: [],
    finishReason: "stop",
  }),
  stream: () => emptyStream(),
};

function createStore(): CooldownStore {
  const entries = new Map<string, Cooldown>();
  return {
    async get(key) {
      return entries.get(key);
    },
    async set(cooldown) {
      entries.set(cooldown.key, cooldown);
    },
    async list() {
      return [...entries.values()];
    },
  };
}

function createSpy(): {
  calls: RouterConfig[];
  router: Router & TextEmbedder;
  create: (config: RouterConfig) => Router & TextEmbedder;
} {
  const calls: RouterConfig[] = [];
  const router = { spy: "router" } as unknown as Router & TextEmbedder;
  return {
    calls,
    router,
    create: (config) => {
      calls.push(config);
      return router;
    },
  };
}

const openaiProvider: ProviderConfig = {
  kind: "openai",
  defaultModel: "gpt-6-luna",
  allow: ["gpt-6*"],
};

const anthropicProvider: ProviderConfig = {
  kind: "anthropic",
  defaultModel: "claude-haiku-5-5",
  allow: ["claude-*"],
};

describe("createBuilder", () => {
  it("returns the builder from every fluent method", () => {
    const spy = createSpy();
    const builder = createBuilder(spy.create);
    const store = createStore();
    const hooks: RouterHooks = { onEvent: () => undefined };

    expect(builder.use(openaiProvider)).toBe(builder);
    expect(builder.fallback("openai")).toBe(builder);
    expect(builder.policy({ maxAttempts: 2 })).toBe(builder);
    expect(builder.cooldowns(store)).toBe(builder);
    expect(builder.timeout(1_000)).toBe(builder);
    expect(builder.headers({ "x-request-id": "1" })).toBe(builder);
    expect(builder.hooks(hooks)).toBe(builder);
    expect(builder.build()).toBe(spy.router);
  });

  it("passes the equivalent declarative configuration to the router factory", () => {
    const spy = createSpy();
    const store = createStore();
    const hooks: RouterHooks = { onFallback: () => undefined };

    const builder = createBuilder(spy.create);
    builder
      .use(openaiProvider)
      .use(anthropicProvider)
      .fallback("anthropic", "openai")
      .policy({ maxAttempts: 4 })
      .cooldowns(store)
      .timeout(2_500)
      .headers({ "x-trace": "trace-1" })
      .hooks(hooks);

    const router = builder.build();

    expect(router).toBe(spy.router);
    expect(spy.calls).toHaveLength(1);
    expect(spy.calls[0]).toEqual({
      providers: [openaiProvider, anthropicProvider],
      fallback: ["anthropic", "openai"],
      policy: { maxAttempts: 4 },
      cooldowns: store,
      timeoutMs: 2_500,
      headers: { "x-trace": "trace-1" },
      hooks,
    });
  });

  it("does not mutate configurations handed to earlier builds", () => {
    const spy = createSpy();
    const builder = createBuilder(spy.create);

    builder.use(openaiProvider).timeout(1_000);
    builder.build();

    builder
      .use(anthropicProvider)
      .timeout(9_000)
      .fallback("openai", "anthropic")
      .headers({ "x-late": "1" });
    builder.build();

    expect(spy.calls).toHaveLength(2);

    const first = spy.calls[0]!;
    const second = spy.calls[1]!;
    expect(first).not.toBe(second);

    expect(first.providers).toHaveLength(1);
    expect(first.providers[0]).toEqual(openaiProvider);
    expect(first.timeoutMs).toBe(1_000);
    expect(first.fallback ?? []).toEqual([]);
    expect(first.headers ?? {}).toEqual({});

    expect(second.providers).toHaveLength(2);
    expect(second.timeoutMs).toBe(9_000);
    expect(second.fallback).toEqual(["openai", "anthropic"]);
    expect(second.headers).toEqual({ "x-late": "1" });
  });

  it("isolates built snapshots from post-build mutations to nested policy.retry and provider models/capabilities", () => {
    const spy = createSpy();
    const builder = createBuilder(spy.create);

    const capabilities: ModelCapabilities = { tools: true, jsonSchema: false };
    const modelDef: ModelDefinition = {
      id: "gpt-6-luna",
      name: "GPT 6 Luna",
      capabilities,
    };
    const models: ModelDefinition[] = [modelDef];
    const provider: ProviderConfig = {
      kind: "openai",
      defaultModel: "gpt-6-luna",
      models,
    };
    const retry = { maxRetries: 2, baseDelayMs: 100, maxDelayMs: 1_000 };

    builder.use(provider).policy({ retry });
    builder.build();

    // Mutate caller-owned nested objects after .build()
    retry.maxRetries = 99;
    retry.baseDelayMs = 9_999;
    retry.maxDelayMs = 99_999;
    modelDef.id = "mutated-model";
    modelDef.name = "Mutated";
    capabilities.tools = false;
    capabilities.jsonSchema = true;
    models.push({ id: "gpt-6.2-sol", capabilities: { images: true } });

    // Also update builder policy and build a second snapshot
    builder.policy({ retry: { maxRetries: 5, baseDelayMs: 50, maxDelayMs: 500 } });
    builder.build();

    expect(spy.calls).toHaveLength(2);
    const first = spy.calls[0]!;
    const second = spy.calls[1]!;

    expect(first.policy?.retry).toEqual({
      maxRetries: 2,
      baseDelayMs: 100,
      maxDelayMs: 1_000,
    });
    expect(first.providers[0]?.models).toEqual([
      {
        id: "gpt-6-luna",
        name: "GPT 6 Luna",
        capabilities: { tools: true, jsonSchema: false },
      },
    ]);

    expect(second.policy?.retry).toEqual({
      maxRetries: 5,
      baseDelayMs: 50,
      maxDelayMs: 500,
    });
    expect(second.providers[0]?.models).toEqual([
      {
        id: "gpt-6-luna",
        name: "GPT 6 Luna",
        capabilities: { tools: true, jsonSchema: false },
      },
    ]);
    expect(first.policy?.retry).not.toBe(second.policy?.retry);
    expect(first.providers[0]?.models).not.toBe(second.providers[0]?.models);
    expect(first.providers[0]?.models?.[0]).not.toBe(second.providers[0]?.models?.[0]);
    expect(first.providers[0]?.models?.[0]?.capabilities).not.toBe(
      second.providers[0]?.models?.[0]?.capabilities,
    );
  });

  it("preserves caller-owned object and function identities", () => {
    const spy = createSpy();
    const store = createStore();
    const hooks: RouterHooks = { onEvent: () => undefined };
    const fetchFn: typeof globalThis.fetch = async () => {
      throw new Error("fetch must not be called during construction");
    };
    const predicate: ModelMatcher = (model) => model.startsWith("custom-");

    const customProvider: ProviderConfig = {
      kind: "custom",
      id: "custom",
      defaultModel: "custom-1",
      transport: testTransport,
      fetch: fetchFn,
      allow: ["custom-*", predicate],
      models: [{ id: "custom-1" }],
    };

    createBuilder(spy.create).use(customProvider).cooldowns(store).hooks(hooks).build();

    const config = spy.calls[0]!;
    const provider = config.providers[0] as Extract<ProviderConfig, { kind: "custom" }>;

    expect(config.cooldowns).toBe(store);
    expect(config.hooks).toBe(hooks);
    expect(provider.transport).toBe(testTransport);
    expect(provider.fetch).toBe(fetchFn);
    expect(provider.allow?.[1]).toBe(predicate);
  });

  it("performs no network requests or credential probes while building", () => {
    const spy = createSpy();
    const fetchSpy = vi.fn();
    const globalFetch = vi.spyOn(globalThis, "fetch");

    try {
      createBuilder(spy.create)
        .use({
          kind: "openai",
          defaultModel: "gpt-6-luna",
          fetch: fetchSpy as unknown as typeof globalThis.fetch,
        })
        .build();

      expect(spy.calls).toHaveLength(1);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(globalFetch).not.toHaveBeenCalled();
    } finally {
      globalFetch.mockRestore();
    }
  });

  it("copies the embedding and image config", () => {
    const spy = createSpy();
    const step = { provider: "openai", model: "text-embedding-3-small" };
    const entry = { provider: "openai", id: "house-style", label: "House style" };
    const builder = createBuilder(spy.create)
      .use(openaiProvider)
      .embedding({ routes: [step], timeoutMs: 5 })
      .image({ models: [entry] });
    step.model = "changed-before-build";
    entry.label = "changed-before-build";
    builder.build();
    expect(spy.calls[0]?.embedding).toEqual({
      routes: [{ provider: "openai", model: "text-embedding-3-small" }],
      timeoutMs: 5,
    });
    expect(spy.calls[0]?.image).toEqual({ models: [{ provider: "openai", id: "house-style", label: "House style" }] });
  });

  it("copies Route steps passed to fallback", () => {
    const spy = createSpy();
    const step = { provider: "openai", model: "gpt-6.2-sol" };
    const builder = createBuilder(spy.create).use(openaiProvider).fallback("openai", step);
    step.model = "changed-before-build";
    builder.build();
    step.model = "changed-after-build";
    expect(spy.calls[0]?.fallback).toEqual(["openai", { provider: "openai", model: "gpt-6.2-sol" }]);
  });
});

const COMPLETION = {
  id: "chatcmpl-env", object: "chat.completion", created: 0, model: "gpt-test",
  choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
};

describe("Env Source plumbing", () => {
  it("uses .env() for credentials and .clock() for usage on the same router", async () => {
    const recording = createRecordingFetch([{ json: COMPLETION }]);
    const clock = testClock();
    const usage = recordingUsageLedger();
    const router = pelen()
      .use(openai({ defaultModel: "gpt-test", fetch: recording.fetch }))
      .usage(usage)
      .clock(clock)
      .env({ OPENAI_API_KEY: "sk-test-builder-env" })
      .build();
    clock.advance(1_000);
    await router.complete({ messages: [{ role: "user", content: "hi" }] });
    expect(recording.requests[0]?.headers.authorization).toBe("Bearer sk-test-builder-env");
    expect(usage.records[0]?.timestamp).toBe(clock.now());
  });

  it("accepts a lookup function on RouterConfig.env", async () => {
    const recording = createRecordingFetch([{ json: COMPLETION }]);
    const router = createRouter({
      providers: [openai({ defaultModel: "gpt-test", fetch: recording.fetch })],
      env: (name) => (name === "OPENAI_API_KEY" ? "sk-test-fn-env" : undefined),
    });
    await router.complete({ messages: [{ role: "user", content: "hi" }] });
    expect(recording.requests[0]?.headers.authorization).toBe("Bearer sk-test-fn-env");
  });
});
