import { describe, expect, it } from "vitest";
import { createChatEngine } from "../../../src/chat/server/chat-engine.js";
import { createChatSessionsHandler } from "../../../src/chat/server/sessions-handler.js";
import { memorySessionStore } from "../../../src/chat/server/stores/memory.js";
import type { ChatEvent } from "../../../src/chat/protocol.js";
import { fakeAdapter, fakeRouter } from "./fakes.js";

const turn = { text: "hello back", reasoning: "", toolCalls: [], finish: "stop" as const };

async function drain(gen: AsyncGenerator<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const e of gen) out.push(e);
  return out;
}

describe("createChatSessionsHandler({ engine })", () => {
  it("lists, loads, and deletes sessions through the Chat Engine", async () => {
    const { adapter } = fakeAdapter([turn]);
    const engine = createChatEngine({ router: fakeRouter, streamAdapter: adapter, store: memorySessionStore() });
    const events = await drain(engine.streamTurn(undefined, { message: { content: "hi" } }));
    const sessionId = (events.find((e) => e.type === "session") as { sessionId: string }).sessionId;
    const handler = createChatSessionsHandler({ engine, basePath: "/api/chat/sessions" });

    const list = await handler(new Request("http://x/api/chat/sessions"));
    expect(list.status).toBe(200);
    expect((await list.json()).sessions.map((s: { id: string }) => s.id)).toEqual([sessionId]);

    const one = await handler(new Request(`http://x/api/chat/sessions/${sessionId}`));
    expect(one.status).toBe(200);
    expect(await one.json()).toMatchObject({ id: sessionId, messages: [{ role: "user" }, { role: "assistant" }] });

    const del = await handler(new Request(`http://x/api/chat/sessions/${sessionId}`, { method: "DELETE" }));
    expect(await del.json()).toEqual({ deleted: true });
    const missing = await handler(new Request(`http://x/api/chat/sessions/${sessionId}`));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: { code: "bad_request", message: "Chat session not found.", retryable: false } });
  });

  it("aborts an active turn when its session is deleted (engine locks)", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let sawAbort = false;
    const engine = createChatEngine({
      router: fakeRouter,
      store: memorySessionStore(),
      streamAdapter: async (input) => {
        await Promise.race([gate, new Promise((r) => input.signal.addEventListener("abort", r, { once: true }))]);
        sawAbort = input.signal.aborted;
        return turn;
      },
    });
    const gen = engine.streamTurn(undefined, { message: { content: "hi" } });
    const first = await gen.next();
    const sessionId = (first.value as { sessionId: string }).sessionId;
    const handler = createChatSessionsHandler({ engine });
    const del = await handler(new Request(`http://x/${sessionId}`, { method: "DELETE" }));
    expect(del.status).toBe(200);
    const rest = await drain(gen);
    release();
    expect(sawAbort).toBe(true);
    expect(rest.some((e) => e.type === "aborted")).toBe(true);
  });

  it("reports engine errors with ctx and returns a sanitized 500", async () => {
    const errors: unknown[] = [];
    const engine = { listSessions: async () => { throw new Error("db sk-test-SECRET"); } } as never;
    const handler = createChatSessionsHandler<undefined>({ engine, onError: (err) => errors.push(err) });
    const res = await handler(new Request("http://x/"));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("SECRET");
    expect(errors).toHaveLength(1);
  });
});
