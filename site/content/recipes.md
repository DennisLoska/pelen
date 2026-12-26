# Recipes

Copy-paste patterns for multi-provider routing, authenticated servers, SolidJS chat drawers, and framework-free themes.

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
  settings: aiSettingsFeature({ ladder: true }),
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
