# ADR-0015: Web-standard Core and Capability-named Host Entry Points

`@pelen/kit` runs on every supported Runtime (Node, Bun, Deno, Cloudflare Workers without `nodejs_compat`, Vercel Edge). Every `web` Entry Point uses only Web-standard APIs (`fetch`, Web Streams, `crypto.randomUUID`, `AbortSignal`, `TextEncoder`/`TextDecoder`, `URL`). Features that need a filesystem, OS or subprocess move to capability-named Host Entry Points (`@pelen/kit/ai/fs`, `@pelen/kit/eval/fs`, `@pelen/kit/system/native`) that run on Node, Bun and Deno. An Entry Point Manifest (`scripts/lib/entry-points.mjs`) classifies every Entry Point as `web` or `host`, and environment access goes through one Env Source seam (`src/ai/env.ts`).

**Status:** accepted

**Considered Options:**
- **Export conditions (`node`/`bun`/`deno`/`workerd`/`edge-light`/`browser`) swapping implementations per runtime:** Rejected. TypeScript sees one `types` set, so edge builds compile against APIs that throw at runtime, and condition sets differ across wrangler, Vercel, esbuild, Deno, Bun and Vitest, so a missing condition silently ships the wrong build.
- **One aggregated host Entry Point (`@pelen/kit/node`):** Rejected. It mixes areas (importing the cooldown store loads eval and system code), collapses the import-direction matrix, and the name misleads because Bun and Deno run these modules natively.
- **Runtime-named suffixes (`*/node`, `*/host`):** Rejected. `node` is inaccurate for Bun and Deno; `host` says nothing about what is required.
- **Lazy `import("node:…")` inside core functions with compatibility re-exports:** Rejected. Bundlers resolve literal dynamic imports, so edge bundles still fail, and the core stays tainted.
- **Capability-named Host Entry Points per area plus an Entry Point Manifest (chosen):** Plain subpath exports resolve identically everywhere; a missing export is a compile error on every runtime; each host area is one row in the boundary matrix; one manifest row classifies each new Entry Point.

**Consequences:**
- The Testing Kit from ADR-0014 is a web Entry Point. Its Router and credential dependencies no longer need Node built-ins.
- Breaking 0.x moves: `fileCooldownStore`, `loadPromptFile` and `loadPromptDir` move to `@pelen/kit/ai/fs`; `fileEvalStore` moves to `@pelen/kit/eval/fs`; `createNativeSystemProbe` moves to `@pelen/kit/system/native`, which adds `createNativeSystemSampler`; `createSystemSampler` requires an explicit `probe`. `CHANGELOG.md` and the Runtimes docs page carry the migration table.
- The core never reads files implicitly. OpenCode Go's `auth.json` fallback becomes an opt-in Credential Source (`credentialSource: openCodeAuthFile()` from `@pelen/kit/ai/fs`); `OpenCodeGoConfig.authFile` is removed (typed `never`, rejected at runtime with a migration message).
- Credentials resolve as explicit `apiKey`, then the Env Source (`process.env`, `Bun.env`, `Deno.env`, Workers bindings via `pelen({ env })`), then an optional Credential Source. Only `src/ai/env.ts` may reference runtime env globals.
- `tests/boundaries.test.ts` derives areas from the manifest, forbids `node:*` and built-in imports in `web` areas, forbids Node globals there through a type-checker scan, and forbids `web` areas from importing `host` areas.
- CI runs the test suite on Node 22/24, Bun and Deno, and `verify:package` proves Bun-only, Deno and edge consumers of the packed tarball, each failing on a leaked Node built-in.
- Amends ADR-0004 (file cooldown store location), ADR-0010 (native probe location and sampler default) and ADR-0013 (`fileEvalStore` location).
