import { A } from "@solidjs/router";
import {
  ChatPanel,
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
  IconWrench,
  IconX,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ThemeSwitcher,
} from "@pelen/kit/ui";
import { createSignal, createUniqueId, For, Show } from "solid-js";
import { Dynamic } from "solid-js/web";
import aiMarkdown from "../../content/ai.md?raw";
import markdown from "../../content/index.md?raw";
import { CopyMarkdownButton } from "../docs/copy-markdown-button";
import { DocProse, splitDoc } from "../docs/doc-prose";
import { installCommand, InstallTabs } from "../docs/install-tabs";
import { assetUrl, createCopyFeedback, GITHUB_URL } from "../lib/site";
import { SiteBrand } from "../lib/site-brand";
import { createDemoChat } from "../registry/demo-data";
import { DemoAiSettings } from "../registry/previews";
import { githubMark, runtimeMarks, technologyMarks } from "./landing-marks";
import "./landing.css";

const navLinks = [
  { label: "Docs", path: "/getting-started" },
  { label: "Components", path: "/components" },
  { label: "API reference", path: "/api" },
];

const chatExample = `import { sseTransport } from "@pelen/kit/chat";
import { ChatPanel, createPelenChat } from "@pelen/kit/ui";

export function Assistant() {
  const chat = createPelenChat({
    transport: sseTransport({ url: "/api/chat" }),
  });

  return <ChatPanel chat={chat} title="Assistant" />;
}`;

const routerExample = aiMarkdown.match(/^## Quickstart\s+```ts\n([\s\S]*?)\n```$/m)?.[1] ?? "";

const modules = [
  { title: "AI router", entry: "ai", path: "/ai", icon: IconGitBranch, description: "Route requests across providers with fallbacks, quota tracking, agents, and tools." },
  { title: "Streaming chat", entry: "chat", path: "/chat", icon: IconMessage, description: "Stream replies over SSE with a Fetch handler and a composable chat protocol." },
  { title: "UI components", entry: "ui", path: "/components", icon: IconCode, description: "Build with accessible SolidJS primitives, chat panels, and AI settings." },
  { title: "Themes", entry: "themes", path: "/themes", icon: IconSun, description: "18 built-in palettes with syntax tokens and Tailwind v4 integration." },
  { title: "App server", entry: "server", path: "/server", icon: IconServer, description: "Serve chat, settings, telemetry, evaluations, and custom routes from one Fetch handler." },
  { title: "Evaluation Lab", entry: "eval", path: "/eval", icon: IconShield, description: "Score multimodal datasets, compare baselines, and catch regressions." },
  { title: "System telemetry", entry: "system", path: "/system", icon: IconCpu, description: "Stream host CPU, memory, GPU, and disk metrics to your app." },
  { title: "Typed RPC", entry: "rpc", path: "/rpc", icon: IconLink, description: "Share typed contracts between your client and server with tRPC and Zod." },
  { title: "Testing kit", entry: "testing", path: "/testing", icon: IconCheck, description: "Test provider fallbacks and chat turns with a test clock and scripted providers." },
  { title: "Agent skills", entry: "skills", path: "/skills", icon: IconWrench, description: "Give coding agents the guides and examples they need to work with Pelen." },
];

function LandingHeader() {
  const [expanded, setExpanded] = createSignal(false);
  const navId = createUniqueId();
  let toggle!: HTMLButtonElement;

  return (
    <header
      class="landing-header"
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded()) {
          setExpanded(false);
          toggle.focus();
        }
      }}
    >
      <div class="landing-inner landing-header-inner">
        <SiteBrand />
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
            <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true">
              <path d={githubMark} />
            </svg>
            GitHub
          </a>
        </nav>
        <ThemeSwitcher mode="popover" class="landing-theme-button" />
      </div>
    </header>
  );
}

function LandingHero() {
  const command = installCommand("npm", "@pelen/kit");
  const copiedMessage = "Install command copied.";
  const [feedback, setFeedback] = createSignal("");
  const { copy } = createCopyFeedback(2500, (isCopied) => {
    if (!isCopied) setFeedback((message) => message === copiedMessage ? "" : message);
  });
  let copying = false;

  async function copyCommand() {
    if (copying) return;
    copying = true;
    setFeedback("");
    try {
      await copy(command, copiedMessage, ({ variant }) => {
        setFeedback(variant === "success" ? copiedMessage : "Couldn't copy. Select the command to copy it manually.");
      });
    } finally {
      copying = false;
    }
  }

  return (
    <section class="landing-hero" aria-labelledby="landing-title">
      <div class="landing-inner landing-hero-inner">
        <div class="landing-technology" aria-hidden="true">
          <For each={technologyMarks}>
            {(name) => (
              <span class={`landing-tile landing-tile--${name}`}>
                <img src={assetUrl(`images/technology/${name}.svg`)} width={48} height={48} alt="" />
              </span>
            )}
          </For>
        </div>
        <h1 id="landing-title">The open-source<br /> TypeScript kit<br /> for AI apps.</h1>
        <p class="landing-hero-description">
          Route requests across AI providers, stream chat, and build accessible SolidJS interfaces. Use the pieces you need.
        </p>
        <div class="landing-actions">
          <A href="/getting-started" class="landing-primary">
            Get started <IconArrowRight size={19} />
          </A>
          <button
            type="button"
            class="landing-command"
            aria-label={`Copy ${command}`}
            onClick={() => void copyCommand()}
          >
            <span class="landing-prompt" aria-hidden="true">$</span>
            <code>{command}</code>
            <Show when={feedback() === copiedMessage} fallback={<IconCopy size={17} />}>
              <IconCheck size={17} />
            </Show>
          </button>
        </div>
        <p class="landing-copy-status" role="status">{feedback()}</p>
      </div>
    </section>
  );
}

function LandingPreview() {
  const now = Date.now();
  const chat = createDemoChat([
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
  ]);

  return (
    <section class="landing-inner" aria-label="Interactive examples">
      <Tabs defaultValue="chat" class="landing-preview gap-0">
        <div class="landing-preview-bar">
          <TabsList class="landing-demo-tabs h-auto gap-1 overflow-visible rounded-none bg-transparent p-0">
            <TabsTrigger value="chat"><IconMessage size={15} /> Streaming chat</TabsTrigger>
            <TabsTrigger value="settings"><IconSliders size={15} /> AI settings</TabsTrigger>
            <TabsTrigger value="router"><IconGitBranch size={15} /> AI router</TabsTrigger>
          </TabsList>
          <span class="landing-preview-status">
            <span aria-hidden="true" /> Local demo
          </span>
        </div>
        <TabsContent value="chat" forceMount class="mt-0 min-w-0">
          <div class="landing-chat-preview">
            <CodeBlock
              class="landing-chat-code rounded-none border-0 shadow-none"
              filename="assistant.tsx"
              language="tsx"
              showLineNumbers
              code={chatExample}
            />
            <ChatPanel
              chat={chat}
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
              <h2>Provider fallbacks</h2>
              <p>When OpenAI hits a rate limit, the router puts it in cooldown and tries Anthropic.</p>
              <A href="/ai" class="landing-text-link">Read the router guide <IconArrowRight size={16} /></A>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </section>
  );
}

function RuntimeBand() {
  return (
    <section class="landing-runtimes" aria-labelledby="landing-runtime-title">
      <div class="landing-inner landing-runtime-inner">
        <h2 id="landing-runtime-title" class="landing-eyebrow">Runs on</h2>
        <ul class="landing-runtime-list">
          <For each={runtimeMarks}>
            {(runtime) => (
              <li>
                <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true">
                  <path d={runtime.path} />
                </svg>
                {runtime.name}
              </li>
            )}
          </For>
        </ul>
      </div>
    </section>
  );
}

export function Home() {
  return (
    <div class="landing">
      <LandingHeader />
      <main>
        <LandingHero />
        <LandingPreview />
        <RuntimeBand />
        <section class="landing-inner landing-modules" aria-labelledby="landing-modules-title">
          <div class="landing-modules-intro">
            <h2 id="landing-modules-title">Explore the kit</h2>
            <p>Import the router, chat, or UI on its own, or combine them in a single app.</p>
          </div>
          <ul class="landing-module-list">
            <For each={modules}>
              {(module) => (
                <li>
                  <A href={module.path} class="landing-module">
                    <Dynamic component={module.icon} size={22} />
                    <div>
                      <h3>{module.title}</h3>
                      <code>@pelen/kit/{module.entry}</code>
                      <p>{module.description}</p>
                    </div>
                    <IconArrowRight size={17} />
                  </A>
                </li>
              )}
            </For>
          </ul>
        </section>
        <section class="landing-inner landing-setup" aria-labelledby="landing-setup-title">
          <div class="landing-setup-intro">
            <div>
              <h2 id="landing-setup-title">Install Pelen</h2>
              <p>Choose your package manager and follow the setup guide.</p>
              <A href="/getting-started" class="landing-text-link">Read the setup guide <IconArrowRight size={17} /></A>
            </div>
            <InstallTabs class="min-w-0" />
          </div>
          <details class="landing-overview">
            <summary>
              Package overview <IconChevronDown size={20} />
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
          <SiteBrand />
          <div class="landing-footer-links">
            <a href={`${GITHUB_URL}/blob/main/LICENSE`}>MIT license</a>
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">GitHub <IconExternalLink size={14} /></a>
            <a href={assetUrl("llms.txt")} rel="external">llms.txt <IconExternalLink size={14} /></a>
          </div>
        </div>
      </footer>
    </div>
  );
}
