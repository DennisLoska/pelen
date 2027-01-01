import { createResource, createSignal, For, Match, Show, Switch } from "solid-js";
import type { AiCapability } from "@pelen/kit/chat";
import {
  ActiveRoute,
  AiSettingsAlert,
  AiSettingsProvider,
  Badge,
  BrowserSpeechSettings,
  Button,
  CapabilityLabel,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ChatPreferences,
  CodeBlock,
  createUsageCost,
  FallbackLadderEditor,
  LanguagePicker,
  LocalVoiceModels,
  ModelManager,
  ModelPicker,
  ProviderStatusList,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  UsageAlert,
  UsageBreakdown,
  UsageBudget,
  UsageRangeSelect,
  UsageSummary,
  useAiSettings,
  useChatSettings,
  VadSettings,
  VoiceModeSelect,
  type VoiceController,
} from "@pelen/kit/ui";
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

const capabilities: readonly AiCapability[] = ["chat", "embedding", "image", "transcription"];

/** Composes the AI settings blocks. They share the settings of the `AiSettingsProvider` around the tabs. */
function AiModels() {
  const settings = useAiSettings();
  return (
    <div class="grid gap-8">
      <AiSettingsAlert />
      <section class="grid gap-4 md:grid-cols-2 2xl:grid-cols-4" aria-label="Models in use">
        <For each={capabilities}>{capability =>
          <Card>
            <CardHeader>
              <CapabilityLabel capability={capability} as="h2" description />
            </CardHeader>
            <CardContent class="grid gap-5">
              <ActiveRoute capability={capability} />
              <ModelPicker capability={capability} />
            </CardContent>
          </Card>
        }</For>
      </section>
      <section class="grid gap-4" aria-labelledby="fallback-order">
        <div class="grid gap-1">
          <h2 id="fallback-order" class="panel-heading">Fallback order</h2>
          <p class="text-sm text-muted-foreground">When the first model cannot answer, the next one takes over.</p>
        </div>
        <div class="grid gap-x-8 gap-y-10 lg:grid-cols-2">
          <For each={capabilities}>{capability => <FallbackLadderEditor capability={capability} />}</For>
        </div>
      </section>
      <section class="grid items-start gap-4 lg:grid-cols-2" aria-label="Providers and models">
        <Card>
          <CardHeader>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Providers</CardTitle>
              <Button variant="outline" size="sm" aria-label="Refresh providers" loading={settings.loading()}
                onClick={() => void settings.refresh()}>Refresh</Button>
            </div>
            <CardDescription>Availability, estimated cost and remaining limits.</CardDescription>
          </CardHeader>
          <CardContent><ProviderStatusList /></CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Text models</CardTitle>
            <CardDescription>Turn off models that nobody should choose.</CardDescription>
          </CardHeader>
          <CardContent><ModelManager /></CardContent>
        </Card>
      </section>
    </div>
  );
}

/** Speech-to-text on the server uses the AI settings blocks. */
function ServerSpeechSettings() {
  const settings = useAiSettings();
  return (
    <div class="grid gap-6">
      <AiSettingsAlert />
      <ActiveRoute capability="transcription" />
      {/* Without speech-to-text on the server, the block above says so once. */}
      <Show when={settings.capability("transcription").available()}>
        <ModelPicker capability="transcription" />
        <FallbackLadderEditor capability="transcription" />
      </Show>
    </div>
  );
}

function ChatAndVoice(props: { voice: VoiceController }) {
  const chat = useChatSettings();
  return (
    <div class="grid items-start gap-4 lg:grid-cols-2">
      <div class="grid gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Chat</CardTitle>
            <CardDescription>What the assistant offers on every page.</CardDescription>
          </CardHeader>
          <CardContent><ChatPreferences /></CardContent>
        </Card>
        <Show when={chat?.sttEnabled()}>
          <Card>
            <CardHeader>
              <CardTitle>Hands-free</CardTitle>
              <CardDescription>Talk without pressing the microphone button.</CardDescription>
            </CardHeader>
            <CardContent><VadSettings /></CardContent>
          </Card>
        </Show>
      </div>
      <Show when={chat?.sttEnabled()}>
        <Card>
          <CardHeader>
            <CardTitle>Voice input</CardTitle>
            <CardDescription>Where your speech becomes text.</CardDescription>
          </CardHeader>
          <CardContent class="grid gap-6">
            <VoiceModeSelect controller={props.voice} />
            <Switch>
              <Match when={props.voice.requestedMode() === "browser"}><BrowserSpeechSettings controller={props.voice} /></Match>
              <Match when={props.voice.requestedMode() === "provider"}><ServerSpeechSettings /></Match>
              <Match when={props.voice.requestedMode() === "local"}><LocalVoiceModels controller={props.voice} /></Match>
            </Switch>
          </CardContent>
        </Card>
      </Show>
    </div>
  );
}

function UsageAndCost() {
  const usage = createUsageCost();
  return (
    <div class="grid gap-4">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="grid gap-1">
          <h2 class="panel-heading">Usage & cost</h2>
          <p class="text-sm text-muted-foreground">Requests, tokens and estimated spend of this workspace.</p>
        </div>
        <div class="flex items-center gap-2">
          <UsageRangeSelect usage={usage} />
          <Button variant="outline" class="h-9" aria-label="Refresh usage"
            loading={usage.loading() || usage.refreshing()} onClick={() => void usage.refresh()}>Refresh</Button>
        </div>
      </div>
      <UsageAlert usage={usage} />
      <Card><CardContent class="pt-6"><UsageSummary usage={usage} /></CardContent></Card>
      <div class="grid items-start gap-4 lg:grid-cols-2">
        <Card><CardContent class="pt-6"><UsageBreakdown usage={usage} /></CardContent></Card>
        <Card><CardContent class="pt-6"><UsageBudget usage={usage} /></CardContent></Card>
      </div>
    </div>
  );
}

export function SettingsView(props: { store: Workspace; voice: VoiceController }) {
  return (
    <div class="workspace">
      <header class="page-heading">
        <h1>Settings</h1>
        <LanguagePicker align="end" storageKey="pelenloth:language" syncDocumentLang />
      </header>
      <AiSettingsProvider apiBase="/api">
        <Tabs defaultValue="models" class="min-w-0">
          <TabsList class="h-auto max-w-full flex-wrap justify-start">
            <TabsTrigger value="models">AI Models</TabsTrigger>
            <TabsTrigger value="chat">Chat</TabsTrigger>
            <TabsTrigger value="usage">Usage & Cost</TabsTrigger>
            <TabsTrigger value="prompts">Prompts & Guardrails</TabsTrigger>
            <TabsTrigger value="skills">Pelen Skills</TabsTrigger>
          </TabsList>
          <TabsContent value="models"><AiModels /></TabsContent>
          <TabsContent value="chat"><ChatAndVoice voice={props.voice} /></TabsContent>
          <TabsContent value="usage"><UsageAndCost /></TabsContent>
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
      </AiSettingsProvider>
    </div>
  );
}
