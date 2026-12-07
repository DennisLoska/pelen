import type { ToolPart } from "pelen/chat";
import { ChatActivityIndicator, ChatPanel, ChatSessionList, PageHeader } from "pelen/ui";
import { createMemo, createSignal, Show } from "solid-js";
import { useDemoChat } from "../chat-context.js";

export function Assistant() {
  const context = useDemoChat();
  const [collapsed, setCollapsed] = createSignal(false);

  const latestToolSteps = createMemo<readonly ToolPart[]>(() => {
    const messages = context.chat.messages();
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = messages[i];
      if (msg?.role === "assistant") {
        return msg.parts.filter((part): part is ToolPart => part.type === "tool");
      }
    }
    return [];
  });

  const isStreaming = () => context.chat.status() === "streaming";

  return (
    <div class="space-y-4">
      <PageHeader
        title="Assistant"
        description="Server-synced tRPC v11 streaming chat with typed Zod tools, media previews, and voice capture."
        actions={
          <Show when={isStreaming()}>
            <ChatActivityIndicator
              streaming
              label={context.chat.activityLabel?.() || context.chat.statusLabel()}
              steps={latestToolSteps()}
            />
          </Show>
        }
      />
      <div class="flex min-h-[32rem] flex-col gap-4 md:h-[calc(100dvh-16rem)] md:flex-row">
        <ChatSessionList
          sessions={context.sessions()}
          activeId={context.activeSessionId()}
          loading={context.sessionsLoading()}
          collapsible
          collapsed={collapsed()}
          onCollapsedChange={setCollapsed}
          confirmDelete
          onSelect={context.selectSession}
          onNew={context.newChat}
          onDelete={context.deleteSession}
          class={collapsed() ? "rounded-xl border border-border bg-card" : "rounded-xl border border-border bg-card md:w-64 md:shrink-0"}
        />
        <ChatPanel
          class="h-[32rem] min-w-0 flex-1 md:h-full"
          variant="page"
          chat={context.chat}
          composer={context.composer}
          onSend={context.onSend}
          emptyState={<p class="text-lg font-semibold">How can I help?</p>}
          suggestions={[
            "Show me a code example and generated media asset",
            "Read live host telemetry",
            "Run the demo check",
            "Search pelen docs for ChatSidebar",
          ]}
        />
      </div>
    </div>
  );
}
