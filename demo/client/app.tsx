import { A, Route, Router, useLocation } from "@solidjs/router";
import { Alert, AppShell, Badge, ChatLauncher, ChatPanel, ChatSidebar, ThemeSwitcher, Toaster, type ShellLink } from "pelen/ui";
import { createSignal, Show, type ParentProps } from "solid-js";
import { ChatProvider, useDemoChat } from "./chat-context.js";
import { Dashboard } from "./pages/dashboard.js";
import { Assistant } from "./pages/assistant.js";
import { Settings } from "./pages/settings.js";
import { Components } from "./pages/components.js";

const nav = [
  { href: "/", label: "Dashboard" },
  { href: "/assistant", label: "Assistant" },
  { href: "/settings", label: "AI Settings" },
  { href: "/components", label: "Components" },
];

const RouterLink: ShellLink = props => <A href={props.href} class={props.class} aria-current={props["aria-current"]} onClick={props.onClick}>{props.children}</A>;

function Layout(props: ParentProps) {
  const location = useLocation();
  const context = useDemoChat();
  const [drawer, setDrawer] = createSignal(false);
  const onAssistant = () => location.pathname.replace(/\/+$/, "") === "/assistant";
  const ModeBadge = () => <Badge variant={context.mode() === "live" ? "success" : "secondary"}>{context.mode() === "live" ? "Live" : "Mock"}</Badge>;

  return (
    <AppShell
      brand={<span class="flex items-center gap-2"><span class="grid size-7 place-items-center rounded-md bg-primary font-bold text-primary-foreground">p</span> pelen <span class="text-xs font-normal text-muted-foreground">demo</span></span>}
      nav={nav} currentPath={location.pathname} link={RouterLink}
      footer={<ThemeSwitcher />}
      topbarActions={<ModeBadge />}
    >
      <div class="mx-auto max-w-7xl space-y-5 p-4 md:p-8">
        <div class="hidden items-center justify-between text-xs text-muted-foreground md:flex">
          <span class="font-mono uppercase tracking-widest">Reference workspace</span><ModeBadge />
        </div>
        <Show when={context.ready() && context.mode() === "mock"}>
          <Alert variant="info">Mock mode — set ANTHROPIC_API_KEY or OPENAI_API_KEY to chat live</Alert>
        </Show>
        {props.children}
      </div>
      <ChatLauncher open={drawer() && !onAssistant()} hidden={onAssistant()} onOpen={() => setDrawer(true)} />
      <ChatSidebar open={drawer() && !onAssistant()} onClose={() => setDrawer(false)} expandHref="/assistant" link={RouterLink} onNewChat={context.newChat}>
        <ChatPanel variant="drawer" chat={context.chat} composer={context.composer} onSend={context.onSend} suggestions={["What is pelen?", "How does the chat sidebar work?"]} />
      </ChatSidebar>
      <Toaster />
    </AppShell>
  );
}

function Root(props: ParentProps) {
  return <ChatProvider><Layout>{props.children}</Layout></ChatProvider>;
}

export function App() {
  return (
    <Router root={Root}>
      <Route path="/" component={Dashboard} />
      <Route path="/assistant" component={Assistant} />
      <Route path="/settings" component={Settings} />
      <Route path="/components" component={Components} />
    </Router>
  );
}
