import { A, Route, Router, useLocation } from "@solidjs/router";
import {
  AppShell,
  Badge,
  IconBot,
  IconCheck,
  IconCode,
  IconCpu,
  IconImage,
  IconLink,
  IconMessage,
  IconServer,
  IconShield,
  IconSliders,
  IconSparkles,
  IconSun,
  IconTerminal,
  IconWrench,
  ThemeSwitcher,
  Toaster,
  type NavSection,
  type ShellLink,
} from "@pelen/kit/ui";
import { createEffect, Show, type ParentProps } from "solid-js";
import {
  GITHUB_URL,
  PELEN_VERSION,
  ROUTER_BASE,
  assetUrl,
  canonicalUrl,
  stripBase,
} from "./lib/site";
import { API_PATHS, apiRoutePages } from "./registry/api";
import { CATEGORIES, components } from "./registry/content";
import { Agents } from "./routes/agents";
import { Ai } from "./routes/ai";
import { ApiIndex } from "./routes/api-index";
import { ApiPage } from "./routes/api-page";
import { Chat } from "./routes/chat";
import { ComponentPage } from "./routes/component-page";
import { ComponentsIndex } from "./routes/components-index";
import { Eval } from "./routes/eval";
import { GettingStarted } from "./routes/getting-started";
import { Home } from "./routes/home";
import { Icons } from "./routes/icons";
import { NotFound } from "./routes/not-found";
import { Rpc } from "./routes/rpc";
import { Runtimes } from "./routes/runtimes";
import { Server } from "./routes/server";
import { Skills } from "./routes/skills";
import { System } from "./routes/system";
import { Testing } from "./routes/testing";
import { Themes } from "./routes/themes";

const Link: ShellLink = (props) => <A {...props} />;
const nav: NavSection[] = [
  {
    title: "Docs",
    items: [
      { href: "/", label: "Overview", icon: IconSparkles, match: "exact" },
      { href: "/getting-started", label: "Getting started", icon: IconTerminal },
      { href: "/server", label: "Server", icon: IconServer },
      { href: "/runtimes", label: "Runtimes", icon: IconServer },
      { href: "/themes", label: "Themes", icon: IconSun },
      { href: "/icons", label: "Icons", icon: IconImage },
      { href: "/ai", label: "AI router", icon: IconSliders },
      { href: "/agents", label: "Agents & tools", icon: IconBot },
      { href: "/chat", label: "Chat", icon: IconMessage },
      { href: "/system", label: "System telemetry", icon: IconCpu },
      { href: "/eval", label: "Evaluation Lab", icon: IconShield },
      { href: "/rpc", label: "RPC (tRPC + Zod)", icon: IconLink },
      { href: "/testing", label: "Testing kit", icon: IconCheck },
      { href: "/skills", label: "Agent skills", icon: IconWrench },
    ],
  },
  {
    title: "API reference",
    items: [
      { href: "/api", label: "Overview", icon: IconCode, match: "exact" },
      ...apiRoutePages.map((page) => ({
        href: `/api/${page.slug}`,
        label: page.specifier.replace(/^@pelen\/kit\/?/, "") || "kit",
        match: "exact" as const,
      })),
    ],
  },
  {
    title: "Components",
    items: [{ href: "/components", label: "Browse all", icon: IconCode, match: "exact" }],
  },
  ...CATEGORIES.map((category) => ({
    title: category.label,
    items: components
      .filter((entry) => entry.category === category.id)
      .map((entry) => ({
        href: "/components/" + entry.slug,
        label: entry.name,
        match: "exact" as const,
      })),
  })),
];

const KNOWN_PATHS = new Set<string>([
  "/",
  "/getting-started",
  "/server",
  "/runtimes",
  "/themes",
  "/icons",
  "/ai",
  "/agents",
  "/chat",
  "/system",
  "/eval",
  "/rpc",
  "/testing",
  "/components",
  "/skills",
  ...components.map((entry) => `/components/${entry.slug}`),
  ...API_PATHS,
]);

function Layout(props: ParentProps) {
  const location = useLocation();
  const currentPath = () => stripBase(location.pathname);
  createEffect(() => {
    const path = currentPath();
    const isKnown = KNOWN_PATHS.has(path);
    document.title = !isKnown
      ? "Not found · pelen"
      : path === "/"
        ? "pelen · full-stack AI kit"
        : path.split("/").filter(Boolean).pop() + " · pelen";

    const canonicalLink = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const ogUrl = document.head.querySelector<HTMLMetaElement>('meta[property="og:url"]');
    const robotsMeta = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');

    if (isKnown) {
      robotsMeta?.remove();
      const canonical = canonicalUrl(path);
      if (canonicalLink) {
        canonicalLink.href = canonical;
      } else {
        const link = document.createElement("link");
        link.rel = "canonical";
        link.href = canonical;
        document.head.append(link);
      }
      if (ogUrl) {
        ogUrl.content = canonical;
      } else {
        const meta = document.createElement("meta");
        meta.setAttribute("property", "og:url");
        meta.content = canonical;
        document.head.append(meta);
      }
    } else {
      canonicalLink?.remove();
      ogUrl?.remove();
      if (robotsMeta) {
        robotsMeta.content = "noindex";
      } else {
        const meta = document.createElement("meta");
        meta.name = "robots";
        meta.content = "noindex";
        document.head.append(meta);
      }
    }
    if (!location.hash) window.scrollTo(0, 0);
  });
  return (
    <>
      <Show when={currentPath() === "/"} fallback={<DocsLayout currentPath={currentPath()}>{props.children}</DocsLayout>}>
        {props.children}
      </Show>
      <Toaster />
    </>
  );
}

function DocsLayout(props: ParentProps<{ currentPath: string }>) {
  return (
    <AppShell
      brand={
        <A href="/" class="flex items-center gap-2 text-lg font-bold tracking-tight">
          <span class="grid size-7 place-items-center rounded-lg bg-primary text-primary-foreground">
            p
          </span>{" "}
          pelen{" "}
          <Badge variant="outline" class="text-[10px]">
            v{PELEN_VERSION}
          </Badge>
        </A>
      }
      currentPath={props.currentPath}
      link={Link}
      nav={nav}
      footer={
        <div class="grid gap-2">
          <ThemeSwitcher />
          <div class="flex gap-4 px-2 text-xs text-muted-foreground">
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
              GitHub ↗
            </a>
            <a href={assetUrl("llms.txt")} rel="external">
              llms.txt ↗
            </a>
          </div>
        </div>
      }
    >
      <div class="mx-auto max-w-7xl px-4 py-10 sm:px-8 lg:px-12">{props.children}</div>
    </AppShell>
  );
}

export function App() {
  return (
    <Router base={ROUTER_BASE} root={Layout}>
      <Route path="/" component={Home} />
      <Route path="/getting-started" component={GettingStarted} />
      <Route path="/server" component={Server} />
      <Route path="/runtimes" component={Runtimes} />
      <Route path="/themes" component={Themes} />
      <Route path="/icons" component={Icons} />
      <Route path="/ai" component={Ai} />
      <Route path="/agents" component={Agents} />
      <Route path="/chat" component={Chat} />
      <Route path="/system" component={System} />
      <Route path="/eval" component={Eval} />
      <Route path="/rpc" component={Rpc} />
      <Route path="/testing" component={Testing} />
      <Route path="/components" component={ComponentsIndex} />
      <Route path="/components/:slug" component={ComponentPage} />
      <Route path="/skills" component={Skills} />
      <Route path="/api" component={ApiIndex} />
      <Route path="/api/:slug" component={ApiPage} />
      <Route path="*404" component={NotFound} />
    </Router>
  );
}
