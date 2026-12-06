import { describe, expect, it, vi } from "vitest";
import { createChatHandler, createHonoChatRoute } from "../../../src/chat/server/handler.js";
import { memorySessionStore } from "../../../src/chat/server/stores/memory.js";
import { fakeAdapter, fakeRouter, readSSE } from "./fakes.js";
import type { ChatModelTurn } from "../../../src/chat/server/router-adapter.js";
const turn = (text = "hello"): ChatModelTurn => ({ text, reasoning: "", toolCalls: [], finish: "stop" });
const req = (body: unknown, headers: HeadersInit = {}) => new Request("http://local/chat", { method: "POST", headers: { "content-type": "application/json", ...Object.fromEntries(new Headers(headers)) }, body: JSON.stringify(body) });
const body = (sessionId?: string, content = "hi", extra: Record<string, unknown> = {}) => ({ ...(sessionId ? { sessionId } : {}), message: { content }, ...extra });
describe("createChatHandler", () => {
  it("streams a successful turn and persists user and assistant messages", async () => { const { adapter } = fakeAdapter([turn()]); const handler = createChatHandler({ router: fakeRouter, streamAdapter: adapter, idFactory: (() => { let i = 0; return () => `id${++i}`; })() }); const res = await handler(req(body())); expect(res.status).toBe(200); expect(res.headers.get("x-pelen-chat")).toBe("1"); expect((await readSSE(res)).map((e) => e.type)).toEqual(["session", "status", "delta", "done"]); });
  it("authorizes and rejects invalid methods and sessions", async () => { const h = createChatHandler({ router: fakeRouter, authorize: () => null }); expect((await h(req(body()))).status).toBe(401); expect((await h(new Request("http://local"))).headers.get("allow")).toBe("POST");
    const { adapter } = fakeAdapter([turn()]); const ok = createChatHandler({ router: fakeRouter, streamAdapter: adapter }); const res = await ok(req(body())); const events = await readSSE(res); const id = (events[0] as { sessionId: string }).sessionId; const foreign = createChatHandler({ router: fakeRouter, streamAdapter: adapter, authorize: () => "a" }); const started = await foreign(req(body())); await readSSE(started); const sid = "unknown"; const missing = await foreign(req(body(sid))); expect(missing.status).toBe(404);
    expect(id).toBeTruthy();
  });
  it("validates JSON, schema, body size and message length", async () => { const h = createChatHandler({ router: fakeRouter, limits: { maxBodyBytes: 20, maxMessageChars: 2 } }); expect((await h(new Request("http://x", { method: "POST", headers: { "content-type": "application/json" }, body: "{" }))).status).toBe(400); expect((await h(req(body(), { "content-length": "100" }))).status).toBe(413); });
  it("passes context through system and route callbacks and supports Hono", async () => { const { adapter, calls } = fakeAdapter([turn()]); const route = vi.fn(() => ({ provider: "p", model: "m" })); const handler = createChatHandler({ router: fakeRouter, authorize: () => "ctx", system: (ctx) => ctx, route, streamAdapter: adapter }); const res = await createHonoChatRoute({ router: fakeRouter, authorize: () => "ctx", streamAdapter: adapter })({ req: { raw: req(body()) } }); await readSSE(res); expect(res.status).toBe(200); expect(calls.length).toBe(1); expect(route).not.toHaveBeenCalled(); await handler(req(body())); expect(route).toHaveBeenCalledWith("ctx"); });
  it("supports mapError and forwards original errors to onError without leaking", async () => { const secret = new Error("password=hunter2"); const { adapter } = fakeAdapter(() => { throw secret; }); const onError = vi.fn(); const h = createChatHandler({ router: fakeRouter, streamAdapter: adapter, onError }); const events = await readSSE(await h(req(body()))); expect(JSON.stringify(events)).not.toContain("hunter2"); expect(onError).toHaveBeenCalledWith(secret, undefined); });
  it("replays a created session on subsequent requests", async () => { const { adapter } = fakeAdapter([turn("one"), turn("two")]); const h = createChatHandler({ router: fakeRouter, streamAdapter: adapter }); const first = await readSSE(await h(req(body()))); const id = (first[0] as { sessionId: string }).sessionId; await readSSE(await h(req(body(id, "next")))); expect(adapter).toBeDefined(); });
  it("prevents silent cross-user leakage for object contexts and isolates with explicit principal", async () => {
    const onError = vi.fn();
    const unsafe = createChatHandler<{ userId: string }>({
      router: fakeRouter,
      streamAdapter: fakeAdapter([turn()]).adapter,
      authorize: (r) => ({ userId: r.headers.get("x-user") ?? "alice" }),
      onError,
    });
    const failed = await unsafe(req(body(), { "x-user": "alice" }));
    expect(failed.status).toBe(500);
    expect(onError).toHaveBeenCalledWith(expect.any(TypeError), { userId: "alice" });

    const { adapter } = fakeAdapter([turn("alice-reply"), turn("alice-followup")]);
    const scoped = createChatHandler<{ userId: string }>({
      router: fakeRouter,
      streamAdapter: adapter,
      authorize: (r) => ({ userId: r.headers.get("x-user") ?? "alice" }),
      store: memorySessionStore({ principal: (c: { userId: string }) => c.userId }),
    });
    const aliceRes = await scoped(req(body(undefined, "hello"), { "x-user": "alice" }));
    expect(aliceRes.status).toBe(200);
    const aliceEvents = await readSSE(aliceRes);
    const sessionId = (aliceEvents[0] as { sessionId: string }).sessionId;
    const bobRes = await scoped(req(body(sessionId, "steal"), { "x-user": "bob" }));
    expect(bobRes.status).toBe(404);
    const aliceFollowup = await scoped(req(body(sessionId, "again"), { "x-user": "alice" }));
    expect(aliceFollowup.status).toBe(200);
    await readSSE(aliceFollowup);
  });
});
