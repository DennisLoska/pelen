import { describe, expect, it, vi } from "vitest";
import { createChatEngine } from "../../src/chat/server/chat-engine.js";
import { chatRoute, createPelenServer, type PelenRoute } from "../../src/server/index.js";
import { fakeAdapter, fakeRouter } from "../chat/server/fakes.js";
import { ORIGIN, url } from "./helpers.js";

type User = { ok: boolean };

const post = (path: string, headers: Record<string, string>, body = "{}") =>
  new Request(url(path), { method: "POST", headers, body });

const crossOrigin = { origin: "https://evil.example" };

describe("Origin Guard gate", () => {
  it("rejects a cross-origin POST with 403 before authorize", async () => {
    const authorize = vi.fn(() => ({ ok: true }));
    const pelen = createPelenServer({
      authorize,
      routes: [{ method: "POST", path: "/me", handler: () => new Response("ok") }],
    });
    const res = await pelen(post("/api/me", crossOrigin));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: { code: "unauthorized", message: "Cross-origin requests are not allowed.", retryable: false },
    });
    expect(authorize).not.toHaveBeenCalled();
  });

  it("applies the guard to a public POST route", async () => {
    const handler = vi.fn(() => new Response("ok"));
    const pelen = createPelenServer<User>({ authorize: () => null, routes: [{ method: "POST", path: "/open", public: true, handler }] });
    const res = await pelen(post("/api/open", crossOrigin));
    expect(res.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it("lets a cross-origin POST through when csrf is false", async () => {
    const pelen = createPelenServer({
      csrf: false,
      routes: [{ method: "POST", path: "/me", handler: () => new Response("ok") }],
    });
    const res = await pelen(post("/api/me", crossOrigin));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it("enforces allowedHosts on public GET routes before dispatch", async () => {
    const pelen = createPelenServer({
      csrf: { allowedHosts: ["app.local"] },
    });

    const denied = await pelen(new Request("http://rebound.example/api/health"));
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({
      error: { code: "unauthorized" },
    });

    const allowed = await pelen(new Request("http://app.local/api/health"));
    expect(allowed.status).toBe(200);
  });

  it("rejects malformed csrf configuration during server construction", () => {
    expect(() => createPelenServer({ csrf: null as never })).toThrow(TypeError);
    expect(() => createPelenServer({ csrf: [] as never })).toThrow(TypeError);
  });
});

describe("Content-Type gate", () => {
  const jsonOnly: PelenRoute = {
    method: "POST",
    path: "/me",
    contentTypes: ["application/json"],
    handler: () => new Response("ok"),
  };

  it("rejects a non-JSON body with 415 and the json-only message", async () => {
    const pelen = createPelenServer({ routes: [jsonOnly] });
    const res = await pelen(post("/api/me", { "content-type": "text/plain" }));
    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({
      error: { code: "bad_request", message: "Content-Type must be application/json.", retryable: false },
    });
  });

  it("accepts parameters after the media type", async () => {
    const pelen = createPelenServer({ routes: [jsonOnly] });
    const res = await pelen(post("/api/me", { "content-type": "application/json; charset=utf-8" }));
    expect(res.status).toBe(200);
  });

  it("rejects a missing content-type with 415", async () => {
    const pelen = createPelenServer({ routes: [jsonOnly] });
    const req = new Request(url("/api/me"), { method: "POST", body: new Uint8Array([123, 125]) });
    expect(req.headers.get("content-type")).toBeNull();
    expect((await pelen(req)).status).toBe(415);
  });

  it("accepts anything on a route without contentTypes", async () => {
    const pelen = createPelenServer({ routes: [{ method: "POST", path: "/me", handler: () => new Response("ok") }] });
    const res = await pelen(post("/api/me", { "content-type": "image/png" }));
    expect(res.status).toBe(200);
  });

  it("never checks GET requests", async () => {
    const pelen = createPelenServer({
      routes: [{ method: "GET", path: "/me", contentTypes: ["application/json"], handler: () => new Response("ok") }],
    });
    const res = await pelen(new Request(url("/api/me")));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it("lists every accepted media type in the 415 message", async () => {
    const pelen = createPelenServer({
      routes: [
        { method: "POST", path: "/me", contentTypes: ["application/json", "text/plain"], handler: () => new Response("ok") },
      ],
    });
    const res = await pelen(post("/api/me", { "content-type": "image/png" }));
    expect(res.status).toBe(415);
    expect((await res.json()).error.message).toBe("Content-Type must be application/json, or text/plain.");
  });
});

describe("declared length gate", () => {
  it("rejects a declared length above the route cap before authorize", async () => {
    const authorize = vi.fn(() => ({ ok: true }));
    const pelen = createPelenServer({
      authorize,
      routes: [{ method: "POST", path: "/me", maxBodyBytes: 10, handler: () => new Response("ok") }],
    });
    const res = await pelen(post("/api/me", { "content-length": "11" }, "x".repeat(11)));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({
      error: { code: "bad_request", message: "Request body is too large.", retryable: false },
    });
    expect(authorize).not.toHaveBeenCalled();

    const fits = await pelen(post("/api/me", { "content-length": "10" }, "x".repeat(10)));
    expect(fits.status).toBe(200);
    expect(authorize).toHaveBeenCalledTimes(1);
  });

  it("defaults the cap to 1 048 576 bytes", async () => {
    const authorize = vi.fn(() => ({ ok: true }));
    const pelen = createPelenServer({
      authorize,
      routes: [{ method: "POST", path: "/me", handler: () => new Response("ok") }],
    });
    const res = await pelen(post("/api/me", { "content-length": "1048577" }, "x"));
    expect(res.status).toBe(413);
    expect(authorize).not.toHaveBeenCalled();
  });
});

describe("guard order", () => {
  const route: PelenRoute = {
    method: "POST",
    path: "/me",
    contentTypes: ["application/json"],
    maxBodyBytes: 10,
    handler: () => new Response("ok"),
  };

  it("gives 403 before content-type and declared length", async () => {
    const pelen = createPelenServer({ routes: [route] });
    const res = await pelen(post("/api/me", { ...crossOrigin, "content-type": "text/plain", "content-length": "11" }, "x".repeat(11)));
    expect(res.status).toBe(403);
  });

  it("gives 415 before declared length for a same-origin request", async () => {
    const pelen = createPelenServer({ routes: [route] });
    const res = await pelen(post("/api/me", { origin: ORIGIN, "content-type": "text/plain", "content-length": "11" }, "x".repeat(11)));
    expect(res.status).toBe(415);
  });

  it("gives 403 before the chat gates on a chatRoute", async () => {
    const turn = { text: "hi", reasoning: "", toolCalls: [], finish: "stop" as const };
    const engine = createChatEngine({ router: fakeRouter, streamAdapter: fakeAdapter([turn]).adapter });
    const pelen = createPelenServer({ routes: [chatRoute({ path: "/copilot", engine })] });
    const res = await pelen(post("/api/copilot", { ...crossOrigin, "content-type": "text/plain" }));
    expect(res.status).toBe(403);
  });
});
