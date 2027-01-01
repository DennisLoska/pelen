# Recipes

Copy-paste patterns for multi-provider routing, authenticated servers, SolidJS chat drawers, settings pages, per-user evaluation labs, and framework-free themes.

## Multi-provider fallback with persistent cooldowns

Wire three cloud providers in priority order and persist cooldowns to disk so restarts do not hammer a rate-limited upstream:

```ts
import { anthropic, gemini, openai, pelen } from "@pelen/kit/ai";
import { fileCooldownStore } from "@pelen/kit/ai/fs";

export const router = pelen()
  .use(openai({ defaultModel: "gpt-6.2-sol" }))
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .use(gemini({ defaultModel: "gemini-4-hydrogen" }))
  .fallback("openai", "anthropic", "gemini")
  .cooldowns(fileCooldownStore())
  .timeout(30_000)
  .build();
```

In edge runtimes without a filesystem, swap `fileCooldownStore()` for `memoryCooldownStore()` from `@pelen/kit/ai` or a KV-backed `CooldownStore`.

## Production server with auth and per-user sessions

Mount chat, session history, attachments, and AI settings behind one authenticated Fetch handler. Return `null` from `authorize` to reject callers with `401`:

```ts
import { anthropic, openai, pelen } from "@pelen/kit/ai";
import { memorySessionStore } from "@pelen/kit/chat/server";
import { aiSettingsFeature, chatFeature, createPelenServer } from "@pelen/kit/server";

declare function verifySessionUser(request: Request): Promise<{ userId: string } | null>;

const router = pelen()
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .fallback("openai", "anthropic")
  .build();

export const api = createPelenServer<{ userId: string }>({
  router,
  authorize: (request) => verifySessionUser(request),
  chat: chatFeature({
    store: memorySessionStore<{ userId: string }>({
      principal: (ctx) => ctx.userId,
    }),
    attachments: { principal: (ctx) => ctx.userId },
  }),
  settings: aiSettingsFeature(),
  onError: (err, info) => {
    console.error(`[pelen:${info.feature}]`, err);
  },
});
```

Keep the Origin Guard enabled for cookie-authenticated apps, and replace `memorySessionStore` with a database-backed `ChatSessionStore` across multiple server instances.

## Floating chat drawer with file uploads

Drop a resizable chat sidebar and attachment-enabled composer into any SolidJS layout wrapped in `<PelenApiProvider>`:

```tsx
import { createSignal } from "solid-js";
import {
  ChatLauncher,
  ChatPanel,
  ChatSidebar,
  PelenApiProvider,
  createPelenChat,
} from "@pelen/kit/ui";

export function AppWithChat() {
  return (
    <PelenApiProvider apiBase="/api">
      <Workspace />
    </PelenApiProvider>
  );
}

function Workspace() {
  const [open, setOpen] = createSignal(false);
  const chat = createPelenChat({ uploads: true });

  return (
    <main class="p-6">
      <h1>Dashboard</h1>
      <ChatLauncher open={open()} onOpen={() => setOpen(true)} />
      <ChatSidebar open={open()} onClose={() => setOpen(false)} onNewChat={() => chat.reset()}>
        <ChatPanel
          chat={chat}
          variant="drawer"
          showUsage
          composer={{ placeholder: "Ask a question or attach a file..." }}
        />
      </ChatSidebar>
    </main>
  );
}
```

## One-column settings page

AI settings, chat and voice, usage and host telemetry are blocks, so one narrow column holds all of them. Blocks draw no card: you decide the headings and the order. The server mounts one feature per group. Server speech-to-text needs a provider that transcribes, which Anthropic does not, so the router adds OpenAI:

```ts
import { anthropic, openai, pelen } from "@pelen/kit/ai";
import { aiSettingsFeature, chatFeature, createPelenServer, systemFeature, usageFeature } from "@pelen/kit/server";
import { createNativeSystemSampler } from "@pelen/kit/system/native";

const router = pelen()
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .build();

// Open to everyone who can reach it: add `authorize` before you deploy.
export const api = createPelenServer({
  router,
  chat: chatFeature({ voice: true }),
  settings: aiSettingsFeature(),
  usage: usageFeature(),
  system: systemFeature({ sampler: createNativeSystemSampler() }),
});
```

```tsx
import { Match, Show, Switch } from "solid-js";
import {
  ActiveRoute, AiSettingsAlert, AiSettingsProvider, BrowserSpeechSettings, CapabilityLabel, ChatPreferences,
  ChatSettingsProvider, FallbackLadderEditor, LocalVoiceModels, ModelPicker, ProviderStatusList, SystemMetricCard,
  SystemStatusStrip, UsageAlert, UsageRangeSelect, UsageSummary, VadSettings, VoiceModeSelect,
  createSystemTelemetry, createUsageCost, createVoiceController, useAiSettings, useChatSettings,
} from "@pelen/kit/ui";

function ServerSpeech() {
  const settings = useAiSettings();
  return (
    <>
      <ActiveRoute capability="transcription" />
      {/* When the settings leave out `transcription`, the block above says so once. */}
      <Show when={settings.capability("transcription").available()}>
        <ModelPicker capability="transcription" />
        <FallbackLadderEditor capability="transcription" />
      </Show>
    </>
  );
}

function Column() {
  // Created below both providers, so that turning speech-to-text off releases the microphone.
  const voice = createVoiceController({ apiBase: "/api" });
  const chat = useChatSettings();
  const usage = createUsageCost({ apiBase: "/api" });
  const telemetry = createSystemTelemetry({ sseEndpoint: "/api/system/stream", endpoint: "/api/system" });
  return (
    <div class="mx-auto grid max-w-xl gap-10 p-4">
      <section class="grid gap-4">
        <CapabilityLabel capability="chat" as="h2" description />
        <AiSettingsAlert />
        <ActiveRoute capability="chat" />
        <ModelPicker capability="chat" />
        <FallbackLadderEditor capability="chat" />
        <ProviderStatusList capability="chat" fields={["state", "limits"]} />
      </section>
      <section class="grid gap-4">
        <h2 class="font-semibold">Chat and voice</h2>
        <ChatPreferences />
        <Show when={chat?.sttEnabled()}>
          <VoiceModeSelect controller={voice} />
          <Switch>
            <Match when={voice.requestedMode() === "browser"}><BrowserSpeechSettings controller={voice} /></Match>
            <Match when={voice.requestedMode() === "provider"}><ServerSpeech /></Match>
            <Match when={voice.requestedMode() === "local"}><LocalVoiceModels controller={voice} /></Match>
          </Switch>
          <VadSettings />
        </Show>
      </section>
      <section class="grid gap-4">
        <h2 class="font-semibold">Usage</h2>
        <UsageRangeSelect usage={usage} />
        <UsageAlert usage={usage} />
        <UsageSummary usage={usage} />
      </section>
      <section class="grid gap-4">
        <h2 class="font-semibold">Host</h2>
        <SystemStatusStrip telemetry={telemetry} metrics={["gpu", "cpu", "ram"]} />
        <SystemMetricCard metric="gpu" telemetry={telemetry} />
      </section>
    </div>
  );
}

export function SettingsColumn() {
  return (
    <ChatSettingsProvider>
      <AiSettingsProvider apiBase="/api">
        <Column />
      </AiSettingsProvider>
    </ChatSettingsProvider>
  );
}
```

Wider layouts with a card per capability are in [Components](components.md#ai-settings-blocks).

## Evaluation lab per user with scorer files

One scorer and one dataset per file, and separate data for each signed-in user. The Eval Lab shows the code of the scorer files read-only:

```ts
import { fileEvalStore, loadDatasetDir, loadScorerDir } from "@pelen/kit/eval/fs";
import { createDefaultScorerRegistry, createEvalWorkspaces, createFunctionTarget } from "@pelen/kit/eval/server";
import { createPelenServer, evalFeature } from "@pelen/kit/server";

type User = { userId: string };
declare function verifySession(request: Request): Promise<User | null>;

const { scorers, sources } = await loadScorerDir({ dir: new URL("./eval/scorers/", import.meta.url), exposeSource: true });
const datasets = await loadDatasetDir({ dir: new URL("./eval/datasets/", import.meta.url) });

const workspaces = createEvalWorkspaces<User>({
  scopeOf: (user) => user.userId,
  store: (scope) => fileEvalStore({ dir: "./data/evals", scope }),
  scorerRegistry: createDefaultScorerRegistry({ customScorers: scorers, sources }),
  // The id your dataset files name as `targetId`.
  targets: [createFunctionTarget({ id: "reply", name: "Reply", execute: ({ input }) => ({ text: input.prompt ?? "" }) })],
  async seed(engine) {
    if ((await engine.listDatasets()).length > 0) return;
    // A scorer spec with the file name as its id runs that file.
    for (const id of Object.keys(scorers)) {
      await engine.saveScorer({
        id, name: id, kind: "custom", weight: 1, threshold: 0.7, hardFail: false, enabled: true, config: {},
      });
    }
    for (const { key, targetId, cases, ...input } of datasets) {
      const dataset = await engine.createDataset({ ...input, metadata: { key, targetId } });
      await engine.upsertCases(dataset.id, cases);
    }
  },
});

export const api = createPelenServer<User>({ authorize: verifySession, eval: evalFeature({ workspaces }) });
```

Render `<EvalLab>` as shown in [Eval](eval.md#client-stats-and-evallab). The rules for scorer files are in [Scorer and dataset files](eval.md#scorer-and-dataset-files), and for users and teams in [Separate data per user](eval.md#separate-data-per-user).

## Themes in React or plain HTML

You do not need SolidJS to use `@pelen/kit/themes` (zero dependencies):

```tsx no-check: React example; docs type-check compiles tsx against Solid JSX without React types
import "@pelen/kit/themes/themes.css";
import { useEffect } from "react";
import { initTheme, setTheme, THEMES } from "@pelen/kit/themes";

export function ThemePicker() {
  useEffect(() => initTheme(), []);

  return (
    <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
      {THEMES.map((theme) => (
        <button key={theme.id} type="button" onClick={() => setTheme(theme.id)}>
          {theme.label}
        </button>
      ))}
    </div>
  );
}
```

For Python, Rails, or static HTML sites, download standalone `pelen-themes.css` from any GitHub Release and set `data-theme="matte-black"` on `<html>`.

For framework-free streaming chat, pair `sseTransport` and `reduceChat` from `@pelen/kit/chat` (see [Chat](chat.md)).

## Next steps

- Read the full [AI router](ai.md), [Chat](chat.md), and [Server](server.md) guides.
- Learn how to test every fallback and chat turn offline with the [Testing kit](testing.md).
