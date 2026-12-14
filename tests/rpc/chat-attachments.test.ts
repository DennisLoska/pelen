/**
 * Reference-only RPC integration for managed Chat Attachments.
 *
 * Two halves:
 * 1. Canonical Zod schemas (`ChatAttachmentRefSchema`, `ChatRequestSchema`,
 *    `StoredChatMessageSchema`) accept only non-negative integer byte sizes, so a
 *    fractional size is rejected before it reaches an engine.
 * 2. One Chat Engine with a memory Attachment Store serves both the binary Fetch
 *    upload route and the tRPC chat router: uploaded references travel over tRPC as
 *    metadata only and are hydrated into multimodal `ContentPart`s inside the engine.
 */

import { TRPCError } from "@trpc/server";
import { describe, expect, it } from "vitest";

import type { ContentPart } from "../../src/ai/types.js";
import type { ChatAttachmentRef, ChatEvent, ChatRequest } from "../../src/chat/protocol.js";
import { encodeAttachmentBase64 } from "../../src/chat/server/attachment-bytes.js";
import {
  createChatAttachmentsHandler,
  createChatEngine,
  memoryAttachmentStore,
  memorySessionStore,
  type ChatAttachmentsHandler,
  type ChatSessionStore,
} from "../../src/chat/server/index.js";
import type { RouterStreamAdapter, RouterStreamInput } from "../../src/chat/server/router-adapter.js";
import {
  ChatAttachmentRefSchema,
  ChatRequestSchema,
  StoredChatMessageSchema,
  createPelenClient,
  trpcChatTransport,
} from "../../src/rpc/index.js";
import {
  createChatTrpcRouter,
  createPelenFetchHandler,
  createPelenRouter,
} from "../../src/rpc/server/index.js";
import { validAttachmentFixture, type AttachmentFixture } from "../chat/server/attachment-fixtures.js";
import { fakeRouter } from "../chat/server/fakes.js";

interface UserCtx {
  userId: string;
}

const alice: UserCtx = { userId: "alice" };
const bob: UserCtx = { userId: "bob" };

const ORIGIN = "http://app.local";
const ATTACHMENTS_PATH = "/api/chat/attachments";
const UNAVAILABLE_MESSAGE = "This attachment is unavailable. It may have been removed or expired.";
const INVALID_MESSAGE = "Invalid chat attachment.";
const MANAGED_ID = `att_${"a".repeat(32)}`;

// ---------------------------------------------------------------------------
// Schema fixtures
// ---------------------------------------------------------------------------

function refWithSize(size: number): ChatAttachmentRef {
  return { id: MANAGED_ID, name: "photo.png", mimeType: "image/png", size };
}

function requestWithSize(size: number): unknown {
  return { message: { content: "hi", attachments: [refWithSize(size)] } };
}

function storedWithSize(size: number): unknown {
  return { id: "m-1", role: "user", content: "hi", createdAt: 1, attachments: [refWithSize(size)] };
}

function refs(count: number): ChatAttachmentRef[] {
  return Array.from({ length: count }, (_value, index) => ({
    id: `att_${String(index).padStart(32, "0")}`,
    name: `file-${index}.png`,
    mimeType: "image/png",
    size: index,
  }));
}

// ---------------------------------------------------------------------------
// Engine / transport fixtures
// ---------------------------------------------------------------------------

function imagePart(fixture: AttachmentFixture): ContentPart {
  return {
    type: "image",
    mediaType: fixture.mimeType,
    source: { type: "base64", data: encodeAttachmentBase64(fixture.bytes) },
  };
}

function filePart(fixture: AttachmentFixture): ContentPart {
  return {
    type: "file",
    mediaType: fixture.mimeType,
    filename: fixture.name,
    source: { type: "base64", data: encodeAttachmentBase64(fixture.bytes) },
  };
}

async function collect(
  iterable: AsyncIterable<ChatEvent> | Promise<AsyncIterable<ChatEvent>>,
): Promise<ChatEvent[]> {
  const events: ChatEvent[] = [];
  for await (const event of await iterable) {
    events.push(event);
  }
  return events;
}

async function rejection(outcome: Promise<unknown>): Promise<unknown> {
  try {
    await outcome;
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to reject");
}

function uploadRequest(fixture: AttachmentFixture, userId = "alice"): Request {
  const init = {
    method: "POST",
    headers: {
      "content-type": fixture.mimeType,
      "x-pelen-filename": encodeURIComponent(fixture.name),
      "x-user": userId,
    },
    body: fixture.bytes as unknown as BodyInit,
  } as RequestInit;
  return new Request(`${ORIGIN}${ATTACHMENTS_PATH}`, init);
}

async function upload(
  handler: ChatAttachmentsHandler,
  fixture: AttachmentFixture,
): Promise<ChatAttachmentRef> {
  const response = await handler(uploadRequest(fixture));
  expect(response.status).toBe(201);
  return (await response.json()) as ChatAttachmentRef;
}

function createHarness() {
  const sessions: ChatSessionStore<UserCtx> = memorySessionStore<UserCtx>({
    principal: (ctx) => ctx.userId,
  });
  const calls: RouterStreamInput[] = [];
  const streamAdapter: RouterStreamAdapter = async (input) => {
    calls.push(input);
    if (input.signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    input.onText("ok");
    return { text: "ok", reasoning: "", toolCalls: [], finish: "stop" };
  };

  const engine = createChatEngine<UserCtx>({
    router: fakeRouter,
    store: sessions,
    streamAdapter,
    attachments: {
      principal: (ctx) => ctx.userId,
      store: memoryAttachmentStore(),
    },
  });

  const chatRouter = createChatTrpcRouter<UserCtx>({ engine });
  const appRouter = createPelenRouter({ chat: chatRouter });
  const fetchHandler = createPelenFetchHandler({
    router: appRouter,
    endpoint: "/api/trpc",
    createContext: ({ req }): UserCtx => ({ userId: req.headers.get("x-user") ?? "alice" }),
  });
  const createClientFor = (userId?: string) =>
    createPelenClient<typeof appRouter>({
      url: `${ORIGIN}/api/trpc`,
      ...(userId !== undefined ? { headers: { "x-user": userId } } : {}),
      fetch: async (input, init) => fetchHandler(new Request(input, init)),
    });
  const client = createClientFor();
  const attachmentHandler = createChatAttachmentsHandler<UserCtx>({
    engine,
    authorize: (request) => ({ userId: request.headers.get("x-user") ?? "alice" }),
  });

  return { engine, sessions, calls, chatRouter, client, createClientFor, attachmentHandler };
}

function sessionIdOf(events: readonly ChatEvent[]): string {
  const session = events.find(
    (event): event is Extract<ChatEvent, { type: "session" }> => event.type === "session",
  );
  expect(session).toBeDefined();
  return session!.sessionId;
}

// ---------------------------------------------------------------------------
// 1. Canonical schema validation
// ---------------------------------------------------------------------------

describe("Chat Attachment Reference schemas accept only non-negative integer sizes", () => {
  it("accepts size 0 and positive integer byte sizes", () => {
    for (const size of [0, 45, 10_485_760]) {
      expect(ChatAttachmentRefSchema.safeParse(refWithSize(size)).success).toBe(true);
      expect(ChatRequestSchema.safeParse(requestWithSize(size)).success).toBe(true);
      expect(StoredChatMessageSchema.safeParse(storedWithSize(size)).success).toBe(true);
    }
  });

  it("rejects a negative size", () => {
    expect(ChatAttachmentRefSchema.safeParse(refWithSize(-1)).success).toBe(false);
    expect(ChatRequestSchema.safeParse(requestWithSize(-1)).success).toBe(false);
    expect(StoredChatMessageSchema.safeParse(storedWithSize(-1)).success).toBe(false);
  });

  it("rejects a fractional size", () => {
    expect(ChatAttachmentRefSchema.safeParse(refWithSize(12.5)).success).toBe(false);
    expect(ChatRequestSchema.safeParse(requestWithSize(12.5)).success).toBe(false);
    expect(StoredChatMessageSchema.safeParse(storedWithSize(12.5)).success).toBe(false);
  });

  it("rejects non-finite sizes", () => {
    for (const size of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN]) {
      expect(ChatAttachmentRefSchema.safeParse(refWithSize(size)).success).toBe(false);
      expect(ChatRequestSchema.safeParse(requestWithSize(size)).success).toBe(false);
      expect(StoredChatMessageSchema.safeParse(storedWithSize(size)).success).toBe(false);
    }
  });

  it("keeps the structural ceiling at 32 attachments per message", () => {
    expect(
      ChatRequestSchema.safeParse({ message: { content: "hi", attachments: refs(32) } }).success,
    ).toBe(true);
    expect(
      ChatRequestSchema.safeParse({ message: { content: "hi", attachments: refs(33) } }).success,
    ).toBe(false);
    expect(
      StoredChatMessageSchema.safeParse({
        id: "m-1",
        role: "user",
        content: "hi",
        createdAt: 1,
        attachments: refs(32),
      }).success,
    ).toBe(true);
    expect(
      StoredChatMessageSchema.safeParse({
        id: "m-1",
        role: "user",
        content: "hi",
        createdAt: 1,
        attachments: refs(33),
      }).success,
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. Shared-engine tRPC integration
// ---------------------------------------------------------------------------

describe("tRPC chat procedures share the engine attachment service", () => {
  it("hydrates uploaded references into multimodal adapter parts and stores canonical refs only", async () => {
    const harness = createHarness();
    const png = validAttachmentFixture("image/png");
    const wav = validAttachmentFixture("audio/wav");
    const pngRef = await upload(harness.attachmentHandler, png);
    const wavRef = await upload(harness.attachmentHandler, wav);

    expect(pngRef.url).toBe(`${ATTACHMENTS_PATH}/${pngRef.id}`);
    expect(Object.keys(pngRef).sort()).toEqual(["id", "mimeType", "name", "size", "url"]);
    expect(pngRef).toMatchObject({ name: png.name, mimeType: png.mimeType, size: png.bytes.byteLength });

    const request: ChatRequest = {
      message: { content: "describe these", attachments: [pngRef, wavRef] },
    };
    const events = await collect(
      trpcChatTransport(harness.client)(request, new AbortController().signal),
    );
    expect(events.at(-1)).toMatchObject({ type: "done" });
    const sessionId = sessionIdOf(events);

    const step = harness.calls.at(-1)!;
    const parts = step.attachmentParts;
    expect(parts).toBeDefined();
    expect(parts!.size).toBe(2);
    expect(parts!.get(pngRef.id)).toEqual(imagePart(png));
    expect(parts!.get(wavRef.id)).toEqual(filePart(wav));

    const userRows = step.messages.filter((message) => message.role === "user");
    expect(userRows.at(-1)?.attachments).toEqual([pngRef, wavRef]);

    const loaded = await harness.client.chat.getSession.query({ id: sessionId });
    expect(loaded).not.toBeNull();
    const storedUserMessage = loaded!.messages.find((message) => message.role === "user");
    expect(storedUserMessage?.attachments).toEqual([pngRef, wavRef]);

    const storedRows = await harness.sessions.load(alice, sessionId);
    expect(storedRows!.find((row) => row.role === "user")?.attachments).toEqual([pngRef, wavRef]);

    const pngBase64 = encodeAttachmentBase64(png.bytes);
    const wavBase64 = encodeAttachmentBase64(wav.bytes);
    for (const payload of [
      JSON.stringify(request),
      JSON.stringify(events),
      JSON.stringify(loaded),
      JSON.stringify(storedRows),
    ]) {
      expect(payload).not.toContain(pngBase64);
      expect(payload).not.toContain(wavBase64);
      expect(payload).not.toContain("base64");
    }
  });

  it("rehydrates the same parts for a follow-up turn and a regenerate request", async () => {
    const harness = createHarness();
    const png = validAttachmentFixture("image/png");
    const pngRef = await upload(harness.attachmentHandler, png);

    const first = await collect(
      trpcChatTransport(harness.client)(
        { message: { content: "first", attachments: [pngRef] } },
        new AbortController().signal,
      ),
    );
    const sessionId = sessionIdOf(first);
    expect(harness.calls.at(-1)!.attachmentParts!.get(pngRef.id)).toEqual(imagePart(png));

    const followUp = await collect(
      trpcChatTransport(harness.client)(
        { sessionId, message: { content: "second" } },
        new AbortController().signal,
      ),
    );
    expect(followUp.at(-1)).toMatchObject({ type: "done" });
    expect(harness.calls.at(-1)!.attachmentParts!.get(pngRef.id)).toEqual(imagePart(png));

    const regenerated = await collect(
      trpcChatTransport(harness.client)(
        { sessionId, message: { content: "" }, regenerate: true },
        new AbortController().signal,
      ),
    );
    expect(regenerated.at(-1)).toMatchObject({ type: "done" });
    expect(harness.calls.at(-1)!.attachmentParts!.get(pngRef.id)).toEqual(imagePart(png));

    const loaded = await harness.client.chat.getSession.query({ id: sessionId });
    const storedUserMessage = loaded!.messages.find((message) => message.role === "user");
    expect(storedUserMessage?.attachments).toEqual([pngRef]);
    expect(JSON.stringify(loaded)).not.toContain(encodeAttachmentBase64(png.bytes));
  });

  it("rejects a reference owned by another principal without leaking it", async () => {
    const harness = createHarness();
    const png = validAttachmentFixture("image/png");
    const pngRef = await upload(harness.attachmentHandler, png);

    const bobCaller = harness.chatRouter.createCaller(bob);
    const error = await rejection(
      collect(bobCaller.send({ message: { content: "steal", attachments: [pngRef] } })),
    );

    expect(error).toBeInstanceOf(TRPCError);
    const trpcError = error as TRPCError;
    expect(trpcError.code).toBe("NOT_FOUND");
    expect(trpcError.message).toBe(UNAVAILABLE_MESSAGE);
    expect(harness.calls).toHaveLength(0);
    expect(await bobCaller.listSessions()).toEqual([]);
  });

  it("rejects forged attachment metadata with a safe BAD_REQUEST", async () => {
    const harness = createHarness();
    const png = validAttachmentFixture("image/png");
    const pngRef = await upload(harness.attachmentHandler, png);
    const aliceCaller = harness.chatRouter.createCaller(alice);

    const forged: ChatAttachmentRef[] = [
      { ...pngRef, name: "evil.png" },
      { ...pngRef, size: pngRef.size + 1 },
    ];

    for (const candidate of forged) {
      const error = await rejection(
        collect(aliceCaller.send({ message: { content: "forged", attachments: [candidate] } })),
      );
      expect(error).toBeInstanceOf(TRPCError);
      const trpcError = error as TRPCError;
      expect(trpcError.code).toBe("BAD_REQUEST");
      expect(trpcError.message).toBe(INVALID_MESSAGE);
    }

    expect(harness.calls).toHaveLength(0);
  });

  it("rejects missing and removed attachments with a safe NOT_FOUND", async () => {
    const harness = createHarness();
    const aliceCaller = harness.chatRouter.createCaller(alice);

    const ghostRef: ChatAttachmentRef = {
      id: `att_${"0".repeat(32)}`,
      name: "gone.png",
      mimeType: "image/png",
      size: 10,
    };
    const missing = await rejection(
      collect(aliceCaller.send({ message: { content: "ghost", attachments: [ghostRef] } })),
    );
    expect(missing).toBeInstanceOf(TRPCError);
    expect((missing as TRPCError).code).toBe("NOT_FOUND");
    expect((missing as TRPCError).message).toBe(UNAVAILABLE_MESSAGE);

    const png = validAttachmentFixture("image/png");
    const pngRef = await upload(harness.attachmentHandler, png);
    const removed = await harness.attachmentHandler(
      new Request(`${ORIGIN}${pngRef.url}`, { method: "DELETE", headers: { "x-user": "alice" } }),
    );
    expect(removed.status).toBe(204);

    const afterDelete = await rejection(
      collect(aliceCaller.send({ message: { content: "removed", attachments: [pngRef] } })),
    );
    expect(afterDelete).toBeInstanceOf(TRPCError);
    expect((afterDelete as TRPCError).code).toBe("NOT_FOUND");
    expect((afterDelete as TRPCError).message).toBe(UNAVAILABLE_MESSAGE);

    expect(harness.calls).toHaveLength(0);
  });

  it("distinguishes attachment-unavailable NOT_FOUND from missing session in trpcChatTransport", async () => {
    const harness = createHarness();
    const aliceTransport = trpcChatTransport(harness.client);
    const bobTransport = trpcChatTransport(harness.createClientFor("bob"));

    const ghostRef: ChatAttachmentRef = {
      id: `att_${"0".repeat(32)}`,
      name: "gone.png",
      mimeType: "image/png",
      size: 10,
    };
    const missingAttachmentEvents = await collect(
      aliceTransport(
        { message: { content: "ghost", attachments: [ghostRef] } },
        new AbortController().signal,
      ),
    );
    expect(missingAttachmentEvents).toEqual([
      {
        type: "error",
        code: "bad_request",
        message: UNAVAILABLE_MESSAGE,
        retryable: false,
      },
    ]);

    const png = validAttachmentFixture("image/png");
    const pngRef = await upload(harness.attachmentHandler, png);

    const foreignAttachmentEvents = await collect(
      bobTransport(
        { message: { content: "steal", attachments: [pngRef] } },
        new AbortController().signal,
      ),
    );
    expect(foreignAttachmentEvents).toEqual([
      {
        type: "error",
        code: "bad_request",
        message: UNAVAILABLE_MESSAGE,
        retryable: false,
      },
    ]);

    const removed = await harness.attachmentHandler(
      new Request(`${ORIGIN}${pngRef.url}`, { method: "DELETE", headers: { "x-user": "alice" } }),
    );
    expect(removed.status).toBe(204);

    const deletedAttachmentEvents = await collect(
      aliceTransport(
        { message: { content: "removed", attachments: [pngRef] } },
        new AbortController().signal,
      ),
    );
    expect(deletedAttachmentEvents).toEqual([
      {
        type: "error",
        code: "bad_request",
        message: UNAVAILABLE_MESSAGE,
        retryable: false,
      },
    ]);

    const missingSessionEvents = await collect(
      aliceTransport(
        { sessionId: "missing-session", message: { content: "hello" } },
        new AbortController().signal,
      ),
    );
    expect(missingSessionEvents).toEqual([
      {
        type: "error",
        code: "bad_request",
        message: "Chat session not found.",
        retryable: false,
      },
    ]);

    expect(harness.calls).toHaveLength(0);
  });

  it("maps unknown NOT_FOUND server messages to session not found without echoing them", async () => {
    const customChatRouter = createChatTrpcRouter<UserCtx>({
      engine: {
        ...createHarness().engine,
        streamTurn(): AsyncGenerator<ChatEvent, void, void> {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "internal-secret-path:/var/private/blob",
          });
        },
      },
    });
    const appRouter = createPelenRouter({ chat: customChatRouter });
    const fetchHandler = createPelenFetchHandler({
      router: appRouter,
      endpoint: "/api/trpc",
      createContext: (): UserCtx => alice,
    });
    const client = createPelenClient<typeof appRouter>({
      url: `${ORIGIN}/api/trpc`,
      fetch: async (input, init) => fetchHandler(new Request(input, init)),
    });

    const events = await collect(
      trpcChatTransport(client)({ message: { content: "hi" } }, new AbortController().signal),
    );
    expect(events).toEqual([
      {
        type: "error",
        code: "bad_request",
        message: "Chat session not found.",
        retryable: false,
      },
    ]);
  });
});
