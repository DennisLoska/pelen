import { render } from "@solidjs/testing-library";
import { createRoot } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ChatAttachmentUploadError,
  DEFAULT_ATTACHMENT_ACCEPT,
  scriptedReply,
  type ChatAttachmentRef,
  type ChatRequest,
} from "../../src/chat/index.js";
import {
  PelenApiProvider,
  createPelenChat,
  type ChatUploads,
  type ComposerAttachment,
  type CreatePelenChatOptions,
  type PelenChat,
} from "../../src/ui/index.js";

// --- Object URL spies -------------------------------------------------------

const createObjectURL = vi.fn<(blob: Blob | MediaSource) => string>();
const revokeObjectURL = vi.fn<(url: string) => void>();
const originalCreateObjectURL: typeof URL.createObjectURL | undefined = URL.createObjectURL;
const originalRevokeObjectURL: typeof URL.revokeObjectURL | undefined = URL.revokeObjectURL;
let previewCounter = 0;

beforeEach(() => {
  previewCounter = 0;
  createObjectURL.mockReset();
  createObjectURL.mockImplementation(() => `blob:preview-${(previewCounter += 1)}`);
  revokeObjectURL.mockReset();
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: revokeObjectURL,
  });
});

afterEach(() => {
  if (originalCreateObjectURL === undefined) {
    delete (URL as unknown as Record<string, unknown>)["createObjectURL"];
  } else {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: originalCreateObjectURL,
    });
  }
  if (originalRevokeObjectURL === undefined) {
    delete (URL as unknown as Record<string, unknown>)["revokeObjectURL"];
  } else {
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: originalRevokeObjectURL,
    });
  }
  vi.unstubAllGlobals();
});

// --- Fixtures and helpers ---------------------------------------------------

function makeFile(name: string, type: string, size = 8): File {
  const file = new File([new Uint8Array(Math.min(size, 8))], name, { type });
  Object.defineProperty(file, "size", { configurable: true, value: size });
  return file;
}

let refCounter = 0;

function managedId(): string {
  refCounter += 1;
  return `att_${refCounter.toString(16).padStart(32, "0")}`;
}

function canonicalRef(file: File): ChatAttachmentRef {
  const id = managedId();
  return {
    id,
    name: file.name,
    mimeType: file.type,
    size: file.size,
    url: `/api/chat/attachments/${id}`,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface UploadHandle {
  file: File;
  signal: AbortSignal;
  onProgress: (fraction: number) => void;
  resolve: (ref: ChatAttachmentRef) => void;
  reject: (error: unknown) => void;
}

function deferredUploads() {
  const calls: UploadHandle[] = [];
  const upload = vi.fn(
    (file: File, options: { signal: AbortSignal; onProgress: (fraction: number) => void }) => {
      const result = deferred<ChatAttachmentRef>();
      calls.push({
        file,
        signal: options.signal,
        onProgress: options.onProgress,
        resolve: result.resolve,
        reject: result.reject,
      });
      return result.promise;
    },
  );
  return { upload, calls };
}

function recordingTransport() {
  const requests: ChatRequest[] = [];
  const transport = vi.fn(async function* (req: ChatRequest) {
    requests.push(req);
    yield* scriptedReply("ok", { sessionId: "s1", messageId: `m${requests.length}` });
  });
  return { transport, requests };
}

function pendingFetch() {
  return vi.fn<typeof fetch>(() => new Promise<Response>(() => undefined));
}

function deleteFetch() {
  return vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
}

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function mount(options: CreatePelenChatOptions): { chat: PelenChat; dispose: () => void } {
  let dispose!: () => void;
  const chat = createRoot((d) => {
    dispose = d;
    return createPelenChat(options);
  });
  return { chat, dispose };
}

function uploadsOf(chat: PelenChat): ChatUploads {
  if (chat.uploads === undefined) {
    throw new Error("chat.uploads is undefined");
  }
  return chat.uploads;
}

function chips(chat: PelenChat): ComposerAttachment[] {
  return uploadsOf(chat).attachments();
}

function statuses(chat: PelenChat): string[] {
  return chips(chat).map((chip) => chip.status);
}

// --- Tests ------------------------------------------------------------------

describe("managed chat uploads", () => {
  it("is opt-in: no uploads controller without uploads options", () => {
    const { transport } = recordingTransport();
    const { chat, dispose } = mount({ transport });
    expect(chat.uploads).toBeUndefined();
    dispose();
  });

  describe("apiBase resolution", () => {
    it("prefers the upload options apiBase over opts.apiBase even with a custom transport", async () => {
      const { transport } = recordingTransport();
      const fetchSpy = pendingFetch();
      const { chat, dispose } = mount({
        transport,
        apiBase: "/opt",
        uploads: { apiBase: "/up", fetch: fetchSpy },
      });
      uploadsOf(chat).add([makeFile("a.png", "image/png")]);
      await flush();
      expect(String(fetchSpy.mock.calls[0]?.[0])).toBe("/up/chat/attachments");
      expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe("POST");
      dispose();
    });

    it("falls back to opts.apiBase", async () => {
      const { transport } = recordingTransport();
      const fetchSpy = pendingFetch();
      vi.stubGlobal("fetch", fetchSpy);
      const { chat, dispose } = mount({ transport, apiBase: "/opt", uploads: true });
      uploadsOf(chat).add([makeFile("a.png", "image/png")]);
      await flush();
      expect(String(fetchSpy.mock.calls[0]?.[0])).toBe("/opt/chat/attachments");
      dispose();
    });

    it("falls back to the Pelen API Context", async () => {
      const fetchSpy = pendingFetch();
      vi.stubGlobal("fetch", fetchSpy);
      const { transport } = recordingTransport();
      let chat!: PelenChat;
      render(() => (
        <PelenApiProvider apiBase="/ctx">
          {(() => {
            chat = createPelenChat({ transport, uploads: true });
            return null;
          })()}
        </PelenApiProvider>
      ));
      uploadsOf(chat).add([makeFile("a.png", "image/png")]);
      await flush();
      expect(String(fetchSpy.mock.calls[0]?.[0])).toBe("/ctx/chat/attachments");
    });

    it("falls back to /api", async () => {
      const fetchSpy = pendingFetch();
      vi.stubGlobal("fetch", fetchSpy);
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: true });
      uploadsOf(chat).add([makeFile("a.png", "image/png")]);
      await flush();
      expect(String(fetchSpy.mock.calls[0]?.[0])).toBe("/api/chat/attachments");
      dispose();
    });
  });

  describe("queue and concurrency", () => {
    it("starts two uploads by default, queues the rest in FIFO order, and advances as each finishes", async () => {
      const { upload, calls } = deferredUploads();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload } });
      const files = [
        makeFile("a.png", "image/png"),
        makeFile("b.png", "image/png"),
        makeFile("c.png", "image/png"),
        makeFile("d.png", "image/png"),
      ];
      uploadsOf(chat).add(files);

      expect(statuses(chat)).toEqual(["uploading", "uploading", "queued", "queued"]);
      expect(calls.map((call) => call.file.name)).toEqual(["a.png", "b.png"]);

      const refA = canonicalRef(files[0]!);
      calls[0]!.resolve(refA);
      await flush();
      expect(statuses(chat)).toEqual(["ready", "uploading", "uploading", "queued"]);
      expect(calls.map((call) => call.file.name)).toEqual(["a.png", "b.png", "c.png"]);

      const readyChip = chips(chat)[0]!;
      expect(readyChip.ref).toEqual(refA);
      expect(readyChip.url).toBe(refA.url);
      expect(readyChip.previewUrl).toMatch(/^blob:/);
      expect(readyChip.ref?.url).not.toMatch(/^blob:/);

      calls[1]!.resolve(canonicalRef(files[1]!));
      calls[2]!.resolve(canonicalRef(files[2]!));
      await flush();
      expect(calls.map((call) => call.file.name)).toEqual(["a.png", "b.png", "c.png", "d.png"]);

      calls[3]!.resolve(canonicalRef(files[3]!));
      await flush();
      expect(statuses(chat)).toEqual(["ready", "ready", "ready", "ready"]);
      dispose();
    });

    it("accepts the default MIME allowlist and narrows it when configured", () => {
      const { transport } = recordingTransport();
      const defaultChat = mount({ transport, uploads: { upload: deferredUploads().upload } });
      expect(uploadsOf(defaultChat.chat).accept()).toBe(DEFAULT_ATTACHMENT_ACCEPT);
      defaultChat.dispose();

      const narrowedChat = mount({
        transport,
        uploads: { upload: deferredUploads().upload, allowedMimeTypes: ["image/png"] },
      });
      expect(uploadsOf(narrowedChat.chat).accept()).toBe("image/png");
      narrowedChat.dispose();
    });
  });

  describe("client pre-validation", () => {
    it("rejects a disallowed MIME type without uploading, fetching, or creating a preview", () => {
      const { upload } = deferredUploads();
      const fetchSpy = pendingFetch();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload, fetch: fetchSpy } });
      uploadsOf(chat).add([makeFile("a.svg", "image/svg+xml")]);

      const [chip] = chips(chat);
      expect(chip?.status).toBe("error");
      expect(chip?.error).toMatch(/type|support/i);
      expect(upload).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(createObjectURL).not.toHaveBeenCalled();

      uploadsOf(chat).remove(chip!.id);
      expect(chips(chat)).toHaveLength(0);
      dispose();
    });

    it("rejects an empty file", () => {
      const { upload } = deferredUploads();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload } });
      uploadsOf(chat).add([makeFile("empty.png", "image/png", 0)]);

      const [chip] = chips(chat);
      expect(chip?.status).toBe("error");
      expect(chip?.error).toMatch(/empty/i);
      expect(upload).not.toHaveBeenCalled();
      expect(createObjectURL).not.toHaveBeenCalled();
      dispose();
    });

    it("rejects a file larger than maxFileBytes", () => {
      const { upload } = deferredUploads();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({
        transport,
        uploads: { upload, maxFileBytes: 10 },
      });
      uploadsOf(chat).add([makeFile("big.png", "image/png", 20)]);

      const [chip] = chips(chat);
      expect(chip?.status).toBe("error");
      expect(chip?.error).toMatch(/size|byte|large/i);
      expect(upload).not.toHaveBeenCalled();
      expect(createObjectURL).not.toHaveBeenCalled();
      dispose();
    });

    it("rejects a file beyond maxAttachmentsPerMessage and preserves the valid queue", () => {
      const { upload, calls } = deferredUploads();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({
        transport,
        uploads: { upload, maxAttachmentsPerMessage: 2 },
      });
      uploadsOf(chat).add([
        makeFile("a.png", "image/png"),
        makeFile("b.png", "image/png"),
        makeFile("c.png", "image/png"),
      ]);

      expect(statuses(chat)).toEqual(["uploading", "uploading", "error"]);
      expect(chips(chat)[2]?.error).toMatch(/limit|max|attach/i);
      expect(upload).toHaveBeenCalledTimes(2);
      expect(calls).toHaveLength(2);
      expect(createObjectURL).toHaveBeenCalledTimes(2);

      uploadsOf(chat).remove(chips(chat)[2]!.id);
      expect(statuses(chat)).toEqual(["uploading", "uploading"]);
      dispose();
    });

    it("rejects a file that would exceed maxMessageBytes and preserves the valid queue", () => {
      const { upload, calls } = deferredUploads();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({
        transport,
        uploads: { upload, maxFileBytes: 10, maxMessageBytes: 15 },
      });
      uploadsOf(chat).add([
        makeFile("a.png", "image/png", 10),
        makeFile("b.png", "image/png", 10),
      ]);

      expect(statuses(chat)).toEqual(["uploading", "error"]);
      expect(chips(chat)[1]?.error).toMatch(/limit|max|size|total/i);
      expect(upload).toHaveBeenCalledTimes(1);
      expect(calls).toHaveLength(1);
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      dispose();
    });

    it("throws at construction for invalid numeric options", () => {
      const { transport } = recordingTransport();
      expect(() => mount({ transport, uploads: { concurrency: 0 } })).toThrow();
      expect(() => mount({ transport, uploads: { maxAttachmentsPerMessage: 33 } })).toThrow();
      expect(() =>
        mount({ transport, uploads: { maxFileBytes: 100, maxMessageBytes: 50 } }),
      ).toThrow();
    });
  });

  describe("custom upload and remove overrides", () => {
    it("reports custom upload progress and uses a custom remove override", async () => {
      const { upload, calls } = deferredUploads();
      const remove = vi.fn<(ref: ChatAttachmentRef) => Promise<void>>(async () => undefined);
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload, remove } });
      const file = makeFile("a.png", "image/png");
      uploadsOf(chat).add([file]);

      calls[0]!.onProgress(0.5);
      expect(chips(chat)[0]?.progress).toBe(0.5);

      const ref = canonicalRef(file);
      calls[0]!.resolve(ref);
      await flush();
      expect(chips(chat)[0]?.status).toBe("ready");
      expect(chips(chat)[0]?.progress).toBe(1);

      const id = chips(chat)[0]!.id;
      uploadsOf(chat).remove(id);
      await flush();
      expect(remove).toHaveBeenCalledTimes(1);
      const removedRef = remove.mock.calls[0]?.[0] as ChatAttachmentRef | undefined;
      expect(removedRef).toMatchObject({ id: ref.id, url: ref.url });
      expect(chips(chat)).toHaveLength(0);
      dispose();
    });
  });

  describe("readiness and send gating", () => {
    it("blocks sending while an attachment is still uploading", async () => {
      const { upload, calls } = deferredUploads();
      const { transport, requests } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload } });
      const first = makeFile("a.png", "image/png");
      const second = makeFile("b.png", "image/png");
      uploadsOf(chat).add([first, second]);
      calls[0]!.resolve(canonicalRef(first));
      await flush();
      expect(statuses(chat)).toEqual(["ready", "uploading"]);
      expect(uploadsOf(chat).canSend()).toBe(false);

      await chat.send("hello");
      expect(transport).not.toHaveBeenCalled();
      expect(requests).toHaveLength(0);
      expect(chat.messages()).toHaveLength(0);
      dispose();
    });

    it("blocks sending while an attachment is queued", async () => {
      const { upload } = deferredUploads();
      const { transport, requests } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload, concurrency: 1 } });
      uploadsOf(chat).add([makeFile("a.png", "image/png"), makeFile("b.png", "image/png")]);
      expect(statuses(chat)).toEqual(["uploading", "queued"]);
      expect(uploadsOf(chat).canSend()).toBe(false);

      await chat.send("hello");
      expect(transport).not.toHaveBeenCalled();
      expect(requests).toHaveLength(0);
      dispose();
    });

    it("blocks sending while an attachment is in error", async () => {
      const { upload, calls } = deferredUploads();
      const { transport, requests } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload } });
      const first = makeFile("a.png", "image/png");
      const second = makeFile("b.png", "image/png");
      uploadsOf(chat).add([first, second]);
      calls[0]!.resolve(canonicalRef(first));
      calls[1]!.reject(new Error("network down"));
      await flush();
      expect(statuses(chat)).toEqual(["ready", "error"]);
      expect(uploadsOf(chat).canSend()).toBe(false);

      await chat.send("hello");
      expect(transport).not.toHaveBeenCalled();
      expect(requests).toHaveLength(0);
      dispose();
    });

    it("sends canonical refs only, clears the queue, revokes previews, and never deletes submitted assets", async () => {
      const { upload, calls } = deferredUploads();
      const { transport, requests } = recordingTransport();
      const fetchSpy = deleteFetch();
      const { chat, dispose } = mount({ transport, uploads: { upload, fetch: fetchSpy } });
      const first = makeFile("a.png", "image/png");
      const second = makeFile("b.png", "image/png");
      uploadsOf(chat).add([first, second]);
      const refA = canonicalRef(first);
      const refB = canonicalRef(second);
      calls[0]!.resolve(refA);
      calls[1]!.resolve(refB);
      await flush();

      expect(uploadsOf(chat).canSend()).toBe(true);
      await chat.send("describe");

      expect(transport).toHaveBeenCalledTimes(1);
      const request = requests[0]!;
      expect(request.message.content).toBe("describe");
      expect(request.message.attachments).toEqual([refA, refB]);
      expect(JSON.stringify(request)).not.toContain("blob:");
      expect(JSON.stringify(chat.messages())).not.toContain("blob:");
      expect(uploadsOf(chat).attachments()).toHaveLength(0);
      expect(revokeObjectURL).toHaveBeenCalledTimes(2);
      expect(fetchSpy).not.toHaveBeenCalled();
      dispose();
    });

    it("sends attachment-only messages", async () => {
      const { upload, calls } = deferredUploads();
      const { transport, requests } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload } });
      const file = makeFile("a.png", "image/png");
      uploadsOf(chat).add([file]);
      const ref = canonicalRef(file);
      calls[0]!.resolve(ref);
      await flush();

      await chat.send("");
      expect(transport).toHaveBeenCalledTimes(1);
      expect(requests[0]?.message.content).toBe("");
      expect(requests[0]?.message.attachments).toEqual([ref]);
      expect(uploadsOf(chat).attachments()).toHaveLength(0);
      dispose();
    });

    it("keeps pending ready drafts on an explicit text-only send", async () => {
      const { upload, calls } = deferredUploads();
      const { transport, requests } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload } });
      const file = makeFile("a.png", "image/png");
      uploadsOf(chat).add([file]);
      calls[0]!.resolve(canonicalRef(file));
      await flush();

      await chat.send("follow up", []);
      expect(transport).toHaveBeenCalledTimes(1);
      expect(requests[0]?.message.attachments ?? []).toEqual([]);
      expect(statuses(chat)).toEqual(["ready"]);
      expect(revokeObjectURL).not.toHaveBeenCalled();
      dispose();
    });

    it("blocks explicit send referencing managed ready refs while another upload is uploading or queued", async () => {
      const { upload, calls } = deferredUploads();
      const { transport, requests } = recordingTransport();
      const fetchSpy = deleteFetch();
      const { chat, dispose } = mount({
        transport,
        uploads: { upload, fetch: fetchSpy, concurrency: 1 },
      });
      const first = makeFile("a.png", "image/png");
      const second = makeFile("b.png", "image/png");
      const third = makeFile("c.png", "image/png");
      uploadsOf(chat).add([first, second, third]);
      const refA = canonicalRef(first);
      calls[0]!.resolve(refA);
      await flush();
      expect(statuses(chat)).toEqual(["ready", "uploading", "queued"]);
      expect(uploadsOf(chat).canSend()).toBe(false);

      await chat.send("partial readyRefs", uploadsOf(chat).readyRefs());
      await chat.send("partial subset", [refA]);
      expect(transport).not.toHaveBeenCalled();
      expect(requests).toHaveLength(0);
      expect(chat.messages()).toHaveLength(0);
      expect(chips(chat).map((chip) => chip.name)).toEqual(["a.png", "b.png", "c.png"]);
      expect(statuses(chat)).toEqual(["ready", "uploading", "queued"]);
      expect(revokeObjectURL).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      dispose();
    });

    it("blocks explicit send referencing managed ready refs while another upload has failed", async () => {
      const { upload, calls } = deferredUploads();
      const { transport, requests } = recordingTransport();
      const fetchSpy = deleteFetch();
      const { chat, dispose } = mount({
        transport,
        uploads: { upload, fetch: fetchSpy },
      });
      const first = makeFile("a.png", "image/png");
      const second = makeFile("b.png", "image/png");
      uploadsOf(chat).add([first, second]);
      const refA = canonicalRef(first);
      calls[0]!.resolve(refA);
      calls[1]!.reject(new Error("network down"));
      await flush();
      expect(statuses(chat)).toEqual(["ready", "error"]);
      expect(uploadsOf(chat).canSend()).toBe(false);

      await chat.send("partial readyRefs", uploadsOf(chat).readyRefs());
      await chat.send("partial subset", [refA]);
      expect(transport).not.toHaveBeenCalled();
      expect(requests).toHaveLength(0);
      expect(chat.messages()).toHaveLength(0);
      expect(chips(chat).map((chip) => chip.name)).toEqual(["a.png", "b.png"]);
      expect(statuses(chat)).toEqual(["ready", "error"]);
      expect(revokeObjectURL).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      dispose();
    });

    it("allows independent external ref and empty-array sends while managed uploads are uploading or failed", async () => {
      const { upload, calls } = deferredUploads();
      const { transport, requests } = recordingTransport();
      const fetchSpy = deleteFetch();
      const { chat, dispose } = mount({
        transport,
        uploads: { upload, fetch: fetchSpy },
      });
      const first = makeFile("a.png", "image/png");
      const second = makeFile("b.png", "image/png");
      uploadsOf(chat).add([first, second]);
      const refA = canonicalRef(first);
      calls[0]!.resolve(refA);
      await flush();
      expect(statuses(chat)).toEqual(["ready", "uploading"]);
      expect(uploadsOf(chat).canSend()).toBe(false);

      const externalRef: ChatAttachmentRef = {
        id: "ext-attachment-1",
        name: "external.png",
        mimeType: "image/png",
        size: 16,
        url: "https://cdn.example.com/external.png",
      };

      await chat.send("external while uploading", [externalRef]);
      await chat.send("text-only while uploading", []);
      expect(transport).toHaveBeenCalledTimes(2);
      expect(requests[0]?.message.attachments).toEqual([externalRef]);
      expect(requests[1]?.message.attachments ?? []).toEqual([]);
      expect(statuses(chat)).toEqual(["ready", "uploading"]);
      expect(revokeObjectURL).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();

      calls[1]!.reject(new Error("upload failed"));
      await flush();
      expect(statuses(chat)).toEqual(["ready", "error"]);
      expect(uploadsOf(chat).canSend()).toBe(false);

      await chat.send("external while failed", [externalRef]);
      await chat.send("text-only while failed", []);
      expect(transport).toHaveBeenCalledTimes(4);
      expect(requests[2]?.message.attachments).toEqual([externalRef]);
      expect(requests[3]?.message.attachments ?? []).toEqual([]);
      expect(statuses(chat)).toEqual(["ready", "error"]);
      expect(revokeObjectURL).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      dispose();
    });

    it("consumes only submitted ready entries when sending a subset once all queue items are ready", async () => {
      const { upload, calls } = deferredUploads();
      const { transport, requests } = recordingTransport();
      const fetchSpy = deleteFetch();
      const { chat, dispose } = mount({
        transport,
        uploads: { upload, fetch: fetchSpy, concurrency: 2 },
      });
      const first = makeFile("a.png", "image/png");
      const second = makeFile("b.png", "image/png");
      const third = makeFile("c.png", "image/png");
      uploadsOf(chat).add([first, second, third]);
      const refA = canonicalRef(first);
      const refB = canonicalRef(second);
      const refC = canonicalRef(third);
      calls[0]!.resolve(refA);
      calls[1]!.resolve(refB);
      await flush();
      calls[2]!.resolve(refC);
      await flush();
      expect(statuses(chat)).toEqual(["ready", "ready", "ready"]);
      expect(uploadsOf(chat).canSend()).toBe(true);
      const previewA = chips(chat)[0]!.previewUrl;
      const previewB = chips(chat)[1]!.previewUrl;
      const previewC = chips(chat)[2]!.previewUrl;

      await chat.send("subset only", [refA]);
      expect(transport).toHaveBeenCalledTimes(1);
      expect(requests[0]?.message.attachments).toEqual([refA]);
      expect(chips(chat).map((chip) => chip.name)).toEqual(["b.png", "c.png"]);
      expect(statuses(chat)).toEqual(["ready", "ready"]);
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith(previewA);
      expect(fetchSpy).not.toHaveBeenCalled();

      // Reset deletes only the unsent ready drafts, never the submitted refA.
      chat.reset();
      await flush();
      expect(chips(chat)).toHaveLength(0);
      expect(revokeObjectURL).toHaveBeenCalledTimes(3);
      expect(revokeObjectURL).toHaveBeenCalledWith(previewB);
      expect(revokeObjectURL).toHaveBeenCalledWith(previewC);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      const deletedUrls = fetchSpy.mock.calls.map((call) => String(call[0])).sort();
      expect(deletedUrls).toEqual(
        [`/api/chat/attachments/${refB.id}`, `/api/chat/attachments/${refC.id}`].sort(),
      );
      dispose();
    });

    it("does not delete subset-submitted assets on loadSession or disposal", async () => {
      const { upload, calls } = deferredUploads();
      const { transport } = recordingTransport();
      const fetchSpy = deleteFetch();
      const { chat, dispose } = mount({ transport, uploads: { upload, fetch: fetchSpy } });
      const first = makeFile("a.png", "image/png");
      const second = makeFile("b.png", "image/png");
      uploadsOf(chat).add([first, second]);
      const refA = canonicalRef(first);
      const refB = canonicalRef(second);
      calls[0]!.resolve(refA);
      calls[1]!.resolve(refB);
      await flush();

      await chat.send("only a", [refA]);
      expect(fetchSpy).not.toHaveBeenCalled();

      chat.loadSession("s2", []);
      await flush();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(`/api/chat/attachments/${refB.id}`);

      dispose();
      await flush();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it("consumes all submitted ready entries when sent in a different order", async () => {
      const { upload, calls } = deferredUploads();
      const { transport, requests } = recordingTransport();
      const fetchSpy = deleteFetch();
      const { chat, dispose } = mount({ transport, uploads: { upload, fetch: fetchSpy } });
      const first = makeFile("a.png", "image/png");
      const second = makeFile("b.png", "image/png");
      uploadsOf(chat).add([first, second]);
      const refA = canonicalRef(first);
      const refB = canonicalRef(second);
      calls[0]!.resolve(refA);
      calls[1]!.resolve(refB);
      await flush();

      await chat.send("reordered", [refB, refA]);
      expect(transport).toHaveBeenCalledTimes(1);
      expect(requests[0]?.message.attachments).toEqual([refB, refA]);
      expect(chips(chat)).toHaveLength(0);
      expect(revokeObjectURL).toHaveBeenCalledTimes(2);
      expect(fetchSpy).not.toHaveBeenCalled();

      chat.reset();
      await flush();
      expect(fetchSpy).not.toHaveBeenCalled();

      dispose();
      await flush();
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe("removal, abort and retry", () => {
    it("never starts a queued upload that is removed first", async () => {
      const { upload, calls } = deferredUploads();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload, concurrency: 1 } });
      const first = makeFile("a.png", "image/png");
      const second = makeFile("b.png", "image/png");
      uploadsOf(chat).add([first, second]);
      expect(statuses(chat)).toEqual(["uploading", "queued"]);

      uploadsOf(chat).remove(chips(chat)[1]!.id);
      expect(chips(chat)).toHaveLength(1);

      calls[0]!.resolve(canonicalRef(first));
      await flush();
      expect(upload).toHaveBeenCalledTimes(1);
      expect(statuses(chat)).toEqual(["ready"]);
      dispose();
    });

    it("aborts an uploading item and revokes its preview", () => {
      const { upload, calls } = deferredUploads();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload } });
      uploadsOf(chat).add([makeFile("a.png", "image/png")]);
      const chip = chips(chat)[0]!;
      expect(chip.previewUrl).toMatch(/^blob:/);

      uploadsOf(chat).remove(chip.id);
      expect(calls[0]!.signal.aborted).toBe(true);
      expect(revokeObjectURL).toHaveBeenCalledWith(chip.previewUrl);
      expect(chips(chat)).toHaveLength(0);
      dispose();
    });

    it("deletes and revokes an unsent ready item on removal", async () => {
      const { upload, calls } = deferredUploads();
      const fetchSpy = deleteFetch();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload, fetch: fetchSpy } });
      const file = makeFile("a.png", "image/png");
      uploadsOf(chat).add([file]);
      const ref = canonicalRef(file);
      calls[0]!.resolve(ref);
      await flush();
      const chip = chips(chat)[0]!;

      uploadsOf(chat).remove(chip.id);
      await flush();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(`/api/chat/attachments/${ref.id}`);
      expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe("DELETE");
      expect(revokeObjectURL).toHaveBeenCalledWith(chip.previewUrl);
      expect(chips(chat)).toHaveLength(0);
      dispose();
    });

    it("removes a failed item without deleting it", async () => {
      const { upload, calls } = deferredUploads();
      const fetchSpy = deleteFetch();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload, fetch: fetchSpy } });
      uploadsOf(chat).add([makeFile("a.png", "image/png")]);
      calls[0]!.reject(new Error("503 Service Unavailable"));
      await flush();
      expect(statuses(chat)).toEqual(["error"]);
      expect(chips(chat)[0]?.error?.length).toBeGreaterThan(0);

      uploadsOf(chat).remove(chips(chat)[0]!.id);
      await flush();
      expect(chips(chat)).toHaveLength(0);
      expect(fetchSpy).not.toHaveBeenCalled();
      dispose();
    });

    it("reports upload failures and retries with a fresh abort controller", async () => {
      const calls: UploadHandle[] = [];
      const signals: AbortSignal[] = [];
      let attempt = 0;
      const upload = vi.fn(
        (file: File, options: { signal: AbortSignal; onProgress: (fraction: number) => void }) => {
          attempt += 1;
          signals.push(options.signal);
          if (attempt === 1) {
            return Promise.reject(new Error("503 Service Unavailable"));
          }
          const result = deferred<ChatAttachmentRef>();
          calls.push({
            file,
            signal: options.signal,
            onProgress: options.onProgress,
            resolve: result.resolve,
            reject: result.reject,
          });
          return result.promise;
        },
      );
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload } });
      const file = makeFile("a.png", "image/png");
      uploadsOf(chat).add([file]);
      await flush();
      expect(statuses(chat)).toEqual(["error"]);
      expect(chips(chat)[0]?.error?.length).toBeGreaterThan(0);

      const id = chips(chat)[0]!.id;
      uploadsOf(chat).retry(id);
      expect(["queued", "uploading"]).toContain(chips(chat)[0]?.status);
      await flush();
      expect(statuses(chat)).toEqual(["uploading"]);
      expect(signals).toHaveLength(2);
      expect(signals[1]).not.toBe(signals[0]);
      expect(signals[1]!.aborted).toBe(false);

      calls[0]!.resolve(canonicalRef(file));
      await flush();
      expect(statuses(chat)).toEqual(["ready"]);
      dispose();
    });

    it("marks permanent ChatAttachmentUploadError failures non-retryable and ignores retry(id)", async () => {
      const { upload, calls } = deferredUploads();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload } });
      uploadsOf(chat).add([makeFile("spoofed.png", "image/png")]);
      calls[0]!.reject(
        new ChatAttachmentUploadError(
          "Unsupported attachment media type.",
          415,
          "unsupported_media_type",
          false,
        ),
      );
      await flush();

      const chip = chips(chat)[0]!;
      expect(chip.status).toBe("error");
      expect(chip.retryable).toBe(false);
      expect(chip.error).toBe("Unsupported attachment media type.");

      uploadsOf(chat).retry(chip.id);
      await flush();
      expect(upload).toHaveBeenCalledTimes(1);
      expect(chips(chat)[0]?.status).toBe("error");
      expect(chips(chat)[0]?.retryable).toBe(false);
      dispose();
    });

    it("propagates non-retryable HTTP 415 rejections from default uploadChatAttachment fetch", async () => {
      const fetchSpy = vi.fn<typeof fetch>(async () =>
        new Response(
          JSON.stringify({
            error: {
              code: "unsupported_media_type",
              message: "Invalid image signature.",
              retryable: false,
            },
          }),
          { status: 415, headers: { "content-type": "application/json" } },
        ),
      );
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { fetch: fetchSpy } });
      uploadsOf(chat).add([makeFile("bad.png", "image/png")]);
      await flush();

      const chip = chips(chat)[0]!;
      expect(chip.status).toBe("error");
      expect(chip.retryable).toBe(false);
      expect(chip.error).toBe("Invalid image signature.");

      uploadsOf(chat).retry(chip.id);
      await flush();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      dispose();
    });

    it("keeps transient ChatAttachmentUploadError failures retryable and re-uploads cleanly on retry(id)", async () => {
      const calls: UploadHandle[] = [];
      let attempt = 0;
      const upload = vi.fn(
        (file: File, options: { signal: AbortSignal; onProgress: (fraction: number) => void }) => {
          attempt += 1;
          if (attempt === 1) {
            return Promise.reject(
              new ChatAttachmentUploadError(
                "Attachment service is temporarily unavailable.",
                503,
                "unavailable",
                true,
              ),
            );
          }
          const result = deferred<ChatAttachmentRef>();
          calls.push({
            file,
            signal: options.signal,
            onProgress: options.onProgress,
            resolve: result.resolve,
            reject: result.reject,
          });
          return result.promise;
        },
      );
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload } });
      const file = makeFile("flaky.png", "image/png");
      uploadsOf(chat).add([file]);
      await flush();

      const chip = chips(chat)[0]!;
      expect(chip.status).toBe("error");
      expect(chip.retryable).toBe(true);
      expect(chip.error).toBe("Attachment service is temporarily unavailable.");

      uploadsOf(chat).retry(chip.id);
      await flush();
      expect(upload).toHaveBeenCalledTimes(2);
      expect(statuses(chat)).toEqual(["uploading"]);

      const ref = canonicalRef(file);
      calls[0]!.resolve(ref);
      await flush();
      expect(statuses(chat)).toEqual(["ready"]);
      expect(chips(chat)[0]?.ref).toEqual(ref);
      dispose();
    });
  });

  describe("generation safety", () => {
    it("discards a late upload resolution after removal and deletes the orphaned asset", async () => {
      const { upload, calls } = deferredUploads();
      const fetchSpy = deleteFetch();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload, fetch: fetchSpy } });
      const file = makeFile("a.png", "image/png");
      uploadsOf(chat).add([file]);
      uploadsOf(chat).remove(chips(chat)[0]!.id);

      const orphan = canonicalRef(file);
      calls[0]!.resolve(orphan);
      await flush();

      expect(chips(chat)).toHaveLength(0);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(`/api/chat/attachments/${orphan.id}`);
      expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe("DELETE");
      dispose();
    });

    it("never lets a stale completion overwrite a newer chip state", async () => {
      const { upload, calls } = deferredUploads();
      const fetchSpy = deleteFetch();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload, fetch: fetchSpy } });
      const stale = makeFile("stale.png", "image/png");
      uploadsOf(chat).add([stale]);
      const removed = chips(chat)[0]!;
      uploadsOf(chat).remove(removed.id);

      const fresh = makeFile("fresh.png", "image/png");
      uploadsOf(chat).add([fresh]);
      const freshChip = chips(chat)[0]!;
      expect(freshChip.id).not.toBe(removed.id);

      calls[0]!.resolve(canonicalRef(stale));
      await flush();
      expect(statuses(chat)).toEqual(["uploading"]);
      expect(chips(chat)[0]?.id).toBe(freshChip.id);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      dispose();
    });

    it("deletes an upload that resolves after reset", async () => {
      const { upload, calls } = deferredUploads();
      const fetchSpy = deleteFetch();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload, fetch: fetchSpy } });
      const file = makeFile("a.png", "image/png");
      uploadsOf(chat).add([file]);

      chat.reset();
      const orphan = canonicalRef(file);
      calls[0]!.resolve(orphan);
      await flush();

      expect(chips(chat)).toHaveLength(0);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(`/api/chat/attachments/${orphan.id}`);
      dispose();
    });
  });

  describe("clear, reset, loadSession and disposal", () => {
    it("clear() aborts active uploads, revokes previews once and deletes unsent ready items", async () => {
      const { upload, calls } = deferredUploads();
      const fetchSpy = deleteFetch();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload, fetch: fetchSpy } });
      const files = [
        makeFile("a.png", "image/png"),
        makeFile("b.png", "image/png"),
        makeFile("c.png", "image/png"),
      ];
      uploadsOf(chat).add(files);
      calls[0]!.resolve(canonicalRef(files[0]!));
      calls[1]!.resolve(canonicalRef(files[1]!));
      await flush();
      expect(statuses(chat)).toEqual(["ready", "ready", "uploading"]);
      const previews = chips(chat).map((chip) => chip.previewUrl);
      const activeSignal = calls[2]!.signal;

      uploadsOf(chat).clear();
      expect(activeSignal.aborted).toBe(true);
      expect(chips(chat)).toHaveLength(0);
      expect(revokeObjectURL.mock.calls.map((call) => call[0]).sort()).toEqual(
        [...previews].sort(),
      );
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      uploadsOf(chat).clear();
      expect(revokeObjectURL).toHaveBeenCalledTimes(previews.length);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      dispose();
    });

    it("reset() invalidates uploads, revokes previews and deletes unsent ready items", async () => {
      const { upload, calls } = deferredUploads();
      const fetchSpy = deleteFetch();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload, fetch: fetchSpy } });
      const file = makeFile("a.png", "image/png");
      uploadsOf(chat).add([file]);
      const ref = canonicalRef(file);
      calls[0]!.resolve(ref);
      await flush();
      const preview = chips(chat)[0]!.previewUrl;

      chat.reset();
      await flush();
      expect(chips(chat)).toHaveLength(0);
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith(preview);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      dispose();
    });

    it("loadSession() cancels uploads and deletes unsent ready items", async () => {
      const { upload, calls } = deferredUploads();
      const fetchSpy = deleteFetch();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload, fetch: fetchSpy } });
      const file = makeFile("a.png", "image/png");
      uploadsOf(chat).add([file]);
      calls[0]!.resolve(canonicalRef(file));
      await flush();

      chat.loadSession("s2", []);
      await flush();
      expect(chat.sessionId()).toBe("s2");
      expect(chips(chat)).toHaveLength(0);
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      dispose();
    });

    it("owner disposal cancels uploads and deletes unsent ready items without double revoking", async () => {
      const { upload, calls } = deferredUploads();
      const fetchSpy = deleteFetch();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload, fetch: fetchSpy } });
      const file = makeFile("a.png", "image/png");
      uploadsOf(chat).add([file]);
      calls[0]!.resolve(canonicalRef(file));
      await flush();

      dispose();
      await flush();
      expect(chips(chat)).toHaveLength(0);
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it("does not delete assets already submitted with a message", async () => {
      const { upload, calls } = deferredUploads();
      const fetchSpy = deleteFetch();
      const { transport } = recordingTransport();
      const { chat, dispose } = mount({ transport, uploads: { upload, fetch: fetchSpy } });
      const file = makeFile("a.png", "image/png");
      uploadsOf(chat).add([file]);
      calls[0]!.resolve(canonicalRef(file));
      await flush();

      await chat.send("keep it");
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);

      chat.reset();
      await flush();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
      dispose();
    });
  });
});
