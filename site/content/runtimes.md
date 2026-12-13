# Runtimes

`@pelen/kit` runs on Node 22.13+, Bun 1.2+ and Deno 2.1+. The Web-standard Core uses APIs such as `fetch`, Web Streams and `AbortSignal`. Three Host Entry Points add filesystem, OS and subprocess features. The Entry Point Manifest records each classification and the matrix below is checked against it.

## Runtime matrix

| Entry Point | Kind | Needs | Node | Bun | Deno | Edge bundle |
| --- | --- | --- | --- | --- | --- | --- |
| `@pelen/kit` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/ai` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/ai/fs` | host | `fs` | ✓ | ✓ | ✓ | — |
| `@pelen/kit/themes` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/chat` | web | — | ✓ | ✓ | ✓ | ✓ |
| `@pelen/kit/chat/server` | web | — | ✓ | ✓ | ✓ | ✓ |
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

The `EnvSource` type accepts any of the following inputs.

- an object read by name: `process.env`, `Bun.env`, or a Workers `env` bindings object;
- an object with `.get(name)`: `Deno.env` or a `Map`;
- a lookup function: `(name) => Deno.env.get(name)`.

A provider calls its `credentialSource` hook at request time after checking `apiKey` and the Env Source, so it picks up rotated secrets. The hook receives a `CredentialSourceContext` with the provider ID, provider kind and effective Env Source.

```ts
import { openai, pelen, readEnv, type CredentialSource } from "@pelen/kit/ai";

const fromVault: CredentialSource = async ({ env }) => readEnv("VAULT_OPENAI_KEY", env);

const router = pelen().use(openai({ defaultModel: "gpt-6-luna", credentialSource: fromVault })).build();
```

When no key is found, a pinned request (one that sets `fallback: false` or names a `provider` or `model` without opting into `fallback: true`) fails with an `auth` `PelenError` whose `hint` names what was checked, without ever including secret values. An unpinned request skips the unconfigured provider and, once no route is left, fails with a `RoutesExhaustedError` (`code: "routes_exhausted"`, no `hint`) whose `attempts` record the route as skipped with reason `"unconfigured"`.

## Servers

Each server reads `OPENAI_API_KEY` from its Runtime's environment; never hard-code keys. The Node, Bun and Deno examples bind `127.0.0.1` for local development; public deployments must pass `authorize` on `createChatHandler`.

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

Bun closes a connection after `idleTimeout` seconds without traffic (default 10), while the chat stream sends a heartbeat every 15 seconds (`createChatHandler`'s `heartbeatMs`, default `15000`), so keep `idleTimeout` above the heartbeat interval or lower `heartbeatMs` below it.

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

Run with `deno run --allow-net --allow-env=OPENAI_API_KEY server.ts`. Without env permission, keys read as missing: a pinned request fails with an `auth` error whose `hint` names `--allow-env=OPENAI_API_KEY`, while an unpinned one, such as this handler's default route, fails with `routes_exhausted` and no `hint`. Either way the chat client only sees `{"type":"error","code":"unavailable"}`; pass `onError` to `createChatHandler` to log the cause on the server.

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

The session store must outlive a single request: a store created inside `fetch` is empty on the next turn, which then fails with `404 Chat session not found`. Memory is not shared across isolates and is lost when one is evicted, so production Workers need a durable `ChatSessionStore` (for example on KV, D1 or a Durable Object). Set the key with `wrangler secret put OPENAI_API_KEY`; it arrives on the `env` bindings object. `authorize` rejects requests without the `CHAT_TOKEN` bearer with `401`; every caller holding that token shares one session principal, so return a per-user principal from your real auth instead when users must not see each other's sessions. Build the router and handler once per `env`, not per request: a handler built inside `fetch` has its own per-session turn lock, so a concurrent turn on the same session is no longer rejected with `409`, and a router built there starts with empty cooldowns. Create `memoryCooldownStore()` at module scope and pass it as `cooldowns`, or pass a KV/D1-backed `CooldownStore`.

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
  .use(opencodeGo({ defaultModel: "glm-5.4", credentialSource: openCodeAuthFile() }))
  .cooldowns(fileCooldownStore())
  .build();

const handleSystem = createSystemHandler({ sampler: createNativeSystemSampler() });
```

On Deno, Host Entry Points need the matching permissions, for example `--allow-read --allow-write --allow-env` for `fileCooldownStore()` and `--allow-read --allow-env=HOME,USERPROFILE` for the default `openCodeAuthFile()` path. The native sampler needs:

- `--allow-sys` always: without it, `sample()` rejects with `NotCapable` on `cpus`.
- `--allow-run --allow-env` for metrics read from subprocesses: GPUs (`nvidia-smi`, `rocm-smi`) on every platform, and on macOS also memory, swap and disks (`sysctl`, `vm_stat`, `iostat`, `df`). Without them those probes are skipped: `gpus` and macOS `disks` are empty and macOS memory falls back to `node:os` figures.
- `--allow-all` for the full Linux reader: current Deno releases allow reading `/proc` and `/sys` only under `--allow-all`, so with narrower flags Linux falls back to `node:os` CPU and memory figures, without disks, swap, cache or temperatures.

`createSystemSampler()` in `@pelen/kit/system/server` uses Web-standard APIs and requires an explicit `SystemProbe`.

## How support is verified

- A boundary test walks every `web` Entry Point's imports, driven by the Entry Point Manifest, and fails on any host built-in or Node-only global.
- `npm run verify:package` packs the tarball and installs it into consumers on Node, Bun and Deno. The edge check builds without Node built-ins under the `workerd` and `edge-light` resolution conditions and runs the bundles in a `node:vm` simulation with Web globals only. CI does not deploy those bundles to either provider. The Solid consumer verifies `@pelen/kit/ui` separately.

A local smoke test of the packed `@pelen/kit` 0.2.0 passed routing, streaming chat and eval in Miniflare using `workerd` 1.20260730.1 without Node compatibility flags. The Wrangler dry-run bundle also passed its smoke checks in the local runtime. See [Cloudflare's local development guide](https://developers.cloudflare.com/workers/local-development/).

In a local Vercel Edge simulation, streaming chat and eval execution failed because `AbortSignal.any` was missing in `@edge-runtime/vm` 5.0.0. Use the Node.js runtime on Vercel. See the [Edge Runtime VM documentation](https://edge-runtime.vercel.app/packages/vm).

## Migrating from 0.1

Every moved export, including types, is listed below; the [CHANGELOG](https://github.com/DennisLoska/pelen/blob/main/CHANGELOG.md) has the full release notes.

| Before | After |
| --- | --- |
| `fileCooldownStore`, type `FileCooldownStoreOptions` from `@pelen/kit/ai` | same names from `@pelen/kit/ai/fs` |
| `loadPromptFile`, `loadPromptDir`, type `LoadPromptFileOptions` from `@pelen/kit/ai` | same names from `@pelen/kit/ai/fs` |
| `opencodeGo({ authFile })` or the implicit `~/.local/share/opencode/auth.json` lookup | `opencodeGo({ credentialSource: openCodeAuthFile({ path }) })`; `openCodeAuthFile` and type `OpenCodeAuthFileOptions` (new) from `@pelen/kit/ai/fs` |
| `fileEvalStore`, type `FileEvalStoreOptions` from `@pelen/kit/eval/server` | same names from `@pelen/kit/eval/fs` |
| `createNativeSystemProbe`, types `NativeSystemProbeDeps`, `ExecFileLike`, `ExecFileOptions`, `ExecFileResult`, `StatFsResult` from `@pelen/kit/system/server` | same names from `@pelen/kit/system/native` |
| `createSystemSampler()` without a `probe` | `createNativeSystemSampler()` (options type `CreateNativeSystemSamplerOptions`, new) from `@pelen/kit/system/native`, or `createSystemSampler({ probe })` |
