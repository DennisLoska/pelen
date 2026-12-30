import { createResource, createSignal, For, Show } from "solid-js";
import { AiSettingsPanel, Badge, ChatSettingsPanel, CodeBlock, LanguagePicker, Tabs, TabsContent, TabsList, TabsTrigger, UsageCostPanel, type VoiceController } from "@pelen/kit/ui";
import { attempt, trpc, type Workspace } from "../lib/trpc.ts";

// The chat agent's guardrails live on the host. Keep this browser-only reference in sync with them.
const guardrails = [
  ["Input", "Max length", "Limits requests to 16,000 characters."],
  ["Input", "PII redaction", "Redacts detected personal information."],
  ["Input", "Blocked patterns", "Blocks requests to ignore previous instructions or reveal the system prompt."],
  ["Output", "Think tags", "Strips internal reasoning tags from replies."],
  ["Tools", "Tool allowlist", "Restricts tool calls to the workspace agent’s registered tools."],
  ["Tools", "Output cap", "Limits tool output to 12,000 characters."],
];

function Skills(props: { store: Workspace }) {
  const [selected, setSelected] = createSignal<string>();
  const current = () => selected() ?? props.store.meta()?.skills[0]?.name;
  const [skill] = createResource(current, name => attempt(() => trpc.workspace.skillDetail.query({ name })));
  return (
    <section class="grid items-start gap-4 xl:grid-cols-[16rem_minmax(0,1fr)]">
      <div class="panel grid gap-1">
        <h2 class="eyebrow mb-2">@pelen/kit/skills</h2>
        <For each={props.store.meta()?.skills}>{item =>
          <button class="rounded-md px-3 py-2 text-left text-sm hover:bg-muted aria-pressed:bg-accent aria-pressed:text-accent-foreground"
            aria-pressed={current() === item.name} onClick={() => setSelected(item.name)}>{item.name}</button>
        }</For>
      </div>
      <Show when={!skill.loading} fallback={<p role="status">Loading skill…</p>}>
        <Show when={skill()} fallback={<p>Skill unavailable.</p>}>{item =>
          <article class="panel grid gap-3">
            <h2 class="panel-heading">{item().name}</h2>
            <p class="text-sm text-muted-foreground">{item().description}</p>
            <CodeBlock language="markdown" code={item().content} filename={item().path} maxHeight="65dvh" />
          </article>
        }</Show>
      </Show>
    </section>
  );
}

export function SettingsView(props: { store: Workspace; voice?: VoiceController }) {
  return (
    <div class="workspace">
      <header class="page-heading">
        <h1>Settings</h1>
        <LanguagePicker align="end" storageKey="pelenloth:language" syncDocumentLang />
      </header>
      <Tabs defaultValue="providers" class="min-w-0">
        <TabsList class="h-auto max-w-full flex-wrap justify-start">
          <TabsTrigger value="providers">AI Providers & Ladder</TabsTrigger>
          <TabsTrigger value="capabilities">Capabilities</TabsTrigger>
          <TabsTrigger value="chat">Chat</TabsTrigger>
          <TabsTrigger value="usage">Usage & Cost</TabsTrigger>
          <TabsTrigger value="prompts">Prompts & Guardrails</TabsTrigger>
          <TabsTrigger value="skills">Pelen Skills</TabsTrigger>
        </TabsList>
        <TabsContent value="providers"><AiSettingsPanel collapsible /></TabsContent>
        <TabsContent value="capabilities">
          <p class="mb-4 text-sm text-muted-foreground">
            Chat, embeddings, images and transcription each have their own models and fallback ladder, so changing one
            never affects the others.
          </p>
          <AiSettingsPanel
            collapsible
            capabilities={["chat", "embedding", "image", "transcription"]}
            sections={{ modelManager: false, providers: false }}
            capabilityCards={{
              chat: { sections: { providers: false } },
              embedding: { sections: { providers: false } },
              image: { sections: { providers: false } },
              transcription: { sections: { providers: false } },
            }}
          />
        </TabsContent>
        <TabsContent value="chat"><ChatSettingsPanel voiceController={props.voice} collapsible /></TabsContent>
        <TabsContent value="usage"><UsageCostPanel /></TabsContent>
        <TabsContent value="prompts">
          <section class="grid gap-4">
            <h2 class="panel-heading">Chat guardrails</h2>
            <div class="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
              <For each={guardrails}>{([scope, name, description]) =>
                <article class="panel grid content-start gap-2">
                  <h3 class="controls font-medium"><Badge variant="outline">{scope}</Badge>{name}</h3>
                  <p class="text-sm text-muted-foreground">{description}</p>
                </article>
              }</For>
            </div>
            <h2 class="panel-heading">Prompt templates</h2>
            <For each={props.store.meta()?.prompts}>{prompt =>
              <CodeBlock language="markdown" filename={"prompts/" + prompt.name + ".md"} code={prompt.body} maxHeight="24rem" />
            }</For>
          </section>
        </TabsContent>
        <TabsContent value="skills"><Skills store={props.store} /></TabsContent>
      </Tabs>
    </div>
  );
}
