import { createSignal } from "solid-js";
import { AppShell, ChatLauncher, ChatPanel, ChatSidebar, PelenApiProvider, ThemeSwitcher, createPelenChat } from "@pelen/kit/ui";

function Home() {
  const [chatOpen, setChatOpen] = createSignal(false);
  // Streams from POST /api/chat (API Base supplied by <PelenApiProvider>).
  const chat = createPelenChat();
  return (
    <AppShell
      brand={<span class="font-semibold">__APP_NAME__</span>}
      nav={[{ label: "Home", href: "/" }]}
      currentPath="/"
      footer={<ThemeSwitcher />}
    >
      <div class="p-6">
        <h1 class="text-2xl font-semibold">Welcome to __APP_NAME__</h1>
        <p class="mt-2 text-sm opacity-80">
          Open the chat to talk to your assistant. Edit <code>src/app.tsx</code> and <code>server/app.ts</code> to make
          it yours.
        </p>
      </div>
      <ChatLauncher open={chatOpen()} onOpen={() => setChatOpen(true)} />
      <ChatSidebar open={chatOpen()} onClose={() => setChatOpen(false)}>
        <ChatPanel chat={chat} variant="drawer" />
      </ChatSidebar>
    </AppShell>
  );
}

export function App() {
  return (
    <PelenApiProvider apiBase="/api">
      <Home />
    </PelenApiProvider>
  );
}
