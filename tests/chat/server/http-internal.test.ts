import { describe, expect, it, vi } from "vitest";
import { PelenError } from "../../../src/ai/errors.js";
import {
  cancelBodyQuietly,
  declaredBodyLength,
  hasEncodedBody,
  isPrintableAscii,
  jsonResponse,
  requestCancelled,
} from "../../../src/chat/server/http-internal.js";
import {
  createAiSettingsHandler,
  createAiSettingsService,
  createChatEngine,
  createChatHandler,
  createChatSessionsHandler,
  memorySessionStore,
} from "../../../src/chat/server/index.js";
import { readBody, TOO_LARGE } from "../../../src/chat/server/read-body.js";
import { fakeRouter } from "./fakes.js";

const URL_ = "http://local/api";

/** A request body that never ends and whose `cancel()` never settles, like a stalled upload. */
function stalledRequest(method: string, headers: Record<string, string>, chunkBytes = 64, url = URL_) {
  const cancel = vi.fn(() => new Promise<void>(() => {}));
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array(chunkBytes).fill(0x20));
    },
    cancel,
  });
  const req = new Request(url, { method, headers, body, duplex: "half" } as RequestInit);
  return { req, cancel };
}

const json = { "content-type": "application/json" };

describe("readBody", () => {
  it.each([
    ["a declared length", { "content-length": "11" }],
    ["streamed bytes", {}],
  ])("does not wait for a stalled cancel() when %s exceeds the cap", async (_name, headers) => {
    const { req, cancel } = stalledRequest("POST", headers);
    await expect(readBody(req, 10)).resolves.toBe(TOO_LARGE);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("propagates read failures and decodes split UTF-8", async () => {
    const failure = new Error("socket reset");
    const failing = new Request(URL_, {
      method: "POST",
      body: new ReadableStream({ pull: (c) => c.error(failure) }),
      duplex: "half",
    } as RequestInit);
    await expect(readBody(failing, 10)).rejects.toBe(failure);

    const bytes = new TextEncoder().encode("a\u00e9");
    const split = new Request(URL_, {
      method: "POST",
      body: new ReadableStream({
        start(c) {
          c.enqueue(bytes.slice(0, 2));
          c.enqueue(bytes.slice(2));
          c.close();
        },
      }),
      duplex: "half",
    } as RequestInit);
    await expect(readBody(split, bytes.byteLength)).resolves.toBe("a\u00e9");
    await expect(readBody(new Request(URL_), 10)).resolves.toBe("");
  });
});

describe("a stalled request stream cannot delay an early rejection", () => {
  const engine = createChatEngine({ router: fakeRouter, store: memorySessionStore() });

  it("answers 413 in the Chat Handler", async () => {
    const { req, cancel } = stalledRequest("POST", json);
    const res = await createChatHandler({ engine, limits: { maxBodyBytes: 10 } })(req);
    expect(res.status).toBe(413);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("answers 413 in the AI Settings handler", async () => {
    const handler = createAiSettingsHandler({ service: createAiSettingsService({ router: fakeRouter }) });
    const { req, cancel } = stalledRequest("PUT", json, 20_000, "http://local/api/ai/settings/ladders");
    expect((await handler(req)).status).toBe(413);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it.each([
    [413, json],
    [415, { "content-type": "text/plain" }],
  ])("answers %i in the Chat Sessions Handler", async (status, headers) => {
    const { req, cancel } = stalledRequest("PATCH", headers, 10_000, `${URL_}/s1`);
    const res = await createChatSessionsHandler({ engine, basePath: "/api" })(req);
    expect(res.status).toBe(status);
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe("HTTP helpers", () => {
  it("jsonResponse is uncacheable JSON and keeps extra headers", async () => {
    const res = jsonResponse(405, { a: 1 }, { allow: "GET", "cache-control": "public" });
    expect(res.status).toBe(405);
    expect(Object.fromEntries(res.headers)).toEqual({
      allow: "GET",
      "cache-control": "no-store",
      "content-type": "application/json; charset=utf-8",
    });
    expect(await res.json()).toEqual({ a: 1 });
  });

  it("requestCancelled needs an aborted request and the client's own abort error", () => {
    const reason = new Error("gone");
    const aborted = new Request(URL_, { signal: AbortSignal.abort(reason) });
    const abortError = new DOMException("Aborted", "AbortError");
    expect(requestCancelled(aborted, aborted.signal.reason)).toBe(true);
    expect(requestCancelled(aborted, abortError)).toBe(true);
    expect(requestCancelled(aborted, new Error("other"))).toBe(false);
    // Only transcription treats the Router's own `aborted` error as a client cancellation.
    expect(requestCancelled(aborted, new PelenError("aborted"))).toBe(false);
    expect(requestCancelled(new Request(URL_), abortError)).toBe(false);
  });

  it("cancelBodyQuietly tolerates missing and locked bodies", () => {
    expect(() => cancelBodyQuietly(new Request(URL_))).not.toThrow();
    const locked = new Request(URL_, { method: "POST", body: "x" });
    locked.body?.getReader();
    expect(() => cancelBodyQuietly(locked)).not.toThrow();
  });

  it.each([
    [undefined, undefined],
    ["7", 7],
    [" 10 ", 10],
    ["0", "empty"],
    ["11", "too-large"],
    ["-1", "too-large"],
    ["1e1", "too-large"],
    ["", "too-large"],
    ["99999999999999999999", "too-large"],
  ])("declaredBodyLength(%j) is %j", (value, expected) => {
    const req = new Request(URL_, { method: "POST" });
    const headers = { get: (name: string) => (name === "content-length" ? (value ?? null) : null) };
    expect(declaredBodyLength({ ...req, headers } as unknown as Request, 10)).toBe(expected);
  });

  it.each([
    [undefined, false],
    ["", false],
    [" Identity ", false],
    ["gzip", true],
    ["identity, gzip", true],
  ])("hasEncodedBody(%j) is %j", (value, expected) => {
    const headers = new Headers(value === undefined ? {} : { "content-encoding": value });
    expect(hasEncodedBody(new Request(URL_, { method: "POST", headers }))).toBe(expected);
  });

  it("isPrintableAscii rejects control and non-ASCII characters", () => {
    expect(isPrintableAscii("a b~")).toBe(true);
    expect(isPrintableAscii("")).toBe(true);
    for (const bad of ["a\n", "\u007f", "\u00e9"]) expect(isPrintableAscii(bad)).toBe(false);
  });
});
