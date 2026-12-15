# Getting started

Start with a working chat app or mount the same API on an existing server.

## Create an app

Choose one command. The Scaffold CLI creates `my-app` and installs its dependencies.

```bash
npx @pelen/kit create my-app && cd my-app && npm run dev
```

```bash
bunx --bun @pelen/kit create my-app && cd my-app && bun run dev
```

```bash
deno run -A npm:@pelen/kit create my-app && cd my-app && deno task dev
```

Plain `bunx` honors the Node shebang. Use `--bun` to run the CLI with Bun, or append `--runtime bun` to select Bun for the generated start and test scripts.

Open the Vite URL and send a message from the chat sidebar. The Starter App includes a SolidJS `AppShell`, a theme picker, Tailwind v4, a Hono server with chat, sessions, and AI settings under `/api`, and a smoke test.

With no keys set, **Offline Mode** streams a canned reply echoing your prompt (`GET /api/health` reports `mode`). For live models, copy `.env.example` to `.env` and set `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `OPENCODE_API_KEY`. Keep keys server-side and never prefix them with `VITE_`.

## Mount on an existing server

Install `@pelen/kit` and set `OPENAI_API_KEY` in your server environment. The Offline Mode fallback belongs to the Starter App. This handler uses the live provider.

```ts
import { openai, pelen as buildRouter } from "@pelen/kit/ai";
import { aiSettingsFeature, chatFeature, createPelenServer } from "@pelen/kit/server";

const router = buildRouter().use(openai({ defaultModel: "gpt-6-luna" })).build();
export const pelen = createPelenServer({
  router,
  chat: chatFeature(),
  settings: aiSettingsFeature(),
});
```

Pass the original request, including the `/api` prefix, to the handler.

| Host | Mount the handler |
| --- | --- |
| Bun | `Bun.serve({ idleTimeout: 30, fetch: pelen.fetch })`. Bun's 10-second default idle timeout expires before the 15-second chat heartbeat. |
| Deno | `Deno.serve(pelen.fetch)` |
| Node 22.13+ | Import `serve` from `@hono/node-server` and call `serve({ fetch: pelen.fetch })`. |
| Hono | `app.all("/api/*", (c) => pelen(c.req.raw))` |
| SolidStart | In `src/routes/api/[...path].ts`, export a handler for each supported method (`GET`, `POST`, `PUT`, `DELETE`) that returns `pelen(event.request)`. |
| Cloudflare Workers | Forward `request` to `pelen.fetch(request)` and pass bindings with `buildRouter({ env, providers })`. Use Web Entry Points and a store that fits your deployment. See [local runtime test coverage](/runtimes#how-support-is-verified). |

Both examples allow every caller by default. Before exposing the app, configure `authorize` and per-user settings storage as shown in [Server](server.md). Keep the Origin Guard enabled for cookie authentication.

## Connect the SolidJS client

Match the API Base to your server’s Base Path. Create controllers in a child component so they can read the Pelen API Context.

```tsx
import { AiSettingsPanel, ChatPanel, PelenApiProvider, createPelenChat } from "@pelen/kit/ui";

function Assistant() {
  const chat = createPelenChat();
  return (
    <>
      <ChatPanel chat={chat} />
      <AiSettingsPanel />
    </>
  );
}

export function Workspace() {
  return (
    <PelenApiProvider apiBase="/api">
      <Assistant />
    </PelenApiProvider>
  );
}
```

Chat streams from `/api/chat` and settings load from `/api/ai/settings`. For controlled `AiSettingsPanel` mode under `PelenApiProvider`, pass a defined `snapshot`. If the snapshot loads asynchronously, wait to render the panel until the data is ready.

## Install

`@pelen/kit` ships as a single package. Server-only and non-Solid apps need nothing else: `openai` is the only runtime dependency. Runs on Node 22.13+, Bun and Deno. See [Runtimes](/runtimes) for edge bundle coverage.

```bash
npm install @pelen/kit
# bun add @pelen/kit
# pnpm add @pelen/kit
# yarn add @pelen/kit
```

SolidJS apps that use `@pelen/kit/ui` also install the optional peer dependencies, plus Tailwind v4 for the build:

```bash
npm install @pelen/kit solid-js @kobalte/core clsx tailwind-merge class-variance-authority
npm install -D tailwindcss @tailwindcss/vite vite-plugin-solid
```

With other package managers, swap `npm install` for `bun add`, `pnpm add`, or `yarn add` (and `-D` for dev dependencies).

## SolidJS + Tailwind v4

Import the theme bridge before the UI stylesheet in your app CSS. `@pelen/kit/ui/tailwind.css` contains an `@source` directive, so Tailwind picks up every class used by the components.

```css
/* src/styles.css */
@import "tailwindcss";
@import "@pelen/kit/themes/tailwind.css";
@import "@pelen/kit/ui/tailwind.css";
```

Register the Solid and Tailwind plugins in Vite:

```ts
// vite.config.ts
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import solid from "vite-plugin-solid";

export default defineConfig({
  plugins: [solid(), tailwindcss()],
});
```

## Pre-paint script

Inline the theme script in `<head>` so the saved theme applies before first paint with no flash of the wrong theme. In Vite, inject it with a small HTML transform:

```ts
// vite.config.ts
import tailwindcss from "@tailwindcss/vite";
import { THEME_INLINE_SCRIPT } from "@pelen/kit/themes";
import { defineConfig, type Plugin } from "vite";
import solid from "vite-plugin-solid";

const pelenPrepaint = (): Plugin => ({
  name: "pelen-prepaint",
  transformIndexHtml: (html) =>
    html.replace("<!--pelen-prepaint-->", `<script>${THEME_INLINE_SCRIPT}</script>`),
});

export default defineConfig({
  plugins: [solid(), tailwindcss(), pelenPrepaint()],
});
```

```html
<!-- index.html -->
<head>
  <!--pelen-prepaint-->
</head>
```

Then start the theme runtime once in your client entry:

```tsx no-check: imports the App component from ./app, defined in the next section
// src/main.tsx
import { initTheme } from "@pelen/kit/themes";
import { render } from "solid-js/web";
import { App } from "./app";
import "./styles.css";

initTheme();
render(() => <App />, document.getElementById("root")!);
```

## Your first screen

```tsx
import { AppShell, Button, Card, CardContent, CardHeader, CardTitle, Toaster, toast } from "@pelen/kit/ui";

export function App() {
  return (
    <AppShell brand={<span>My app</span>} currentPath="/" nav={[{ href: "/", label: "Home" }]}>
      <div class="p-6">
        <Card class="max-w-md">
          <CardHeader>
            <CardTitle>Hello, pelen</CardTitle>
          </CardHeader>
          <CardContent>
            <Button onClick={() => toast({ title: "It works!", variant: "success" })}>Click me</Button>
          </CardContent>
        </Card>
      </div>
      <Toaster />
    </AppShell>
  );
}
```

## Low-level chat handler

Use the router and chat server on Node 22.13+, Bun 1.2+ or Deno 2.1+. Both use Web-standard APIs and work without SolidJS.

```ts
import { anthropic, openai, pelen } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";

const router = pelen()
  .use(openai({ defaultModel: "gpt-6-luna" }))
  .use(anthropic({ defaultModel: "claude-sonnet-5-5" }))
  .fallback("openai", "anthropic")
  .build();

export const handleChat = createChatHandler({ router, store: memorySessionStore() });
```

Keys come from `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` in the server environment (on Cloudflare Workers, pass bindings with `pelen({ env, providers })`). Never ship them to the browser. Serve it with `Bun.serve({ idleTimeout: 30, fetch: handleChat })` (keep Bun's idle timeout above the 15-second chat heartbeat) or `Deno.serve(handleChat)`. For Node.js, Workers and Vercel examples, see [Runtimes](/runtimes).

## React, plain CSS, or server-rendered HTML

`@pelen/kit/themes` has zero dependencies. Without Tailwind, import the plain stylesheet and use the CSS variables directly:

```css
@import "@pelen/kit/themes/themes.css";

.panel {
  background: var(--card);
  color: var(--card-foreground);
  border: 1px solid var(--border);
}
```

For Python, Go, or static HTML backends, download `pelen-themes.css` from the GitHub release assets, link it in `<head>`, and set `data-theme` on `<html>`. Choose from 20 built-in themes, including `matte-black`, `tokyo-night`, and `light`.

## Next steps

- Browse the [components](components.md).
- Wire up a [chat endpoint](chat.md).
- Configure the [AI router](ai.md).
- Install the [agent skills](skills.md) so your coding agent knows these rules.
