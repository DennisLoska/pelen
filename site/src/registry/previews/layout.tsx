import {
  AppHeader,
  AppShell,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Divider,
  Grid,
  HStack,
  IconCheck,
  IconMessage,
  MobileBottomNav,
  MobileTopbar,
  PageHeader,
  Sidebar,
  SidebarNav,
  ThemeSwitcher,
  TopNav,
  VStack,
  useSidebar,
  type NavSection,
  type ShellLink,
} from "@pelen/kit/ui";
import { createSignal, type Component } from "solid-js";
import { usePreviewToast } from "./shared.js";

function Divided() {
  return (
    <VStack gap="md" class="w-full max-w-sm">
      <p>Account</p>
      <Divider />
      <p>Billing</p>
    </VStack>
  );
}

function HStackPreview() {
  return (
    <HStack gap="sm" justify="between" wrap class="w-full max-w-md rounded-lg border border-border p-3">
      <span class="text-sm font-medium">Actions</span>
      <HStack gap="sm">
        <Button variant="outline" size="sm">Cancel</Button>
        <Button size="sm">Save</Button>
      </HStack>
    </HStack>
  );
}

function VStackPreview() {
  return (
    <VStack gap="md" class="w-full max-w-sm rounded-lg border border-border p-4">
      <Badge variant="secondary" class="w-fit">Workspace</Badge>
      <Divider />
      <p class="text-sm text-muted-foreground">Manage routing defaults and access policies.</p>
    </VStack>
  );
}

function GridPreview() {
  return (
    <Grid columns="auto" minItemWidth="15rem" gap="md" class="w-full max-w-4xl">
      <Card>
        <CardHeader><CardTitle>Latency</CardTitle></CardHeader>
        <CardContent>180 ms</CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Throughput</CardTitle></CardHeader>
        <CardContent>42 req/s</CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Uptime</CardTitle></CardHeader>
        <CardContent>99.98%</CardContent>
      </Card>
    </Grid>
  );
}

function Header() {
  return (
    <header class="flex items-center justify-between">
      <span class="font-semibold">My app</span>
      <ThemeSwitcher align="end" />
    </header>
  );
}

const exampleNav = [{ title: "Workspace", items: [{ href: "/dashboard", label: "Dashboard" }, { href: "/assistant", label: "Assistant" }] }];

function ShellExample() {
  const [path, setPath] = createSignal("/dashboard");
  const Link: ShellLink = (props) => <a {...props} onClick={(event) => { event.preventDefault(); setPath(props.href); }} />;
  return (
    <div class="w-full min-w-0 overflow-hidden rounded-lg border border-border">
      <AppShell brand={<span>Acme AI</span>} currentPath={path()} nav={exampleNav} link={Link} footer={null}
        class="min-h-56 [&>aside]:static [&>aside]:h-56 [&>aside]:w-32 [&>aside]:text-xs [&>div]:md:pl-0">
        <div class="p-3 text-sm">{path() === "/dashboard" ? "Dashboard" : "Assistant"}</div>
      </AppShell>
    </div>
  );
}

const collapsiblePreviewNav: NavSection[] = [
  {
    id: "workspace",
    title: "Workspace",
    collapsible: true,
    defaultOpen: true,
    items: [
      { href: "/dashboard", label: "Dashboard", match: "exact" },
      { href: "/assistant", label: "Assistant", match: "exact" },
    ],
  },
  {
    id: "components",
    title: "Components",
    collapsible: true,
    defaultOpen: true,
    items: [
      {
        id: "primitives",
        label: "Primitives",
        defaultOpen: true,
        children: [
          { href: "/components/button", label: "Button", match: "exact" },
          { href: "/components/collapsible", label: "Collapsible", match: "exact" },
        ],
      },
    ],
  },
];

function SidebarPanelBody() {
  const sidebar = useSidebar();
  return (
    <div class="flex h-full flex-col gap-3 p-4">
      <div class="flex items-center justify-between gap-2">
        <span class="text-sm font-semibold text-foreground">Inspector</span>
        <Badge variant="outline">{sidebar?.poppedOut() ? "Popped out" : `${sidebar?.width() ?? 260}px`}</Badge>
      </div>
      <p class="text-xs text-muted-foreground">
        Drag the right edge past max width to pop into a draggable, resizable floating window, or drag back to the left edge to dock.
      </p>
      <div class="mt-auto flex gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() => (sidebar?.poppedOut() ? sidebar.dock() : sidebar?.popOut())}
        >
          {sidebar?.poppedOut() ? "Dock" : "Pop out"}
        </Button>
      </div>
    </div>
  );
}

function SidebarPreview() {
  return (
    <div class="flex h-64 w-full overflow-hidden rounded-lg border border-border bg-card/30">
      <Sidebar
        side="left"
        mode="inline"
        minWidth={200}
        maxWidth={320}
        defaultWidth={240}
        collapsible
        popOut={{
          resizable: true,
          popupClass: "w-[var(--pelen-sidebar-popup-width,min(90vw,28rem))] h-[var(--pelen-sidebar-popup-height,18rem)]",
        }}
        label="Inspector"
      >
        <SidebarPanelBody />
      </Sidebar>
      <div class="flex flex-1 items-center justify-center p-4 text-xs text-muted-foreground">
        Main workspace
      </div>
    </div>
  );
}

function Navigation() {
  const [path, setPath] = createSignal("/components/collapsible");
  const Link: ShellLink = (props) => <a {...props} onClick={(event) => { event.preventDefault(); setPath(props.href); }} />;
  return <SidebarNav currentPath={path()} nav={collapsiblePreviewNav} link={Link} />;
}

function Topbar() {
  const showToast = usePreviewToast();
  return <div class="w-full [&>header]:flex"><MobileTopbar brand={<span>Acme AI</span>} onMenu={() => showToast({ title: "Menu opened" })} actions={<ThemeSwitcher />} /></div>;
}

function HeaderExample() {
  const [path, setPath] = createSignal("/chat");
  const Link: ShellLink = (props) => <a {...props} onClick={(event) => { event.preventDefault(); setPath(props.href); }} />;
  return (
    <div class="w-full min-w-0 overflow-hidden rounded-lg border border-border">
      <AppHeader
        brand={<span>Acme AI</span>}
        currentPath={path()}
        link={Link}
        nav={[
          { href: "/", label: "Tasks", icon: IconCheck, match: "exact" },
          { href: "/chat", label: "Assistant", icon: IconMessage },
        ]}
        actions={<ThemeSwitcher mode="popover" align="end" />}
        class="static"
      />
    </div>
  );
}

function TopNavExample() {
  const [path, setPath] = createSignal("/chat");
  const Link: ShellLink = (props) => <a {...props} onClick={(event) => { event.preventDefault(); setPath(props.href); }} />;
  return (
    <TopNav
      currentPath={path()}
      link={Link}
      variant="pills"
      nav={[
        { href: "/", label: "Dashboard", icon: IconCheck, match: "exact" },
        { href: "/chat", label: "Assistant", icon: IconMessage },
      ]}
    />
  );
}

function BottomBarExample() {
  const [path, setPath] = createSignal("/chat");
  const Link: ShellLink = (props) => <a {...props} onClick={(event) => { event.preventDefault(); setPath(props.href); }} />;
  return (
    <div class="w-full max-w-sm overflow-hidden rounded-lg border border-border [&>nav]:static [&>nav]:flex">
      <MobileBottomNav
        currentPath={path()}
        link={Link}
        publishInset={false}
        nav={[
          { href: "/", label: "Tasks", icon: IconCheck, match: "exact" },
          { href: "/chat", label: "AI Copilot", shortLabel: "Chat", icon: IconMessage },
        ]}
      />
    </div>
  );
}

function SettingsHeader() {
  const showToast = usePreviewToast();
  return <PageHeader title="Settings" description="Choose a model." actions={<Button size="sm" onClick={() => showToast({ title: "Saved" })}>Save</Button>} />;
}

export const layoutPreviews: Record<string, Component> = {
  "divider": Divided,
  "h-stack": HStackPreview,
  "v-stack": VStackPreview,
  "grid": GridPreview,
  "theme-switcher": Header,
  "app-shell": ShellExample,
  "app-header": HeaderExample,
  "top-nav": TopNavExample,
  sidebar: SidebarPreview,
  "sidebar-nav": Navigation,
  "mobile-topbar": Topbar,
  "mobile-bottom-nav": BottomBarExample,
  "page-header": SettingsHeader,
};
