# Getting started

Scaffold a working full-stack AI app in one command, or mount Pelen's server handler, themes, and SolidJS UI into an existing project.

## Create an app

Pick your runtime. The Scaffold CLI creates `my-app` with a themed SolidJS `AppShell`, Tailwind v4, a Hono `/api` server (chat, sessions, and AI settings), and a smoke test:

```bash
npx @pelen/kit create my-app && cd my-app && npm run dev
```

| Runtime | Create and start |
| --- | --- |
| Bun | `bunx --bun @pelen/kit create my-app && cd my-app && bun run dev` |
| Deno | `deno run -A npm:@pelen/kit create my-app && cd my-app && deno task dev` |

Use `--bun` so `bunx` runs the CLI under Bun instead of Node; append `--runtime bun` to generate Bun start and test scripts.

Open the Vite URL and send a message. Without API keys, **Offline Mode** streams canned replies (`GET /api/health` reports the active `mode`). For live models, copy `.env.example` to `.env` and set `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `OPENCODE_API_KEY` (server-side only; never prefix with `VITE_`).

## Add to an existing app

Run `npm install @pelen/kit` (or copy the command for your package manager at the top of this page). `openai` is the sole hard dependency; SolidJS and Tailwind v4 peers are only needed for `@pelen/kit/ui`.

### 1. Mount the server handler

Set `OPENAI_API_KEY` in your server environment (unlike the starter template, a custom server calls live providers directly):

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

- **Host adapters**: forward requests with the `/api` prefix intact to `pelen.fetch(request)` on Node 22.13+, Bun, Deno, Hono, SolidStart, or Cloudflare Workers. See [Server](server.md) for mount snippets and [Runtimes](runtimes.md) for edge bundle coverage.
- **Bun idle timeout**: set `idleTimeout: 30` in `Bun.serve` so streaming connections outlast the 15-second SSE chat heartbeat (Bun defaults to 10 seconds).
- **Security before deployment**: leaving `authorize` unset is open to every caller for local development only. Add `authorize` and per-user settings storage before exposing the app, and keep Origin Guard enabled for cookie authentication (see [Server](server.md)).

### 2. Connect the SolidJS client

Wrap your app in `PelenApiProvider` matching your server's Base Path, and create controllers inside a child component so they read the context:

```tsx
import { AiSettingsProvider, ChatPanel, ModelPicker, PelenApiProvider, createPelenChat } from "@pelen/kit/ui";

function Assistant() {
  const chat = createPelenChat();
  return (
    <>
      <ChatPanel chat={chat} />
      <AiSettingsProvider>
        <ModelPicker capability="chat" />
      </AiSettingsProvider>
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

Chat streams from `/api/chat` and settings load from `/api/ai/settings`. Add more [AI settings blocks](components.md#ai-settings-blocks) below `AiSettingsProvider`; they share that request.

### 3. Import Tailwind v4 styles

Import the theme bridge before the UI stylesheet. `@pelen/kit/ui/tailwind.css` includes `@source`, so Tailwind picks up every component class automatically:

```css
/* src/styles.css */
@import "tailwindcss";
@import "@pelen/kit/themes/tailwind.css";
@import "@pelen/kit/ui/tailwind.css";
```

## Pre-paint script

Register Solid, Tailwind, and a small pre-paint plugin in `vite.config.ts` so the saved theme applies before first paint with no theme flash:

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

Place the marker inside `<head>` and start the theme runtime once in your client entry:

```html
<!-- index.html -->
<head>
  <!--pelen-prepaint-->
</head>
```

```tsx no-check: imports Workspace and styles from the app being created
// src/main.tsx
import { initTheme } from "@pelen/kit/themes";
import { render } from "solid-js/web";
import { Workspace } from "./workspace";
import "./styles.css";

initTheme();
render(() => <Workspace />, document.getElementById("root")!);
```

## Non-Solid and plain CSS

`@pelen/kit/themes` has zero dependencies and works in React, static HTML, or any server-rendered stack. Without Tailwind, import `@pelen/kit/themes/themes.css` and use the CSS variables directly:

```css
@import "@pelen/kit/themes/themes.css";

.panel {
  background: var(--card);
  color: var(--card-foreground);
  border: 1px solid var(--border);
}
```

For Python, Go, or plain HTML backends, download `pelen-themes.css` from the GitHub release assets, link it in `<head>`, and set `data-theme` on `<html>`. Choose from 20 built-in themes, including `matte-black`, `tokyo-night`, and `light`.

## Next steps

- [Why Pelen](why-pelen.md): design principles and what the kit replaces.
- [Architecture](architecture.md): how the 19 Entry Points and database-agnostic store seams fit together.
- [Recipes](recipes.md): copy-paste patterns for common AI app workflows.
- [AI router](ai.md): provider fallback ladders, quota cooldowns, and structured output.
- [Chat](chat.md): SSE protocol, sessions, attachments, and low-level handlers.
- [Components](components.md): browse 80+ UI components with live previews.
- [Agent skills](skills.md): add a single-line `AGENTS.md` pointer to `node_modules/@pelen/kit/skills/*/SKILL.md`, or install skills per-project for greenfield apps.
