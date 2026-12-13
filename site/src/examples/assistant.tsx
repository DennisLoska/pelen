import { sseTransport } from "@pelen/kit/chat";
import { ChatPanel, createPelenChat } from "@pelen/kit/ui";

export function Assistant() {
  const chat = createPelenChat({
    transport: sseTransport({ url: "/api/chat" }),
  });

  return <ChatPanel chat={chat} title="Assistant" />;
}
