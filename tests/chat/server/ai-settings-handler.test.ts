import { describe, expect, it, vi } from "vitest";
import { anthropic, createRouter } from "../../../src/ai/index.js";
import type { AiProviderModels, AiSettingsSnapshot } from "../../../src/chat/protocol.js";
import {
  AiSettingsError,
  createAiSettingsHandler,
  createAiSettingsService,
  memoryAiSettingsStore,
  type AiSettingsService,
  type AiSettingsStore,
  type CreateAiSettingsHandlerOptions,
} from "../../../src/chat/server/index.js";
import { ALL_CAPABILITIES, brokenStore, capabilityService, LADDERS, readOnlyStore, sketch, small } from "./capability-fixtures.js";

const BASE = "http://local/api/ai/settings";
const LADDERS_URL = `${BASE}/ladders`;
const MODELS_URL = `${BASE}/models`;

const SNAPSHOT: AiSettingsSnapshot = {
  capabilities: {}, providers: [], models: { editable: true, disabled: [], inUse: [] }, updatedAt: "2025-02-03T04:05:06.000Z",
};
const INVENTORY: AiProviderModels = { capability: "chat", provider: "alpha", models: [], issues: [], checkedAt: null };
const LADDER = { capability: "chat", expectedRevision: "0", routes: [{ provider: "alpha", model: "alpha-1" }] };
const QUERY = { capability: "chat", provider: "alpha" };
const TOGGLE = { provider: "alpha", model: "alpha-1", enabled: false };
const INVALID = { error: { code: "bad_request", message: "Invalid AI settings request.", retryable: false } };
const INTERNAL = { error: { code: "internal", message: "Something went wrong. Please try again.", retryable: false } };

/** Service whose methods are spies. */
function spyService<Ctx = undefined>(overrides: Partial<AiSettingsService<Ctx>> = {}) {
  return {
    get: vi.fn(overrides.get ?? (async () => SNAPSHOT)),
    saveLadder: vi.fn(overrides.saveLadder ?? (async () => SNAPSHOT)),
    models: vi.fn(overrides.models ?? (async () => INVENTORY)),
    setModelEnabled: vi.fn(overrides.setModelEnabled ?? (async () => SNAPSHOT)),
    routes: vi.fn(async () => undefined),
  } satisfies AiSettingsService<Ctx>;
}
const serviceCalls = (service: object) =>
  Object.values(service).reduce((count: number, method) => count + vi.mocked(method as () => void).mock.calls.length, 0);

function send(method: string, url: string, body?: unknown, init: RequestInit = {}): Request {
  return new Request(url, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }),
    ...init,
  });
}

/** One valid request per method and path, with the service method that it reaches. */
const REQUESTS: [name: string, method: keyof AiSettingsService, create: (init?: RequestInit) => Request][] = [
  ["GET /", "get", (init) => send("GET", BASE, undefined, init)],
  ["PUT /ladders", "saveLadder", (init) => send("PUT", LADDERS_URL, LADDER, init)],
  ["GET /models", "models", (init) => send("GET", `${MODELS_URL}?capability=chat&provider=alpha`, undefined, init)],
  ["POST /models", "models", (init) => send("POST", MODELS_URL, QUERY, init)],
  ["PUT /models", "setModelEnabled", (init) => send("PUT", MODELS_URL, TOGGLE, init)],
];

describe("createAiSettingsHandler routing", () => {
  it.each([
    [0, [], SNAPSHOT],
    [1, [LADDER], SNAPSHOT],
    [2, [{ ...QUERY, refresh: false }], INVENTORY],
    [3, [{ ...QUERY, refresh: true }], INVENTORY],
    [4, [TOGGLE], SNAPSHOT],
  ] as const)("passes the context, input and signal of request %i to the service", async (index, input, result) => {
    const [, method, create] = REQUESTS[index]!;
    const service = spyService<{ userId: string }>();
    const handler = createAiSettingsHandler({ service, authorize: () => ({ userId: "alice" }) });
    const req = create();
    const response = await handler(req);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(result);
    expect(service[method]).toHaveBeenCalledExactlyOnceWith({ userId: "alice" }, ...input, req.signal);
  });

  it.each([
    [undefined, "/api/ai/settings"],
    ["/ai/settings/", "/ai/settings"],
    ["v1/ai", "/v1/ai"],
    ["/", ""],
  ])("serves the three paths below basePath %j", async (basePath, prefix) => {
    const handler = createAiSettingsHandler({ service: spyService(), ...(basePath !== undefined ? { basePath } : {}) });
    const status = async (req: Request) => (await handler(req)).status;
    expect(await status(send("GET", `http://local${prefix || "/"}`))).toBe(200);
    expect(await status(send("PUT", `http://local${prefix}/ladders/`, LADDER))).toBe(200);
    expect(await status(send("PUT", `http://local${prefix}/models`, TOGGLE))).toBe(200);
  });

  it.each(["/ladder", "/ladder/models", "/voice", "/capabilities", "/ladders/chat", "/../settingsx"])(
    "answers 404 for %s",
    async (path) => {
      const service = spyService();
      const response = await createAiSettingsHandler({ service })(send("PUT", `${BASE}${path}`, LADDER));
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: { code: "bad_request", message: "Not found.", retryable: false } });
      expect(serviceCalls(service)).toBe(0);
    },
  );

  it.each([
    ["PUT", BASE, "GET"],
    ["DELETE", BASE, "GET"],
    ["GET", LADDERS_URL, "PUT"],
    ["POST", LADDERS_URL, "PUT"],
    ["DELETE", MODELS_URL, "GET, POST, PUT"],
  ])("answers 405 for %s %s", async (method, url, allow) => {
    const response = await createAiSettingsHandler({ service: spyService() })(new Request(url, { method }));
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe(allow);
  });

  it.each(LADDERS)("saves, guards and lists $capability with a real service", async ({ capability, saved }) => {
    const handler = createAiSettingsHandler({ service: capabilityService() });
    const write = { capability, expectedRevision: "0", routes: saved };
    const response = await handler(send("PUT", LADDERS_URL, write));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ capabilities: { [capability]: { effective: saved[0], ladder: { saved } } } });
    const stale = await handler(send("PUT", LADDERS_URL, write));
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({
      error: { code: "bad_request", message: "The ladder changed. Reload and try again.", retryable: false },
    });
    const listed = await handler(send("GET", `${MODELS_URL}?capability=${capability}&provider=beta`));
    expect(await listed.json()).toMatchObject({ capability, provider: "beta", models: expect.arrayContaining([expect.objectContaining(saved[0])]) });
  });
});

describe("request validation", () => {
  const models = (query: string) => send("GET", `${MODELS_URL}${query}`);
  const ladder = (body: unknown) => send("PUT", LADDERS_URL, body);

  it.each<[string, Request]>([
    ["no query", models("")],
    ["a missing provider", models("?capability=image")],
    ["an empty provider", models("?capability=image&provider=")],
    ["a repeated parameter", models("?capability=image&provider=beta&provider=beta")],
    ["an extra parameter", models("?capability=image&provider=beta&refresh=1")],
    ["an unknown capability", models("?capability=video&provider=beta")],
    ["a prototype name", models("?capability=toString&provider=beta")],
    ["an extra refresh field", send("POST", MODELS_URL, { ...QUERY, refresh: true })],
    ["an untrimmed provider", send("POST", MODELS_URL, { ...QUERY, provider: " alpha" })],
    ["a model write without enabled", send("PUT", MODELS_URL, { provider: "alpha", model: "alpha-1" })],
    ["an extra model write field", send("PUT", MODELS_URL, { ...TOGGLE, extra: true })],
    ["malformed JSON", ladder("{")],
    ["an empty body", new Request(LADDERS_URL, { method: "PUT" })],
    ["a non-object", ladder("null")],
    ["an array", ladder([LADDER])],
    ["a ladder without a capability", ladder({ expectedRevision: "0", routes: null })],
    ["a ladder without steps", ladder({ ...LADDER, routes: [] })],
    ["an extra ladder field", ladder({ ...LADDER, extra: 1 })],
    ["an extra step field", ladder({ ...LADDER, routes: [{ ...small, apiKey: "x" }] })],
    ["a blank model", ladder({ ...LADDER, routes: [{ provider: "alpha", model: "   " }] })],
  ])("answers 400 for %s", async (_name, req) => {
    const service = spyService();
    const response = await createAiSettingsHandler({ service })(req);
    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(INVALID);
    expect(serviceCalls(service)).toBe(0);
  });

  it.each([["PUT", LADDERS_URL], ["POST", MODELS_URL], ["PUT", MODELS_URL]])("caps %s %s at 16 KiB", async (method, url) => {
    const service = spyService();
    const handler = createAiSettingsHandler({ service });
    const headers = { "content-type": "application/json" };
    const declared = new Request(url, { method, headers: { ...headers, "content-length": "16385" }, body: "{}" });
    const actual = send(method, url, "x".repeat(16_385));
    const streamed = new Request(url, {
      method,
      headers,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(9_000));
          controller.enqueue(new Uint8Array(9_000));
          controller.close();
        },
      }),
      duplex: "half",
    } as RequestInit);
    for (const req of [declared, actual, streamed]) {
      const response = await handler(req);
      expect(response.status).toBe(413);
      expect(await response.json()).toEqual({ error: { code: "bad_request", message: "Request body is too large.", retryable: false } });
    }
    expect(serviceCalls(service)).toBe(0);
  });

  it("honors maxBodyBytes", async () => {
    const handler = createAiSettingsHandler({ service: spyService(), maxBodyBytes: 10 });
    expect((await handler(ladder(LADDER))).status).toBe(413);
  });

  it.each([{}, { "content-length": "16385" }])("answers 413 when cancelling the stream never settles (%j)", async (headers) => {
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const response = await createAiSettingsHandler({ service: spyService() })(new Request(LADDERS_URL, {
      method: "PUT",
      headers: { "content-type": "application/json", ...headers },
      body: new ReadableStream<Uint8Array>({ pull: (controller) => controller.enqueue(new Uint8Array(9_000)), cancel }),
      duplex: "half",
    } as RequestInit));
    expect(response.status).toBe(413);
    expect(cancel).toHaveBeenCalledOnce();
  }, 2_000);

  it("reports a body that cannot be read and answers a sanitized 400", async () => {
    const failure = new Error("body pull failed sk-test-SECRET");
    const onError = vi.fn();
    const response = await createAiSettingsHandler({ service: spyService(), onError })(new Request(LADDERS_URL, {
      method: "PUT",
      body: new ReadableStream({ pull() { throw failure; } }),
      duplex: "half",
    } as RequestInit));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual(INVALID);
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure, undefined);
  });
});

describe.each(REQUESTS)("%s", (_name, method, create) => {
  const failing = (error: unknown) => spyService({ [method]: async () => { throw error; } });

  it.each([null, undefined, Promise.resolve(null), Promise.resolve(undefined)])(
    "answers 401 before the service runs when authorize returns %s",
    async (result) => {
      const service = spyService();
      const authorize = vi.fn(() => result);
      const response = await createAiSettingsHandler({ service, authorize })(create());
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: { code: "unauthorized", message: "Unauthorized.", retryable: false } });
      expect(authorize).toHaveBeenCalledOnce();
      expect(serviceCalls(service)).toBe(0);
    },
  );

  it.each([
    ["invalid_request", 400, 400],
    ["invalid_request", 404, 404],
    ["unknown_model", 400, 400],
    ["model_disabled", 400, 400],
    ["conflict", 409, 409],
    ["model_in_use", 409, 409],
  ] as const)("answers a rejection %s (%i) with its message, unreported", async (code, status, expected) => {
    const onError = vi.fn();
    const response = await createAiSettingsHandler({ service: failing(new AiSettingsError(code, "Safe.", status)), onError })(create());
    expect(response.status).toBe(expected);
    expect(await response.json()).toEqual({ error: { code: "bad_request", message: "Safe.", retryable: false } });
    expect(onError).not.toHaveBeenCalled();
  });

  it("answers a retryable 503 for an outage and reports its cause", async () => {
    const cause = new Error("database down sk-STORE-SECRET");
    const onError = vi.fn();
    const service = failing(new AiSettingsError("unavailable", "Try later.", 503, cause));
    const response = await createAiSettingsHandler({ service, onError })(create());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: { code: "unavailable", message: "Try later.", retryable: true } });
    expect(onError).toHaveBeenCalledExactlyOnceWith(cause, undefined);
  });

  it("answers a sanitized 500 for other failures and reports them with the context", async () => {
    const failure = new Error("boom sk-test-SECRET");
    const onError = vi.fn();
    const response = await createAiSettingsHandler({ service: failing(failure) as never, authorize: () => ({ userId: "u1" }), onError })(create());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual(INTERNAL);
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure, { userId: "u1" });
  });

  it("answers 499 for an aborted request without authorizing it", async () => {
    const service = spyService();
    const authorize = vi.fn(() => undefined);
    const response = await createAiSettingsHandler({ service, authorize })(create({ signal: AbortSignal.abort() }));
    expect(response.status).toBe(499);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(authorize).not.toHaveBeenCalled();
    expect(serviceCalls(service)).toBe(0);
  });

  it.each([
    ["its own abort error", undefined, () => new DOMException("private", "AbortError")],
    ["a custom abort reason", new Error("private"), (reason: unknown) => reason],
    ["a wrapped abort error", undefined, () =>
      new AiSettingsError("unavailable", "Down.", 503, new DOMException("private", "AbortError"))],
  ])("answers 499 without a report when the client leaves with %s", async (_case, reason, errorFor) => {
    const controller = new AbortController();
    const onError = vi.fn();
    const service = spyService({ [method]: async () => {
      controller.abort(reason);
      throw errorFor(reason);
    } });
    const response = await createAiSettingsHandler({ service, onError })(create({ signal: controller.signal }));
    expect(response.status).toBe(499);
    expect(await response.json()).toEqual({ error: { code: "bad_request", message: "Request cancelled.", retryable: false } });
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports an internal abort while the request is active, and other failures after an abort", async () => {
    for (const [failure, abort] of [[new DOMException("timeout", "AbortError"), false], [new Error("storage"), true]] as const) {
      const controller = new AbortController();
      const onError = vi.fn();
      const service = spyService({ [method]: async () => {
        if (abort) controller.abort();
        throw failure;
      } });
      const response = await createAiSettingsHandler({ service, onError })(create({ signal: controller.signal }));
      expect(response.status).toBe(500);
      expect(onError).toHaveBeenCalledExactlyOnceWith(failure, undefined);
    }
  });
});

describe("authorize and onError", () => {
  it("reports a throwing authorize with an undefined context", async () => {
    const failure = new Error("sk-AUTH-SECRET");
    const onError = vi.fn();
    const handler = createAiSettingsHandler({ service: spyService(), authorize: () => { throw failure; }, onError });
    const response = await handler(send("GET", BASE));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual(INTERNAL);
    expect(onError).toHaveBeenCalledExactlyOnceWith(failure, undefined);
  });

  it.each([true, false])("answers 499 when the client leaves during authorize (throws: %s)", async (throws) => {
    const controller = new AbortController();
    const service = spyService<{ userId: string }>();
    const onError = vi.fn();
    const handler = createAiSettingsHandler({
      service,
      authorize: () => {
        controller.abort();
        if (throws) throw new DOMException("auth aborted", "AbortError");
        return { userId: "alice" };
      },
      onError,
    });
    expect((await handler(send("GET", BASE, undefined, { signal: controller.signal }))).status).toBe(499);
    expect(service.get).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it("answers 499 when the client leaves while the body is read", async () => {
    const controller = new AbortController();
    const service = spyService();
    const onError = vi.fn();
    const response = await createAiSettingsHandler({ service, onError })(new Request(LADDERS_URL, {
      method: "PUT",
      signal: controller.signal,
      body: new ReadableStream({
        pull(stream) {
          controller.abort();
          stream.error(new DOMException("body disconnected", "AbortError"));
        },
      }),
      duplex: "half",
    } as RequestInit));
    expect(response.status).toBe(499);
    expect(serviceCalls(service)).toBe(0);
    expect(onError).not.toHaveBeenCalled();
  });

  it.each<[string, NonNullable<CreateAiSettingsHandlerOptions["onError"]>]>([
    ["throws", () => { throw new Error("logger down"); }],
    ["rejects", async () => { throw new Error("logger down"); }],
  ])("keeps the sanitized response when onError %s", async (_case, onError) => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const report = vi.fn(onError);
      const service = spyService({ get: async () => { throw new Error("sk-test-SECRET"); } });
      const response = await createAiSettingsHandler({ service, onError: report })(send("GET", BASE));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual(INTERNAL);
      expect(report).toHaveBeenCalledOnce();
      // Node reports rejections left unhandled after the microtasks drain.
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});

describe("with a real service", () => {
  it("hides the cause of a store failure and reports it", async () => {
    for (const [{ store, error }, req] of [
      [brokenStore("embedding"), send("PUT", LADDERS_URL, { capability: "embedding", expectedRevision: "0", routes: null })],
      [readOnlyStore(), send("PUT", LADDERS_URL, { capability: "chat", expectedRevision: "0", routes: null })],
      [readOnlyStore(), send("PUT", MODELS_URL, { ...sketch, enabled: false })],
    ] as const) {
      const onError = vi.fn();
      const response = await createAiSettingsHandler({ service: capabilityService({ store }), onError })(req);
      expect(response.status).toBe(503);
      expect(await response.text()).not.toMatch(/SECRET|db down/);
      expect(onError).toHaveBeenCalledExactlyOnceWith(error, undefined);
    }
  });

  it("answers 404 for a capability that is not exposed", async () => {
    const handler = createAiSettingsHandler({ service: capabilityService({ capabilities: ["image"] }) });
    for (const capability of ALL_CAPABILITIES.filter((entry) => entry !== "image")) {
      const response = await handler(send("PUT", LADDERS_URL, { capability, expectedRevision: "0", routes: null }));
      expect(response.status).toBe(404);
      expect((await handler(send("POST", MODELS_URL, { capability, provider: "alpha" }))).status).toBe(404);
    }
  });

  describe("during model discovery", () => {
    function setup(fetchModels: typeof fetch, store: AiSettingsStore = memoryAiSettingsStore()) {
      const router = createRouter({
        providers: [anthropic({ apiKey: "test-key", defaultModel: "claude-sonnet-5-5", timeoutMs: 200, fetch: fetchModels })],
      });
      const onError = vi.fn();
      return { onError, handler: createAiSettingsHandler({ service: createAiSettingsService({ router, store }), onError }) };
    }
    const query = { capability: "chat", provider: "anthropic" };
    const GET = `${MODELS_URL}?capability=chat&provider=anthropic`;
    const write = { capability: "chat", expectedRevision: "0", routes: [{ provider: "anthropic", model: "claude-live-only" }] };

    it.each([
      ["GET /models", (init: RequestInit) => send("GET", GET, undefined, init)],
      ["POST /models", (init: RequestInit) => send("POST", MODELS_URL, query, init)],
      ["PUT /ladders", (init: RequestInit) => send("PUT", LADDERS_URL, write, init)],
      ["PUT /models", (init: RequestInit) => send("PUT", MODELS_URL, { provider: "anthropic", model: "claude-live-only", enabled: false }, init)],
    ])("answers 499 for %s and writes nothing when the client leaves", async (_name, create) => {
      const controller = new AbortController();
      const store = memoryAiSettingsStore();
      const writes = [vi.spyOn(store, "saveLadder"), vi.spyOn(store, "setModelDisabled")];
      let release = () => {};
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const fetchModels = vi.fn(async () => {
        controller.abort();
        await gate;
        return Response.json({ data: [{ id: "claude-live-only" }] });
      });
      const { handler, onError } = setup(fetchModels, store);
      try {
        const response = await handler(create({ signal: controller.signal }));
        expect(fetchModels).toHaveBeenCalledOnce();
        expect(response.status).toBe(499);
        for (const spy of writes) expect(spy).not.toHaveBeenCalled();
        expect(onError).not.toHaveBeenCalled();
      } finally {
        release();
      }
    });

    it("answers 200 with the Catalog when the provider itself aborts", async () => {
      const { handler, onError } = setup(async () => { throw new DOMException("upstream abort", "AbortError"); });
      for (const req of [send("GET", GET), send("POST", MODELS_URL, query)]) {
        const response = await handler(req);
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ provider: "anthropic", issues: ["timeout"], checkedAt: null });
      }
      expect(onError).not.toHaveBeenCalled();
    });
  });
});
