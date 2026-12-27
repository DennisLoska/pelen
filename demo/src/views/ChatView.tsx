import { createEffect, createResource, createSignal, on, onCleanup } from "solid-js";
import type { ChatAttachmentRef, ChatSessionSummary, UiMessage } from "@pelen/kit/chat";
import {
  Button, ChatPanel, ChatSessionList, IconDownload, IconPlus, IconSparkles, toast,
  type ChatRendererProps, type ChatSessionAction, type ComposerVoice, type PelenChat,
} from "@pelen/kit/ui";
import { chatToMarkdown, downloadMarkdown, markdownFilename } from "../lib/export-chat.ts";
import { attempt, trpc } from "../lib/trpc.ts";

type LoadedChat = NonNullable<Awaited<ReturnType<typeof trpc.chat.getSession.query>>>;

/** JSON omits undefined fields. ToolPart requires its args key even when absent. */
const toUiMessages = (messages: LoadedChat["messages"]): UiMessage[] => messages.map(message => ({
  ...message,
  parts: message.parts.map(part => part.type === "tool" ? { ...part, args: part.args } : part),
}));

export function ChatView(props: ChatRendererProps & {
  chat: PelenChat;
  voice: ComposerVoice;
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: (text: string, attachments?: ChatAttachmentRef[]) => void | Promise<void>;
}) {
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
      chat.loadSession(id, toUiMessages(session.messages));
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

  async function rename(id: string, title: string) {
    const result = await attempt(() => trpc.chat.renameSession.mutate({ id, title }));
    // The toast explains the failure; the throw keeps the inline editor open.
    if (!result) throw new Error("Rename failed");
    if (!result.renamed) toast({ title: "Chat no longer available", variant: "warning" });
    await refetch();
  }

  async function exportMarkdown({ id, title }: ChatSessionSummary) {
    const session = await attempt(() => trpc.chat.getSession.query({ id }));
    if (session === null) {
      toast({ title: "Chat no longer available", variant: "warning" });
      void refetch();
    } else if (session) {
      downloadMarkdown(markdownFilename(title), chatToMarkdown(title, toUiMessages(session.messages)));
    }
  }

  const sessionActions = (): readonly ChatSessionAction[] => [{
    id: "export-markdown",
    label: "Export as Markdown",
    icon: () => <IconDownload size={14} />,
    onSelect: session => void exportMarkdown(session),
  }];

  return (
    <div class="flex min-h-0 flex-1 flex-col xl:flex-row">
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
        <ChatSessionList class="min-h-0 flex-1" sessions={sessions.latest ?? []}
          activeId={chat.sessionId()} onSelect={select} onNew={newChat}
          onRename={rename} sessionActions={sessionActions}
          onDelete={remove} onBulkDelete={removeMany} confirmDelete
          loading={sessions.state === "pending" || selecting()} />
      </aside>
      <div class="min-h-0 min-w-0 flex-1 flex-col xl:flex" classList={{ hidden: historyOpen(), flex: !historyOpen() }}>
        <ChatPanel chat={chat} variant="page" showUsage title={<h1>Pelenloth AI</h1>}
          renderers={props.renderers} onAction={props.onAction}
          onSend={props.onSend}
          emptyState={<div class="grid justify-items-center gap-3">
            <IconSparkles size={32} class="text-primary" />
            <p class="text-xl font-semibold">What would you like to work on?</p>
            <p class="text-sm text-muted-foreground">Ask a question or describe a task below.</p>
          </div>}
          composer={{
            value: props.draft,
            onInput: props.onDraftChange,
            voice: props.voice,
            disabled: selecting(),
            placeholder: "Ask Pelenloth AI to create, triage, break down, or analyze tasks...",
          }} />
      </div>
    </div>
  );
}
