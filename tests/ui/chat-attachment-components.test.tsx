import { fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ChatAttachmentUploadError,
  scriptedReply,
  type ChatAttachmentRef,
  type ChatRequest,
  type ChatTransport,
  type UiMessage,
} from "../../src/chat/index.js";
import { AttachmentStrip } from "../../src/ui/chat/attachment-strip.js";
import { ChatComposer } from "../../src/ui/chat/chat-composer.js";
import { ChatMessage } from "../../src/ui/chat/chat-message.js";
import { ChatPanel } from "../../src/ui/chat/chat-panel.js";
import { createPelenChat } from "../../src/ui/chat/create-pelen-chat.js";
import type { ComposerAttachment } from "../../src/ui/chat/attachment-strip.js";
import { AudioPlayer } from "../../src/ui/media/audio-player.js";
import { VideoPlayer } from "../../src/ui/media/video-player.js";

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
  vi.restoreAllMocks();
});

// --- Fixtures and helpers ---------------------------------------------------

function makeFile(name: string, type: string): File {
  return new File([new Uint8Array([1, 2, 3, 4])], name, { type });
}

let refCounter = 0;

function canonicalRef(file: File): ChatAttachmentRef {
  refCounter += 1;
  const id = `att_${refCounter.toString(16).padStart(32, "0")}`;
  return {
    id,
    name: file.name,
    mimeType: file.type,
    size: file.size,
    url: `/api/chat/attachments/${id}`,
  };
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
      let resolve!: (ref: ChatAttachmentRef) => void;
      let reject!: (error: unknown) => void;
      const promise = new Promise<ChatAttachmentRef>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      calls.push({
        file,
        signal: options.signal,
        onProgress: options.onProgress,
        resolve,
        reject,
      });
      return promise;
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

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await Promise.resolve();
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function userMessage(attachments: ChatAttachmentRef[], text = "Files"): UiMessage {
  return {
    id: "u1",
    role: "user",
    parts: [{ type: "text", text }],
    status: "done",
    createdAt: 0,
    attachments,
  };
}

// --- AttachmentStrip --------------------------------------------------------

describe("AttachmentStrip upload progress", () => {
  const chip: Omit<ComposerAttachment, "status"> = {
    id: "a1",
    name: "clip.mp4",
    size: 2048,
    mimeType: "video/mp4",
  };

  it("renders an indeterminate uploading status when no progress is known", () => {
    render(() => <AttachmentStrip attachments={[{ ...chip, status: "uploading" }]} />);
    expect(screen.getByText("Uploading", { selector: ".sr-only" })).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("renders an accessible progressbar for a finite progress fraction", () => {
    render(() => <AttachmentStrip attachments={[{ ...chip, status: "uploading", progress: 0.45 }]} />);
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "45");
    expect(bar).toHaveAccessibleName();
  });

  it("clamps out-of-range progress into [0, 100]", () => {
    const over = render(() => (
      <AttachmentStrip attachments={[{ ...chip, status: "uploading", progress: 1.5 }]} />
    ));
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
    over.unmount();

    render(() => <AttachmentStrip attachments={[{ ...chip, status: "uploading", progress: -0.2 }]} />);
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
  });
});

describe("AttachmentStrip error recovery", () => {
  it("shows the readable error and retries or removes the failed chip", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const onRemove = vi.fn();
    render(() => (
      <AttachmentStrip
        attachments={[
          {
            id: "e1",
            name: "big.pdf",
            size: 4096,
            mimeType: "application/pdf",
            status: "error",
            error: "Upload failed: network down",
          },
        ]}
        onRetry={onRetry}
        onRemove={onRemove}
      />
    ));

    expect(screen.getByText(/network down/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry big.pdf" }));
    expect(onRetry).toHaveBeenCalledWith("e1");

    await user.click(screen.getByRole("button", { name: "Remove big.pdf" }));
    expect(onRemove).toHaveBeenCalledWith("e1");
  });

  it("only offers retry for failed attachments", () => {
    render(() => (
      <AttachmentStrip
        attachments={[
          { id: "r1", name: "ready.pdf", size: 10, mimeType: "application/pdf", status: "ready" },
          { id: "q1", name: "queued.pdf", size: 10, mimeType: "application/pdf", status: "queued" },
        ]}
        onRetry={vi.fn()}
      />
    ));
    expect(screen.queryByRole("button", { name: "Retry ready.pdf" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry queued.pdf" })).toBeNull();
  });

  it("hides retry for non-retryable error chips while showing retry for retryable ones", () => {
    render(() => (
      <AttachmentStrip
        attachments={[
          {
            id: "pre-1",
            name: "bad.exe",
            size: 128,
            mimeType: "application/x-msdownload",
            status: "error",
            error: "Unsupported file type.",
            retryable: false,
          },
          {
            id: "net-1",
            name: "photo.png",
            size: 128,
            mimeType: "image/png",
            status: "error",
            error: "503 Service Unavailable",
            retryable: true,
          },
          {
            id: "net-2",
            name: "notes.pdf",
            size: 128,
            mimeType: "application/pdf",
            status: "error",
            error: "Network error",
          },
        ]}
        onRetry={vi.fn()}
        onRemove={vi.fn()}
      />
    ));

    expect(screen.getByText("Unsupported file type.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry bad.exe" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove bad.exe" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry photo.png" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry notes.pdf" })).toBeInTheDocument();
  });
});

// --- ChatComposer -----------------------------------------------------------

describe("ChatComposer attachment send gating", () => {
  const ready: ComposerAttachment = {
    id: "r1",
    name: "ready.png",
    size: 10,
    mimeType: "image/png",
    status: "ready",
  };

  it("blocks Enter and Send for a failed attachment while staying interactive", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const onRetryAttachment = vi.fn();
    const onRemoveAttachment = vi.fn();
    render(() => (
      <ChatComposer
        onSend={onSend}
        attachments={[
          ready,
          {
            id: "e1",
            name: "failed.png",
            size: 20,
            mimeType: "image/png",
            status: "error",
            error: "Upload failed",
          },
        ]}
        onRetryAttachment={onRetryAttachment}
        onRemoveAttachment={onRemoveAttachment}
      />
    ));

    const textarea = screen.getByRole("textbox");
    await user.type(textarea, "hello");
    expect(textarea).toHaveValue("hello");
    expect(textarea).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();

    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Retry failed.png" }));
    expect(onRetryAttachment).toHaveBeenCalledWith("e1");

    await user.click(screen.getByRole("button", { name: "Remove failed.png" }));
    expect(onRemoveAttachment).toHaveBeenCalledWith("e1");
  });

  it("blocks Enter and Send for an uploading attachment", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    render(() => (
      <ChatComposer
        onSend={onSend}
        attachments={[
          ready,
          { id: "u1", name: "pending.png", size: 20, mimeType: "image/png", status: "uploading" },
        ]}
      />
    ));

    const textarea = screen.getByRole("textbox");
    await user.type(textarea, "hello");
    expect(textarea).toHaveValue("hello");
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();

    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
  });
});

// --- ChatPanel managed uploads ---------------------------------------------

describe("ChatPanel managed attachment auto-binding", () => {
  it("binds chat.uploads to the composer and sends the canonical attachment ref", async () => {
    const user = userEvent.setup();
    const { upload, calls } = deferredUploads();
    const { transport, requests } = recordingTransport();
    const onToggleVoice = vi.fn();
    const chat = createPelenChat({ transport, uploads: { upload } });
    expect(chat.uploads).toBeDefined();

    const { container } = render(() => (
      <ChatPanel
        chat={chat}
        composer={{ placeholder: "Ask the bot", voice: { state: "idle", onToggle: onToggleVoice } }}
      />
    ));

    expect(screen.getByRole("button", { name: "Attach files" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start voice input" })).toBeInTheDocument();
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    expect(input).toHaveAttribute("accept", chat.uploads!.accept());
    expect(container.querySelector("textarea")).toHaveAttribute("placeholder", "Ask the bot");
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();

    const file = makeFile("photo.png", "image/png");
    await user.upload(input!, file);
    expect(calls).toHaveLength(1);
    expect(screen.getByText("photo.png")).toBeInTheDocument();
    const localId = chat.uploads!.attachments()[0]!.id;

    const ref = canonicalRef(file);
    calls[0]!.resolve(ref);
    await flush();
    expect(chat.uploads!.attachments()[0]?.status).toBe("ready");
    expect(screen.getByRole("button", { name: "Send message" })).not.toBeDisabled();

    // Attachment-only submission with the canonical server ref.
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await flush();

    expect(requests).toHaveLength(1);
    expect(requests[0]?.message.content).toBe("");
    expect(requests[0]?.message.attachments).toEqual([ref]);
    expect(requests[0]?.message.attachments?.[0]?.id).not.toBe(localId);
    expect(JSON.stringify(requests[0])).not.toContain("blob:");
  });

  it("keeps externally supplied attachment props authoritative", async () => {
    const user = userEvent.setup();
    const { upload } = deferredUploads();
    const { transport, requests } = recordingTransport();
    const chat = createPelenChat({ transport, uploads: { upload } });
    const onAttach = vi.fn();
    const onRemoveAttachment = vi.fn();
    const onRetryAttachment = vi.fn();
    const external: ComposerAttachment = {
      id: "ext-1",
      name: "external.txt",
      size: 4,
      mimeType: "text/plain",
      status: "ready",
      url: "https://cdn.example.com/external.txt",
    };

    const { container } = render(() => (
      <ChatPanel
        chat={chat}
        composer={{
          allowAttachments: true,
          attachments: [external],
          onAttach,
          onRemoveAttachment,
          onRetryAttachment,
        }}
      />
    ));

    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    await user.upload(input!, makeFile("managed.png", "image/png"));
    expect(onAttach).toHaveBeenCalledTimes(1);
    expect(upload).not.toHaveBeenCalled();
    expect(chat.uploads!.attachments()).toHaveLength(0);

    expect(screen.getByText("external.txt")).toBeInTheDocument();
    expect(screen.queryByText("managed.png")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(requests).toHaveLength(1);
    expect(requests[0]?.message.attachments).toEqual([
      {
        id: "ext-1",
        name: "external.txt",
        mimeType: "text/plain",
        size: 4,
        url: "https://cdn.example.com/external.txt",
      },
    ]);
  });

  it("gates Enter, Send and suggestions while attachments are queued or uploading", async () => {
    const user = userEvent.setup();
    const { upload } = deferredUploads();
    const { transport } = recordingTransport();
    const chat = createPelenChat({ transport, uploads: { upload, concurrency: 1 } });

    const { container } = render(() => <ChatPanel chat={chat} suggestions={["Summarize"]} />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    await user.upload(input!, [makeFile("a.png", "image/png"), makeFile("b.png", "image/png")]);
    expect(chat.uploads!.attachments().map((item) => item.status)).toEqual(["uploading", "queued"]);

    const textarea = screen.getByRole("textbox");
    await user.type(textarea, "describe");
    expect(textarea).toHaveValue("describe");
    expect(textarea).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();

    await user.type(textarea, "{enter}");
    expect(transport).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Summarize" }));
    expect(transport).not.toHaveBeenCalled();

    // Remove stays interactive while sending is gated.
    await user.click(screen.getByRole("button", { name: "Remove a.png" }));
    expect(chat.uploads!.attachments().map((item) => item.name)).toEqual(["b.png"]);
  });

  it("gates sending for a failed attachment and retries it from the strip", async () => {
    const user = userEvent.setup();
    const { upload, calls } = deferredUploads();
    const { transport } = recordingTransport();
    const chat = createPelenChat({ transport, uploads: { upload } });

    const { container } = render(() => <ChatPanel chat={chat} />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    await user.upload(input!, makeFile("broken.png", "image/png"));
    calls[0]!.reject(new Error("503 Service Unavailable"));
    await flush();
    expect(chat.uploads!.attachments()[0]?.status).toBe("error");

    const textarea = screen.getByRole("textbox");
    await user.type(textarea, "hello");
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(transport).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Retry broken.png" }));
    expect(["uploading", "queued"]).toContain(chat.uploads!.attachments()[0]?.status);
    expect(calls).toHaveLength(2);
  });

  it("hides Retry on pre-validation error chips while showing Retry on network/server error chips", async () => {
    const { upload, calls } = deferredUploads();
    const { transport } = recordingTransport();
    const chat = createPelenChat({ transport, uploads: { upload } });

    render(() => <ChatPanel chat={chat} />);

    chat.uploads!.add([
      makeFile("malware.exe", "application/x-msdownload"),
      makeFile("retryable.png", "image/png"),
    ]);
    expect(calls).toHaveLength(1);
    calls[0]!.reject(new Error("503 Service Unavailable"));
    await flush();

    const chips = chat.uploads!.attachments();
    expect(chips[0]?.status).toBe("error");
    expect(chips[0]?.retryable).toBe(false);
    expect(chips[1]?.status).toBe("error");
    expect(chips[1]?.retryable).not.toBe(false);

    expect(screen.queryByRole("button", { name: "Retry malware.exe" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove malware.exe" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry retryable.png" })).toBeInTheDocument();
  });

  it("hides Retry on non-retryable server upload errors while showing Retry on retryable ones", async () => {
    const { upload, calls } = deferredUploads();
    const { transport } = recordingTransport();
    const chat = createPelenChat({ transport, uploads: { upload } });

    render(() => <ChatPanel chat={chat} />);

    chat.uploads!.add([
      makeFile("spoofed.png", "image/png"),
      makeFile("transient.png", "image/png"),
    ]);
    expect(calls).toHaveLength(2);
    calls[0]!.reject(
      new ChatAttachmentUploadError(
        "Unsupported attachment media type.",
        415,
        "unsupported_media_type",
        false,
      ),
    );
    calls[1]!.reject(
      new ChatAttachmentUploadError(
        "Attachment service is temporarily unavailable.",
        503,
        "unavailable",
        true,
      ),
    );
    await flush();

    const chips = chat.uploads!.attachments();
    expect(chips[0]?.retryable).toBe(false);
    expect(chips[1]?.retryable).toBe(true);

    expect(screen.queryByRole("button", { name: "Retry spoofed.png" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove spoofed.png" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry transient.png" })).toBeInTheDocument();
  });

  it("sends renderer follow-ups text-only and preserves pending draft attachments", async () => {
    const user = userEvent.setup();
    const { upload, calls } = deferredUploads();
    const requests: ChatRequest[] = [];
    const transport: ChatTransport = async function* (req) {
      requests.push(req);
      yield* scriptedReply("started", { sessionId: "s1", messageId: "m1" });
    };
    const chat = createPelenChat({
      transport,
      uploads: { upload },
      initialMessages: [
        {
          id: "u0",
          role: "user",
          parts: [{ type: "text", text: "offer a job" }],
          status: "done",
          createdAt: 0,
        },
        {
          id: "a1",
          role: "assistant",
          parts: [
            { type: "custom", id: "proposal", kind: "demo.proposal", data: { label: "Run" } },
          ],
          status: "done",
          createdAt: 1,
        },
      ],
    });

    const { container } = render(() => (
      <ChatPanel
        chat={chat}
        renderers={{
          "demo.proposal": (_part, ctx) => (
            <button type="button" onClick={() => void ctx.send("Start the job")}>
              Start job
            </button>
          ),
        }}
      />
    ));

    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    await user.upload(input!, makeFile("notes.png", "image/png"));
    calls[0]!.resolve(canonicalRef(calls[0]!.file));
    await flush();
    expect(screen.getByRole("button", { name: "Remove notes.png" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Start job" }));
    await waitFor(() => expect(requests).toHaveLength(1));

    expect(requests[0]?.message.content).toBe("Start the job");
    expect(requests[0]?.message.attachments ?? []).toEqual([]);
    expect(screen.getByRole("button", { name: "Remove notes.png" })).toBeVisible();
    expect(chat.uploads!.attachments()).toHaveLength(1);
    expect(chat.uploads!.attachments()[0]?.status).toBe("ready");
  });

  it("prefers external attachment.ref over blob previewUrl when sending", async () => {
    const user = userEvent.setup();
    const { transport, requests } = recordingTransport();
    const chat = createPelenChat({ transport });
    const ref: ChatAttachmentRef = {
      id: "att_00000000000000000000000000000099",
      name: "canonical.png",
      mimeType: "image/png",
      size: 4,
      url: "/api/chat/attachments/att_00000000000000000000000000000099",
    };
    const external: ComposerAttachment = {
      id: "local-draft-1",
      name: "draft.png",
      size: 4,
      mimeType: "image/png",
      status: "ready",
      previewUrl: "blob:preview-99",
      url: "blob:preview-99",
      ref,
    };

    render(() => <ChatPanel chat={chat} composer={{ attachments: [external] }} />);

    await user.click(screen.getByRole("button", { name: "Send message" }));
    await flush();

    expect(requests).toHaveLength(1);
    expect(requests[0]?.message.attachments).toEqual([ref]);
    expect(JSON.stringify(requests[0])).not.toContain("blob:");
  });

  it("does not block on or consume chat.uploads when external attachment props are empty", async () => {
    const user = userEvent.setup();
    const { upload, calls } = deferredUploads();
    const { transport, requests } = recordingTransport();
    const chat = createPelenChat({ transport, uploads: { upload } });

    const bgFile = makeFile("background.png", "image/png");
    chat.uploads!.add([bgFile]);
    expect(chat.uploads!.canSend()).toBe(false);

    render(() => <ChatPanel chat={chat} composer={{ attachments: [] }} />);

    const textarea = screen.getByRole("textbox");
    await user.type(textarea, "hello with uploading managed queue");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await flush();

    expect(requests).toHaveLength(1);
    expect(requests[0]?.message.content).toBe("hello with uploading managed queue");
    expect(requests[0]?.message.attachments ?? []).toEqual([]);
    expect(chat.uploads!.attachments()).toHaveLength(1);

    // Even once the managed queue becomes ready, external empty props must not consume it.
    calls[0]!.resolve(canonicalRef(bgFile));
    await flush();
    expect(chat.uploads!.attachments()[0]?.status).toBe("ready");

    await user.type(textarea, "hello with ready managed queue");
    await user.click(screen.getByRole("button", { name: "Send message" }));
    await flush();

    expect(requests).toHaveLength(2);
    expect(requests[1]?.message.content).toBe("hello with ready managed queue");
    expect(requests[1]?.message.attachments ?? []).toEqual([]);
    expect(chat.uploads!.attachments()).toHaveLength(1);
    expect(chat.uploads!.attachments()[0]?.status).toBe("ready");
  });

  it("renders indeterminate uploading state for managed Fetch uploads until onProgress is emitted", async () => {
    const user = userEvent.setup();
    const pendingFetch = vi.fn<typeof fetch>(() => new Promise<Response>(() => undefined));
    const { transport } = recordingTransport();
    const fetchChat = createPelenChat({ transport, uploads: { fetch: pendingFetch } });

    const firstRender = render(() => <ChatPanel chat={fetchChat} />);
    const fetchInput = firstRender.container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fetchInput).not.toBeNull();
    await user.upload(fetchInput!, makeFile("clip.mp4", "video/mp4"));

    expect(fetchChat.uploads!.attachments()[0]?.status).toBe("uploading");
    expect(fetchChat.uploads!.attachments()[0]?.progress).toBeUndefined();
    expect(screen.getByText("Uploading", { selector: ".sr-only" })).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).toBeNull();
    firstRender.unmount();

    const { upload, calls } = deferredUploads();
    const customChat = createPelenChat({ transport, uploads: { upload } });
    const secondRender = render(() => <ChatPanel chat={customChat} />);
    const customInput = secondRender.container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(customInput).not.toBeNull();
    await user.upload(customInput!, makeFile("photo.png", "image/png"));

    expect(customChat.uploads!.attachments()[0]?.progress).toBeUndefined();
    expect(screen.queryByRole("progressbar")).toBeNull();

    calls[0]!.onProgress(0.4);
    const bar = await screen.findByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "40");
  });
});

// --- ChatMessage / UserAttachmentList media --------------------------------

describe("UserAttachmentList media rendering", () => {
  it("renders image, audio, video and file attachments and rejects unsafe URLs", async () => {
    const user = userEvent.setup();
    const { container } = render(() => (
      <ChatMessage
        message={userMessage([
          { id: "img", name: "diagram.png", mimeType: "image/png", size: 10, url: "/diagram.png" },
          { id: "aud", name: "voice.wav", mimeType: "audio/wav", size: 11, url: "/voice.wav" },
          { id: "vid", name: "clip.mp4", mimeType: "video/mp4", size: 12, url: "/clip.mp4" },
          { id: "pdf", name: "notes.pdf", mimeType: "application/pdf", size: 13, url: "/notes.pdf" },
          {
            id: "bad",
            name: "evil.png",
            mimeType: "image/png",
            size: 14,
            url: "javascript:alert(1)",
          },
        ])}
      />
    ));

    expect(container.querySelector('img[src="/diagram.png"]')).not.toBeNull();
    expect(container.querySelector("audio")).toHaveAttribute("src", "/voice.wav");
    expect(container.querySelector("video")).toHaveAttribute("src", "/clip.mp4");
    expect(screen.getByText("clip.mp4")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play video" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mute video" })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Seek clip.mp4" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Playback rate" })).toBeInTheDocument();
    expect(screen.getByText("notes.pdf")).toBeInTheDocument();
    expect(container.querySelector('img[src^="javascript:"]')).toBeNull();
    expect(screen.getByText("evil.png")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "View diagram.png" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("1 / 1")).toBeInTheDocument();
    expect(within(dialog).getByAltText("diagram.png")).toHaveAttribute("src", "/diagram.png");
  });

  it("replaces broken image, audio and video attachments with unavailable chips", async () => {
    const { container } = render(() => (
      <ChatMessage
        message={userMessage([
          { id: "img", name: "broken.png", mimeType: "image/png", size: 10, url: "/broken.png" },
          { id: "aud", name: "broken.wav", mimeType: "audio/wav", size: 11, url: "/broken.wav" },
          { id: "vid", name: "broken.mp4", mimeType: "video/mp4", size: 12, url: "/broken.mp4" },
        ])}
      />
    ));

    fireEvent.error(container.querySelector("img")!);
    await waitFor(() => expect(screen.getAllByText("Attachment unavailable")).toHaveLength(1));

    fireEvent.error(container.querySelector("audio")!);
    await waitFor(() => expect(screen.getAllByText("Attachment unavailable")).toHaveLength(2));

    fireEvent.error(container.querySelector("video")!);
    await waitFor(() => expect(screen.getAllByText("Attachment unavailable")).toHaveLength(3));

    expect(screen.getByText("broken.png")).toBeInTheDocument();
    expect(screen.getByText("broken.wav")).toBeInTheDocument();
    expect(screen.getByText("broken.mp4")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("audio")).toBeNull();
    expect(container.querySelector("video")).toBeNull();
  });

  it("excludes failed images from the lightbox and reindexes the survivors", async () => {
    const user = userEvent.setup();
    const { container } = render(() => (
      <ChatMessage
        message={userMessage([
          { id: "img1", name: "first.png", mimeType: "image/png", size: 10, url: "/first.png" },
          { id: "img2", name: "second.png", mimeType: "image/png", size: 11, url: "/second.png" },
        ])}
      />
    ));

    fireEvent.error(container.querySelector("img")!);
    await waitFor(() => expect(screen.getByText("Attachment unavailable")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: "View second.png" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("1 / 1")).toBeInTheDocument();
    expect(within(dialog).getByAltText("second.png")).toHaveAttribute("src", "/second.png");
    expect(within(dialog).queryByAltText("first.png")).toBeNull();
  });

  it("resets a failed attachment when its url changes", async () => {
    const [message, setMessage] = createSignal<UiMessage>(
      userMessage([
        { id: "img1", name: "photo.png", mimeType: "image/png", size: 10, url: "/broken.png" },
      ]),
    );
    const { container } = render(() => <ChatMessage message={message()} />);

    fireEvent.error(container.querySelector("img")!);
    await waitFor(() => expect(screen.getByText("Attachment unavailable")).toBeInTheDocument());

    setMessage(
      userMessage([
        { id: "img1", name: "photo.png", mimeType: "image/png", size: 10, url: "/fixed.png" },
      ]),
    );

    await waitFor(() => expect(container.querySelector('img[src="/fixed.png"]')).not.toBeNull());
    expect(screen.queryByText("Attachment unavailable")).toBeNull();
  });

  it("preserves sibling media DOM node identity when a sibling attachment errors", async () => {
    const { container } = render(() => (
      <ChatMessage
        message={userMessage([
          { id: "img1", name: "first.png", mimeType: "image/png", size: 10, url: "/first.png" },
          { id: "vid1", name: "clip.mp4", mimeType: "video/mp4", size: 12, url: "/clip.mp4" },
          { id: "aud1", name: "voice.wav", mimeType: "audio/wav", size: 11, url: "/voice.wav" },
          { id: "img2", name: "second.png", mimeType: "image/png", size: 10, url: "/second.png" },
        ])}
      />
    ));

    const firstImgEl = container.querySelector('img[src="/first.png"]')!;
    const videoEl = container.querySelector("video")!;
    const audioEl = container.querySelector("audio")!;
    const secondImgEl = container.querySelector('img[src="/second.png"]')!;

    fireEvent.error(firstImgEl);
    await waitFor(() => expect(screen.getByText("Attachment unavailable")).toBeInTheDocument());

    expect(container.querySelector("video")).toBe(videoEl);
    expect(container.querySelector("audio")).toBe(audioEl);
    expect(container.querySelector('img[src="/second.png"]')).toBe(secondImgEl);
  });

  it("keeps an open ImageViewer on image #2 when image #1 fails and closes if the active image fails", async () => {
    const user = userEvent.setup();
    const { container } = render(() => (
      <ChatMessage
        message={userMessage([
          { id: "img1", name: "first.png", mimeType: "image/png", size: 10, url: "/first.png" },
          { id: "img2", name: "second.png", mimeType: "image/png", size: 11, url: "/second.png" },
          { id: "img3", name: "third.png", mimeType: "image/png", size: 12, url: "/third.png" },
        ])}
      />
    ));

    await user.click(screen.getByRole("button", { name: "View second.png" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("2 / 3")).toBeInTheDocument();
    expect(within(dialog).getByAltText("second.png")).toHaveAttribute("src", "/second.png");

    // Failing an earlier image keeps the lightbox on second.png.
    fireEvent.error(container.querySelector('img[src="/first.png"]')!);
    await waitFor(() => expect(within(dialog).getByText("1 / 2")).toBeInTheDocument());
    expect(within(dialog).getByAltText("second.png")).toHaveAttribute("src", "/second.png");

    // Failing the currently open image closes the lightbox.
    fireEvent.error(container.querySelector('img[src="/second.png"]')!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("recovers media and lightbox when a reconciled Solid store updates attachment fields in place", async () => {
    const user = userEvent.setup();
    const [state, setState] = createStore<{ message: UiMessage }>({
      message: userMessage([
        { id: "img1", name: "photo.png", mimeType: "image/png", size: 10, url: "/broken.png" },
        { id: "vid1", name: "clip.mp4", mimeType: "video/mp4", size: 12, url: "/clip.mp4" },
        { id: "img2", name: "second.png", mimeType: "image/png", size: 10, url: "/second.png" },
        { id: "doc1", name: "report.pdf", mimeType: "application/pdf", size: 100 },
      ]),
    });

    const { container } = render(() => <ChatMessage message={state.message} />);

    const videoEl = container.querySelector("video")!;
    const secondImgEl = container.querySelector('img[src="/second.png"]')!;
    expect(screen.getByText("100 B")).toBeInTheDocument();

    fireEvent.error(container.querySelector('img[src="/broken.png"]')!);
    await waitFor(() => expect(screen.getByText("Attachment unavailable")).toBeInTheDocument());
    expect(container.querySelector("video")).toBe(videoEl);
    expect(container.querySelector('img[src="/second.png"]')).toBe(secondImgEl);

    setState(
      "message",
      reconcile(
        userMessage([
          { id: "img1", name: "photo.png", mimeType: "image/png", size: 10, url: "/fixed.png" },
          { id: "vid1", name: "clip.mp4", mimeType: "video/mp4", size: 12, url: "/clip.mp4" },
          { id: "img2", name: "second.png", mimeType: "image/png", size: 10, url: "/second.png" },
          { id: "doc1", name: "report.pdf", mimeType: "application/pdf", size: 2048 },
        ]),
      ),
    );

    await waitFor(() => expect(container.querySelector('img[src="/fixed.png"]')).not.toBeNull());
    expect(screen.queryByText("Attachment unavailable")).toBeNull();
    expect(screen.getByText("2.0 KB")).toBeInTheDocument();
    expect(container.querySelector("video")).toBe(videoEl);
    expect(container.querySelector('img[src="/second.png"]')).toBe(secondImgEl);

    await user.click(screen.getByRole("button", { name: "View photo.png" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("1 / 2")).toBeInTheDocument();
    expect(within(dialog).getByAltText("photo.png")).toHaveAttribute("src", "/fixed.png");
  });

  it("navigates Next and Previous cleanly for duplicate image attachment refs in ImageViewer", async () => {
    const user = userEvent.setup();
    render(() => (
      <ChatMessage
        message={userMessage([
          { id: "dup", name: "dup.png", mimeType: "image/png", size: 10, url: "/dup.png" },
          { id: "dup", name: "dup.png", mimeType: "image/png", size: 10, url: "/dup.png" },
        ])}
      />
    ));

    const buttons = screen.getAllByRole("button", { name: "View dup.png" });
    expect(buttons).toHaveLength(2);

    await user.click(buttons[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("1 / 2")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Next image" }));
    await waitFor(() => expect(within(dialog).getByText("2 / 2")).toBeInTheDocument());

    await user.click(within(dialog).getByRole("button", { name: "Previous image" }));
    await waitFor(() => expect(within(dialog).getByText("1 / 2")).toBeInTheDocument());

    await user.click(within(dialog).getByRole("button", { name: "Close image viewer" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(buttons[1]!);
    const reopened = await screen.findByRole("dialog");
    expect(within(reopened).getByText("2 / 2")).toBeInTheDocument();
  });

  it("renders uploaded video attachments with VideoPlayer controls and transitions to Attachment unavailable on error while keeping siblings stable", async () => {
    const user = userEvent.setup();
    const { container } = render(() => (
      <ChatMessage
        message={userMessage([
          { id: "img1", name: "still.png", mimeType: "image/png", size: 10, url: "/still.png" },
          {
            id: "vid1",
            name: "demo-clip.mp4",
            mimeType: "video/mp4",
            size: 4096,
            url: "/api/chat/attachments/att_00000000000000000000000000000001",
          },
          { id: "aud1", name: "narration.wav", mimeType: "audio/wav", size: 11, url: "/narration.wav" },
        ])}
      />
    ));

    const imgEl = container.querySelector('img[src="/still.png"]')!;
    const audioEl = container.querySelector('audio[src="/narration.wav"]')!;
    const videoEl = container.querySelector("video")!;
    expect(videoEl).toHaveAttribute(
      "src",
      "/api/chat/attachments/att_00000000000000000000000000000001",
    );
    expect(screen.getByText("demo-clip.mp4")).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Seek demo-clip.mp4" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "-1 frame" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "+1 frame" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Playback rate" })).toBeInTheDocument();

    // Exercise interactive VideoPlayer mute toggle before erroring.
    const muteButton = screen.getByRole("button", { name: "Mute video" });
    await user.click(muteButton);
    expect(screen.getByRole("button", { name: "Unmute video" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play video" })).toBeInTheDocument();

    fireEvent.error(videoEl);
    await waitFor(() =>
      expect(screen.getByRole("status", { name: "demo-clip.mp4: Attachment unavailable" })).toBeInTheDocument(),
    );

    expect(container.querySelector("video")).toBeNull();
    expect(screen.queryByRole("button", { name: "Play video" })).toBeNull();
    expect(screen.queryByRole("slider", { name: "Seek demo-clip.mp4" })).toBeNull();
    expect(container.querySelector('img[src="/still.png"]')).toBe(imgEl);
    expect(container.querySelector('audio[src="/narration.wav"]')).toBe(audioEl);
  });

  it("renders https:// video attachments with VideoPlayer controls and transitions to Attachment unavailable on error", async () => {
    const { container } = render(() => (
      <ChatMessage
        message={userMessage([
          {
            id: "https-vid",
            name: "remote-clip.mp4",
            mimeType: "video/mp4",
            size: 8192,
            url: "https://cdn.example.com/media/remote-clip.mp4",
          },
        ])}
      />
    ));

    const videoEl = container.querySelector("video")!;
    expect(videoEl).toHaveAttribute("src", "https://cdn.example.com/media/remote-clip.mp4");
    expect(screen.getByText("remote-clip.mp4")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play video" })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Seek remote-clip.mp4" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Playback rate" })).toBeInTheDocument();

    fireEvent.error(videoEl);
    await waitFor(() =>
      expect(
        screen.getByRole("status", { name: "remote-clip.mp4: Attachment unavailable" }),
      ).toBeInTheDocument(),
    );
    expect(container.querySelector("video")).toBeNull();
    expect(screen.queryByRole("button", { name: "Play video" })).toBeNull();
  });

  it("renders validated blob: video attachments with native video controls and Attachment unavailable fallback on error", async () => {
    const { container } = render(() => (
      <ChatMessage
        message={userMessage([
          { id: "img1", name: "keep.png", mimeType: "image/png", size: 10, url: "/keep.png" },
          {
            id: "blob-vid",
            name: "local.mp4",
            mimeType: "video/mp4",
            size: 2048,
            url: "blob:http://localhost/local-clip",
          },
          {
            id: "upper-blob-vid",
            name: "upper.mp4",
            mimeType: "video/mp4",
            size: 1024,
            url: "BLOB:http://localhost/upper-clip",
          },
        ])}
      />
    ));

    const imgEl = container.querySelector('img[src="/keep.png"]')!;
    const videos = container.querySelectorAll("video");
    expect(videos).toHaveLength(2);
    expect(videos[0]).toHaveAttribute("src", "blob:http://localhost/local-clip");
    expect(videos[0]).toHaveAttribute("controls");
    expect(videos[0]).toHaveAttribute("preload", "metadata");
    expect(videos[0]).toHaveAttribute("aria-label", "local.mp4");
    expect(videos[1]).toHaveAttribute("src", "BLOB:http://localhost/upper-clip");
    expect(videos[1]).toHaveAttribute("controls");
    expect(screen.queryByText(/invalid or unsafe video source URL/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Play video" })).toBeNull();

    fireEvent.error(videos[0]!);
    await waitFor(() =>
      expect(
        screen.getByRole("status", { name: "local.mp4: Attachment unavailable" }),
      ).toBeInTheDocument(),
    );
    expect(container.querySelector('video[src="blob:http://localhost/local-clip"]')).toBeNull();
    expect(container.querySelector('video[src="BLOB:http://localhost/upper-clip"]')).toBe(
      videos[1],
    );
    expect(container.querySelector('img[src="/keep.png"]')).toBe(imgEl);
  });

  it("falls back to inert file chips for unsafe or backslash video URLs", () => {
    const { container } = render(() => (
      <ChatMessage
        message={userMessage([
          { id: "bad-vid", name: "evil.mp4", mimeType: "video/mp4", size: 128, url: "javascript:alert(1)" },
          { id: "slash-vid", name: "slash.mp4", mimeType: "video/mp4", size: 256, url: "/clips\\slash.mp4" },
          { id: "https-slash-vid", name: "remote-slash.mp4", mimeType: "video/mp4", size: 512, url: "https://cdn.example.com/a\\b.mp4" },
        ])}
      />
    ));

    expect(container.querySelector("video")).toBeNull();
    expect(screen.queryByText(/invalid or unsafe video source URL/i)).toBeNull();
    expect(screen.getByText("evil.mp4")).toBeInTheDocument();
    expect(screen.getByText("slash.mp4")).toBeInTheDocument();
    expect(screen.getByText("remote-slash.mp4")).toBeInTheDocument();
  });
});

describe("AudioPlayer and VideoPlayer onError forwarding", () => {
  it("forwards native media error events to onError", () => {
    const onAudioError = vi.fn();
    const onVideoError = vi.fn();
    const { container } = render(() => (
      <>
        <AudioPlayer src="/broken.wav" onError={onAudioError} />
        <VideoPlayer src="/broken.mp4" onError={onVideoError} />
      </>
    ));

    fireEvent.error(container.querySelector("audio")!);
    fireEvent.error(container.querySelector("video")!);

    expect(onAudioError).toHaveBeenCalledTimes(1);
    expect(onVideoError).toHaveBeenCalledTimes(1);
  });
});
