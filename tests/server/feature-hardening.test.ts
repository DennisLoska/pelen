import { describe, expect, it } from "vitest";
import { custom, memoryCooldownStore, pelen as createRouter, type Router } from "../../src/ai/index.js";
import type { AiModelOverride } from "../../src/chat/protocol.js";
import { memorySessionStore } from "../../src/chat/server/stores/memory.js";
import type { EvalEvent } from "../../src/eval/types.js";
import { aiSettingsFeature, chatFeature, createPelenServer, evalFeature } from "../../src/server/index.js";
import { fakeAdapter } from "../chat/server/fakes.js";
import { fakeEvalEngine, readChunks } from "./feature-helpers.js";
import { chatHeaders, chatPost, offlineRouter, url } from "./helpers.js";

type UserCtx = { userId: string };

const authorize = (req: Request): UserCtx | null => {
  const userId = req.headers.get("x-user");
  return userId === null ? null : { userId };
};

const turn = { text: "ok", reasoning: "", toolCalls: [], finish: "stop" as const };
const override = { provider: "offline", model: "offline-1" };

const putOverride = (body: AiModelOverride, user?: string) =>
  new Request(url("/api/ai/settings"), {
    method: "PUT",
    headers: { "content-type": "application/json", ...(user !== undefined ? { "x-user": user } : {}) },
    body: JSON.stringify(body),
  });

const asUser = (user: string, body: Record<string, unknown> = { message: { content: "hi" } }) =>
  chatPost("/api/chat", { headers: { ...chatHeaders, "x-user": user }, body: JSON.stringify(body) });

/** A streamed request body of `size` bytes with no `content-length` header. */
const streamedRequest = (path: string, headers: Record<string, string>, size: number) =>
  new Request(url(path), {
    method: "POST",
    headers,
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`{"x":"${"a".repeat(size)}"}`));
        controller.close();
      },
    }),
    duplex: "half",
  } as RequestInit & { duplex: "half" });

/** An offline Router whose catalog has two models, so two principals can pin different routes. */
const twoModelRouter = (): Router =>
  createRouter({
    providers: [
      custom({
        id: "offline",
        defaultModel: "offline-1",
        models: [
          { id: "offline-1", name: "Offline 1" },
          { id: "offline-2", name: "Offline 2" },
        ],
        transport: {
          async complete(req) {
            return { route: req.route, text: "ok", toolCalls: [], finishReason: "stop" };
          },
          async *stream(req) {
            yield { type: "finish", route: req.route, reason: "stop" };
          },
        },
      }),
    ],
    fallback: ["offline"],
    cooldowns: memoryCooldownStore(),
  });

const tooLarge = { error: { code: "bad_request", message: "Request body is too large.", retryable: false } };

describe("chat auto-pin of the settings Model Override", () => {
  it("auto-pins when chat and settings resolve to the same Router instance", async () => {
    const router = offlineRouter();
    const { adapter, calls } = fakeAdapter([turn]);
    const pelen = createPelenServer({
      settings: aiSettingsFeature({ router }),
      chat: chatFeature({ router, streamAdapter: adapter }),
    });
    expect((await pelen(putOverride(override))).status).toBe(200);
    await (await pelen(chatPost())).text();
    expect(calls[0]!.route).toEqual(override);
  });

  it("does not auto-pin when chat uses a different Router than settings", async () => {
    const { adapter, calls } = fakeAdapter([turn]);
    const pelen = createPelenServer({
      router: offlineRouter(),
      settings: aiSettingsFeature(),
      chat: chatFeature({ router: offlineRouter(), streamAdapter: adapter }),
    });
    expect((await pelen(putOverride(override))).status).toBe(200);
    await (await pelen(chatPost())).text();
    expect(calls[0]!.route).toBeUndefined();
  });

  it("pins each principal's own ctx-keyed Model Override", async () => {
    const overrides = new Map<string, AiModelOverride>();
    const { adapter, calls } = fakeAdapter(() => turn);
    const pelen = createPelenServer<UserCtx>({
      authorize,
      router: twoModelRouter(),
      settings: aiSettingsFeature<UserCtx>({
        getOverride: (ctx) => overrides.get(ctx.userId) ?? null,
        setOverride: (ctx, value) => {
          if (value === null) overrides.delete(ctx.userId);
          else overrides.set(ctx.userId, value);
        },
      }),
      chat: chatFeature<UserCtx>({
        streamAdapter: adapter,
        store: memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId }),
      }),
    });
    const u1Route = { provider: "offline", model: "offline-1" };
    const u2Route = { provider: "offline", model: "offline-2" };
    expect((await pelen(putOverride(u1Route, "u1"))).status).toBe(200);
    expect((await pelen(putOverride(u2Route, "u2"))).status).toBe(200);

    await (await pelen(asUser("u1"))).text();
    await (await pelen(asUser("u2"))).text();
    await (await pelen(asUser("u1"))).text();

    expect(calls.map((call) => call.route)).toEqual([u1Route, u2Route, u1Route]);
  });
});

describe("cross-principal chat session isolation", () => {
  const setup = () => {
    const { adapter, calls } = fakeAdapter(() => turn);
    const pelen = createPelenServer<UserCtx>({
      authorize,
      router: offlineRouter(),
      chat: chatFeature<UserCtx>({
        streamAdapter: adapter,
        store: memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId }),
      }),
    });
    return { pelen, calls };
  };

  const createSession = async (pelen: ReturnType<typeof setup>["pelen"]) => {
    const text = await (await pelen(asUser("u1"))).text();
    const sessionId = /"sessionId":"([^"]+)"/.exec(text)?.[1];
    expect(sessionId).toBeDefined();
    return sessionId!;
  };

  const sessionOf = async (pelen: ReturnType<typeof setup>["pelen"], sessionId: string) => {
    const res = await pelen(new Request(url(`/api/chat/sessions/${sessionId}`), { headers: { "x-user": "u1" } }));
    expect(res.status).toBe(200);
    return res.json() as Promise<{ messages: unknown[] }>;
  };

  it("404s another principal's DELETE and keeps the owner's session", async () => {
    const { pelen } = setup();
    const sessionId = await createSession(pelen);
    const before = await sessionOf(pelen, sessionId);

    const foreign = await pelen(
      new Request(url(`/api/chat/sessions/${sessionId}`), { method: "DELETE", headers: { "x-user": "u2" } }),
    );
    expect(foreign.status).toBe(404);

    expect(await sessionOf(pelen, sessionId)).toEqual(before);
  });

  it("404s another principal's chat turn on a foreign sessionId and leaves the session untouched", async () => {
    const { pelen, calls } = setup();
    const sessionId = await createSession(pelen);
    const before = await sessionOf(pelen, sessionId);
    const turnsBefore = calls.length;

    const foreign = await pelen(asUser("u2", { sessionId, message: { content: "hijack" } }));
    expect(foreign.status).toBe(404);
    await foreign.text();

    expect(calls).toHaveLength(turnsBefore);
    expect(await sessionOf(pelen, sessionId)).toEqual(before);
  });
});

describe("streamed body caps forward the feature maxBodyBytes", () => {
  it("413s a streamed chat body larger than chatFeature({ maxBodyBytes })", async () => {
    const { adapter, calls } = fakeAdapter([turn]);
    const pelen = createPelenServer({
      router: offlineRouter(),
      chat: chatFeature({ streamAdapter: adapter, maxBodyBytes: 64 }),
    });
    const req = streamedRequest("/api/chat", chatHeaders, 200);
    expect(req.headers.get("content-length")).toBeNull();
    const res = await pelen(req);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual(tooLarge);
    expect(calls).toHaveLength(0);
  });

  it("413s a streamed eval body larger than evalFeature({ maxBodyBytes })", async () => {
    const { engine, calls } = fakeEvalEngine();
    const pelen = createPelenServer({ eval: evalFeature({ engine, maxBodyBytes: 64 }) });
    const req = streamedRequest("/api/eval/datasets", { "content-type": "application/json" }, 200);
    expect(req.headers.get("content-length")).toBeNull();
    const res = await pelen(req);
    expect(res.status).toBe(413);
    // The streamed cap is enforced by the eval handler, which keeps its own Eval Protocol code.
    expect(await res.json()).toEqual({
      error: { code: "payload_too_large", message: "Request body exceeds maximum allowed size of 64 bytes.", retryable: false },
    });
    expect(calls.createDataset).toBe(0);
  });
});

describe("eval run SSE heartbeat", () => {
  it("forwards the server heartbeatMs to an open eval run stream", async () => {
    let unsubscribed = false;
    const { engine } = fakeEvalEngine({
      subscribeRun(runId: string, listener: (event: EvalEvent) => void) {
        listener({ type: "case_start", runId, caseId: "c1", caseIndex: 0 });
        return () => {
          unsubscribed = true;
        };
      },
    });
    const pelen = createPelenServer({ heartbeatMs: 10, eval: evalFeature({ engine }) });
    const res = await pelen(new Request(url("/api/eval/runs/r1/stream")));
    expect(res.status).toBe(200);
    const { text, ended, cancel } = await readChunks(res, (body) => /^:/m.test(body), 1_000);
    expect(text).toContain("case_start");
    expect(text).toMatch(/^:/m);
    expect(ended).toBe(false);
    await cancel();
    expect(unsubscribed).toBe(true);
  });
});
