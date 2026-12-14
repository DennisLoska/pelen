/**
 * Pelen Server integration for Chat Attachments: `chatFeature` mounts the binary attachment routes
 * in router mode and engine mode, keeps them independent of the sessions routes, and keeps
 * `POST /chat` JSON-only.
 */

import { describe, expect, it, vi } from "vitest";
import type { ChatAttachmentRef } from "../../src/chat/protocol.js";
import { ATTACHMENT_UNAVAILABLE_MESSAGE } from "../../src/chat/server/attachments.js";
import { createChatEngine } from "../../src/chat/server/chat-engine.js";
import { memoryAttachmentStore } from "../../src/chat/server/stores/memory-attachments.js";
import { chatFeature, createPelenServer } from "../../src/server/index.js";
import { validAttachmentFixture } from "../chat/server/attachment-fixtures.js";
import { chatHeaders, offlineRouter, url } from "./helpers.js";

const png = validAttachmentFixture("image/png");

interface ErrorEnvelope {
  error: { code: string; message: string; retryable: boolean };
}

interface UploadOptions {
  headers?: Record<string, string>;
  body?: BodyInit;
  fixture?: typeof png;
  stream?: boolean;
}

function upload(path: string, options: UploadOptions = {}): Request {
  const fixture = options.fixture ?? png;
  const init = {
    method: "POST",
    headers: {
      "content-type": fixture.mimeType,
      "x-pelen-filename": encodeURIComponent(fixture.name),
      ...options.headers,
    },
    body: (options.body ?? fixture.bytes) as BodyInit,
    ...(options.stream === true ? { duplex: "half" } : {}),
  } as RequestInit & { duplex?: "half" };
  return new Request(url(path), init);
}

const chatWith = (
  path: string,
  ref: ChatAttachmentRef,
  headers: Record<string, string> = {},
): Request =>
  new Request(url(path), {
    method: "POST",
    headers: { ...chatHeaders, ...headers },
    body: JSON.stringify({ message: { content: "", attachments: [ref] } }),
  });

const refOf = async (res: Response): Promise<ChatAttachmentRef> => (await res.json()) as ChatAttachmentRef;

const errorOf = async (res: Response): Promise<ErrorEnvelope["error"]> =>
  ((await res.json()) as ErrorEnvelope).error;

describe("chatFeature attachments (router mode)", () => {
  it("mounts attachment routes under a custom basePath and derives canonical URLs", async () => {
    const store = memoryAttachmentStore();
    const server = createPelenServer({
      basePath: "/v1",
      router: offlineRouter(),
      chat: chatFeature<undefined>({ attachments: { principal: () => "local", store } }),
    });

    const created = await server(upload("/v1/chat/attachments"));
    expect(created.status).toBe(201);
    expect(created.headers.get("cache-control")).toBe("private, no-store");
    const ref = await refOf(created);
    expect(ref.url).toBe(`/v1/chat/attachments/${ref.id}`);
    expect(created.headers.get("location")).toBe(ref.url);

    const fetched = await server(new Request(url(ref.url!)));
    expect(fetched.status).toBe(200);
    expect(new Uint8Array(await fetched.arrayBuffer())).toEqual(png.bytes);

    const chat = await server(chatWith("/v1/chat", ref));
    expect(chat.status).toBe(200);
    expect(await chat.text()).toContain('"type":"done"');
  });

  it("mounts attachment routes even when sessions are disabled", async () => {
    const store = memoryAttachmentStore();
    const server = createPelenServer({
      router: offlineRouter(),
      chat: chatFeature<undefined>({
        sessions: false,
        attachments: { principal: () => "local", store },
      }),
    });

    const created = await server(upload("/api/chat/attachments"));
    expect(created.status).toBe(201);
    const ref = await refOf(created);
    expect((await server(new Request(url(ref.url!)))).status).toBe(200);
    expect((await server(new Request(url("/api/chat/sessions")))).status).toBe(404);
  });

  it("fails fast in router mode when explicit attachments.basePath disagrees with mounted path", () => {
    expect(() =>
      createPelenServer({
        basePath: "/v1",
        router: offlineRouter(),
        chat: chatFeature<undefined>({
          attachments: {
            principal: () => "local",
            store: memoryAttachmentStore(),
            basePath: "/other/attachments",
          },
        }),
      }),
    ).toThrow(TypeError);
  });
});

describe("chatFeature attachments (engine mode)", () => {
  it("mounts attachment routes from the engine's resolved controls", async () => {
    const store = memoryAttachmentStore();
    const engine = createChatEngine({
      router: offlineRouter(),
      attachments: { principal: () => "local", store },
    });
    const server = createPelenServer({ router: offlineRouter(), chat: chatFeature({ engine }) });

    const created = await server(upload("/api/chat/attachments"));
    expect(created.status).toBe(201);
    const ref = await refOf(created);
    expect(ref.url).toBe(`/api/chat/attachments/${ref.id}`);
    expect((await server(chatWith("/api/chat", ref))).status).toBe(200);
  });

  it("fails fast when the engine's attachment basePath disagrees with the mounted path", () => {
    const engine = createChatEngine({
      router: offlineRouter(),
      attachments: {
        principal: () => "local",
        store: memoryAttachmentStore(),
        basePath: "/files/att",
      },
    });
    expect(() => createPelenServer({ basePath: "/v1", chat: chatFeature({ engine }) })).toThrow(TypeError);
    expect(() => createPelenServer({ basePath: "/api", chat: chatFeature({ engine }) })).toThrow(TypeError);
  });

  it("accepts an engine whose attachment basePath matches the mounted path", async () => {
    const engine = createChatEngine({
      router: offlineRouter(),
      attachments: {
        principal: () => "local",
        store: memoryAttachmentStore(),
        basePath: "/v1/chat/attachments",
      },
    });
    const server = createPelenServer({ basePath: "/v1", chat: chatFeature({ engine }) });
    expect((await server(upload("/v1/chat/attachments"))).status).toBe(201);
  });

  it("does not mount attachment routes when the engine has no attachments", async () => {
    const engine = createChatEngine({ router: offlineRouter() });
    const server = createPelenServer({ router: offlineRouter(), chat: chatFeature({ engine }) });
    expect((await server(upload("/api/chat/attachments"))).status).toBe(404);
  });
});

describe("open single-principal server", () => {
  it("round-trips upload, fetch, chat and delete without authorize", async () => {
    const store = memoryAttachmentStore();
    const server = createPelenServer({
      router: offlineRouter(),
      chat: chatFeature<undefined>({ attachments: { principal: () => "local-demo", store } }),
    });

    const created = await server(upload("/api/chat/attachments"));
    expect(created.status).toBe(201);
    const ref = await refOf(created);

    expect((await server(new Request(url(ref.url!)))).status).toBe(200);
    expect((await server(chatWith("/api/chat", ref))).status).toBe(200);

    const removed = await server(new Request(url(ref.url!), { method: "DELETE" }));
    expect(removed.status).toBe(204);
    expect((await server(new Request(url(ref.url!)))).status).toBe(404);
  });
});

describe("authenticated multi-principal server", () => {
  function build() {
    const store = memoryAttachmentStore();
    const authorize = vi.fn((request: Request) => request.headers.get("x-user") ?? null);
    const server = createPelenServer<string>({
      authorize,
      router: offlineRouter(),
      chat: chatFeature<string>({ attachments: { principal: (ctx) => ctx, store } }),
    });
    return { server, authorize };
  }

  it("authorizes exactly once per request and isolates principals", async () => {
    const { server, authorize } = build();

    authorize.mockClear();
    const created = await server(upload("/api/chat/attachments", { headers: { "x-user": "alice" } }));
    expect(created.status).toBe(201);
    expect(authorize).toHaveBeenCalledTimes(1);
    const ref = await refOf(created);

    authorize.mockClear();
    const owned = await server(new Request(url(ref.url!), { headers: { "x-user": "alice" } }));
    expect(owned.status).toBe(200);
    expect(authorize).toHaveBeenCalledTimes(1);

    const foreignGet = await server(new Request(url(ref.url!), { headers: { "x-user": "bob" } }));
    expect(foreignGet.status).toBe(404);
    expect(await foreignGet.json()).toEqual({
      error: {
        code: "not_found",
        message: ATTACHMENT_UNAVAILABLE_MESSAGE,
        retryable: false,
      },
    });

    const foreignDelete = await server(
      new Request(url(ref.url!), { method: "DELETE", headers: { "x-user": "bob" } }),
    );
    expect(foreignDelete.status).toBe(404);
    expect((await server(new Request(url(ref.url!), { headers: { "x-user": "alice" } }))).status).toBe(200);

    const foreignChat = await server(chatWith("/api/chat", ref, { "x-user": "bob" }));
    expect(foreignChat.status).toBe(404);
    expect((await errorOf(foreignChat)).message).toBe(ATTACHMENT_UNAVAILABLE_MESSAGE);

    const ownChat = await server(chatWith("/api/chat", ref, { "x-user": "alice" }));
    expect(ownChat.status).toBe(200);
    await ownChat.text();
  });

  it("rejects cross-origin writes before authorize", async () => {
    const { server, authorize } = build();
    authorize.mockClear();
    const res = await server(
      upload("/api/chat/attachments", {
        headers: { origin: "https://evil.example", "x-user": "alice" },
      }),
    );
    expect(res.status).toBe(403);
    expect((await errorOf(res)).code).toBe("unauthorized");
    expect(authorize).not.toHaveBeenCalled();
  });

  it("requires authentication for attachment routes", async () => {
    const { server } = build();
    const res = await server(upload("/api/chat/attachments"));
    expect(res.status).toBe(401);
    expect((await errorOf(res)).code).toBe("unauthorized");
  });
});

describe("mounted route gates", () => {
  function build() {
    const store = memoryAttachmentStore();
    const authorize = vi.fn((request: Request) => request.headers.get("x-user") ?? null);
    const server = createPelenServer<string>({
      authorize,
      router: offlineRouter(),
      chat: chatFeature<string>({
        attachments: {
          principal: (ctx) => ctx,
          store,
          limits: { maxFileBytes: 64, allowedMimeTypes: ["image/png"] },
        },
      }),
    });
    return { server };
  }

  it("enforces the resolved MIME allowlist on uploads", async () => {
    const { server } = build();

    const allowed = await server(upload("/api/chat/attachments", { headers: { "x-user": "alice" } }));
    expect(allowed.status).toBe(201);

    const jpeg = await server(
      upload("/api/chat/attachments", {
        headers: { "x-user": "alice" },
        fixture: validAttachmentFixture("image/jpeg"),
      }),
    );
    expect(jpeg.status).toBe(415);
    expect((await errorOf(jpeg)).code).toBe("bad_request");

    const html = await server(
      upload("/api/chat/attachments", {
        headers: { "x-user": "alice" },
        body: png.bytes as unknown as BodyInit,
        fixture: { ...png, mimeType: "text/html" },
      }),
    );
    expect(html.status).toBe(415);
  });

  it("enforces maxFileBytes as the declared and streamed upload cap", async () => {
    const { server } = build();

    const declared = await server(
      upload("/api/chat/attachments", {
        headers: { "x-user": "alice", "content-length": "65" },
      }),
    );
    expect(declared.status).toBe(413);

    const streamed = await server(
      upload("/api/chat/attachments", {
        headers: { "x-user": "alice" },
        body: new ReadableStream<Uint8Array>(
          {
            pull(controller) {
              controller.enqueue(new Uint8Array(40));
            },
          },
          { highWaterMark: 0 },
        ),
        stream: true,
      }),
    );
    expect(streamed.status).toBe(413);
    expect((await errorOf(streamed)).code).toBe("bad_request");
  });

  it("keeps POST /chat JSON-only with its 1 MiB cap and protocol header", async () => {
    const { server } = build();

    const plain = await server(
      new Request(url("/api/chat"), {
        method: "POST",
        headers: { "content-type": "text/plain", "x-user": "alice" },
        body: "hi",
      }),
    );
    expect(plain.status).toBe(415);
    expect(await plain.json()).toEqual({
      error: { code: "bad_request", message: "Content-Type must be application/json.", retryable: false },
    });

    const noProtocol = await server(
      new Request(url("/api/chat"), {
        method: "POST",
        headers: { "content-type": "application/json", "x-user": "alice" },
        body: JSON.stringify({ message: { content: "hi" } }),
      }),
    );
    expect(noProtocol.status).toBe(400);
    expect((await errorOf(noProtocol)).message).toBe("Unsupported chat protocol version.");

    const tooBig = await server(
      new Request(url("/api/chat"), {
        method: "POST",
        headers: { ...chatHeaders, "x-user": "alice", "content-length": "1000001" },
        body: JSON.stringify({ message: { content: "hi" } }),
      }),
    );
    expect(tooBig.status).toBe(413);

    const ok = await server(
      new Request(url("/api/chat"), {
        method: "POST",
        headers: { ...chatHeaders, "x-user": "alice" },
        body: JSON.stringify({ message: { content: "hi" } }),
      }),
    );
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain('"type":"done"');
  });
});
