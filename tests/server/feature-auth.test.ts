import { describe, expect, it, vi } from "vitest";
import { memorySessionStore } from "../../src/chat/server/stores/memory.js";
import {
  aiSettingsFeature,
  chatFeature,
  createPelenServer,
  evalFeature,
  systemFeature,
} from "../../src/server/index.js";
import { fakeAdapter } from "../chat/server/fakes.js";
import { fakeEvalEngine } from "./feature-helpers.js";
import { chatHeaders, chatPost, fakeSampler, offlineRouter, url } from "./helpers.js";

type UserCtx = { userId: string };

const authorize = (req: Request): UserCtx | null => {
  const userId = req.headers.get("x-user");
  return userId === null ? null : { userId };
};

const turn = { text: "ok", reasoning: "", toolCalls: [], finish: "stop" as const };

describe("feature ctx threading", () => {
  it("passes the principal to the chat system callback and 401s without one", async () => {
    const seen: UserCtx[] = [];
    const { adapter } = fakeAdapter([turn]);
    const pelen = createPelenServer<UserCtx>({
      authorize,
      router: offlineRouter(),
      chat: chatFeature<UserCtx>({
        streamAdapter: adapter,
        // An object principal needs an explicit session-store principal (the default store requires one).
        store: memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId }),
        system: (ctx) => {
          seen.push(ctx);
          return "s";
        },
      }),
    });

    const ok = await pelen(chatPost("/api/chat", { headers: { ...chatHeaders, "x-user": "u1" } }));
    expect(ok.status).toBe(200);
    await ok.text();
    expect(seen).toEqual([{ userId: "u1" }]);

    const before = seen.length;
    const denied = await pelen(chatPost());
    expect(denied.status).toBe(401);
    await denied.text();
    expect(seen).toHaveLength(before);
  });

  it("scopes chat sessions per principal", async () => {
    const { adapter } = fakeAdapter([turn]);
    const pelen = createPelenServer<UserCtx>({
      authorize,
      router: offlineRouter(),
      chat: chatFeature<UserCtx>({
        streamAdapter: adapter,
        store: memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId }),
      }),
    });

    const post = await pelen(chatPost("/api/chat", { headers: { ...chatHeaders, "x-user": "u1" } }));
    const text = await post.text();
    const sessionId = /"sessionId":"([^"]+)"/.exec(text)?.[1];
    expect(sessionId).toBeDefined();

    const mine = await pelen(new Request(url("/api/chat/sessions"), { headers: { "x-user": "u1" } }));
    expect((await mine.json()).sessions.map((s: { id: string }) => s.id)).toEqual([sessionId]);

    const theirs = await pelen(new Request(url("/api/chat/sessions"), { headers: { "x-user": "u2" } }));
    expect(await theirs.json()).toEqual({ sessions: [] });

    const foreign = await pelen(new Request(url(`/api/chat/sessions/${sessionId}`), { headers: { "x-user": "u2" } }));
    expect(foreign.status).toBe(404);
  });

  it("passes the principal to settings override callbacks", async () => {
    const seen: unknown[] = [];
    const pelen = createPelenServer<UserCtx>({
      authorize,
      router: offlineRouter(),
      settings: aiSettingsFeature<UserCtx>({
        getOverride: (ctx) => {
          seen.push(ctx);
          return null;
        },
        setOverride: (ctx, override) => {
          seen.push([ctx, override]);
        },
      }),
    });

    const get = await pelen(new Request(url("/api/ai/settings"), { headers: { "x-user": "u1" } }));
    expect(get.status).toBe(200);
    expect(seen).toEqual([{ userId: "u1" }]);

    const put = await pelen(
      new Request(url("/api/ai/settings"), {
        method: "PUT",
        headers: { "content-type": "application/json", "x-user": "u1" },
        body: JSON.stringify({ provider: "offline", model: "offline-1" }),
      }),
    );
    expect(put.status).toBe(200);
    expect(seen[1]).toEqual([{ userId: "u1" }, { provider: "offline", model: "offline-1" }]);
  });

  it("reaches the system sampler only with a principal", async () => {
    const sampler = fakeSampler();
    const pelen = createPelenServer<UserCtx>({
      authorize,
      system: systemFeature<UserCtx>({ sampler }),
    });

    expect((await pelen(new Request(url("/api/system")))).status).toBe(401);
    expect(sampler.calls).toBe(0);

    const ok = await pelen(new Request(url("/api/system"), { headers: { "x-user": "u1" } }));
    expect(ok.status).toBe(200);
    expect(sampler.calls).toBe(1);
  });

  it("reaches the eval engine only with a principal", async () => {
    const { engine, calls } = fakeEvalEngine();
    const pelen = createPelenServer<UserCtx>({
      authorize,
      eval: evalFeature<UserCtx>({ engine }),
    });

    expect((await pelen(new Request(url("/api/eval/datasets")))).status).toBe(401);
    expect(calls.listDatasets).toBe(0);

    const ok = await pelen(new Request(url("/api/eval/datasets"), { headers: { "x-user": "u1" } }));
    expect(ok.status).toBe(200);
    expect(calls.listDatasets).toBe(1);
  });

  it("calls authorize exactly once per request for every feature", async () => {
    const cases = [
      () => {
        const { adapter } = fakeAdapter([turn]);
        const spy = vi.fn(authorize);
        return {
          spy,
          pelen: createPelenServer<UserCtx>({
            authorize: spy,
            router: offlineRouter(),
            chat: chatFeature<UserCtx>({
              streamAdapter: adapter,
              store: memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId }),
            }),
          }),
          request: () => chatPost("/api/chat", { headers: { ...chatHeaders, "x-user": "u1" } }),
        };
      },
      () => {
        const spy = vi.fn(authorize);
        return {
          spy,
          pelen: createPelenServer<UserCtx>({ authorize: spy, router: offlineRouter(), settings: aiSettingsFeature<UserCtx>() }),
          request: () => new Request(url("/api/ai/settings"), { headers: { "x-user": "u1" } }),
        };
      },
      () => {
        const spy = vi.fn(authorize);
        return {
          spy,
          pelen: createPelenServer<UserCtx>({ authorize: spy, system: systemFeature<UserCtx>({ sampler: fakeSampler() }) }),
          request: () => new Request(url("/api/system"), { headers: { "x-user": "u1" } }),
        };
      },
      () => {
        const spy = vi.fn(authorize);
        return {
          spy,
          pelen: createPelenServer<UserCtx>({ authorize: spy, eval: evalFeature<UserCtx>({ engine: fakeEvalEngine().engine }) }),
          request: () => new Request(url("/api/eval/datasets"), { headers: { "x-user": "u1" } }),
        };
      },
    ];

    for (const build of cases) {
      const { spy, pelen, request } = build();
      const res = await pelen(request());
      expect(res.status).toBe(200);
      await res.text();
      expect(spy).toHaveBeenCalledTimes(1);
    }
  });
});

describe("open Pelen Server", () => {
  it("keeps chat, sessions and settings open when authorize is omitted", async () => {
    const { adapter } = fakeAdapter([turn]);
    const pelen = createPelenServer({
      router: offlineRouter(),
      chat: chatFeature({ streamAdapter: adapter }),
      settings: aiSettingsFeature(),
    });

    const post = await pelen(chatPost("/api/chat", { headers: chatHeaders }));
    expect(post.status).toBe(200);
    const streamed = await post.text();
    expect(streamed).toContain("session");

    const sessions = await pelen(new Request(url("/api/chat/sessions")));
    expect(sessions.status).toBe(200);
    const sessionsBody = (await sessions.json()) as { sessions: unknown[] };
    expect(Array.isArray(sessionsBody.sessions)).toBe(true);

    const settings = await pelen(new Request(url("/api/ai/settings")));
    expect(settings.status).toBe(200);
    expect((await settings.json()) as { source?: string }).toMatchObject({ source: "defaults" });
  });
});

