import { describe, expect, it, vi } from "vitest";
import { createChatEngine } from "../../src/chat/server/chat-engine.js";
import { memorySessionStore } from "../../src/chat/server/stores/memory.js";
import { chatRoute, createPelenServer } from "../../src/server/index.js";
import { fakeAdapter, fakeRouter, readSSE } from "../chat/server/fakes.js";
import { chatHeaders, chatPost, url } from "./helpers.js";

describe("chatRoute", () => {
  const turn = { text: "copilot says hi", reasoning: "", toolCalls: [], finish: "stop" as const };

  it("streams a chat turn behind the chat gates with ctx threaded to the engine", async () => {
    const seen: unknown[] = [];
    const { adapter } = fakeAdapter([turn]);
    const engine = createChatEngine<{ userId: string }>({
      router: fakeRouter,
      streamAdapter: adapter,
      // An object principal needs an explicit session-store principal (the default store requires one).
      store: memorySessionStore({ principal: (ctx: { userId: string }) => ctx.userId }),
      system: (ctx) => {
        seen.push(ctx);
        return "sys";
      },
    });
    const pelen = createPelenServer<{ userId: string }>({
      authorize: () => ({ userId: "u9" }),
      routes: [chatRoute({ path: "/eval/copilot", engine })],
    });
    const res = await pelen(chatPost("/api/eval/copilot"));
    expect(res.status).toBe(200);
    const events = await readSSE(res);
    expect(events.map((event) => event.type)).toContain("done");
    expect(seen).toEqual([{ userId: "u9" }]);
  });

  it("rejects a missing chat protocol header with 400 and a non-JSON body with 415", async () => {
    const engine = createChatEngine({ router: fakeRouter, streamAdapter: fakeAdapter([turn]).adapter });
    const pelen = createPelenServer({ routes: [chatRoute({ path: "/copilot", engine })] });

    const noHeader = await pelen(
      new Request(url("/api/copilot"), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
    );
    expect(noHeader.status).toBe(400);
    expect(await noHeader.json()).toEqual({
      error: { code: "bad_request", message: "Unsupported chat protocol version.", retryable: false },
    });

    const notJson = await pelen(
      new Request(url("/api/copilot"), {
        method: "POST",
        headers: { ...chatHeaders, "content-type": "text/plain" },
        body: "{}",
      }),
    );
    expect(notJson.status).toBe(415);
  });

  it("rejects a missing protocol header before authorize when the route is spread", async () => {
    const authorize = vi.fn(() => null);
    const engine = createChatEngine({ router: fakeRouter, streamAdapter: fakeAdapter([turn]).adapter });
    const pelen = createPelenServer({
      authorize,
      routes: [{ ...chatRoute({ path: "/copilot", engine }) }],
    });
    const res = await pelen(
      new Request(url("/api/copilot"), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: { code: "bad_request", message: "Unsupported chat protocol version.", retryable: false },
    });
    expect(authorize).not.toHaveBeenCalled();
  });

  it("declares maxBodyBytes, so a larger declared length gives 413 before authorize", async () => {
    const authorize = vi.fn(() => "u1");
    const engine = createChatEngine<string>({ router: fakeRouter, streamAdapter: fakeAdapter([turn]).adapter });
    const pelen = createPelenServer({
      authorize,
      routes: [chatRoute({ path: "/c", engine, maxBodyBytes: 5 })],
    });
    const res = await pelen(chatPost("/api/c", { headers: { ...chatHeaders, "content-length": "6" } }));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({
      error: { code: "bad_request", message: "Request body is too large.", retryable: false },
    });
    expect(authorize).not.toHaveBeenCalled();
  });
});
