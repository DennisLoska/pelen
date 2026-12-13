# Changelog

All notable changes to `@pelen/kit` are documented here. Releases are published from `vX.Y.Z` tags; see [GitHub Releases](https://github.com/DennisLoska/pelen/releases).

## Unreleased

### Breaking changes

`@pelen/kit` is runtime-agnostic: every `web` Entry Point (the Web-standard Core) runs on Node 22+, Bun, Deno, Cloudflare Workers (no `compatibility_flags` needed) and Vercel Edge. Filesystem, OS and subprocess features moved to three Host Entry Points that run on Node, Bun and Deno. The package now publishes 18 Entry Points (15 `web`, 3 `host`). See [Runtimes](https://pelen.dev/runtimes) and [ADR-0015](docs/adr/0015-web-standard-core-and-capability-named-host-entry-points.md).

| Before | After |
| --- | --- |
| `fileCooldownStore`, type `FileCooldownStoreOptions` from `@pelen/kit/ai` | same names from `@pelen/kit/ai/fs` |
| `loadPromptFile`, `loadPromptDir`, type `LoadPromptFileOptions` from `@pelen/kit/ai` | same names from `@pelen/kit/ai/fs` |
| `opencodeGo({ authFile })` or the implicit `~/.local/share/opencode/auth.json` lookup | `opencodeGo({ credentialSource: openCodeAuthFile({ path }) })`; `openCodeAuthFile` and type `OpenCodeAuthFileOptions` (new) from `@pelen/kit/ai/fs` |
| `fileEvalStore`, type `FileEvalStoreOptions` from `@pelen/kit/eval/server` | same names from `@pelen/kit/eval/fs` |
| `createNativeSystemProbe`, types `NativeSystemProbeDeps`, `ExecFileLike`, `ExecFileOptions`, `ExecFileResult`, `StatFsResult` from `@pelen/kit/system/server` | same names from `@pelen/kit/system/native` |
| `createSystemSampler()` without a `probe` | `createNativeSystemSampler()` (options type `CreateNativeSystemSamplerOptions`, new) from `@pelen/kit/system/native`, or `createSystemSampler({ probe })` |

- The core never reads files implicitly: OpenCode Go's `auth.json` fallback is now opt-in via `credentialSource: openCodeAuthFile()`. Passing `authFile` is a type error (`never`) and is rejected at runtime with a migration message.
- `createSystemSampler` in `@pelen/kit/system/server` requires an explicit `probe`.
- `@pelen/kit/ai`, `@pelen/kit/chat/server`, `@pelen/kit/system/server`, `@pelen/kit/eval/server` and `@pelen/kit/rpc/server` are Web-standard: none imports `node:*` built-ins or references Node globals, so Cloudflare Workers no longer need `nodejs_compat`.

### Added

- [Pelen Server](https://pelen.dev/server) (`@pelen/kit/server`) composes chat, settings, telemetry, evaluations and Custom Routes in one Fetch handler. The `pelen create` CLI scaffolds a Starter App for Node, Bun or Deno.

- `@pelen/kit/testing` runs the real router with scripted providers and a Test Clock on every supported Runtime. Inject a `Clock` into the router and share its time source with in-memory cooldown and chat session stores.

- Host Entry Points `@pelen/kit/ai/fs` (Host Capability `fs`), `@pelen/kit/eval/fs` (`fs`) and `@pelen/kit/system/native` (`os`, `fs`, `child_process`), classified in the Entry Point Manifest (`scripts/lib/entry-points.mjs`).
- Env Source: `readEnv(name, env)`, the `EnvSource` type, `RouterConfig.env`, `pelen().env(env)` and per-provider `env`. An Env Source is a record (`process.env`, `Bun.env`, Workers bindings), an object with `.get(name)` (`Deno.env`, a `Map`) or a lookup function. Without one, pelen reads `Deno.env`, then `process.env`, then `Bun.env`.
- Credential Source: lazy per-provider `credentialSource` (`CredentialSource`, `CredentialSourceContext`), consulted at request time after `apiKey` and the Env Source; `openCodeAuthFile()` in `@pelen/kit/ai/fs`.
- `PelenError.hint`: missing-key `auth` errors name the checked sources (never secret values), such as `--allow-env=OPENAI_API_KEY` on Deno.
- `createNativeSystemSampler` and `CreateNativeSystemSamplerOptions` in `@pelen/kit/system/native`.
- Runtimes docs page at https://pelen.dev/runtimes with a manifest-checked runtime matrix and per-Runtime server examples.

### Runtime support

- Node 22.13+, Bun 1.2+, Deno 2.1+, Cloudflare Workers and Vercel Edge for every `web` Entry Point; Node, Bun and Deno for Host Entry Points.
- `tests/boundaries.test.ts` fails on any `node:*`/built-in import or Node global in a `web` Entry Point (`src/ai/env.ts` is the sole env-global exemption).
- `npm run verify:package` installs the packed tarball into Bun-only, Deno and edge (Web-globals-only) consumers; select them with `--runtimes=bun,deno,edge`, fail on a missing binary with `--require-runtimes`, skip the standard consumers with `--runtime-only`. `npm run test:deno` and `bun --bun run test:bun` run the Node test project on Deno and Bun.
- On Bun, serve chat with `Bun.serve({ idleTimeout: 30, fetch })`: Bun's default 10-second idle timeout is shorter than the 15-second chat heartbeat.
