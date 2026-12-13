---
name: pelen-ui
description: Use when building SolidJS interfaces, AppShell layouts, 68 built-in icons, rich chat/media/voice panels, CodeBlock, DataTable, SequenceCard, hardware telemetry cards, or AI settings screens with @pelen/kit/ui.
---

# @pelen/kit/ui

`@pelen/kit/ui` is an accessible SolidJS 1.9 + `@kobalte/core` + Tailwind v4 UI kit providing 64+ components: core primitives, 68 geometric icons (`ICON_CATALOG`), `<AppShell>`, rich chat (`<ChatLauncher>`, `<ChatSidebar>`, `<ChatPanel>`, `<ChatComposer>`, `<ChatActivityIndicator>`, `createVoiceRecorder`), media & code (`<CodeBlock>`, `<AudioPlayer>`, `<VideoPlayer>`, `<ImageViewer>`, `<MediaCard>`, `<AssetGrid>`), data & comparison (`<DataTable>`, `<SequenceCard>`, `<MetricCard>`, `<ProgressBar>`, `<BarChart>`, `<DiffView>`, `<CompareBar>`), hardware telemetry cards (`createSystemTelemetry`, `<SystemStatusStrip>`, `<CpuCard>`, `<GpuCard>`, `<RamCard>`, `<DiskCard>`), `<AiSettingsPanel>`, and the `<EvalLab>` evaluation workspace (`createEvalLab`).

## When to use

Use this skill when composing SolidJS pages with `@pelen/kit/ui`, wiring `createPelenChat` to `sseTransport`, `trpcChatTransport`, or `scriptedTransport`, embedding the floating assistant drawer with voice recording and inline media, displaying syntax-highlighted code, KPI metrics, bar charts, diffs, video players, step sequences, live hardware telemetry from `@pelen/kit/system`, or the full `<EvalLab>` workspace from `@pelen/kit/eval`.

API reference: `https://pelen.dev/docs/api/ui.md`.

## Install

```bash
npm install @pelen/kit solid-js @kobalte/core clsx tailwind-merge class-variance-authority
# or: bun add @pelen/kit solid-js @kobalte/core clsx tailwind-merge class-variance-authority
```

Import the Tailwind v4 bridges in your app CSS:

```css
@import "tailwindcss";
@import "@pelen/kit/themes/tailwind.css";
@import "@pelen/kit/ui/tailwind.css";
```

## Core API

### Core UI Primitives & 68 Icons

- Actions & status: `Button`, `IconButton` (requires `label`, rendered as `aria-label`), `Badge`, `Alert`, `EmptyState`, `Skeleton`, `Spinner`, `Separator`, `Kbd`, `ProgressBar` (single-value via `@kobalte/core/progress` or stacked multi-segment breakdown), `Toast` (`Toaster` + `toast`).
- Forms: `Input`, `Textarea`, `Label`, `Field`, `Select`, `Switch`, `Checkbox`.
- Surfaces & overlays: `Card` (`CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`), `Tabs` (`TabsList`, `TabsTrigger`, `TabsContent`), `Table` (`TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell`, `TableCaption`), `Dialog`, `Sheet`, `Popover`, `DropdownMenu` (including checkbox/radio/group items), `Tooltip`.
- Icons (`68` built-in geometric SolidJS icons): import named icons (`IconCpu`, `IconSparkles`, `IconMic`, etc.), inspect `ICON_CATALOG` (name, category, tags, component), or author custom icons with `createIcon`.

### Shell, Rich Chat, Media, Data, Sequence, Telemetry & Evaluation Lab

- Shell & theme: `AppShell`, `SidebarNav`, `MobileTopbar`, `PageHeader`, `ThemeSwitcher`, `createTheme`, `cn`.
- Chat & voice: `createPelenChat`, `ChatLauncher`, `ChatSidebar`, `ChatPanel`, `ChatComposer`, `ChatActivityIndicator`, `createVoiceRecorder`, `ChatThread`, `ChatMessage`, `ChatSessionList`, `AttachmentStrip`, `ToolCallPill`, `Markdown` (`safeHref`).
- Code & media: `CodeBlock` (uses `tokenizeCode` + `--syn-*` tokens + copy button), `AudioPlayer` (playback controls + waveform + seek), `VideoPlayer` (HTML5 video player with `safeArtifactUrl` sanitization, playback rate, scrub bar, and ±1 frame stepping), `ImageViewer` (zoom/pan lightbox), `MediaCard`, `AssetGrid`.
- Data, metrics & comparison: `DataTable` (sortable, searchable, density toggle, sticky header, mobile card stack), `SequenceCard` (vertical/horizontal step timeline from `SequenceSnapshot`), `MetricCard` (KPI headline with semantic delta badge, subtitle, and inline `Sparkline`), `BarChart` (horizontal/vertical SVG chart with grouped series and dashed threshold line), `DiffView` (unified/split line diff for text or pretty-printed JSON), `CompareBar` (centered diverging delta bar).
- Hardware telemetry (`@pelen/kit/system` + `@pelen/kit/ui`): `createSystemTelemetry` (wraps `sseSystemTelemetryClient` or `trpcSystemTelemetryClient`), `SystemStatusStrip` (`"compact"` | `"bar"`), `HardwareCard`, `Sparkline`, `CpuCard`, `GpuCard`, `RamCard`, `DiskCard`.
- AI Settings: `AiSettingsPanel` (accepts `endpoint`, `client` / `AiSettingsClient`, or static `snapshot`), `ModelPicker`, `ProviderStatusList`, `createAiSettings`.
- Evaluation Lab (`@pelen/kit/eval` + `@pelen/kit/ui`): `createEvalLab` (reactive controller wrapping `EvalClient` from `createEvalClient` or `trpcEvalClient`) and `EvalLab` (5-tab workspace: Overview, Datasets, Scorers, Runs, Compare, plus optional embedded Eval Copilot sidebar via `copilotTransport`).

### Pelen API Context

Wrap the workspace in `<PelenApiProvider apiBase="/api">` and create controllers in a child component. They capture the API Base once. `usePelenApi()` reads the nearest provider or returns `undefined`. `pelenEndpoints(usePelenApi()?.apiBase)` gives the chat, sessions, AI settings, system snapshot and stream URLs and the eval root.

Explicit transport, client, endpoint and `apiBase` options win over the provider. Without a target, `createPelenChat()` and `createAiSettings()` default to `/api`, while `createSystemTelemetry` and `AiSettingsPanel` stay idle. Under `PelenApiProvider`, controlled `AiSettingsPanel` mode needs a defined `snapshot`. Wait for data before rendering to avoid an automatic fetch.

### Full Composition Example

```tsx
import { createSignal } from "solid-js";
import {
  AiSettingsPanel,
  AppShell,
  ChatLauncher,
  ChatPanel,
  ChatSidebar,
  CodeBlock,
  CpuCard,
  DataTable,
  ICON_CATALOG,
  PelenApiProvider,
  SequenceCard,
  SystemStatusStrip,
  Toaster,
  createPelenChat,
  createSystemTelemetry,
  createVoiceRecorder,
} from "@pelen/kit/ui";

export function WorkspaceApp() {
  return <PelenApiProvider apiBase="/api"><Workspace /></PelenApiProvider>;
}

function Workspace() {
  const [chatOpen, setChatOpen] = createSignal(false);
  const chat = createPelenChat();
  const voice = createVoiceRecorder({ onAudio: (blob) => console.log("audio", blob.size) });
  const telemetry = createSystemTelemetry();

  return (
    <>
      <AppShell
        brand={<span class="font-semibold">My App ({ICON_CATALOG.length} icons)</span>}
        nav={[
          { label: "Dashboard", href: "/" },
          { label: "AI Settings", href: "/settings/ai" },
        ]}
        currentPath="/"
      >
        <SystemStatusStrip telemetry={telemetry} variant="bar" />
        <CpuCard telemetry={telemetry} />
        <CodeBlock code="const ok = true;" language="ts" filename="app.ts" />
        <DataTable
          rows={[{ id: "1", name: "gallery", group: "editorial" }]}
          getRowId={(r) => r.id}
          columns={[
            { key: "name", header: "Theme", accessor: (r) => r.name, sortable: true },
            { key: "group", header: "Group", accessor: (r) => r.group },
          ]}
          searchable
        />
        <SequenceCard
          snapshot={{
            title: "Pipeline",
            status: "running",
            steps: [
              { id: "plan", label: "Plan", tone: "ok" },
              { id: "build", label: "Build", tone: "running" },
            ],
          }}
        />
        <AiSettingsPanel />
      </AppShell>

      <ChatLauncher open={chatOpen()} onOpen={() => setChatOpen(true)} />
      <ChatSidebar open={chatOpen()} onClose={() => setChatOpen(false)} title="Assistant" expandHref="/chat">
        <ChatPanel
          chat={chat}
          variant="drawer"
          composer={{
            voice: {
              state: voice.state(),
              elapsedMs: voice.elapsedMs(),
              levels: voice.levels(),
              onToggle: () => void voice.toggle(),
              onCancel: () => voice.cancel(),
            },
            placeholder: "Ask anything...",
          }}
        />
      </ChatSidebar>
      <Toaster />
    </>
  );
}
```

### Chat Renderer Registry

`ChatSidebar`, `ChatPanel`, `ChatThread`, and `ChatMessage` accept `ChatRendererProps`.

| Prop | Purpose |
| --- | --- |
| `renderers` | Renders `CustomPart` values by their namespaced kind, such as `demo.job`. |
| `toolRenderers` | Renders inline tool parts by tool name. |
| `renderMedia` | Renders sanitized image groups or single video and audio segments. Return `null` or `undefined` to use the built-in media view. |
| `onAction` | Handles application actions with the originating session and message IDs. |

`ChatSidebar` shares options via context; descendants override by own key (including explicit `undefined`). Read `part.data` reactively so same-ID updates preserve the mounted card. `<ErrorBoundary>` isolates renderer throws: unknown/failed custom cards show “Unsupported chat card,” and failed tool/media renderers fall back to built-in views.

`ctx.send(text)` returns `false` on blank input, while streaming, or without a handler; `ctx.act({ name, data })` returns `false` without `onAction`. Both propagate rejections.

```tsx
import type { CustomPart } from "@pelen/kit/chat";
import { ChatPanel, ChatSidebar, type ChatRendererMap, type PelenChat } from "@pelen/kit/ui";

const cards: ChatRendererMap<CustomPart> = {
  "demo.job": (part, ctx) => {
    const percent = () => {
      const data = part.data;
      return data && typeof data === "object" && "pct" in data && typeof data.pct === "number"
        ? data.pct
        : 0;
    };
    return (
      <>
        <progress aria-label="Job progress" max={100} value={percent()} />
        <button type="button" onClick={() => void ctx.act({ name: "check-job", data: part.id }).catch(console.error)}>
          Check status
        </button>
      </>
    );
  },
};

export function JobChatDrawer(props: { chat: PelenChat; open: boolean; onClose: () => void }) {
  return (
    <ChatSidebar
      open={props.open}
      onClose={props.onClose}
      renderers={cards}
      onAction={async ({ name, data }) => {
        if (name === "check-job" && typeof data === "string") {
          await props.chat.send(`Check the status of job ${data}`);
        }
      }}
    >
      <ChatPanel chat={props.chat} variant="drawer" />
    </ChatSidebar>
  );
}
```

## Composition rules

- Pass `variant="drawer"` to `<ChatPanel>` inside `<ChatSidebar>`, `variant="page"` for full-page `/chat` routes, and `variant="panel"` for embedded cards.
- Hide `<ChatLauncher hidden={isFullChatRoute()} ... />` on dedicated full-page chat routes.
- Pass your router's link component via `link` (`ShellLink`) on `<AppShell>` and `<ChatSidebar>` for client-side navigation.
- Mount `<Toaster />` once near the root when calling `toast(...)`.
- Adapt `createVoiceRecorder()` into a `ComposerVoice` object (`{ state: voice.state(), elapsedMs: voice.elapsedMs(), levels: voice.levels(), onToggle: () => void voice.toggle(), onCancel: () => voice.cancel() }`) for `<ChatComposer>` / `<ChatPanel>`'s `composer.voice` prop.
- Share one `createSystemTelemetry(...)` controller across `<SystemStatusStrip>`, `<CpuCard>`, `<GpuCard>`, `<RamCard>`, and `<DiskCard>` so the page holds a single SSE/tRPC stream.

## Anti-patterns

- Calling `createPelenChat(...)`, `createVoiceRecorder(...)`, or `createSystemTelemetry(...)` inline inside JSX instead of once in the component body.
- Importing `@pelen/kit/ui` on the server or in React projects without SolidJS optional `peerDependencies`.
- Hardcoding colors in custom classes instead of using `cn(...)` with `@pelen/kit/themes` Semantic Tokens (`bg-card`, `text-foreground`, `border-border`) and `--syn-*` syntax tokens.
- Passing unsanitized HTML or unvalidated media URLs when `<Markdown>` (`safeHref`) and `safeMediaUrl` already sanitize them.
