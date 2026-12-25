import { createEffect, createResource, createSignal, on, onCleanup } from "solid-js";
import {
  Button, ChatPanel, ChatSessionList, IconPlus, IconSparkles, toast,
  type ChatRendererProps, type ComposerVoice, type PelenChat,
} from "@pelen/kit/ui";
import { attempt, trpc } from "../lib/trpc.ts";

export function ChatView(props: ChatRendererProps & { chat: PelenChat; voice: ComposerVoice }) {
  const chat = props.chat;
  const [historyOpen, setHistoryOpen] = createSignal(false);
  const [selecting, setSelecting] = createSignal(false);
  const [sessions, { refetch }] = createResource(() => attempt(() => trpc.chat.listSessions.query()));
  const streaming = () => chat.status() === "streaming";
  let request = 0;
  onCleanup(() => { request++; });
  createEffect(on(streaming, active => {
    if (!active) void refetch();
  }, { defer: true }));

  function newChat() {
    request++;
    setSelecting(false);
    setHistoryOpen(false);
    props.voice.onCancel?.();
    chat.reset();
  }

  async function select(id: string) {
    if (chat.sessionId() === id) {
      setHistoryOpen(false);
      return;
    }
    const current = ++request;
    setSelecting(true);
    const session = await attempt(() => trpc.chat.getSession.query({ id }));
    if (current !== request) return;
    setSelecting(false);
    if (session === null) {
      toast({ title: "Chat no longer available", variant: "warning" });
      void refetch();
    } else if (session) {
      props.voice.onCancel?.();
      // JSON omits undefined fields. ToolPart requires its args key even when absent.
      chat.loadSession(id, session.messages.map(message => ({
        ...message,
        parts: message.parts.map(part => part.type === "tool" ? { ...part, args: part.args } : part),
      })));
      setHistoryOpen(false);
    }
  }

  async function remove(id: string) {
    const result = await attempt(() => trpc.chat.deleteSession.mutate({ id }));
    if (!result) return;
    if (id === chat.sessionId()) newChat();
    void refetch();
  }

  async function removeMany(ids: string[]) {
    const results = await Promise.all(ids.map(id => attempt(() => trpc.chat.deleteSession.mutate({ id }))));
    if (ids.some((id, index) => results[index] && id === chat.sessionId())) newChat();
    void refetch();
  }

  return (
    <div class="flex h-[calc(100dvh-3.5rem)] min-h-0 flex-col md:h-dvh xl:flex-row">
      <div class="page-heading shrink-0 border-b border-border p-3 xl:hidden">
        <Button size="sm" variant="outline" aria-expanded={historyOpen()} onClick={() => {
          if (!historyOpen()) props.voice.onCancel?.();
          setHistoryOpen(!historyOpen());
        }}>
          {historyOpen() ? "Back to chat" : "History"}
        </Button>
        <Button size="sm" onClick={newChat}><IconPlus />New Chat</Button>
      </div>
      <aside class="min-h-0 w-full flex-1 flex-col border-r border-border bg-card/40 xl:flex xl:w-72 xl:flex-none"
        classList={{ hidden: !historyOpen(), flex: historyOpen() }}>
        <ChatSessionList class="min-h-0 flex-1" sessions={sessions() ?? []}
          activeId={chat.sessionId()} onSelect={select} onNew={newChat} onDelete={remove} onBulkDelete={removeMany} confirmDelete loading={sessions.loading || selecting()} />
      </aside>
      <div class="min-h-0 min-w-0 flex-1 xl:block" classList={{ hidden: historyOpen() }}>
        <ChatPanel chat={chat} variant="page" showUsage title={<h1>Pelenloth AI</h1>}
          renderers={props.renderers} onAction={props.onAction}
          emptyState={<div class="grid justify-items-center gap-3">
            <IconSparkles size={32} class="text-primary" />
            <p class="text-xl font-semibold">What would you like to work on?</p>
            <p class="text-sm text-muted-foreground">Ask a question or describe a task below.</p>
          </div>}
          composer={{ voice: props.voice, disabled: selecting(), placeholder: "Ask Pelenloth AI to create, triage, break down, or analyze tasks..." }} />
      </div>
    </div>
  );
}
