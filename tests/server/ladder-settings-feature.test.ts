import { describe, expect, it, vi } from "vitest";
import {
  custom,
  defineAgent,
  pelen as createRouterBuilder,
  type Router,
  type StreamEvent,
  type Transport,
} from "../../src/ai/index.js";
import { PelenError } from "../../src/ai/errors.js";
import { aiSettingsLadderEndpoints, aiSettingsModelsEndpoint, chatEndpoints } from "../../src/chat/endpoints.js";
import type { AiLadderStore, StoredAiLadder } from "../../src/chat/server/ladder-store.js";
import { memorySessionStore } from "../../src/chat/server/stores/memory.js";
import { createChatEngine } from "../../src/chat/server/chat-engine.js";
import { aiSettingsFeature, chatFeature, createPelenServer } from "../../src/server/index.js";
import { readChatEvents } from "../../src/testing/chat.js";
import { chatHeaders, chatPost, offlineRouter, url } from "./helpers.js";

type UserCtx = { userId: string };

const alice: UserCtx = { userId: "alice" };

const authorize = (req: Request): UserCtx | null => {
  const userId = req.headers.get("x-user");
  return userId === null ? null : { userId };
};

const auth = { "x-user": "alice" };

function cloneRoutes(routes: StoredAiLadder["routes"]): StoredAiLadder["routes"] {
  return routes === null ? null : routes.map(({ provider, model }) => ({ provider, model }));
}

/** Revision-guarded principal-keyed store that records every `Ctx` it receives. */
function principalStore() {
  const states = new Map<string, StoredAiLadder>();
  const seen: UserCtx[] = [];
  let reads = 0;
  let writes = 0;

  const read = (ctx: UserCtx): StoredAiLadder => {
    reads += 1;
    seen.push(ctx);
    const state = states.get(ctx.userId);
    return state === undefined
      ? { revision: "0", routes: null }
      : { revision: state.revision, routes: cloneRoutes(state.routes) };
  };

  const store: AiLadderStore<UserCtx> = {
    read: async (ctx) => read(ctx),
    compareAndSet: async (ctx, input) => {
      writes += 1;
      seen.push(ctx);
      const current = read(ctx);
      if (input.expectedRevision !== current.revision) return { ok: false };
      const revision = String(Number(current.revision) + 1);
      const routes = cloneRoutes(input.routes);
      states.set(ctx.userId, { revision, routes });
      return { ok: true, value: { revision, routes: cloneRoutes(routes) } };
    },
  };

  return {
    store,
    seen,
    get reads() {
      return reads;
    },
    get writes() {
      return writes;
    },
  };
}

/**
 * Two-provider offline Router: `alpha` fails before output, `beta` answers. `beta-2` is a custom
 * model that only Ladder editing can select (it is not the deployment default).
 */
function twoProviderRouter(): { router: Router; streams: Record<"alpha" | "beta", number> } {
  const streams = { alpha: 0, beta: 0 };
  const transportFor = (id: "alpha" | "beta"): Transport => ({
    async complete(req) {
      return { route: req.route, text: `${id}:${req.route.model}`, toolCalls: [], finishReason: "stop" };
    },
    async *stream(req): AsyncIterable<StreamEvent> {
      streams[id] += 1;
      if (id === "alpha") throw new PelenError("provider_unavailable");
      yield { type: "start", route: req.route };
      yield { type: "text-delta", text: `${id}:${req.route.model}` };
      yield { type: "finish", route: req.route, reason: "stop" };
    },
  });

  const router = createRouterBuilder()
    .use(
      custom({
        id: "alpha",
        defaultModel: "alpha-1",
        models: [{ id: "alpha-1" }],
        allow: ["alpha-*"],
        transport: transportFor("alpha"),
      }),
    )
    .use(
      custom({
        id: "beta",
        defaultModel: "beta-1",
        models: [{ id: "beta-1" }, { id: "beta-2" }],
        allow: ["beta-*"],
        transport: transportFor("beta"),
      }),
    )
    .build();

  return { router, streams };
}

const ladderJson = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(url("/api/ai/settings/ladder"), {
    method: "PUT",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const modelsPost = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(url("/api/ai/settings/ladder/models"), {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

/** Sends a valid chat turn and returns its parsed Chat Events. */
async function chatTurn(
  pelen: (req: Request) => Promise<Response>,
  headers: Record<string, string> = auth,
) {
  const res = await pelen(chatPost("/api/chat", { headers: { ...chatHeaders, ...headers } }));
  expect(res.status).toBe(200);
  return readChatEvents(res);
}

function doneRoute(events: Awaited<ReturnType<typeof chatTurn>>) {
  const done = events.find((event) => event.type === "done");
  return done !== undefined && done.type === "done" ? done.route : undefined;
}

/** A Pelen Server with settings Ladder enabled on the given Router, plus chat on the same Router. */
function serverWithLadder(
  router: Router,
  ladder: true | { store: AiLadderStore<UserCtx> } = true,
  chat = true,
) {
  return createPelenServer<UserCtx>({
    authorize,
    router,
    settings: aiSettingsFeature<UserCtx>({ ladder }),
    ...(chat
      ? {
          chat: chatFeature<UserCtx>({
            store: memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId }),
          }),
        }
      : {}),
  });
}

describe("aiSettingsFeature ladder mounting", () => {
  it.each(["/api", "/", "/v1/pelen"])(
    "mounts the Ladder Override routes matching aiSettingsLadderEndpoints for basePath %j",
    (basePath) => {
      const { router } = twoProviderRouter();
      const pelen = createPelenServer<UserCtx>({
        basePath,
        authorize,
        router,
        settings: aiSettingsFeature<UserCtx>({ ladder: true }),
      });
      const c = chatEndpoints(basePath);
      const l = aiSettingsLadderEndpoints(c.aiSettings);

      const settingsRoutes = pelen.routes.filter((route) => route.feature === "settings");
      const methods = new Map(settingsRoutes.map((route) => [route.path, [...route.methods]]));
      expect(Object.fromEntries(methods)).toEqual({
        [c.aiSettings]: ["GET", "PUT", "DELETE"],
        [aiSettingsModelsEndpoint(c.aiSettings)]: ["GET", "POST", "PUT"],
        [l.ladder]: ["PUT"],
        [l.models]: ["GET", "POST"],
      });
      expect(pelen.routes.filter((route) => route.feature === "settings" && route.public)).toEqual([]);
    },
  );

  it("omits Ladder routes and ladderSettings when the ladder option is disabled", async () => {
    const { router } = twoProviderRouter();
    const pelen = createPelenServer<UserCtx>({
      authorize,
      router,
      settings: aiSettingsFeature<UserCtx>(),
    });

    const get = await pelen(new Request(url("/api/ai/settings"), { headers: auth }));
    expect(get.status).toBe(200);
    expect(await get.json()).not.toHaveProperty("ladderSettings");

    for (const req of [
      ladderJson({ expectedRevision: "0", routes: null }, auth),
      new Request(url("/api/ai/settings/ladder/models?provider=alpha"), { headers: auth }),
      modelsPost({ provider: "alpha" }, auth),
    ]) {
      expect((await pelen(req)).status).toBe(404);
    }
    expect(
      pelen.routes.some((route) => route.path.startsWith("/api/ai/settings/ladder")),
    ).toBe(false);
  });

  it("exposes deployment and saved ladder state in the settings snapshot when enabled", async () => {
    const { router } = twoProviderRouter();
    const pelen = serverWithLadder(router, true, false);

    const get = await pelen(new Request(url("/api/ai/settings"), { headers: auth }));
    expect(get.status).toBe(200);
    const snapshot = await get.json();
    expect(snapshot.ladderSettings).toEqual({
      revision: "0",
      deployment: [
        { provider: "alpha", model: "alpha-1" },
        { provider: "beta", model: "beta-1" },
      ],
      saved: null,
      invalid: false,
    });
    expect(snapshot.ladder).toEqual(["alpha", "beta"]);
    expect(snapshot.effective).toEqual({ provider: "alpha", model: "alpha-1" });
  });

  it("accepts a custom principal-keyed store and persists a saved ladder", async () => {
    const { router } = twoProviderRouter();
    const state = principalStore();
    const pelen = serverWithLadder(router, { store: state.store }, false);

    const put = await pelen(
      ladderJson({ expectedRevision: "0", routes: [{ provider: "beta", model: "beta-2" }] }, auth),
    );
    expect(put.status).toBe(200);
    expect((await put.json()).ladderSettings).toMatchObject({
      saved: [{ provider: "beta", model: "beta-2" }],
      invalid: false,
    });

    const get = await pelen(new Request(url("/api/ai/settings"), { headers: auth }));
    expect((await get.json()).ladderSettings).toMatchObject({
      saved: [{ provider: "beta", model: "beta-2" }],
    });
    expect(state.writes).toBe(1);
    expect(state.seen.every((ctx) => ctx.userId === "alice")).toBe(true);
  });

  it("lists Eligible Models for a deployment provider", async () => {
    const { router } = twoProviderRouter();
    const pelen = serverWithLadder(router, true, false);

    const get = await pelen(
      new Request(url("/api/ai/settings/ladder/models?provider=beta"), { headers: auth }),
    );
    expect(get.status).toBe(200);
    const body = await get.json();
    expect(body.provider).toBe("beta");
    expect(body.models.map((entry: { model: string }) => entry.model)).toContain("beta-2");

    const post = await pelen(modelsPost({ provider: "beta" }, auth));
    expect(post.status).toBe(200);
    expect((await post.json()).provider).toBe("beta");
  });
});

describe("aiSettingsFeature ladder request gates", () => {
  it("401s before the ladder store is touched", async () => {
    const { router } = twoProviderRouter();
    const state = principalStore();
    const pelen = createPelenServer<UserCtx>({
      authorize: () => null,
      router,
      settings: aiSettingsFeature<UserCtx>({ ladder: { store: state.store } }),
    });

    expect(
      (await pelen(ladderJson({ expectedRevision: "0", routes: [{ provider: "beta", model: "beta-2" }] }))).status,
    ).toBe(401);
    expect((await pelen(new Request(url("/api/ai/settings/ladder/models?provider=beta")))).status).toBe(401);
    expect((await pelen(modelsPost({ provider: "beta" }))).status).toBe(401);
    expect(state.reads).toBe(0);
    expect(state.writes).toBe(0);
  });

  it("rejects cross-origin unsafe ladder writes but allows safe reads", async () => {
    const { router } = twoProviderRouter();
    const spy = vi.fn(authorize);
    const pelen = createPelenServer<UserCtx>({
      authorize: spy,
      router,
      settings: aiSettingsFeature<UserCtx>({ ladder: true }),
    });
    const crossOrigin = { origin: "http://evil.local", ...auth };

    const put = await pelen(
      new Request(url("/api/ai/settings/ladder"), {
        method: "PUT",
        headers: { "content-type": "application/json", ...crossOrigin },
        body: JSON.stringify({ expectedRevision: "0", routes: null }),
      }),
    );
    expect(put.status).toBe(403);

    const post = await pelen(
      new Request(url("/api/ai/settings/ladder/models"), {
        method: "POST",
        headers: { "content-type": "application/json", ...crossOrigin },
        body: JSON.stringify({ provider: "beta" }),
      }),
    );
    expect(post.status).toBe(403);

    const names = await pelen(
      new Request(url("/api/ai/settings/ladder/models?provider=beta"), { headers: crossOrigin }),
    );
    expect(names.status).toBe(200);
  });

  it("rejects non-JSON ladder write bodies with 415 before authorize", async () => {
    const { router } = twoProviderRouter();
    const spy = vi.fn(authorize);
    const pelen = createPelenServer<UserCtx>({
      authorize: spy,
      router,
      settings: aiSettingsFeature<UserCtx>({ ladder: true }),
    });

    const put = await pelen(
      new Request(url("/api/ai/settings/ladder"), {
        method: "PUT",
        headers: { "content-type": "text/plain", ...auth },
        body: "routes",
      }),
    );
    expect(put.status).toBe(415);
    expect(await put.json()).toEqual({
      error: { code: "bad_request", message: "Content-Type must be application/json.", retryable: false },
    });

    const post = await pelen(
      new Request(url("/api/ai/settings/ladder/models"), {
        method: "POST",
        headers: { "content-type": "text/plain", ...auth },
        body: "beta",
      }),
    );
    expect(post.status).toBe(415);
    expect(spy).not.toHaveBeenCalled();
  });

  it("enforces a 16 KiB body limit on declared and streamed ladder writes", async () => {
    const { router } = twoProviderRouter();
    const pelen = serverWithLadder(router, true, false);

    const declared = await pelen(
      ladderJson({ expectedRevision: "0", routes: null }, { ...auth, "content-length": "16385" }),
    );
    expect(declared.status).toBe(413);
    expect(await declared.json()).toEqual({
      error: { code: "bad_request", message: "Request body is too large.", retryable: false },
    });

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("x".repeat(20_000)));
        controller.close();
      },
    });
    const streamed = await pelen(
      new Request(url("/api/ai/settings/ladder"), {
        method: "PUT",
        headers: { "content-type": "application/json", ...auth },
        body: stream,
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
    );
    expect(streamed.status).toBe(413);

    const declaredPost = await pelen(
      modelsPost({ provider: "beta" }, { ...auth, "content-length": "16385" }),
    );
    expect(declaredPost.status).toBe(413);
  });

  it("reports ladder store failures with the settings feature and the principal", async () => {
    const { router } = twoProviderRouter();
    const raw = new Error("ladder database down sk-STORE-SECRET");
    const failingStore: AiLadderStore<UserCtx> = {
      read: async () => ({ revision: "0", routes: null }),
      compareAndSet: async () => {
        throw raw;
      },
    };
    const onError = vi.fn();
    const pelen = createPelenServer<UserCtx>({
      authorize,
      onError,
      router,
      settings: aiSettingsFeature<UserCtx>({ ladder: { store: failingStore } }),
    });

    const res = await pelen(
      ladderJson({ expectedRevision: "0", routes: [{ provider: "beta", model: "beta-2" }] }, auth),
    );
    expect(res.status).toBe(503);
    expect(JSON.stringify(await res.json())).not.toContain("sk-STORE-SECRET");

    expect(onError).toHaveBeenCalledTimes(1);
    const [err, info] = onError.mock.calls[0] as [unknown, { feature: string; ctx?: UserCtx }];
    expect(err).toBe(raw);
    expect(info.feature).toBe("settings");
    expect(info.ctx).toEqual(alice);
  });
});

describe("Pelen Server automatic ladder routing", () => {
  it("routes a same-Router chat turn through a saved second-provider model when the first provider fails", async () => {
    const { router, streams } = twoProviderRouter();
    const pelen = serverWithLadder(router, true);

    const put = await pelen(
      ladderJson(
        {
          expectedRevision: "0",
          routes: [
            { provider: "alpha", model: "alpha-1" },
            { provider: "beta", model: "beta-2" },
          ],
        },
        auth,
      ),
    );
    expect(put.status).toBe(200);

    const events = await chatTurn(pelen);
    expect(doneRoute(events)).toEqual({ provider: "beta", model: "beta-2" });
    expect(streams.alpha).toBe(1);
    expect(
      events.some((event) => event.type === "delta" && event.text.includes("beta:beta-2")),
    ).toBe(true);
  });

  it("does not inherit the settings ladder with a different Router instance", async () => {
    const { router } = twoProviderRouter();
    const chatRouter = offlineRouter();
    const state = principalStore();
    const pelen = createPelenServer<UserCtx>({
      authorize,
      router: chatRouter,
      // Settings describe another Router; the saved Ladder must not reach chat on `chatRouter`.
      settings: aiSettingsFeature<UserCtx>({ router, ladder: { store: state.store } }),
      chat: chatFeature<UserCtx>({
        store: memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId }),
      }),
    });
    const put = await pelen(
      ladderJson({ expectedRevision: "0", routes: [{ provider: "beta", model: "beta-2" }] }, auth),
    );
    expect(put.status).toBe(200);

    const events = await chatTurn(pelen);
    expect(doneRoute(events)).toEqual({ provider: "offline", model: "offline-1" });
  });

  it("does not inherit the settings ladder when chatFeature pins a route", async () => {
    const { router } = twoProviderRouter();
    const pelen = createPelenServer<UserCtx>({
      authorize,
      router,
      settings: aiSettingsFeature<UserCtx>({ ladder: true }),
      chat: chatFeature<UserCtx>({
        route: () => ({ provider: "beta", model: "beta-1" }),
        store: memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId }),
      }),
    });
    await pelen(
      ladderJson({ expectedRevision: "0", routes: [{ provider: "beta", model: "beta-2" }] }, auth),
    );

    const events = await chatTurn(pelen);
    expect(doneRoute(events)).toEqual({ provider: "beta", model: "beta-1" });
  });

  it("does not inherit the settings ladder when the agent pins a route", async () => {
    const { router } = twoProviderRouter();
    const agent = defineAgent<UserCtx>({
      name: "pinned",
      systemPrompt: "Be brief.",
      route: { provider: "beta", model: "beta-1" },
    });
    const pelen = createPelenServer<UserCtx>({
      authorize,
      router,
      settings: aiSettingsFeature<UserCtx>({ ladder: true }),
      chat: chatFeature<UserCtx>({
        agent,
        store: memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId }),
      }),
    });
    await pelen(
      ladderJson({ expectedRevision: "0", routes: [{ provider: "beta", model: "beta-2" }] }, auth),
    );

    const events = await chatTurn(pelen);
    expect(doneRoute(events)).toEqual({ provider: "beta", model: "beta-1" });
  });

  it("does not inherit the settings ladder in prebuilt engine mode", async () => {
    const { router } = twoProviderRouter();
    const store = memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId });
    const engine = createChatEngine<UserCtx>({ router, store });
    const pelen = createPelenServer<UserCtx>({
      authorize,
      router,
      settings: aiSettingsFeature<UserCtx>({ ladder: true }),
      chat: chatFeature<UserCtx>({ engine }),
    });
    await pelen(
      ladderJson({ expectedRevision: "0", routes: [{ provider: "beta", model: "beta-2" }] }, auth),
    );

    // The engine keeps its own deployment ladder: alpha fails, then beta's default model answers.
    const events = await chatTurn(pelen);
    expect(doneRoute(events)).toEqual({ provider: "beta", model: "beta-1" });
  });

  it("scopes ladder writes and chat turns to the same authorized principal", async () => {
    const { router } = twoProviderRouter();
    const state = principalStore();
    const pelen = serverWithLadder(router, { store: state.store });

    const put = await pelen(
      ladderJson({ expectedRevision: "0", routes: [{ provider: "beta", model: "beta-2" }] }, auth),
    );
    expect(put.status).toBe(200);
    const afterHttp = state.seen.length;
    expect(afterHttp).toBeGreaterThan(0);

    const mine = await chatTurn(pelen);
    expect(doneRoute(mine)).toEqual({ provider: "beta", model: "beta-2" });
    expect(state.seen.length).toBeGreaterThan(afterHttp);
    expect(state.seen.every((ctx) => ctx.userId === "alice")).toBe(true);

    const theirs = await chatTurn(pelen, { "x-user": "bob" });
    expect(doneRoute(theirs)).toEqual({ provider: "beta", model: "beta-1" });
    expect(state.seen.some((ctx) => ctx.userId === "bob")).toBe(true);
  });
});
