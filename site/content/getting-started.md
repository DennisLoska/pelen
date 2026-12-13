# Getting started

Install `@pelen/kit`, add the stylesheets, and render your first themed component in a few minutes.

## Install

`@pelen/kit` ships as a single package. Server-only and non-Solid apps need nothing else: `openai` is the only runtime dependency. Runs on Node 22+, Bun, Deno, Cloudflare Workers and Vercel Edge ([Runtimes](/runtimes)).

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

Add the inline theme script to `<head>` so the saved theme applies before the first paint (no flash of the wrong theme). In Vite, inject it with a tiny HTML transform:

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

## Server only (Node, Bun, Deno, Workers)

The router and chat server never import SolidJS and use only Web-standard APIs, so they work in any backend:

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

Keys come from `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` in the server environment (on Cloudflare Workers, pass bindings with `pelen({ env, providers })`). Never ship them to the browser. Serve it with `Bun.serve({ idleTimeout: 30, fetch: handleChat })` (keep Bun's idle timeout above the 15-second chat heartbeat), `Deno.serve(handleChat)`, or a Workers `fetch` export; see [Runtimes](/runtimes).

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

For Python, Go, or static HTML backends, download `pelen-themes.css` from the GitHub release assets, link it in `<head>`, and set `data-theme="tokyo-night"`, `"rose-pine"`, or `"light"` on `<html>`.

## Next steps

- Browse the [components](components.md).
- Wire up a [chat endpoint](chat.md).
- Configure the [AI router](ai.md).
- Install the [agent skills](skills.md) so your coding agent knows these rules.
