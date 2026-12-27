---
name: pelen-ui
description: Use when building SolidJS interfaces, AppShell layouts, 68 built-in icons, rich chat/media/voice panels, CodeBlock, DataTable, SequenceCard, hardware telemetry cards, or AI settings screens with @pelen/kit/ui.
---

# @pelen/kit/ui

`@pelen/kit/ui`: SolidJS 1.9 + `@kobalte/core` + Tailwind v4 UI kit (65+ components): primitives, 68 icons (`ICON_CATALOG`), `<AppShell>`, chat/voice, media/code, data, telemetry, `<AiSettingsPanel>`, and `<EvalLab>`.

## When to use

For SolidJS pages, `createPelenChat`, `<ChatSidebar>` voice/media, code/data/telemetry cards, `<AiSettingsPanel>`, `<VoiceSettingsCard>`, or `<EvalLab>`. API: `https://pelen.dev/docs/api/ui.md`.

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

- Actions & status: `Button`, `IconButton` (requires `label`), `Badge`, `Alert`, `EmptyState`, `Skeleton`, `Spinner` (`label=""` hides `sr-only`), `Divider`, `Kbd`, `ProgressBar` (`valuePosition="header" | "center"`, `valueFormat="percent" | "fraction"`, `size="sm" | "md" | "lg"`), `Toast` (`Toaster` + `toast`).
- Forms: `Input`, `Textarea`, `Label`, `Field`, `Select` (`open`, `size`, `variant="pill"`, `formatUnknownValue`), `Combobox`, `LanguagePicker` (`DEFAULT_LANGUAGES`), `Switch`, `Checkbox` (`hideLabel`, `labelClass`, or `aria-label`), `RadioGroup` (`RadioGroupItem`, `RadioInput`), `Slider` (`RangeInput`), `ColorInput`, `FileInput`, `FileDropzone`.
- Touch targets: `Input`, `Button`, `IconButton`, `Select`, `Checkbox`, `Switch`, `TabsTrigger` are >=44px below `md`; use `touchTarget="compact"` in dense rows (`IconButton size="xs"` defaults compact).
- Surfaces & overlays: `Card` (`CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`), `Tabs` (`TabsList`, `TabsTrigger`, `TabsContent`), `Collapsible` (`CollapsibleTrigger`, `CollapsibleContent`), `ScrollArea` (`ScrollBar`), `Table` (`TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell`, `TableCaption`), `Dialog` (`DialogClose`) and `Sheet` (`SheetClose`) with `initialFocus`, `dismissible`, `hideCloseButton`, `Popover`, `DropdownMenu`, `Tooltip`.
- Icons (68 geometric SolidJS icons): `IconCpu`, `IconSparkles`, `IconMic`, etc., `ICON_CATALOG`, `createIcon`.

### Shell, Rich Chat, Media, Data, Telemetry, Usage & Eval Lab

- Layout, shell & theme: `HStack`, `VStack`, `Grid`, `Divider`, `AppShell` (`layout="sidebar" | "header"`, `collapsible`, `collapsed`, `defaultCollapsed`, `onCollapsedChange`, `collapsedBrand`, `collapsedFooter`, `mobileNav="drawer" | "bottom-bar"`, `mobileNavItems`, `navVariant`, `statusStrip`, `headerActions`, `fillViewport`, `--pelen-chat-inset`), `AppHeader`, `TopNav` (`"pills" | "tabs"`), `SidebarNav` (sections, `children`, `collapsed`), `MobileTopbar` (`hideMenu`), `MobileBottomNav` (`shortLabel`, `--pelen-bottom-nav-inset`), `PageHeader` (`variant="default" | "flush"`), `ThemeSwitcher`, `createTheme`, `cn`.
- Chat & voice: `createPelenChat`, `ChatLauncher` (`draggable`, `position`, `storageKey`, `bottomOffset`), `ChatSidebar` (`mode="overlay" | "push"`, `--pelen-chat-inset`, `onWidthChange`, `publishInset`), `ChatPanel` (auto-binds `chat.uploads`), `ChatComposer` (floating audio-waves card, `onRetryAttachment`), `ChatActivityIndicator`, `createVoiceRecorder`, `createVoiceController` (auto-wires `transcribeChatAudio` via `PelenApiProvider`, `createBrowserSpeechRecognizer`, `createLocalWebGpuEngine`, `LOCAL_VOICE_MODELS`), `VoiceSettingsCard` (3-mode Browser / Provider API / Local WebGPU), `ChatThread`, `ChatMessage`, `ChatSessionList` (`onRename`, `sessionActions`, `onDelete`, `onBulkDelete`, `confirmDelete`), `AttachmentStrip` (`onRetry`), `ToolCallPill`, `Markdown` (`safeHref`, `stripThinking`, `headingOffset`). Pass `showUsage` for `CostBadge` pills.
- Code & media: `CodeBlock` (`tokenizeCode` + `--syn-*`), `AudioPlayer` (`layout="default" | "minimal"`, animated playback waveform, `onError`), `VideoPlayer` (`safeArtifactUrl` + validated `blob:`, `maxHeight`, `autoplay` never mutes, `ref`, `onLoadedMetadata`, floating controls, portaled settings popover, `onError`), `ImageViewer` (1x/2x zoom, filmstrip, error fallback), `MediaCard` (inline video/audio playback with animated waveform, `MediaCardSection`, `footer`, `onImageError`, dropdown-safe slots), `AssetGrid` (`renderActions`, `renderSections`, `renderBody`, `renderFooter`, `onImageError`; keyed by `item.id`; live read-only item).
- Data & comparison: `DataTable`, `SequenceCard`, `MetricCard`, `BarChart` (`barWidth`), `DiffView`, `CompareBar`.
- Telemetry (`@pelen/kit/system`): `createSystemTelemetry`, `SystemStatusStrip`, `HardwareCard`, `Sparkline`, `CpuCard`, `GpuCard`, `RamCard`, `DiskCard`.
- AI Settings & Usage: `AiSettingsPanel` (`endpoint`, `client`, or `snapshot` + `ladderClient`/`modelsClient`/`voiceClient`/`voiceController`; `sections` toggles cards including `voice`), `VoiceSettingsCard`, `FallbackLadderEditor`, `ModelPicker`, `ModelManager`, `ProviderStatusList`, `createAiSettings` (`ladder`, `models`, `voice`), `UsageCostPanel` (`24h`/`7d`/`30d`/`all`, budgets, breakdowns), `CostBadge`, `createUsageCost`, `formatCostUsd`, `formatTokenCount`. Target order: `controller` > `client` > `endpoint` > `apiBase` > `PelenApiProvider` > `"/api/ai/usage"`.
- Eval Lab (`@pelen/kit/eval`): `createEvalLab`, `EvalLab` (Overview, Datasets, Scorers, Runs, Compare, `copilotTransport`, target/scorer/combined spend).

### Pelen API & UI Context

Wrap in `<PelenApiProvider apiBase="/api">` before creating controllers (`usePelenApi()`, `pelenEndpoints(apiBase)`). Explicit options win; without a target, `createPelenChat()`, `createAiSettings()`, and `createUsageCost()` default to `/api`, while `createSystemTelemetry`, `createVoiceController`, and `AiSettingsPanel` stay idle.

Wrap in `<PelenUiProvider locale={locale()} messages={overrides}>` for live UI localization (`"en"`/`"de"` built in via `PELEN_UI_MESSAGES_EN`/`PELEN_UI_MESSAGES_DE`, `usePelenUi()`, `getPelenUiMessages(locale)`). Defaults to English.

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

Pass `uploads: true` or `ChatUploadOptions` (`url`, `apiBase`, `concurrency`, `maxFileBytes`, `maxAttachmentsPerMessage`, `maxMessageBytes`, `allowedMimeTypes`, `upload`, `remove`) to `createPelenChat(...)` for `chat.uploads` (`attachments`, `canSend`, `accept`, `add`, `remove`, `retry`, `clear`, `readyRefs`):

- `<ChatPanel chat={chat} />` auto-binds `chat.uploads` to `<ChatComposer>` and `<AttachmentStrip>` unless external attachment props are passed.
- `ComposerAttachment` tracks `ref?: ChatAttachmentRef`, `progress`, `error`, and `retryable`. `<ChatComposer>` blocks send while `queued`/`uploading`/`error` while keeping typing, remove, and retry (`onRetryAttachment` / `AttachmentStrip` `onRetry`) interactive; removing aborts uploads and deletes unsent ready assets.
- `<ChatMessage>` renders user images (`<ImageViewer>` lightbox), `<AudioPlayer>`, and `<VideoPlayer>` from canonical URLs, falling back on `onError` to an accessible `"Attachment unavailable"` chip without breaking remaining lightbox images.

### Chat Renderer Registry

`ChatSidebar`, `ChatPanel`, `ChatThread`, and `ChatMessage` accept `ChatRendererProps`: `renderers` (`CustomPart` kind), `toolRenderers` (tool name), `renderMedia` (return `null`/`undefined` for built-in), and `onAction`. `ChatSidebar` provides context; descendants override by key. Read `part.data` reactively to preserve mounted cards on same-ID updates. `<ErrorBoundary>` isolates throws ("Unsupported chat card" / built-in fallback). `ctx.send(text)` and `ctx.act({ name, data })` return `false` when unavailable.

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

- Pass `variant="drawer"` inside `<ChatSidebar>`, `"page"` on `/chat`, `"panel"` for cards.
- Use `<ChatSidebar mode="push">` with `<AppShell>` (`md+`) or standalone views (`--pelen-chat-inset`).
- Hide `<ChatLauncher hidden={isFullChatRoute()} />` on `/chat`.
- Pass router links via `link` (`ShellLink`) on `<AppShell>` and `<ChatSidebar>`.
- Mount `<Toaster />` once near the root; share one `createSystemTelemetry(...)` across cards.
- Use `createVoiceController()` (or `createVoiceRecorder()`) to provide `ComposerVoice` for `composer.voice`.

## Anti-patterns

- Calling `createPelenChat`, `createVoiceRecorder`, `createVoiceController`, or `createSystemTelemetry` inline in JSX.
- Importing `@pelen/kit/ui` on the server or in React apps without SolidJS peers.
- Hardcoding colors instead of `cn(...)` with `@pelen/kit/themes` Semantic Tokens (`bg-card`, `text-foreground`) and `--syn-*`.
- Passing unsanitized URLs instead of `<Markdown>` (`safeHref`) and `safeMediaUrl`.
