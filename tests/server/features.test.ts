import { describe, expect, it } from "vitest";
import { createChatEngine } from "../../src/chat/server/chat-engine.js";
import type { RouterStreamAdapter } from "../../src/chat/server/router-adapter.js";
import { memorySessionStore } from "../../src/chat/server/stores/memory.js";
import { createSSEParser, parseChatEvent } from "../../src/chat/sse.js";
import type { ChatEvent } from "../../src/chat/protocol.js";
import {
  aiSettingsFeature,
  chatFeature,
  createPelenServer,
  evalFeature,
  systemFeature,
} from "../../src/server/index.js";
import { fakeAdapter, fakeRouter } from "../chat/server/fakes.js";
import { fakeEvalEngine } from "./feature-helpers.js";
import { chatPost, fakeSampler, offlineRouter, url } from "./helpers.js";

const all = () =>
  createPelenServer({
    router: offlineRouter(),
    chat: chatFeature(),
    settings: aiSettingsFeature(),
    system: systemFeature({ sampler: fakeSampler() }),
    eval: evalFeature({ engine: fakeEvalEngine().engine }),
  });

/** Reads chat SSE events from a response body reader, stopping once `stop` returns true. */
async function readChatUntil(
  res: Response,
  stop: (events: ChatEvent[]) => boolean,
): Promise<{ events: ChatEvent[]; text: string; reader: ReadableStreamDefaultReader<Uint8Array> }> {
  const parser = createSSEParser();
  const decoder = new TextDecoder();
  const reader = res.body!.getReader();
  const events: ChatEvent[] = [];
  let text = "";
  const consume = (chunk: Uint8Array) => {
    const raw = decoder.decode(chunk, { stream: true });
    text += raw;
    for (const frame of parser.push(chunk)) {
      const event = parseChatEvent(frame.data);
      if (event !== null) events.push(event);
    }
  };
  while (!stop(events)) {
    const { done, value } = await reader.read();
    if (done) break;
    consume(value);
  }
  return { events, text, reader };
}

describe("feature mounting", () => {
  it("mounts the spec §4.1 routing table", () => {
    expect(all().routes.map((r) => [r.feature, r.methods.join(","), r.path, r.public])).toEqual([
      ["health", "GET", "/api/health", true],
      ["health", "GET", "/api/version", true],
      ["chat", "POST", "/api/chat", false],
      ["sessions", "GET", "/api/chat/sessions", false],
      ["sessions", "GET,PATCH,DELETE", "/api/chat/sessions/:id", false],
      ["settings", "GET,PUT,DELETE", "/api/ai/settings", false],
      ["settings", "GET,POST,PUT", "/api/ai/settings/models", false],
      ["system", "GET", "/api/system", false],
      ["system", "GET", "/api/system/stream", false],
      ["eval", "GET,POST,PUT,DELETE", "/api/eval/*", false],
    ]);
  });

  it.each([
    ["/api/chat/sessions", "/api/chat/%73essions"],
    ["/api/eval/datasets", "/api/%65val/datasets"],
  ])("matches encoded literals in %s", async (canonical, encoded) => {
    const pelen = all();
    const expected = await pelen(new Request(url(canonical)));
    const actual = await pelen(new Request(url(encoded)));
    expect(expected.status).toBe(200);
    expect(actual.status).toBe(200);
    expect(await actual.json()).toEqual(await expected.json());
  });

  it.each(["GET", "DELETE"])("%s under an encoded prefix keeps the principal and decodes the ID once", async (method) => {
    const store = memorySessionStore<string>({ idFactory: () => "item%20one" });
    const { id } = await store.create("alice");
    const pelen = createPelenServer({
      router: offlineRouter(),
      authorize: () => "alice",
      chat: chatFeature({ store }),
    });
    const res = await pelen(new Request(url(`/api/chat/%73essions/${encodeURIComponent(id)}`), { method }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(method === "GET" ? { id, messages: [] } : { deleted: true });
    if (method === "DELETE") expect(await store.load("alice", id)).toBeNull();
  });

  it.each(["/api/chat/sessions%2Ffoo", "/api/%65val%2Fdatasets"])("rejects encoded separators in %s", async (path) => {
    expect((await all()(new Request(url(path)))).status).toBe(404);
  });

  it("reports mounted features in health", async () => {
    expect((await (await all()(new Request(url("/api/health")))).json()).features).toEqual([
      "chat",
      "sessions",
      "settings",
      "system",
      "eval",
    ]);
  });

  it.each([
    ["chat", { settings: aiSettingsFeature() }, ["/api/chat", "/api/chat/sessions"]],
    ["sessions:false", { chat: chatFeature({ sessions: false }) }, ["/api/chat/sessions"]],
    ["settings", { chat: chatFeature() }, ["/api/ai/settings", "/api/ai/settings/models"]],
    ["system", { chat: chatFeature() }, ["/api/system", "/api/system/stream"]],
    ["eval", { chat: chatFeature() }, ["/api/eval/datasets"]],
  ] as const)("omitting %s removes its routes (404) and manifest entries", async (_name, slots, paths) => {
    const pelen = createPelenServer({ router: offlineRouter(), ...slots });
    for (const path of paths) {
      expect((await pelen(new Request(url(path)))).status).toBe(404);
      expect(pelen.routes.some((r) => r.path === path)).toBe(false);
    }
  });

  it("pins the settings Model Override on router-mode chat", async () => {
    const { adapter, calls } = fakeAdapter([{ text: "ok", reasoning: "", toolCalls: [], finish: "stop" }]);
    const pelen = createPelenServer({
      router: offlineRouter(),
      settings: aiSettingsFeature(),
      chat: chatFeature({ streamAdapter: adapter }),
    });
    const put = await pelen(
      new Request(url("/api/ai/settings"), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "offline", model: "offline-1" }),
      }),
    );
    expect(put.status).toBe(200);
    await (await pelen(chatPost())).text();
    expect(calls[0]!.route).toEqual({ provider: "offline", model: "offline-1" });
  });

  it("leaves the route undefined without a settings feature", async () => {
    const { adapter, calls } = fakeAdapter([{ text: "ok", reasoning: "", toolCalls: [], finish: "stop" }]);
    const pelen = createPelenServer({ router: offlineRouter(), chat: chatFeature({ streamAdapter: adapter }) });
    await (await pelen(chatPost())).text();
    expect(calls[0]!.route).toBeUndefined();
  });

  it("does not override an explicit chatFeature route with the settings Model Override", async () => {
    const { adapter, calls } = fakeAdapter([{ text: "ok", reasoning: "", toolCalls: [], finish: "stop" }]);
    const pelen = createPelenServer({
      router: offlineRouter(),
      settings: aiSettingsFeature(),
      chat: chatFeature({ streamAdapter: adapter, route: () => undefined }),
    });
    await pelen(
      new Request(url("/api/ai/settings"), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "offline", model: "offline-1" }),
      }),
    );
    await (await pelen(chatPost())).text();
    expect(calls[0]!.route).toBeUndefined();
  });

  it("shares one Chat Engine between chat and sessions (deleting the session aborts the turn)", async () => {
    const adapter: RouterStreamAdapter = async (input) => {
      input.onText("par");
      await new Promise<void>((resolve) => {
        if (input.signal.aborted) {
          resolve();
          return;
        }
        input.signal.addEventListener("abort", () => resolve(), { once: true });
      });
      throw new DOMException("Aborted", "AbortError");
    };
    const engine = createChatEngine({ router: fakeRouter, streamAdapter: adapter });
    const pelen = createPelenServer({ chat: chatFeature({ engine }) });

    const res = await pelen(chatPost());
    const { events, reader } = await readChatUntil(res, (seen) => seen.some((e) => e.type === "session"));
    const sessionId = (events.find((e) => e.type === "session") as { sessionId: string }).sessionId;

    const del = await pelen(new Request(url(`/api/chat/sessions/${sessionId}`), { method: "DELETE" }));
    expect(del.status).toBe(200);
    expect(await del.json()).toEqual({ deleted: true });

    let text = "";
    const decoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    expect(text).toContain('"type":"aborted"');
  });

  it("returns 405 with Allow GET for DELETE /api/chat/sessions", async () => {
    const pelen = createPelenServer({ router: offlineRouter(), chat: chatFeature() });
    const res = await pelen(new Request(url("/api/chat/sessions"), { method: "DELETE" }));
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET");
  });

  it("rejects router-mode chat and settings without a router", () => {
    expect(() => createPelenServer({ chat: chatFeature() })).toThrow(TypeError);
    expect(() => createPelenServer({ settings: aiSettingsFeature() })).toThrow(TypeError);
    expect(() => createPelenServer({ chat: chatFeature({ router: offlineRouter() }) })).not.toThrow();
  });

  it("rejects a feature in the wrong slot", () => {
    expect(() => createPelenServer({ system: chatFeature() as never })).toThrow(TypeError);
  });

  it("shares the default in-memory Model Override across requests", async () => {
    const pelen = createPelenServer({ router: offlineRouter(), settings: aiSettingsFeature() });
    const override = { provider: "offline", model: "offline-1" };
    const put = await pelen(
      new Request(url("/api/ai/settings"), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(override),
      }),
    );
    expect(put.status).toBe(200);
    const get = await pelen(new Request(url("/api/ai/settings")));
    expect((await get.json()).override).toEqual(override);
  });

  it("renames a session through PATCH and guards its origin and content type", async () => {
    const store = memorySessionStore<string>({ idFactory: () => "s1" });
    await store.create("alice", { title: "Before" });
    const pelen = createPelenServer({
      router: offlineRouter(),
      authorize: () => "alice",
      chat: chatFeature({ store }),
    });
    const patch = (headers: Record<string, string>) =>
      pelen(new Request(url("/api/chat/sessions/s1"), {
        method: "PATCH",
        headers,
        body: JSON.stringify({ title: "After" }),
      }));

    expect((await patch({ "content-type": "application/json", origin: "https://evil.example" })).status).toBe(403);
    expect((await patch({ "content-type": "text/plain" })).status).toBe(415);
    expect((await store.list("alice"))[0]!.title).toBe("Before");

    const ok = await patch({ "content-type": "application/json" });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ renamed: true });
    expect((await store.list("alice"))[0]!.title).toBe("After");
  });
});
