# Components

`@pelen/kit/ui` ships 80+ accessible SolidJS components built on `@kobalte/core` and Tailwind v4. Every component styles against `@pelen/kit/themes` Semantic Tokens so all 20 built-in themes work automatically.

## Install

Install the optional SolidJS and styling peers:

```bash
npm install @pelen/kit solid-js @kobalte/core clsx tailwind-merge class-variance-authority
```

Import the theme and UI Tailwind v4 layers in your app stylesheet:

```css
@import "tailwindcss";
@source "./";
@import "@pelen/kit/themes/tailwind.css";
@import "@pelen/kit/ui/tailwind.css";
```

Import components, controllers, and icons from a single specifier:

```tsx
import { AppShell, Button, Card, ChatPanel } from "@pelen/kit/ui";
```

## Categories

Use the searchable catalog on `/components` to inspect live previews across all 20 themes, copyable usage snippets, and TypeScript props tables.

| Category | Highlights |
| --- | --- |
| **Primitives** | `Button`, `IconButton`, `Badge`, `Card`, `Input`, `Select`, `Combobox`, `Dialog`, `Sheet`, `Tabs`, `DataTable`, `CodeBlock`, `DiffView`, `Toaster` |
| **Media** | `AudioPlayer`, `VideoPlayer`, `ImageViewer`, `MediaCard`, `AssetGrid` |
| **Layout** | `AppShell`, `AppHeader`, `TopNav`, `Sidebar`, `SidebarNav`, `MobileTopbar`, `MobileBottomNav`, `PageHeader`, `ThemeSwitcher`, `HStack`, `VStack`, `Grid`, `Divider` |
| **Chat** | `ChatPanel`, `ChatSidebar`, `ChatLauncher`, `ChatPreferences`, `ChatSettingsProvider`, `VoiceModeSelect`, `BrowserSpeechSettings`, `LocalVoiceModels`, `VadSettings`, `ChatComposer` (with inline mic/stop/spinner and compact flowing waveform pill), `ChatThread`, `ChatMessage`, `Markdown`, `AttachmentStrip`, `createPelenChat`, `createChatSettings`, `useChatSettings`, `createVoiceController` |
| **AI Settings** | `AiSettingsProvider`, `AiSettingsAlert`, `CapabilityLabel`, `ActiveRoute`, `ModelPicker`, `FallbackLadderEditor`, `ProviderStatusList`, `ModelManager`, `UsageAlert`, `UsageRangeSelect`, `UsageSummary`, `UsageBudget`, `UsageBreakdown`, `CostBadge`, `createAiSettings`, `useAiSettings`, `createUsageCost` |
| **System Telemetry** | `SystemStatusStrip`, `SystemMetricCard`, `Sparkline`, `createSystemTelemetry` |
| **Evaluation Lab** | `EvalLab`, `createEvalLab`, plus composable overview, dataset, scorer, run, and compare views |
| **API & Context** | `PelenApiProvider`, `usePelenApi`, `pelenEndpoints`, `PelenUiProvider`, `usePelenUi`, `getPelenUiMessages`, `PELEN_UI_MESSAGES_EN`, `PELEN_UI_MESSAGES_DE` |

Shared utilities exported alongside components: `cn()` (`clsx` + `tailwind-merge`), `createTheme()`, `buttonVariants`, `badgeVariants`, and 70 geometric icons (`ICON_CATALOG`, `IconCopy`, `IconMessage`, `IconCpu`, and more).

## Composition

Combine the shell, a floating chat drawer, and AI settings into a complete workspace:

```tsx
import { createSignal } from "solid-js";
import { sseTransport } from "@pelen/kit/chat";
import { AiSettingsProvider, AppShell, ChatLauncher, ChatPanel, ChatSidebar, FallbackLadderEditor, ModelPicker, Toaster, createPelenChat } from "@pelen/kit/ui";

export function WorkspaceApp() {
  const [open, setOpen] = createSignal(false);
  const chat = createPelenChat({ transport: sseTransport({ url: "/api/chat" }) });

  return (
    <>
      <AppShell brand={<span>My app</span>} currentPath="/" nav={[{ href: "/", label: "Settings" }]}>
        <AiSettingsProvider apiBase="/api">
          <ModelPicker capability="chat" />
          <FallbackLadderEditor capability="chat" />
        </AiSettingsProvider>
      </AppShell>
      <ChatLauncher open={open()} onOpen={() => setOpen(true)} />
      <ChatSidebar open={open()} onClose={() => setOpen(false)} expandHref="/chat" onNewChat={() => chat.reset()}>
        <ChatPanel chat={chat} variant="drawer" suggestions={["Summarize recent activity"]} />
      </ChatSidebar>
      <Toaster />
    </>
  );
}
```

## Shell Navigation & Bottom Insets

`<AppShell>` defaults to `layout="sidebar"` and `mobileNav="drawer"`, and also supports a full-width desktop header (`layout="header"` backed by `<AppHeader>` and `<TopNav>`) and a sticky mobile bottom bar (`mobileNav="bottom-bar"` backed by `<MobileBottomNav>`). Both mobile modes work with either desktop layout:

- **Collapsible icon-only desktop sidebar:** in `layout="sidebar"`, pass `collapsible` (with optional `collapsed`, `defaultCollapsed`, `onCollapsedChange`, `collapsedBrand`, and `collapsedFooter`) so desktop users can smoothly minimize the viewport-anchored left sidebar to a 64px icon rail with right-placed hover/focus tooltips and horizontal dividers between `NavSection` groups.
- **Top-header desktop navigation:** pass `layout="header"`, optional `navVariant="pills" | "tabs"`, `statusStrip` (for a compact `<SystemStatusStrip variant="compact" />`), and `headerActions` (defaults to `<ThemeSwitcher align="end" />`).
- **Mobile bottom navigation:** pass `mobileNav="bottom-bar"` (with optional `mobileNavItems` and `NavItem.shortLabel`) to render `<MobileBottomNav>` with safe-area padding (`env(safe-area-inset-bottom)`).
- **Coordinated bottom insets:** while visible below `md`, `<MobileBottomNav>` publishes `--pelen-bottom-nav-inset` on `document.documentElement`; `<ChatLauncher>` (plus optional `bottomOffset`) and `<Toaster>` bottom placements automatically clear the footer bar.
- **Full-viewport views:** pass `fillViewport` on `<AppShell>` (for example on `/chat`) so full-page `<ChatPanel variant="page" />` fills the exact remaining height between top header and bottom navigation without `calc(100dvh - ...)` hacks. Use `<PageHeader variant="flush" />` for full-width edge-to-edge header bands.

## Chat Sidebar Push Layout

`<ChatSidebar>` supports two desktop (`>= 48rem`, Tailwind `md`) modes via `mode`:

- **`mode="overlay"` (default):** fixed right drawer floating above content with `shadow-xl`.
- **`mode="push"`:** docks alongside page content with a crisp left border (no desktop shadow) and publishes `--pelen-chat-inset` on `document.documentElement` equal to the active clamped width while open on `md+` (`0px` when closed or below `md`, where it falls back to a full-width overlay drawer). While pointer-dragging the resize handle, `data-pelen-chat-resizing="true"` sets `--pelen-chat-transition-duration` to `0ms` so the layout tracks the cursor without lag.
- **Automatic `<AppShell>` and `<Toaster>` coordination:** `<AppShell>` (in both `"sidebar"` and `"header"` desktop layouts, including sticky `<AppHeader>`, status strips, and `<main>`) and right-anchored `<Toaster>` placements automatically clear `--pelen-chat-inset`. The `"sidebar"` layout also publishes `--pelen-sidebar-inset` (its desktop rail width), which `<FloatingVadButton>` clears.
- **Standalone full-screen views:** views outside `<AppShell>` (such as a full-screen reader with its own fixed or sticky header) can consume `--pelen-chat-inset` directly, and read live pixel widths via `onWidthChange` (or opt out of document-root updates with `publishInset={false}` in embedded previews):

```tsx
import { createSignal } from "solid-js";
import { sseTransport } from "@pelen/kit/chat";
import { ChatLauncher, ChatPanel, ChatSidebar, createPelenChat } from "@pelen/kit/ui";

export function ReaderView() {
  const [open, setOpen] = createSignal(false);
  const chat = createPelenChat({ transport: sseTransport({ url: "/api/chat" }) });

  return (
    <div class="min-h-dvh md:pr-[var(--pelen-chat-inset,0px)] md:transition-[padding-right] md:duration-[var(--pelen-chat-transition-duration,200ms)] md:ease-[var(--ease-out-expo)]">
      <header class="fixed top-0 left-0 right-0 z-30 h-14 border-b border-border bg-background/85 px-4 backdrop-blur md:right-[var(--pelen-chat-inset,0px)] md:transition-[right] md:duration-[var(--pelen-chat-transition-duration,200ms)] md:ease-[var(--ease-out-expo)]">
        <div class="flex h-full items-center justify-between">
          <span class="font-semibold">Reader</span>
        </div>
      </header>
      <main class="mx-auto max-w-2xl px-6 pt-20 pb-16">
        <p>Centered reading column stays centered in the remaining viewport width.</p>
      </main>
      <ChatLauncher open={open()} onOpen={() => setOpen(true)} />
      <ChatSidebar open={open()} mode="push" onClose={() => setOpen(false)}>
        <ChatPanel chat={chat} variant="drawer" />
      </ChatSidebar>
    </div>
  );
}
```

## AI Settings Blocks

AI settings are small blocks that you arrange yourself. Each block shows one thing, has no card or page title of its own, and names its AI Capability: `"chat"`, `"embedding"`, `"image"`, or `"transcription"`.

| Block | Shows |
| --- | --- |
| `<CapabilityLabel>` | Name and icon of a capability, as a badge or heading |
| `<ActiveRoute>` | The model that answers now, and why the first choice does not |
| `<ModelPicker>` | A searchable model list; the choice becomes the first ladder step |
| `<FallbackLadderEditor>` | The order in which models take over |
| `<ProviderStatusList>` | Availability, estimated cost and limits of providers |
| `<ModelManager>` | Switches that hide text models from every list |
| `<AiSettingsAlert>` | The one alert when the settings could not be loaded |

`<AiSettingsProvider>` connects them. All blocks below it share one request, and blocks for the same capability share one ladder draft, also after a block was unmounted. This recipe has one card per capability and the fallback order as its own section:

```tsx
import { For } from "solid-js";
import type { AiCapability } from "@pelen/kit/chat";
import {
  ActiveRoute, AiSettingsAlert, AiSettingsProvider, CapabilityLabel, Card, CardContent, CardHeader,
  FallbackLadderEditor, ModelManager, ModelPicker, ProviderStatusList,
} from "@pelen/kit/ui";

const capabilities: readonly AiCapability[] = ["chat", "embedding", "image", "transcription"];

export function AiSettings() {
  return (
    <AiSettingsProvider apiBase="/api">
      <div class="grid gap-8">
        <AiSettingsAlert />
        <div class="grid gap-4 md:grid-cols-2">
          <For each={capabilities}>{(capability) => (
            <Card>
              <CardHeader>
                <CapabilityLabel capability={capability} as="h2" description />
              </CardHeader>
              <CardContent class="grid gap-5">
                <ActiveRoute capability={capability} />
                <ModelPicker capability={capability} />
              </CardContent>
            </Card>
          )}</For>
        </div>
        <section class="grid gap-4">
          <h2 class="font-semibold">Fallback order</h2>
          <div class="grid gap-8 lg:grid-cols-2">
            <For each={capabilities}>{(capability) => <FallbackLadderEditor capability={capability} />}</For>
          </div>
        </section>
        <ProviderStatusList />
        <ModelManager />
      </div>
    </AiSettingsProvider>
  );
}
```

- **Picking a model:** `<ModelPicker>` saves at once. A model that is already a ladder step moves to the front, and any other model replaces the first step, so trying models does not make the ladder longer. While the ladder has unsaved changes, the choice only joins that draft. With `value` and `onSelect`, the picker changes nothing by itself.
- **Editing a ladder:** changes stay a draft until the user saves them. If somebody else saved the ladder in the meantime, the editor shows the new one and offers to replace it or to drop the draft.
- **Re-indexing:** vectors from different Embedding Spaces cannot be compared. An embedding model from another space needs a "Re-index required" confirmation and replaces the whole ladder. Rebuild your index afterwards.
- **Your own block:** `useAiSettings()` returns the shared controller. `settings.capability("image")` has the state, steps, and actions that the built-in blocks use.
- **Custom client:** create the settings with `createAiSettings({ client })` and pass them as `settings` to the provider, or to a single block.
- **Server:** `aiSettingsFeature()` exposes chat and transcription. Add embedding and image with `capabilities`; a block for a capability that is missing says how to enable it. See [Chat](chat.md#embedding-image-and-transcription-ladders).

## Chat Settings & Voice Controls

Wrap your workspace in `<ChatSettingsProvider>` so that the settings blocks, `<ChatLauncher>`, every `<ChatPanel>` and `createVoiceController()` follow the same settings. Like the AI settings blocks, these blocks bring no card:

```tsx
import { Match, Show, Switch } from "solid-js";
import {
  ActiveRoute, AiSettingsProvider, BrowserSpeechSettings, ChatPreferences, ChatSettingsProvider, LocalVoiceModels,
  ModelPicker, VadSettings, VoiceModeSelect, createVoiceController, useChatSettings,
} from "@pelen/kit/ui";

function Voice() {
  const chat = useChatSettings();
  const voice = createVoiceController({ apiBase: "/api" });
  return (
    <Show when={chat?.sttEnabled()}>
      <VoiceModeSelect controller={voice} />
      <Switch>
        <Match when={voice.requestedMode() === "browser"}><BrowserSpeechSettings controller={voice} /></Match>
        <Match when={voice.requestedMode() === "provider"}>
          <ActiveRoute capability="transcription" />
          <ModelPicker capability="transcription" />
        </Match>
        <Match when={voice.requestedMode() === "local"}><LocalVoiceModels controller={voice} /></Match>
      </Switch>
      <VadSettings />
    </Show>
  );
}

export function ChatSettingsPage() {
  return (
    <ChatSettingsProvider>
      <AiSettingsProvider apiBase="/api">
        <ChatPreferences />
        <Voice />
      </AiSettingsProvider>
    </ChatSettingsProvider>
  );
}
```

- **`ChatPreferences`:** the floating chat button (`showFloatingButton`), file uploads (`allowAttachments`) and speech-to-text (`sttEnabled`). `fields` selects the switches and their order.
- **`VadSettings`:** hands-free voice input, its floating button and the keyboard shortcut. `fields` works the same way.
- **Microphone:** it opens only when the user starts a recording or presses "Allow microphone". Turning off speech-to-text or Voice Activity Detection anywhere releases it, because the voice controller follows the settings. Create the controller below the provider, or pass it `settings`.
- **Mode changes:** model downloads belong to the voice controller and ladder drafts to the AI settings. Both survive when their block is not shown.
- **Server speech-to-text:** has no blocks of its own. Use the AI settings blocks with `capability="transcription"`.
- **Storage:** only values that the user changed are stored, in `localStorage` under `DEFAULT_CHAT_SETTINGS_STORAGE_KEY`. Everything else follows `defaults`, so you can change a default later. `reset()` forgets the stored values.

## Usage & Cost

`createUsageCost()` loads the usage of one time range. Pass it to as many blocks as you need; they share one request:

```tsx
import { UsageAlert, UsageBreakdown, UsageBudget, UsageRangeSelect, UsageSummary, createUsageCost } from "@pelen/kit/ui";

export function UsagePage() {
  const usage = createUsageCost({ apiBase: "/api", initialRange: "7d" });
  return (
    <>
      <UsageRangeSelect usage={usage} />
      <UsageAlert usage={usage} />
      <UsageSummary usage={usage} />
      <UsageBudget usage={usage} />
      <UsageBreakdown usage={usage} />
    </>
  );
}
```

- **Refresh:** call `usage.refresh()` from a button of your own. After a failed refresh the blocks keep the last data, and `UsageAlert` offers another try.
- **Budgets:** count all retained usage. The time range does not change them.

## Managed Chat Uploads & Media Fallbacks

Pass `uploads: true` (or a `ChatUploadOptions` object) to `createPelenChat(...)` for built-in attachment queuing and cleanup:

- **Reactive upload queue:** `chat.uploads` (`concurrency: 2` by default) pre-validates MIME types and sizes, uploads files via `uploadChatAttachment`, and tracks `progress`, `error`, and `retryable` state on each `ComposerAttachment`.
- **Automatic cleanup:** removing a file, resetting the chat, or switching sessions aborts in-flight uploads and deletes unsent ready assets via `deleteChatAttachment`.
- **Zero-wire panel binding:** `<ChatPanel chat={chat} />` auto-binds `chat.uploads` to `<ChatComposer>` and `<AttachmentStrip>`, blocks sending while any item is `queued`, `uploading`, or `error`, and wires retry handlers.
- **Resilient media fallbacks:** `<ChatMessage>` renders uploaded images (with `<ImageViewer>` lightbox), `<AudioPlayer>`, and `<VideoPlayer>` from canonical attachment URLs, falling back to an accessible `"Attachment unavailable"` chip if loading fails.

```tsx
import { ChatPanel, createPelenChat } from "@pelen/kit/ui";

export function UploadEnabledChat() {
  const chat = createPelenChat({
    apiBase: "/api",
    uploads: { maxAttachmentsPerMessage: 4 },
  });
  return <ChatPanel chat={chat} title="Multimodal assistant" />;
}
```

## Chat Renderer Registry

`ChatSidebar`, `ChatPanel`, `ChatThread`, and `ChatMessage` accept `ChatRendererProps` so you can render domain-specific cards inline in a thread:

- **`renderers` and `toolRenderers`:** map Custom Parts by kind and inline tool calls by tool name; use `renderMedia` to override sanitized media segments (return `null` or `undefined` to keep the built-in view).
- **Context inheritance:** a nested `ChatPanel` inherits its parent `ChatSidebar` registry, with panel-level keys taking precedence.
- **Reactivity and actions:** read `part.data` inside JSX or a getter so streamed snapshots update in place. Call `ctx.send(text)` to post a follow-up or `ctx.act({ name, data })` to trigger `onAction` with session and message IDs.
- **Fault isolation:** each custom renderer runs inside a Solid `<ErrorBoundary>` and falls back to `"Unsupported chat card"` if it throws or is unregistered.

```tsx
import { createSignal } from "solid-js";
import { sseTransport, type CustomPart } from "@pelen/kit/chat";
import { ChatPanel, ChatSidebar, createPelenChat, type ChatRendererMap } from "@pelen/kit/ui";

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

export function JobChat() {
  const [open, setOpen] = createSignal(true);
  const chat = createPelenChat({ transport: sseTransport({ url: "/api/chat" }) });
  return (
    <ChatSidebar
      open={open()}
      onClose={() => setOpen(false)}
      renderers={cards}
      onAction={async ({ name, data }) => {
        if (name === "check-job" && typeof data === "string") {
          await chat.send(`Check the status of job ${data}`);
        }
      }}
    >
      <ChatPanel chat={chat} variant="drawer" />
    </ChatSidebar>
  );
}
```

Pass the same registry directly to a standalone full-page `<ChatPanel>` to reuse its cards.

## Localization (i18n)

Wrap your app in `<PelenUiProvider locale={locale()} messages={overrides}>` to localize built-in chrome, labels, empty states, ARIA strings, and number/currency formatting across `@pelen/kit/ui` without remounting. Built-in dictionaries ship for English (`"en"`, the default when no provider is mounted) and German (`"de"`). Pass `messages` for typed partial overrides or custom locales, and read the active locale or dictionary in custom components with `usePelenUi()` or `getPelenUiMessages(locale)`.

```tsx
import { createSignal } from "solid-js";
import { PelenUiProvider, ThemeSwitcher, type PelenUiLocale } from "@pelen/kit/ui";

export function LocalizedHeader() {
  const [locale, setLocale] = createSignal<PelenUiLocale>("de");
  return (
    <PelenUiProvider
      locale={locale()}
      messages={{ chat: { newChat: "Neuer Verlauf" } }}
    >
      <button type="button" onClick={() => setLocale((l) => (l === "en" ? "de" : "en"))}>
        {locale().toUpperCase()}
      </button>
      <ThemeSwitcher />
    </PelenUiProvider>
  );
}
```

## Rules of thumb

- Call `createPelenChat(...)` once in the component body, not inline inside JSX.
- Use `variant="drawer"` inside `ChatSidebar`, `variant="page"` for full-page chat routes, and `variant="panel"` for embedded cards.
- Pass your router's link component via the `link` prop on `AppShell` and `ChatSidebar` for client-side navigation.
- Mount `<Toaster />` once near the root of your application.
- Style custom surfaces with Semantic Token utilities (`bg-card`, `text-muted-foreground`) and merge classes with `cn()`.
