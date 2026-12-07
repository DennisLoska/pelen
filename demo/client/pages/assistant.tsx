import { ChatPanel, ChatSessionList, PageHeader } from "pelen/ui";
import { useDemoChat } from "../chat-context.js";

export function Assistant() {
  const context = useDemoChat();
  return (
    <div class="space-y-4">
      <PageHeader title="Assistant" description="Continue the conversation from the sidebar or start a new session." />
      <div class="grid min-h-[32rem] gap-4 md:h-[calc(100dvh-15rem)] md:grid-cols-[16rem_1fr]">
        <ChatSessionList sessions={context.sessions()} activeId={context.activeSessionId()} onSelect={context.selectSession} onNew={context.newChat} class="rounded-xl border border-border bg-card" />
        <ChatPanel class="h-[32rem] md:h-full" variant="page" chat={context.chat} composer={context.composer} onSend={context.onSend}
          emptyState={<p class="text-lg font-semibold">How can I help?</p>}
          suggestions={["Explain pelen's entry points", "What can the chat composer do?", "Run the demo check"]} />
      </div>
    </div>
  );
}
