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
import { voiceAttachmentFile } from "./attachments.js";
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
  let voiceStopping = false;

  const controller = createPelenChat({
    transport: chatTransport,
    uploads: true,
  });

  const cancelPendingSelect = (): number => {
    sessionOpSeq += 1;
    selectAbort?.abort();
    selectAbort = undefined;
    return sessionOpSeq;
  };

  const recorder = createVoiceRecorder({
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
    voiceStopping = false;
    recorder.cancel();
  };

  const handleVoiceToggle = async (): Promise<void> => {
    if (disposed || voiceStopping) {
      return;
    }
    if (recorder.state() === "recording") {
      voiceStopping = true;
      const seq = voiceSessionSeq;
      const wasSimulated = voiceSimulated;
      voiceSimulated = false;
      try {
        const clip = await recorder.stop();
        if (disposed || seq !== voiceSessionSeq || voiceCancelled || voiceErrored) {
          return;
        }
        if (clip !== null) {
          controller.uploads?.add([voiceAttachmentFile(clip)]);
          return;
        }
        if (wasSimulated) {
          setDraft(previous => (previous ? `${previous} ` : "") + "Show me host telemetry and a demo asset.");
        }
      } finally {
        if (seq === voiceSessionSeq) {
          voiceStopping = false;
        }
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
    controller.uploads?.clear();
    setDraft("");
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
    }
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
    controller.reset();
  };

  const canAcceptSubmission = (
    text: string,
    attachments: ChatAttachmentRef[] | undefined,
    source: "composer" | "direct",
  ): boolean => {
    if (!ready() || controller.status() === "streaming") {
      return false;
    }
    const hasText = text.trim().length > 0;
    const uploads = controller.uploads;
    if (source === "composer") {
      if (uploads !== undefined && !uploads.canSend()) {
        return false;
      }
      const hasAttachments =
        (attachments !== undefined && attachments.length > 0)
        || (attachments === undefined && (uploads?.readyRefs().length ?? 0) > 0);
      return hasText || hasAttachments;
    }
    if (attachments === undefined) {
      if (uploads !== undefined && !uploads.canSend()) {
        return false;
      }
      return hasText || (uploads?.readyRefs().length ?? 0) > 0;
    }
    return hasText || attachments.length > 0;
  };

  const submit = async (
    text: string,
    attachments: ChatAttachmentRef[] | undefined,
    source: "composer" | "direct",
  ): Promise<void> => {
    if (!canAcceptSubmission(text, attachments, source)) {
      return;
    }
    cancelPendingSelect();
    if (source === "composer") {
      cancelVoice();
      setDraft("");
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

  // ChatPanel passes one argument for renderer follow-ups (text-only) and two for composer submissions and suggestions.
  const onPanelSend: NonNullable<ChatPanelProps["onSend"]> = (...args) =>
    args.length === 1 ? submit(args[0], [], "direct") : onSend(...args);

  const composer: NonNullable<ChatPanelProps["composer"]> = {
    get disabled() { return !ready(); },
    get value() { return draft(); },
    onInput: setDraft,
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
