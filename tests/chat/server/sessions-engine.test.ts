import { describe, expect, it } from "vitest";
import { createChatEngine } from "../../../src/chat/server/chat-engine.js";
import { createChatSessionsHandler } from "../../../src/chat/server/sessions-handler.js";
import { memorySessionStore } from "../../../src/chat/server/stores/memory.js";
import type { ChatEvent } from "../../../src/chat/protocol.js";
import type { ChatSessionStore } from "../../../src/chat/server/types.js";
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

describe.each(["store", "engine"] as const)("createChatSessionsHandler PATCH /:id (%s mode)", (mode) => {
  const base = "http://x/api/chat/sessions";

  async function setup(change: (store: ChatSessionStore<string>) => void = () => {}) {
    const store = { ...memorySessionStore<string>({ idFactory: () => "s1" }) };
    await store.create("alice", { title: "Before" });
    change(store);
    const errors: unknown[] = [];
    const common = {
      basePath: "/api/chat/sessions",
      authorize: (req: Request) => req.headers.get("x-user"),
      onError: (err: unknown) => void errors.push(err),
    };
    const handler =
      mode === "store"
        ? createChatSessionsHandler<string>({ ...common, store })
        : createChatSessionsHandler<string>({
            ...common,
            engine: createChatEngine<string>({ router: fakeRouter, store }),
          });
    return { store, handler, errors };
  }

  const patch = (body: string, headers: Record<string, string> = {}, id = "s1") =>
    new Request(`${base}/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "x-user": "alice", ...headers },
      body,
    });

  it("renames with a normalized title", async () => {
    const { store, handler } = await setup();
    const res = await handler(patch(JSON.stringify({ title: "  After \n rename " })));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ renamed: true });
    expect((await store.list("alice"))[0]!.title).toBe("After rename");
  });

  it.each([
    ["malformed JSON", "{"],
    ["an array", "[]"],
    ["null", "null"],
    ["a missing title", "{}"],
    ["a non-string title", '{"title":1}'],
    ["a blank title", '{"title":"  "}'],
    ["a long title", JSON.stringify({ title: "x".repeat(201) })],
  ])("rejects %s with 400", async (_name, body) => {
    const { store, handler } = await setup();
    const res = await handler(patch(body));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("bad_request");
    expect((await store.list("alice"))[0]!.title).toBe("Before");
  });

  it("authorizes before reading the body", async () => {
    const { handler } = await setup();
    const req = new Request(`${base}/s1`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    expect((await handler(req)).status).toBe(401);
    expect(req.bodyUsed).toBe(false);
  });

  it("answers 415, 413 and 405", async () => {
    const { handler } = await setup();
    expect((await handler(patch('{"title":"x"}', { "content-type": "text/plain" }))).status).toBe(415);
    expect((await handler(patch(JSON.stringify({ title: "x".repeat(9_000) })))).status).toBe(413);
    expect((await handler(patch('{"title":"x"}', { "content-type": "application/json; charset=utf-8" }))).status).toBe(200);
    const put = await handler(new Request(`${base}/s1`, { method: "PUT", headers: { "x-user": "alice" } }));
    expect(put.status).toBe(405);
    expect(put.headers.get("allow")).toBe("GET, PATCH, DELETE");
  });

  it("gives foreign and unknown sessions the same 404", async () => {
    const { handler } = await setup();
    const foreign = await handler(patch('{"title":"x"}', { "x-user": "bob" }));
    const missing = await handler(patch('{"title":"x"}', {}, "missing"));
    expect([foreign.status, missing.status]).toEqual([404, 404]);
    expect(await foreign.json()).toEqual(await missing.json());
  });

  it("answers 501 without reporting an error when the store cannot rename", async () => {
    const { handler, errors } = await setup((store) => { delete store.rename; });
    const res = await handler(patch('{"title":"x"}'));
    expect(res.status).toBe(501);
    expect(await res.json()).toEqual({
      error: {
        code: "bad_request",
        message: "Session renaming is not supported by the configured store.",
        retryable: false,
      },
    });
    expect(errors).toEqual([]);
  });

  it("reports store failures and answers a sanitized 500", async () => {
    const { handler, errors } = await setup((store) => {
      store.rename = async () => { throw new Error("db password leaked"); };
    });
    const res = await handler(patch('{"title":"x"}'));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("password");
    expect(errors).toHaveLength(1);
  });
});
