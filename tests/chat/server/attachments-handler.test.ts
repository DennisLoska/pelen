/**
 * Hardening suite for the standalone `createChatAttachmentsHandler` binary Fetch routes.
 *
 * Covers construction guards, route and method matching, the Origin Guard, `authorize`, validated
 * uploads for every allowed MIME type, filename and body limits, `GET`/`HEAD` security headers,
 * single byte ranges, `DELETE`, and stream cancellation.
 */

import { describe, expect, it, vi } from "vitest";
import type { ChatAttachmentRef } from "../../../src/chat/protocol.js";
import {
  ChatAttachmentCapacityError,
  createChatAttachmentsHandler,
  memoryAttachmentStore,
  type ChatAttachmentOptions,
  type ChatAttachmentStore,
  type ChatAttachmentsHandler,
  type CreateChatAttachmentsHandlerOptions,
} from "../../../src/chat/server/index.js";
import { createChatEngine } from "../../../src/chat/server/chat-engine.js";
import {
  INVALID_ATTACHMENT_FIXTURES,
  VALID_ATTACHMENT_FIXTURES,
  validAttachmentFixture,
} from "./attachment-fixtures.js";
import { fakeRouter } from "./fakes.js";

interface Ctx {
  readonly user: string;
}

const ORIGIN = "http://app.local";
const BASE = "/api/chat/attachments";
const COLLECTION = `${ORIGIN}${BASE}`;
const ALICE: Ctx = { user: "alice" };
const MANAGED_ID = `att_${"0".repeat(32)}`;
const UNAVAILABLE_BODY = {
  error: {
    code: "not_found",
    message: "This attachment is unavailable. It may have been removed or expired.",
    retryable: false,
  },
};

interface ErrorEnvelope {
  error: { code: string; message: string; retryable: boolean };
}

interface StoreCounts {
  put: number;
  stat: number;
  read: number;
  delete: number;
}

function countingStore(inner: ChatAttachmentStore = memoryAttachmentStore()): {
  store: ChatAttachmentStore;
  counts: StoreCounts;
} {
  const counts: StoreCounts = { put: 0, stat: 0, read: 0, delete: 0 };
  const store: ChatAttachmentStore = {
    async put(principal, input, signal) {
      counts.put += 1;
      return inner.put(principal, input, signal);
    },
    async stat(principal, id, signal) {
      counts.stat += 1;
      return inner.stat(principal, id, signal);
    },
    async read(principal, id, signal) {
      counts.read += 1;
      return inner.read(principal, id, signal);
    },
    async delete(principal, id, signal) {
      counts.delete += 1;
      return inner.delete(principal, id, signal);
    },
  };
  return { store, counts };
}

function makeEngine(options: ChatAttachmentOptions<Ctx> = { principal: (ctx) => ctx.user }) {
  return createChatEngine<Ctx>({ router: fakeRouter, attachments: options });
}

function makeHandler(
  engineOptions: ChatAttachmentOptions<Ctx> = { principal: (ctx) => ctx.user },
  handlerOptions: Partial<Omit<CreateChatAttachmentsHandlerOptions<Ctx>, "engine" | "authorize">> = {},
): ChatAttachmentsHandler {
  return createChatAttachmentsHandler<Ctx>({
    engine: makeEngine(engineOptions),
    authorize: () => ALICE,
    ...handlerOptions,
  });
}

interface UploadOptions {
  headers?: Record<string, string>;
  body?: BodyInit;
  url?: string;
  stream?: boolean;
}

function uploadRequest(
  bytes: Uint8Array,
  mimeType: string,
  name: string,
  options: UploadOptions = {},
): Request {
  const init = {
    method: "POST",
    headers: {
      "content-type": mimeType,
      "x-pelen-filename": encodeURIComponent(name),
      ...options.headers,
    },
    body: (options.body ?? bytes) as BodyInit,
    ...(options.stream === true ? { duplex: "half" } : {}),
  } as RequestInit & { duplex?: "half" };
  return new Request(options.url ?? COLLECTION, init);
}

const get = (path: string, headers: Record<string, string> = {}): Request =>
  new Request(`${ORIGIN}${path}`, { headers });

const head = (path: string, headers: Record<string, string> = {}): Request =>
  new Request(`${ORIGIN}${path}`, { method: "HEAD", headers });

const remove = (path: string, headers: Record<string, string> = {}): Request =>
  new Request(`${ORIGIN}${path}`, { method: "DELETE", headers });

const errorOf = async (res: Response): Promise<ErrorEnvelope["error"]> =>
  ((await res.json()) as ErrorEnvelope).error;

async function uploadFixture(
  handler: ChatAttachmentsHandler,
  fixture = validAttachmentFixture("image/png"),
  name?: string,
): Promise<ChatAttachmentRef> {
  const res = await handler(uploadRequest(fixture.bytes, fixture.mimeType, name ?? fixture.name));
  expect(res.status).toBe(201);
  return (await res.json()) as ChatAttachmentRef;
}

function multiUserHandler(shared = countingStore()): {
  handler: ChatAttachmentsHandler;
  counts: StoreCounts;
} {
  const handler = createChatAttachmentsHandler<Ctx>({
    engine: makeEngine({ principal: (ctx) => ctx.user, store: shared.store }),
    authorize: (request) => ({ user: request.headers.get("x-user") ?? "alice" }),
  });
  return { handler, counts: shared.counts };
}

describe("createChatAttachmentsHandler construction", () => {
  it("requires an engine created with attachments enabled", () => {
    const engine = createChatEngine<Ctx>({ router: fakeRouter });
    expect(() => createChatAttachmentsHandler({ engine, authorize: () => ALICE })).toThrow(TypeError);
  });

  it("requires an authorize function", () => {
    const engine = makeEngine();
    expect(() =>
      createChatAttachmentsHandler({
        engine,
        authorize: undefined as unknown as (request: Request) => Ctx,
      }),
    ).toThrow(TypeError);
    expect(() =>
      createChatAttachmentsHandler({ engine } as unknown as CreateChatAttachmentsHandlerOptions<Ctx>),
    ).toThrow(TypeError);
  });

  it("rejects invalid allowedOrigins", () => {
    const engine = makeEngine();
    const invalid: unknown[] = [["https://*.example.com"], ["https://app.example.com/"], ["null"], [42], "https://app.example.com"];
    for (const allowedOrigins of invalid) {
      expect(
        () =>
          createChatAttachmentsHandler({
            engine,
            authorize: () => ALICE,
            allowedOrigins: allowedOrigins as readonly string[],
          }),
        JSON.stringify(allowedOrigins),
      ).toThrow(TypeError);
    }
  });

  it("rejects invalid and non-canonical basePath values", () => {
    const engine = makeEngine();
    const invalid = [
      "",
      "chat/attachments",
      "//chat/attachments",
      "/chat//attachments",
      "/chat/../attachments",
      "/chat?x=1",
      "/chat#fragment",
      "/chat attachments",
      "/café",
      "/café/attachments",
      "/a^b",
      "/a<b",
      '/a"b',
      "/a`b",
      "/a{b}",
    ];
    for (const basePath of invalid) {
      expect(
        () => createChatAttachmentsHandler({ engine, authorize: () => ALICE, basePath }),
        `handler:${basePath}`,
      ).toThrow(TypeError);
      expect(
        () => makeEngine({ principal: (ctx) => ctx.user, basePath }),
        `engine:${basePath}`,
      ).toThrow(TypeError);
    }
  });

  it("serves a canonical percent-encoded non-ASCII basePath consistently", async () => {
    const { store } = countingStore();
    const handler = createChatAttachmentsHandler<Ctx>({
      engine: makeEngine({ principal: (ctx) => ctx.user, store, basePath: "/caf%C3%A9/" }),
      authorize: () => ALICE,
      basePath: "/caf%C3%A9",
    });
    const png = validAttachmentFixture("image/png");

    const res = await handler(
      uploadRequest(png.bytes, png.mimeType, png.name, { url: `${ORIGIN}/café` }),
    );
    expect(res.status).toBe(201);
    const ref = (await res.json()) as ChatAttachmentRef;
    expect(ref.url).toBe(`/caf%C3%A9/${ref.id}`);
    expect(res.headers.get("location")).toBe(`/caf%C3%A9/${ref.id}`);

    expect((await handler(get(`/caf%C3%A9/${ref.id}`))).status).toBe(200);
    expect((await handler(get(`/café/${ref.id}`))).status).toBe(200);
    expect((await handler(head(`/caf%C3%A9/${ref.id}`))).status).toBe(200);
    expect((await handler(remove(`/caf%C3%A9/${ref.id}`))).status).toBe(204);
  });

  it("rejects a basePath that disagrees with the engine's configured attachment basePath", () => {
    const engine = makeEngine();
    expect(() =>
      createChatAttachmentsHandler({ engine, authorize: () => ALICE, basePath: "/v1/chat/attachments" }),
    ).toThrow(TypeError);
  });

  it("serves a matching custom basePath and keeps canonical URLs in sync", async () => {
    const { store } = countingStore();
    const handler = createChatAttachmentsHandler<Ctx>({
      engine: makeEngine({ principal: (ctx) => ctx.user, store, basePath: "/files/att" }),
      authorize: () => ALICE,
      basePath: "/files/att",
    });
    const png = validAttachmentFixture("image/png");
    const res = await handler(
      uploadRequest(png.bytes, png.mimeType, png.name, { url: `${ORIGIN}/files/att` }),
    );
    expect(res.status).toBe(201);
    const ref = (await res.json()) as ChatAttachmentRef;
    expect(ref.url).toBe(`/files/att/${ref.id}`);
    expect((await handler(get(`/files/att/${ref.id}`))).status).toBe(200);
  });
});

describe("route and method matching", () => {
  it("returns 404 not_found for unknown paths", async () => {
    const handler = makeHandler();
    for (const path of ["/api/chat/other", `${BASE}/x/y`, "/api/chat"]) {
      const res = await handler(get(path));
      expect(res.status, path).toBe(404);
      expect((await errorOf(res)).code, path).toBe("not_found");
    }
  });

  it("returns 405 with Allow for a wrong method on the collection", async () => {
    const handler = makeHandler();
    const png = validAttachmentFixture("image/png");
    const requests = [
      get(BASE),
      head(BASE),
      remove(BASE),
      new Request(COLLECTION, { method: "PUT", body: png.bytes as unknown as BodyInit }),
    ];
    for (const request of requests) {
      const res = await handler(request);
      expect(res.status, request.method).toBe(405);
      expect((res.headers.get("allow") ?? "").toUpperCase(), request.method).toContain("POST");
    }
  });

  it("returns 405 with Allow for a wrong method on an item", async () => {
    const handler = makeHandler();
    for (const method of ["POST", "PUT"]) {
      const res = await handler(
        new Request(`${COLLECTION}/${MANAGED_ID}`, {
          method,
          headers: { "content-type": "image/png" },
          body: new Uint8Array([0x01]),
        }),
      );
      expect(res.status, method).toBe(405);
      const allow = (res.headers.get("allow") ?? "").toUpperCase();
      for (const expected of ["GET", "HEAD", "DELETE"]) {
        expect(allow, `${method} allow`).toContain(expected);
      }
    }
  });
});

describe("Origin Guard", () => {
  it("rejects a cross-origin upload before authorize and before reading the body", async () => {
    const { store, counts } = countingStore();
    const authorize = vi.fn(() => ALICE);
    const handler = createChatAttachmentsHandler<Ctx>({ engine: makeEngine({ principal: (ctx) => ctx.user, store }), authorize });
    const png = validAttachmentFixture("image/png");
    let pulls = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulls += 1;
          controller.enqueue(png.bytes);
        },
      },
      { highWaterMark: 0 },
    );

    const res = await handler(
      uploadRequest(png.bytes, png.mimeType, png.name, {
        headers: { origin: "https://evil.example" },
        body,
        stream: true,
      }),
    );

    expect(res.status).toBe(403);
    expect((await errorOf(res)).code).toBe("unauthorized");
    expect(authorize).not.toHaveBeenCalled();
    expect(counts.put).toBe(0);
    expect(pulls).toBe(0);
  });

  it("rejects Sec-Fetch-Site: cross-site on POST and DELETE", async () => {
    const { store, counts } = countingStore();
    const authorize = vi.fn(() => ALICE);
    const handler = createChatAttachmentsHandler<Ctx>({ engine: makeEngine({ principal: (ctx) => ctx.user, store }), authorize });
    const png = validAttachmentFixture("image/png");

    const upload = await handler(
      uploadRequest(png.bytes, png.mimeType, png.name, { headers: { "sec-fetch-site": "cross-site" } }),
    );
    expect(upload.status).toBe(403);
    expect((await errorOf(upload)).code).toBe("unauthorized");

    const deletion = await handler(remove(`${BASE}/${MANAGED_ID}`, { "sec-fetch-site": "cross-site" }));
    expect(deletion.status).toBe(403);
    expect((await errorOf(deletion)).code).toBe("unauthorized");

    expect(authorize).not.toHaveBeenCalled();
    expect(counts.put).toBe(0);
  });

  it("accepts a same-origin upload", async () => {
    const handler = makeHandler();
    const png = validAttachmentFixture("image/png");
    const res = await handler(
      uploadRequest(png.bytes, png.mimeType, png.name, { headers: { origin: ORIGIN } }),
    );
    expect(res.status).toBe(201);
  });

  it("accepts an explicitly allowed origin", async () => {
    const handler = makeHandler({ principal: (ctx) => ctx.user }, { allowedOrigins: ["http://localhost:5173"] });
    const png = validAttachmentFixture("image/png");
    const res = await handler(
      uploadRequest(png.bytes, png.mimeType, png.name, {
        headers: { origin: "http://localhost:5173" },
      }),
    );
    expect(res.status).toBe(201);
  });

  it("does not guard safe methods", async () => {
    const handler = makeHandler();
    const png = validAttachmentFixture("image/png");
    const ref = await uploadFixture(handler, png);
    const res = await handler(get(`${BASE}/${ref.id}`, { origin: "https://evil.example" }));
    expect(res.status).toBe(200);
  });
});

describe("authorize", () => {
  it("maps a null or undefined authorizer verdict to 401", async () => {
    for (const verdict of [null, undefined]) {
      const { store, counts } = countingStore();
      const handler = createChatAttachmentsHandler<Ctx>({
        engine: makeEngine({ principal: (ctx) => ctx.user, store }),
        authorize: () => verdict as unknown as Ctx | null,
      });
      const png = validAttachmentFixture("image/png");
      const res = await handler(uploadRequest(png.bytes, png.mimeType, png.name));
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toContain("no-store");
      expect((await errorOf(res)).code).toBe("unauthorized");
      expect(counts.put).toBe(0);
    }
  });

  it("forwards a Response returned by authorize with cache-control: no-store", async () => {
    const handler = createChatAttachmentsHandler<Ctx>({
      engine: makeEngine(),
      authorize: () =>
        new Response("forbidden", { status: 403, headers: { "content-type": "text/plain" } }),
    });
    const png = validAttachmentFixture("image/png");
    const res = await handler(uploadRequest(png.bytes, png.mimeType, png.name));
    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.text()).toBe("forbidden");
  });

  it("forwards a Response thrown by authorize with cache-control: no-store", async () => {
    const handler = createChatAttachmentsHandler<Ctx>({
      engine: makeEngine(),
      authorize: () => {
        throw new Response("expired token", { status: 419, headers: { "content-type": "text/plain" } });
      },
    });
    const png = validAttachmentFixture("image/png");
    const res = await handler(uploadRequest(png.bytes, png.mimeType, png.name));
    expect(res.status).toBe(419);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.text()).toBe("expired token");
  });

  it("reports an unexpected authorizer error as a sanitized 500 and swallows onError throws", async () => {
    const onError = vi.fn(() => {
      throw new Error("logger exploded");
    });
    const handler = createChatAttachmentsHandler<Ctx>({
      engine: makeEngine(),
      authorize: () => {
        throw new Error("session lookup exploded");
      },
      onError,
    });
    const png = validAttachmentFixture("image/png");
    const res = await handler(uploadRequest(png.bytes, png.mimeType, png.name));
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect((await errorOf(res)).code).toBe("internal");
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe("POST upload", () => {
  it.each([...VALID_ATTACHMENT_FIXTURES])("stores a valid $label upload with 201", async (fixture) => {
    const handler = makeHandler();
    const res = await handler(uploadRequest(fixture.bytes, fixture.mimeType, fixture.name));
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("private, no-store");

    const ref = (await res.json()) as ChatAttachmentRef;
    expect(ref.id).toMatch(/^att_[0-9a-f]{32}$/);
    expect(res.headers.get("location")).toBe(`${BASE}/${ref.id}`);
    expect(ref).toEqual({
      id: ref.id,
      name: fixture.name,
      mimeType: fixture.mimeType,
      size: fixture.bytes.byteLength,
      url: `${BASE}/${ref.id}`,
    });
  });

  it("rejects disallowed media types with 415", async () => {
    const { store, counts } = countingStore();
    const handler = makeHandler({ principal: (ctx) => ctx.user, store });
    const png = validAttachmentFixture("image/png");
    for (const mimeType of ["image/svg+xml", "text/html", "application/json", "multipart/form-data"]) {
      const res = await handler(uploadRequest(png.bytes, mimeType, png.name));
      expect(res.status, mimeType).toBe(415);
      expect((await errorOf(res)).code, mimeType).toBe("bad_request");
    }
    expect(counts.put).toBe(0);
  });

  it("rejects deceptive containers with 415", async () => {
    const { store, counts } = countingStore();
    const handler = makeHandler({ principal: (ctx) => ctx.user, store });
    for (const label of ["png-bytes-declared-as-jpeg", "html-declared-as-png"]) {
      const fixture = INVALID_ATTACHMENT_FIXTURES.find((candidate) => candidate.label === label);
      expect(fixture, label).toBeDefined();
      if (fixture === undefined) continue;
      const res = await handler(uploadRequest(fixture.bytes, fixture.mimeType, fixture.name));
      expect(res.status, label).toBe(415);
      expect((await errorOf(res)).code, label).toBe("bad_request");
    }
    expect(counts.put).toBe(0);
  });

  it("rejects a non-identity Content-Encoding with 415", async () => {
    const { store, counts } = countingStore();
    const handler = makeHandler({ principal: (ctx) => ctx.user, store });
    const png = validAttachmentFixture("image/png");
    const res = await handler(
      uploadRequest(png.bytes, png.mimeType, png.name, { headers: { "content-encoding": "gzip" } }),
    );
    expect(res.status).toBe(415);
    expect((await errorOf(res)).code).toBe("bad_request");
    expect(counts.put).toBe(0);
  });

  it("rejects missing, malformed, oversized and traversal filenames with 400", async () => {
    const { store, counts } = countingStore();
    const handler = makeHandler({ principal: (ctx) => ctx.user, store });
    const png = validAttachmentFixture("image/png");
    const cases: Array<readonly [string, string | null]> = [
      ["missing", null],
      ["empty", ""],
      ["malformed", "%ZZ"],
      ["traversal-parent", encodeURIComponent("../a.png")],
      ["traversal-nested", encodeURIComponent("a/b.png")],
      ["single-dot", "."],
      ["double-dot", ".."],
      ["control-char", encodeURIComponent("a\u0000b.png")],
      ["decoded-too-long", "a".repeat(256)],
      ["encoded-too-long", encodeURIComponent("\u00e9".repeat(200))],
    ];

    for (const [label, filename] of cases) {
      const headers: Record<string, string> = { "content-type": png.mimeType };
      if (filename !== null) headers["x-pelen-filename"] = filename;
      const res = await handler(
        new Request(COLLECTION, {
          method: "POST",
          headers,
          body: png.bytes as unknown as BodyInit,
        }),
      );
      expect(res.status, label).toBe(400);
      expect((await errorOf(res)).code, label).toBe("bad_request");
    }
    expect(counts.put).toBe(0);
  });

  it("rejects a zero-byte body with 400", async () => {
    const { store, counts } = countingStore();
    const handler = makeHandler({ principal: (ctx) => ctx.user, store, limits: { maxFileBytes: 64 } });
    const res = await handler(uploadRequest(new Uint8Array(0), "image/png", "empty.png"));
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe("bad_request");
    expect(counts.put).toBe(0);
  });

  it("rejects invalid, negative, excessive or mismatched Content-Length with 413", async () => {
    const { store, counts } = countingStore();
    const handler = makeHandler({ principal: (ctx) => ctx.user, store, limits: { maxFileBytes: 64 } });
    const png = validAttachmentFixture("image/png");
    const cases: Array<readonly [string, string]> = [
      ["invalid", "abc"],
      ["negative", "-1"],
      ["excessive", "65"],
      ["mismatch", "10"],
    ];
    for (const [label, value] of cases) {
      const res = await handler(
        uploadRequest(png.bytes, png.mimeType, png.name, { headers: { "content-length": value } }),
      );
      expect(res.status, label).toBe(413);
      expect((await errorOf(res)).code, label).toBe("bad_request");
    }
    expect(counts.put).toBe(0);
  });

  it("rejects a streamed body over maxFileBytes with 413, zero writes and reader cancellation", async () => {
    const { store, counts } = countingStore();
    const handler = makeHandler({ principal: (ctx) => ctx.user, store, limits: { maxFileBytes: 64 } });
    let pulls = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulls += 1;
          controller.enqueue(new Uint8Array(32).fill(0x89));
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );

    const res = await handler(
      uploadRequest(new Uint8Array(0), "image/png", "big.png", { body, stream: true }),
    );
    expect(res.status).toBe(413);
    expect((await errorOf(res)).code).toBe("bad_request");
    expect(pulls).toBeGreaterThan(0);
    expect(counts.put).toBe(0);
    await vi.waitFor(() => expect(cancelled).toBe(true));
  });

  it("maps ChatAttachmentCapacityError to a retryable 503", async () => {
    const inner = memoryAttachmentStore();
    const store: ChatAttachmentStore = {
      async put() {
        throw new ChatAttachmentCapacityError("store is full");
      },
      stat: (principal, id, signal) => inner.stat(principal, id, signal),
      read: (principal, id, signal) => inner.read(principal, id, signal),
      delete: (principal, id, signal) => inner.delete(principal, id, signal),
    };
    const handler = makeHandler({ principal: (ctx) => ctx.user, store });
    const png = validAttachmentFixture("image/png");
    const res = await handler(uploadRequest(png.bytes, png.mimeType, png.name));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: {
        code: "unavailable",
        message: "Attachment storage is temporarily full. Please try again later.",
        retryable: true,
      },
    });
  });

  it("reports an unexpected store failure as a sanitized 500", async () => {
    const onError = vi.fn(() => {
      throw new Error("logger exploded");
    });
    const inner = memoryAttachmentStore();
    const store: ChatAttachmentStore = {
      async put() {
        throw new Error("disk on fire");
      },
      stat: (principal, id, signal) => inner.stat(principal, id, signal),
      read: (principal, id, signal) => inner.read(principal, id, signal),
      delete: (principal, id, signal) => inner.delete(principal, id, signal),
    };
    const handler = makeHandler({ principal: (ctx) => ctx.user, store }, { onError });
    const png = validAttachmentFixture("image/png");
    const res = await handler(uploadRequest(png.bytes, png.mimeType, png.name));
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect((await errorOf(res)).code).toBe("internal");
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

describe("GET and HEAD", () => {
  it("returns the exact bytes and every security header on GET and HEAD", async () => {
    const handler = makeHandler();
    const png = validAttachmentFixture("image/png");
    const ref = await uploadFixture(handler, png);
    const size = png.bytes.byteLength;

    for (const method of ["GET", "HEAD"] as const) {
      const res = await handler(new Request(`${ORIGIN}${BASE}/${ref.id}`, { method }));
      expect(res.status, method).toBe(200);
      expect(res.headers.get("content-type"), method).toBe("image/png");
      expect(res.headers.get("content-length"), method).toBe(String(size));
      expect(res.headers.get("x-content-type-options"), method).toBe("nosniff");
      expect(res.headers.get("cache-control"), method).toBe("private, no-store");
      expect(res.headers.get("content-security-policy"), method).toBe("default-src 'none'; sandbox");
      expect(res.headers.get("cross-origin-resource-policy"), method).toBe("same-origin");
      expect(res.headers.get("accept-ranges"), method).toBe("bytes");
      expect(res.headers.get("content-disposition"), method).toMatch(
        /^attachment; filename="attachment\.[a-z0-9]+"; filename\*=UTF-8''/,
      );

      if (method === "GET") {
        expect(new Uint8Array(await res.arrayBuffer())).toEqual(png.bytes);
      } else {
        expect(await res.text()).toBe("");
      }
    }
  });

  it("performs no read() on HEAD", async () => {
    const { store, counts } = countingStore();
    const handler = makeHandler({ principal: (ctx) => ctx.user, store });
    const png = validAttachmentFixture("image/png");
    const ref = await uploadFixture(handler, png);
    const readsAfterUpload = counts.read;

    const res = await handler(head(`${BASE}/${ref.id}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe(String(png.bytes.byteLength));
    expect(await res.text()).toBe("");
    expect(counts.read).toBe(readsAfterUpload);
  });

  it("RFC 5987-encodes the stored filename in Content-Disposition", async () => {
    const handler = makeHandler();
    const png = validAttachmentFixture("image/png");
    const ref = await uploadFixture(handler, png, "caf\u00e9.png");
    const res = await handler(get(`${BASE}/${ref.id}`));
    const disposition = res.headers.get("content-disposition") ?? "";
    const encoded = /filename\*=UTF-8''(.+)$/.exec(disposition)?.[1];
    expect(encoded).toBeDefined();
    expect(decodeURIComponent(encoded!)).toBe("caf\u00e9.png");
  });

  it("returns an identical 404 for missing, malformed and foreign assets", async () => {
    const { handler } = multiUserHandler();
    const png = validAttachmentFixture("image/png");
    const ref = await uploadFixture(handler, png);

    const probes: Array<readonly [string, Request]> = [
      ["missing", get(`${BASE}/${MANAGED_ID}`)],
      ["malformed", get(`${BASE}/not-an-id`)],
      ["traversal", get(`${BASE}/..%2f..%2fetc%2fpasswd`)],
      ["foreign", get(`${BASE}/${ref.id}`, { "x-user": "bob" })],
    ];
    for (const [label, request] of probes) {
      const res = await handler(request);
      expect(res.status, label).toBe(404);
      expect(await res.json(), label).toEqual(UNAVAILABLE_BODY);
    }

    for (const [label, request] of [
      ["missing-head", head(`${BASE}/${MANAGED_ID}`)],
      ["foreign-head", head(`${BASE}/${ref.id}`, { "x-user": "bob" })],
    ] as Array<readonly [string, Request]>) {
      const res = await handler(request);
      expect(res.status, label).toBe(404);
      expect(await res.text(), label).toBe("");
    }

    for (const [label, request] of [
      ["missing-delete", remove(`${BASE}/${MANAGED_ID}`)],
      ["malformed-delete", remove(`${BASE}/not-an-id`)],
    ] as Array<readonly [string, Request]>) {
      const res = await handler(request);
      expect(res.status, label).toBe(404);
      expect(await res.json(), label).toEqual(UNAVAILABLE_BODY);
    }
  });
});

describe("single Range requests", () => {
  async function setup(): Promise<{
    handler: ChatAttachmentsHandler;
    bytes: Uint8Array;
    id: string;
    size: number;
  }> {
    const handler = makeHandler();
    const fixture = validAttachmentFixture("image/png");
    const ref = await uploadFixture(handler, fixture);
    return { handler, bytes: fixture.bytes, id: ref.id, size: fixture.bytes.byteLength };
  }

  it("serves a closed range", async () => {
    const { handler, bytes, id, size } = await setup();
    const res = await handler(get(`${BASE}/${id}`, { range: "bytes=0-3" }));
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 0-3/${size}`);
    expect(res.headers.get("content-length")).toBe("4");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes.slice(0, 4));
  });

  it("serves an open-ended range", async () => {
    const { handler, bytes, id, size } = await setup();
    const res = await handler(get(`${BASE}/${id}`, { range: "bytes=4-" }));
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 4-${size - 1}/${size}`);
    expect(res.headers.get("content-length")).toBe(String(size - 4));
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes.slice(4));
  });

  it("serves a suffix range", async () => {
    const { handler, bytes, id, size } = await setup();
    const res = await handler(get(`${BASE}/${id}`, { range: "bytes=-4" }));
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes ${size - 4}-${size - 1}/${size}`);
    expect(res.headers.get("content-length")).toBe("4");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes.slice(size - 4));
  });

  it("clamps a range whose end exceeds the attachment size", async () => {
    const { handler, bytes, id, size } = await setup();
    const res = await handler(get(`${BASE}/${id}`, { range: "bytes=4-9999" }));
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 4-${size - 1}/${size}`);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes.slice(4));
  });

  it("rejects multiple, reversed, malformed and unsatisfiable ranges with 416", async () => {
    const { handler, id, size } = await setup();
    for (const range of ["bytes=0-1, 2-3", "bytes=5-2", "items=0-3", "bytes=-0", "bytes=999-"]) {
      const res = await handler(get(`${BASE}/${id}`, { range }));
      expect(res.status, range).toBe(416);
      expect(res.headers.get("content-range"), range).toBe(`bytes */${size}`);
      expect((await errorOf(res)).code, range).toBe("bad_request");
    }
  });

  it("ignores Range on HEAD", async () => {
    const { handler, id, size } = await setup();
    const res = await handler(head(`${BASE}/${id}`, { range: "bytes=0-3" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-length")).toBe(String(size));
    expect(await res.text()).toBe("");
  });
});

describe("DELETE", () => {
  it("returns 204 and makes the asset unavailable", async () => {
    const handler = makeHandler();
    const ref = await uploadFixture(handler);
    const res = await handler(remove(`${BASE}/${ref.id}`));
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");

    const after = await handler(get(`${BASE}/${ref.id}`));
    expect(after.status).toBe(404);
    expect(await after.json()).toEqual(UNAVAILABLE_BODY);
  });

  it("does not remove another principal's asset", async () => {
    const { handler } = multiUserHandler();
    const ref = await uploadFixture(handler);
    const foreign = await handler(remove(`${BASE}/${ref.id}`, { "x-user": "bob" }));
    expect(foreign.status).toBe(404);
    expect(await foreign.json()).toEqual(UNAVAILABLE_BODY);
    expect((await handler(get(`${BASE}/${ref.id}`))).status).toBe(200);
  });
});

describe("download streaming", () => {
  const meta = {
    id: `att_${"a".repeat(32)}`,
    name: "photo.png",
    mimeType: "image/png",
    size: 45,
    createdAt: 1,
  };

  function staticStore(overrides: Partial<ChatAttachmentStore>): ChatAttachmentStore {
    const inner = memoryAttachmentStore();
    return {
      put: (principal, input, signal) => inner.put(principal, input, signal),
      stat: async () => meta,
      read: (principal, id, signal) => inner.read(principal, id, signal),
      delete: (principal, id, signal) => inner.delete(principal, id, signal),
      ...overrides,
    };
  }

  it("cancels the store reader when the response body is cancelled", async () => {
    const png = validAttachmentFixture("image/png");
    let cancelled = 0;
    const store = staticStore({
      read: async () =>
        new ReadableStream<Uint8Array>(
          {
            pull(controller) {
              controller.enqueue(png.bytes.slice(0, 8));
            },
            cancel() {
              cancelled += 1;
            },
          },
          { highWaterMark: 0 },
        ),
    });
    const handler = makeHandler({ principal: (ctx) => ctx.user, store }, { onError: () => undefined });
    const res = await handler(get(`${BASE}/${meta.id}`));
    expect(res.status).toBe(200);

    const reader = res.body!.getReader();
    await reader.read();
    await reader.cancel();
    await vi.waitFor(() => expect(cancelled).toBe(1));
  });

  it("reports an unexpected read failure as a sanitized 500", async () => {
    const onError = vi.fn(() => {
      throw new Error("logger exploded");
    });
    const store = staticStore({
      read: async () => {
        throw new Error("stream exploded");
      },
    });
    const handler = makeHandler({ principal: (ctx) => ctx.user, store }, { onError });
    const res = await handler(get(`${BASE}/${meta.id}`));
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect((await errorOf(res)).code).toBe("internal");
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("cancels the upstream reader immediately after the requested range end byte", async () => {
    const png = validAttachmentFixture("image/png");
    let pulls = 0;
    let cancelled = 0;
    const store = staticStore({
      read: async () =>
        new ReadableStream<Uint8Array>(
          {
            pull(controller) {
              pulls += 1;
              controller.enqueue(png.bytes.slice(0, 8));
            },
            cancel() {
              cancelled += 1;
            },
          },
          { highWaterMark: 0 },
        ),
    });
    const handler = makeHandler({ principal: (ctx) => ctx.user, store });
    const res = await handler(get(`${BASE}/${meta.id}`, { range: "bytes=0-3" }));
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe(`bytes 0-3/${meta.size}`);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png.bytes.slice(0, 4));
    expect(pulls).toBe(1);
    expect(cancelled).toBe(1);
  });

  it("cancels the upstream reader when the request signal aborts mid-stream", async () => {
    const png = validAttachmentFixture("image/png");
    let cancelled = 0;
    const store = staticStore({
      read: async () =>
        new ReadableStream<Uint8Array>(
          {
            pull(controller) {
              controller.enqueue(png.bytes.slice(0, 8));
            },
            cancel() {
              cancelled += 1;
            },
          },
          { highWaterMark: 0 },
        ),
    });
    const controller = new AbortController();
    const handler = makeHandler({ principal: (ctx) => ctx.user, store });
    const res = await handler(
      new Request(`${ORIGIN}${BASE}/${meta.id}`, { signal: controller.signal }),
    );
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    await reader.read();
    controller.abort();
    await vi.waitFor(() => expect(cancelled).toBe(1));
  });

  it("rejects declared Content-Length: 0 with 400 and non-safe-integer ranges with 416", async () => {
    const handler = makeHandler();
    const png = validAttachmentFixture("image/png");
    const zeroLen = await handler(
      uploadRequest(new Uint8Array(0), png.mimeType, "empty.png", {
        headers: { "content-length": "0" },
      }),
    );
    expect(zeroLen.status).toBe(400);
    expect((await errorOf(zeroLen)).code).toBe("bad_request");

    const ref = await uploadFixture(handler, png);
    for (const range of ["bytes=999999999999999999999-", "bytes=-999999999999999999999"]) {
      const res = await handler(get(`${BASE}/${ref.id}`, { range }));
      expect(res.status, range).toBe(416);
      expect(res.headers.get("content-range"), range).toBe(`bytes */${png.bytes.byteLength}`);
    }
  });
});
