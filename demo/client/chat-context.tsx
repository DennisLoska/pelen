import type { ChatAttachmentRef, ChatSessionSummary, UiMessage } from "@pelen/kit/chat";
import {
  createPelenChat,
  createVoiceRecorder,
  toast,
  type ChatPanelProps,
  type ComposerVoice,
  type PelenChat,
} from "@pelen/kit/ui";
import { createContext, createEffect, createSignal, on, onCleanup, onMount, useContext, type ParentProps } from "solid-js";
import { createAttachments } from "./attachments.js";
import { chatTransport, pelenClient } from "./trpc.js";

function isAbortError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const record = err as { name?: unknown; cause?: unknown };
  if (record.name === "AbortError") {
    return true;
  }
  if (record.cause !== undefined && record.cause !== err) {
    return isAbortError(record.cause);
  }
  return false;
}

function isMediaCaptureSupported(): boolean {
  return (
    typeof globalThis.MediaRecorder === "function"
    && typeof navigator !== "undefined"
    && typeof navigator.mediaDevices?.getUserMedia === "function"
  );
}

export function createDemoChat() {
  const [mode, setMode] = createSignal<"live" | "mock">("mock");
  const [ready, setReady] = createSignal(false);
  const [sessions, setSessions] = createSignal<ChatSessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = createSignal(true);
  const files = createAttachments();
  const [draft, setDraft] = createSignal("");

  let disposed = false;
  let sessionOpSeq = 0;
  let selectAbort: AbortController | undefined;
  let refreshSeq = 0;
  const deletingIds = new Set<string>();

  let voiceSessionSeq = 0;
  let voiceSimulated = false;
  let voiceErrored = false;
  let voiceCancelled = false;

  const cancelPendingSelect = (): number => {
    sessionOpSeq += 1;
    selectAbort?.abort();
    selectAbort = undefined;
    return sessionOpSeq;
  };

  const recorder = createVoiceRecorder({
    onAudio(blob) {
      if (disposed) {
        return;
      }
      const ext = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "m4a" : "webm";
      const file = new File([blob], `voice-note-${Date.now()}.${ext}`, {
        type: blob.type || "audio/webm",
      });
      files.add([file]);
      toast({ title: "Voice clip attached", variant: "success" });
    },
    onError() {
      voiceErrored = true;
      voiceSimulated = false;
      if (!disposed) {
        toast({ title: "Microphone unavailable", description: "Check browser permissions and try again.", variant: "warning" });
      }
    },
  });

  const cancelVoice = (): void => {
    voiceSessionSeq += 1;
    voiceCancelled = true;
    voiceSimulated = false;
    recorder.cancel();
  };

  const handleVoiceToggle = async (): Promise<void> => {
    if (disposed) {
      return;
    }
    if (recorder.state() === "recording") {
      const seq = voiceSessionSeq;
      const wasSimulated = voiceSimulated;
      const clip = await recorder.stop();
      if (
        !disposed
        && seq === voiceSessionSeq
        && wasSimulated
        && !voiceCancelled
        && !voiceErrored
        && clip === null
      ) {
        setDraft(previous => (previous ? `${previous} ` : "") + "Show me host telemetry and a demo asset.");
      }
      return;
    }
    const seq = ++voiceSessionSeq;
    voiceCancelled = false;
    voiceErrored = false;
    voiceSimulated = !isMediaCaptureSupported();
    await recorder.start();
    if (disposed || seq !== voiceSessionSeq || voiceErrored || voiceCancelled || recorder.state() !== "recording") {
      voiceSimulated = false;
    }
  };

  const voice: ComposerVoice = {
    get state() { return recorder.state(); },
    get elapsedMs() { return recorder.elapsedMs(); },
    get levels() { return recorder.levels(); },
    onToggle: () => { void handleVoiceToggle(); },
    onCancel: cancelVoice,
  };

  const controller = createPelenChat({
    transport: chatTransport,
    onSession: (id) => {
      files.bindSession(id);
    },
  });

  const refreshSessions = async (): Promise<void> => {
    const seq = ++refreshSeq;
    try {
      const list = await pelenClient.chat.listSessions.query();
      if (!disposed && seq === refreshSeq) {
        setSessions(list.filter(session => !deletingIds.has(session.id)));
      }
    } catch {
      // Keep current session list if backend is temporarily unreachable.
    } finally {
      if (!disposed && seq === refreshSeq) {
        setSessionsLoading(false);
      }
    }
  };

  const healthController = new AbortController();
  onMount(async () => {
    try {
      const response = await fetch("/api/health", { signal: healthController.signal });
      if (response.ok) {
        const body: unknown = await response.json();
        if (!disposed && !healthController.signal.aborted && body && typeof body === "object" && "mode" in body && body.mode === "live") {
          setMode("live");
        }
      }
    } catch {
      // Health probe failures fall back to mock indicator.
    } finally {
      if (!disposed && !healthController.signal.aborted) {
        setReady(true);
      }
    }
    if (!disposed) {
      await refreshSessions();
    }
  });

  onCleanup(() => {
    disposed = true;
    cancelPendingSelect();
    cancelVoice();
    healthController.abort();
  });

  createEffect(on(
    () => [controller.sessionId(), controller.status()] as const,
    ([, status]) => {
      if (status !== "streaming" && ready()) {
        void refreshSessions();
      }
    },
    { defer: true },
  ));

  const clearDraft = (): void => {
    cancelVoice();
    setDraft("");
    files.clear();
  };

  const selectSession = async (id: string): Promise<void> => {
    if (id === controller.sessionId()) {
      if (selectAbort) {
        cancelPendingSelect();
      }
      return;
    }
    const seq = cancelPendingSelect();
    const abortController = new AbortController();
    selectAbort = abortController;
    controller.stop();
    clearDraft();
    files.revokePending();
    try {
      const loaded = await pelenClient.chat.getSession.query({ id }, { signal: abortController.signal });
      if (selectAbort === abortController) {
        selectAbort = undefined;
      }
      if (!disposed && seq === sessionOpSeq && loaded) {
        const normalized: UiMessage[] = loaded.messages.map(msg => ({
          ...msg,
          parts: msg.parts.map(part =>
            part.type === "tool" ? { ...part, args: part.args } : part,
          ),
        })) as UiMessage[];
        controller.loadSession(loaded.id, normalized);
      }
    } catch (err) {
      if (selectAbort === abortController) {
        selectAbort = undefined;
      }
      if (!disposed && seq === sessionOpSeq && !abortController.signal.aborted && !isAbortError(err)) {
        toast({ title: "Unable to load conversation", variant: "destructive" });
      }
    }
  };

  const deleteSession = async (id: string): Promise<void> => {
    if (deletingIds.has(id)) {
      return;
    }
    cancelPendingSelect();
    deletingIds.add(id);
    refreshSeq += 1;
    if (controller.sessionId() === id) {
      controller.stop();
      controller.reset();
      clearDraft();
      files.revokePending();
    }
    files.revokeSession(id);
    setSessions(previous => previous.filter(session => session.id !== id));
    try {
      await pelenClient.chat.deleteSession.mutate({ id });
    } catch {
      if (!disposed) {
        toast({ title: "Failed to delete conversation", variant: "destructive" });
      }
    } finally {
      deletingIds.delete(id);
      if (!disposed) {
        await refreshSessions();
      }
    }
  };

  const newChat = (): void => {
    cancelPendingSelect();
    controller.stop();
    clearDraft();
    files.revokePending();
    controller.reset();
  };

  const submit = async (
    text: string,
    attachments: ChatAttachmentRef[] | undefined,
    source: "composer" | "direct",
  ): Promise<void> => {
    if (!ready() || controller.status() === "streaming") {
      return;
    }
    cancelPendingSelect();
    if (source === "composer") {
      attachments ??= files.attachments().length > 0 ? files.toRefs() : undefined;
      cancelVoice();
      setDraft("");
      files.commit(controller.sessionId());
    }
    await controller.send(text, attachments);
    if (!disposed) {
      await refreshSessions();
    }
  };

  const onSend = (text: string, attachments?: ChatAttachmentRef[]): Promise<void> =>
    submit(text, attachments, "composer");

  const chat: PelenChat = {
    ...controller,
    send: (text, attachments) => submit(text, attachments, "direct"),
  };

  // ChatPanel passes one argument for renderer sends and two for composer submissions and suggestions.
  const onPanelSend: NonNullable<ChatPanelProps["onSend"]> = (...args) =>
    args.length === 1 ? chat.send(...args) : onSend(...args);

  const composer: NonNullable<ChatPanelProps["composer"]> = {
    get disabled() { return !ready(); },
    get value() { return draft(); },
    onInput: setDraft,
    allowAttachments: true,
    onAttach: files.add,
    get attachments() { return files.attachments(); },
    onRemoveAttachment: files.remove,
    voice,
  };

  return {
    mode,
    ready,
    chat,
    composer,
    onSend,
    onPanelSend,
    sessions,
    sessionsLoading,
    activeSessionId: controller.sessionId,
    selectSession: (id: string) => { void selectSession(id); },
    deleteSession: (id: string) => { void deleteSession(id); },
    newChat,
  };
}

const ChatContext = createContext<ReturnType<typeof createDemoChat>>();

export function ChatProvider(props: ParentProps) {
  return <ChatContext.Provider value={createDemoChat()}>{props.children}</ChatContext.Provider>;
}

export function useDemoChat() {
  const context = useContext(ChatContext);
  if (!context) {
    throw new Error("ChatProvider is missing.");
  }
  return context;
}
