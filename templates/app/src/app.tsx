import { createEffect, createSignal, Match, Switch, type JSX } from "solid-js";
import {
  AppShell,
  Button,
  ChatLauncher,
  ChatPanel,
  ChatSidebar,
  createPelenChat,
  EmptyState,
  IconMessage,
  IconMonitor,
  IconSliders,
  IconSparkles,
  PelenApiProvider,
  ThemeSwitcher,
  toast,
  Toaster,
  type NavSection,
} from "@pelen/kit/ui";
import { AppLink, currentPath, navigate, useHistorySync } from "./lib/router.ts";
import { CHAT_SUGGESTIONS, ChatView } from "./views/ChatView.tsx";
import { HomeView } from "./views/HomeView.tsx";
import { SettingsView } from "./views/SettingsView.tsx";

function titleForPath(path: string): string {
  switch (path) {
    case "/":
      return "Hello World · __APP_NAME__";
    case "/chat":
      return "Chat · __APP_NAME__";
    case "/settings":
      return "Settings · __APP_NAME__";
    default:
      return "Not Found · __APP_NAME__";
  }
}

function AppContent(): JSX.Element {
  useHistorySync();

  const [chatOpen, setChatOpen] = createSignal(false);

  // Streams from POST /api/chat and uploads attachments to /api/chat/attachments.
  const chat = createPelenChat({
    uploads: true,
    onError: (err) => {
      toast({
        title: "Chat error",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const hideChatDrawer = () => currentPath() === "/chat";

  createEffect(() => {
    if (hideChatDrawer() && chatOpen()) {
      setChatOpen(false);
    }
  });

  createEffect(() => {
    if (typeof document !== "undefined") {
      document.title = titleForPath(currentPath());
    }
  });

  const nav: NavSection[] = [
    {
      title: "App",
      items: [
        { href: "/", label: "Hello World", icon: IconSparkles, match: "exact" },
        { href: "/chat", label: "Chat", icon: IconMessage },
        { href: "/settings", label: "Settings", icon: IconSliders },
      ],
    },
  ];

  return (
    <>
      <AppShell
        brand={
          <span class="inline-flex items-center gap-2 font-semibold tracking-tight">
            <span class="grid size-6 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground">
              <IconSparkles size={14} />
            </span>
            <span>__APP_NAME__</span>
          </span>
        }
        currentPath={currentPath()}
        link={AppLink}
        nav={nav}
        footer={<ThemeSwitcher align="start" />}
      >
        <Switch
          fallback={
            <div class="mx-auto flex min-h-[60vh] w-full max-w-2xl items-center justify-center px-4 py-12">
              <EmptyState
                icon={<IconMonitor size={24} />}
                title="Page not found"
                description="The requested route does not exist."
                action={<Button onClick={() => navigate("/")}>Go to Hello World</Button>}
              />
            </div>
          }
        >
          <Match when={currentPath() === "/"}>
            <HomeView onOpenChat={() => setChatOpen(true)} />
          </Match>
          <Match when={currentPath() === "/chat"}>
            <ChatView chat={chat} />
          </Match>
          <Match when={currentPath() === "/settings"}>
            <SettingsView />
          </Match>
        </Switch>
      </AppShell>

      <ChatLauncher
        hidden={hideChatDrawer()}
        open={chatOpen()}
        onOpen={() => setChatOpen(true)}
        label="Open chat"
      />
      <ChatSidebar
        open={chatOpen() && !hideChatDrawer()}
        onClose={() => setChatOpen(false)}
        title="Assistant"
        expandHref="/chat"
        link={AppLink}
        onNewChat={() => chat.reset()}
      >
        <ChatPanel
          chat={chat}
          variant="drawer"
          showUsage
          suggestions={CHAT_SUGGESTIONS}
          emptyState={
            <div class="grid max-w-xs justify-items-center gap-2">
              <IconSparkles size={24} class="text-primary" />
              <p class="text-sm font-semibold text-foreground">
                Ask the assistant
              </p>
              <p class="text-xs text-muted-foreground">
                Start a conversation, attach a file, or expand to full chat.
              </p>
            </div>
          }
          composer={{
            placeholder: "Ask anything or attach a file...",
          }}
        />
      </ChatSidebar>
      <Toaster placement="bottom-right" />
    </>
  );
}

export function App(): JSX.Element {
  return (
    <PelenApiProvider apiBase="/api">
      <AppContent />
    </PelenApiProvider>
  );
}
