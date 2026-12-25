---
name: pelen-ui
description: Use when building SolidJS interfaces, AppShell layouts, 68 built-in icons, rich chat/media/voice panels, CodeBlock, DataTable, SequenceCard, hardware telemetry cards, or AI settings screens with @pelen/kit/ui.
---

# @pelen/kit/ui

`@pelen/kit/ui` is an accessible SolidJS 1.9 + `@kobalte/core` + Tailwind v4 UI kit providing 64+ components: core primitives, 68 geometric icons (`ICON_CATALOG`), `<AppShell>`, rich chat (`<ChatLauncher>`, `<ChatSidebar>`, `<ChatPanel>`, `<ChatComposer>`, `<ChatActivityIndicator>`, `createVoiceRecorder`), media & code (`<CodeBlock>`, `<AudioPlayer>`, `<VideoPlayer>`, `<ImageViewer>`, `<MediaCard>`, `<AssetGrid>`), data & comparison (`<DataTable>`, `<SequenceCard>`, `<MetricCard>`, `<ProgressBar>`, `<BarChart>`, `<DiffView>`, `<CompareBar>`), hardware telemetry cards (`createSystemTelemetry`, `<SystemStatusStrip>`, `<CpuCard>`, `<GpuCard>`, `<RamCard>`, `<DiskCard>`), `<AiSettingsPanel>`, and the `<EvalLab>` evaluation workspace (`createEvalLab`).

## When to use

Use when composing SolidJS pages with `@pelen/kit/ui`, wiring `createPelenChat` (and `uploads`) to `sseTransport`/`trpcChatTransport`/`scriptedTransport`, embedding `<ChatSidebar>` with voice/media, displaying code/KPI/diff/video/sequence/telemetry cards, or mounting `<EvalLab>`. API reference: `https://pelen.dev/docs/api/ui.md`.

## Install

```bash
npm install @pelen/kit solid-js @kobalte/core clsx tailwind-merge class-variance-authority
```

Import Tailwind v4 bridges in your app CSS:

```css
@import "tailwindcss";
@import "@pelen/kit/themes/tailwind.css";
@import "@pelen/kit/ui/tailwind.css";
```

## Core API

### Core UI Primitives & 68 Icons

- Actions & status: `Button`, `IconButton` (requires `label`), `Badge`, `Alert`, `EmptyState`, `Skeleton`, `Spinner`, `Separator`, `Kbd`, `ProgressBar` (single-value or stacked segments), `Toast` (`Toaster` + `toast`).
- Forms: `Input`, `Textarea`, `Label`, `Field`, `Select` (`open`, `size`, `variant="pill"`, `formatUnknownValue`), `LanguagePicker` (`DEFAULT_LANGUAGES`), `Switch`, `Checkbox` (`hideLabel`, `labelClass`, or `aria-label` without a label).
- Touch targets: `Input`, `Button`, `IconButton`, `Select`, `Checkbox`, `Switch`, and `TabsTrigger` are at least 44px below `md`. Pass `touchTarget="compact"` only in dense rows (`IconButton size="xs"` is compact by default).
- Surfaces & overlays: `Card` (`CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`), `Tabs` (`TabsList`, `TabsTrigger`, `TabsContent`), `Collapsible` (`CollapsibleTrigger`, `CollapsibleContent`), `Table` (`TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell`, `TableCaption`), `Dialog` (`DialogClose`) and `Sheet` (`SheetClose`) with `initialFocus`, `dismissible`, and `hideCloseButton` on their content, `Popover`, `DropdownMenu`, `Tooltip`.
- Icons (68 geometric SolidJS icons): `IconCpu`, `IconSparkles`, `IconMic`, etc., `ICON_CATALOG`, and `createIcon`.

### Shell, Rich Chat, Media, Data, Telemetry, Usage & Eval Lab

- Shell & theme: `AppShell`, `SidebarNav` (collapsible sections and nested `children` submenus), `MobileTopbar`, `PageHeader`, `ThemeSwitcher`, `createTheme`, `cn`.
- Chat & voice: `createPelenChat` (`uploads: true | ChatUploadOptions` -> `chat.uploads`), `ChatLauncher`, `ChatSidebar`, `ChatPanel` (auto-binds `chat.uploads`), `ChatComposer` (`onRetryAttachment`), `ChatActivityIndicator`, `createVoiceRecorder`, `ChatThread`, `ChatMessage`, `ChatSessionList` (`onDelete`, `onBulkDelete`, `confirmDelete`, `formatDate`), `AttachmentStrip` (`onRetry`, `progress`, `error`, `retryable`), `ToolCallPill`, `Markdown` (`safeHref`). Pass `showUsage` on `ChatSidebar`, `ChatPanel`, `ChatThread`, or `ChatMessage` (default `false`) for opt-in `CostBadge` pills and a session usage summary.
- Code & media: `CodeBlock` (`tokenizeCode` + `--syn-*`), `AudioPlayer` (`onError`), `VideoPlayer` (`safeArtifactUrl`, ±1 frame stepping, `onError`), `ImageViewer`, `MediaCard`, `AssetGrid`.
- Data & comparison: `DataTable`, `SequenceCard`, `MetricCard`, `BarChart`, `DiffView`, `CompareBar`.
- Telemetry (`@pelen/kit/system`): `createSystemTelemetry`, `SystemStatusStrip`, `HardwareCard`, `Sparkline`, `CpuCard`, `GpuCard`, `RamCard`, `DiskCard`.
- AI Settings & Usage Cost: `AiSettingsPanel` (`endpoint`, `client`, or controlled `snapshot` + `ladderClient`/`onLadderSaved` + `modelsClient`/`onModelsSaved`), `FallbackLadderEditor`, `ModelPicker`, `ModelManager`, `ProviderStatusList`, `createAiSettings` (`ladder`, `models`, `applySnapshot`), `UsageCostPanel` (`24h`/`7d`/`30d`/`all` ranges, KPIs, Budget Policy bars, provider/model/scope breakdowns), `CostBadge` (estimated USD + compact tokens, `costIncomplete` disclosure), `createUsageCost`, `formatCostUsd`, `formatTokenCount`. Target precedence for `UsageCostPanel`/`createUsageCost`: `controller` > `client` > `endpoint` > `apiBase` > `PelenApiProvider` > `"/api/ai/usage"`.
- Eval Lab (`@pelen/kit/eval`): `createEvalLab`, `EvalLab` (Overview, Datasets, Scorers, Runs, Compare, optional `copilotTransport`). Overview, Run Workspace, Case Inspector, and Compare show target, scorer/judge, and combined spend (`costUsd`, `scorerUsage`, `combinedUsage`, `costIncomplete`).

### Pelen API Context

Wrap in `<PelenApiProvider apiBase="/api">` and create controllers in descendants (captured once). `usePelenApi()` returns the nearest context or `undefined`; `pelenEndpoints(usePelenApi()?.apiBase)` builds chat, attachments, sessions, AI settings, usage, system, and eval URLs. Explicit transport/client/endpoint/`apiBase` options win. Without a target, `createPelenChat()`, `createAiSettings()`, and `createUsageCost()` default to `/api`; `createSystemTelemetry` and `AiSettingsPanel` stay idle (controlled `AiSettingsPanel` under a provider requires a defined `snapshot`).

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
  const chat = createPelenChat({ uploads: true });
  const voice = createVoiceRecorder({ onAudio: (blob) => console.log("audio", blob.size) });
  const telemetry = createSystemTelemetry();
  return (
    <>
      <AppShell brand={<span class="font-semibold">App ({ICON_CATALOG.length})</span>} nav={[{ label: "Home", href: "/" }]} currentPath="/">
        <SystemStatusStrip telemetry={telemetry} variant="bar" />
        <CpuCard telemetry={telemetry} />
        <CodeBlock code="const ok = true;" language="ts" filename="app.ts" />
        <DataTable rows={[{ id: "1", name: "gallery" }]} getRowId={(r) => r.id} columns={[{ key: "name", header: "Theme", accessor: (r) => r.name, sortable: true }]} />
        <SequenceCard snapshot={{ title: "Pipeline", status: "running", steps: [{ id: "build", label: "Build", tone: "running" }] }} />
        <AiSettingsPanel />
      </AppShell>
      <ChatLauncher open={chatOpen()} onOpen={() => setChatOpen(true)} />
      <ChatSidebar open={chatOpen()} onClose={() => setChatOpen(false)} title="Assistant" expandHref="/chat">
        <ChatPanel
          chat={chat}
          variant="drawer"
          composer={{
            voice: { state: voice.state(), elapsedMs: voice.elapsedMs(), levels: voice.levels(), onToggle: () => void voice.toggle(), onCancel: () => voice.cancel() },
            placeholder: "Ask anything...",
          }}
        />
      </ChatSidebar>
      <Toaster />
    </>
  );
}
```

### Managed Chat Uploads & Media Fallbacks

Pass `uploads: true` or `ChatUploadOptions` (`url`, `apiBase`, `concurrency`, `maxFileBytes`, `maxAttachmentsPerMessage`, `maxMessageBytes`, `allowedMimeTypes`, `upload`, `remove`) to `createPelenChat(...)` to expose `chat.uploads` (`attachments`, `canSend`, `accept`, `add`, `remove`, `retry`, `clear`, `readyRefs`):

- `<ChatPanel chat={chat} />` auto-binds `chat.uploads` to `<ChatComposer>` and `<AttachmentStrip>` when external attachment props are omitted.
- `ComposerAttachment` tracks `ref?: ChatAttachmentRef`, fractional `progress`, client-safe `error`, and `retryable`. `<ChatComposer>` blocks sending while any attachment is `queued`/`uploading`/`error` while keeping typing, remove, and retry (`onRetryAttachment` / `AttachmentStrip` `onRetry`) interactive. Removing aborts in-flight uploads and deletes unsent ready assets best-effort.
- `<ChatMessage>` renders user images (`<ImageViewer>` lightbox), `<AudioPlayer>`, and `<VideoPlayer>` from canonical URLs and falls back on `onError` to an accessible `"Attachment unavailable"` chip without breaking remaining lightbox images.

### Chat Renderer Registry

`ChatSidebar`, `ChatPanel`, `ChatThread`, and `ChatMessage` accept `ChatRendererProps`: `renderers` (by `CustomPart` kind), `toolRenderers` (by tool name), `renderMedia` (return `null`/`undefined` for built-in media), and `onAction`. `ChatSidebar` shares options via context; descendants override by own key. Read `part.data` reactively so same-ID updates preserve the mounted card. `<ErrorBoundary>` isolates throws ("Unsupported chat card" / built-in fallback). `ctx.send(text)` and `ctx.act({ name, data })` return `false` when unavailable.

```tsx
import type { CustomPart } from "@pelen/kit/chat";
import { ChatPanel, ChatSidebar, type ChatRendererMap, type PelenChat } from "@pelen/kit/ui";

const cards: ChatRendererMap<CustomPart> = {
  "demo.job": (part, ctx) => {
    const pct = () => (part.data && typeof part.data === "object" && "pct" in part.data && typeof part.data.pct === "number" ? part.data.pct : 0);
    return (
      <>
        <progress aria-label="Job progress" max={100} value={pct()} />
        <button type="button" onClick={() => void ctx.act({ name: "check-job", data: part.id }).catch(console.error)}>Check status</button>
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
        if (name === "check-job" && typeof data === "string") await props.chat.send(`Check job ${data}`);
      }}
    >
      <ChatPanel chat={props.chat} variant="drawer" />
    </ChatSidebar>
  );
}
```

## Composition rules

- Pass `variant="drawer"` to `<ChatPanel>` inside `<ChatSidebar>`, `"page"` on `/chat` routes, and `"panel"` for cards.
- Hide `<ChatLauncher hidden={isFullChatRoute()} ... />` on full-page chat routes.
- Pass your router's link via `link` (`ShellLink`) on `<AppShell>` and `<ChatSidebar>`.
- Mount `<Toaster />` once near the root when calling `toast(...)`.
- Adapt `createVoiceRecorder()` into `ComposerVoice` for `<ChatComposer>` / `<ChatPanel>`'s `composer.voice` prop (`state`, `elapsedMs`, `levels`, `onToggle`, `onCancel`).
- Share one `createSystemTelemetry(...)` controller across telemetry cards so the page holds one stream.

## Anti-patterns

- Calling `createPelenChat(...)`, `createVoiceRecorder(...)`, or `createSystemTelemetry(...)` inline inside JSX instead of once in the component body.
- Importing `@pelen/kit/ui` on the server or in React projects without SolidJS optional `peerDependencies`.
- Hardcoding colors in custom classes instead of using `cn(...)` with `@pelen/kit/themes` Semantic Tokens (`bg-card`, `text-foreground`, `border-border`) and `--syn-*` syntax tokens.
- Passing unsanitized HTML or unvalidated media URLs when `<Markdown>` (`safeHref`) and `safeMediaUrl` already sanitize them.
