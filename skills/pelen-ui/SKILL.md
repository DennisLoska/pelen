---
name: pelen-ui
description: Use when building SolidJS interfaces, AppShell layouts, floating chat sidebars, chat panels, or AI settings screens with pelen/ui.
---

# pelen/ui

`pelen/ui` is an accessible SolidJS 1.9 + `@kobalte/core` + Tailwind v4 UI kit providing 25 primitives, `<AppShell>`, a floating `<ChatLauncher>` + resizable `<ChatSidebar>` + `<ChatPanel>` + `<ChatComposer>`, and `<AiSettingsPanel>`.

## When to use

Use this skill when composing SolidJS pages with `pelen/ui` primitives, wiring `createPelenChat` to `sseTransport` or `scriptedTransport`, embedding the floating assistant drawer, or adding an AI model picker and provider status panel.

## Install

```bash
npm install pelen solid-js @kobalte/core clsx tailwind-merge class-variance-authority
# or: bun add pelen solid-js @kobalte/core clsx tailwind-merge class-variance-authority
```

Import the Tailwind v4 bridges in your app CSS:

```css
@import "tailwindcss";
@import "pelen/themes/tailwind.css";
@import "pelen/ui/tailwind.css";
```

## Core API

### 25 UI Primitives

| Primitive | Purpose |
| --- | --- |
| `Button` | Action button with variants (`default`, `secondary`, `outline`, `ghost`, `destructive`, `link`) and sizes |
| `IconButton` | Square icon-only button requiring an accessible `aria-label` |
| `Badge` | Compact status or metadata pill (`default`, `secondary`, `outline`, `success`, `warning`, `destructive`, `info`) |
| `Card` | Surface container with `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, and `CardFooter` |
| `Input` | Single-line text input styled with semantic border and focus ring tokens |
| `Textarea` | Styled multi-line text input with semantic border/focus tokens and `invalid` error state |
| `Label` | Accessible form label element |
| `Field` | Form field wrapper connecting label, helper description, and error message to a control |
| `Select` | Accessible `@kobalte/core` dropdown select for typed `SelectOption` lists |
| `Switch` | Accessible toggle switch for boolean settings |
| `Checkbox` | Accessible `@kobalte/core` boolean checkbox primitive with check indicator and label support |
| `Tabs` | Accessible tabbed panels (`Tabs`, `TabsList`, `TabsTrigger`, `TabsContent`) |
| `Dialog` | Modal dialog (`Dialog`, `DialogTrigger`, `DialogContent`, `DialogHeader`, `DialogTitle`, `DialogDescription`, `DialogFooter`) |
| `Sheet` | Edge-anchored modal drawer (`Sheet`, `SheetTrigger`, `SheetContent`, `SheetTitle`, `SheetClose`) |
| `Popover` | Anchored floating panel (`Popover`, `PopoverTrigger`, `PopoverContent`) |
| `DropdownMenu` | Accessible action menu (`DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem`, `DropdownMenuLabel`, `DropdownMenuSeparator`) |
| `Tooltip` | Hover/focus hint (`Tooltip`, `TooltipTrigger`, `TooltipContent`) |
| `Toast` | Notification region and imperative trigger (`Toaster` + `toast`) |
| `Alert` | Inline callout banner (`Alert`, `AlertTitle`, `AlertDescription`) |
| `EmptyState` | Centered placeholder for empty views with icon, title, description, and action slot |
| `Skeleton` | Animated loading placeholder block |
| `Spinner` | Accessible indeterminate loading indicator |
| `Separator` | Horizontal or vertical divider line |
| `Table` | Styled semantic data table (`Table`, `TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell`, `TableCaption`) |
| `Kbd` | Keyboard shortcut keycap badge |

### Shell, Chat, and AI Settings

- Shell & theme: `AppShell`, `SidebarNav`, `MobileTopbar`, `PageHeader`, `ThemeSwitcher`, `createTheme`, `cn`.
- Chat: `createPelenChat`, `ChatLauncher`, `ChatSidebar`, `ChatPanel`, `ChatComposer`, `ChatThread`, `ChatMessage`, `ChatSessionList`, `AttachmentStrip`, `ToolCallPill`, `Markdown`.
- AI Settings: `AiSettingsPanel`, `ModelPicker`, `ProviderStatusList`, `createAiSettings`.

### AppShell + ChatLauncher + ChatSidebar + ChatPanel Composition

```tsx
import { createSignal } from "solid-js";
import { sseTransport } from "pelen/chat";
import {
  AiSettingsPanel,
  AppShell,
  ChatLauncher,
  ChatPanel,
  ChatSidebar,
  Toaster,
  createPelenChat,
} from "pelen/ui";

export function WorkspaceApp() {
  const [chatOpen, setChatOpen] = createSignal(false);
  const chat = createPelenChat({
    transport: sseTransport({ url: "/api/chat" }),
  });

  return (
    <>
      <AppShell
        brand={<span class="font-semibold">My App</span>}
        nav={[
          { label: "Dashboard", href: "/" },
          { label: "AI Settings", href: "/settings/ai" },
        ]}
        currentPath="/"
      >
        <AiSettingsPanel endpoint="/api/ai-settings" />
      </AppShell>

      <ChatLauncher open={chatOpen()} onOpen={() => setChatOpen(true)} />

      <ChatSidebar
        open={chatOpen()}
        onClose={() => setChatOpen(false)}
        title="Assistant"
        expandHref="/chat"
        onNewChat={() => chat.reset()}
      >
        <ChatPanel
          chat={chat}
          variant="drawer"
          suggestions={["Summarize recent activity", "Check provider status"]}
          composer={{ placeholder: "Ask anything..." }}
        />
      </ChatSidebar>

      <Toaster />
    </>
  );
}
```

## Composition rules

- Pass `variant="drawer"` to `<ChatPanel>` when nesting inside `<ChatSidebar>`, `variant="page"` for full-page `/chat` routes, and `variant="panel"` for embedded cards.
- Hide `<ChatLauncher hidden={isFullChatRoute()} ... />` on dedicated full-page chat routes so users do not see duplicate chat entrypoints.
- Pass your router's link component via the `link` prop (`ShellLink`) on `<AppShell>` and `<ChatSidebar>` for client-side navigation.
- Mount `<Toaster />` once near the application root when calling `toast(...)`.
- Compose `<ChatComposer>` through `ChatPanel`'s `composer` prop when you need file attachment (`onAttach`) or microphone (`voice` / `micSlot`) hooks without rebuilding the thread layout. Both composer submits and suggestion chips use `ChatPanel.onSend` (when supplied) and forward ready attachment refs.

## Anti-patterns

- Calling `createPelenChat(...)` inline inside JSX (`chat={createPelenChat(...)}`) instead of creating the controller once in the component body.
- Importing `pelen/ui` on the server or in React projects without SolidJS.
- Hardcoding colors in custom classes instead of using `cn(...)` with `pelen/themes` Semantic Token utilities (`bg-card`, `text-foreground`, `border-border`).
- Passing unsanitized HTML to custom message renderers when `<Markdown>` already sanitizes links with `safeHref`.
