import type { ChatSessionSummary, ToolPart, UiMessage } from "@pelen/kit/chat";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const mocks = vi.hoisted(() => {
  const toastMock = vi.fn();
  const getSessionMock = vi.fn();
  const listSessionsMock = vi.fn();
  const deleteSessionMock = vi.fn();
  const loadSessionSpy = vi.fn();
  const stopSpy = vi.fn();
  const resetSpy = vi.fn();
  const sendSpy = vi.fn();
  const recorderStartSpy = vi.fn();
  const recorderStopSpy = vi.fn();
  const recorderCancelSpy = vi.fn();
  let lastOnSession: ((id: string) => void) | undefined;
  let recorderOnError: ((err: unknown) => void) | undefined;
  let recorderStateValue: "idle" | "recording" | "transcribing" = "idle";
  let chatSessionIdValue: string | undefined;
  let chatStatusValue: "idle" | "streaming" | "error" = "idle";

  return {
    toastMock,
    getSessionMock,
    listSessionsMock,
    deleteSessionMock,
    loadSessionSpy,
    stopSpy,
    resetSpy,
    sendSpy,
    recorderStartSpy,
    recorderStopSpy,
    recorderCancelSpy,
    get lastOnSession() { return lastOnSession; },
    set lastOnSession(fn: ((id: string) => void) | undefined) { lastOnSession = fn; },
    get recorderOnError() { return recorderOnError; },
    set recorderOnError(fn: ((err: unknown) => void) | undefined) { recorderOnError = fn; },
    get recorderStateValue() { return recorderStateValue; },
    set recorderStateValue(v: "idle" | "recording" | "transcribing") { recorderStateValue = v; },
    get chatSessionIdValue() { return chatSessionIdValue; },
    set chatSessionIdValue(v: string | undefined) { chatSessionIdValue = v; },
    get chatStatusValue() { return chatStatusValue; },
    set chatStatusValue(v: "idle" | "streaming" | "error") { chatStatusValue = v; },
  };
});

vi.mock("solid-js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("solid-js")>();
  return {
    ...actual,
    onMount: (fn: () => void) => {
      fn();
    },
  };
});

vi.mock("solid-js/web", () => ({
  delegateEvents: () => {},
  Dynamic: () => null,
  template: () => () => null,
  insert: () => {},
  createComponent: () => null,
  memo: (fn: () => unknown) => fn,
  effect: () => {},
  setAttribute: () => {},
  className: () => {},
  spread: () => {},
}));

vi.mock("@pelen/kit/ui", () => ({
  toast: (...args: unknown[]) => mocks.toastMock(...args),
  createPelenChat: (opts: { onSession?: (id: string) => void }) => {
    mocks.lastOnSession = opts.onSession;
    return {
      messages: () => [],
      status: () => mocks.chatStatusValue,
      statusLabel: () => undefined,
      activityLabel: () => undefined,
      sessionId: () => mocks.chatSessionIdValue,
      send: (...args: unknown[]) => mocks.sendSpy(...args),
      stop: () => mocks.stopSpy(),
      retry: async () => {},
      reset: () => {
        mocks.chatSessionIdValue = undefined;
        mocks.resetSpy();
      },
      loadSession: (id: string, messages: UiMessage[]) => {
        mocks.chatSessionIdValue = id;
        mocks.loadSessionSpy(id, messages);
      },
    };
  },
  createVoiceRecorder: (opts: { onError?: (err: unknown) => void }) => {
    mocks.recorderOnError = opts.onError;
    return {
      state: () => mocks.recorderStateValue,
      elapsedMs: () => 0,
      levels: () => [],
      start: async () => {
        await mocks.recorderStartSpy();
      },
      stop: async () => mocks.recorderStopSpy(),
      cancel: () => {
        mocks.recorderStateValue = "idle";
        mocks.recorderCancelSpy();
      },
      toggle: async () => {},
    };
  },
}));

vi.mock("../client/trpc.js", () => ({
  chatTransport: vi.fn(),
  pelenClient: {
    chat: {
      getSession: { query: (...args: unknown[]) => mocks.getSessionMock(...args) },
      listSessions: { query: (...args: unknown[]) => mocks.listSessionsMock(...args) },
      deleteSession: { mutate: (...args: unknown[]) => mocks.deleteSessionMock(...args) },
    },
  },
}));

import { createRoot } from "solid-js";
import { createDemoChat } from "../client/chat-context.js";
import { selectStreamingToolSteps } from "../client/pages/assistant.js";
import { copyIconImport } from "../client/pages/icons.js";

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
};

const sampleSession = (id: string): ChatSessionSummary => ({
  id,
  title: `Session ${id}`,
  updatedAt: Date.now(),
  messageCount: 2,
});

describe("createDemoChat race-condition, attachment, and voice regressions", () => {
  beforeEach(() => {
    mocks.toastMock.mockReset();
    mocks.getSessionMock.mockReset();
    mocks.listSessionsMock.mockReset();
    mocks.deleteSessionMock.mockReset();
    mocks.loadSessionSpy.mockReset();
    mocks.stopSpy.mockReset();
    mocks.resetSpy.mockReset();
    mocks.sendSpy.mockReset().mockResolvedValue(undefined);
    mocks.recorderStartSpy.mockReset().mockImplementation(async () => {
      mocks.recorderStateValue = "recording";
    });
    mocks.recorderStopSpy.mockReset().mockImplementation(async () => {
      mocks.recorderStateValue = "idle";
      return null;
    });
    mocks.recorderCancelSpy.mockReset();
    mocks.recorderStateValue = "idle";
    mocks.chatSessionIdValue = undefined;
    mocks.chatStatusValue = "idle";
    mocks.lastOnSession = undefined;

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ mode: "mock" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    mocks.listSessionsMock.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("aborts and discards stale selectSession responses and suppresses AbortError toasts", async () => {
    const req1 = deferred<{ id: string; messages: UiMessage[] }>();
    const req2 = deferred<{ id: string; messages: UiMessage[] }>();
    const signals: (AbortSignal | undefined)[] = [];

    mocks.getSessionMock
      .mockImplementationOnce((_input: { id: string }, opts?: { signal?: AbortSignal }) => {
        signals.push(opts?.signal);
        return req1.promise;
      })
      .mockImplementationOnce((_input: { id: string }, opts?: { signal?: AbortSignal }) => {
        signals.push(opts?.signal);
        return req2.promise;
      });

    await createRoot(async (dispose) => {
      const ctx = createDemoChat();
      await flush();

      ctx.selectSession("sess-1");
      ctx.selectSession("sess-2");

      expect(signals[0]?.aborted).toBe(true);
      expect(signals[1]?.aborted).toBe(false);

      // Resolve #2 first, then #1 resolves late — #1 must NOT overwrite #2.
      req2.resolve({ id: "sess-2", messages: [] });
      await flush();
      expect(mocks.loadSessionSpy).toHaveBeenCalledTimes(1);
      expect(mocks.loadSessionSpy).toHaveBeenCalledWith("sess-2", []);

      req1.resolve({ id: "sess-1", messages: [] });
      await flush();
      expect(mocks.loadSessionSpy).toHaveBeenCalledTimes(1);
      expect(mocks.toastMock).not.toHaveBeenCalled();

      dispose();
    });
  });

  it("aborts in-flight selectSession on newChat, onSend, deleteSession, and dispose without error toasts", async () => {
    const reqA = deferred<{ id: string; messages: UiMessage[] }>();
    const reqB = deferred<{ id: string; messages: UiMessage[] }>();
    const reqC = deferred<{ id: string; messages: UiMessage[] }>();
    const reqD = deferred<{ id: string; messages: UiMessage[] }>();
    const signals: (AbortSignal | undefined)[] = [];

    for (const def of [reqA, reqB, reqC, reqD]) {
      mocks.getSessionMock.mockImplementationOnce((_input: { id: string }, opts?: { signal?: AbortSignal }) => {
        signals.push(opts?.signal);
        return def.promise;
      });
    }
    mocks.deleteSessionMock.mockResolvedValue({ deleted: true });

    await createRoot(async (dispose) => {
      const ctx = createDemoChat();
      await flush();

      // 1. Superseded by newChat
      ctx.selectSession("sess-a");
      ctx.newChat();
      expect(signals[0]?.aborted).toBe(true);
      reqA.reject(new DOMException("Aborted", "AbortError"));
      await flush();

      // 2. Superseded by onSend
      ctx.selectSession("sess-b");
      await ctx.onSend("hello");
      expect(signals[1]?.aborted).toBe(true);
      reqB.reject(new Error("late failure after send"));
      await flush();

      // 3. Superseded by deleteSession
      ctx.selectSession("sess-c");
      ctx.deleteSession("sess-c");
      expect(signals[2]?.aborted).toBe(true);
      reqC.resolve({ id: "sess-c", messages: [] });
      await flush();

      // 4. Superseded by dispose
      ctx.selectSession("sess-d");
      dispose();
      expect(signals[3]?.aborted).toBe(true);
      reqD.reject(new Error("late failure after unmount"));
      await flush();

      expect(mocks.loadSessionSpy).not.toHaveBeenCalled();
      expect(mocks.toastMock).not.toHaveBeenCalled();
    });
  });

  it("prevents stale listSessions responses from resurrecting optimistically deleted sessions", async () => {
    const initialList = deferred<ChatSessionSummary[]>();
    const staleRefresh = deferred<ChatSessionSummary[]>();
    const deleteOp = deferred<{ deleted: boolean }>();
    const postDeleteList = deferred<ChatSessionSummary[]>();

    mocks.listSessionsMock
      .mockReturnValueOnce(initialList.promise)
      .mockReturnValueOnce(staleRefresh.promise)
      .mockReturnValueOnce(postDeleteList.promise);
    mocks.deleteSessionMock.mockReturnValueOnce(deleteOp.promise);

    await createRoot(async (dispose) => {
      const ctx = createDemoChat();
      await flush();

      initialList.resolve([sampleSession("s1"), sampleSession("s2")]);
      await flush();
      expect(ctx.sessions().map(s => s.id)).toEqual(["s1", "s2"]);

      // Start a refresh (via onSend) that will return stale ["s1", "s2"] late.
      const sendPromise = ctx.onSend("ping");
      await flush();

      // Optimistically delete s1 while staleRefresh is still in flight.
      ctx.deleteSession("s1");
      expect(ctx.sessions().map(s => s.id)).toEqual(["s2"]);

      // Stale listSessions resolves with s1 still present — must be discarded!
      staleRefresh.resolve([sampleSession("s1"), sampleSession("s2")]);
      await sendPromise;
      await flush();
      expect(ctx.sessions().map(s => s.id)).toEqual(["s2"]);

      // Complete backend delete, then resolve clean post-delete re-sync.
      deleteOp.resolve({ deleted: true });
      await flush();
      postDeleteList.resolve([sampleSession("s2")]);
      await flush();
      expect(ctx.sessions().map(s => s.id)).toEqual(["s2"]);

      dispose();
    });
  });

  it("filters deletingIds from newer listSessions responses while delete is in flight and re-syncs on error", async () => {
    const deleteOp = deferred<{ deleted: boolean }>();
    const duringDeleteList = deferred<ChatSessionSummary[]>();
    const afterFailureList = deferred<ChatSessionSummary[]>();

    mocks.listSessionsMock
      .mockResolvedValueOnce([sampleSession("s1"), sampleSession("s2")])
      .mockReturnValueOnce(duringDeleteList.promise)
      .mockReturnValueOnce(afterFailureList.promise);
    mocks.deleteSessionMock.mockReturnValueOnce(deleteOp.promise);

    await createRoot(async (dispose) => {
      const ctx = createDemoChat();
      await flush();
      expect(ctx.sessions().map(s => s.id)).toEqual(["s1", "s2"]);

      // Start deleting s1 (optimistically removed, added to deletingIds).
      ctx.deleteSession("s1");
      expect(ctx.sessions().map(s => s.id)).toEqual(["s2"]);

      // A newer refresh starts WHILE delete is still in flight (seq === refreshSeq) and server still has s1.
      const sendPromise = ctx.onSend("hi");
      await flush();
      duringDeleteList.resolve([sampleSession("s1"), sampleSession("s2")]);
      await sendPromise;
      await flush();
      // s1 must remain filtered out because it is still in deletingIds.
      expect(ctx.sessions().map(s => s.id)).toEqual(["s2"]);

      // Now delete fails on server -> destructive toast + re-sync restores s1 cleanly.
      deleteOp.reject(new Error("server error"));
      await flush();
      expect(mocks.toastMock).toHaveBeenCalledWith({
        title: "Failed to delete conversation",
        variant: "destructive",
      });
      afterFailureList.resolve([sampleSession("s1"), sampleSession("s2")]);
      await flush();
      expect(ctx.sessions().map(s => s.id)).toEqual(["s1", "s2"]);

      dispose();
    });
  });

  it("still shows destructive toast when the current selectSession fails with a non-abort error", async () => {
    mocks.getSessionMock.mockRejectedValueOnce(new Error("network down"));

    await createRoot(async (dispose) => {
      const ctx = createDemoChat();
      await flush();

      ctx.selectSession("sess-err");
      await flush();

      expect(mocks.toastMock).toHaveBeenCalledWith({
        title: "Unable to load conversation",
        variant: "destructive",
      });

      dispose();
    });
  });

  it("binds pending attachments exclusively via onSession and revokes orphaned pending URLs on newChat/selectSession", async () => {
    let seq = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:http://localhost/ctx-${++seq}`);
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    mocks.getSessionMock.mockResolvedValue({ id: "sess-existing", messages: [] });

    await createRoot(async (dispose) => {
      const ctx = createDemoChat();
      await flush();

      // Case 1: Send without session event -> pending URLs are revoked on newChat.
      ctx.composer.onAttach?.([new File(["img"], "orphan.png", { type: "image/png" })]);
      await ctx.onSend("first unsaved");
      expect(revokeObjectURL).not.toHaveBeenCalled();

      ctx.newChat();
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/ctx-1");

      // Case 2: Send without session event -> pending URLs are revoked on selectSession (not bound to loaded session).
      ctx.composer.onAttach?.([new File(["img"], "orphan2.png", { type: "image/png" })]);
      await ctx.onSend("second unsaved");
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);

      ctx.selectSession("sess-existing");
      await flush();
      expect(revokeObjectURL).toHaveBeenCalledTimes(2);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/ctx-2");

      // Case 3: When server emits onSession during send, pending URLs bind to that session and survive until deleteSession.
      ctx.newChat();
      mocks.sendSpy.mockImplementationOnce(async () => {
        mocks.lastOnSession?.("sess-created");
      });
      ctx.composer.onAttach?.([new File(["img"], "bound.png", { type: "image/png" })]);
      await ctx.onSend("saved turn");
      expect(revokeObjectURL).toHaveBeenCalledTimes(2);

      // Switching away must NOT revoke the bound session's blob URL.
      ctx.newChat();
      expect(revokeObjectURL).toHaveBeenCalledTimes(2);

      // Deleting the bound session revokes its blob URL.
      mocks.deleteSessionMock.mockResolvedValue({ deleted: true });
      ctx.deleteSession("sess-created");
      await flush();
      expect(revokeObjectURL).toHaveBeenCalledTimes(3);
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/ctx-3");

      dispose();
    });
  });

  it("separates attachment-free card/renderer sends from composer submissions and preserves pending draft and attachments", async () => {
    let seq = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:http://localhost/card-${++seq}`);
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    await createRoot(async (dispose) => {
      const ctx = createDemoChat();
      await flush();

      ctx.composer.onAttach?.([
        new File(["draft"], "notes.txt", { type: "text/plain" }),
        new File(["img"], "preview.png", { type: "image/png" }),
      ]);
      ctx.composer.onInput?.("My pending draft");
      expect(ctx.composer.value).toBe("My pending draft");
      expect(ctx.composer.attachments?.map(item => item.name)).toEqual(["notes.txt", "preview.png"]);

      // Card/renderer send through ChatPanel passes 1 argument: sends text only, leaves draft & attachments intact.
      await ctx.onPanelSend("Start the example job");
      expect(mocks.sendSpy).toHaveBeenNthCalledWith(1, "Start the example job", undefined);
      expect(ctx.composer.value).toBe("My pending draft");
      expect(ctx.composer.attachments?.map(item => item.name)).toEqual(["notes.txt", "preview.png"]);
      expect(revokeObjectURL).not.toHaveBeenCalled();

      // Direct chat.send also bypasses pending composer attachments and preserves draft state.
      await ctx.chat.send("Direct follow-up");
      expect(mocks.sendSpy).toHaveBeenNthCalledWith(2, "Direct follow-up", undefined);
      expect(ctx.composer.value).toBe("My pending draft");
      expect(ctx.composer.attachments?.map(item => item.name)).toEqual(["notes.txt", "preview.png"]);
      expect(revokeObjectURL).not.toHaveBeenCalled();

      // Composer submission passes 2 arguments: consumes pending attachments and clears the draft.
      await ctx.onPanelSend("My pending draft", undefined);
      expect(mocks.sendSpy).toHaveBeenNthCalledWith(3, "My pending draft", [
        { id: expect.any(String), name: "notes.txt", mimeType: "text/plain", size: 5 },
        {
          id: expect.any(String),
          name: "preview.png",
          mimeType: "image/png",
          size: 3,
          url: "blob:http://localhost/card-1",
        },
      ]);
      expect(ctx.composer.value).toBe("");
      expect(ctx.composer.attachments).toEqual([]);

      dispose();
    });
  });

  it("appends simulated voice fallback only when media capture is unavailable and neither cancelled nor errored", async () => {
    vi.stubGlobal("MediaRecorder", undefined);

    await createRoot(async (dispose) => {
      const ctx = createDemoChat();
      await flush();

      // 1. Simulated mode, normal start -> stop: appends fallback prompt.
      ctx.composer.voice?.onToggle();
      await flush();
      expect(ctx.composer.voice?.state).toBe("recording");

      ctx.composer.voice?.onToggle();
      await flush();
      expect(ctx.composer.value).toBe("Show me host telemetry and a demo asset.");

      // 2. Simulated mode, cancelled mid-recording: must NOT append.
      ctx.composer.onInput?.("");
      ctx.composer.voice?.onToggle();
      await flush();
      ctx.composer.voice?.onCancel?.();
      await flush();
      expect(ctx.composer.value).toBe("");

      // 3. Simulated mode, stop resolves after cancel: must NOT append.
      const pendingStop = deferred<Blob | null>();
      mocks.recorderStopSpy.mockReturnValueOnce(pendingStop.promise);
      ctx.composer.voice?.onToggle();
      await flush();
      ctx.composer.voice?.onToggle();
      ctx.composer.voice?.onCancel?.();
      pendingStop.resolve(null);
      await flush();
      expect(ctx.composer.value).toBe("");

      // 4. Simulated mode, errored: must NOT append.
      const pendingErrorStop = deferred<Blob | null>();
      mocks.recorderStopSpy.mockReturnValueOnce(pendingErrorStop.promise);
      ctx.composer.voice?.onToggle();
      await flush();
      ctx.composer.voice?.onToggle();
      mocks.recorderOnError?.(new Error("mic failed"));
      pendingErrorStop.resolve(null);
      await flush();
      expect(ctx.composer.value).toBe("");

      // 5. Real media capture supported, stop resolves null (e.g. empty capture): must NOT append.
      vi.stubGlobal("MediaRecorder", class FakeMediaRecorder {});
      vi.stubGlobal("navigator", {
        mediaDevices: { getUserMedia: vi.fn() },
      });
      ctx.composer.voice?.onToggle();
      await flush();
      ctx.composer.voice?.onToggle();
      await flush();
      expect(ctx.composer.value).toBe("");

      // 6. Disposed while stop is in flight: must NOT append.
      vi.stubGlobal("MediaRecorder", undefined);
      const pendingDisposeStop = deferred<Blob | null>();
      mocks.recorderStopSpy.mockReturnValueOnce(pendingDisposeStop.promise);
      ctx.composer.voice?.onToggle();
      await flush();
      ctx.composer.voice?.onToggle();
      dispose();
      pendingDisposeStop.resolve(null);
      await flush();
      expect(ctx.composer.value).toBe("");
    });
  });
});

describe("selectStreamingToolSteps", () => {
  const toolPart: ToolPart = {
    type: "tool",
    id: "t1",
    name: "read_host_telemetry",
    args: {},
    status: "running",
  };

  it("returns tool parts only when the last message is a streaming assistant message", () => {
    const doneAssistant: UiMessage = {
      id: "a1",
      role: "assistant",
      status: "done",
      parts: [{ ...toolPart, status: "done" }, { type: "text", text: "Done" }],
      createdAt: 1,
    };
    const nextUser: UiMessage = {
      id: "u2",
      role: "user",
      status: "done",
      parts: [{ type: "text", text: "Next question" }],
      createdAt: 2,
    };
    const streamingAssistant: UiMessage = {
      id: "a2",
      role: "assistant",
      status: "streaming",
      parts: [toolPart],
      createdAt: 3,
    };

    expect(selectStreamingToolSteps([])).toEqual([]);
    expect(selectStreamingToolSteps([doneAssistant])).toEqual([]);
    expect(selectStreamingToolSteps([doneAssistant, nextUser])).toEqual([]);
    expect(selectStreamingToolSteps([doneAssistant, nextUser, streamingAssistant])).toEqual([toolPart]);
    expect(selectStreamingToolSteps([{ ...streamingAssistant, status: "aborted" }])).toEqual([]);
    expect(selectStreamingToolSteps([{ ...streamingAssistant, status: "error" }])).toEqual([]);
  });
});

describe("copyIconImport", () => {
  beforeEach(() => {
    mocks.toastMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows Copied success toast when navigator.clipboard.writeText succeeds", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    await copyIconImport({ name: "IconSearch" });

    expect(writeText).toHaveBeenCalledWith('import { IconSearch } from "@pelen/kit/ui";');
    expect(mocks.toastMock).toHaveBeenCalledWith({
      title: "Copied IconSearch",
      description: 'import { IconSearch } from "@pelen/kit/ui";',
      variant: "success",
    });
  });

  it("falls back to info toast when navigator.clipboard is unavailable", async () => {
    vi.stubGlobal("navigator", {});

    await copyIconImport({ name: "IconSearch" });

    expect(mocks.toastMock).toHaveBeenCalledWith({
      title: "IconSearch",
      description: 'import { IconSearch } from "@pelen/kit/ui";',
      variant: "info",
    });
  });

  it("falls back to info toast when navigator.clipboard.writeText rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("permission denied"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    await copyIconImport({ name: "IconSearch" });

    expect(mocks.toastMock).toHaveBeenCalledWith({
      title: "IconSearch",
      description: 'import { IconSearch } from "@pelen/kit/ui";',
      variant: "info",
    });
  });
});
