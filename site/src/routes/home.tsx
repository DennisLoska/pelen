import { A } from "@solidjs/router";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, ThemeSwitcher, buttonVariants } from "@pelen/kit/ui";
import { For } from "solid-js";
import markdown from "../../content/index.md?raw";
import { InstallTabs } from "../docs/install-tabs";
import { CopyMarkdownButton } from "../docs/copy-markdown-button";
import { DocProse, splitDoc } from "../docs/doc-prose";
import { DemoAiSettings, DemoChatPanel } from "../registry/previews";
import { GITHUB_URL } from "../lib/site";

const modules = [
  { name: "@pelen/kit/ai", path: "/ai", description: "Quota-aware provider routing, fallback, agents, tools, and budgets." },
  { name: "@pelen/kit/themes", path: "/themes", description: "18 built-in palettes (core, Omarchy, editorial) and syntax tokens." },
  { name: "@pelen/kit/server", path: "/server", description: "One Fetch handler for chat, settings, telemetry, evaluations, and custom routes." },
  { name: "@pelen/kit/chat", path: "/chat", description: "Streaming chat protocol, syntax highlighter, and Fetch-standard handler." },
  { name: "@pelen/kit/system", path: "/system", description: "Live host CPU, RAM, GPU, and disk telemetry over HTTP and SSE." },
  { name: "@pelen/kit/eval", path: "/eval", description: "Multimodal evaluation datasets, 15 scorers, Hard-Fail gates, and EvalLab." },
  { name: "@pelen/kit/rpc", path: "/rpc", description: "Optional tRPC v11 + Zod v4 router, Fetch/Hono adapters, and typed client." },
  { name: "@pelen/kit/ui", path: "/components", description: "64+ accessible SolidJS components, 68 icons, media, eval, and chat surfaces." },
  { name: "@pelen/kit/skills", path: "/skills", description: "7 packaged agent skills teaching coding agents to build with the kit." },
  { name: "@pelen/kit/testing", path: "/testing", description: "Framework-free test kit: Test Clock, Scripted Providers, attempt traces, and seam fakes for Node, Bun, and Deno." },
];

export function Home() {
  return <article class="grid gap-12">
    <section class="grid gap-6 border-b border-border pb-10">
      <div class="flex flex-wrap items-center justify-between gap-3"><Badge variant="outline">Open source · TypeScript + SolidJS</Badge><CopyMarkdownButton docPath="docs/index.md" /></div>
      <h1 class="max-w-4xl text-4xl font-extrabold tracking-tight sm:text-6xl">Build AI apps.<br /><span class="text-primary">Skip the boilerplate.</span></h1>
      <p class="max-w-2xl text-lg leading-relaxed text-muted-foreground">{splitDoc(markdown).summary.replaceAll("`", "")}</p>
      <div class="flex flex-wrap items-center gap-3">
        <A href="/getting-started" class={buttonVariants()}>Get started →</A>
        <a href={GITHUB_URL} class={buttonVariants({ variant: "outline" })} target="_blank" rel="noopener noreferrer">GitHub ↗</a>
        <ThemeSwitcher />
      </div>
      <InstallTabs class="max-w-lg" />
    </section>
    <section class="grid gap-4">
      <h2 class="text-2xl font-bold tracking-tight">One package, clean subpath boundaries</h2>
      <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <For each={modules}>{module => <A href={module.path} class="group block rounded-xl focus-visible:ring-2 focus-visible:ring-ring"><Card class="h-full group-hover:border-primary transition-colors"><CardHeader><CardTitle class="font-mono text-base text-primary">{module.name} →</CardTitle><CardDescription>{module.description}</CardDescription></CardHeader></Card></A>}</For>
      </div>
    </section>
    <section class="grid gap-4">
      <div><h2 class="text-2xl font-bold tracking-tight">Try it live</h2><p class="mt-1 text-sm text-muted-foreground">Everything here runs locally in your browser, without a backend or API keys.</p></div>
      <DemoChatPanel />
      <DemoAiSettings />
      <Card><CardContent class="flex flex-wrap items-center gap-3 pt-6"><Button>Primary</Button><Button variant="outline">Outline</Button><Badge variant="success">Ready</Badge><Badge variant="warning">Cooldown</Badge></CardContent></Card>
    </section>
    <DocProse markdown={splitDoc(markdown).body} />
  </article>;
}
