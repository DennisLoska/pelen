import { createEffect, createSignal, lazy, Match, on, onCleanup, Show, Suspense, Switch } from "solid-js";
import type { ChatAttachmentRef } from "@pelen/kit/chat";
import {
  AppShell, Badge, Button, ChatLauncher, ChatPanel, ChatSettingsProvider, ChatSidebar, createPelenChat, createSystemTelemetry,
  createVoiceController, FloatingVadButton, IconCheck, IconCpu, IconGitBranch, IconMessage, IconMonitor, IconSliders,
  IconSparkles, PelenApiProvider, SystemStatusStrip, ThemeSwitcher, toast, Toaster,
  type ChatRenderAction, type NavSection, type ShellLink,
} from "@pelen/kit/ui";
import type { AiTriageChange, Todo } from "../shared/types.ts";
import { createPelenlothRenderers } from "./components/ChatRenderers.tsx";
import { createWorkspaceStore } from "./lib/trpc.ts";
import { TasksView } from "./views/TasksView.tsx";
import { ChatView } from "./views/ChatView.tsx";
import { ChatEmpty } from "./components/ChatEmpty.tsx";

const InsightsView = lazy(() => import("./views/InsightsView.tsx").then(m => ({ default: m.InsightsView })));
const EvalView = lazy(() => import("./views/EvalView.tsx").then(m => ({ default: m.EvalView })));
const SettingsView = lazy(() => import("./views/SettingsView.tsx").then(m => ({ default: m.SettingsView })));
const SystemView = lazy(() => import("./views/SystemView.tsx").then(m => ({ default: m.SystemView })));

const navigation: NavSection[] = [
  {
    title: "Workspace",
    items: [
      { href: "/", label: "Tasks", icon: IconCheck, match: "exact" },
      { href: "/chat", label: "AI Copilot", icon: IconMessage },
      { href: "/insights", label: "Insights", icon: IconMonitor },
      { href: "/eval", label: "Evaluations", icon: IconGitBranch },
    ],
  },
  {
    title: "Operations",
    items: [
      { href: "/settings", label: "Settings", icon: IconSliders },
      { href: "/system", label: "System", icon: IconCpu },
    ],
  },
];

const allNavItems = navigation.flatMap(section => section.items);

function Workspace() {
  const store = createWorkspaceStore();
  const chat = createPelenChat({ uploads: true });
  const telemetry = createSystemTelemetry();
  const [draft, setDraft] = createSignal("");
  let browserSessionPrefix: string | null = null;
  const voice = createVoiceController({
    defaultMode: "provider",
    mimeType: "audio/webm",
    onTranscript: (text, mode) => {
      if (mode === "browser") {
        // Browser Web Speech emits cumulative finalized transcripts per session under continuous mode.
        if (browserSessionPrefix === null) {
          browserSessionPrefix = draft().trimEnd();
        }
        const prefix = browserSessionPrefix;
        setDraft(prefix.length > 0 ? `${prefix} ${text}` : text);
      } else {
        setDraft((prev) => (prev.trim().length > 0 ? `${prev.trimEnd()} ${text}` : text));
      }
    },
    onError: (message) => toast({ title: "Voice input failed", description: message, variant: "destructive" }),
  });

  createEffect(() => {
    if (voice.state() === "idle") {
      browserSessionPrefix = null;
    }
  });

  async function sendChat(text: string, attachments?: ChatAttachmentRef[]) {
    browserSessionPrefix = null;
    setDraft("");
    if (attachments !== undefined) {
      await chat.send(text, attachments);
    } else {
      await chat.send(text);
    }
  }
  const [path, setPath] = createSignal(location.pathname);
  const [chatOpen, setChatOpen] = createSignal(false);
  const hideChat = () => path() === "/chat" || path() === "/eval";
  const [selected, setSelected] = createSignal<string>();
  const [applied, setApplied] = createSignal(new Set<string>());
  const renderers = createPelenlothRenderers(store,
    id => chat.messages().some(message => message.id === id && message.status === "streaming"),
    id => applied().has(id));

  function closeChat() {
    browserSessionPrefix = null;
    voice.cancel();
    setChatOpen(false);
  }

  function changePage() {
    closeChat();
    setSelected(undefined);
    setPath(location.pathname);
    window.scrollTo(0, 0);
  }
  function navigate(href: string) {
    if (location.pathname !== href) history.pushState(null, "", href);
    changePage();
  }
  window.addEventListener("popstate", changePage);
  onCleanup(() => window.removeEventListener("popstate", changePage));
  createEffect(() => {
    const current = allNavItems.find(item => item.href === path());
    document.title = (current?.label ?? "Tasks") + " · Pelenloth";
  });
  createEffect(() => {
    if (hideChat() && chatOpen()) closeChat();
  });
  createEffect(on(chat.status, (status, previous) => {
    if (previous === "streaming" && status !== "streaming") void store.refreshTodos();
  }));

  const Link: ShellLink = props => (
    <a href={props.href} class={props.class} aria-current={props["aria-current"]} onClick={event => {
      if (event.defaultPrevented || event.button || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
      props.onClick?.(event);
      if (event.defaultPrevented) return;
      event.preventDefault();
      navigate(props.href);
    }}>{props.children}</a>
  );

  function inspect(id: string) {
    if (!store.find(id)) {
      toast({ title: "Task unavailable", description: "Refresh the workspace or check if the task was deleted.", variant: "warning" });
      return;
    }
    if (path() !== "/") navigate("/");
    else closeChat();
    setSelected(id);
  }

  function ask(task: Todo) {
    setSelected(undefined);
    setChatOpen(true);
    if (chat.status() === "streaming") {
      toast({ title: "Wait for the current response to finish", variant: "info" });
      return;
    }
    void chat.send('Break down the task "' + task.title + '" (' + task.id + ') into steps and identify the first action.', []);
  }

  async function onChatAction(action: ChatRenderAction) {
    if (action.name === "apply-triage") {
      const plan = action.data as { id: string; changes: AiTriageChange[] };
      if (!applied().has(plan.id) && await store.applyTriage(plan.changes)) {
        setApplied(previous => new Set(previous).add(plan.id));
      }
      return;
    }
    const id = action.data;
    if (typeof id !== "string") return;
    switch (action.name) {
      case "open-todo":
        // Newly streamed cards may arrive before the end-of-turn refresh.
        if (!store.find(id)) await store.refreshTodos();
        inspect(id);
        break;
      case "complete-todo": await store.complete(id); break;
      case "breakdown-todo": if (await store.breakdown(id)) inspect(id); break;
    }
  }

  return (
    <AppShell
      collapsible
      brand={<div class="controls min-w-0 flex-nowrap">
        <span class="grid size-7 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground"><IconSparkles size={18} /></span>
        <span class="truncate tracking-tight">Pelenloth</span>
        <Show when={store.meta()}>{meta => <Badge variant="outline" class="shrink-0 text-[0.65rem]">{meta().mode}</Badge>}</Show>
      </div>}
      collapsedBrand={<span class="grid size-7 place-items-center rounded-lg bg-primary text-primary-foreground"><IconSparkles size={18} /></span>}
      nav={navigation} currentPath={path()} link={Link} fillViewport={path() === "/chat"}
      footer={<div class="grid gap-3">
        <SystemStatusStrip telemetry={telemetry} variant="compact" onClick={() => navigate("/system")} />
        <div class="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:px-1">
          <span class="text-xs font-medium text-muted-foreground">Theme</span>
          <ThemeSwitcher align="start" />
        </div>
      </div>}
      collapsedFooter={<ThemeSwitcher align="start" />}
    >
      <Show when={store.error()}>{message =>
        <div role="alert" class="controls border-b border-border bg-card p-3 text-sm text-destructive">
          {message()}<Button size="sm" variant="outline" onClick={() => store.refreshAll()}>Retry</Button>
        </div>
      }</Show>
      <Suspense fallback={<p role="status" class="p-6 text-muted-foreground">Loading workspace…</p>}>
        <Switch fallback={<TasksView store={store} inspect={inspect} selected={selected()} close={() => setSelected(undefined)} ask={ask} />}>
          <Match when={path() === "/chat"}>
            <ChatView
              chat={chat}
              renderers={renderers}
              onAction={onChatAction}
              voice={voice.composerVoice()}
              draft={draft()}
              onDraftChange={setDraft}
              onSend={sendChat}
            />
          </Match>
          <Match when={path() === "/insights"}><InsightsView store={store} inspect={inspect} /></Match>
          <Match when={path() === "/eval"}><EvalView /></Match>
          <Match when={path() === "/settings"}><SettingsView store={store} voice={voice} /></Match>
          <Match when={path() === "/system"}><SystemView store={store} telemetry={telemetry} /></Match>
        </Switch>
      </Suspense>
      <ChatLauncher hidden={hideChat()} open={chatOpen()} onOpen={() => setChatOpen(true)} />
      {/* The chat page composer has its own toggle; hidden keeps the Alt+V shortcut. */}
      <FloatingVadButton controller={voice} hidden={path() === "/chat"} />
      <ChatSidebar open={chatOpen() && !hideChat()} mode="push" onClose={closeChat} title="Pelenloth AI"
        expandHref="/chat" link={Link} onNewChat={() => { voice.cancel(); setDraft(""); chat.reset(); }}>
        <ChatPanel chat={chat} variant="drawer" showUsage renderers={renderers} onAction={onChatAction}
          onSend={sendChat}
          emptyState={<ChatEmpty />}
          composer={{ value: draft(), onInput: setDraft, voice: voice.composerVoice(), placeholder: "Ask about your tasks…" }} />
      </ChatSidebar>
    </AppShell>
  );
}

export function App() {
  return (
    <PelenApiProvider apiBase="/api">
      <ChatSettingsProvider>
        <Workspace />
      </ChatSettingsProvider>
      <Toaster />
    </PelenApiProvider>
  );
}
