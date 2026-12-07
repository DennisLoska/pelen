# Getting started

Install `pelen`, add the stylesheets, and render your first themed component in a few minutes.

## Install

`pelen` ships as a single package. Server-only and non-Solid apps need nothing else: `openai` is the only runtime dependency.

```bash
npm install pelen
# bun add pelen
# pnpm add pelen
# yarn add pelen
```

SolidJS apps that use `pelen/ui` also install the optional peer dependencies, plus Tailwind v4 for the build:

```bash
npm install pelen solid-js @kobalte/core clsx tailwind-merge class-variance-authority
npm install -D tailwindcss @tailwindcss/vite vite-plugin-solid
```

With other package managers, swap `npm install` for `bun add`, `pnpm add`, or `yarn add` (and `-D` for dev dependencies).

## SolidJS + Tailwind v4

Import the theme bridge before the UI stylesheet in your app CSS. `pelen/ui/tailwind.css` contains an `@source` directive, so Tailwind picks up every class used by the components.

```css
/* src/styles.css */
@import "tailwindcss";
@import "pelen/themes/tailwind.css";
@import "pelen/ui/tailwind.css";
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
import { THEME_INLINE_SCRIPT } from "pelen/themes";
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

```tsx
// src/main.tsx
import { initTheme } from "pelen/themes";
import { render } from "solid-js/web";
import { App } from "./app";
import "./styles.css";

initTheme();
render(() => <App />, document.getElementById("root")!);
```

## Your first screen

```tsx
import { AppShell, Button, Card, CardContent, CardHeader, CardTitle, Toaster, toast } from "pelen/ui";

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

## Server only (Node or Bun)

The router and chat server never import SolidJS, so they work in any backend:

```ts
import { anthropic, openai, pelen } from "pelen/ai";
import { createChatHandler, memorySessionStore } from "pelen/chat/server";

const router = pelen()
  .use(openai({ defaultModel: "gpt-4o-mini" }))
  .use(anthropic({ defaultModel: "claude-3-5-sonnet-latest" }))
  .fallback("openai", "anthropic")
  .build();

export const handleChat = createChatHandler({ router, store: memorySessionStore() });
```

Keys come from `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` in the server environment. Never ship them to the browser.

## React, plain CSS, or server-rendered HTML

`pelen/themes` has zero dependencies. Without Tailwind, import the plain stylesheet and use the CSS variables directly:

```css
@import "pelen/themes/themes.css";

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
