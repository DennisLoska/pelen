# ADR-0014: Docs↔code sync through Docs Drift Gates and Known Models

`pelen` keeps docs and code in sync by **checking**, not generating. A pluggable Docs Corpus (site pages, `components.json`, skills, README, GLOSSARY, AGENTS, code strings, and later generated references) is evaluated by pure Docs Drift Gates through `npm run docs:check`. The gates run in CI on every PR and push, and weekly against `main` and the live pelen.dev. Model IDs in docs come from Known Models (`KNOWN_MODELS` in `@pelen/kit/ai`, defined in the zero-import `src/ai/models.ts`). `ModelId<P>` is `CurrentModelId<P> | (string & {})`, so editors complete only Current Model IDs while any string still compiles, and deprecated or retired `KnownModelId` keys carry `@deprecated` JSDoc naming their replacement.

**Status:** accepted

**Considered Options:**
- **All checks as vitest assertions:** Rejected. Hand-maintained lists drift themselves, assertion diffs are not fix instructions, there is no JSON output for the weekly issue, and no live-site check.
- **Docs generated from templates/include directives:** Rejected for #85. It churns authoring, the renderer, `llms*.txt` and the skills bundle, and prose claims stay unchecked. It remains the model for #83's generated API reference, which plugs in as a corpus provider and a generator in `scripts/lib/docs-sync/config.mjs` without gate edits.
- **Twoslash-style hidden snippet preludes:** Rejected. They need renderer, llms and skills changes, and readers would see code that differs from what was checked.
- **"Model Registry" naming:** Rejected. GLOSSARY already rejects "Registry" as a synonym for Catalog, so the static lifecycle table is named Known Models.
- **Strict model-ID type mode (`PelenTypeConfig` augmentation):** Deferred. The `model-ids` text scan already catches every literal in docs.
- **Running the live pelen.dev comparison on every PR:** Rejected. CDN propagation makes it flaky and PRs must not depend on the network.
- **Docs Drift Gates + Docs Corpus + Known Models (chosen):** One CLI (`scripts/docs-check.mjs`) runs pure gates over one injected context and reports Docs Findings with `file:line` and a concrete fix, as text, GitHub annotations or JSON.

**Consequences:**
- The gate inputs are data-driven. Entry Points come from `package.json#exports`; Chat Events, themes, tokens and UI components come from the code. No gate, test or config hard-codes an Entry Point list, so new Entry Points, Chat Events, themes, tokens and UI components fail CI until `skills/`, the site and `GLOSSARY.md` cover them.
- Every ts/tsx/js/jsx fence and every `components.json` usage type-checks against built public types. Fences are isolated by default. Fence Directives after the language are the only escape hatches: `ts continue` joins a fence to the previous one as a Snippet Chain, and `ts no-check: <reason>` skips the Snippet Check with a reviewed reason.
- Deprecated and retired model IDs are never suggested by editors, and docs naming them fail `docs:check`. Intentional historical mentions use a reasoned `docs-check-ignore model-ids: <reason>` marker.
- The Docs Baseline (`scripts/lib/docs-sync/baseline.json`) records undocumented exports and unlisted UI components. It can only shrink: `--prune-baseline` removes resolved entries, and new debt is never added to it.
- CI runs `npm run docs:check -- --format github` on the Node 24 leg only (`if: matrix.node-version == 24`), adding about 15 s. The Node 22 leg still runs the real-repo green test through `npm test`.
- The `site-live` gate is opt-in through `--live`. It runs only in the weekly `docs-drift.yml` workflow, never in PR CI or `npm test`, and its fetch is injected so tests never touch the network.
- The weekly `docs-drift.yml` workflow runs on `main` with only `github.token` and files one deduplicated `docs-drift` issue, the Docs Drift Report. It comments when the finding fingerprint changes and closes the issue once a run is green.
- `KNOWN_MODELS` must be edited when vendors change lifecycles. The weekly job catches passed `retiresOn` dates but not unannounced vendor changes (follow-up: live catalog diff).
