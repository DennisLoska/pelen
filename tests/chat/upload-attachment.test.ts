/**
 * Behavioural suite for the isomorphic Chat Attachment client helpers.
 *
 * Exercises `uploadChatAttachment` and `deleteChatAttachment` from `@pelen/kit/chat` with injected
 * `fetch` doubles: collection URL derivation, request shape, client-side pre-validation, strict
 * `201` response validation, error-envelope mapping, non-JSON error safety and native abort
 * propagation.
 */

import { describe, expect, it, vi } from "vitest";

import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  ChatAttachmentUploadError,
  DEFAULT_ATTACHMENT_ACCEPT,
  chatEndpoints,
  deleteChatAttachment,
  uploadChatAttachment,
  type ChatAttachmentRef,
  type DeleteChatAttachmentOptions,
  type UploadChatAttachmentOptions,
} from "../../src/chat/index.js";

const MANAGED_ID = `att_${"a".repeat(32)}`;
const OTHER_MANAGED_ID = `att_${"b".repeat(32)}`;
const COLLECTION = "/api/chat/attachments";

const makeFile = (
  name = "photo.png",
  type = "image/png",
  body: BlobPart[] = ["abc"],
): File => new File(body, name, { type });

const jsonResponse = (body: unknown, status = 201): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const managedRef = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: MANAGED_ID,
  name: "photo.png",
  mimeType: "image/png",
  size: 3,
  url: `${COLLECTION}/${MANAGED_ID}`,
  ...overrides,
});

const headersOf = (init: RequestInit | undefined): Headers => new Headers(init?.headers);

/**
 * Captures both a synchronous throw and an asynchronous rejection so the helpers may validate
 * eagerly or lazily.
 */
const capture = async (run: () => Promise<unknown>): Promise<unknown> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the call to reject, but it resolved.");
};

const expectUploadError = (error: unknown): ChatAttachmentUploadError => {
  expect(error).toBeInstanceOf(ChatAttachmentUploadError);
  return error as ChatAttachmentUploadError;
};

describe("attachment client exports", () => {
  it("exposes the frozen MIME allowlist and the matching accept attribute", () => {
    expect(ALLOWED_ATTACHMENT_MIME_TYPES).toHaveLength(10);
    expect(Object.isFrozen(ALLOWED_ATTACHMENT_MIME_TYPES)).toBe(true);
    expect([...ALLOWED_ATTACHMENT_MIME_TYPES]).toEqual(
      expect.arrayContaining(["image/png", "audio/webm", "video/mp4"]),
    );
    expect(DEFAULT_ATTACHMENT_ACCEPT).toBe(ALLOWED_ATTACHMENT_MIME_TYPES.join(","));
  });

  it("exposes both helpers and the upload error class", () => {
    expect(typeof uploadChatAttachment).toBe("function");
    expect(typeof deleteChatAttachment).toBe("function");
    expect(typeof ChatAttachmentUploadError).toBe("function");
  });
});

describe("uploadChatAttachment request shape", () => {
  it("posts to the default chat attachment collection", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => jsonResponse(managedRef()));

    await uploadChatAttachment(makeFile(), { fetch });

    expect(fetch.mock.calls[0]![0]).toBe(COLLECTION);
    expect(fetch.mock.calls[0]![0]).toBe(chatEndpoints().attachments);
    expect(fetch.mock.calls[0]![1]?.method).toBe("POST");
  });

  it("derives the collection URL from apiBase and lets an explicit url win", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const collection = String(input).replace(/\/+$/, "");
      return jsonResponse(managedRef({ url: `${collection}/${MANAGED_ID}` }));
    });

    await uploadChatAttachment(makeFile(), { apiBase: "/v1/", fetch });
    await uploadChatAttachment(makeFile(), { apiBase: "/v1", url: "/custom/upload/", fetch });

    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      "/v1/chat/attachments",
      "/custom/upload",
    ]);
  });

  it.each([
    { label: "a query in url", options: { url: "/api/chat/attachments?x=1" } },
    { label: "a fragment in url", options: { url: "/api/chat/attachments#frag" } },
    { label: "a query in apiBase", options: { apiBase: "/api?x=1" } },
    { label: "a fragment in apiBase", options: { apiBase: "/api#frag" } },
  ] satisfies Array<{ label: string; options: UploadChatAttachmentOptions }>)(
    "rejects $label with TypeError before calling fetch",
    async ({ options }) => {
      const fetch = vi.fn<typeof globalThis.fetch>(async () => jsonResponse(managedRef()));

      const error = await capture(() => uploadChatAttachment(makeFile(), { ...options, fetch }));

      expect(error).toBeInstanceOf(TypeError);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("sends the raw File with a normalized Content-Type and encoded filename", async () => {
    const file = makeFile("héllo wörld.png", "audio/webm;codecs=opus");
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      jsonResponse(managedRef({ name: file.name, mimeType: "audio/webm" })),
    );

    await uploadChatAttachment(file, {
      fetch,
      headers: {
        "content-type": "text/plain",
        "x-pelen-filename": "spoofed.png",
        "x-app": "demo",
      },
      credentials: "include",
    });

    const init = fetch.mock.calls[0]![1];
    const headers = headersOf(init);
    expect(init?.body).toBe(file);
    expect(headers.get("content-type")).toBe("audio/webm");
    expect(headers.get("x-pelen-filename")).toBe(encodeURIComponent(file.name));
    expect(headers.get("x-app")).toBe("demo");
    expect(init?.credentials).toBe("include");
  });

  it("defaults credentials to same-origin and forwards the caller signal", async () => {
    const controller = new AbortController();
    const fetch = vi.fn<typeof globalThis.fetch>(async () => jsonResponse(managedRef()));

    await uploadChatAttachment(makeFile(), { fetch, signal: controller.signal });

    const init = fetch.mock.calls[0]![1];
    expect(init?.credentials).toBe("same-origin");
    expect(init?.signal).toBe(controller.signal);
  });
});

describe("uploadChatAttachment client-side validation", () => {
  it.each([
    { label: "an empty file", build: () => makeFile("empty.png", "image/png", []) },
    { label: "an SVG file", build: () => makeFile("vector.svg", "image/svg+xml") },
    { label: "a plain text file", build: () => makeFile("notes.txt", "text/plain") },
    { label: "a file without a MIME type", build: () => makeFile("blob.bin", "") },
    { label: "a traversal filename", build: () => makeFile("../x.png") },
    { label: "a filename with a path separator", build: () => makeFile("a/b.png") },
    {
      label: "a filename above 255 UTF-8 bytes",
      build: () => makeFile(`${"é".repeat(128)}.png`),
    },
  ])("rejects $label before calling fetch", async ({ build }) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => jsonResponse(managedRef()));

    const error = expectUploadError(
      await capture(() => uploadChatAttachment(build(), { fetch })),
    );

    expect(error.status).toBe(0);
    expect(error.code).toBe("bad_request");
    expect(error.retryable).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("uploadChatAttachment response handling", () => {
  it("returns a clean managed ChatAttachmentRef and strips unknown server fields", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      jsonResponse({ ...managedRef(), extra: "junk", storagePath: "/tmp/private" }),
    );

    const ref: ChatAttachmentRef = await uploadChatAttachment(makeFile(), { fetch });

    expect(ref).toEqual({
      id: MANAGED_ID,
      name: "photo.png",
      mimeType: "image/png",
      size: 3,
      url: `${COLLECTION}/${MANAGED_ID}`,
    });
  });

  it("accepts a root-relative canonical url for an absolute collection url", async () => {
    const absolute = "https://api.example.com/v1/chat/attachments";
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      jsonResponse(managedRef({ url: `/v1/chat/attachments/${MANAGED_ID}` })),
    );

    const ref = await uploadChatAttachment(makeFile(), { url: absolute, fetch });

    expect(ref.url).toBe(`/v1/chat/attachments/${MANAGED_ID}`);
    expect(fetch.mock.calls[0]![0]).toBe(absolute);
  });

  it("accepts a same-origin absolute canonical url", async () => {
    const absolute = "https://api.example.com/v1/chat/attachments";
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      jsonResponse(managedRef({ url: `${absolute}/${MANAGED_ID}` })),
    );

    const ref = await uploadChatAttachment(makeFile(), { url: absolute, fetch });

    expect(ref.url).toBe(`${absolute}/${MANAGED_ID}`);
  });

  it.each([
    { label: "a non-managed id", overrides: { id: "client-1" } },
    { label: "a mismatched name", overrides: { name: "other.png" } },
    { label: "a mismatched MIME type", overrides: { mimeType: "image/jpeg" } },
    { label: "a mismatched size", overrides: { size: 4 } },
    { label: "a fractional size", overrides: { size: 1.5 } },
    { label: "a negative size", overrides: { size: -1 } },
    { label: "a missing url", overrides: { url: undefined } },
    { label: "a blob url", overrides: { url: "blob:https://app.example/1234" } },
    { label: "a data url", overrides: { url: "data:image/png;base64,AAAA" } },
    {
      label: "a foreign origin url",
      overrides: { url: `https://evil.example${COLLECTION}/${MANAGED_ID}` },
    },
    { label: "a wrong path url", overrides: { url: `/api/other/${MANAGED_ID}` } },
    { label: "a wrong id url", overrides: { url: `${COLLECTION}/${OTHER_MANAGED_ID}` } },
  ] satisfies Array<{ label: string; overrides: Record<string, unknown> }>)(
    "rejects a 201 response with $label",
    async ({ overrides }) => {
      const fetch = vi.fn<typeof globalThis.fetch>(async () =>
        jsonResponse({ ...managedRef(), ...overrides }),
      );

      const error = expectUploadError(
        await capture(() => uploadChatAttachment(makeFile(), { fetch })),
      );

      expect(error.retryable).toBe(false);
    },
  );

  it.each([
    {
      label: "malformed JSON",
      build: () =>
        new Response("{not json", {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
    },
    { label: "an empty body", build: () => new Response(null, { status: 201 }) },
    {
      label: "a JSON array",
      build: () =>
        new Response("[]", { status: 201, headers: { "content-type": "application/json" } }),
    },
  ] satisfies Array<{ label: string; build: () => Response }>)(
    "rejects a 201 response with $label",
    async ({ build }) => {
      const fetch = vi.fn<typeof globalThis.fetch>(async () => build());

      const error = expectUploadError(
        await capture(() => uploadChatAttachment(makeFile(), { fetch })),
      );

      expect(error.retryable).toBe(false);
    },
  );

  it.each([
    { status: 413, code: "too_large", message: "The file is too large.", retryable: false },
    {
      status: 415,
      code: "unsupported_media_type",
      message: "That file type is not supported.",
      retryable: false,
    },
    {
      status: 401,
      code: "unauthorized",
      message: "Sign in to upload attachments.",
      retryable: false,
    },
    {
      status: 503,
      code: "unavailable",
      message: "Attachment storage is temporarily unavailable.",
      retryable: true,
    },
  ])("maps a $status $code error envelope", async (envelope) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      jsonResponse(
        {
          error: {
            code: envelope.code,
            message: envelope.message,
            retryable: envelope.retryable,
          },
        },
        envelope.status,
      ),
    );

    const error = expectUploadError(
      await capture(() => uploadChatAttachment(makeFile(), { fetch })),
    );

    expect(error.status).toBe(envelope.status);
    expect(error.code).toBe(envelope.code);
    expect(error.message).toBe(envelope.message);
    expect(error.retryable).toBe(envelope.retryable);
  });

  it("never leaks a non-JSON error body into the error message", async () => {
    const marker = "internal-proxy-detail";
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      new Response(`<html><body>${marker}</body></html>`, {
        status: 502,
        headers: { "content-type": "text/html" },
      }),
    );

    const error = expectUploadError(
      await capture(() => uploadChatAttachment(makeFile(), { fetch })),
    );

    expect(error.message.length).toBeGreaterThan(0);
    expect(error.message).not.toContain(marker);
  });

  it("maps a network rejection to a retryable ChatAttachmentUploadError", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError("fetch failed");
    });

    const error = expectUploadError(
      await capture(() => uploadChatAttachment(makeFile(), { fetch })),
    );

    expect(error.status).toBe(0);
    expect(["network_error", "unavailable"]).toContain(error.code);
    expect(error.retryable).toBe(true);
  });

  it("propagates a native AbortError without converting it", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    });

    const error = await capture(() =>
      uploadChatAttachment(makeFile(), { fetch, signal: new AbortController().signal }),
    );

    expect(error).not.toBeInstanceOf(ChatAttachmentUploadError);
    expect((error as Error).name).toBe("AbortError");
  });

  it("propagates a rejection raised while the signal is aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new TypeError("fetch failed");
    });

    const error = await capture(() =>
      uploadChatAttachment(makeFile(), { fetch, signal: controller.signal }),
    );

    expect(error).not.toBeInstanceOf(ChatAttachmentUploadError);
  });

  it("propagates abort natively when aborted mid-body while reading the 201 response", async () => {
    const controller = new AbortController();
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(streamController) {
        streamController.enqueue(new TextEncoder().encode('{"id":'));
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(body, {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
    );

    const pending = capture(() =>
      uploadChatAttachment(makeFile(), { fetch, signal: controller.signal }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();

    const error = await pending;
    expect(cancelled).toBe(true);
    expect(error).not.toBeInstanceOf(ChatAttachmentUploadError);
    expect((error as Error).name).toBe("AbortError");
  });
});

describe("deleteChatAttachment", () => {
  it.each([
    { label: "a traversal id", id: "../x" },
    { label: "a non-managed id", id: "att_bad" },
    { label: "an empty id", id: "" },
    { label: "an id with a path separator", id: `${MANAGED_ID}/extra` },
  ])("rejects $label before calling fetch", async ({ id }) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 }));

    const error = await capture(() => deleteChatAttachment(id, { fetch }));

    expect(error instanceof TypeError || error instanceof ChatAttachmentUploadError).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    { label: "a query in url", options: { url: "/api/chat/attachments?x=1" } },
    { label: "a fragment in apiBase", options: { apiBase: "/api#frag" } },
  ] satisfies Array<{ label: string; options: DeleteChatAttachmentOptions }>)(
    "rejects $label with TypeError before calling fetch",
    async ({ options }) => {
      const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 }));

      const error = await capture(() => deleteChatAttachment(MANAGED_ID, { ...options, fetch }));

      expect(error).toBeInstanceOf(TypeError);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("sends DELETE to the collection member and resolves undefined on 204", async () => {
    const controller = new AbortController();
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 }));

    const result = await deleteChatAttachment(MANAGED_ID, {
      fetch,
      headers: { authorization: "Bearer token" },
      signal: controller.signal,
    });

    expect(result).toBeUndefined();
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`${COLLECTION}/${MANAGED_ID}`);
    expect(init?.method).toBe("DELETE");
    expect(init?.credentials).toBe("same-origin");
    expect(init?.signal).toBe(controller.signal);
    expect(headersOf(init).get("authorization")).toBe("Bearer token");
  });

  it("treats a 200 response as success", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 200 }));

    await expect(deleteChatAttachment(MANAGED_ID, { fetch })).resolves.toBeUndefined();
  });

  it("derives the collection from apiBase and lets an explicit url win", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 }));

    await deleteChatAttachment(MANAGED_ID, { apiBase: "/v1/", fetch });
    await deleteChatAttachment(MANAGED_ID, { apiBase: "/v1", url: "/custom/attachments/", fetch });

    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      `/v1/chat/attachments/${MANAGED_ID}`,
      `/custom/attachments/${MANAGED_ID}`,
    ]);
  });

  it("maps an error envelope into ChatAttachmentUploadError", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      jsonResponse(
        {
          error: {
            code: "not_found",
            message: "This attachment is unavailable.",
            retryable: false,
          },
        },
        404,
      ),
    );

    const error = expectUploadError(
      await capture(() => deleteChatAttachment(MANAGED_ID, { fetch })),
    );

    expect(error.status).toBe(404);
    expect(error.code).toBe("not_found");
    expect(error.message).toBe("This attachment is unavailable.");
    expect(error.retryable).toBe(false);
  });

  it("never leaks a non-JSON error body into the error message", async () => {
    const marker = "internal-proxy-detail";
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      new Response(marker, { status: 500, headers: { "content-type": "text/plain" } }),
    );

    const error = expectUploadError(
      await capture(() => deleteChatAttachment(MANAGED_ID, { fetch })),
    );

    expect(error.message).not.toContain(marker);
  });

  it("propagates a native AbortError without converting it", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    });

    const error = await capture(() =>
      deleteChatAttachment(MANAGED_ID, { fetch, signal: new AbortController().signal }),
    );

    expect(error).not.toBeInstanceOf(ChatAttachmentUploadError);
    expect((error as Error).name).toBe("AbortError");
  });

  it("propagates abort natively when aborted mid-body while reading an error response", async () => {
    const controller = new AbortController();
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(streamController) {
        streamController.enqueue(new TextEncoder().encode('{"error":'));
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(body, {
          status: 503,
          headers: { "content-type": "application/json" },
        }),
    );

    const pending = capture(() =>
      deleteChatAttachment(MANAGED_ID, { fetch, signal: controller.signal }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();

    const error = await pending;
    expect(cancelled).toBe(true);
    expect(error).not.toBeInstanceOf(ChatAttachmentUploadError);
    expect((error as Error).name).toBe("AbortError");
  });
});
