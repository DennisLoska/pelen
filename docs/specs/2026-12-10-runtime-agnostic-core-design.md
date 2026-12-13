# Runtime-agnostic core: Node, Bun, Deno and edge (issue #87)

auto-approve: true ("The user has pre-approved all designs, specs and plans for this issue" — /home/dennis/work/pelen-dx/PROTOCOL.md, oneshot T3)

Risk tier: T3 (public architectural boundary, breaking 0.x API moves).

## Problem

`@pelen/kit/ai` (and therefore the root Entry Point, `eval/server`, `rpc/server`) imports Node built-ins at module scope: `node:crypto` in the router, `node:fs`/`node:os`/`node:path` in OpenCode credential lookup, prompt loaders and the file cooldown store, `node:perf_hooks` in the file lock, plus `Buffer` and `process.*` globals in eval. Edge runtimes without Node compatibility (Cloudflare Workers without `nodejs_compat`, Vercel Edge) cannot load them; the README tells Workers users to enable `nodejs_compat`. CI proves Node and partially Bun, never Deno or edge. Empirical probe (2026-12-10): esbuild `platform: "neutral"` with `workerd`/`browser` conditions fails `@pelen/kit/ai` on six unresolvable built-ins, while `chat`, `chat/server`, `themes` and the `openai` SDK already bundle cleanly.

## Goal

pelen is runtime-agnostic; Node is one supported Runtime among Node, Bun, Deno, Cloudflare Workers and Vercel Edge. Every `web` Entry Point (router, providers, transports, tools, agents, guardrails, prompt templating, usage ledgers, chat/system/eval engines and handlers, RPC, UI, themes, skills) uses only Web-standard APIs. Features that genuinely need a filesystem, OS or subprocess live in capability-named Host Entry Points that run on Node, Bun and Deno.

## Approaches considered

- **(A) Capability-named Host Entry Points per area + Entry Point Manifest (chosen).** `@pelen/kit/ai/fs`, `@pelen/kit/eval/fs`, `@pelen/kit/system/native`. Plain subpath exports resolve identically in every bundler/runtime; a missing export is a compile error everywhere; each host area is one row in the boundary matrix; siblings (#84 `server`, #86 `testing`) classify with one manifest line.
- **(B) One aggregated host Entry Point (`@pelen/kit/node`).** One import site, but it mixes areas (importing the cooldown store loads eval and system code), collapses the import-direction matrix, and "node" misleads because Bun and Deno run it natively.
- **(C) package.json export conditions (`node`/`bun`/`deno`/`workerd`/`edge-light`/`browser`).** Nothing moves, but TypeScript sees one `types` set, so edge builds compile against APIs that throw at runtime; condition sets differ across wrangler, Vercel, esbuild, Deno, Bun and Vitest, so a missing condition silently ships the wrong build. Rejected.

Naming: capability names (`fs`, `native`) say what is required, match ADR-0010's "native probe" vocabulary, and stay true on Bun/Deno. Recorded in ADR-0015.

## Design

### 1. Entry Point Manifest

New `scripts/lib/entry-points.mjs` exports `ENTRY_POINTS: EntryPointSpec[]` with `{ specifier, srcDir, runtime: "web" | "host", capabilities?: string[] }`. It is the single source of truth for: the boundary test's area model, the `package.json#exports` sync test (non-CSS, non-`package.json` keys must equal manifest specifiers; every `srcDir` exists), `verify-package.mjs` dist graph checks and runtime consumers, and the docs runtime matrix test.

17 Entry Points (14 → 17):

| specifier | srcDir | runtime |
| --- | --- | --- |
| `.` | `index.ts` | web |
| `./ai` | `ai` | web |
| `./ai/fs` | `ai/fs` | host (`fs`) |
| `./themes` | `themes` | web |
| `./chat` | `chat` | web |
| `./chat/server` | `chat/server` | web |
| `./system` | `system` | web |
| `./system/server` | `system/server` | web |
| `./system/native` | `system/native` | host (`os`, `fs`, `child_process`) |
| `./eval` | `eval` | web |
| `./eval/server` | `eval/server` | web |
| `./eval/fs` | `eval/fs` | host (`fs`) |
| `./rpc` | `rpc` | web |
| `./rpc/server` | `rpc/server` | web |
| `./ui` | `ui` | web |
| `./skills` | `skills` | web (pure generated data; its `node:*` allowance is removed) |
| `./testing` | `testing` | web (relative leaf imports only) |

Classification rule: an Entry Point is `web` unless it needs a host built-in. A `host` Entry Point lives in `src/<area>/<capability>/`, may import its parent area(s) and `node:*`, and is never imported by a `web` area.

### 2. Moves (breaking, 0.x)

| From | To | Export |
| --- | --- | --- |
| `src/ai/cooldowns/file.ts`, `lock.ts` | `src/ai/fs/cooldowns/{file,lock}.ts` | `fileCooldownStore`, `FileCooldownStoreOptions` from `@pelen/kit/ai/fs` |
| `src/ai/prompts/loaders.ts` | `src/ai/fs/prompts.ts` | `loadPromptFile`, `loadPromptDir` (+ option types) from `@pelen/kit/ai/fs` |
| `credentials.ts` auth.json reader + home-dir resolution | `src/ai/fs/opencode-auth.ts` | `openCodeAuthFile(options?: { path?: string })` returning a `CredentialSource`, from `@pelen/kit/ai/fs` |
| `src/eval/server/stores/file.ts` | `src/eval/fs/file-store.ts` | `fileEvalStore`, `FileEvalStoreOptions` from `@pelen/kit/eval/fs` |
| `src/system/server/{probe,os-utils,macos,linux,gpu}.ts` | `src/system/native/*` | `createNativeSystemProbe` (+ options/types) and new `createNativeSystemSampler(options?)` from `@pelen/kit/system/native` |

Compatibility re-exports are impossible without re-tainting the core (static re-exports import `node:*`; literal dynamic imports are still resolved by esbuild/wrangler). Instead:

- `OpenCodeGoConfig.authFile` becomes `authFile?: never` with a `@deprecated` TSDoc pointing to `credentialSource: openCodeAuthFile({ path })`; JS callers passing it get a `PelenError` with a migration message at router construction.
- `createSystemSampler(options)` in `system/server` requires `options.probe`; calling it without one throws `TypeError("createSystemSampler requires a probe. On Node/Bun/Deno use createNativeSystemSampler() from \"@pelen/kit/system/native\"; on edge runtimes pass a custom SystemProbe.")`.
- A new root `CHANGELOG.md` (`## Unreleased`) carries a migration table; the Runtimes docs page repeats it.

### 3. Env seam (`src/ai/env.ts`, public via `@pelen/kit/ai`)

```ts
export type EnvSource = object | ((name: string) => string | undefined); // object: records, interface-typed Workers bindings, or `.get(name)` objects (Map, Deno.env)
export function readEnv(name: string, source?: EnvSource): string | undefined;
export type CredentialSource = (context: CredentialSourceContext) => string | undefined | Promise<string | undefined>;
export interface CredentialSourceContext { provider: string; kind: ProviderConfig["kind"]; env: EnvSource | undefined }
```

- `readEnv` returns trimmed non-empty strings only, ignores non-string record values (Workers KV/D1 bindings), never throws, and never caches (rotated secrets are seen).
- The record arm is typed `object` (not an index-signature record) so interface-typed Workers `Env` bindings type-check; objects without a string property for `name` but with a `get` function (a `Map`, `Deno.env`) are read via `get(name)`. Missing-key hints surface through Router errors (pinned routes and transport failures keep `hint`).
- With an explicit `source`, only that source is read. Without one, detection order is `globalThis.Deno?.env?.get(name)` (try/catch; `NotCapable`/`PermissionDenied` → `undefined`, remembered for diagnostics), then `globalThis.process?.env?.[name]` (Node, Bun, Vercel Edge, Workers with compat), then `globalThis.Bun?.env?.[name]`.
- Accessed through `globalThis` with local structural types; `src/ai/env.ts` is the only web file allowed to reference `process`/`Deno`/`Bun`.
- Internal helper `withProcessEnvMasked(name, fn)` replaces the inline `process.env.OPENAI_CUSTOM_HEADERS` juggling in `openai-chat.ts` (restore in `finally`).
- Plumbing: `RouterConfig.env?: EnvSource` (+ builder `.env(source)` if the builder pattern exists for other config), `SharedProviderConfig.env?: EnvSource` (overrides the router's), `SharedProviderConfig.credentialSource?: CredentialSource`; `resolveCredential(config, options?: { env?: EnvSource })` is internal (`@internal`; it was never exported from `@pelen/kit/ai`).
- Credential order for keyed providers: explicit `apiKey` → `readEnv(<VAR>, env)` → `credentialSource?.(context)`. Core never reads files: OpenCode Go users on Node/Bun/Deno opt in with `opencodeGo({ credentialSource: openCodeAuthFile() })`.
- Missing key keeps today's behavior (availability `false`; transport creation throws `PelenError` kind `auth`, so ADR-0002 classification is unchanged) but the error message lists the checked sources by name only (never values), including a Deno `--allow-env=<VAR>` hint when access was denied and, for OpenCode Go, the `openCodeAuthFile()` migration hint. The message is never forwarded to chat clients (existing `toChatError` sanitization).

### 4. Web API replacements

- `randomUUID` (router, eval engine, eval store helpers) → `globalThis.crypto.randomUUID()`.
- `Buffer.concat/byteLength` (`eval/server/http.ts`, `targets.ts`) → new `src/eval/server/body.ts`: `readTextCapped(source: Request | Response, maxBytes, onOverflow)` streaming through `TextDecoder({ stream: true })` with a running byte total, and `utf8ByteLength(text)`.
- `perf_hooks`, `process.pid`, `os`, `fs` remain only inside host areas.

### 5. Enforcement

- `tests/boundaries.test.ts` derives areas from the manifest (longest `srcDir` prefix wins). `node:*` and bare built-in names (`module.builtinModules`) are allowed only in `host` areas, including type-only imports. New `internalAllowed` rows: `ai/fs → [ai, ai/fs]`, `eval/fs → [eval, eval/server, eval/fs]`, `system/native → [system, system/server, system/native]`; generic rule: no `web` area imports a `host` area.
- Node-globals scan via the TypeScript checker (one `ts.Program`, `types: ["node"]`): in `web` files, any identifier whose declarations all live under `@types/node/` and none in `lib.*.d.ts` is a violation (`process`, `Buffer`, `setImmediate`, `__dirname`, `require`, `global`, `NodeJS.*`). Exemption: `src/ai/env.ts` only. Fixture tests prove detection and shadowing behavior.
- A shrinking `KNOWN_VIOLATIONS` ledger lets the stricter test land first; a stale entry fails the test; the ledger is empty at the end (acceptance).
- `tsconfig.web.json` (`types: []`, `lib: [ES2022, DOM, DOM.Iterable]`, web `srcDir`s except `ui`) is type-checked by `npm run typecheck` (the `openai` declarations reference no Node types).
- `scripts/lib/import-graph.mjs`: dependency-free walker over tsc-emitted ESM (static `import`/`export … from`, literal `import()`), resolving package `exports` for given conditions; fails on any `node:*` or built-in; does not descend into `openai`/peers. Used by `verify-package.mjs` for every `web` Entry Point (JS and `.d.ts`: no `node:` and no `reference types="node"`) and copied into the Bun/Deno consumers, where entry resolution uses the runtime's own `import.meta.resolve`. A canary fixture importing `node:fs` must fail.

### 6. Tests on every runtime (CI)

- Node 22 and 24: unchanged `test:coverage` matrix.
- Bun: existing `bun --bun run test:bun` (vitest `node` project).
- Deno (new job): `deno run -A npm:vitest run --project node` (probe: 1264/1265 pass). The one failure is `tests/ai/security.test.ts` spawning `process.execPath --input-type=module -e`; it becomes runtime-aware via a small `tests/helpers/runtime.ts` (`currentRuntime()`, script-runner args for node/bun/deno) so it runs on all three.

### 7. Tarball consumers (`scripts/verify-package.mjs`)

Flags: `--runtimes=<bun,deno,edge>` (default: every runtime whose binary exists; edge needs only Node), `--require-runtimes` (missing binary fails; CI sets it), `--runtime-only` (skip the standard consumers so the Bun/Deno jobs do not repeat them); `--bun` remains an alias for `--runtimes=bun`. Servers bind `127.0.0.1` on port 0 only.

A shared smoke module `scripts/consumers/runtime-smoke.mjs` (imports only `@pelen/kit/*` web Entry Points) exercises: router + `openai` provider with an injected `fetch` returning canned SSE and an explicit `env`; `createChatHandler` SSE round-trip; `createEvalHandler` body cap with multi-byte input; `createSystemHandler` with a fake probe; `readEnv` with an explicit source; asserts a canary key never appears in responses.

- **Edge** (Node job): install tarball (+ `openai`, `zod`, `@trpc/*`) in a temp dir; `worker.mjs` imports every `web` Entry Point except `ui` and exports `{ fetch(request, env) }` backed by the smoke handlers. esbuild bundles it twice (`platform: "neutral"`, no externals, `mainFields: ["module","main"]`, conditions `["workerd","worker","browser","import","default"]` and `["edge-light","browser","import","default"]`); any built-in is a resolve error. The bundle then runs in a `node:vm` context exposing only Web globals (no `process`, `Buffer`, `require`, `global`, `setImmediate`); a leaked global throws. Canary: a fixture importing `node:fs` must fail the bundle.
- **Bun-only** (Bun job): `bun install` of the tarball with a `PATH` whose first entry has a `node` stub exiting 97 (any Node fallback fails); import-graph walk under Bun; `Bun.serve({ port: 0 })` serving the chat handler, fetch round-trip, run the smoke.
- **Deno** (Deno job): install the tarball into `node_modules` (`npm install` + `deno.json { "nodeModulesDir": "manual" }`; probe-verified offline resolution of `npm:@pelen/kit/*`), `server.ts` importing `npm:@pelen/kit/chat/server` and `npm:@pelen/kit/ai`, import-graph walk under Deno (`deno info` does not traverse npm internals, so it is not the leak signal), `Deno.serve({ port: 0, hostname: "127.0.0.1" })` round-trip run with `--allow-net=127.0.0.1 --allow-read --deny-env --deny-write --deny-run --deny-ffi --deny-sys` and explicit `env`, then once more with `--allow-env=OPENAI_API_KEY` to prove detected env.

Each consumer's canary proves its detector fails on a leak.

### 8. CI, metadata

- `ci.yml`: `node` job adds `verify:package -- --runtimes=edge --require-runtimes` (edge folded into the existing invocation); `bun` job uses `--runtimes=bun --require-runtimes --runtime-only`; new `deno` job (setup-node for `npm ci`/build, `denoland/setup-deno@v2` with `deno-version: v2.x`, vitest on Deno, `verify:package -- --runtimes=deno --require-runtimes --runtime-only`). `release.yml` mirrors the runtime verification. `tests/workflows.test.ts` asserts all of it.
- `package.json`: `engines` `{ "node": ">=22.13.0", "bun": ">=1.2.0", "deno": ">=2.1.0" }`; keywords add `bun`, `deno`, `cloudflare-workers`, `edge`; 3 new `exports`.

### 9. Docs

- `docs/adr/0015-web-standard-core-and-capability-named-host-entry-points.md`; "Amended by ADR-0015" notes on ADR-0004, ADR-0010, ADR-0013 (fileEvalStore moved).
- `site/content/runtimes.md` (registered in `siteRoutes` and the docs registry): runtime × Entry Point matrix checked against the manifest by a test; copy-paste servers for Node (`node:http` Fetch adapter), Bun (`Bun.serve`), Deno (`Deno.serve` with `--allow-env=` note), Cloudflare Workers (`export default { fetch(req, env) }`, `pelen({ env })`, no compatibility flag), Vercel Edge (`export const runtime = "edge"`); host features section; migration table.
- README: runtime matrix replaces the `nodejs_compat` note; Entry Point list → 17; link Runtimes.
- `site/content/{ai,chat,system,eval,rpc,agents,getting-started}.md`: new import paths, `createNativeSystemSampler`, `credentialSource`, `env`. `tests/site/site-docs.test.ts` flips the `nodejs_compat` assertion (chat docs must not require it).
- `skills/pelen`, `pelen-ai`, `pelen-chat`, `pelen-eval`: runtime rules and new subpaths (each < 12 KB); regenerate `src/skills/data.ts`.
- `GLOSSARY.md`: Runtime, Web-standard Core, Host Entry Point, Host Capability, Entry Point Manifest, Env Source, Credential Source; Entry Point and CooldownStore entries updated.
- `AGENTS.md`: Entry Point count/list (17), new invariants (web areas: no `node:*`, no Node globals except `src/ai/env.ts`; host areas `ai/fs`, `eval/fs`, `system/native` may import `node:*` and their parent areas; no web area imports a host area), manifest pointer.
- `demo/` and `site/` imports move to the new specifiers (`site/tsconfig.json` paths + any vite aliases).

## Error handling

Missing credentials: named-source diagnostics, never values. Deno env permission denial: `undefined`, never a crash, surfaced as a hint. Missing sampler probe: `TypeError` with migration hint. Legacy `authFile`: compile error plus runtime `PelenError`. Body caps: streaming byte count with exact boundary behavior (cap passes, cap+1 → 413).

## Testing

TDD per unit: `readEnv` (record, function, non-string bindings, trimming, explicit-source authority, throwing Deno stub, no globals); credential order and "core never reads auth.json" (temp `HOME` with an `auth.json`); `openCodeAuthFile`; diagnostics never contain values; `authFile` compile/runtime errors; `withProcessEnvMasked` restore-on-throw; `readTextCapped`/`utf8ByteLength` (split multi-byte chunk, exact cap, cap+1); sampler probe requirement and `createNativeSystemSampler`; router UUID via `globalThis.crypto`; boundary fixtures; manifest↔exports sync; import-graph canary and conditions; each consumer's canary.

## Acceptance

- No `node:*` import or Node global outside the designated host modules (boundary test; ledger empty).
- CI runs tests on Node 22/24, Bun and Deno and verifies Bun-only, Deno and edge consumers of the packed tarball.
- README no longer requires `nodejs_compat` for the router or chat handler on Workers.
- ADR-0015, Runtimes page, skills, glossary, AGENTS.md and CHANGELOG updated.
- `npm run typecheck && npm run lint && npm run test && npm run verify:package && npm run site:build` green locally and in CI. New/moved public APIs carry full TSDoc (summary, `@param`, `@returns`, `@throws`, `@default`, compiling `@example`).

## Assumptions (derived under auto-approve)

- Breaking moves are acceptable (0.x) with CHANGELOG + docs migration; no compatibility shims that re-taint the core.
- Vercel Edge populates `process.env`; Workers pass `env` explicitly (or `import { env } from "cloudflare:workers"`).
- `wrangler` is not added as a devDependency (only run via npx for deploys); esbuild neutral bundling + a Web-globals-only `vm` run is the edge proof.
- CI runs current Bun and Deno 2.x; `engines` floors are `bun >=1.2.0`, `deno >=2.1.0`.
- The manifest includes the Testing Kit from #86. A future `server` Entry Point (#84) needs its own row.

## Out of scope (follow-up issues if needed)

Running `dom`/`ui` jsdom Vitest projects under Bun/Deno; a real `workerd` runtime job; Deno-native (`jsr:`) publishing.
