# Runtimes

`@pelen/kit` runs on Node 22+, Bun 1.2+, Deno 2.1+, Cloudflare Workers and Vercel Edge. Every `web` Entry Point uses only Web-standard APIs; three Host Entry Points add filesystem, OS and subprocess features on Node, Bun and Deno.

The `web` Entry Points form the Web-standard Core: they use only `fetch`, Web Streams, `crypto.randomUUID`, `AbortSignal`, `TextEncoder` and `URL`, so the same import works on every Runtime. A Host Entry Point needs one or more Host Capabilities (`fs`, `os`, `child_process`) and runs only where the host provides them. The Entry Point Manifest records each classification, and the matrix below is checked against it.

## Runtime matrix

| Entry Point | Kind | Needs | Node | Bun | Deno | Workers | Vercel Edge |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `@pelen/kit` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/ai` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/ai/fs` | host | `fs` | ✓ | ✓ | ✓ | — | — |
| `@pelen/kit/themes` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/chat` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/chat/server` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/system` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/system/server` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/system/native` | host | `os`, `fs`, `child_process` | ✓ | ✓ | ✓ | — | — |
| `@pelen/kit/eval` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/eval/server` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/eval/fs` | host | `fs` | ✓ | ✓ | ✓ | — | — |
| `@pelen/kit/rpc` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/rpc/server` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/ui` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/skills` | web | — | ✓ | ✓ | ✓ | ✓ | ✓ |

Workers means Cloudflare Workers with no compatibility flags. Never import a Host Entry Point from an edge bundle.

## Environment and credentials

Provider keys resolve as explicit `apiKey`, then the Env Source, then an optional Credential Source. Without an explicit `env`, pelen reads `Deno.env`, then `process.env`, then `Bun.env`. Pass `env` explicitly where there is no process environment (Cloudflare Workers bindings): `pelen({ env, providers })` or `pelen().env(env)`.

An Env Source is any of:

- an object read by name: `process.env`, `Bun.env`, or a Workers `env` bindings object;
- an object with `.get(name)`: `Deno.env` or a `Map`;
- a lookup function: `(name) => Deno.env.get(name)`.

A Credential Source is a lazy `credentialSource` hook on a provider, called at request time after `apiKey` and the Env Source, so rotated secrets are picked up:

```ts
import { openai, pelen, readEnv, type CredentialSource } from "@pelen/kit/ai";

const fromVault: CredentialSource = async ({ env }) => readEnv("VAULT_OPENAI_KEY", env);

const router = pelen().use(openai({ defaultModel: "gpt-4o-mini", credentialSource: fromVault })).build();
```

When no key is found, the auth error carries a `PelenError.hint` naming what was checked, without ever including secret values.

## Servers

Each server reads `OPENAI_API_KEY` from its Runtime's environment; never hard-code keys.

### Node

```ts
import { createServer } from "node:http";
import { openai, pelen } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";

const handleChat = createChatHandler({
  router: pelen().use(openai({ defaultModel: "gpt-4o-mini" })).build(),
  store: memorySessionStore(),
});

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const response = await handleChat(
    new Request(`http://localhost${req.url}`, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
    }),
  );
  res.writeHead(response.status, Object.fromEntries(response.headers));
  for await (const chunk of response.body ?? []) res.write(chunk);
  res.end();
}).listen(3000);
```

### Bun

```ts
import { openai, pelen } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";

const handleChat = createChatHandler({ router: pelen().use(openai({ defaultModel: "gpt-4o-mini" })).build(), store: memorySessionStore() });
Bun.serve({ port: 3000, fetch: handleChat });
```

### Deno

```ts
import { openai, pelen } from "npm:@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "npm:@pelen/kit/chat/server";

const handleChat = createChatHandler({ router: pelen().use(openai({ defaultModel: "gpt-4o-mini" })).build(), store: memorySessionStore() });
Deno.serve({ port: 3000 }, handleChat);
```

Run with `deno run --allow-net --allow-env=OPENAI_API_KEY server.ts`. Without env permission, keys read as missing and the auth error's `hint` names the `--allow-env=` flag.

### Cloudflare Workers

```ts
import { openai, pelen } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";

export default {
  fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    const router = pelen({ env, providers: [openai({ defaultModel: "gpt-4o-mini" })] });
    return createChatHandler({ router, store: memorySessionStore() })(request);
  },
};
```

No compatibility flags are required. Set the key with `wrangler secret put OPENAI_API_KEY`; it arrives on the `env` bindings object. Use `memoryCooldownStore()` or a KV/D1-backed `CooldownStore`.

### Vercel Edge

```ts
import { openai, pelen } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";

export const runtime = "edge";
const handleChat = createChatHandler({ router: pelen().use(openai({ defaultModel: "gpt-4o-mini" })).build(), store: memorySessionStore() });
export const POST = (request: Request) => handleChat(request);
```

## Host features (Node, Bun, Deno)

- `@pelen/kit/ai/fs`: `fileCooldownStore()`, `loadPromptFile()`, `loadPromptDir()`, and `openCodeAuthFile()` (pass it to `opencodeGo()` as `credentialSource: openCodeAuthFile()`).
- `@pelen/kit/eval/fs`: `fileEvalStore({ dir })`.
- `@pelen/kit/system/native`: `createNativeSystemProbe()` and `createNativeSystemSampler()`.

```ts
import { opencodeGo, pelen } from "@pelen/kit/ai";
import { fileCooldownStore, openCodeAuthFile } from "@pelen/kit/ai/fs";
import { createSystemHandler } from "@pelen/kit/system/server";
import { createNativeSystemSampler } from "@pelen/kit/system/native";

const router = pelen()
  .use(opencodeGo({ defaultModel: "glm-5", credentialSource: openCodeAuthFile() }))
  .cooldowns(fileCooldownStore())
  .build();

const handleSystem = createSystemHandler({ sampler: createNativeSystemSampler() });
```

On Deno, Host Entry Points need the matching permissions, for example `--allow-read --allow-write --allow-env` for `fileCooldownStore()` and `--allow-read --allow-env=HOME,USERPROFILE` for the default `openCodeAuthFile()` path.

`createSystemSampler()` in `@pelen/kit/system/server` is Web-standard and requires an explicit `probe`; on edge Runtimes, pass your own `SystemProbe`.

## How support is verified

- A boundary test walks every `web` Entry Point's imports, driven by the Entry Point Manifest, and fails on any host built-in or Node-only global.
- `npm run verify:package` packs the tarball and installs it into consumers on Node, Bun-only, Deno (`npm:` specifiers with `Deno.serve`) and an edge bundle built without Node built-ins.

## Migrating from 0.1

| Before | After |
| --- | --- |
| `fileCooldownStore` from `@pelen/kit/ai` | `fileCooldownStore` from `@pelen/kit/ai/fs` |
| `loadPromptFile`, `loadPromptDir` from `@pelen/kit/ai` | same names from `@pelen/kit/ai/fs` |
| `opencodeGo({ authFile })` or implicit `~/.local/share/opencode/auth.json` | `opencodeGo({ credentialSource: openCodeAuthFile({ path }) })` |
| `fileEvalStore` from `@pelen/kit/eval/server` | `fileEvalStore` from `@pelen/kit/eval/fs` |
| `createNativeSystemProbe` from `@pelen/kit/system/server` | `createNativeSystemProbe` from `@pelen/kit/system/native` |
| `createSystemSampler()` without a probe | `createNativeSystemSampler()` from `@pelen/kit/system/native`, or `createSystemSampler({ probe })` |
