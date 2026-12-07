import { messageText, scriptedReply, scriptedTransport, sseTransport, type ChatAttachmentRef, type ChatSessionSummary, type ChatTransport, type UiMessage } from "pelen/chat";
import { createPelenChat, type ChatPanelProps, type PelenChat } from "pelen/ui";
import { createContext, createEffect, createSignal, on, onCleanup, onMount, useContext, type ParentProps } from "solid-js";
import { unwrap } from "solid-js/store";
import { createAttachments } from "./attachments.js";
import { createVoiceInput } from "./voice.js";

function mockAnswer(prompt: string): string {
  return `**Mock assistant**\n\nYou asked: ${prompt}\n\nThe scripted transport demonstrates streaming, tool calls and Markdown without a provider key. Pelen includes themes, chat, server handlers and Solid components. Try AI Settings or the component showcase to explore more.`;
}

function createDemoChat() {
  const [mode, setMode] = createSignal<"live" | "mock">("mock");
  const [ready, setReady] = createSignal(false);
  const [sessions, setSessions] = createSignal<ChatSessionSummary[]>([]);
  const history = new Map<string, UiMessage[]>();
  const files = createAttachments();
  const [draft, setDraft] = createSignal("");
  const voice = createVoiceInput(text => setDraft(previous => previous ? `${previous} ${text}` : text));
  const health = new AbortController();
  onMount(async () => {
    try {
      const response = await fetch("/api/health", { signal: health.signal });
      if (response.ok) {
        const body: unknown = await response.json();
        if (!health.signal.aborted && body && typeof body === "object" && "mode" in body && body.mode === "live") setMode("live");
      }
    } catch { /* Mock mode works without a backend. */ }
    finally { if (!health.signal.aborted) setReady(true); }
  });
  onCleanup(() => health.abort());

  const live = sseTransport({ url: "/api/chat" });
  const mock = scriptedTransport({
    script: req => {
      const prompt = req.message.content || req.message.attachments?.map(attachment => attachment.name).join(", ") || "";
      return scriptedReply(mockAnswer(prompt), {
        sessionId: req.sessionId ?? crypto.randomUUID(),
        toolCall: { id: "t1", name: "search_pelen_docs", args: { query: prompt }, summary: "3 results" },
      });
    },
  });
  const transport: ChatTransport = (req, signal) => (mode() === "live" ? live : mock)(req, signal);
  const controller = createPelenChat({ transport });

  function saveSession(): void {
    const id = controller.sessionId();
    if (!id) return;
    const messages = controller.messages();
    history.set(id, structuredClone(unwrap(messages)));
    const firstUser = messages.find(message => message.role === "user");
    const title = firstUser ? messageText(firstUser).slice(0, 64) || "Attachment" : "New chat";
    const summary = { id, title, updatedAt: messages.at(-1)?.createdAt ?? Date.now(), messageCount: messages.length };
    setSessions(previous => [summary, ...previous.filter(session => session.id !== id)].sort((a, b) => b.updatedAt - a.updatedAt));
  }
  // Track session identity, message count and terminal status; take a full snapshot on navigation.
  createEffect(on(() => [controller.sessionId(), controller.messages().length, controller.status()], saveSession));

  const clearDraft = (): void => { voice.cancel(); setDraft(""); files.clear(); };
  const selectSession = (id: string): void => {
    if (id === controller.sessionId() || !history.has(id)) return;
    controller.stop();
    saveSession();
    clearDraft();
    controller.loadSession(id, structuredClone(history.get(id)!));
  };
  const newChat = (): void => {
    controller.stop();
    saveSession();
    clearDraft();
    controller.reset();
  };

  const onSend = async (text: string, attachments?: ChatAttachmentRef[]): Promise<void> => {
    if (!ready() || controller.status() === "streaming") return;
    clearDraft();
    await controller.send(text, attachments);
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
  return { mode, ready, chat, composer, onSend, sessions, activeSessionId: controller.sessionId, selectSession, newChat };
}

const ChatContext = createContext<ReturnType<typeof createDemoChat>>();

export function ChatProvider(props: ParentProps) {
  return <ChatContext.Provider value={createDemoChat()}>{props.children}</ChatContext.Provider>;
}

export function useDemoChat() {
  const context = useContext(ChatContext);
  if (!context) throw new Error("ChatProvider is missing.");
  return context;
}
