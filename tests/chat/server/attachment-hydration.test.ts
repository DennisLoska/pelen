import { describe, expect, it } from "vitest";

import type { CompletionRequest, ContentPart, Message, Router, StreamEvent } from "../../../src/ai/types.js";
import { defineAgent } from "../../../src/ai/agents/define-agent.js";
import type { ChatAttachmentRef, ChatEvent, ChatRequest } from "../../../src/chat/protocol.js";
import { encodeAttachmentBase64 } from "../../../src/chat/server/attachment-bytes.js";
import {
  ChatEngineError,
  createChatEngine,
  createChatHandler,
  memoryAttachmentStore,
  memorySessionStore,
  type ChatAttachmentStore,
  type ChatSessionStore,
  type ChatEngine,
  type StoredChatAttachment,
  type StoredChatMessage,
} from "../../../src/chat/server/index.js";
import type { RouterStreamAdapter, RouterStreamInput } from "../../../src/chat/server/router-adapter.js";
import { fakeAdapter, fakeRouter, readSSE } from "./fakes.js";
import { validAttachmentFixture, type AttachmentFixture } from "./attachment-fixtures.js";

interface UserCtx {
  userId: string;
}

const alice: UserCtx = { userId: "alice" };
const bob: UserCtx = { userId: "bob" };

const UNAVAILABLE_MESSAGE = "This attachment is unavailable. It may have been removed or expired.";
const DEFAULT_BASE_PATH = "/api/chat/attachments";

function canonicalUrl(id: string): string {
  return `${DEFAULT_BASE_PATH}/${id}`;
}

function canonicalRef(stored: StoredChatAttachment): ChatAttachmentRef {
  return {
    id: stored.id,
    name: stored.name,
    mimeType: stored.mimeType,
    size: stored.size,
    url: canonicalUrl(stored.id),
  };
}

function missingRef(): ChatAttachmentRef {
  return {
    id: `att_${"0".repeat(32)}`,
    name: "gone.png",
    mimeType: "image/png",
    size: 1,
    url: canonicalUrl(`att_${"0".repeat(32)}`),
  };
}

function streamOf(...chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

async function seedAttachment(
  store: ChatAttachmentStore,
  principal: string,
  mimeType: string,
): Promise<{ fixture: AttachmentFixture; stored: StoredChatAttachment }> {
  const fixture = validAttachmentFixture(mimeType);
  const stored = await store.put(principal, {
    name: fixture.name,
    mimeType: fixture.mimeType,
    bytes: fixture.bytes,
  });
  return { fixture, stored };
}

async function seedSession(
  store: ChatSessionStore<UserCtx>,
  ctx: UserCtx,
  messages: readonly StoredChatMessage[],
): Promise<string> {
  const { id } = await store.create(ctx);
  if (messages.length > 0) {
    await store.append(ctx, id, messages);
  }
  return id;
}

// ---------------------------------------------------------------------------
// Instrumented Chat Attachment Store
// ---------------------------------------------------------------------------

interface AttachmentCounts {
  put: number;
  stat: number;
  read: number;
  delete: number;
}

type StatOverride = (
  inner: ChatAttachmentStore,
  principal: string,
  id: string,
  signal: AbortSignal | undefined,
) => Promise<StoredChatAttachment | null>;

type ReadOverride = (
  inner: ChatAttachmentStore,
  principal: string,
  id: string,
  signal: AbortSignal | undefined,
) => Promise<ReadableStream<Uint8Array> | null>;

interface OpenStreamState {
  open: number;
  max: number;
}

/**
 * Wraps a binary stream so the instrumented store can tell sequential hydration
 * (at most one open stream at a time) from an unbounded `Promise.all`.
 */
function trackOpenStream(
  stream: ReadableStream<Uint8Array>,
  state: OpenStreamState,
): ReadableStream<Uint8Array> {
  state.open += 1;
  state.max = Math.max(state.max, state.open);
  let released = false;
  const release = (): void => {
    if (!released) {
      released = true;
      state.open -= 1;
    }
  };
  const source = stream.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await source.read();
        if (done) {
          release();
          try {
            controller.close();
          } catch {
            // Already cancelled.
          }
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        release();
        try {
          controller.error(error);
        } catch {
          // Already cancelled.
        }
      }
    },
    async cancel(reason) {
      release();
      try {
        await source.cancel(reason);
      } catch {
        // Best-effort cancellation.
      }
    },
  });
}

function instrumentedAttachments(inner: ChatAttachmentStore = memoryAttachmentStore()): {
  store: ChatAttachmentStore;
  inner: ChatAttachmentStore;
  counts: AttachmentCounts;
  openStreams: OpenStreamState;
  setStatOverride(override: StatOverride | undefined): void;
  setReadOverride(override: ReadOverride | undefined): void;
  reset(): void;
} {
  const counts: AttachmentCounts = { put: 0, stat: 0, read: 0, delete: 0 };
  const openStreams: OpenStreamState = { open: 0, max: 0 };
  let statOverride: StatOverride | undefined;
  let readOverride: ReadOverride | undefined;

  const store: ChatAttachmentStore = {
    async put(principal, input, signal) {
      counts.put += 1;
      return inner.put(principal, input, signal);
    },
    async stat(principal, id, signal) {
      counts.stat += 1;
      return statOverride
        ? statOverride(inner, principal, id, signal)
        : inner.stat(principal, id, signal);
    },
    async read(principal, id, signal) {
      counts.read += 1;
      const stream = readOverride
        ? await readOverride(inner, principal, id, signal)
        : await inner.read(principal, id, signal);
      return stream === null ? null : trackOpenStream(stream, openStreams);
    },
    async delete(principal, id, signal) {
      counts.delete += 1;
      return inner.delete(principal, id, signal);
    },
  };

  return {
    store,
    inner,
    counts,
    openStreams,
    setStatOverride(override) {
      statOverride = override;
    },
    setReadOverride(override) {
      readOverride = override;
    },
    reset() {
      counts.put = 0;
      counts.stat = 0;
      counts.read = 0;
      counts.delete = 0;
      openStreams.open = 0;
      openStreams.max = 0;
    },
  };
}

// ---------------------------------------------------------------------------
// Instrumented Chat Session Store
// ---------------------------------------------------------------------------

interface SessionCounts {
  create: number;
  load: number;
  append: number;
  truncate: number;
  list: number;
  delete: number;
}

function instrumentedSessions(inner: ChatSessionStore<UserCtx> = memorySessionStore<UserCtx>({
  principal: (ctx) => ctx.userId,
})): {
  store: ChatSessionStore<UserCtx>;
  inner: ChatSessionStore<UserCtx>;
  counts: SessionCounts;
  reset(): void;
} {
  const counts: SessionCounts = { create: 0, load: 0, append: 0, truncate: 0, list: 0, delete: 0 };
  const principal = inner.principal;

  const store: ChatSessionStore<UserCtx> = {
    ...(principal !== undefined ? { principal: principal.bind(inner) } : {}),
    async create(ctx, init) {
      counts.create += 1;
      return inner.create(ctx, init);
    },
    async load(ctx, id) {
      counts.load += 1;
      return inner.load(ctx, id);
    },
    async append(ctx, id, messages) {
      counts.append += 1;
      return inner.append(ctx, id, messages);
    },
    async truncate(ctx, id, keepCount) {
      counts.truncate += 1;
      return inner.truncate(ctx, id, keepCount);
    },
    async list(ctx) {
      counts.list += 1;
      return inner.list(ctx);
    },
    async delete(ctx, id) {
      counts.delete += 1;
      return inner.delete(ctx, id);
    },
  };

  return {
    store,
    inner,
    counts,
    reset() {
      counts.create = 0;
      counts.load = 0;
      counts.append = 0;
      counts.truncate = 0;
      counts.list = 0;
      counts.delete = 0;
    },
  };
}

// ---------------------------------------------------------------------------
// Router / turn helpers
// ---------------------------------------------------------------------------

function capturingRouter(text = "ok"): { router: Router; requests: CompletionRequest[] } {
  const requests: CompletionRequest[] = [];
  const router = {
    async *stream(request: CompletionRequest): AsyncIterable<StreamEvent> {
      requests.push(request);
      const route = { provider: request.provider ?? "test", model: request.model ?? "test-model" };
      yield { type: "start", route };
      yield { type: "text-delta", text };
      yield { type: "finish", route, reason: "stop" };
    },
  } as unknown as Router;
  return { router, requests };
}

async function settleTurn(
  engine: ChatEngine<UserCtx>,
  ctx: UserCtx,
  request: ChatRequest,
  signal?: AbortSignal,
): Promise<{ events: ChatEvent[]; error?: unknown }> {
  const events: ChatEvent[] = [];
  try {
    for await (const event of engine.streamTurn(ctx, request, signal)) {
      events.push(event);
    }
    return { events };
  } catch (error) {
    return { events, error };
  }
}

async function collectTurn(
  engine: ChatEngine<UserCtx>,
  ctx: UserCtx,
  request: ChatRequest,
  signal?: AbortSignal,
): Promise<ChatEvent[]> {
  const outcome = await settleTurn(engine, ctx, request, signal);
  if (outcome.error !== undefined) {
    throw outcome.error;
  }
  return outcome.events;
}

type TextOrPartsMessage = Extract<Message, { role: "system" | "user" }>;

function userMessages(request: CompletionRequest): readonly TextOrPartsMessage[] {
  return request.messages.filter(
    (message): message is TextOrPartsMessage => message.role === "user",
  );
}

function contentParts(message: TextOrPartsMessage): readonly ContentPart[] {
  if (typeof message.content === "string") {
    throw new TypeError(`expected multimodal user content, received text: ${message.content}`);
  }
  return message.content;
}

function base64(bytes: Uint8Array): string {
  return encodeAttachmentBase64(bytes);
}

function imagePart(fixture: AttachmentFixture): ContentPart {
  return {
    type: "image",
    mediaType: fixture.mimeType,
    source: { type: "base64", data: base64(fixture.bytes) },
  };
}

function filePart(fixture: AttachmentFixture): ContentPart {
  return {
    type: "file",
    mediaType: fixture.mimeType,
    filename: fixture.name,
    source: { type: "base64", data: base64(fixture.bytes) },
  };
}

function configuredEngine(options: {
  attachments: Record<string, unknown>;
  router?: Router;
  store?: ChatSessionStore<UserCtx>;
  streamAdapter?: RouterStreamAdapter;
  agent?: Parameters<typeof createChatEngine<UserCtx>>[0]["agent"];
  tools?: Parameters<typeof createChatEngine<UserCtx>>[0]["tools"];
  onError?: (err: unknown, ctx: UserCtx) => void;
}): ChatEngine<UserCtx> {
  return createChatEngine<UserCtx>({
    router: options.router ?? fakeRouter,
    attachments: options.attachments,
    ...(options.store !== undefined ? { store: options.store } : {}),
    ...(options.streamAdapter !== undefined ? { streamAdapter: options.streamAdapter } : {}),
    ...(options.agent !== undefined ? { agent: options.agent } : {}),
    ...(options.tools !== undefined ? { tools: options.tools } : {}),
    ...(options.onError !== undefined ? { onError: options.onError } : {}),
  } as unknown as Parameters<typeof createChatEngine<UserCtx>>[0]);
}

function expectEngineError(error: unknown, status: 400 | 404): void {
  expect(error).toBeInstanceOf(ChatEngineError);
  const engineError = error as ChatEngineError;
  expect(engineError.status).toBe(status);
  expect(engineError.safeError.code).toBe("bad_request");
}

// ---------------------------------------------------------------------------
// 1. Opt-in preservation
// ---------------------------------------------------------------------------

describe("attachment hydration is opt-in", () => {
  it("keeps the legacy [Attachments: ...] text summary when no attachment service is configured", async () => {
    const { router, requests } = capturingRouter();
    const engine = createChatEngine<UserCtx>({
      router,
      store: memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId }),
    });
    const legacyRef: ChatAttachmentRef = {
      id: "legacy-1",
      name: "notes.pdf",
      mimeType: "application/pdf",
      size: 512,
    };

    const events = await collectTurn(engine, alice, {
      message: { content: "Summarize this", attachments: [legacyRef] },
    });

    expect(events.at(-1)).toMatchObject({ type: "done" });
    expect(requests).toHaveLength(1);
    const [user] = userMessages(requests[0]!);
    expect(user?.content).toBe(
      "Summarize this\n\n[Attachments: notes.pdf (application/pdf, 512 B)]",
    );
  });
});

// ---------------------------------------------------------------------------
// 2. Default memory store & configuration validation
// ---------------------------------------------------------------------------

describe("attachment service configuration", () => {
  it("allocates a per-engine memory store when only a principal resolver is given", async () => {
    const { router, requests } = capturingRouter();
    const engine = configuredEngine({
      router,
      attachments: { principal: (ctx: UserCtx) => ctx.userId },
      store: memorySessionStore<UserCtx>({ principal: (ctx) => ctx.userId }),
    });

    // The fresh per-engine store cannot know this managed ID, so the turn is refused with the
    // unavailable response instead of failing internally: a store is wired in.
    const missing = await settleTurn(engine, alice, {
      message: { content: "", attachments: [missingRef()] },
    });
    expectEngineError(missing.error, 404);
    expect((missing.error as ChatEngineError).safeError.message).toBe(UNAVAILABLE_MESSAGE);
    expect(requests).toHaveLength(0);

    const events = await collectTurn(engine, alice, { message: { content: "hello" } });
    expect(events.at(-1)).toMatchObject({ type: "done" });
    expect(requests).toHaveLength(1);
  });

  it("accepts a valid narrowed configuration", () => {
    expect(() =>
      configuredEngine({
        attachments: {
          principal: (ctx: UserCtx) => ctx.userId,
          basePath: "/v1/attachments",
          limits: {
            maxFileBytes: 1024,
            maxMessageBytes: 2048,
            maxHydrationBytes: 4096,
            maxAttachmentsPerMessage: 2,
            maxHydrationAttachments: 2,
            allowedMimeTypes: ["image/png"],
          },
        },
      }),
    ).not.toThrow();
  });

  it("rejects invalid numeric limits at construction", () => {
    const cases: Array<[string, number | undefined]> = [
      ["maxFileBytes 0", 0],
      ["maxFileBytes negative", -1],
      ["maxFileBytes float", 1.5],
      ["maxFileBytes NaN", Number.NaN],
      ["maxFileBytes Infinity", Number.POSITIVE_INFINITY],
      ["maxAttachmentsPerMessage 0", 0],
    ];
    for (const [label, value] of cases) {
      const limits =
        label.startsWith("maxAttachmentsPerMessage")
          ? { maxAttachmentsPerMessage: value }
          : { maxFileBytes: value };
      expect(
        () =>
          configuredEngine({
            attachments: { principal: (ctx: UserCtx) => ctx.userId, limits },
          }),
        label,
      ).toThrow(RangeError);
    }

    expect(
      () =>
        configuredEngine({
          attachments: {
            principal: (ctx: UserCtx) => ctx.userId,
            limits: { maxFileBytes: 200, maxMessageBytes: 100 },
          },
        }),
      "maxFileBytes above maxMessageBytes",
    ).toThrow(RangeError);

    expect(
      () =>
        configuredEngine({
          attachments: {
            principal: (ctx: UserCtx) => ctx.userId,
            limits: { maxFileBytes: 10, maxMessageBytes: 200, maxHydrationBytes: 100 },
          },
        }),
      "maxMessageBytes above maxHydrationBytes",
    ).toThrow(RangeError);

    expect(
      () =>
        configuredEngine({
          attachments: {
            principal: (ctx: UserCtx) => ctx.userId,
            limits: { maxAttachmentsPerMessage: 33 },
          },
        }),
      "maxAttachmentsPerMessage above the protocol ceiling",
    ).toThrow(RangeError);
  });

  it("rejects an empty, widened or unsupported MIME allowlist at construction", () => {
    for (const allowedMimeTypes of [[], ["image/svg+xml"], ["image/png", "image/svg+xml"]] as const) {
      expect(
        () =>
          configuredEngine({
            attachments: {
              principal: (ctx: UserCtx) => ctx.userId,
              limits: { allowedMimeTypes },
            },
          }),
        JSON.stringify(allowedMimeTypes),
      ).toThrow(TypeError);
    }
  });

  it("rejects an invalid basePath at construction", () => {
    for (const basePath of ["/api?x=1", "https://evil.com/a", "/api/../x"]) {
      expect(
        () =>
          configuredEngine({
            attachments: { principal: (ctx: UserCtx) => ctx.userId, basePath },
          }),
        basePath,
      ).toThrow(TypeError);
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Pre-mutation validation & forged metadata rejection
// ---------------------------------------------------------------------------

describe("attachment validation happens before any session mutation", () => {
  it("rejects non-managed, duplicate and forged attachment references with 400 before touching the session", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const { stored } = await seedAttachment(attachments.inner, "alice", "image/png");
    const base = canonicalRef(stored);

    const invalid: Array<[string, ChatAttachmentRef[]]> = [
      ["non-managed id", [{ ...base, id: "client-1" }]],
      ["duplicate ids", [base, base]],
      ["forged name", [{ ...base, name: "other.png" }]],
      ["forged mimeType", [{ ...base, mimeType: "image/gif" }]],
      ["forged size", [{ ...base, size: stored.size + 1 }]],
      ["unsafe url", [{ ...base, url: "javascript:alert(1)" }]],
      [
        "mismatched canonical url",
        [{ ...base, url: canonicalUrl(`att_${"b".repeat(32)}`) }],
      ],
      ["non-canonical path", [{ ...base, url: `/other/path/${stored.id}` }]],
    ];

    for (const [label, refs] of invalid) {
      const engine = configuredEngine({
        attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
        store: sessions.store,
        router: capturingRouter().router,
      });
      const existingSessionId = await seedSession(sessions.inner, alice, [
        { id: "seed-user", role: "user", content: "existing", createdAt: 1 },
        { id: "seed-assistant", role: "assistant", content: "existing reply", createdAt: 2 },
      ]);
      sessions.reset();

      const outcome = await settleTurn(engine, alice, {
        sessionId: existingSessionId,
        message: { content: "look", attachments: refs },
      });

      expectEngineError(outcome.error, 400);
      expect(sessions.counts.create, label).toBe(0);
      expect(sessions.counts.append, label).toBe(0);
      expect(sessions.counts.truncate, label).toBe(0);
      expect(await sessions.inner.load(alice, existingSessionId), label).toHaveLength(2);
    }
  });

  it("answers missing and foreign-principal attachments with the same 404 before creating a session", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const { stored } = await seedAttachment(attachments.inner, "alice", "image/png");
    const engine = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      router: capturingRouter().router,
    });

    const missing = await settleTurn(engine, alice, {
      message: { content: "look", attachments: [missingRef()] },
    });
    expectEngineError(missing.error, 404);
    expect((missing.error as ChatEngineError).safeError.message).toBe(UNAVAILABLE_MESSAGE);
    expect(sessions.counts.create).toBe(0);

    sessions.reset();
    const foreign = await settleTurn(engine, bob, {
      message: { content: "look", attachments: [canonicalRef(stored)] },
    });
    expectEngineError(foreign.error, 404);
    expect((foreign.error as ChatEngineError).safeError).toEqual(
      (missing.error as ChatEngineError).safeError,
    );
    expect(sessions.counts.create).toBe(0);
    expect(sessions.counts.append).toBe(0);
  });

  it("performs zero attachment stat/read calls when an input guardrail blocks the turn", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const { stored } = await seedAttachment(attachments.inner, "alice", "image/png");
    const agent = defineAgent<UserCtx>({
      name: "blocking",
      systemPrompt: "Stay safe.",
      guardrails: {
        input: [{ name: "block-all", check: () => ({ action: "block", reason: "blocked" }) }],
      },
    });
    const engine = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      agent,
      router: capturingRouter().router,
    });
    attachments.reset();
    sessions.reset();

    const events = await collectTurn(engine, alice, {
      message: { content: "blocked", attachments: [canonicalRef(stored)] },
    });

    expect(events.at(-1)).toMatchObject({ type: "error", code: "bad_request" });
    expect(attachments.counts.stat).toBe(0);
    expect(attachments.counts.read).toBe(0);
    expect(sessions.counts.create).toBe(0);
    expect(sessions.counts.append).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. Hydration across turns, attachment-only, regenerate, dedup, legacy history
// ---------------------------------------------------------------------------

describe("attachment hydration", () => {
  it("hydrates images as image parts and audio/video as file parts while persisting canonical refs only", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const audio = await seedAttachment(attachments.inner, "alice", "audio/mpeg");
    const video = await seedAttachment(attachments.inner, "alice", "video/mp4");
    const { router, requests } = capturingRouter();
    const engine = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      router,
    });
    const refs = [canonicalRef(image.stored), canonicalRef(audio.stored), canonicalRef(video.stored)];
    const sessionId = await seedSession(sessions.inner, alice, []);
    sessions.reset();

    const events = await collectTurn(engine, alice, {
      sessionId,
      message: { content: "Describe these", attachments: refs },
    });
    expect(events.at(-1)).toMatchObject({ type: "done" });

    const [user] = userMessages(requests[0]!);
    expect(contentParts(user!)).toEqual([
      { type: "text", text: "Describe these" },
      imagePart(image.fixture),
      filePart(audio.fixture),
      filePart(video.fixture),
    ]);

    const storedMessages = (await sessions.inner.load(alice, sessionId))!;
    const storedUser = storedMessages.find((message) => message.role === "user")!;
    expect(storedUser.attachments).toEqual([
      { ...canonicalRef(image.stored) },
      { ...canonicalRef(audio.stored) },
      { ...canonicalRef(video.stored) },
    ]);
    for (const attachment of storedUser.attachments ?? []) {
      expect(Object.keys(attachment).sort()).toEqual(["id", "mimeType", "name", "size", "url"]);
      expect(attachment.url).toBe(canonicalUrl(attachment.id));
    }
    const persistedJson = JSON.stringify(storedMessages);
    const eventJson = JSON.stringify(events);
    for (const fixture of [image.fixture, audio.fixture, video.fixture]) {
      expect(persistedJson).not.toContain(base64(fixture.bytes));
      expect(eventJson).not.toContain(base64(fixture.bytes));
    }
  });

  it("omits the text part for attachment-only messages", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const { router, requests } = capturingRouter();
    const engine = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      router,
    });
    const sessionId = await seedSession(sessions.inner, alice, []);

    const events = await collectTurn(engine, alice, {
      sessionId,
      message: { content: "", attachments: [canonicalRef(image.stored)] },
    });

    expect(events.at(-1)).toMatchObject({ type: "done" });
    const [user] = userMessages(requests[0]!);
    expect(contentParts(user!)).toEqual([imagePart(image.fixture)]);
  });

  it("rehydrates earlier managed attachments on later text-only turns", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const { router, requests } = capturingRouter();
    const engine = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      router,
    });
    const sessionId = await seedSession(sessions.inner, alice, []);

    await collectTurn(engine, alice, {
      sessionId,
      message: { content: "first", attachments: [canonicalRef(image.stored)] },
    });
    attachments.reset();
    await collectTurn(engine, alice, { sessionId, message: { content: "second" } });

    expect(requests).toHaveLength(2);
    const users = userMessages(requests[1]!);
    expect(users).toHaveLength(2);
    expect(contentParts(users[0]!)).toEqual([
      { type: "text", text: "first" },
      imagePart(image.fixture),
    ]);
    expect(users[1]!.content).toBe("second");
    expect(attachments.counts.read).toBe(1);
  });

  it("rehydrates a regenerated stored user message and leaves the session intact when hydration fails", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const { router, requests } = capturingRouter();
    const engine = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      router,
    });
    const sessionId = await seedSession(sessions.inner, alice, []);

    await collectTurn(engine, alice, {
      sessionId,
      message: { content: "first", attachments: [canonicalRef(image.stored)] },
    });
    attachments.reset();
    sessions.reset();

    const regenerated = await collectTurn(engine, alice, {
      sessionId,
      regenerate: true,
      message: { content: "" },
    });
    expect(regenerated.at(-1)).toMatchObject({ type: "done" });
    const [replayed] = userMessages(requests[1]!);
    expect(contentParts(replayed!)).toEqual([
      { type: "text", text: "first" },
      imagePart(image.fixture),
    ]);

    // Remove the attachment, then regenerate again: refused before the transcript is truncated.
    await attachments.inner.delete("alice", image.stored.id);
    sessions.reset();
    const before = (await sessions.inner.load(alice, sessionId))!;

    const outcome = await settleTurn(engine, alice, {
      sessionId,
      regenerate: true,
      message: { content: "" },
    });
    expectEngineError(outcome.error, 404);
    expect((outcome.error as ChatEngineError).safeError.message).toBe(UNAVAILABLE_MESSAGE);
    expect(sessions.counts.truncate).toBe(0);
    expect(sessions.counts.append).toBe(0);
    expect((await sessions.inner.load(alice, sessionId))!).toEqual(before);
  });

  it("rehydrates a deduplicated resend without duplicating the user message", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const { router, requests } = capturingRouter();
    const engine = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      router,
    });
    const ref = canonicalRef(image.stored);

    const first = await collectTurn(engine, alice, {
      clientMessageId: "client-1",
      message: { content: "resend me", attachments: [ref] },
    });
    const sessionId = (first[0] as Extract<ChatEvent, { type: "session" }>).sessionId;
    attachments.reset();
    sessions.reset();

    const resent = await collectTurn(engine, alice, {
      sessionId,
      clientMessageId: "client-1",
      message: { content: "resend me", attachments: [ref] },
    });
    expect(resent.at(-1)).toMatchObject({ type: "done" });

    const storedMessages = (await sessions.inner.load(alice, sessionId))!;
    expect(storedMessages.filter((message) => message.role === "user")).toHaveLength(1);
    const users = userMessages(requests[1]!);
    expect(contentParts(users.at(-1)!)).toEqual([
      { type: "text", text: "resend me" },
      imagePart(image.fixture),
    ]);
    expect(attachments.counts.read).toBe(1);
  });

  it("keeps legacy non-managed history as text while rejecting newly submitted non-managed refs", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const { router, requests } = capturingRouter();
    const engine = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      router,
    });
    const sessionId = await seedSession(sessions.inner, alice, [
      {
        id: "legacy-1",
        role: "user",
        content: "old turn",
        createdAt: 1,
        attachments: [{ id: "legacy-1", name: "notes.pdf", mimeType: "application/pdf", size: 512 }],
      },
      { id: "legacy-2", role: "assistant", content: "old reply", createdAt: 2 },
    ]);
    sessions.reset();
    attachments.reset();

    const events = await collectTurn(engine, alice, { sessionId, message: { content: "new turn" } });
    expect(events.at(-1)).toMatchObject({ type: "done" });
    expect(attachments.counts.stat).toBe(0);
    expect(attachments.counts.read).toBe(0);

    const users = userMessages(requests[0]!);
    expect(users[0]!.content).toBe("old turn\n\n[Attachments: notes.pdf (application/pdf, 512 B)]");
    expect(users[1]!.content).toBe("new turn");

    const rejected = await settleTurn(engine, alice, {
      sessionId,
      message: {
        content: "new",
        attachments: [{ id: "legacy-99", name: "n.pdf", mimeType: "application/pdf", size: 1 }],
      },
    });
    expectEngineError(rejected.error, 400);
  });
});

// ---------------------------------------------------------------------------
// 5. Budgets, unique sequential reads & custom-store hardening
// ---------------------------------------------------------------------------

describe("attachment hydration budgets and reads", () => {
  it("counts every repeated attachment occurrence toward the hydration budget but reads each unique ID once", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const ref = canonicalRef(image.stored);
    const sessionId = await seedSession(sessions.inner, alice, [
      { id: "u1", role: "user", content: "one", createdAt: 1, attachments: [ref] },
      { id: "a1", role: "assistant", content: "reply", createdAt: 2 },
      { id: "u2", role: "user", content: "two", createdAt: 3, attachments: [ref] },
      { id: "a2", role: "assistant", content: "reply", createdAt: 4 },
    ]);
    const { router, requests } = capturingRouter();

    const permitted = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      router,
    });
    attachments.reset();
    sessions.reset();
    const events = await collectTurn(permitted, alice, { sessionId, message: { content: "three" } });
    expect(events.at(-1)).toMatchObject({ type: "done" });
    expect(attachments.counts.read).toBe(1);
    expect(attachments.counts.stat).toBe(2);
    expect(attachments.openStreams.max).toBe(1);
    expect(requests).toHaveLength(1);

    const bounded = configuredEngine({
      attachments: {
        principal: (ctx: UserCtx) => ctx.userId,
        store: attachments.store,
        limits: { maxHydrationAttachments: 1 },
      },
      store: sessions.store,
      router: capturingRouter().router,
    });
    attachments.reset();
    sessions.reset();
    const outcome = await settleTurn(bounded, alice, { sessionId, message: { content: "four" } });
    expectEngineError(outcome.error, 400);
    expect(attachments.counts.read).toBe(0);
    expect(sessions.counts.append).toBe(0);
    expect(sessions.counts.truncate).toBe(0);
  });

  it("enforces per-message and per-turn byte/count budgets before opening any stream", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const other = await seedAttachment(attachments.inner, "alice", "audio/mpeg");
    const imageRef = canonicalRef(image.stored);
    const otherRef = canonicalRef(other.stored);
    const size = image.stored.size;
    const maxSingle = Math.max(image.stored.size, other.stored.size);
    const combinedMessageBytes = image.stored.size + other.stored.size;

    const cases: Array<[string, Record<string, unknown>, ChatAttachmentRef[], boolean, string]> = [
      [
        "maxAttachmentsPerMessage",
        { maxAttachmentsPerMessage: 1 },
        [imageRef, otherRef],
        false,
        "Too many attachments on this message.",
      ],
      [
        "maxMessageBytes",
        {
          maxFileBytes: maxSingle,
          maxMessageBytes: combinedMessageBytes - 1,
          maxHydrationBytes: combinedMessageBytes,
        },
        [imageRef, otherRef],
        false,
        "Combined attachments exceed the maximum message size.",
      ],
      [
        "maxHydrationBytes",
        { maxFileBytes: size, maxMessageBytes: size, maxHydrationBytes: 2 * size - 1 },
        [imageRef],
        true,
        "Attachments exceed the maximum size for this turn.",
      ],
    ];

    for (const [label, limits, refs, seedHistory, expectedMessage] of cases) {
      const sessionId = await seedSession(sessions.inner, alice, seedHistory
        ? [
            { id: "h1", role: "user", content: "history", createdAt: 1, attachments: [imageRef] },
            { id: "h2", role: "assistant", content: "reply", createdAt: 2 },
          ]
        : []);
      const { router, requests } = capturingRouter();
      const engine = configuredEngine({
        attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store, limits },
        store: sessions.store,
        router,
      });
      attachments.reset();
      sessions.reset();

      const outcome = await settleTurn(engine, alice, {
        sessionId,
        message: { content: "over budget", attachments: refs },
      });

      expectEngineError(outcome.error, 400);
      expect((outcome.error as ChatEngineError).safeError.message, label).toBe(expectedMessage);
      expect(attachments.counts.read, label).toBe(0);
      expect(requests, label).toHaveLength(0);
      expect(sessions.counts.append, label).toBe(0);
      expect(sessions.counts.truncate, label).toBe(0);
    }
  });

  it("enforces maxAttachmentsPerMessage and authoritative maxMessageBytes on historical messages including regenerate", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const other = await seedAttachment(attachments.inner, "alice", "audio/mpeg");
    const imageRef = canonicalRef(image.stored);
    const otherRef = canonicalRef(other.stored);
    const maxSingle = Math.max(image.stored.size, other.stored.size);
    const combinedMessageBytes = image.stored.size + other.stored.size;

    // Seed with understated ref.size (1 byte) to verify authoritative store.stat() sizes are enforced.
    const historicalMessages: StoredChatMessage[] = [
      {
        id: "h1",
        role: "user",
        content: "earlier with two attachments",
        createdAt: 1,
        attachments: [
          { ...imageRef, size: 1 },
          { ...otherRef, size: 1 },
        ],
      },
      { id: "h2", role: "assistant", content: "earlier reply", createdAt: 2 },
    ];

    const budgetCases: Array<[string, Record<string, unknown>, string, boolean]> = [
      [
        "historical maxAttachmentsPerMessage",
        { maxAttachmentsPerMessage: 1, maxHydrationAttachments: 16 },
        "Too many attachments on this message.",
        true,
      ],
      [
        "historical maxMessageBytes",
        {
          maxFileBytes: maxSingle,
          maxMessageBytes: combinedMessageBytes - 1,
          maxHydrationBytes: combinedMessageBytes * 2,
          maxAttachmentsPerMessage: 4,
          maxHydrationAttachments: 16,
        },
        "Combined attachments exceed the maximum message size.",
        false,
      ],
    ];

    for (const [label, limits, expectedMessage, expectZeroStats] of budgetCases) {
      const sessionId = await seedSession(sessions.inner, alice, historicalMessages);
      const before = (await sessions.inner.load(alice, sessionId))!;

      const turnVariants: Array<[string, ChatRequest]> = [
        ["follow-up", { sessionId, message: { content: "follow up" } }],
        ["regenerate", { sessionId, regenerate: true, message: { content: "" } }],
      ];

      for (const [variant, request] of turnVariants) {
        const tag = `${label} (${variant})`;
        const { router, requests } = capturingRouter();
        const engine = configuredEngine({
          attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store, limits },
          store: sessions.store,
          router,
        });
        attachments.reset();
        sessions.reset();

        const outcome = await settleTurn(engine, alice, request);

        expectEngineError(outcome.error, 400);
        const engineError = outcome.error as ChatEngineError;
        expect(engineError.code, tag).toBe("invalid_request");
        expect(engineError.safeError.message, tag).toBe(expectedMessage);
        if (expectZeroStats) {
          expect(attachments.counts.stat, tag).toBe(0);
        }
        expect(attachments.counts.read, tag).toBe(0);
        expect(requests, tag).toHaveLength(0);
        expect(sessions.counts.append, tag).toBe(0);
        expect(sessions.counts.truncate, tag).toBe(0);
        expect(await sessions.inner.load(alice, sessionId), tag).toEqual(before);
      }
    }

    // Separate historical messages that each fit within per-message limits still succeed.
    const separateSessionId = await seedSession(sessions.inner, alice, [
      { id: "s1", role: "user", content: "msg 1", createdAt: 1, attachments: [imageRef] },
      { id: "a1", role: "assistant", content: "reply 1", createdAt: 2 },
      { id: "s2", role: "user", content: "msg 2", createdAt: 3, attachments: [otherRef] },
      { id: "a2", role: "assistant", content: "reply 2", createdAt: 4 },
    ]);
    const { router: okRouter, requests: okRequests } = capturingRouter();
    const okEngine = configuredEngine({
      attachments: {
        principal: (ctx: UserCtx) => ctx.userId,
        store: attachments.store,
        limits: {
          maxFileBytes: maxSingle,
          maxAttachmentsPerMessage: 1,
          maxMessageBytes: maxSingle,
          maxHydrationAttachments: 2,
          maxHydrationBytes: combinedMessageBytes,
        },
      },
      store: sessions.store,
      router: okRouter,
    });
    const okEvents = await collectTurn(okEngine, alice, {
      sessionId: separateSessionId,
      regenerate: true,
      message: { content: "" },
    });
    expect(okEvents.at(-1)).toMatchObject({ type: "done" });
    expect(okRequests).toHaveLength(1);
  });

  it("reads multiple attachments strictly sequentially", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const audio = await seedAttachment(attachments.inner, "alice", "audio/mpeg");
    const video = await seedAttachment(attachments.inner, "alice", "video/mp4");
    const { router } = capturingRouter();
    const engine = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      router,
    });
    const sessionId = await seedSession(sessions.inner, alice, []);
    attachments.reset();

    const events = await collectTurn(engine, alice, {
      sessionId,
      message: {
        content: "three",
        attachments: [
          canonicalRef(image.stored),
          canonicalRef(audio.stored),
          canonicalRef(video.stored),
        ],
      },
    });

    expect(events.at(-1)).toMatchObject({ type: "done" });
    expect(attachments.counts.read).toBe(3);
    expect(attachments.openStreams.max).toBe(1);
    expect(attachments.openStreams.open).toBe(0);
  });

  it("rejects short, oversized, disappeared and corrupt attachment streams before mutating the session", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const ref = canonicalRef(image.stored);
    const { router, requests } = capturingRouter();

    const short = (bytes: Uint8Array): Uint8Array => bytes.slice(0, Math.max(1, bytes.byteLength - 5));
    const oversized = (bytes: Uint8Array): Uint8Array => {
      const extra = new Uint8Array(16);
      const combined = new Uint8Array(bytes.byteLength + extra.byteLength);
      combined.set(bytes);
      combined.set(extra, bytes.byteLength);
      return combined;
    };
    const corrupt = (length: number): Uint8Array => {
      const html = new TextEncoder().encode("<html>not an image</html>");
      const padded = new Uint8Array(length);
      padded.fill(0x20);
      padded.set(html.subarray(0, Math.min(html.byteLength, length)));
      return padded;
    };

    const overrides: Array<
      [string, 400 | 404, (inner: ChatAttachmentStore) => ReadableStream<Uint8Array> | null]
    > = [
      ["short stream", 400, () => streamOf(short(image.fixture.bytes))],
      ["oversized stream", 400, () => streamOf(oversized(image.fixture.bytes))],
      ["disappeared after stat", 404, () => null],
      ["corrupt signature", 400, () => streamOf(corrupt(image.fixture.bytes.byteLength))],
    ];

    for (const [label, expectedStatus, makeStream] of overrides) {
      const engine = configuredEngine({
        attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
        store: sessions.store,
        router,
      });
      attachments.setReadOverride(async () => makeStream(attachments.inner));
      sessions.reset();
      attachments.reset();
      requests.length = 0;

      const outcome = await settleTurn(engine, alice, {
        message: { content: "look", attachments: [ref] },
      });

      expect(outcome.error, label).toBeInstanceOf(ChatEngineError);
      const engineError = outcome.error as ChatEngineError;
      expect(engineError.status, label).toBe(expectedStatus);
      expect(engineError.safeError.code, label).toBe("bad_request");
      expect(requests, label).toHaveLength(0);
      expect(sessions.counts.create, label).toBe(0);
      expect(sessions.counts.append, label).toBe(0);
      expect(sessions.counts.truncate, label).toBe(0);
    }
    attachments.setReadOverride(undefined);
  });
});

// ---------------------------------------------------------------------------
// 6. Cancellation & Tool Loop sharing
// ---------------------------------------------------------------------------

describe("attachment hydration cancellation and Tool Loop sharing", () => {
  it("cancels an in-flight read, releases the session lock and leaves the session usable", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const sessionId = await seedSession(sessions.inner, alice, [
      { id: "u1", role: "user", content: "earlier", createdAt: 1 },
    ]);
    const { router, requests } = capturingRouter();
    const engine = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      router,
    });
    sessions.reset();

    let started: () => void = () => {};
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    let cancelled = 0;
    attachments.setReadOverride(async () => {
      let pulls = 0;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          if (pulls === 1) {
            started();
            controller.enqueue(image.fixture.bytes.slice(0, Math.min(8, image.fixture.bytes.byteLength)));
            return;
          }
          return new Promise<void>(() => {});
        },
        cancel() {
          cancelled += 1;
        },
      });
    });

    const controller = new AbortController();
    const pending = settleTurn(
      engine,
      alice,
      { sessionId, message: { content: "new", attachments: [canonicalRef(image.stored)] } },
      controller.signal,
    );
    await startedPromise;
    controller.abort();
    const outcome = await pending;

    expect(outcome.events.some((event) => event.type === "done")).toBe(false);
    expect(outcome.error !== undefined || outcome.events.some((event) => event.type === "aborted")).toBe(true);
    expect(cancelled).toBe(1);
    expect(requests).toHaveLength(0);
    expect(sessions.counts.append).toBe(0);
    expect(sessions.counts.truncate).toBe(0);
    expect(await sessions.inner.load(alice, sessionId)).toHaveLength(1);

    attachments.setReadOverride(undefined);
    const followUp = await collectTurn(engine, alice, { sessionId, message: { content: "after" } });
    expect(followUp.at(-1)).toMatchObject({ type: "done" });
    expect((await sessions.inner.load(alice, sessionId))!.length).toBeGreaterThan(1);
  });

  it("treats aborting hydration with a custom Error reason as a clean abort without 500 or onError", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const sessionId = await seedSession(sessions.inner, alice, [
      { id: "u1", role: "user", content: "earlier", createdAt: 1 },
    ]);
    const { router, requests } = capturingRouter();
    const reportedErrors: unknown[] = [];
    const engine = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      router,
      onError: (err) => {
        reportedErrors.push(err);
      },
    });
    sessions.reset();

    let started: () => void = () => {};
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    let cancelled = 0;
    attachments.setReadOverride(async () => {
      let pulls = 0;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          if (pulls === 1) {
            started();
            controller.enqueue(image.fixture.bytes.slice(0, Math.min(8, image.fixture.bytes.byteLength)));
            return;
          }
          return new Promise<void>(() => {});
        },
        cancel() {
          cancelled += 1;
        },
      });
    });

    const controller = new AbortController();
    const pending = settleTurn(
      engine,
      alice,
      { sessionId, message: { content: "new", attachments: [canonicalRef(image.stored)] } },
      controller.signal,
    );
    await startedPromise;
    controller.abort(new Error("boom"));
    const outcome = await pending;

    expect(outcome.error).toBeUndefined();
    expect(outcome.events).toEqual([{ type: "aborted" }]);
    expect(reportedErrors).toEqual([]);
    expect(cancelled).toBe(1);
    expect(requests).toHaveLength(0);
    expect(sessions.counts.append).toBe(0);
    expect(sessions.counts.truncate).toBe(0);
    expect(await sessions.inner.load(alice, sessionId)).toHaveLength(1);

    attachments.setReadOverride(undefined);
    const followUp = await collectTurn(engine, alice, { sessionId, message: { content: "after" } });
    expect(followUp.at(-1)).toMatchObject({ type: "done" });
    expect((await sessions.inner.load(alice, sessionId))!.length).toBeGreaterThan(1);
  });

  it("treats aborting during stat when the store returns null as a clean abort instead of 404", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const sessionId = await seedSession(sessions.inner, alice, [
      { id: "u1", role: "user", content: "earlier", createdAt: 1 },
    ]);
    const { router, requests } = capturingRouter();
    const reportedErrors: unknown[] = [];
    const engine = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      router,
      onError: (err) => {
        reportedErrors.push(err);
      },
    });
    sessions.reset();

    const controller = new AbortController();
    attachments.setStatOverride(async (_inner, _principal, _id, signal) => {
      controller.abort(new DOMException("Timed out", "TimeoutError"));
      expect(signal?.aborted).toBe(true);
      return null;
    });

    const outcome = await settleTurn(
      engine,
      alice,
      { sessionId, message: { content: "new", attachments: [canonicalRef(image.stored)] } },
      controller.signal,
    );

    expect(outcome.error).toBeUndefined();
    expect(outcome.events).toEqual([{ type: "aborted" }]);
    expect(reportedErrors).toEqual([]);
    expect(attachments.counts.read).toBe(0);
    expect(requests).toHaveLength(0);
    expect(sessions.counts.append).toBe(0);
    expect(sessions.counts.truncate).toBe(0);

    attachments.setStatOverride(undefined);
    const followUp = await collectTurn(engine, alice, { sessionId, message: { content: "after" } });
    expect(followUp.at(-1)).toMatchObject({ type: "done" });
    expect((await sessions.inner.load(alice, sessionId))!.length).toBeGreaterThan(1);
  });

  it("rejects promptly and releases the session lock on abort even when store.read() cancel() never settles", async () => {
    const settleWithin = async <T>(
      promise: Promise<T>,
      timeoutMs = 250,
    ): Promise<{ timedOut: false; value: T } | { timedOut: true }> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          promise.then((value) => ({ timedOut: false as const, value })),
          new Promise<{ timedOut: true }>((resolve) => {
            timer = setTimeout(() => resolve({ timedOut: true }), timeoutMs);
          }),
        ]);
      } finally {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
      }
    };

    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const sessionId = await seedSession(sessions.inner, alice, [
      { id: "u1", role: "user", content: "earlier", createdAt: 1 },
    ]);
    const { router, requests } = capturingRouter();
    const reportedErrors: unknown[] = [];
    const engine = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      router,
      onError: (err) => {
        reportedErrors.push(err);
      },
    });

    // Case 1: abort during readAttachmentBytes while pull() stalls and cancel() never settles.
    let started: () => void = () => {};
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    let readCancelled = 0;
    attachments.setReadOverride(async () => {
      let pulls = 0;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          pulls += 1;
          if (pulls === 1) {
            started();
            controller.enqueue(image.fixture.bytes.slice(0, Math.min(8, image.fixture.bytes.byteLength)));
            return;
          }
          return new Promise<void>(() => {});
        },
        cancel() {
          readCancelled += 1;
          return new Promise<void>(() => {});
        },
      });
    });

    const controller1 = new AbortController();
    const pending1 = settleTurn(
      engine,
      alice,
      { sessionId, message: { content: "new", attachments: [canonicalRef(image.stored)] } },
      controller1.signal,
    );
    await startedPromise;
    controller1.abort(new Error("client-aborted-mid-read"));

    const raced1 = await settleWithin(pending1);
    expect(raced1.timedOut).toBe(false);
    if (!raced1.timedOut) {
      expect(raced1.value.error).toBeUndefined();
      expect(raced1.value.events).toEqual([{ type: "aborted" }]);
    }
    expect(readCancelled).toBe(1);
    expect(reportedErrors).toEqual([]);
    expect(requests).toHaveLength(0);

    // Session lock must already be released.
    attachments.setReadOverride(undefined);
    const followUp1 = await collectTurn(engine, alice, { sessionId, message: { content: "after-1" } });
    expect(followUp1.at(-1)).toMatchObject({ type: "done" });

    // Case 2: signal aborts while store.read() is pending, then store.read() returns a stream whose cancel() never settles.
    let resolveRead: () => void = () => {};
    const readEntered = new Promise<void>((resolve) => {
      resolveRead = resolve;
    });
    let releaseRead: () => void = () => {};
    const readGate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    let postReadCancelled = 0;
    attachments.setReadOverride(async () => {
      resolveRead();
      await readGate;
      return new ReadableStream<Uint8Array>({
        pull() {
          return new Promise<void>(() => {});
        },
        cancel() {
          postReadCancelled += 1;
          return new Promise<void>(() => {});
        },
      });
    });

    const controller2 = new AbortController();
    const pending2 = settleTurn(
      engine,
      alice,
      { sessionId, message: { content: "new-2", attachments: [canonicalRef(image.stored)] } },
      controller2.signal,
    );
    await readEntered;
    controller2.abort(new Error("aborted-during-store-read"));
    releaseRead();

    const raced2 = await settleWithin(pending2);
    expect(raced2.timedOut).toBe(false);
    if (!raced2.timedOut) {
      expect(raced2.value.error).toBeUndefined();
      expect(raced2.value.events).toEqual([{ type: "aborted" }]);
    }
    expect(postReadCancelled).toBe(1);
    expect(reportedErrors).toEqual([]);

    // Session lock must again be released immediately.
    attachments.setReadOverride(undefined);
    const followUp2 = await collectTurn(engine, alice, { sessionId, message: { content: "after-2" } });
    expect(followUp2.at(-1)).toMatchObject({ type: "done" });
  });

  it("shares one hydrated attachment map across every Tool Loop step with a single read", async () => {
    const attachments = instrumentedAttachments();
    const sessions = instrumentedSessions();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const steps: RouterStreamInput[] = [];
    const adapter: RouterStreamAdapter = async (input) => {
      steps.push(input);
      if (steps.length === 1) {
        return {
          text: "",
          reasoning: "",
          toolCalls: [{ id: "call-1", name: "echo", args: {} }],
          finish: "tool_calls",
        };
      }
      return { text: "final", reasoning: "", toolCalls: [], finish: "stop" };
    };
    const engine = configuredEngine({
      attachments: { principal: (ctx: UserCtx) => ctx.userId, store: attachments.store },
      store: sessions.store,
      streamAdapter: adapter,
      tools: [{ name: "echo", description: "Echo", parameters: {}, execute: () => "ok" }],
    });
    const sessionId = await seedSession(sessions.inner, alice, []);
    attachments.reset();

    const events = await collectTurn(engine, alice, {
      sessionId,
      message: { content: "loop", attachments: [canonicalRef(image.stored)] },
    });

    expect(events.at(-1)).toMatchObject({ type: "done" });
    expect(steps).toHaveLength(2);
    const first = steps[0]!.attachmentParts;
    const second = steps[1]!.attachmentParts;
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(second).toBe(first);
    expect(first!.get(image.stored.id)).toEqual(imagePart(image.fixture));
    expect(first!.size).toBe(1);
    expect(attachments.counts.read).toBe(1);
    expect(attachments.counts.stat).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 7. HTTP createChatHandler integration
// ---------------------------------------------------------------------------

const httpRequest = (body: unknown): Request =>
  new Request("http://local/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

describe("createChatHandler attachment integration", () => {
  it("rejects a fractional attachment size with 400", async () => {
    const handler = createChatHandler({
      router: fakeRouter,
      streamAdapter: fakeAdapter([{ text: "ok", reasoning: "", toolCalls: [], finish: "stop" }]).adapter,
    });

    const response = await handler(
      httpRequest({
        message: {
          content: "hi",
          attachments: [{ id: "a1", name: "shot.png", mimeType: "image/png", size: 12.5 }],
        },
      }),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toContain("application/json");
    const json = (await response.json()) as { error: { code: string } };
    expect(json.error.code).toBe("bad_request");
  });

  it("forwards attachments and answers setup failures with JSON before the SSE stream starts", async () => {
    const attachments = instrumentedAttachments();
    const image = await seedAttachment(attachments.inner, "alice", "image/png");
    const { adapter, calls } = fakeAdapter([
      { text: "ok", reasoning: "", toolCalls: [], finish: "stop" },
    ]);
    const handler = createChatHandler({
      router: fakeRouter,
      streamAdapter: adapter,
      attachments: { principal: () => "alice", store: attachments.store },
    });

    const okResponse = await handler(
      httpRequest({ message: { content: "hi", attachments: [canonicalRef(image.stored)] } }),
    );
    expect(okResponse.status).toBe(200);
    const events = await readSSE(okResponse);
    expect(events.at(-1)).toMatchObject({ type: "done" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.attachmentParts?.get(image.stored.id)).toEqual(imagePart(image.fixture));

    const missing = await handler(
      httpRequest({ message: { content: "", attachments: [missingRef()] } }),
    );
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-type")).toContain("application/json");
    expect(missing.headers.get("x-pelen-chat")).toBeNull();
    const missingJson = (await missing.json()) as { error: { code: string; message: string } };
    expect(missingJson.error.code).toBe("bad_request");
    expect(missingJson.error.message).toBe(UNAVAILABLE_MESSAGE);

    const forged = await handler(
      httpRequest({
        message: {
          content: "hi",
          attachments: [{ ...canonicalRef(image.stored), size: image.stored.size + 1 }],
        },
      }),
    );
    expect(forged.status).toBe(400);
    expect(forged.headers.get("content-type")).toContain("application/json");
    const forgedJson = (await forged.json()) as { error: { code: string } };
    expect(forgedJson.error.code).toBe("bad_request");
    expect(attachments.counts.read).toBe(1);
  });
});
