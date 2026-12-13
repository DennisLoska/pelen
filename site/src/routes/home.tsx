import { A } from "@solidjs/router";
import {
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
import markdown from "../../content/index.md?raw";
import { CopyMarkdownButton } from "../docs/copy-markdown-button";
import { DocProse, splitDoc } from "../docs/doc-prose";
import { installCommand, InstallTabs } from "../docs/install-tabs";
import { assetUrl, createCopyFeedback, GITHUB_URL, PELEN_VERSION } from "../lib/site";
import { DemoAiSettings, DemoChatPanel } from "../registry/previews";
import { githubMark, runtimeMarks } from "./landing-marks";
import "./landing.css";

const navLinks = [
  { label: "Docs", path: "/getting-started" },
  { label: "Components", path: "/components" },
  { label: "Themes", path: "/themes" },
  { label: "API reference", path: "/api" },
];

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

function Brand() {
  return (
    <A href="/" class="landing-brand" aria-label="pelen home">
      <img src={assetUrl("images/pelen-mark.svg")} width={38} height={34} alt="" />
      <span>pelen</span>
    </A>
  );
}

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
        <Brand />
        <button
          ref={(button) => { toggle = button; }}
          type="button"
          class="landing-menu-button"
          aria-label="Navigation menu"
          aria-expanded={expanded()}
          aria-controls={navId}
          onClick={() => setExpanded(!expanded())}
        >
          <Show when={expanded()} fallback={<IconMenu size={23} />}><IconX size={23} /></Show>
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
            <IconExternalLink size={14} />
          </a>
        </nav>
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
      <img
        class="landing-hero-art"
        src={assetUrl("images/pelen-mountain-hero.webp")}
        width={1962}
        height={801}
        alt=""
        loading="eager"
        fetchpriority="high"
      />
      <div class="landing-inner landing-hero-inner">
        <p class="landing-eyebrow">Open source <span aria-hidden="true">/</span> v{PELEN_VERSION}</p>
        <h1 id="landing-title">The full-stack kit<br /> for <em>AI apps</em><span>.</span></h1>
        <p class="landing-hero-description">
          Build with TypeScript and SolidJS. Get quota‑aware AI routing, streaming chat, and accessible UI in one package.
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
        <RuntimeBand />
        <section class="landing-inner landing-modules" aria-labelledby="landing-modules-title">
          <div class="landing-modules-intro">
            <p class="landing-eyebrow">The toolkit</p>
            <h2 id="landing-modules-title">One package.<br /> <em>Pick what you need.</em></h2>
            <p>Start with a single import. Add more of the stack as your app grows.</p>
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
        <section class="landing-examples" aria-labelledby="landing-demo-title">
          <div class="landing-inner">
            <div class="landing-examples-intro">
              <h2 id="landing-demo-title">Try it <em>live.</em></h2>
              <p>Send a message, change model settings, or try a theme. The examples run in your browser without API keys.</p>
            </div>
            <Tabs defaultValue="chat" class="landing-preview gap-4 rounded-xl border border-border bg-background p-3 text-foreground sm:p-5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <TabsList>
                  <TabsTrigger value="chat">Streaming chat</TabsTrigger>
                  <TabsTrigger value="settings">AI settings</TabsTrigger>
                </TabsList>
                <ThemeSwitcher />
              </div>
              <TabsContent value="chat" forceMount class="mt-0 min-w-0"><DemoChatPanel /></TabsContent>
              <TabsContent value="settings" forceMount class="mt-0 min-w-0"><DemoAiSettings /></TabsContent>
            </Tabs>
          </div>
        </section>
        <section class="landing-inner landing-setup" aria-labelledby="landing-setup-title">
          <div class="landing-setup-intro">
            <div>
              <h2 id="landing-setup-title">Install <em>Pelen.</em></h2>
              <p>Choose your package manager and follow the setup guide.</p>
              <A href="/getting-started" class="landing-text-link">Read the setup guide <IconArrowRight size={17} /></A>
            </div>
            <div class="landing-light-controls" data-theme="light"><InstallTabs /></div>
          </div>
          <details class="landing-overview">
            <summary>
              Package overview <IconChevronDown size={20} />
            </summary>
            <div class="landing-light-controls landing-overview-content" data-theme="light">
              <CopyMarkdownButton docPath="docs/index.md" />
              <DocProse markdown={splitDoc(markdown).body} />
            </div>
          </details>
        </section>
      </main>
      <footer class="landing-footer">
        <div class="landing-inner landing-footer-inner">
          <Brand />
          <div class="landing-footer-links">
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">GitHub <IconExternalLink size={14} /></a>
            <a href={assetUrl("llms.txt")} rel="external">llms.txt <IconExternalLink size={14} /></a>
          </div>
        </div>
      </footer>
    </div>
  );
}
