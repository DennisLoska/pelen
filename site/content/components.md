# Components

`@pelen/kit/ui` is an accessible SolidJS 1.9 component kit built on `@kobalte/core` and Tailwind v4. Components style against `@pelen/kit/themes` Semantic Tokens so all 20 built-in themes work with no extra CSS.

## Install

```bash
npm install @pelen/kit solid-js @kobalte/core clsx tailwind-merge class-variance-authority
```

```css
@import "tailwindcss";
@import "@pelen/kit/themes/tailwind.css";
@import "@pelen/kit/ui/tailwind.css";
```

Everything is imported from one specifier:

```tsx
import { Button, Card, ChatPanel, AppShell } from "@pelen/kit/ui";
```

## Categories

- **Primitives:** `Button`, `IconButton`, `Badge`, `Card`, `Input`, `Textarea`, `Label`, `Field`, `Select`, `Combobox`, `LanguagePicker`, `Switch`, `Checkbox`, `RadioGroup` (`RadioGroupItem`, `RadioInput`), `Slider` (`RangeInput`), `ColorInput`, `FileInput`, `FileDropzone`, `Tabs`, `Collapsible`, `ScrollArea` (`ScrollBar`), `Dialog`, `Sheet`, `Popover`, `DropdownMenu`, `Tooltip`, `Toast` (`Toaster` + `toast()`), `Alert`, `EmptyState`, `Skeleton`, `Spinner`, `Table`, `Kbd`, `CodeBlock`, `DataTable`, `SequenceCard`, `MetricCard`, `ProgressBar`, `BarChart`, `DiffView`, `CompareBar`.
- **Media:** `AudioPlayer`, `VideoPlayer`, `ImageViewer`, `MediaCard`, `AssetGrid`.
- **Layout:** `HStack`, `VStack`, `Grid`, `Divider`, `ThemeSwitcher`, `AppShell`, `SidebarNav`, `MobileTopbar`, `PageHeader`.
- **Chat:** `Markdown`, `ToolCallPill`, `ChatActivityIndicator`, `AttachmentStrip`, `ChatComposer`, `ChatMessage`, `ChatThread`, `ChatSessionList`, `ChatPanel`, `ChatLauncher`, `ChatSidebar`, plus the `createPelenChat` controller.
- **AI Settings:** `AiSettingsPanel` (auto-renders `FallbackLadderEditor` when `ladderSettings` is present and `ModelManager` when `modelSettings` is present), `FallbackLadderEditor`, `ModelPicker`, `ModelManager`, `ProviderStatusList`, plus the `createAiSettings` controller (exposing `ladder`, `models`, and `applySnapshot`).
- **System Telemetry:** `SystemStatusStrip`, `HardwareCard`, `CpuCard`, `GpuCard`, `RamCard`, `DiskCard`, plus `Sparkline` and the `createSystemTelemetry` controller.
- **Evaluation Lab:** `EvalLab`, plus the `createEvalLab` controller and composable overview, dataset, scorer, run, and compare views.
- **API & Context:** `PelenApiProvider`, plus `usePelenApi` and `pelenEndpoints`.

Utilities: `cn()` (clsx + tailwind-merge), `createTheme()`, `buttonVariants`, `badgeVariants`, and 68 original geometric SVG icons (`ICON_CATALOG`, `IconCopy`, `IconMessage`, `IconCpu`, …).

## Composition

A typical AI app combines the shell, a floating assistant, and the settings panel:

```tsx
import { createSignal } from "solid-js";
import { sseTransport } from "@pelen/kit/chat";
import { AiSettingsPanel, AppShell, ChatLauncher, ChatPanel, ChatSidebar, Toaster, createPelenChat } from "@pelen/kit/ui";

export function WorkspaceApp() {
  const [open, setOpen] = createSignal(false);
  const chat = createPelenChat({ transport: sseTransport({ url: "/api/chat" }) });

  return (
    <>
      <AppShell brand={<span>My app</span>} currentPath="/" nav={[{ href: "/", label: "Settings" }]}>
        <AiSettingsPanel endpoint="/api/ai/settings" />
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

## Managed Chat Uploads & Media Fallbacks

Pass `uploads: true` (or a `ChatUploadOptions` object) to `createPelenChat(...)` to expose `chat.uploads`: a reactive queue (`concurrency: 2` by default) that pre-validates MIME types and sizes, uploads files via `uploadChatAttachment`, tracks `progress`, `error`, and `retryable` state on each `ComposerAttachment`, aborts in-flight uploads on remove/reset/session switch, and cleans up unsent ready assets via `deleteChatAttachment`.

`<ChatPanel chat={chat} />` auto-binds `chat.uploads` to `<ChatComposer>` and `<AttachmentStrip>` whenever external attachment props are omitted (blocking send while any attachment is `queued`, `uploading`, or `error`, and wiring `onRetryAttachment` / `onRetry` for retryable failures). In `<ChatMessage>`, uploaded user images (with `<ImageViewer>` lightbox), `<AudioPlayer>`, and `<VideoPlayer>` render from canonical attachment URLs and fall back to an accessible `"Attachment unavailable"` chip if loading fails (`onError`).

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

`ChatSidebar`, `ChatPanel`, `ChatThread`, and `ChatMessage` accept `ChatRendererProps`. Use `renderers` for Custom Parts keyed by kind and `toolRenderers` for inline tool parts keyed by tool name. Use `renderMedia` for sanitized media segments and return `null` or `undefined` to use the built-in view. A nested panel inherits its sidebar's options through context, and its own registry keys take precedence.

Read `part.data` in JSX or a reactive getter so new snapshots update the existing card. Renderers can call `ctx.send(text)` to submit a follow-up through the panel, or `ctx.act({ name, data })` to invoke `onAction` with the originating session and message IDs. The UI contains renderer errors with a Solid `<ErrorBoundary>` and shows “Unsupported chat card” when a custom renderer fails or is missing.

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

Pass the same registry directly to a full-page `ChatPanel` to reuse its cards there.

## Rules of thumb

- Create `createPelenChat(...)` once in the component body, not inline inside JSX.
- Use `variant="drawer"` inside `ChatSidebar`, `variant="page"` for a full-page chat route, and `variant="panel"` for embedded cards.
- Pass your router's link component through the `link` prop of `AppShell` and `ChatSidebar` for client-side navigation.
- Mount `<Toaster />` once near the root.
- Style custom elements with Semantic Token utilities (`bg-card`, `text-muted-foreground`) and merge classes with `cn()`.

Each component page includes a live preview, expandable previews across all 20 built-in themes, copyable usage code, and a props table extracted from TypeScript source.
