import { createEffect, createResource, createSignal, For, on, onCleanup } from "solid-js";
import {
  Button, ChatPanel, ChatSessionList, IconPlus, IconSparkles, toast,
  type ChatRendererProps, type ComposerVoice, type PelenChat,
} from "@pelen/kit/ui";
import { attempt, trpc } from "../lib/trpc.ts";

const starters = [
  "Triage my inbox and suggest priorities",
  "Add an urgent P0 task to prepare demo launch",
  "Show workspace analytics and velocity chart",
  "Break down my top task into execution steps",
  "List all open high-priority tasks",
];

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

  return (
    <div class="flex h-[calc(100dvh-3.5rem)] min-h-0 flex-col md:h-dvh xl:flex-row">
      <div class="page-heading shrink-0 border-b border-border p-3 xl:hidden">
        <Button size="sm" variant="outline" aria-expanded={historyOpen()} onClick={() => {
          if (!historyOpen()) props.voice.onCancel?.();
          setHistoryOpen(!historyOpen());
        }}>
          {historyOpen() ? "Back to chat" : "History & starters"}
        </Button>
        <Button size="sm" onClick={newChat}><IconPlus />New Chat</Button>
      </div>
      <aside class="min-h-0 w-full flex-1 flex-col gap-4 overflow-y-auto border-r border-border bg-surface p-4 xl:flex xl:w-72 xl:flex-none"
        classList={{ hidden: !historyOpen(), flex: historyOpen() }}>
        <Button class="hidden xl:inline-flex" onClick={newChat}><IconPlus />New Chat</Button>
        <ChatSessionList class="max-h-80 shrink-0 rounded-lg border border-border bg-card" sessions={sessions() ?? []}
          activeId={chat.sessionId()} onSelect={select} onNew={newChat} onDelete={remove} confirmDelete loading={sessions.loading || selecting()} />
        <div class="grid gap-1">
          <h2 class="eyebrow mb-1">Prompt starters</h2>
          <For each={starters}>{prompt =>
            <button class="flex items-start gap-2 rounded-lg p-2 text-left text-sm hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
              disabled={streaming() || selecting()} onClick={() => { setHistoryOpen(false); void chat.send(prompt, []); }}>
              <IconSparkles class="mt-0.5 shrink-0 text-primary" size={14} />{prompt}
            </button>
          }</For>
        </div>
      </aside>
      <div class="min-h-0 min-w-0 flex-1 xl:block" classList={{ hidden: historyOpen() }}>
        <ChatPanel chat={chat} variant="page" showUsage title={<h1>Pelenloth AI</h1>}
          renderers={props.renderers} onAction={props.onAction}
          emptyState={<div class="grid justify-items-center gap-3">
            <IconSparkles size={32} class="text-primary" />
            <p class="text-xl font-semibold">What would you like to work on?</p>
            <p class="text-sm text-muted-foreground">Start with a prompt or describe a task below.</p>
          </div>}
          composer={{ voice: props.voice, disabled: selecting(), placeholder: "Ask Pelenloth AI to create, triage, break down, or analyze tasks..." }} />
      </div>
    </div>
  );
}
