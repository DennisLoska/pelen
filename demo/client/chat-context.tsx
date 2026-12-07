import type { ChatAttachmentRef, ChatSessionSummary, UiMessage } from "pelen/chat";
import {
  createPelenChat,
  createVoiceRecorder,
  toast,
  type ChatPanelProps,
  type ComposerVoice,
  type PelenChat,
} from "pelen/ui";
import { createContext, createEffect, createSignal, on, onCleanup, onMount, useContext, type ParentProps } from "solid-js";
import { createAttachments } from "./attachments.js";
import { chatTransport, pelenClient } from "./trpc.js";

function createDemoChat() {
  const [mode, setMode] = createSignal<"live" | "mock">("mock");
  const [ready, setReady] = createSignal(false);
  const [sessions, setSessions] = createSignal<ChatSessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = createSignal(true);
  const files = createAttachments();
  const [draft, setDraft] = createSignal("");

  const recorder = createVoiceRecorder({
    onAudio(blob) {
      const ext = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "m4a" : "webm";
      const file = new File([blob], `voice-note-${Date.now()}.${ext}`, {
        type: blob.type || "audio/webm",
      });
      files.add([file]);
      toast({ title: "Voice clip attached", variant: "success" });
    },
    onError() {
      toast({ title: "Microphone unavailable", description: "Check browser permissions and try again.", variant: "warning" });
    },
  });

  const handleVoiceToggle = async (): Promise<void> => {
    if (recorder.state() === "recording") {
      const clip = await recorder.stop();
      if (clip === null) {
        setDraft(previous => (previous ? `${previous} ` : "") + "Show me host telemetry and a demo asset.");
      }
      return;
    }
    await recorder.start();
  };

  const voice: ComposerVoice = {
    get state() { return recorder.state(); },
    get elapsedMs() { return recorder.elapsedMs(); },
    get levels() { return recorder.levels(); },
    onToggle: () => { void handleVoiceToggle(); },
    onCancel: () => recorder.cancel(),
  };

  let disposed = false;
  const controller = createPelenChat({ transport: chatTransport });

  const refreshSessions = async (): Promise<void> => {
    try {
      const list = await pelenClient.chat.listSessions.query();
      if (!disposed) {
        setSessions(list);
      }
    } catch {
      // Keep current session list if backend is temporarily unreachable.
    } finally {
      if (!disposed) {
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
        if (!healthController.signal.aborted && body && typeof body === "object" && "mode" in body && body.mode === "live") {
          setMode("live");
        }
      }
    } catch {
      // Health probe failures fall back to mock indicator.
    } finally {
      if (!healthController.signal.aborted) {
        setReady(true);
      }
    }
    await refreshSessions();
  });

  onCleanup(() => {
    disposed = true;
    healthController.abort();
  });

  createEffect(on(
    () => [controller.sessionId(), controller.status()] as const,
    ([sessionId, status]) => {
      if (sessionId) {
        files.bindSession(sessionId);
      }
      if (status !== "streaming" && ready()) {
        void refreshSessions();
      }
    },
    { defer: true },
  ));

  const clearDraft = (): void => {
    recorder.cancel();
    setDraft("");
    files.clear();
  };

  const selectSession = async (id: string): Promise<void> => {
    if (id === controller.sessionId()) {
      return;
    }
    controller.stop();
    clearDraft();
    try {
      const loaded = await pelenClient.chat.getSession.query({ id });
      if (!disposed && loaded) {
        const normalized: UiMessage[] = loaded.messages.map(msg => ({
          ...msg,
          parts: msg.parts.map(part =>
            part.type === "tool" ? { ...part, args: part.args } : part,
          ),
        })) as UiMessage[];
        controller.loadSession(loaded.id, normalized);
      }
    } catch {
      toast({ title: "Unable to load conversation", variant: "destructive" });
    }
  };

  const deleteSession = async (id: string): Promise<void> => {
    if (controller.sessionId() === id) {
      controller.stop();
      controller.reset();
      clearDraft();
    }
    files.revokeSession(id);
    setSessions(previous => previous.filter(session => session.id !== id));
    try {
      await pelenClient.chat.deleteSession.mutate({ id });
    } catch {
      toast({ title: "Failed to delete conversation", variant: "destructive" });
      await refreshSessions();
    }
  };

  const newChat = (): void => {
    controller.stop();
    clearDraft();
    controller.reset();
  };

  const onSend = async (text: string, attachments?: ChatAttachmentRef[]): Promise<void> => {
    if (!ready() || controller.status() === "streaming") {
      return;
    }
    const outgoingAttachments = attachments ?? (files.attachments().length > 0 ? files.toRefs() : undefined);
    recorder.cancel();
    setDraft("");
    files.commit(controller.sessionId());
    await controller.send(text, outgoingAttachments);
    const activeId = controller.sessionId();
    if (activeId) {
      files.bindSession(activeId);
    }
    await refreshSessions();
  };

  const chat: PelenChat = {
    ...controller,
    send: onSend,
  };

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
