import { A, Route, Router, useLocation } from "@solidjs/router";
import {
  AppShell,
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
  ROUTER_BASE,
  assetUrl,
  canonicalUrl,
  stripBase,
} from "./lib/site";
import { DOC_PAGE_TITLES, resolveRouteTitle } from "./lib/route-titles.mjs";
import { SiteBrand } from "./lib/site-brand";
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
    id: "docs",
    title: "Docs",
    collapsible: true,
    defaultOpen: true,
    items: [
      { href: "/", label: "Overview", icon: IconSparkles, match: "exact" },
      { href: "/getting-started", label: DOC_PAGE_TITLES["/getting-started"], icon: IconTerminal },
      { href: "/server", label: DOC_PAGE_TITLES["/server"], icon: IconServer },
      { href: "/runtimes", label: DOC_PAGE_TITLES["/runtimes"], icon: IconServer },
      { href: "/themes", label: DOC_PAGE_TITLES["/themes"], icon: IconSun },
      { href: "/icons", label: DOC_PAGE_TITLES["/icons"], icon: IconImage },
      { href: "/ai", label: DOC_PAGE_TITLES["/ai"], icon: IconSliders },
      { href: "/agents", label: DOC_PAGE_TITLES["/agents"], icon: IconBot },
      { href: "/chat", label: DOC_PAGE_TITLES["/chat"], icon: IconMessage },
      { href: "/system", label: DOC_PAGE_TITLES["/system"], icon: IconCpu },
      { href: "/eval", label: DOC_PAGE_TITLES["/eval"], icon: IconShield },
      { href: "/rpc", label: DOC_PAGE_TITLES["/rpc"], icon: IconLink },
      { href: "/testing", label: DOC_PAGE_TITLES["/testing"], icon: IconCheck },
      { href: "/skills", label: DOC_PAGE_TITLES["/skills"], icon: IconWrench },
    ],
  },
  {
    id: "components",
    title: DOC_PAGE_TITLES["/components"],
    collapsible: true,
    defaultOpen: false,
    items: [
      { href: "/components", label: "Browse all", icon: IconCode, match: "exact" },
      ...CATEGORIES.map((category) => ({
        id: "category-" + category.id,
        label: category.label,
        defaultOpen: false,
        children: components
          .filter((entry) => entry.category === category.id)
          .map((entry) => ({
            href: "/components/" + entry.slug,
            label: entry.name,
            match: "exact" as const,
          })),
      })),
    ],
  },
  {
    id: "api",
    title: DOC_PAGE_TITLES["/api"],
    collapsible: true,
    defaultOpen: false,
    items: [
      { href: "/api", label: "Overview", icon: IconCode, match: "exact" },
      ...apiRoutePages.map((page) => ({
        href: `/api/${page.slug}`,
        label: page.specifier.replace(/^@pelen\/kit\/?/, "") || "kit",
        match: "exact" as const,
      })),
    ],
  },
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
    document.title = resolveRouteTitle(path, {
      components,
      apiPages: apiRoutePages,
    });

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
      brand={<SiteBrand showVersion />}
      currentPath={props.currentPath}
      link={Link}
      nav={nav}
      footer={
        <div class="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <ThemeSwitcher align="start" />
          <div class="flex items-center gap-3 px-2 text-xs text-muted-foreground md:px-1">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              class="transition-colors hover:text-foreground"
            >
              GitHub ↗
            </a>
            <a
              href={assetUrl("llms.txt")}
              rel="external"
              class="transition-colors hover:text-foreground"
            >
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
