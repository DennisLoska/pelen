# Components

`@pelen/kit/ui` is an accessible SolidJS 1.9 component kit built on `@kobalte/core` and Tailwind v4. Every component uses `@pelen/kit/themes` Semantic Tokens, so it looks right across all 18 built-in `@pelen/kit/themes` palettes without extra CSS.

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

- **Primitives:** `Button`, `IconButton`, `Badge`, `Card`, `Input`, `Textarea`, `Label`, `Field`, `Select`, `Switch`, `Checkbox`, `Tabs`, `Dialog`, `Sheet`, `Popover`, `DropdownMenu`, `Tooltip`, `Toast` (`Toaster` + `toast()`), `Alert`, `EmptyState`, `Skeleton`, `Spinner`, `Separator`, `Table`, `Kbd`, `CodeBlock`, `DataTable`, `SequenceCard`, `MetricCard`, `ProgressBar`, `BarChart`, `DiffView`, `CompareBar`.
- **Media:** `AudioPlayer`, `VideoPlayer`, `ImageViewer`, `MediaCard`, `AssetGrid`.
- **Layout:** `ThemeSwitcher`, `AppShell`, `SidebarNav`, `MobileTopbar`, `PageHeader`.
- **Chat:** `Markdown`, `ToolCallPill`, `ChatActivityIndicator`, `AttachmentStrip`, `ChatComposer`, `ChatMessage`, `ChatThread`, `ChatSessionList`, `ChatPanel`, `ChatLauncher`, `ChatSidebar`, plus the `createPelenChat` controller.
- **AI Settings:** `AiSettingsPanel`, `ModelPicker`, `ProviderStatusList`, plus the `createAiSettings` controller.
- **System Telemetry:** `SystemStatusStrip`, `HardwareCard`, `CpuCard`, `GpuCard`, `RamCard`, `DiskCard`, plus `Sparkline` and the `createSystemTelemetry` controller.
- **Evaluation Lab:** `EvalLab`, plus the `createEvalLab` controller and composable overview, dataset, scorer, run, and compare views.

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

## Rules of thumb

- Create `createPelenChat(...)` once in the component body, not inline inside JSX.
- Use `variant="drawer"` inside `ChatSidebar`, `variant="page"` for a full-page chat route, and `variant="panel"` for embedded cards.
- Pass your router's link component through the `link` prop of `AppShell` and `ChatSidebar` for client-side navigation.
- Mount `<Toaster />` once near the root.
- Style custom elements with Semantic Token utilities (`bg-card`, `text-muted-foreground`) and merge classes with `cn()`.

Each component page shows a live preview, expandable theme previews across all built-in `@pelen/kit/themes` palettes, copyable usage code, and a props table extracted from the TypeScript source.
