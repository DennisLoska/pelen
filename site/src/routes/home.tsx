import type { UiMessage } from "@pelen/kit/chat";
import { getTheme, setTheme, subscribeTheme, THEMES, type ThemeId } from "@pelen/kit/themes";
import { A } from "@solidjs/router";
import {
  CodeBlock,
  IconArrowRight,
  IconCheck,
  IconChevronDown,
  IconCode,
  IconCopy,
  IconCpu,
  IconExternalLink,
  IconGitBranch,
  IconLink,
  IconMenu,
  IconMessage,
  IconServer,
  IconShield,
  IconSliders,
  IconSun,
  IconTerminal,
  IconWrench,
  IconX,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ThemeSwitcher,
} from "@pelen/kit/ui";
import { createSignal, createUniqueId, For, onCleanup, onMount, Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import aiMarkdown from "../../content/ai.md?raw";
import markdown from "../../content/index.md?raw";
import { CopyMarkdownButton } from "../docs/copy-markdown-button";
import { ArchitectureDiagram, FallbackLadderDiagram } from "../docs/diagrams";
import { DocProse, splitDoc } from "../docs/doc-prose";
import { installCommand, InstallTabs } from "../docs/install-tabs";
import { StarterShowcase } from "../docs/starter-showcase";
import { extractRouterExample } from "../lib/router-example";
import { assetUrl, createCopyFeedback, GITHUB_URL, PELEN_VERSION } from "../lib/site";
import { SiteBrand } from "../lib/site-brand";
import chatExample from "../examples/assistant.tsx?raw";
import { DemoAiSettings, DemoChatPanel } from "../registry/previews";
import { LandingHeroConsole } from "./landing-hero-console";
import { githubMark, runtimeMarks } from "./landing-marks";
import { createLandingMotion, LANDING_SECTIONS } from "./landing-motion";
import "./landing.css";

const navLinks = [
  { label: "Learn", path: "/getting-started" },
  { label: "Architecture", path: "/architecture" },
  { label: "Components", path: "/components" },
  { label: "API reference", path: "/api" },
];

const routerExample = extractRouterExample(aiMarkdown);

const FEATURED_THEME_IDS: readonly ThemeId[] = [
  "matte-black",
  "tokyo-night",
  "catppuccin",
  "lothendil",
  "light",
  "parchment",
];

const featuredThemes = FEATURED_THEME_IDS.flatMap((id) => {
  const found = THEMES.find((theme) => theme.id === id);
  return found ? [found] : [];
});

const heroMetrics = [
  { value: "1 dep", label: "Only openai at runtime" },
  { value: "19", label: "Modular Entry Points" },
  { value: "20", label: "Built-in themes" },
] as const;

const pillars = [
  {
    index: "01",
    title: "Use only what you need",
    description:
      "Import the router, Fetch server, zero-dep themes, or SolidJS UI on its own. Non-RPC apps never install Zod or tRPC.",
  },
  {
    index: "02",
    title: "Bring your own database",
    description:
      "Sessions, attachments, cooldowns, usage ledgers, and eval runs sit behind small TypeScript interfaces with memory and file defaults. Swap in SQLite, Postgres, or Redis anytime.",
  },
  {
    index: "03",
    title: "Deterministic offline testing",
    description:
      "@pelen/kit/testing drives the real router with scripted providers and a virtual clock. Test failovers, cooldowns, and chat turns in milliseconds with no network.",
  },
];

const modules = [
  { title: "AI router", entry: "ai", path: "/ai", icon: IconGitBranch, description: "Route across OpenAI, Anthropic, Gemini, and OpenCode Go with cooldowns, agents, and tools." },
  { title: "Streaming chat", entry: "chat", path: "/chat", icon: IconMessage, description: "Stream replies over SSE with a Fetch handler, attachments, custom cards, and pure reducer." },
  { title: "UI components", entry: "ui", path: "/components", icon: IconCode, description: "80+ accessible SolidJS components, chat panels, AI settings, and 68 geometric icons." },
  { title: "Themes", entry: "themes", path: "/themes", icon: IconSun, description: "20 built-in dark and light themes with syntax tokens and Tailwind v4 integration." },
  { title: "App server", entry: "server", path: "/server", icon: IconServer, description: "Serve chat, settings, telemetry, evaluations, and custom routes behind one Fetch handler." },
  { title: "Evaluation Lab", entry: "eval", path: "/eval", icon: IconShield, description: "Score multimodal datasets, fail fast on deterministic checks, and diff against baselines." },
  { title: "System telemetry", entry: "system", path: "/system", icon: IconCpu, description: "Stream host CPU, memory, GPU, and disk metrics with rolling history and sparklines." },
  { title: "Typed RPC", entry: "rpc", path: "/rpc", icon: IconLink, description: "Optional tRPC v11 + Zod v4 router factories and typed clients when you want RPC." },
  { title: "Testing kit", entry: "testing", path: "/testing", icon: IconCheck, description: "Test fallback ladders, cooldown expiry, and chat turns deterministically with a virtual clock." },
  { title: "Agent skills", entry: "skills", path: "/skills", icon: IconWrench, description: "Seven packaged agent skills that keep Claude Code, Codex, and OpenCode aligned with Pelen APIs." },
];

function LandingHeader(props: { scrolled: boolean; scrollProgress: number }) {
  const [expanded, setExpanded] = createSignal(false);
  const navId = createUniqueId();
  let toggle!: HTMLButtonElement;

  return (
    <header
      class="landing-header"
      classList={{ "is-scrolled": props.scrolled }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded()) {
          setExpanded(false);
          toggle.focus();
        }
      }}
    >
      <div class="landing-inner landing-header-inner">
        <div class="landing-brand-wrap">
          <SiteBrand />
          <span class="landing-version-pill">v{PELEN_VERSION}</span>
        </div>
        <button
          ref={(button) => { toggle = button; }}
          type="button"
          class="landing-menu-button"
          aria-label="Navigation menu"
          aria-expanded={expanded()}
          aria-controls={navId}
          onClick={() => setExpanded(!expanded())}
        >
          <Show when={expanded()} fallback={<IconMenu size={20} />}><IconX size={20} /></Show>
        </button>
        <nav id={navId} class="landing-nav" classList={{ "is-open": expanded() }} aria-label="Main">
          <div class="landing-nav-links">
            <For each={navLinks}>
              {(link) => <A href={link.path} onClick={() => setExpanded(false)}>{link.label}</A>}
            </For>
          </div>
          <a
            class="landing-github"
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              if (expanded()) toggle.focus();
              setExpanded(false);
            }}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
              <path d={githubMark} />
            </svg>
            GitHub
          </a>
        </nav>
        <ThemeSwitcher mode="popover" class="landing-theme-button" />
      </div>
      <div class="landing-progress-track" aria-hidden="true">
        <div
          class="landing-progress-fill"
          style={{ transform: `scaleX(${props.scrollProgress})` }}
        />
      </div>
    </header>
  );
}

function LandingScrollSpine(props: { activeSection: string; scrollProgress: number }) {
  function jumpTo(id: string) {
    const target = document.getElementById(id);
    if (!target) return;
    const reduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  }

  return (
    <nav class="landing-spine" aria-label="Page sections">
      <div class="landing-spine-rail" aria-hidden="true">
        <div
          class="landing-spine-fill"
          style={{ transform: `scaleY(${props.scrollProgress})` }}
        />
      </div>
      <ol class="landing-spine-list">
        <For each={LANDING_SECTIONS}>
          {(section) => (
            <li>
              <button
                type="button"
                class="landing-spine-item"
                classList={{ "is-active": props.activeSection === section.id }}
                aria-current={props.activeSection === section.id ? "location" : undefined}
                onClick={() => jumpTo(section.id)}
              >
                <span class="landing-spine-dot" aria-hidden="true" />
                <span class="landing-spine-index">{section.index}</span>
                <span class="landing-spine-label">{section.label}</span>
              </button>
            </li>
          )}
        </For>
      </ol>
    </nav>
  );
}

function LandingHero() {
  const command = installCommand("npm", "@pelen/kit");
  const scaffoldCommand = "npx @pelen/kit create my-app";
  const copiedMessage = "Install command copied.";
  const scaffoldCopiedMessage = "Scaffold command copied.";
  const [feedback, setFeedback] = createSignal("");
  const { copy } = createCopyFeedback(2500, (isCopied) => {
    if (!isCopied) setFeedback((message) => (message === copiedMessage || message === scaffoldCopiedMessage ? "" : message));
  });
  let copying = false;

  async function copyCommand(value: string, successText: string) {
    if (copying) return;
    copying = true;
    setFeedback("");
    try {
      await copy(value, successText, ({ variant }) => {
        setFeedback(variant === "success" ? successText : "Couldn't copy. Select the command to copy it manually.");
      });
    } finally {
      copying = false;
    }
  }

  return (
    <section id="hero" class="landing-hero" aria-labelledby="landing-title">
      <div class="landing-hero-atmosphere" aria-hidden="true">
        <div class="landing-hero-orb landing-hero-orb--primary" />
        <div class="landing-hero-orb landing-hero-orb--secondary" />
        <div class="landing-hero-grid" />
        <div class="landing-hero-beam" />
      </div>

      <div class="landing-inner landing-hero-inner">
        <div class="landing-hero-copy">
          <div class="landing-hero-kicker">
            <span class="landing-kicker-dot" aria-hidden="true" />
            <span>MIT Open Source</span>
            <span class="landing-kicker-sep" aria-hidden="true">·</span>
            <span>19 Entry Points</span>
            <span class="landing-kicker-extra">
              <span class="landing-kicker-sep" aria-hidden="true">·</span>
              <span>SolidJS + Fetch Core</span>
            </span>
          </div>

          <h1 id="landing-title">
            <span class="landing-h1-line">The open-source</span>{" "}
            <span class="landing-h1-line">TypeScript kit</span>{" "}
            <span class="landing-h1-line landing-h1-accent">
              <span>for </span>
              <em class="landing-h1-serif">AI apps.</em>
            </span>
          </h1>

          <p class="landing-hero-description">
            Quota-aware LLM routing with automatic failover, streaming SSE chat, 20 built-in themes, and accessible SolidJS UI in one modular TypeScript package.
          </p>

          <div class="landing-actions">
            <A href="/getting-started" class="landing-primary">
              <span>Get started</span>
              <IconArrowRight size={18} />
            </A>
            <button
              type="button"
              class="landing-command"
              aria-label={`Copy ${command}`}
              onClick={() => void copyCommand(command, copiedMessage)}
            >
              <span class="landing-prompt" aria-hidden="true">$</span>
              <code>{command}</code>
              <Show when={feedback() === copiedMessage} fallback={<IconCopy size={16} />}>
                <IconCheck size={16} />
              </Show>
            </button>
          </div>

          <div class="landing-scaffold-hint">
            <span>Or scaffold a full app:</span>
            <button
              type="button"
              class="landing-scaffold-copy"
              aria-label={`Copy ${scaffoldCommand}`}
              onClick={() => void copyCommand(scaffoldCommand, scaffoldCopiedMessage)}
            >
              <IconTerminal size={13} />
              <code>{scaffoldCommand}</code>
              <Show when={feedback() === scaffoldCopiedMessage} fallback={<IconCopy size={13} />}>
                <IconCheck size={13} />
              </Show>
            </button>
          </div>

          <p class="landing-copy-status" role="status">{feedback()}</p>

          <dl class="landing-hero-metrics" aria-label="Package highlights">
            <For each={heroMetrics}>
              {(item) => (
                <div class="landing-hero-metric">
                  <dt>{item.label}</dt>
                  <dd>{item.value}</dd>
                </div>
              )}
            </For>
          </dl>
        </div>

        <LandingHeroConsole />
      </div>
    </section>
  );
}

function RuntimeBand() {
  return (
    <section class="landing-runtimes" aria-labelledby="landing-runtime-title">
      <div class="landing-inner landing-runtime-inner">
        <div class="landing-runtime-group">
          <h2 id="landing-runtime-title" class="landing-eyebrow">Runs everywhere</h2>
          <ul class="landing-runtime-list">
            <For each={runtimeMarks}>
              {(runtime) => (
                <li>
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
                    <path d={runtime.path} />
                  </svg>
                  <span>{runtime.name}</span>
                </li>
              )}
            </For>
            <li>
              <img src={assetUrl("images/technology/cloudflare.svg")} width={20} height={20} alt="" aria-hidden="true" />
              <span>Cloudflare Workers</span>
            </li>
          </ul>
        </div>
        <div class="landing-runtime-meta">
          <span class="landing-runtime-note">15 Web-standard Entry Points · 4 Host Entry Points</span>
          <A href="/runtimes" class="landing-runtime-guide">
            Runtime guide <IconArrowRight size={15} />
          </A>
        </div>
      </div>
    </section>
  );
}

function LandingPreview() {
  const now = Date.now();
  const initialMessages: UiMessage[] = [
    {
      id: "landing-question",
      role: "user",
      status: "done",
      createdAt: now - 1000,
      parts: [{ type: "text", text: "What happens if OpenAI hits a rate limit?" }],
    },
    {
      id: "landing-answer",
      role: "assistant",
      status: "done",
      createdAt: now,
      parts: [
        {
          type: "text",
          text: "**The router tries Anthropic next.** It skips OpenAI on subsequent requests until the cooldown ends.",
        },
      ],
    },
  ];

  return (
    <section id="workbench" class="landing-inner landing-section landing-workbench" aria-labelledby="landing-workbench-title">
      <div class="landing-section-head" data-reveal>
        <div>
          <span class="landing-chapter">01 / Live workbench</span>
          <h2 id="landing-workbench-title">
            Real components, <em class="landing-serif-em">live in the browser.</em>
          </h2>
          <p class="landing-section-copy">
            Type into the scripted chat panel, drag fallback routes in AI Settings, or inspect the quota-aware router code directly.
          </p>
        </div>
        <A href="/components" class="landing-text-link mt-0">
          Browse 80+ components <IconArrowRight size={16} />
        </A>
      </div>

      <div class="landing-preview-frame" data-reveal>
        <Tabs defaultValue="chat" class="landing-preview gap-0">
          <div class="landing-preview-bar">
            <TabsList class="landing-demo-tabs h-auto gap-1 overflow-visible rounded-none bg-transparent p-0">
              <TabsTrigger value="chat"><IconMessage size={15} /> Streaming chat</TabsTrigger>
              <TabsTrigger value="settings"><IconSliders size={15} /> AI settings</TabsTrigger>
              <TabsTrigger value="router"><IconGitBranch size={15} /> AI router</TabsTrigger>
            </TabsList>
            <span class="landing-preview-status">
              <span aria-hidden="true" /> Live in browser
            </span>
          </div>
          <TabsContent value="chat" forceMount class="mt-0 min-w-0">
            <div class="landing-chat-preview">
              <CodeBlock
                class="landing-chat-code rounded-none border-0 shadow-none"
                filename="assistant.tsx"
                language="tsx"
                showLineNumbers
                code={chatExample.trimEnd()}
              />
              <DemoChatPanel
                initialMessages={initialMessages}
                suggestions={[]}
                variant="drawer"
                class="landing-demo-chat"
                composer={{ placeholder: "Ask about routing or themes…" }}
                header={
                  <div class="landing-chat-header">
                    <img src={assetUrl("images/pelen-mark.svg")} alt="" width={18} height={18} />
                    <span>Assistant</span>
                    <span>Scripted replies</span>
                  </div>
                }
              />
            </div>
          </TabsContent>
          <TabsContent value="settings" forceMount class="mt-0 min-w-0 p-3 sm:p-5">
            <DemoAiSettings />
          </TabsContent>
          <TabsContent value="router" class="mt-0 min-w-0">
            <div class="landing-router-preview">
              <CodeBlock
                class="rounded-none border-0 shadow-none"
                filename="router.ts"
                language="ts"
                showLineNumbers
                code={routerExample}
              />
              <div class="landing-router-description">
                <h3>Automatic failover &amp; cooldowns</h3>
                <p>When a provider returns 429 or times out, the router puts it in cooldown and tries the next provider on your fallback ladder.</p>
                <FallbackLadderDiagram class="mt-4" caption="Request failover and cooldown skip across a two-step fallback ladder." />
                <A href="/ai" class="landing-text-link">Read the router guide <IconArrowRight size={16} /></A>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </section>
  );
}

function ThemeTeaserBand() {
  const [active, setActive] = createSignal(getTheme().resolved);

  onMount(() => {
    setActive(getTheme().resolved);
    onCleanup(subscribeTheme(() => setActive(getTheme().resolved)));
  });

  return (
    <section id="themes" class="landing-surface-band" aria-labelledby="landing-themes-title">
      <div class="landing-inner landing-themes-band">
        <div class="landing-themes-head" data-reveal>
          <div>
            <span class="landing-chapter">02 / Design system</span>
            <h2 id="landing-themes-title">
              20 built-in themes, <em class="landing-serif-em">zero CSS config.</em>
            </h2>
            <p class="landing-section-copy">
              Core, Omarchy, and editorial palettes with semantic surface, chart, and syntax tokens. Click any palette to re-theme this page live.
            </p>
          </div>
          <A href="/themes" class="landing-text-link mt-0">
            Explore all 20 themes <IconArrowRight size={16} />
          </A>
        </div>

        <div class="landing-theme-grid" role="group" aria-label="Switch site theme" data-reveal>
          <For each={featuredThemes}>
            {(theme) => {
              const isSelected = () => active() === theme.id;
              return (
                <button
                  type="button"
                  class="landing-theme-pill"
                  classList={{ "is-active": isSelected() }}
                  aria-pressed={isSelected()}
                  onClick={() => setTheme(theme.id)}
                >
                  <span class="landing-theme-bar" aria-hidden="true">
                    <span style={{ background: theme.swatches[0] }} />
                    <span style={{ background: theme.swatches[1] }} />
                    <span style={{ background: theme.swatches[2] }} />
                  </span>
                  <span class="landing-theme-meta">
                    <span class="landing-theme-name">{theme.label}</span>
                    <span class="landing-theme-scheme">
                      {theme.group ?? "core"} · {theme.scheme}
                    </span>
                  </span>
                  <Show when={isSelected()}>
                    <span class="landing-theme-active-mark" aria-hidden="true">
                      <IconCheck size={13} />
                    </span>
                  </Show>
                </button>
              );
            }}
          </For>
        </div>
      </div>
    </section>
  );
}

function StarterSection() {
  return (
    <section id="starter" class="landing-inner landing-section" aria-labelledby="landing-starter-title">
      <div class="landing-section-head" data-reveal>
        <div>
          <span class="landing-chapter">03 / Starter template</span>
          <h2 id="landing-starter-title">
            Scaffold a working app <em class="landing-serif-em">in one command.</em>
          </h2>
          <p class="landing-section-copy">
            <code>npx @pelen/kit create my-app</code> creates a SolidJS + Hono starter with streaming chat, session history, file uploads, and live fallback controls. Runs offline with zero API keys; add keys when ready.
          </p>
        </div>
        <A href="/getting-started" class="landing-text-link mt-0">
          Follow the quickstart <IconArrowRight size={16} />
        </A>
      </div>
      <div class="landing-showcase-wrap" data-reveal>
        <StarterShowcase />
      </div>
    </section>
  );
}

function ArchitectureSection() {
  return (
    <section id="architecture" class="landing-inner landing-section" aria-labelledby="landing-arch-title">
      <div class="landing-section-head" data-reveal>
        <div>
          <span class="landing-chapter">04 / End-to-end architecture</span>
          <h2 id="landing-arch-title">
            One package, <em class="landing-serif-em">zero vendor lock-in.</em>
          </h2>
          <p class="landing-section-copy">
            Subpath boundaries keep browser, server, and host code separate so you adopt one layer or the whole stack.
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-4">
          <A href="/architecture" class="landing-text-link mt-0">
            Architecture guide <IconArrowRight size={16} />
          </A>
          <A href="/why-pelen" class="landing-text-link mt-0">
            Why Pelen <IconArrowRight size={16} />
          </A>
        </div>
      </div>
      <div data-reveal>
        <ArchitectureDiagram />
      </div>
      <ol class="landing-pillars" data-reveal>
        <For each={pillars}>
          {(pillar) => (
            <li class="landing-pillar">
              <span class="landing-pillar-num" aria-hidden="true">{pillar.index}</span>
              <h3>{pillar.title}</h3>
              <p>{pillar.description}</p>
            </li>
          )}
        </For>
      </ol>
    </section>
  );
}

export function Home() {
  let rootEl: HTMLDivElement | undefined;
  const motion = createLandingMotion(() => rootEl);

  return (
    <div ref={(el) => { rootEl = el; }} class="landing">
      <LandingHeader scrolled={motion.scrolled()} scrollProgress={motion.scrollProgress()} />
      <LandingScrollSpine
        activeSection={motion.activeSection()}
        scrollProgress={motion.scrollProgress()}
      />
      <main>
        <LandingHero />
        <RuntimeBand />
        <LandingPreview />
        <ThemeTeaserBand />
        <StarterSection />
        <ArchitectureSection />
        <section id="modules" class="landing-inner landing-modules" aria-labelledby="landing-modules-title">
          <div class="landing-modules-intro" data-reveal>
            <span class="landing-chapter">05 / Modular surface</span>
            <h2 id="landing-modules-title">
              Explore the <em class="landing-serif-em">kit.</em>
            </h2>
            <p>19 Entry Points organized by domain. Start with one module or combine them all.</p>
            <A href="/api" class="landing-text-link">
              API reference <IconArrowRight size={16} />
            </A>
          </div>
          <ul class="landing-module-list" data-reveal>
            <For each={modules}>
              {(module) => (
                <li>
                  <A href={module.path} class="landing-module">
                    <span class="landing-module-icon" aria-hidden="true">
                      <Dynamic component={module.icon} size={18} />
                    </span>
                    <div class="landing-module-body">
                      <div class="landing-module-head">
                        <h3>{module.title}</h3>
                        <code>@pelen/kit/{module.entry}</code>
                      </div>
                      <p>{module.description}</p>
                    </div>
                    <IconArrowRight size={16} class="landing-module-arrow" />
                  </A>
                </li>
              )}
            </For>
          </ul>
        </section>
        <section id="install" class="landing-inner landing-setup" aria-labelledby="landing-setup-title">
          <div class="landing-setup-intro" data-reveal>
            <div>
              <span class="landing-chapter">06 / Ready to build</span>
              <h2 id="landing-setup-title">
                Install <em class="landing-serif-em">Pelen.</em>
              </h2>
              <p>Install the core package with a single runtime dependency or jump straight to the full quickstart.</p>
              <A href="/getting-started" class="landing-text-link">
                Getting started guide <IconArrowRight size={16} />
              </A>
            </div>
            <InstallTabs class="min-w-0" />
          </div>
          <details class="landing-overview">
            <summary>
              Package overview &amp; 19 Entry Points <IconChevronDown size={20} />
            </summary>
            <div class="landing-overview-content">
              <CopyMarkdownButton docPath="docs/index.md" />
              <DocProse markdown={splitDoc(markdown).body} />
            </div>
          </details>
        </section>
      </main>
      <footer class="landing-footer">
        <div class="landing-inner landing-footer-inner">
          <div class="landing-footer-brand">
            <SiteBrand />
            <span class="landing-footer-tagline">Open-source TypeScript + SolidJS kit for AI apps</span>
          </div>
          <div class="landing-footer-links">
            <A href="/why-pelen">Why Pelen</A>
            <A href="/architecture">Architecture</A>
            <a href={`${GITHUB_URL}/blob/main/LICENSE`}>MIT license</a>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">GitHub <IconExternalLink size={14} /></a>
            <a href={assetUrl("llms.txt")} rel="external">llms.txt <IconExternalLink size={14} /></a>
          </div>
        </div>
      </footer>
    </div>
  );
}
