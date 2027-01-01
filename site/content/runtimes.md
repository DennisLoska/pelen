# Runtimes

`@pelen/kit` runs on Node 22.13+, Bun 1.2+, and Deno 2.1+ with a Web-standard Core and four Host Entry Points. Every Entry Point below is checked against the Entry Point Manifest.

## Runtime matrix

Fifteen **Web Entry Points** rely strictly on Web-standard APIs (`fetch`, Web Streams, `AbortSignal`), keeping them portable across Node, Bun, Deno, and edge bundles without Node built-ins.
Four **Host Entry Points** (`ai/fs`, `chat/fs`, `eval/fs`, `system/native`) add filesystem, OS, and subprocess features for Node, Bun, and Deno.

| Entry Point | Kind | Needs | Node | Bun | Deno | Edge bundle |
| --- | --- | --- | --- | --- | --- | --- |
| `@pelen/kit` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/ai` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/ai/fs` | host | `fs` | ✓ | ✓ | ✓ | — |
| `@pelen/kit/themes` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/chat` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/chat/server` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/chat/fs` | host | `fs` | ✓ | ✓ | ✓ | — |
| `@pelen/kit/system` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/system/server` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/system/native` | host | `os`, `fs`, `child_process` | ✓ | ✓ | ✓ | — |
| `@pelen/kit/eval` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/eval/server` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/eval/fs` | host | `fs` | ✓ | ✓ | ✓ | — |
| `@pelen/kit/server` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/rpc` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/rpc/server` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/ui` | web | — | — | — | — | — |
| `@pelen/kit/skills` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/testing` | web | — | ✓ | ✓ | ✓ | ✓ |

The **Edge bundle** column records bundling without host built-ins. Execution depends on the destination runtime's Web APIs. Keep every Host Entry Point out of edge bundles.

`@pelen/kit/ui` runs in the browser. The package checks exercise it separately in a SolidJS app, so its row has no server or edge check marks.

## Environment and credentials

Provider keys resolve as explicit `apiKey`, then the Env Source, then an optional Credential Source. Without an explicit `env`, pelen reads `Deno.env`, then `process.env`, then `Bun.env`. Pass `env` explicitly where there is no process environment (Cloudflare Workers bindings): `pelen({ env, providers })` or `pelen().env(env)`.

The `EnvSource` type accepts any of the following inputs:

- an object read by name: `process.env`, `Bun.env`, or a Workers `env` bindings object;
- an object with `.get(name)`: `Deno.env` or a `Map`;
- a lookup function: `(name) => Deno.env.get(name)`.

A provider calls its `credentialSource` hook at request time after checking `apiKey` and the Env Source, so it picks up rotated secrets. The hook receives a `CredentialSourceContext` with the provider ID, provider kind, and effective Env Source.

```ts
import { openai, pelen, readEnv, type CredentialSource } from "@pelen/kit/ai";

const fromVault: CredentialSource = async ({ env }) => readEnv("VAULT_OPENAI_KEY", env);

const router = pelen().use(openai({ defaultModel: "gpt-6-luna", credentialSource: fromVault })).build();
```

When no key is found, behavior depends on whether the request is pinned:

- **Pinned requests** (setting `fallback: false`, or naming a `provider` or `model` without `fallback: true`): fail immediately with an `auth` `PelenError` whose `hint` lists the checked sources without ever exposing secret values.
- **Unpinned requests**: skip the unconfigured provider and, if no routes remain, fail with a `RoutesExhaustedError` (`code: "routes_exhausted"`, no `hint`) whose `attempts` record the route as skipped with reason `"unconfigured"`.

## Servers

Each server reads `OPENAI_API_KEY` from its Runtime's environment; never hard-code keys. The Node, Bun, and Deno examples bind `127.0.0.1` for local development; public deployments must pass `authorize` on `createChatHandler`.

### Node

```ts
import { createServer } from "node:http";
import { openai, pelen } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";

const MAX_BODY_BYTES = 1_000_000; // createChatHandler's default limits.maxBodyBytes

const handleChat = createChatHandler({
  router: pelen().use(openai({ defaultModel: "gpt-6-luna" })).build(),
  store: memorySessionStore(),
});

createServer(async (req, res) => {
  const abort = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) abort.abort(); // client left: cancel the model call
  });
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        res.writeHead(413, { connection: "close" }).end();
        return; // leaving the loop stops reading the body
      }
      chunks.push(chunk);
    }
    const response = await handleChat(
      new Request(`http://localhost${req.url}`, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
        signal: abort.signal,
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    for await (const chunk of response.body ?? []) res.write(chunk);
    res.end();
  } catch {
    // A dropped upload or a method Fetch rejects (such as TRACE) must not crash the process.
    if (!res.headersSent) res.writeHead(500, { connection: "close" }).end();
    else res.destroy();
  }
}).listen(3000, "127.0.0.1");
```

### Bun

```ts
import { openai, pelen } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";

const handleChat = createChatHandler({ router: pelen().use(openai({ defaultModel: "gpt-6-luna" })).build(), store: memorySessionStore() });
// Bun supplies this global.
declare const Bun: {
  serve(options: { hostname: string; port: number; idleTimeout: number; fetch: (req: Request) => Promise<Response> }): void;
};
Bun.serve({ hostname: "127.0.0.1", port: 3000, idleTimeout: 30, fetch: handleChat });
```

Bun closes idle connections after `idleTimeout` seconds (default `10`), while chat streams send a heartbeat every 15 seconds (`heartbeatMs`, default `15000`). Set `idleTimeout` above `heartbeatMs`, or lower `heartbeatMs` below `idleTimeout`.

### Deno

Run `deno add npm:@pelen/kit` to use the imports below. For a standalone script, use `npm:@pelen/kit/ai` and `npm:@pelen/kit/chat/server` directly.

```ts
import { openai, pelen } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";

const handleChat = createChatHandler({ router: pelen().use(openai({ defaultModel: "gpt-6-luna" })).build(), store: memorySessionStore() });
// Deno supplies this global.
declare const Deno: {
  serve(options: { hostname: string; port: number }, handler: (req: Request) => Promise<Response>): void;
};
Deno.serve({ hostname: "127.0.0.1", port: 3000 }, handleChat);
```

Run with `deno run --allow-net --allow-env=OPENAI_API_KEY server.ts`. Without env permission, keys read as missing: a pinned request fails with an `auth` error whose `hint` names `--allow-env=OPENAI_API_KEY`, whereas an unpinned request (such as this handler's default route) fails with `routes_exhausted` and no `hint`.

In either case, the chat client only receives `{"type":"error","code":"unavailable"}`; pass `onError` to `createChatHandler` to log the underlying cause on the server.

### Cloudflare Workers

This example uses a Worker Fetch export. See [How support is verified](#how-support-is-verified) for the scope of local testing.

```ts
import { memoryCooldownStore, openai, pelen, readEnv } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore, type ChatHandler, type ChatSessionStore } from "@pelen/kit/chat/server";

// Module scope: turns served by this isolate share sessions, the per-session turn lock and cooldowns.
const store: ChatSessionStore<string> = memorySessionStore();
const cooldowns = memoryCooldownStore();
const handlers = new WeakMap<object, ChatHandler>();

// Without `authorize`, anyone who finds the URL can spend your API key. Minimal shared-secret
// bearer check (`wrangler secret put CHAT_TOKEN`); verify per-user sessions or tokens in real apps.
function bearerAuth(env: Record<string, unknown>): (req: Request) => string | null {
  const token = readEnv("CHAT_TOKEN", env);
  return (req) => (token && req.headers.get("authorization") === `Bearer ${token}` ? "chat-client" : null);
}

function chatHandler(env: Record<string, unknown>): ChatHandler {
  let handleChat = handlers.get(env);
  if (handleChat === undefined) {
    const router = pelen({ env, cooldowns, providers: [openai({ defaultModel: "gpt-6-luna" })] });
    handleChat = createChatHandler({ router, store, authorize: bearerAuth(env) });
    handlers.set(env, handleChat);
  }
  return handleChat;
}

export default {
  fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    return chatHandler(env)(request);
  },
};
```

- **Keep the session store out of `fetch`:** a per-request store is empty on the next turn (`404 Chat session not found`). Because isolate memory is neither shared nor persistent across evictions, production Workers need a durable `ChatSessionStore` (for example KV, D1, or a Durable Object).
- **Pass secrets via `env` bindings:** configure the API key with `wrangler secret put OPENAI_API_KEY` so it arrives on `env`.
- **Authorize every request:** `authorize` rejects callers without the `CHAT_TOKEN` bearer with `401`. Return a per-user principal from real auth so users cannot read each other's sessions.
- **Cache the router and handler per `env`:** creating them inside `fetch` resets cooldowns and breaks per-session turn locking (`409` on concurrent turns).
- **Share cooldowns across requests:** instantiate `memoryCooldownStore()` at module scope and pass it as `cooldowns`, or back it with KV or D1 via a custom `CooldownStore`.

### Vercel

Use the Node.js runtime for this Next.js Route Handler. See the [Next.js runtime configuration](https://nextjs.org/docs/app/api-reference/file-conventions/route-segment-config#runtime).

```ts
import { openai, pelen, readEnv } from "@pelen/kit/ai";
import { createChatHandler, memorySessionStore } from "@pelen/kit/chat/server";

export const runtime = "nodejs";

// Without `authorize`, anyone who finds the URL can spend your API key. Minimal shared-secret
// bearer check (`CHAT_TOKEN`); verify per-user sessions or tokens in real apps.
const authorize = (req: Request): string | null => {
  const token = readEnv("CHAT_TOKEN");
  return token && req.headers.get("authorization") === `Bearer ${token}` ? "chat-client" : null;
};

const router = pelen().use(openai({ defaultModel: "gpt-6-luna" })).build();
const handleChat = createChatHandler({ router, store: memorySessionStore<string>(), authorize });

export const POST = (request: Request) => handleChat(request);
```

A memory-backed store only shares sessions within a single process. Use a durable `ChatSessionStore` for deployments that serve requests across instances.

## Host features

These four Host Entry Points run on Node, Bun, and Deno:

- `@pelen/kit/ai/fs`: `fileCooldownStore()`, `loadPromptFile()`, `loadPromptDir()`, and `openCodeAuthFile()` (pass it to `opencodeGo()` as `credentialSource: openCodeAuthFile()`).
- `@pelen/kit/chat/fs`: `fileAttachmentStore({ directory })` (atomic `PELENAT1` container files with constant-time principal isolation; use `memoryAttachmentStore()` or a durable object-store adapter on edge Runtimes).
- `@pelen/kit/eval/fs`: `fileEvalStore({ dir })`, plus `loadScorerDir()` and `loadDatasetDir()`, which import one scorer or dataset per file. Node before 22.18 needs `--experimental-strip-types` to import TypeScript files.
- `@pelen/kit/system/native`: `createNativeSystemProbe()` and `createNativeSystemSampler()`.

```ts
import { opencodeGo, pelen } from "@pelen/kit/ai";
import { fileCooldownStore, openCodeAuthFile } from "@pelen/kit/ai/fs";
import { createSystemHandler } from "@pelen/kit/system/server";
import { createNativeSystemSampler } from "@pelen/kit/system/native";

const router = pelen()
  .use(opencodeGo({ defaultModel: "glm-5.4", credentialSource: openCodeAuthFile() }))
  .cooldowns(fileCooldownStore())
  .build();

const handleSystem = createSystemHandler({ sampler: createNativeSystemSampler() });
```

On Deno, Host Entry Points require matching permission flags:

- **Filesystem helpers**: `--allow-read --allow-write --allow-env` for `fileCooldownStore()`, `--allow-read --allow-write` (or `--allow-read` for read-only access) for `fileAttachmentStore({ directory })`, and `--allow-read --allow-env=HOME,USERPROFILE` for the default `openCodeAuthFile()` path.
- **Native sampler (`--allow-sys`)**: required on every platform; without it, `sample()` rejects with `NotCapable` on `cpus`.
- **Native sampler subprocess metrics (`--allow-run --allow-env`)**: enables GPU probes (`nvidia-smi`, `rocm-smi`) everywhere, plus macOS memory, swap, and disks (`sysctl`, `vm_stat`, `iostat`, `df`). Without these flags, those probes are skipped (`gpus` and macOS `disks` stay empty, and macOS memory falls back to `node:os`).
- **Full Linux native reader (`--allow-all`)**: current Deno releases restrict `/proc` and `/sys` reads to `--allow-all`; narrower flags fall back to `node:os` CPU and memory figures without disks, swap, cache, or temperatures.

If you need telemetry in an edge or sandboxed runtime without host probes, use `createSystemSampler()` from `@pelen/kit/system/server`, which relies strictly on Web-standard APIs and accepts an explicit `SystemProbe`.

## How support is verified

- A boundary test walks every `web` Entry Point's imports, driven by the Entry Point Manifest, and fails on any host built-in or Node-only global.
- `npm run verify:package` packs the tarball and installs it into consumers on Node, Bun, and Deno, while a separate Solid consumer verifies `@pelen/kit/ui`.
- The edge check builds without Node built-ins under the `workerd` and `edge-light` resolution conditions and runs the bundles in a `node:vm` simulation with Web globals only. CI does not deploy those bundles to either provider.

A local smoke test of the packed `@pelen/kit` 0.2.0 passed routing, streaming chat, and eval in Miniflare using `workerd` 1.20260730.1 without Node compatibility flags. The Wrangler dry-run bundle also passed its smoke checks in the local runtime. See [Cloudflare's local development guide](https://developers.cloudflare.com/workers/local-development/).

In a local Vercel Edge simulation, streaming chat and eval execution failed because `AbortSignal.any` was missing in `@edge-runtime/vm` 5.0.0. Use the Node.js runtime on Vercel. See the [Edge Runtime VM documentation](https://edge-runtime.vercel.app/packages/vm).
