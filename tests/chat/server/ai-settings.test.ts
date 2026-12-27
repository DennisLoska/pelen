import { describe, expect, it, vi } from "vitest";
import { custom, memoryCooldownStore, pelen } from "../../../src/ai/index.js";
import type { Catalog, Router, RouterStatus, Transport } from "../../../src/ai/types.js";
import type { AiModelOverride, AiQuickPick, AiSettingsSnapshot } from "../../../src/chat/protocol.js";
import {
  buildAiSettingsSnapshot,
  createAiSettingsHandler,
  createAiSettingsLadderHandlers,
} from "../../../src/chat/server/ai-settings.js";
import {
  AiSettingsError,
  createAiSettingsService,
  type AiLadderService,
  type AiSettingsService,
} from "../../../src/chat/server/ai-settings-service.js";
import { memoryDisabledModelStore } from "../../../src/chat/server/index.js";

const ready = { provider: "openai", configured: true, defaultModel: "gpt-x", cooldowns: [], health: "ready" } as const;
const cooling = {
  provider: "anthropic", configured: true, defaultModel: "claude-x",
  cooldowns: [{ key: "anthropic", provider: "anthropic", until: Date.parse("2025-01-02T03:04:05.000Z"), reason: "rate_limited" as const }],
  health: "unknown" as const,
};
const unconfigured = { provider: "local", configured: false, defaultModel: "local-x", cooldowns: [], health: "unknown" } as const;
const status: RouterStatus = { providers: [ready, cooling, unconfigured] };
const catalog: Catalog = {
  models: [
    { provider: "openai", id: "gpt-x", name: "GPT X", allowed: true, capabilities: { images: true, tools: true, jsonSchema: true } },
    { provider: "openai", id: "gpt-denied", allowed: false, capabilities: { tools: true } },
    { provider: "anthropic", id: "claude-x", allowed: true, capabilities: { images: true, tools: false, jsonObject: true } },
  ],
};

function makeRouter(): Router {
  const providerEntry = Object.assign({}, ready, { apiKey: "sk-SECRET" });
  return {
    status: async (): Promise<RouterStatus> => ({ providers: [providerEntry, ...status.providers.slice(1)] }),
    listModels: async () => catalog,
    complete: async () => { throw new Error("unused"); },
    stream: () => { throw new Error("unused"); },
    completeObject: async () => { throw new Error("unused"); },
    transcribe: async () => { throw new Error("unused"); },
  };
}

const fixedNow = () => new Date("2025-02-03T04:05:06.000Z");
const defaultModel: AiModelOverride = { provider: "openai", model: "gpt-x" };
const quickPicks: AiQuickPick[] = [{ id: "fast", label: "Fast", provider: "openai", model: "gpt-x", capabilities: ["tools"] }];
const request = (method: string, body?: string) => new Request("http://local/ai-settings", {
  method,
  headers: body === undefined ? undefined : { "content-type": "application/json" },
  body,
});

describe("createAiSettingsHandler", () => {
  it("returns the default snapshot with router order, statuses, catalog capabilities, picks, and timestamp", async () => {
    const handler = createAiSettingsHandler({ router: makeRouter(), getOverride: () => null, setOverride: () => {}, defaults: defaultModel, quickPicks, now: fixedNow });
    const response = await handler(request("GET"));
    const body = await response.json() as AiSettingsSnapshot;
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toEqual({
      source: "defaults", effective: defaultModel, effectiveStatus: { state: "ready" }, override: null,
      ladder: ["openai", "anthropic", "local"],
      ladderRoutes: [
        { provider: "openai", model: "gpt-x", state: "ready" },
        { provider: "anthropic", model: "claude-x", state: "cooldown", cooldownUntil: "2025-01-02T03:04:05.000Z" },
        { provider: "local", model: "local-x", state: "unconfigured" },
      ],
      providers: [
        { id: "openai", state: "ready", ladderIndex: 0 },
        { id: "anthropic", state: "cooldown", cooldownUntil: "2025-01-02T03:04:05.000Z", ladderIndex: 1 },
        { id: "local", state: "unconfigured", ladderIndex: 2 },
      ],
      catalog: [
        { provider: "openai", model: "gpt-x", label: "GPT X", capabilities: ["vision", "tools", "json"] },
        { provider: "anthropic", model: "claude-x", capabilities: ["vision", "json"] },
      ],
      quickPicks, updatedAt: fixedNow().toISOString(),
    });
  });

  it("chooses the first allowed model from the first ready provider when defaults are omitted", async () => {
    const handler = createAiSettingsHandler({ router: makeRouter(), getOverride: () => null, setOverride: () => {}, now: fixedNow });
    const body = await (await handler(request("GET"))).json() as AiSettingsSnapshot;
    expect(body.effective).toEqual(defaultModel);
  });

  it("retains a pinned override but reports no effective route while it is cooled down", async () => {
    const override = { provider: "anthropic", model: "claude-x" };
    const handler = createAiSettingsHandler({ router: makeRouter(), getOverride: () => override, setOverride: () => {}, now: fixedNow });
    const body = await (await handler(request("GET"))).json() as AiSettingsSnapshot;
    expect(body).toMatchObject({ source: "override", override, effective: null });
  });

  it("sets an allowed model override on PUT and returns the updated snapshot", async () => {
    const setOverride = vi.fn<(ctx: string, override: AiModelOverride | null) => void>();
    const handler = createAiSettingsHandler({ router: makeRouter(), authorize: () => "alice", getOverride: () => ({ provider: "openai", model: "gpt-x" }), setOverride, now: fixedNow });
    const response = await handler(request("PUT", JSON.stringify({ provider: "openai", model: "gpt-x" })));
    expect(response.status).toBe(200);
    expect(setOverride).toHaveBeenCalledWith("alice", { provider: "openai", model: "gpt-x" });
    expect(await response.json()).toMatchObject({ source: "override", override: defaultModel, effective: defaultModel });
  });

  it("rejects unknown or disallowed models without saving", async () => {
    const setOverride = vi.fn();
    const handler = createAiSettingsHandler({ router: makeRouter(), getOverride: () => null, setOverride });
    for (const model of ["missing", "gpt-denied"]) {
      const response = await handler(request("PUT", JSON.stringify({ provider: "openai", model })));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: { code: "bad_request", message: "Unknown or disallowed model.", retryable: false } });
    }
    expect(setOverride).not.toHaveBeenCalled();
  });

  it("rejects malformed or incomplete PUT bodies without saving", async () => {
    const setOverride = vi.fn();
    const handler = createAiSettingsHandler({ router: makeRouter(), getOverride: () => null, setOverride });
    for (const body of ["{", JSON.stringify({ provider: "openai" }), JSON.stringify({ provider: 3, model: "gpt-x" }), JSON.stringify({ provider: "openai", model: null })]) {
      const response = await handler(request("PUT", body));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: { code: "bad_request", message: "Invalid AI settings request.", retryable: false } });
    }
    expect(setOverride).not.toHaveBeenCalled();
  });

  it("rejects request bodies larger than 16 KB without saving", async () => {
    const setOverride = vi.fn();
    const handler = createAiSettingsHandler({ router: makeRouter(), getOverride: () => null, setOverride });
    const response = await handler(request("PUT", "x".repeat(16_385)));
    expect(response.status).toBe(413);
    expect(setOverride).not.toHaveBeenCalled();
  });

  it("clears the override on DELETE and returns defaults", async () => {
    const setOverride = vi.fn<(ctx: string, override: AiModelOverride | null) => void>();
    const handler = createAiSettingsHandler({ router: makeRouter(), authorize: () => "alice", getOverride: () => null, setOverride, defaults: defaultModel, now: fixedNow });
    const response = await handler(request("DELETE"));
    expect(response.status).toBe(200);
    expect(setOverride).toHaveBeenCalledWith("alice", null);
    expect(await response.json()).toMatchObject({ source: "defaults", override: null, effective: defaultModel });
  });

  it("rejects unsupported methods with the Allow header", async () => {
    const handler = createAiSettingsHandler({ router: makeRouter(), getOverride: () => null, setOverride: () => {} });
    const response = await handler(request("POST"));
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, PUT, DELETE");
  });

  it("returns unauthorized when authorize returns null", async () => {
    const handler = createAiSettingsHandler({ router: makeRouter(), authorize: () => null, getOverride: () => null, setOverride: () => {} });
    const response = await handler(request("GET"));
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: "unauthorized" } });
  });

  it.each(["sync", "async"] as const)(
    "rejects a %s undefined authorization result before reading settings",
    async (mode) => {
      const getOverride = vi.fn(() => null);
      const setOverride = vi.fn();
      const authorize = vi.fn(() =>
        mode === "sync" ? undefined : Promise.resolve(undefined),
      );
      const handler = createAiSettingsHandler({
        router: makeRouter(),
        authorize,
        getOverride,
        setOverride,
      });

      const response = await handler(request("GET"));

      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({
        error: { code: "unauthorized", retryable: false },
      });
      expect(authorize).toHaveBeenCalledTimes(1);
      expect(getOverride).not.toHaveBeenCalled();
      expect(setOverride).not.toHaveBeenCalled();
    },
  );

  it("never serializes provider secrets or secret property names", async () => {
    const handler = createAiSettingsHandler({ router: makeRouter(), getOverride: () => null, setOverride: () => {}, now: fixedNow });
    const body = await (await handler(request("GET"))).json();
    expect(JSON.stringify(body)).not.toContain("sk-SECRET");
    expect(JSON.stringify(body)).not.toContain("apiKey");
  });

  it("rejects PUT with declared content-length > 16 KB, empty body, whitespace fields, or stream errors", async () => {
    const setOverride = vi.fn();
    const handler = createAiSettingsHandler({ router: makeRouter(), getOverride: () => null, setOverride });

    const oversizedHeader = new Request("http://local/ai-settings", {
      method: "PUT",
      headers: { "content-type": "application/json", "content-length": "16385" },
      body: "{}",
    });
    expect((await handler(oversizedHeader)).status).toBe(413);

    const emptyBody = new Request("http://local/ai-settings", { method: "PUT" });
    expect((await handler(emptyBody)).status).toBe(400);

    for (const payload of [
      JSON.stringify(["openai", "gpt-x"]),
      JSON.stringify({ provider: "   ", model: "gpt-x" }),
      JSON.stringify({ provider: "openai", model: "   " }),
    ]) {
      const res = await handler(request("PUT", payload));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: { code: "bad_request", message: "Invalid AI settings request.", retryable: false } });
    }

    let cancelled = false;
    const streamingOversize = new Request("http://local/ai-settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(9_000));
        },
        cancel() {
          cancelled = true;
        },
      }),
      // @ts-expect-error duplex is required by undici for ReadableStream request bodies
      duplex: "half",
    });
    expect((await handler(streamingOversize)).status).toBe(413);
    expect(cancelled).toBe(true);

    const brokenStream = new Request("http://local/ai-settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new Error("stream boom"));
        },
      }),
      // @ts-expect-error duplex is required by undici for ReadableStream request bodies
      duplex: "half",
    });
    expect((await handler(brokenStream)).status).toBe(400);
    expect(setOverride).not.toHaveBeenCalled();
  });

  it("returns sanitized 500 responses when callbacks or router throw", async () => {
    const throwingRouter = (): Router => ({
      status: async () => { throw new Error("sk-ROUTER-SECRET"); },
      listModels: async () => { throw new Error("sk-CATALOG-SECRET"); },
      complete: async () => { throw new Error("unused"); },
      stream: () => { throw new Error("unused"); },
      completeObject: async () => { throw new Error("unused"); },
      transcribe: async () => { throw new Error("unused"); },
    });

    const authThrows = createAiSettingsHandler({
      router: makeRouter(),
      authorize: () => { throw new Error("sk-AUTH-SECRET"); },
      getOverride: () => null,
      setOverride: () => {},
    });
    const authRes = await authThrows(request("GET"));
    expect(authRes.status).toBe(500);
    expect(await authRes.text()).not.toContain("sk-AUTH-SECRET");

    const getThrows = createAiSettingsHandler({
      router: throwingRouter(),
      getOverride: () => null,
      setOverride: () => {},
    });
    const getRes = await getThrows(request("GET"));
    expect(getRes.status).toBe(500);
    expect(await getRes.text()).not.toContain("sk-ROUTER-SECRET");

    const putThrows = createAiSettingsHandler({
      router: throwingRouter(),
      getOverride: () => null,
      setOverride: () => {},
    });
    const putRes = await putThrows(request("PUT", JSON.stringify(defaultModel)));
    expect(putRes.status).toBe(500);
    expect(await putRes.text()).not.toContain("sk-CATALOG-SECRET");

    const deleteThrows = createAiSettingsHandler({
      router: makeRouter(),
      getOverride: () => null,
      setOverride: () => { throw new Error("sk-DB-SECRET"); },
    });
    const deleteRes = await deleteThrows(request("DELETE"));
    expect(deleteRes.status).toBe(500);
    expect(await deleteRes.text()).not.toContain("sk-DB-SECRET");
  });

  it("does not call setOverride and returns 500 when router.status() rejects during PUT or DELETE, and calls listModels once on PUT", async () => {
    const setOverride = vi.fn();
    const listModels = vi.fn(async () => catalog);
    const statusFailsRouter: Router = {
      status: async () => { throw new Error("sk-STATUS-FAILURE"); },
      listModels,
      complete: async () => { throw new Error("unused"); },
      stream: () => { throw new Error("unused"); },
      completeObject: async () => { throw new Error("unused"); },
      transcribe: async () => { throw new Error("unused"); },
    };
    const handler = createAiSettingsHandler({
      router: statusFailsRouter,
      getOverride: () => null,
      setOverride,
    });

    const putRes = await handler(request("PUT", JSON.stringify(defaultModel)));
    expect(putRes.status).toBe(500);
    expect(await putRes.text()).not.toContain("sk-STATUS-FAILURE");
    expect(setOverride).not.toHaveBeenCalled();
    expect(listModels).toHaveBeenCalledTimes(1);

    const deleteRes = await handler(request("DELETE"));
    expect(deleteRes.status).toBe(500);
    expect(await deleteRes.text()).not.toContain("sk-STATUS-FAILURE");
    expect(setOverride).not.toHaveBeenCalled();

    const listModelsOk = vi.fn(async () => catalog);
    const setOverrideOk = vi.fn();
    const okHandler = createAiSettingsHandler({
      router: {
        ...makeRouter(),
        listModels: listModelsOk,
      },
      getOverride: () => null,
      setOverride: setOverrideOk,
      now: fixedNow,
    });
    const okPut = await okHandler(request("PUT", JSON.stringify(defaultModel)));
    expect(okPut.status).toBe(200);
    expect(listModelsOk).toHaveBeenCalledTimes(1);
    expect(setOverrideOk).toHaveBeenCalledWith(undefined, defaultModel);
  });

  it("returns 413 without hanging when an oversize stream cancel() never settles", async () => {
    const setOverride = vi.fn();
    const handler = createAiSettingsHandler({
      router: makeRouter(),
      getOverride: () => null,
      setOverride,
    });

    let streamCancelCalled = false;
    const hangingStreamReq = new Request("http://local/ai-settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new Uint8Array(9_000));
        },
        cancel() {
          streamCancelCalled = true;
          return new Promise<void>(() => {});
        },
      }),
      // @ts-expect-error duplex is required by undici for ReadableStream request bodies
      duplex: "half",
    });

    const streamRes = await Promise.race([
      handler(hangingStreamReq),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("413 response hung on cancel()")), 500)),
    ]);
    expect(streamRes.status).toBe(413);
    expect(streamCancelCalled).toBe(true);

    let headerCancelCalled = false;
    const hangingHeaderReq = new Request("http://local/ai-settings", {
      method: "PUT",
      headers: { "content-type": "application/json", "content-length": "16385" },
      body: new ReadableStream<Uint8Array>({
        cancel() {
          headerCancelCalled = true;
          return new Promise<void>(() => {});
        },
      }),
      // @ts-expect-error duplex is required by undici for ReadableStream request bodies
      duplex: "half",
    });

    const headerRes = await Promise.race([
      handler(hangingHeaderReq),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("413 header response hung on cancel()")), 500)),
    ]);
    expect(headerRes.status).toBe(413);
    expect(headerCancelCalled).toBe(true);
    expect(setOverride).not.toHaveBeenCalled();
  });

  it("adds retryable to every error body and reports internal errors via onError with ctx", async () => {
    const errors: Array<[unknown, unknown]> = [];
    const handler = createAiSettingsHandler<{ userId: string }>({
      router: makeRouter(),
      authorize: () => ({ userId: "u1" }),
      getOverride: () => { throw new Error("store down sk-test-SECRET"); },
      setOverride: () => {},
      onError: (err, ctx) => errors.push([err, ctx]),
    });
    const response = await handler(request("GET"));
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain("SECRET");
    expect(JSON.parse(text)).toEqual({ error: { code: "internal", message: "Something went wrong. Please try again.", retryable: false } });
    expect(errors).toHaveLength(1);
    expect(errors[0]![1]).toEqual({ userId: "u1" });
  });

  it("reports authorize throws to onError with an undefined ctx", async () => {
    const errors: unknown[] = [];
    const handler = createAiSettingsHandler({
      router: makeRouter(),
      authorize: () => { throw new Error("boom"); },
      getOverride: () => null,
      setOverride: () => {},
      onError: (e) => errors.push(e),
    });
    expect((await handler(request("GET"))).status).toBe(500);
    expect(errors).toHaveLength(1);
  });

  it("does not report client validation errors (AiSettingsError) to onError", async () => {
    const onError = vi.fn();
    const handler = createAiSettingsHandler({ router: makeRouter(), getOverride: () => null, setOverride: () => {}, onError });
    const response = await handler(request("PUT", JSON.stringify({ provider: "nope", model: "nope" })));
    expect(response.status).toBe(400);
    expect(onError).not.toHaveBeenCalled();
  });

  const INTERNAL_BODY = { error: { code: "internal", message: "Something went wrong. Please try again.", retryable: false } };

  it("reports a throwing setOverride on PUT to onError and returns a sanitized 500", async () => {
    const raw = new Error("put store down sk-test-SECRET");
    const onError = vi.fn();
    const handler = createAiSettingsHandler({
      router: makeRouter(),
      getOverride: () => null,
      setOverride: () => { throw raw; },
      onError,
    });
    const response = await handler(request("PUT", JSON.stringify(defaultModel)));
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("put store down");
    expect(JSON.parse(text)).toEqual(INTERNAL_BODY);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(raw, undefined);
  });

  it("reports a throwing setOverride on DELETE to onError and returns a sanitized 500", async () => {
    const raw = new Error("delete store down sk-test-SECRET");
    const onError = vi.fn();
    const handler = createAiSettingsHandler<{ userId: string }>({
      router: makeRouter(),
      authorize: () => ({ userId: "u2" }),
      getOverride: () => null,
      setOverride: async () => { throw raw; },
      onError,
    });
    const response = await handler(request("DELETE"));
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("delete store down");
    expect(JSON.parse(text)).toEqual(INTERNAL_BODY);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(raw, { userId: "u2" });
  });

  it("reports request body stream failures on PUT to onError and returns a sanitized 400", async () => {
    const raw = new Error("body pull failed sk-test-SECRET");
    const onError = vi.fn();
    const setOverride = vi.fn();
    const handler = createAiSettingsHandler({ router: makeRouter(), getOverride: () => null, setOverride, onError });
    const body = new ReadableStream<Uint8Array>({
      pull() {
        throw raw;
      },
    });
    const response = await handler(new Request("http://local/ai-settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body,
      duplex: "half",
    } as RequestInit));
    expect(response.status).toBe(400);
    const text = await response.text();
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("body pull failed");
    expect(JSON.parse(text)).toEqual({ error: { code: "bad_request", message: "Invalid AI settings request.", retryable: false } });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]![0]).toBe(raw);
    expect(setOverride).not.toHaveBeenCalled();
  });

  it("still returns the sanitized response when onError itself throws", async () => {
    const onError = vi.fn(() => { throw new Error("logger down sk-test-SECRET"); });
    const handler = createAiSettingsHandler({
      router: makeRouter(),
      getOverride: () => null,
      setOverride: () => { throw new Error("store down sk-test-SECRET"); },
      onError,
    });
    for (const req of [request("PUT", JSON.stringify(defaultModel)), request("DELETE")]) {
      const response = await handler(req);
      expect(response.status).toBe(500);
      const text = await response.text();
      expect(text).not.toContain("SECRET");
      expect(JSON.parse(text)).toEqual(INTERNAL_BODY);
    }
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it("contains async onError rejections and returns a sanitized 500", async () => {
    let reported = false;
    const handler = createAiSettingsHandler({
      router: makeRouter(),
      getOverride: () => { throw new Error("store down"); },
      setOverride: () => {},
      onError: async () => {
        reported = true;
        throw new Error("logger down");
      },
    });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const response = await handler(request("GET"));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual(INTERNAL_BODY);
      expect(reported).toBe(true);
      // Allow Node to report any rejection left unhandled after the microtasks drain.
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("enforces the 16 KiB cap on streamed bodies without Content-Length", async () => {
    const big = new TextEncoder().encode(JSON.stringify({ provider: "x", model: "y".repeat(20_000) }));
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(big.slice(0, 10_000));
        controller.enqueue(big.slice(10_000));
        controller.close();
      },
    });
    const handler = createAiSettingsHandler({ router: makeRouter(), getOverride: () => null, setOverride: () => {} });
    const response = await handler(new Request("http://local/ai-settings", { method: "PUT", body, duplex: "half" } as RequestInit));
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: { code: "bad_request", message: "Request body is too large.", retryable: false } });
  });
});

describe("buildAiSettingsSnapshot", () => {
  it("uses router.status().ladder for ladder order, ladderIndex, excluded providers, and default effective route", async () => {
    const noopTransport: Transport = {
      complete: async () => { throw new Error("unused"); },
      stream: () => { throw new Error("unused"); },
    };
    const router = pelen()
      .use(custom({
        id: "alpha",
        defaultModel: "alpha-1",
        models: [{ id: "alpha-1", name: "Alpha 1" }],
        transport: noopTransport,
      }))
      .use(custom({
        id: "beta",
        defaultModel: "beta-1",
        models: [{ id: "beta-1", name: "Beta 1" }],
        transport: noopTransport,
      }))
      .use(custom({
        id: "gamma",
        defaultModel: "gamma-1",
        models: [{ id: "gamma-1", name: "Gamma 1" }],
        transport: noopTransport,
      }))
      .fallback("gamma", "alpha")
      .build();

    const snapshot = await buildAiSettingsSnapshot(router, null, { now: fixedNow });

    expect(snapshot.ladder).toEqual(["gamma", "alpha"]);
    expect(snapshot.effective).toEqual({ provider: "gamma", model: "gamma-1" });
    expect(snapshot.providers).toEqual([
      { id: "alpha", state: "ready", ladderIndex: 1 },
      { id: "beta", state: "ready" },
      { id: "gamma", state: "ready", ladderIndex: 0 },
    ]);
    expect(snapshot.providers.find((p) => p.id === "beta")?.ladderIndex).toBeUndefined();
  });

  it("picks the next ready provider in ladder order when the first ladder provider is unavailable and ignores excluded ready providers", async () => {
    const router: Router = {
      status: async () => ({
        ladder: ["anthropic", "openai"],
        providers: [
          { provider: "excluded", configured: true, defaultModel: "ex-1", cooldowns: [], health: "ready" },
          { provider: "openai", configured: true, defaultModel: "gpt-x", cooldowns: [], health: "ready" },
          cooling,
        ],
      }),
      listModels: async () => ({
        models: [
          { provider: "excluded", id: "ex-1", allowed: true },
          { provider: "openai", id: "gpt-x", allowed: true },
          { provider: "anthropic", id: "claude-x", allowed: true },
        ],
      }),
      complete: async () => { throw new Error("unused"); },
      stream: () => { throw new Error("unused"); },
      completeObject: async () => { throw new Error("unused"); },
      transcribe: async () => { throw new Error("unused"); },
    };

    const snapshot = await buildAiSettingsSnapshot(router, null, { now: fixedNow });
    expect(snapshot.ladder).toEqual(["anthropic", "openai"]);
    expect(snapshot.effective).toEqual({ provider: "openai", model: "gpt-x" });
    expect(snapshot.providers).toEqual([
      { id: "excluded", state: "ready" },
      { id: "openai", state: "ready", ladderIndex: 1 },
      { id: "anthropic", state: "cooldown", cooldownUntil: "2025-01-02T03:04:05.000Z", ladderIndex: 0 },
    ]);
  });

  it("handles multiple cooldowns, missing capabilities, quick pick descriptions, and no ready models", async () => {
    const later = Date.parse("2025-01-03T00:00:00.000Z");
    const earlier = Date.parse("2025-01-01T00:00:00.000Z");
    const router: Router = {
      status: async () => ({
        providers: [
          {
            provider: "anthropic",
            configured: true,
            defaultModel: "claude-x",
            cooldowns: [
              { key: "anthropic", provider: "anthropic", until: earlier, reason: "rate_limited" },
              { key: "anthropic/claude-x", provider: "anthropic", until: later, reason: "timeout" },
            ],
            health: "unknown",
          },
          { provider: "empty-ready", configured: true, defaultModel: "none", cooldowns: [], health: "ready" },
          { provider: "local", configured: false, defaultModel: "local-x", cooldowns: [], health: "unknown" },
        ],
      }),
      listModels: async () => ({
        models: [
          { provider: "anthropic", id: "claude-bare", allowed: true },
        ],
      }),
      complete: async () => { throw new Error("unused"); },
      stream: () => { throw new Error("unused"); },
      completeObject: async () => { throw new Error("unused"); },
      transcribe: async () => { throw new Error("unused"); },
    };

    const snapshot = await buildAiSettingsSnapshot(router, null, {
      quickPicks: [{ id: "q1", label: "Q1", description: "Desc", provider: "anthropic", model: "claude-bare" }],
    });
    expect(snapshot.effective).toBeNull();
    expect(snapshot.providers[0]).toEqual({
      id: "anthropic",
      state: "cooldown",
      cooldownUntil: new Date(later).toISOString(),
      ladderIndex: 0,
    });
    expect(snapshot.catalog).toEqual([
      { provider: "anthropic", model: "claude-bare", capabilities: [] },
    ]);
    expect(snapshot.quickPicks).toEqual([
      { id: "q1", label: "Q1", description: "Desc", provider: "anthropic", model: "claude-bare" },
    ]);
    expect(Number.isNaN(Date.parse(snapshot.updatedAt))).toBe(false);
  });

  it("omits modelSettings while preserving discovered-override readiness for real routers", async () => {
    const noopTransport: Transport = {
      complete: async () => { throw new Error("unused"); },
      stream: () => { throw new Error("unused"); },
    };
    const router = pelen()
      .use(custom({
        id: "alpha",
        defaultModel: "alpha-1",
        models: [{ id: "alpha-1", name: "Alpha 1" }],
        transport: noopTransport,
      }))
      .build();

    expect(router.modelSettings).toBeDefined();

    const defaultSnapshot = await buildAiSettingsSnapshot(router, null, { now: fixedNow });
    expect("modelSettings" in defaultSnapshot).toBe(false);
    expect(defaultSnapshot.modelSettings).toBeUndefined();

    const discoveredOverride: AiModelOverride = {
      provider: "alpha",
      model: "live-discovered-model",
    };
    const overrideSnapshot = await buildAiSettingsSnapshot(router, discoveredOverride, {
      now: fixedNow,
    });
    expect(overrideSnapshot.effective).toEqual(discoveredOverride);
    expect(overrideSnapshot.effectiveStatus).toEqual({ state: "ready" });
    expect("modelSettings" in overrideSnapshot).toBe(false);
    expect(overrideSnapshot.modelSettings).toBeUndefined();
  });
});

it("uses the default model and evaluates cooldowns in the route quota scope", async () => {
  const cooldowns = memoryCooldownStore();
  const noopTransport: Transport = {
    complete: async () => { throw new Error("unused"); },
    stream: () => { throw new Error("unused"); },
  };
  const router = pelen().use(custom({
    id: "openai",
    defaultModel: "model-a",
    models: [{ id: "model-b" }, { id: "model-a" }],
    quotaScope: route => `${route.provider}/${route.model}`,
    transport: noopTransport,
  })).cooldowns(cooldowns).build();
  const a = { provider: "openai", model: "model-a" };
  const b = { provider: "openai", model: "model-b" };
  expect((await buildAiSettingsSnapshot(router, null)).effective).toEqual(a);
  const until = Date.now() + 60_000;
  await cooldowns.set({ key: "openai/model-b", provider: "openai", until, reason: "rate_limited" });
  const defaultSnapshot = await buildAiSettingsSnapshot(router, null);
  expect(defaultSnapshot.providers[0]?.state).toBe("ready");
  expect(defaultSnapshot.effective).toEqual(a);
  expect(await buildAiSettingsSnapshot(router, b)).toMatchObject({ effective: null, effectiveStatus: { state: "cooldown", cooldownUntil: new Date(until).toISOString() } });
  await cooldowns.set({ key: "openai/model-a", provider: "openai", until, reason: "rate_limited" });
  const unavailable = await buildAiSettingsSnapshot(router, null);
  expect(unavailable.providers[0]?.state).toBe("cooldown");
  expect(unavailable.effective).toBeNull();
});

it("does not inherit the default route's provider-named cooldown in a different quota scope", async () => {
  const cooldowns = memoryCooldownStore();
  const router = pelen().use(custom({
    id: "openai",
    defaultModel: "model-a",
    models: [{ id: "model-a" }, { id: "model-b" }],
    quotaScope: route => route.model === "model-a" ? route.provider : `${route.provider}/${route.model}`,
    transport: { complete: async () => { throw new Error("unused"); }, stream: () => { throw new Error("unused"); } },
  })).cooldowns(cooldowns).build();
  const b = { provider: "openai", model: "model-b" };
  const until = Date.now() + 60_000;
  await cooldowns.set({ key: "openai", provider: "openai", until, reason: "rate_limited" });
  const snapshot = await buildAiSettingsSnapshot(router, b);
  expect(snapshot.providers[0]?.state).toBe("cooldown");
  expect(snapshot.effective).toEqual(b);
  expect(snapshot).toMatchObject({ source: "override", effectiveStatus: { state: "ready" } });
});

it("reports an unconfigured status when a pinned route is missing from the catalog", async () => {
  const snapshot = await buildAiSettingsSnapshot(makeRouter(), { provider: "openai", model: "missing" });
  expect(snapshot).toMatchObject({ source: "override", effective: null, effectiveStatus: { state: "unconfigured" } });
});

const BASE_SNAPSHOT: AiSettingsSnapshot = {
  source: "defaults",
  effective: null,
  override: null,
  ladder: [],
  providers: [],
  catalog: [],
  quickPicks: [],
  updatedAt: "2025-02-03T04:05:06.000Z",
};

function stubSettingsService<Ctx = undefined>(
  ladder?: Partial<AiLadderService<Ctx>>,
): AiSettingsService<Ctx> {
  const base: AiSettingsService<Ctx> = {
    get: async () => BASE_SNAPSHOT,
    setOverride: async () => BASE_SNAPSHOT,
    resetOverride: async () => BASE_SNAPSHOT,
  };
  if (ladder === undefined) {
    return base;
  }
  return {
    ...base,
    ladder: {
      save: async () => BASE_SNAPSHOT,
      models: async () => ({ provider: "alpha", models: [], issues: [], checkedAt: null }),
      resolveRouting: async () => ({}),
      ...ladder,
    },
  };
}

const ladderRequest = (method: string, body?: string) =>
  new Request("http://local/ai-settings/ladder", {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body,
  });

const modelsRequest = (
  method: string,
  url = "http://local/ai-settings/ladder/models",
  body?: string,
) =>
  new Request(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body,
  });

describe("createAiSettingsHandler with a prebuilt service", () => {
  it("serves GET, PUT and DELETE through the shared AI Settings Service", async () => {
    const overrides = new Map<string, AiModelOverride | null>();
    const service = createAiSettingsService<{ userId: string }>({
      router: makeRouter(),
      getOverride: (ctx) => overrides.get(ctx.userId) ?? null,
      setOverride: (ctx, override) => {
        overrides.set(ctx.userId, override);
      },
      defaults: defaultModel,
      now: fixedNow,
    });
    const handler = createAiSettingsHandler({
      service,
      authorize: () => ({ userId: "alice" }),
    });

    const getResponse = await handler(request("GET"));
    expect(getResponse.status).toBe(200);
    expect(getResponse.headers.get("cache-control")).toBe("no-store");
    expect(await getResponse.json()).toMatchObject({
      source: "defaults",
      effective: defaultModel,
    });

    const putResponse = await handler(request("PUT", JSON.stringify(defaultModel)));
    expect(putResponse.status).toBe(200);
    expect(overrides.get("alice")).toEqual(defaultModel);
    expect(await putResponse.json()).toMatchObject({ source: "override", override: defaultModel });

    const deleteResponse = await handler(request("DELETE"));
    expect(deleteResponse.status).toBe(200);
    expect(overrides.get("alice")).toBeNull();
    expect(await deleteResponse.json()).toMatchObject({ source: "defaults", override: null });

    expect((await handler(request("POST"))).status).toBe(405);
  });

  it("keeps authorization and validation behavior through the service overload", async () => {
    const service = createAiSettingsService<{ userId: string }>({
      router: makeRouter(),
      getOverride: () => null,
      setOverride: () => {},
      now: fixedNow,
    });

    const unauthorized = createAiSettingsHandler({ service, authorize: () => null });
    expect((await unauthorized(request("GET"))).status).toBe(401);

    const handler = createAiSettingsHandler({
      service,
      authorize: () => ({ userId: "alice" }),
    });
    const response = await handler(
      request("PUT", JSON.stringify({ provider: "openai", model: "gpt-denied" })),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: { code: "bad_request", message: "Unknown or disallowed model.", retryable: false },
    });
  });
});

describe("createAiSettingsLadderHandlers", () => {
  it("saves a Ladder on PUT with the snapshot response and no-store caching", async () => {
    const save = vi.fn<AiLadderService["save"]>(async () => BASE_SNAPSHOT);
    const { ladder } = createAiSettingsLadderHandlers({
      service: stubSettingsService({ save }),
    });

    const response = await ladder(
      ladderRequest(
        "PUT",
        JSON.stringify({ expectedRevision: "0", routes: [{ provider: "alpha", model: "alpha-1" }] }),
      ),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(BASE_SNAPSHOT);
    const args = save.mock.calls[0]!;
    expect(args[0]).toBeUndefined();
    expect(args[1]).toEqual({
      expectedRevision: "0",
      routes: [{ provider: "alpha", model: "alpha-1" }],
    });
  });

  it("rejects wrong methods with the Allow header", async () => {
    const { ladder, models } = createAiSettingsLadderHandlers({
      service: stubSettingsService({}),
    });

    const ladderResponse = await ladder(ladderRequest("POST"));
    expect(ladderResponse.status).toBe(405);
    expect(ladderResponse.headers.get("allow")).toBe("PUT");

    const modelsResponse = await models(modelsRequest("PUT"));
    expect(modelsResponse.status).toBe(405);
    expect(modelsResponse.headers.get("allow")).toBe("GET, POST");
  });

  it("answers 404 after authorizing when Ladder editing is disabled", async () => {
    const authorize = vi.fn(() => ({ userId: "alice" }));
    const { ladder, models } = createAiSettingsLadderHandlers({
      service: stubSettingsService<{ userId: string }>(),
      authorize,
    });

    expect(
      (await ladder(ladderRequest("PUT", JSON.stringify({ expectedRevision: "0", routes: null }))))
        .status,
    ).toBe(404);
    expect(authorize).toHaveBeenCalledTimes(1);

    expect(
      (await models(modelsRequest("GET", "http://local/ai-settings/ladder/models?provider=alpha")))
        .status,
    ).toBe(404);
  });

  it("answers 400 for malformed JSON and service validation errors", async () => {
    const save = vi.fn(async () => {
      throw new AiSettingsError("invalid_request", "Invalid Ladder.", 400);
    });
    const { ladder } = createAiSettingsLadderHandlers({ service: stubSettingsService({ save }) });

    const malformed = await ladder(ladderRequest("PUT", "{"));
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({
      error: { code: "bad_request", retryable: false },
    });

    const empty = await ladder(
      ladderRequest("PUT", JSON.stringify({ expectedRevision: "0", routes: [] })),
    );
    expect(empty.status).toBe(400);
    expect(save).not.toHaveBeenCalled();

    const invalid = await ladder(ladderRequest("PUT", JSON.stringify({
      expectedRevision: "0",
      routes: [{ provider: "alpha", model: "disallowed" }],
    })));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      error: { code: "bad_request", message: "Invalid Ladder.", retryable: false },
    });
  });

  it("maps a stale revision to a 409 bad_request envelope", async () => {
    const conflictService = stubSettingsService({
      save: async () => {
        throw new AiSettingsError("conflict", "The Ladder changed. Reload and try again.", 409);
      },
    });
    const { ladder } = createAiSettingsLadderHandlers({ service: conflictService });

    const response = await ladder(
      ladderRequest("PUT", JSON.stringify({ expectedRevision: "0", routes: null })),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: "bad_request", retryable: false },
    });
  });

  it("caps request bodies at 16 KiB by default and at a custom maxBodyBytes", async () => {
    const service = stubSettingsService({ save: async () => BASE_SNAPSHOT });
    const { ladder } = createAiSettingsLadderHandlers({ service });

    const oversized = JSON.stringify({
      expectedRevision: "0",
      routes: null,
      padding: "x".repeat(16_500),
    });
    expect((await ladder(ladderRequest("PUT", oversized))).status).toBe(413);

    const custom = createAiSettingsLadderHandlers({ service, maxBodyBytes: 10 });
    const smallBody = JSON.stringify({ expectedRevision: "0", routes: null });
    expect((await custom.ladder(ladderRequest("PUT", smallBody))).status).toBe(413);
  });

  it("maps a storage outage to a retryable 503 unavailable envelope", async () => {
    const raw = new Error("database down sk-STORE-SECRET");
    const onError = vi.fn();
    const outageService = stubSettingsService({
      save: async () => {
        throw new AiSettingsError("unavailable", "Ladder storage is temporarily unavailable.", 503, raw);
      },
    });
    const { ladder } = createAiSettingsLadderHandlers({ service: outageService, onError });

    const response = await ladder(
      ladderRequest("PUT", JSON.stringify({ expectedRevision: "0", routes: null })),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: {
        code: "unavailable",
        message: "Ladder storage is temporarily unavailable.",
        retryable: true,
      },
    });
    expect(onError).toHaveBeenCalledExactlyOnceWith(raw, undefined);
  });

  it("answers 401 when authorization fails", async () => {
    const { ladder, models } = createAiSettingsLadderHandlers({
      service: stubSettingsService({ save: async () => BASE_SNAPSHOT }),
      authorize: () => null,
    });

    expect(
      (await ladder(ladderRequest("PUT", JSON.stringify({ expectedRevision: "0", routes: null }))))
        .status,
    ).toBe(401);
    expect(
      (await models(modelsRequest("GET", "http://local/ai-settings/ladder/models?provider=alpha")))
        .status,
    ).toBe(401);
  });

  it.each(["sync", "async"] as const)(
    "rejects a %s undefined authorization result before saving or reading the Ladder",
    async (mode) => {
      const save = vi.fn<AiLadderService["save"]>(async () => BASE_SNAPSHOT);
      const modelsSpy = vi.fn<AiLadderService["models"]>(
        async () => ({ provider: "alpha", models: [], issues: [], checkedAt: null }),
      );
      const authorize = vi.fn(() =>
        mode === "sync" ? undefined : Promise.resolve(undefined),
      );
      const { ladder, models } = createAiSettingsLadderHandlers({
        service: stubSettingsService({ save, models: modelsSpy }),
        authorize,
      });

      const ladderRes = await ladder(
        ladderRequest(
          "PUT",
          JSON.stringify({
            expectedRevision: "0",
            routes: [{ provider: "alpha", model: "alpha-1" }],
          }),
        ),
      );
      expect(ladderRes.status).toBe(401);
      expect(await ladderRes.json()).toMatchObject({
        error: { code: "unauthorized", retryable: false },
      });
      expect(save).not.toHaveBeenCalled();
      expect(authorize).toHaveBeenCalledTimes(1);

      const modelsRes = await models(
        modelsRequest("GET", "http://local/ai-settings/ladder/models?provider=alpha"),
      );
      expect(modelsRes.status).toBe(401);
      expect(await modelsRes.json()).toMatchObject({
        error: { code: "unauthorized", retryable: false },
      });
      expect(modelsSpy).not.toHaveBeenCalled();
      expect(authorize).toHaveBeenCalledTimes(2);
    },
  );

  it("lists Eligible Models on GET, forwards the request signal, and sets no-store", async () => {
    const modelsSpy = vi.fn<AiLadderService["models"]>(
      async () => ({
        provider: "alpha",
        models: [
          { provider: "alpha", model: "alpha-1", capabilities: [], source: "live" as const },
        ],
        issues: [],
        checkedAt: "2025-02-03T04:05:06.000Z",
      }),
    );
    const { models } = createAiSettingsLadderHandlers({
      service: stubSettingsService({ models: modelsSpy }),
    });

    const req = modelsRequest(
      "GET",
      "http://local/ai-settings/ladder/models?provider=alpha",
    );
    const response = await models(req);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ provider: "alpha" });

    const args = modelsSpy.mock.calls[0]!;
    expect(args[1]).toBe("alpha");
    expect(args[2]?.signal).toBe(req.signal);
  });

  it("answers 400 for missing, empty or duplicate provider query params", async () => {
    const modelsSpy = vi.fn<AiLadderService["models"]>(
      async () => ({ provider: "alpha", models: [], issues: [], checkedAt: null }),
    );
    const { models } = createAiSettingsLadderHandlers({
      service: stubSettingsService({ models: modelsSpy }),
    });

    for (const url of [
      "http://local/ai-settings/ladder/models",
      "http://local/ai-settings/ladder/models?provider=",
      "http://local/ai-settings/ladder/models?provider=alpha&provider=beta",
    ]) {
      const response = await models(modelsRequest("GET", url));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { code: "bad_request", retryable: false },
      });
    }
    expect(modelsSpy).not.toHaveBeenCalled();
  });

  it("refreshes Eligible Models on POST and passes refresh: true", async () => {
    const modelsSpy = vi.fn<AiLadderService["models"]>(
      async () => ({ provider: "alpha", models: [], issues: [], checkedAt: null }),
    );
    const { models } = createAiSettingsLadderHandlers({
      service: stubSettingsService({ models: modelsSpy }),
    });

    const response = await models(
      modelsRequest(
        "POST",
        "http://local/ai-settings/ladder/models",
        JSON.stringify({ provider: "alpha" }),
      ),
    );
    expect(response.status).toBe(200);
    expect(modelsSpy.mock.calls[0]?.[1]).toBe("alpha");
    expect(modelsSpy.mock.calls[0]?.[2]?.refresh).toBe(true);
  });

  it("maps unknown provider errors from the service to a 400", async () => {
    const { models } = createAiSettingsLadderHandlers({
      service: stubSettingsService({
        models: async () => {
          throw new AiSettingsError("invalid_request", "Unknown provider.", 400);
        },
      }),
    });

    const response = await models(
      modelsRequest("GET", "http://local/ai-settings/ladder/models?provider=zeta"),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: "bad_request", message: "Unknown provider.", retryable: false },
    });
  });
});

describe("AI Settings request cancellation", () => {
  it("suppresses request cancellation during a streamed settings body read", async () => {
    const controller = new AbortController();
    const onError = vi.fn();
    const setOverride = vi.fn();
    const handler = createAiSettingsHandler({
      router: makeRouter(),
      getOverride: () => null,
      setOverride,
      onError,
    });

    const body = new ReadableStream<Uint8Array>({
      pull(stream) {
        controller.abort();
        stream.error(new DOMException("body disconnected", "AbortError"));
      },
    });

    const response = await handler(new Request("http://local/ai-settings", {
      method: "PUT",
      body,
      signal: controller.signal,
      duplex: "half",
    } as RequestInit));

    expect(response.status).toBe(499);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(onError).not.toHaveBeenCalled();
    expect(setOverride).not.toHaveBeenCalled();
  });

  it("keeps reporting unrelated errors after the request aborts", async () => {
    const controller = new AbortController();
    const failure = new Error("storage failure");
    const onError = vi.fn();

    const handler = createAiSettingsHandler({
      router: makeRouter(),
      getOverride: () => {
        controller.abort();
        throw failure;
      },
      setOverride: () => {},
      onError,
    });

    const response = await handler(new Request("http://local/ai-settings", {
      signal: controller.signal,
    }));

    expect(response.status).toBe(500);
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure, undefined);
  });

  it("returns 499 without reporting when legacy GET rejects due to client cancellation", async () => {
    const controller = new AbortController();
    const onError = vi.fn();

    const handler = createAiSettingsHandler({
      router: makeRouter(),
      getOverride: () => {
        controller.abort();
        throw new DOMException("client disconnected", "AbortError");
      },
      setOverride: () => {},
      onError,
    });

    const response = await handler(new Request("http://local/ai-settings", {
      signal: controller.signal,
    }));

    expect(response.status).toBe(499);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(onError).not.toHaveBeenCalled();
  });

  it("returns 499 without reporting or running handler when request aborts during authorize", async () => {
    const onError = vi.fn();
    const getOverride = vi.fn(() => null);

    const throwingController = new AbortController();
    const throwingHandler = createAiSettingsHandler({
      router: makeRouter(),
      authorize: () => {
        throwingController.abort();
        throw new DOMException("auth aborted", "AbortError");
      },
      getOverride,
      setOverride: () => {},
      onError,
    });

    const thrownRes = await throwingHandler(new Request("http://local/ai-settings", {
      signal: throwingController.signal,
    }));
    expect(thrownRes.status).toBe(499);
    expect(onError).not.toHaveBeenCalled();
    expect(getOverride).not.toHaveBeenCalled();

    const resolvingController = new AbortController();
    const resolvingHandler = createAiSettingsHandler({
      router: makeRouter(),
      authorize: () => {
        resolvingController.abort();
        return { userId: "alice" };
      },
      getOverride,
      setOverride: () => {},
      onError,
    });

    const resolvedRes = await resolvingHandler(new Request("http://local/ai-settings", {
      signal: resolvingController.signal,
    }));
    expect(resolvedRes.status).toBe(499);
    expect(onError).not.toHaveBeenCalled();
    expect(getOverride).not.toHaveBeenCalled();
  });
});

describe("Disabled Model Store configuration", () => {
  it("rejects a store for a Router without modelSettings", () => {
    expect(() =>
      createAiSettingsService({ router: makeRouter(), disabledModelStore: memoryDisabledModelStore() }),
    ).toThrow(TypeError);
  });

  it("omits the models surface for a Router without modelSettings", async () => {
    const service = createAiSettingsService({ router: makeRouter() });
    expect(service.models).toBeUndefined();
    expect(await service.get(undefined)).not.toHaveProperty("modelSettings");
  });
});
