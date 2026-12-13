import { describe, expect, it, vi } from "vitest";
import { createChatEngine } from "../../src/chat/server/chat-engine.js";
import { chatRoute, createPelenServer, type PelenAuthorize, type PelenServer } from "../../src/server/index.js";
import { fakeAdapter, fakeRouter } from "../chat/server/fakes.js";
import { chatHeaders, url } from "./helpers.js";

/** A request whose body is a ReadableStream with a `cancel` spy. */
function streamingRequest(path: string, method: string, headers: Record<string, string>) {
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new TextEncoder().encode("{}"));
    },
    cancel,
  });
  const req = new Request(url(path), { method, headers, body, duplex: "half" } as RequestInit);
  return { req, cancel };
}

const engine = createChatEngine<string>({
  router: fakeRouter,
  streamAdapter: fakeAdapter([{ text: "hi", reasoning: "", toolCalls: [], finish: "stop" }]).adapter,
});

const server = (authorize: PelenAuthorize<string> = () => "u1"): PelenServer =>
  createPelenServer<string>({
    authorize,
    routes: [
      { method: "POST", path: "/json", contentTypes: ["application/json"], maxBodyBytes: 10, handler: () => new Response("ok") },
      { method: "GET", path: "/only-get", handler: () => new Response("ok") },
      chatRoute({ path: "/c", engine }),
    ],
  });

const json = { "content-type": "application/json" };

describe("request body is cancelled on early rejection", () => {
  it.each([
    ["403 cross-origin", "/api/json", "POST", { ...json, origin: "https://evil.example" }, 403],
    ["415 content-type", "/api/json", "POST", { "content-type": "text/plain" }, 415],
    ["400 chat protocol", "/api/c", "POST", json, 400],
    ["413 declared length", "/api/json", "POST", { ...json, "content-length": "11" }, 413],
    ["404 unknown path", "/api/nope", "POST", json, 404],
    ["404 outside the Base Path", "/elsewhere", "POST", json, 404],
    ["405 wrong method", "/api/only-get", "POST", json, 405],
  ] as const)("%s", async (_name, path, method, headers, status) => {
    const { req, cancel } = streamingRequest(path, method, headers);
    const res = await server()(req);
    expect(res.status).toBe(status);
    await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
  });

  it("401 when authorize returns null", async () => {
    const { req, cancel } = streamingRequest("/api/json", "POST", json);
    const res = await server(() => null)(req);
    expect(res.status).toBe(401);
    await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
  });

  it("when authorize returns a Response", async () => {
    const { req, cancel } = streamingRequest("/api/json", "POST", json);
    const res = await server(() => new Response("nope", { status: 429 }))(req);
    expect(res.status).toBe(429);
    expect(res.headers.get("cache-control")).toBe("no-store");
    await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
  });

  it("when authorize throws a Response", async () => {
    const { req, cancel } = streamingRequest("/api/json", "POST", json);
    const res = await server(() => {
      throw new Response("nope", { status: 403 });
    })(req);
    expect(res.status).toBe(403);
    await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
  });

  it("keeps a public chatRoute open on an authenticated server", async () => {
    const authorize = vi.fn(() => null);
    const publicServer = createPelenServer<string>({
      authorize,
      routes: [{ ...chatRoute({ path: "/public-chat", engine }), public: true }],
    });
    const res = await publicServer(
      new Request(url("/api/public-chat"), {
        method: "POST",
        headers: chatHeaders,
        body: JSON.stringify({ message: { content: "hi" } }),
      }),
    );

    expect(res.status).toBe(200);
    await res.text();
    expect(authorize).not.toHaveBeenCalled();
  });

  it("does not cancel the body of a request that reaches its handler", async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ message: { content: "hi" } })));
        controller.close();
      },
      cancel,
    });
    const req = new Request(url("/api/c"), { method: "POST", headers: chatHeaders, body, duplex: "half" } as RequestInit);
    const res = await server()(req);
    expect(res.status).toBe(200);
    expect(cancel).not.toHaveBeenCalled();
    await res.body?.cancel();
  });
});
