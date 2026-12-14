import type { ContentPart } from "@pelen/kit/ai";
import type { ChatAttachmentRef, ChatEvent, UiMessage } from "@pelen/kit/chat";
import { sseTransport } from "@pelen/kit/chat";
import type { RouterStreamAdapter, RouterStreamInput, StoredChatMessage } from "@pelen/kit/chat/server";
import { createPelenClient, trpcAiSettingsClient, trpcChatTransport } from "@pelen/kit/rpc";
import { createPelenChat } from "@pelen/kit/ui";
import { createRoot } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as attachmentsModule from "../client/attachments.js";
import { createApp, type DemoPelenRouter } from "../server/app.js";
import { DEMO_START_PROMPT, createDemoCardStreamAdapter } from "../server/agent.js";

// The demo test environment runs on Node, where `@pelen/kit/ui` would otherwise resolve
// solid-js/web to its server build and throw while the UI barrel evaluates compiled JSX.
// These no-op client stubs are enough to construct the real `createPelenChat` controller
// without rendering any component.
vi.mock("solid-js/web", () => {
  const noop = (): undefined => undefined;
  const identity = <T,>(value: T): T => value;
  return {
    addEventListener: noop,
    assign: Object.assign,
    classList: noop,
    className: noop,
    createComponent: () => () => null,
    delegateEvents: noop,
    Dynamic: (props: { children?: unknown }) => (props.children ?? null) as never,
    effect: noop,
    hydrate: () => null,
    insert: noop,
    isServer: false,
    mergeProps: identity,
    memo: (fn: unknown) => fn,
    Portal: (props: { children?: unknown }) => (props.children ?? null) as never,
    render: () => () => {},
    setAttribute: noop,
    spread: noop,
    style: noop,
    template: () => () => null,
    use: noop,
  };
});

type VoiceAttachmentFile = (blob: Blob, now?: number) => File;

/**
 * Resolves the `voiceAttachmentFile` helper through a namespace import so a missing export
 * reports one clear red assertion instead of breaking the whole suite at import time.
 */
function voiceAttachmentFile(blob: Blob, now?: number): File {
  const candidate = (attachmentsModule as Record<string, unknown>)["voiceAttachmentFile"];
  if (typeof candidate !== "function") {
    throw new Error("demo/client/attachments.ts must export voiceAttachmentFile(blob, now?).");
  }
  return (candidate as VoiceAttachmentFile)(blob, now);
}

function ascii(text: string): number[] {
  return [...text].map(character => character.charCodeAt(0));
}

function u32le(value: number): number[] {
  return [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >>> 24) & 0xff];
}

function u32be(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

/** 33-byte PNG with the exact IHDR header the attachment signature check requires. */
const PNG_BYTES: Uint8Array<ArrayBuffer> = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
]);

/** 44-byte RIFF/WAVE container with a printable `fmt ` chunk. */
const WAV_BYTES: Uint8Array<ArrayBuffer> = new Uint8Array([
  ...ascii("RIFF"), ...u32le(36), ...ascii("WAVE"),
  ...ascii("fmt "), ...u32le(16), ...new Array<number>(16).fill(0),
  ...ascii("data"), ...u32le(0),
]);

/** 20-byte ISO base media header with an `isom` major brand. */
const MP4_BYTES: Uint8Array<ArrayBuffer> = new Uint8Array([
  ...u32be(20), ...ascii("ftyp"), ...ascii("isom"), ...u32be(0), ...ascii("isom"),
]);

function base64Of(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

interface UploadFixture {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly name: string;
  readonly mimeType: string;
}

const FIXTURES: readonly UploadFixture[] = [
  { bytes: PNG_BYTES, name: "pixel.png", mimeType: "image/png" },
  { bytes: WAV_BYTES, name: "chime.wav", mimeType: "audio/wav" },
  { bytes: MP4_BYTES, name: "clip.mp4", mimeType: "video/mp4" },
];

function uploadAttachment(
  app: ReturnType<typeof createApp>,
  fixture: UploadFixture,
): Promise<Response> {
  return Promise.resolve(app.request("/api/chat/attachments", {
    method: "POST",
    headers: {
      "content-type": fixture.mimeType,
      "x-pelen-filename": encodeURIComponent(fixture.name),
    },
    body: new Blob([fixture.bytes], { type: fixture.mimeType }),
  }));
}

async function uploadRef(
  app: ReturnType<typeof createApp>,
  fixture: UploadFixture,
): Promise<ChatAttachmentRef> {
  const response = await uploadAttachment(app, fixture);
  expect(response.status).toBe(201);
  return await response.json() as ChatAttachmentRef;
}

function chatRequest(
  app: ReturnType<typeof createApp>,
  body: unknown,
): Promise<Response> {
  return Promise.resolve(app.request("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json", "x-pelen-chat": "1" },
    body: JSON.stringify(body),
  }));
}

function parseSseEvents(payload: string): ChatEvent[] {
  const events: ChatEvent[] = [];
  for (const block of payload.split("\n\n")) {
    const data = block
      .split("\n")
      .filter(line => line.startsWith("data:"))
      .map(line => line.slice(5).trimStart())
      .join("\n");
    if (data.length > 0) {
      events.push(JSON.parse(data) as ChatEvent);
    }
  }
  return events;
}

async function streamChatEvents(
  app: ReturnType<typeof createApp>,
  body: unknown,
): Promise<ChatEvent[]> {
  const response = await chatRequest(app, body);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  return parseSseEvents(await response.text());
}

function deltaText(events: readonly ChatEvent[]): string {
  return events
    .filter((event): event is Extract<ChatEvent, { type: "delta" }> => event.type === "delta")
    .map(event => event.text)
    .join("");
}

function sessionIdOf(events: readonly ChatEvent[]): string {
  const session = events.find(
    (event): event is Extract<ChatEvent, { type: "session" }> => event.type === "session",
  );
  expect(session).toBeDefined();
  return session!.sessionId;
}

function createDemoClient(app: ReturnType<typeof createApp>) {
  return createPelenClient<DemoPelenRouter>({
    url: "http://localhost/api/trpc",
    fetch: (input, init) => {
      const request = input instanceof Request ? input : new Request(input, init);
      return Promise.resolve(app.request(request));
    },
  });
}

function storedUserMessage(content: string, attachments?: ChatAttachmentRef[]): StoredChatMessage {
  return {
    id: "user-1",
    role: "user",
    content,
    createdAt: 1,
    ...(attachments !== undefined ? { attachments } : {}),
  };
}

function routerInput(
  overrides: Partial<RouterStreamInput> & Pick<RouterStreamInput, "messages">,
): RouterStreamInput {
  return {
    router: {} as RouterStreamInput["router"],
    tools: [],
    signal: new AbortController().signal,
    onText: () => {},
    onReasoning: () => {},
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("demo managed Chat Attachments over Fetch routes", () => {
  it("uploads valid PNG, WAV and MP4 fixtures and streams them back with hardened headers", async () => {
    const app = createApp({});

    for (const fixture of FIXTURES) {
      const response = await uploadAttachment(app, fixture);
      expect(response.status).toBe(201);

      const ref = await response.json() as ChatAttachmentRef;
      expect(ref.id).toMatch(/^att_[0-9a-f]{32}$/);
      expect(ref.url).toBe(`/api/chat/attachments/${ref.id}`);
      expect(ref.name).toBe(fixture.name);
      expect(ref.mimeType).toBe(fixture.mimeType);
      expect(ref.size).toBe(fixture.bytes.byteLength);
      expect(response.headers.get("location")).toBe(`/api/chat/attachments/${ref.id}`);

      const download = await app.request(`/api/chat/attachments/${ref.id}`);
      expect(download.status).toBe(200);
      expect(download.headers.get("content-type")).toBe(fixture.mimeType);
      expect(download.headers.get("x-content-type-options")).toBe("nosniff");
      expect(download.headers.get("cache-control")).toBe("private, no-store");
      expect(download.headers.get("content-disposition")).toMatch(/^attachment;/);
      expect(new Uint8Array(await download.arrayBuffer())).toEqual(fixture.bytes);
    }
  });
});

describe("demo shared Chat Engine hydration", () => {
  it("acknowledges hydrated parts over SSE and tRPC, restores canonical refs and regenerates", async () => {
    const app = createApp({});
    const pngRef = await uploadRef(app, FIXTURES[0]!);
    const wavRef = await uploadRef(app, FIXTURES[1]!);
    const pngBase64 = base64Of(PNG_BYTES);

    // 1. SSE turn against the shared engine.
    const sseEvents = await streamChatEvents(app, {
      message: { content: "Describe the uploaded files", attachments: [pngRef, wavRef] },
    });
    const sseSessionId = sessionIdOf(sseEvents);
    const sseAck = deltaText(sseEvents);
    expect(sseAck).toContain("image");
    expect(sseAck).toContain("image/png");
    expect(sseAck).toContain(String(PNG_BYTES.byteLength));
    expect(sseAck).toMatch(/file/i);
    expect(sseAck).toContain("audio/wav");
    expect(sseAck).toContain(String(WAV_BYTES.byteLength));
    // The acknowledgement reports sizes, never the hydrated base64 payload itself.
    expect(sseAck).not.toContain(pngBase64.slice(0, 24));

    // 2. tRPC turn against the same engine instance.
    const client = createDemoClient(app);
    const trpcEvents: ChatEvent[] = [];
    for await (const event of trpcChatTransport(client)(
      { message: { content: "Describe the uploaded files over tRPC", attachments: [pngRef, wavRef] } },
      new AbortController().signal,
    )) {
      trpcEvents.push(event);
    }
    const trpcSessionId = sessionIdOf(trpcEvents);
    expect(trpcSessionId).not.toBe(sseSessionId);
    const trpcAck = deltaText(trpcEvents);
    expect(trpcAck).toContain("image/png");
    expect(trpcAck).toContain(String(PNG_BYTES.byteLength));
    expect(trpcAck).toContain("audio/wav");
    expect(trpcAck).toContain(String(WAV_BYTES.byteLength));

    // 3. Reload through the sessions route restores canonical managed refs only.
    const reloadResponse = await app.request(`/api/chat/sessions/${sseSessionId}`);
    expect(reloadResponse.status).toBe(200);
    const reload = await reloadResponse.json() as { id: string; messages: UiMessage[] };
    const reloadedUser = reload.messages.find(
      message => message.role === "user" && (message.attachments?.length ?? 0) > 0,
    );
    expect(reloadedUser?.attachments).toEqual([pngRef, wavRef]);
    expect(JSON.stringify(reload)).not.toContain("blob:");
    expect(JSON.stringify(reload)).not.toContain(pngBase64.slice(0, 24));

    // 4. The tRPC router reloads the same canonical refs from its own session.
    const trpcReload = await client.chat.getSession.query({ id: trpcSessionId });
    expect(trpcReload).not.toBeNull();
    const trpcReloadedUser = trpcReload!.messages.find(
      message => message.role === "user" && (message.attachments?.length ?? 0) > 0,
    );
    expect(trpcReloadedUser?.attachments?.map(attachment => attachment.url)).toEqual([
      pngRef.url,
      wavRef.url,
    ]);

    // 5. Regeneration rehydrates stored media instead of the incoming message.
    const regenerated = await streamChatEvents(app, {
      sessionId: sseSessionId,
      message: { content: "Describe the uploaded files" },
      regenerate: true,
    });
    expect(sessionIdOf(regenerated)).toBe(sseSessionId);
    const regeneratedAck = deltaText(regenerated);
    expect(regeneratedAck).toContain("image/png");
    expect(regeneratedAck).toContain(String(PNG_BYTES.byteLength));
    expect(regeneratedAck).toContain("audio/wav");
    expect(regeneratedAck).toContain(String(WAV_BYTES.byteLength));
  });

  it("forwards the complete RouterStreamInput, including attachmentParts, to the live fallback", async () => {
    const fallback = vi.fn<RouterStreamAdapter>(async () => ({
      text: "live reply",
      reasoning: "",
      toolCalls: [],
      finish: "stop",
    }));
    const adapter = createDemoCardStreamAdapter(fallback, "live");

    const pngRef = { id: `att_${"a".repeat(32)}`, name: "pixel.png", mimeType: "image/png", size: PNG_BYTES.byteLength };
    const parts = new Map<string, ContentPart>([
      [pngRef.id, { type: "image", mediaType: "image/png", source: { type: "base64", data: base64Of(PNG_BYTES) } }],
    ]);
    const input = routerInput({
      messages: [storedUserMessage("What is in this image?", [pngRef])],
      attachmentParts: parts,
    });

    const turn = await adapter(input);

    expect(fallback).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledWith(input);
    const forwarded = fallback.mock.calls[0]![0];
    expect(forwarded).toBe(input);
    expect(forwarded.attachmentParts).toBe(parts);
    expect(forwarded.messages).toBe(input.messages);
    expect(turn.text).toBe("live reply");
  });

  it("acknowledges hydrated attachment parts deterministically in mock mode", async () => {
    const fallback = vi.fn<RouterStreamAdapter>(async () => {
      throw new Error("mock attachment turns must not reach the mock provider");
    });
    const adapter = createDemoCardStreamAdapter(fallback, "mock");

    const pngRef = { id: `att_${"b".repeat(32)}`, name: "pixel.png", mimeType: "image/png", size: PNG_BYTES.byteLength };
    const wavRef = { id: `att_${"c".repeat(32)}`, name: "chime.wav", mimeType: "audio/wav", size: WAV_BYTES.byteLength };
    const parts = new Map<string, ContentPart>([
      [pngRef.id, { type: "image", mediaType: "image/png", source: { type: "base64", data: base64Of(PNG_BYTES) } }],
      [wavRef.id, {
        type: "file",
        mediaType: "audio/wav",
        filename: "chime.wav",
        source: { type: "base64", data: base64Of(WAV_BYTES) },
      }],
    ]);
    const chunks: string[] = [];
    const input = routerInput({
      messages: [storedUserMessage("Describe these uploads", [pngRef, wavRef])],
      attachmentParts: parts,
      onText: text => chunks.push(text),
    });

    const turn = await adapter(input);

    expect(fallback).not.toHaveBeenCalled();
    expect(turn.finish).toBe("stop");
    expect(turn.toolCalls).toEqual([]);
    expect(chunks.join("")).toBe(turn.text);
    expect(turn.text).toContain("image");
    expect(turn.text).toContain("image/png");
    expect(turn.text).toContain(String(PNG_BYTES.byteLength));
    expect(turn.text).toMatch(/file/i);
    expect(turn.text).toContain("audio/wav");
    expect(turn.text).toContain(String(WAV_BYTES.byteLength));
    expect(turn.text).not.toContain(base64Of(PNG_BYTES).slice(0, 24));
  });

  it("still scripts legacy demo card prompts through the mock adapter", async () => {
    const fallback = vi.fn<RouterStreamAdapter>(async () => {
      throw new Error("legacy card prompts must not reach the fallback adapter");
    });
    const adapter = createDemoCardStreamAdapter(fallback, "mock");
    const user = storedUserMessage(DEMO_START_PROMPT);

    const toolTurn = await adapter(routerInput({ messages: [user] }));
    expect(toolTurn.finish).toBe("tool_calls");
    expect(toolTurn.toolCalls).toHaveLength(1);
    expect(toolTurn.text).toBe("");
    expect(fallback).not.toHaveBeenCalled();

    const call = toolTurn.toolCalls[0]!;
    const finalTurn = await adapter(routerInput({
      messages: [
        user,
        { id: "tool-1", role: "tool", content: "done", toolCallId: call.id, createdAt: 2 },
      ],
    }));
    expect(finalTurn.finish).toBe("stop");
    expect(finalTurn.text).toBe("The example job finished.");
    expect(fallback).not.toHaveBeenCalled();
  });
});

describe("demo attachment retention and deletion semantics", () => {
  it("keeps attachments after session deletion and rejects turns that reference a deleted attachment", async () => {
    const app = createApp({});
    const ref = await uploadRef(app, FIXTURES[0]!);

    const events = await streamChatEvents(app, {
      message: { content: "Keep this file around", attachments: [ref] },
    });
    const sessionId = sessionIdOf(events);

    const deletedSession = await app.request(`/api/chat/sessions/${sessionId}`, { method: "DELETE" });
    expect(deletedSession.status).toBe(200);
    expect(await deletedSession.json()).toEqual({ deleted: true });

    // Session deletion never deletes the shared Chat Attachment.
    const stillStored = await app.request(`/api/chat/attachments/${ref.id}`);
    expect(stillStored.status).toBe(200);
    expect(new Uint8Array(await stillStored.arrayBuffer())).toEqual(PNG_BYTES);

    const deletedAttachment = await app.request(`/api/chat/attachments/${ref.id}`, { method: "DELETE" });
    expect(deletedAttachment.status).toBe(204);

    const missing = await app.request(`/api/chat/attachments/${ref.id}`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: "not_found", retryable: false },
    });

    const rejected = await chatRequest(app, {
      message: { content: "This reference is gone", attachments: [ref] },
    });
    expect(rejected.status).toBe(404);
    expect(rejected.headers.get("content-type")).toContain("application/json");
    const body = await rejected.json() as { error: { code: string; message: string; retryable: boolean } };
    expect(body.error.code).toBe("bad_request");
    expect(body.error.message).toMatch(/unavailable/i);
    expect(body.error.retryable).toBe(false);
  });
});

describe("demo client voice conversion and managed uploads", () => {
  it("normalizes recorder MIME parameters into uploadable audio files", () => {
    const webm = voiceAttachmentFile(new Blob(["webm-bytes"], { type: "audio/webm;codecs=opus" }), 1_700_000_000_000);
    expect(webm).toBeInstanceOf(File);
    expect(webm.type).toBe("audio/webm");
    expect(webm.name).toBe("voice-note-1700000000000.webm");
    expect(webm.size).toBe("webm-bytes".length);

    const ogg = voiceAttachmentFile(new Blob(["ogg-bytes"], { type: "audio/ogg;codecs=opus" }), 42);
    expect(ogg.type).toBe("audio/ogg");
    expect(ogg.name).toBe("voice-note-42.ogg");

    // Unsupported recorder MIME types stay visible so client validation can reject them.
    const unsupported = voiceAttachmentFile(new Blob(["mp4"], { type: "audio/mp4;codecs=mp4a.40.2" }), 7);
    expect(unsupported.type).toBe("audio/mp4;codecs=mp4a.40.2");

    // Prototype property names must never match supported audio extensions.
    const proto = voiceAttachmentFile(new Blob(["x"], { type: "constructor" }), 99);
    expect(proto.name).toBe("voice-note-99.audio");
    expect(proto.type).toBe("constructor");
  });

  it("uploads managed attachments through the demo app, snapshots canonical refs and reloads them", async () => {
    const app = createApp({});
    const appFetch: typeof fetch = (input, init) => {
      const url = typeof input === "string" || input instanceof URL
        ? new URL(String(input), "http://localhost").toString()
        : input;
      const request = url instanceof Request && init === undefined ? url : new Request(url, init);
      return Promise.resolve(app.request(request));
    };
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:http://localhost/demo-preview");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    await createRoot(async (dispose) => {
      const chat = createPelenChat({
        transport: sseTransport({ url: "http://localhost/api/chat", fetch: appFetch }),
        uploads: { url: "http://localhost/api/chat/attachments", fetch: appFetch },
      });
      expect(chat.uploads).toBeDefined();

      chat.uploads!.add([new File([PNG_BYTES], "pixel.png", { type: "image/png" })]);
      await vi.waitFor(() => {
        expect(chat.uploads!.canSend()).toBe(true);
      }, { timeout: 10_000 });
      expect(createObjectURL).toHaveBeenCalledTimes(1);

      const uploaded = chat.uploads!.readyRefs()[0]!;
      expect(uploaded.id).toMatch(/^att_[0-9a-f]{32}$/);
      expect(uploaded.url).toBe(`/api/chat/attachments/${uploaded.id}`);

      await chat.send("Please describe this image");

      expect(chat.sessionId()).toBeTruthy();
      const userMessage = chat.messages().find(message => message.role === "user");
      expect(userMessage?.attachments).toEqual([uploaded]);

      // The managed uploader revokes its local preview and clears the draft once sent.
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/demo-preview");
      expect(chat.uploads!.attachments()).toEqual([]);

      const assistantText = chat.messages()
        .filter(message => message.role === "assistant")
        .flatMap(message => message.parts)
        .map(part => (part.type === "text" ? part.text : ""))
        .join("");
      expect(assistantText).toContain("image/png");

      // Reloading the stored session restores canonical server URLs, never blob URLs.
      const reloadResponse = await app.request(`/api/chat/sessions/${chat.sessionId()}`);
      expect(reloadResponse.status).toBe(200);
      const reload = await reloadResponse.json() as { id: string; messages: UiMessage[] };
      chat.loadSession(reload.id, reload.messages);

      const reloadedUser = chat.messages().find(message => message.role === "user");
      expect(reloadedUser?.attachments?.[0]?.url).toBe(`/api/chat/attachments/${uploaded.id}`);
      expect(JSON.stringify(chat.messages())).not.toContain("blob:");
      dispose();
    });
  }, 30_000);
});

describe("demo tRPC client streaming, usage ledger, and demo assets", () => {
  it("streams chat events over trpcChatTransport, records usage in aiSettings, and serves safe demo assets", async () => {
    const app = createApp({});
    const client = createPelenClient<DemoPelenRouter>({
      url: "http://localhost/api/trpc",
      fetch: (input, init) => {
        const req = input instanceof Request ? input : new Request(input, init);
        return Promise.resolve(app.request(req));
      },
    });

    const transport = trpcChatTransport(client);
    const events: ChatEvent[] = [];
    for await (const event of transport(
      { message: { content: "Generate a demo asset and TypeScript snippet" } },
      new AbortController().signal,
    )) {
      events.push(event);
    }

    expect(events.some(e => e.type === "session")).toBe(true);
    expect(events.some(e => e.type === "tool_call" && e.activityLabel === "Generating demo asset")).toBe(true);
    expect(events.some(e => e.type === "media" && e.media.url === "/api/demo-assets/pelen-preview.svg")).toBe(true);
    expect(events.some(e => e.type === "done")).toBe(true);

    const deltaText = events
      .filter((e): e is Extract<ChatEvent, { type: "delta" }> => e.type === "delta")
      .map(e => e.text)
      .join("");
    expect(deltaText).toContain("```ts");
    expect(deltaText).not.toContain("<think>");

    const settings = await trpcAiSettingsClient(client).get();
    const mockProvider = settings.providers.find(p => p.id === "mock");
    expect(mockProvider?.usage?.requests).toBeGreaterThanOrEqual(2);

    const svgRes = await app.request("/api/demo-assets/pelen-preview.svg");
    expect(svgRes.status).toBe(200);
    expect(svgRes.headers.get("content-type")).toContain("image/svg+xml");
    expect(svgRes.headers.get("content-security-policy")).toContain("sandbox");

    const wavRes = await app.request("/api/demo-assets/ambient-chime.wav");
    expect(wavRes.status).toBe(200);
    expect(wavRes.headers.get("content-type")).toBe("audio/wav");

    const missingRes = await app.request("/api/demo-assets/nonexistent.svg");
    expect(missingRes.status).toBe(404);
  });
});
