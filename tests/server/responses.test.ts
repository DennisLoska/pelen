import { describe, expect, it, vi } from "vitest";
import {
  SERVER_MESSAGES,
  cancelBody,
  contentTypeMessage,
  errorResponse,
  jsonResponse,
  mediaTypeOf,
  withNoStore,
} from "../../src/server/responses.js";

describe("server responses", () => {
  it("jsonResponse serializes the body with base headers that win over extras", async () => {
    const res = jsonResponse(200, { status: "ok" }, { "cache-control": "public", "x-extra": "1" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-extra")).toBe("1");
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("errorResponse uses the uniform error body with retryable false", async () => {
    const res = errorResponse(405, "bad_request", SERVER_MESSAGES.methodNotAllowed, { allow: "GET, HEAD" });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD");
    expect(await res.json()).toEqual({ error: { code: "bad_request", message: "Method not allowed.", retryable: false } });
    expect((await errorResponse(404, "not_found", SERVER_MESSAGES.notFound).json()).error.message).toBe("Not found.");
  });

  it("withNoStore copies status, statusText, headers and body and forces no-store", async () => {
    const original = new Response("denied", { status: 403, statusText: "Nope", headers: { "cache-control": "max-age=60", "x-a": "b" } });
    const res = withNoStore(original);
    expect(res).not.toBe(original);
    expect(res.status).toBe(403);
    expect(res.statusText).toBe("Nope");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-a")).toBe("b");
    expect(await res.text()).toBe("denied");
  });

  it("cancelBody cancels unread bodies and tolerates absent, locked or failing bodies", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream({ cancel });
    const req = new Request("http://x/", { method: "POST", body: stream, duplex: "half" } as RequestInit);
    cancelBody(req);
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(cancel).toHaveBeenCalled();

    expect(() => cancelBody(new Request("http://x/"))).not.toThrow();

    const locked = new Request("http://x/", { method: "POST", body: "abc" });
    locked.body!.getReader();
    expect(() => cancelBody(locked)).not.toThrow();

    const throwing = { get body() { throw new Error("boom"); } } as unknown as Request;
    expect(() => cancelBody(throwing)).not.toThrow();
  });

  it("mediaTypeOf strips parameters, trims and lowercases", () => {
    const req = (ct?: string) => new Request("http://x/", { method: "POST", ...(ct === undefined ? {} : { headers: { "content-type": ct } }) });
    expect(mediaTypeOf(req(" Application/JSON ; charset=utf-8"))).toBe("application/json");
    expect(mediaTypeOf(req("text/plain"))).toBe("text/plain");
    expect(mediaTypeOf(req())).toBe("");
  });

  it("contentTypeMessage lists accepted types", () => {
    expect(contentTypeMessage(["application/json"])).toBe(SERVER_MESSAGES.jsonOnly);
    expect(contentTypeMessage(["text/plain"])).toBe("Content-Type must be text/plain.");
    expect(contentTypeMessage(["application/json", "text/plain"])).toBe("Content-Type must be application/json, or text/plain.");
    expect(contentTypeMessage(["application/json", "application/x-ndjson", "application/jsonl", "text/plain"])).toBe(
      "Content-Type must be application/json, application/x-ndjson, application/jsonl, or text/plain.",
    );
  });

  it("exposes the fixed composer messages", () => {
    expect(SERVER_MESSAGES).toEqual({
      notFound: "Not found.",
      methodNotAllowed: "Method not allowed.",
      crossOrigin: "Cross-origin requests are not allowed.",
      jsonOnly: "Content-Type must be application/json.",
      protocol: "Unsupported chat protocol version.",
      tooLarge: "Request body is too large.",
      unauthorized: "Unauthorized.",
      internal: "Something went wrong.",
    });
  });
});
