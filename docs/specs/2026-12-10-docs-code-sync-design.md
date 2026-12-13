# Docs↔code sync: type-checked snippets, Known Models and drift gates (issue #85)

auto-approve: true ("The user has pre-approved all designs, specs and plans for this issue" - PROTOCOL.md, DX initiative Dec 2026)

Risk tier: T3. Branch: `dx/85-docs-sync` (base `170fbf8`). Design draft: designer seat on claudeAgent/claude-opus-5-5 (high), applied and amended by the driver. Every number below was measured on the worktree on 2026-12-10, except where it is marked as an assumption. Sections are auto-approved. Section 3 (Driver decisions) overrides anything in sections 0-2 it contradicts.


## 0. Evidence gathered (inputs to the decisions below)

| Probe | Result |
| --- | --- |
| ts/tsx/js/jsx fences in `site/content/*.md`, `skills/*/SKILL.md`, `README.md` | 58 fences: 0 js/jsx, none indented. There are 64 more TSX modules in `components.json#usage`, and all 64 have their own `import` lines. |
| Fences that are type-checked today | Only the skill fences (`tests/skills/skills.test.ts:284`). That test merges every fence of one skill into one file per language and hoists the imports. No site page and not README is checked. |
| Fences that reference names they don't declare (each fence compiled alone, `noResolve`) | 11 of 58. **7 are continuations** of an earlier fence on the same page: `ai.md:60,70,88` → `router`; `agents.md:93` → `renderChart`; `chat.md:150` → `live`; `eval.md:100` → `evalEngine`; `pelen-ai/SKILL.md:66` → `router`, `budget`. **4 are host placeholders**: `chat.md:95` (`verifyAdmin`, `db`), `README.md:60` (`verifySessionUserId`), `agents.md:136` (`response`). **1 is a signature listing**: `chat.md:75` uses `StoredChatMessage` and `ChatSessionSummary` without importing them. |
| Same name declared twice on one page | `ai.md` declares `const router` at line 10 and again at line 47. Merging a whole page into one module, as the current skills test does, would fail with a redeclaration error. |
| Existing placeholder convention | `skills/pelen-chat/SKILL.md` already uses a visible `declare function verifySessionCookie(...)`. |
| TS 6.0.3 LanguageService, string-literal completions from `keyof` a table whose keys carry `@deprecated` | Entries come back as `kind: "string"` with `kindModifiers: ""`. Editors **cannot** strike through deprecated string-literal model IDs. |
| Public exports (src entry barrels, TS checker) | 933 exports: 424 values and the rest type-only. A rough word-boundary scan finds about 523 not mentioned anywhere in the docs corpus. Only about 166 of those are **value** exports. |
| UI components (`XProps` exported) vs `components.json` | 115 components have a Props type. 64 have a `components.json` entry, and every `components.json` `export` exists in the UI barrel. The other 51 are mostly subparts (`CardHeader`, `DropdownMenuItem`, …). About 10 are not subparts and have no entry: `ShellLink`, `Sparkline`, and the `Eval*` workspace pieces. |
| Rule-6 sources | All 10 Chat Event variants appear in `pelen-chat/SKILL.md`, `chat.md` and `GLOSSARY.md`. Semantic tokens: 26 of 26 in the themes skill and in `themes.md`. Chart tokens are written as a range (`--chart-0`…), so substring counting doesn't work for them. |
| Old model IDs | 31 occurrences across 13 files (§2f). Every one is a string literal in Markdown, JSON or TSX. |
| GLOSSARY naming | `GLOSSARY.md:109` "Catalog … _Considered_: Registry, inventory." The term "Registry" was already rejected as a synonym for Catalog (the models discovered at runtime). |
| `dist/` and `node_modules` in this worktree | Neither exists. dist-based counts were taken from `src` using the main checkout's TypeScript. |

## 1. Approaches

### A. A docs-sync library, a `docs:check` CLI, seed-drift tests in vitest, and a weekly drift workflow (recommended)

- **What it is.** Pure gate functions live in `scripts/lib/docs-sync/`. Each gate reads an injected context and returns `DocsFinding[]`.
- **Who runs them.**
  - The CLI (`scripts/docs-check.mjs`), run in CI and by the weekly workflow.
  - Vitest: seeded-failure fixtures for each gate, plus one green run against the real repo.
- **The one coupling point.** Every gate reads a single "documentation corpus" made of pluggable providers.
- **Pros:**
  - Findings are actionable (`file:line` plus a fix hint).
  - JSON output feeds the drift issue.
  - The same code runs locally, in CI and on the weekly schedule.
  - #83 plugs in a corpus provider and needs no gate edits.
  - The gates are unit-testable with in-memory fixtures.
- **Cons:** It is more code than approach B (roughly 1.2–1.8k LOC of `.mjs`, plus tests). Scripts are `// @ts-check` JS with a hand-written `.d.mts`, which follows the repo's existing pattern.

### B. All checks as vitest assertions

- **What it is.** Extend `tests/skills/skills.test.ts` and `tests/workflows.test.ts` with more hard-coded lists and asserts.
- **Pros:** The least new infrastructure. It already runs in `npm test`.
- **Cons:**
  - It keeps the problem we are trying to fix: hand-maintained lists such as `requiredFacts` and the README subpath list at `workflows.test.ts:528`.
  - Assertion diffs are not fix instructions.
  - The weekly workflow would have to parse vitest output.
  - The live-site check doesn't fit.
  - #83 would have to edit tests.

### C. Generate docs from code

- **What it is.** Markdown templates with include directives: entry-point tables, model ID lists and snippets pulled from compiled `examples/*.ts`.
- **Pros:** Tables can't drift.
- **Cons:**
  - It changes how docs are written for site, skills and README.
  - It needs renderer and pipeline changes in `doc-prose.tsx`, `llms*.txt` and `build-skills`.
  - The five entry-point tables deliberately have different columns for different readers.
  - Prose claims ("13 Entry Points", "68 icons") would still need checking.
- **Verdict.** Too invasive for #85. It is the right model for #83's generated API reference, which A supports through the corpus provider seam.

**Recommendation: A.** C stays a per-artifact option behind the same corpus seam. Checks beat generation here because most drift is in prose and examples, not in tables.

## 2. Detailed design (approach A)

### Layout

```
scripts/docs-check.mjs                 CLI (thin: parse flags → runDocsCheck → format → exit)
scripts/docs-drift-report.mjs          weekly-workflow issue reporter (execFile gh, shell-free)
scripts/lib/docs-sync/index.mjs        runDocsCheck, createRepoContext, GATES, formatters
scripts/lib/docs-sync/index.d.mts      hand-written public types (tests import index.mjs)
scripts/lib/docs-sync/config.mjs       DOCS_SYNC_CONFIG (data only: corpus, sites, claims, generators)
scripts/lib/docs-sync/baseline.json    ratchet baselines (sorted; shrink-only)
scripts/lib/docs-sync/corpus.mjs       corpus providers + markdown/JSON snippet extraction (marked lexer)
scripts/lib/docs-sync/api-model.mjs    TS-checker view of dist types per Entry Point (lazy, shared Program)
scripts/lib/docs-sync/gates/{snippets,model-ids,entry-points,claims,exports-documented,coverage,generated,site-live}.mjs
tests/docs-sync/<gate>.test.ts         seeded drift per gate (in-memory fixtures)
tests/docs-sync/repo.test.ts           real-repo green run (all gates except site-live)
```

`scripts/lib/site-docs.mjs` is **unchanged**. `scripts/extract-api.mjs` gets one small refactor: `main()` is split into an exported, pure `generateSiteArtifacts({ baseUrl }) → Promise<Map<relPath, string>>` and a writer. Behaviour and output stay byte-identical.

### Shared types (`index.d.mts`)

```ts
export type GateId = "snippets" | "model-ids" | "entry-points" | "claims"
  | "exports-documented" | "coverage" | "generated" | "site-live";
export type Severity = "error" | "warning" | "notice";
export interface DocsFinding {
  gate: GateId; severity: Severity; code: string;   // e.g. "MODEL_DEPRECATED", "TS2345"
  file: string; line?: number; column?: number;       // repo-relative, 1-based
  message: string; fix: string;                       // fix is always a concrete instruction
}
export interface CorpusDocument {
  path: string; kind: "markdown" | "components-json" | "source" | "generated";
  text: string;
  flags: { snippets: boolean; documents: boolean; published: false | "site" | "npm" | "npm+site" };
  snippets(): readonly Snippet[];                     // [] when flags.snippets is false
  documentedSymbols?: ReadonlySet<string>;            // generated providers (#83) may assert coverage directly
}
export interface CorpusProvider { id: string; load(ctx: DocsSyncContext): Promise<CorpusDocument[]>; }
export interface DocsSyncContext {
  repoRoot: string; now: Date; fs: { read(p: string): string; exists(p: string): boolean; glob(g: readonly string[]): string[] };
  packageJson: { exports: Record<string, unknown> }; config: DocsSyncConfig;
  corpus(): Promise<readonly CorpusDocument[]>; api(): Promise<ApiModel>;
  fetch?: typeof fetch; exec?: (cmd: readonly string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
}
export interface Gate { id: GateId; defaultOn: boolean; run(ctx: DocsSyncContext): Promise<DocsFinding[]>; }
export function runDocsCheck(ctx: DocsSyncContext, opts?: { gates?: readonly GateId[] }): Promise<DocsCheckReport>;
```

Fixtures build a `DocsSyncContext` from an in-memory file map. `createRepoContext(repoRoot)` reads the real repo.

### 2a. Snippet harness (`gates/snippets.mjs`)

**Sources** are data-driven: any corpus document with `flags.snippets: true`. The default config covers:

- `site/content/*.md`
- `skills/*/SKILL.md`
- `README.md`
- `components.json#usage`, handled by the `components-json` provider

`docs/adr/**` is excluded on purpose because ADRs are historical records. A new page in `site/content` is picked up automatically.

**Fence extraction** uses `marked.lexer`, which is already a devDependency and is the same lexer `doc-prose.tsx` renders with. Fences nested in lists or blockquotes are therefore found exactly as the site renders them. Line numbers come from walking token `raw` lengths over the source.

**Info-string grammar.** The renderer and GitHub only read the first word (`doc-prose.tsx:107`), so attributes don't affect highlighting.

```
info      := lang ( SP attr )*
lang      := "ts" | "tsx" | "js" | "jsx"            ; other langs are not compiled
attr      := "continue"                              ; append to previous checked fence in same doc
           | "no-check:" SP? reason                  ; reason = rest of line, trimmed, non-empty; must be last
```

| Fence problem | Finding code |
| --- | --- |
| `no-check` with no reason | `FENCE_NO_CHECK_REASON` |
| Unknown attribute (typo guard) | `FENCE_UNKNOWN_ATTR` |
| `continue` on the first checked fence, after a `no-check` fence, or across languages | `FENCE_CONTINUE_INVALID` |

**Isolation: one module per chain.** Each fence is its own module unless it starts with `continue`. In that case it joins the previous fence's chain, and the chain is compiled as one module in document order. The reasons, from §0:

- Merging per page breaks `ai.md`, which declares `router` twice.
- Fully isolated fences need 7 `continue` markers, and that's all.
- Host placeholders use a visible `declare` (4 fences), following the existing pelen-chat convention.
- `chat.md:75` gets an `import type` line.

A hidden-prelude syntax (twoslash `// ---cut---`) was rejected. It needs changes in the renderer, `llms-full` and the skills bundle, and readers would see code that doesn't match what was checked.

**Languages.**

| Language | Virtual file |
| --- | --- |
| `ts` | `.ts` |
| `tsx` | `.tsx` |
| `js` | `.js` with `allowJs` + `checkJs` |
| `jsx` | `.jsx` with `allowJs` + `checkJs` |

No js/jsx fences exist today, but the gate supports them so authors aren't nudged into `no-check`.

**`components.json` usage.** Each entry is one `.tsx` module, isolated. All 64 entries carry their own imports, so no wrapper is needed. A diagnostic is reported at the `components.json` line of that entry's `"usage"` key, and the message gives the slug and the line inside the snippet (`usage of "button", snippet line 4`).

**Compiler options.** These are the existing skills-test options, adjusted for consumers:

```
target ES2023, module ESNext, moduleResolution Bundler, lib [es2023, dom], types [node],
strict true, noEmit true, skipLibCheck true, jsx preserve, jsxImportSource "solid-js",
moduleDetection Force   // every snippet is a module even without imports → no cross-file global collisions; no "export {}" line-shift
paths: derived from package.json#exports `types` conditions (built dist .d.ts) — new Entry Points automatic
```

There is also one ambient virtual file, `declare module "*.css";`, so that `import "@pelen/kit/themes/themes.css"` type-checks. The snippet test deliberately does not use the repo's `noUncheckedIndexedAccess` or `verbatimModuleSyntax`, because snippets are written for consumer defaults.

**Virtual files** are named `<repoRoot>/.docs-check/<docPath>/<startLine>.<ext>`. They are served by a compiler host overlay (the same pattern as today) and never written to disk. Each chain keeps a segment table (`virtualLine → docPath:docLine`) so diagnostics map back to the Markdown or JSON line.

**Performance.** There is one `ts.Program` for all of about 122 virtual files plus the dist `.d.ts` files. The api-model gate reuses it, cached on the context. Budget: under 15 s on CI. The repo test keeps a 60 s timeout.

**Error format** (text mode):

```
error [snippets] site/content/ai.md:52:7 TS2345 Argument of type '"x"' is not assignable to parameter of type 'Protocol'.
  Fix: update the snippet to match the public API, or mark the fence `ts no-check: <reason>` if it is intentionally partial.
```

**Replacing `tests/skills/skills.test.ts:284`.** That `it` block is deleted. The snippets gate checks the same `skills/*/SKILL.md` sources (`src/skills/data.ts` is generated from them, and the `generated` gate proves they match), now with isolation and line mapping. `tests/docs-sync/repo.test.ts` keeps the coverage inside `npm test`.

### 2b. Known Models (the model-ID table)

**Naming.** The driver suggested "Model Registry". I'm departing from that because `GLOSSARY.md:109-113` records "Registry" as a rejected synonym for **Catalog**, the runtime-discovered models. The new concept is the static, shipped lifecycle table: **Known Models**, constant `KNOWN_MODELS`, file `src/ai/models.ts`.

The file is pure data plus helpers, with zero imports, so the `src/ai` boundary still holds. It is re-exported from `src/ai/index.ts`, and therefore also from `@pelen/kit`.

```ts
/** Lifecycle of a Known Model as pelen documents it. */
export type ModelLifecycle = "current" | "deprecated" | "retired";

/** Static lifecycle metadata pelen ships for one provider model ID. */
export interface KnownModel {
  readonly provider: KnownModelProvider;
  readonly id: string;
  readonly lifecycle: ModelLifecycle;
  readonly label: string;
  /** Family used for replacement suggestions, e.g. "sonnet", "luna". */
  readonly family?: string;
  /** Suggested current ID when lifecycle is not "current". */
  readonly replacement?: string;
  /** ISO dates (YYYY-MM-DD). */
  readonly deprecatedOn?: string;
  readonly retiresOn?: string;
  readonly note?: string;
}

/** Per-provider lifecycle tables keyed by model ID (deep-frozen, `as const satisfies`). */
export const KNOWN_MODELS: {
  readonly openai: { readonly "gpt-6.2-sol": { lifecycle: "current"; ... }; /** @deprecated Use `gpt-6-luna`. */ readonly "gpt-4o-mini": {...}; ... };
  readonly anthropic: { ... };
  readonly "opencode-go": { ... };
};

export type KnownModelProvider = keyof typeof KNOWN_MODELS;            // "openai" | "anthropic" | "opencode-go"
/** Every ID in the table for P, any lifecycle. */
export type KnownModelId<P extends KnownModelProvider = KnownModelProvider> = ...;
/** Only lifecycle === "current" IDs — the editor-completion set. */
export type CurrentModelId<P extends KnownModelProvider = KnownModelProvider> = ...;
/** Accepts any string (backward compatible) but completes CurrentModelId<P>. */
export type ModelId<P extends KnownModelProvider = KnownModelProvider> = CurrentModelId<P> | (string & {});

export function getKnownModel(provider: string, id: string): KnownModel | undefined;   // strips "<provider>/" prefix
export function findKnownModels(id: string): readonly KnownModel[];                     // across providers (opencode-go proxies)
export function isCurrentModelId<P extends KnownModelProvider>(provider: P, id: string): id is CurrentModelId<P>;
export function listKnownModels(filter?: { provider?: KnownModelProvider; lifecycle?: ModelLifecycle | readonly ModelLifecycle[] }): readonly KnownModel[];
```

**TSDoc.** Every export gets TSDoc. Each non-current table entry gets `/** @deprecated Use \`<replacement>\`. Retires <date>. */`, which shows on hover in the table and in `.d.ts`.

**How deprecation reaches editors.** TS cannot mark string-literal completions as deprecated (verified in §0), so the mechanism is:

1. **Exclusion.** `ModelId<P>` completes only `CurrentModelId<P>`. Deprecated and retired IDs are never suggested, but they still compile.
2. **Hover.** The `@deprecated` tags on table keys show on hover.
3. **Docs and demo.** The `model-ids` gate turns any old ID in docs or demo into an error with a fix.

`tests/ai/model-ids.test.ts` uses a TS LanguageService over a virtual consumer file that resolves `@pelen/kit/ai` to the **built** `dist` types, which also catches declaration emit widening `(string & {})` away. For `openai({ defaultModel: "|" })`, `anthropic(...)`, `opencodeGo(...)`, `createRouter({ providers: [{ kind: "openai", defaultModel: "|" }] })` and `router.complete({ model: "|" })`, the test asserts:

- every `CurrentModelId<P>` is offered;
- no deprecated or retired ID is offered;
- `openaiCompatible` and `custom` offer nothing (they stay `string`);
- `openai({ defaultModel: "gpt-4o-mini" })` and an arbitrary `"my-finetune"` compile with zero diagnostics.

**Which fields get typed.**

| Field | New type | Why |
| --- | --- | --- |
| `OpenAIConfig.defaultModel` | `ModelId<"openai">` | Redeclared on the sub-interface; the `Omit<…,"kind">` factories keep it |
| `AnthropicConfig.defaultModel` | `ModelId<"anthropic">` | Same |
| `OpenCodeGoConfig.defaultModel` | `ModelId<"opencode-go">` | Same |
| `RequestOptions.model?` (`types.ts:237`) | `ModelId` (all providers) | Completion only. Never strict, because custom providers route arbitrary IDs. |
| `eval/server` `JudgeRouteConfig.model?` (`llm-judge.ts:44-56`) | `ModelId` | `eval/server` may import `ai` |
| `SharedProviderConfig.defaultModel`, `CompatibleConfig`, `CustomProviderConfig`, `ModelDefinition.id` | stays `string` | Custom and self-hosted IDs |
| `Route.model`, `ProviderStatus.defaultModel`, `UsageRecord.model` | stays `string` | Read-side, runtime values |
| Chat wire types (`AiQuickPick`, `AiModelOverride`, `AiCatalogModel`) | stays `string` | `src/chat` must not import `src/ai` |
| rpc Zod schemas | stays `z.string()` | |

**Strict model IDs mode** (declaration-merging opt-in, `interface PelenTypeConfig { strictModelIds: true }`): **not in #85.** Filed as a follow-up. The reasons:

1. For docs it adds nothing. The text scan already catches every literal occurrence, including inside snippets, and all 31 occurrences found are literals.
2. Augmenting through two re-exporting Entry Points (`@pelen/kit` and `@pelen/kit/ai`) needs its own verification matrix.
3. Conditional types make hovers on every config type noisier.

**`DEFAULT_MODEL_PRICING`.** No price changes. A new test asserts every pricing key is a `KnownModelId` (any lifecycle), so pricing can't name IDs the table doesn't know; all 14 current keys are seeded below. Follow-ups: verified pricing for current models, and deriving `REASONING_MODEL_RE` (`capabilities.ts:9`) from the table.

**Seed tables** (from the ground truth in the context file, dated 2026-12-10):

| provider | id | lifecycle | replacement / note |
| --- | --- | --- | --- |
| openai | gpt-6.2-sol | current | flagship |
| openai | gpt-6.2-astra, gpt-6.1-sol, gpt-6.1-terra, gpt-6-astra | current | |
| openai | gpt-6-luna | current | small/fast |
| openai | gpt-4o, gpt-4.1, gpt-5 | deprecated | gpt-6.2-sol |
| openai | gpt-4o-mini, gpt-4.1-mini, gpt-4.1-nano, o3-mini, o4-mini, gpt-5-mini | deprecated | gpt-6-luna |
| anthropic | claude-fable-5-2, claude-fable-5-1, claude-fable-5 | current | |
| anthropic | claude-mythos-5-2, claude-mythos-5-1, claude-mythos-5 | current | note: verified organizations only |
| anthropic | claude-opus-5-5, claude-opus-5, claude-opus-4-8, claude-opus-4-7, claude-opus-4-6 | current | |
| anthropic | claude-sonnet-5-5, claude-sonnet-5, claude-sonnet-4-6 | current | |
| anthropic | claude-haiku-5-5, claude-haiku-4-5 | current | |
| anthropic | claude-opus-4-5 | deprecated | claude-opus-5-5, retiresOn 2027-01-22 |
| anthropic | claude-sonnet-4-5 | retired | claude-sonnet-5-5, retiresOn 2026-11-30 |
| anthropic | claude-opus-4-1, claude-opus-4-0, claude-opus-4, claude-3-opus | retired | claude-opus-5-5 |
| anthropic | claude-sonnet-4-0, claude-sonnet-4, claude-3-7-sonnet-latest, claude-3-5-sonnet-latest | retired | claude-sonnet-5-5 |
| anthropic | claude-3-5-haiku-latest, claude-3-haiku | retired | claude-haiku-5-5 |
| opencode-go | glm-5.4 | current | |
| opencode-go | glm-5.3, glm-5.3-flash, deepseek-v4-pro, deepseek-v4.1-flash, kimi-k3.1-pro, hy4-flash, beam-contributor | current | must be verified against the host catalog (see Assumptions) |
| opencode-go | gpt-6-luna, claude-sonnet-5-5 | current | proxied (README and demo) |
| opencode-go | glm-5 | deprecated | glm-5.4 |

Dated Anthropic snapshots (for example `claude-3-7-sonnet-20250219`) are not listed one by one. The gate flags them as `MODEL_UNKNOWN` and suggests the newest current model in the same `family`.

**How docs enforce "Known Model IDs only."** Type-level enforcement in snippets is deliberately *not* the mechanism, because the IDs are `string & {}`. The `model-ids` text scan (§2c) is, and it covers prose, fences of every language, JSON, TSX hint strings and the demo.

### 2c. `docs:check`

**CLI.** `package.json` gets `"docs:check": "node scripts/docs-check.mjs"`. It needs `dist/`; without it, it exits 2 with "Run `npm run build` first", following the `extract-api.mjs:96` pattern.

| Flag | Meaning |
| --- | --- |
| `--gate <id>` (repeatable) | Run only these gates. Default: every `defaultOn` gate; `site-live` is off. |
| `--json` | Print a `DocsCheckReport` to stdout. |
| `--format text\|github` | `github` also prints `::error file=…,line=…::` annotations. CI uses it. |
| `--live` | Enables `site-live`. |
| `--now YYYY-MM-DD` | Pins the clock (tests and reproducible runs). |
| `--prune-baseline` | Deletes stale baseline entries only. It never adds entries. |

**Exit codes:**

- `0`: no errors (warnings and notices allowed)
- `1`: at least one error
- `2`: usage or config failure (bad flag, missing dist, TS options diagnostics, invalid config)

**Report format:**

```ts
interface DocsCheckReport {
  version: 1; ok: boolean; startedAt: string;
  summary: { errors: number; warnings: number; notices: number };
  gates: { id: GateId; ms: number; errors: number; warnings: number }[];
  findings: DocsFinding[];             // sorted by file, line, gate
  fingerprint: string;                 // sha256 of sorted `gate|code|file|message` (no line/col → stable across unrelated edits)
}
```

Text output example:

```
docs:check — 2 errors, 1 warning, 4 notices (7 gates, 11.8s)

error  [model-ids] site/content/ai.md:14:40 MODEL_DEPRECATED
  `gpt-4o-mini` is a deprecated openai model in KNOWN_MODELS.
  Fix: replace with `gpt-6-luna` (src/ai/models.ts lists current IDs).
error  [entry-points] README.md:243 CLAIM_MISMATCH
  Claims "14 Entry Points"; package.json#exports defines 13 TypeScript Entry Points.
  Fix: change the number to 13.
```

**What counts as an Entry Point** comes from `package.json#exports`, never from a hard-coded list:

- A **TS Entry Point** is a key whose value has a `types` condition. Today there are 13.
- A **CSS subpath** is a key ending in `.css`. Today there are 3.
- `./package.json` is ignored.
- Specifiers are `@pelen/kit` + key.

New siblings (for example `./testing` or `./runtime`) are therefore picked up by every gate with no config edit.

**Gates:**

1. **`snippets`** (§2a).

2. **`model-ids`.**
   - **Scan set:** every corpus document, including the `source` provider (`src/ui/**/*.tsx`, `demo/**/*.{ts,tsx}`). `src/ai/models.ts`, `src/ai/usage/pricing.ts`, `docs/adr/**` and tests are excluded.
   - **Detection:** per-provider family patterns defined next to the table and exported as `KNOWN_MODEL_PATTERNS`, so the scan and the table can't diverge:
     - `\bgpt-\d[\w.-]*`
     - `\bo[134](?:-mini|-pro)?\b`
     - `\bclaude-(?:opus|sonnet|haiku|fable|mythos|\d)[\w.-]*`
     - `\bglm-\d[\w.-]*`
     - `\bdeepseek-[\w.-]+`
     - `\bkimi-[\w.-]+`
     - `\bhy\d+-[\w.-]+`

     Custom IDs such as `qwen` or `local-model` never match, so `openaiCompatible` examples stay legal.
   - **Codes:**

     | Code | When | Fix hint |
     | --- | --- | --- |
     | `MODEL_DEPRECATED` | ID is deprecated | the replacement |
     | `MODEL_RETIRED` | ID is retired | the replacement |
     | `MODEL_UNKNOWN` | ID matches a pattern but isn't in the table | "add it to KNOWN_MODELS or use `<family current>`" |
     | `KNOWN_MODELS_STALE` | a `deprecated` entry's `retiresOn` is on or before `now` | "set lifecycle: 'retired'" |

     `KNOWN_MODELS_STALE` is what makes the weekly cron catch time-based drift.
   - **Suppression:** `<!-- docs-check-ignore model-ids: <reason> -->` (Markdown, applies to the next block) or `// docs-check-ignore model-ids: <reason>` (code, next line). A missing reason is an error (`IGNORE_WITHOUT_REASON`).

3. **`entry-points`.**
   - **Config `entryPointSites`:**

     | File | Section | Required specifiers |
     | --- | --- | --- |
     | `README.md` | `## Entry Points` | `ts` + `css` |
     | `site/content/index.md` | `## Entry Points` | `ts` |
     | `skills/pelen/SKILL.md` | `## Core API` | `ts` |
     | `skills/pelen/SKILL.md` | `## Composition rules` | `ts` |
     | `GLOSSARY.md` | `### Entry Point` | `ts` |
     | `AGENTS.md` | `## Core Architectural Rules` | `ts` |

     A section runs to the next heading of the same or higher level. A specifier counts as present when it appears as a backticked token, so merged rows like `` `@pelen/kit/system` / `@pelen/kit/system/server` `` work naturally.
   - **Codes:** `ENTRY_POINT_MISSING` for each site and specifier.
   - **Stale mentions:** a separate scan across all corpus documents finds `@pelen/kit/<x>` tokens that match no export key (`ENTRY_POINT_STALE`), and that includes CSS `@import`s in css fences. It replaces the hard-coded subpath list at `tests/workflows.test.ts:528-567` (the non-entry-point facts in that test stay).

4. **`claims`** (numeric claims).
   - **Config `claims`:** each entry is `{ id, pattern (global RegExp, one capture), mode: "exact" | "atLeast", value(ctx) }`, evaluated across all corpus documents.
   - **Seeded claims and their sources:**

     | Claim | Value derived from |
     | --- | --- |
     | `N (TypeScript/ESM )?Entry Points` | TS count |
     | `plus N CSS subpaths` | CSS count |
     | `N (built-in )?themes` | `THEME_IDS.length` |
     | `N (built-in )?icons` | `ICON_CATALOG.length` |
     | `N (typed )?Chat Events` | `ChatEvent` union size (api-model) |
     | `N+ (UI \|accessible )?components` (`atLeast`) | `components.json` length |

   - **Codes:** `CLAIM_MISMATCH`. `required: true` patterns that match nothing report `CLAIM_PATTERN_DEAD`, so a rewording can't silently disable a claim. The implementer tunes the regexes against the current corpus in `repo.test.ts`.

5. **`exports-documented`** (ratchet).
   - **Input:** `api-model.mjs` builds, from the shared Program and the dist `.d.ts` of each Entry Point, a list of `{ entryPoint, name, kind: "value" | "type" }`. It is deduplicated by declaration, so `@pelen/kit` re-exporting `ai` counts once.
   - **"Documented" means** the name appears in any corpus document with `documents: true` (site, skills, README, GLOSSARY, `components.json` `export`/`propsInterface`) in one of these forms:
     - an inline-code token (`` `name` ``, `` `name()` ``, `` `<Name>` ``);
     - an identifier inside a fence;
     - an entry in a provider's `documentedSymbols`.
   - **Enforcement:**
     - **Value exports** are enforced: `EXPORT_UNDOCUMENTED` is an error unless baselined.
     - **Type-only exports** produce `notice` findings until `config.exports.enforceTypes` flips to true. #83 flips it once its generated reference provider documents all types.
     - `BASELINE_STALE` is an error when a baselined name is now documented or no longer exported, with Fix "run `npm run docs:check -- --prune-baseline`". That's the ratchet.
   - **Baseline:** `baseline.json["exports-documented"]` is `{ "<specifier>": string[] }`, sorted, sized by the implementer's first run. Estimate: about 160–180 value names. It is seeded once by hand-reviewed generation in the implementing PR. Additions later need a hand edit that shows up in the PR diff.

6. **`coverage`** (rule 6, sets derived from code).
   - **Rules** (`config.coverage`):

     | Rule | Source of the set | Must appear in |
     | --- | --- | --- |
     | `chat-events` | `ChatEvent` discriminants, via api-model | `skills/pelen-chat/SKILL.md`, `site/content/chat.md`, `GLOSSARY.md` (`### Chat Event`) |
     | `theme-ids` | `THEME_IDS` | `skills/pelen-themes/SKILL.md`, `site/content/themes.md`, README `themes.css` row, GLOSSARY. Replaces `skills.test.ts:235-249`. |
     | `semantic-tokens`, `syntax-tokens` | each token | themes skill and `themes.md` |
     | `chart-tokens` | range | `--chart-0` and `--chart-${n-1}` must appear |
     | `ui-components` | every UI export `X` with an exported `XProps` | needs a `components.json` entry **or** a name prefixed by an entry's `export` (subparts such as `CardHeader`) **or** a baseline entry (about 10 today) |

   - **`components.json` consistency:** every `export` and `propsInterface` must exist in the UI exports, and every `components.json` `export` must appear in `skills/pelen-ui/SKILL.md`.
   - **Codes:** `COVERAGE_MISSING` (message names the rule, the item and the file), `UI_COMPONENT_UNLISTED`, `COMPONENT_EXPORT_MISSING`.
   - `requiredFacts` in `skills.test.ts` keeps only the hand-written semantic facts. Its entry-point specifier lists are deleted because the gate covers them.

7. **`generated`** (reproducibility). Config `generators`:

   | Generator | How it runs | Fix hint |
   | --- | --- | --- |
   | `skills-bundle` | `exec node scripts/build-skills.mjs --check` | `npm run skills:write` |
   | `themes-css` | `exec node scripts/build-themes.mjs --check` | `npm run build` |
   | `site-artifacts` | `generateSiteArtifacts()` from `extract-api.mjs`, run twice in-process with the default base URL; outputs (`api.json`, `docs/components/*.md`, `llms.txt`, `llms-full.txt`) must be byte-identical | `GENERATED_NONDETERMINISTIC` names the first differing file and line (no timestamps or absolute paths) |

   A failed exec becomes `GENERATED_OUT_OF_DATE`, with the generator's stderr as the message and its fix hint. #83 adds `{ id: "api-reference", … }` here.

8. **`site-live`** (opt-in, weekly workflow only).
   - Fetches `https://pelen.dev/llms.txt` and `/llms-full.txt?docs-drift=<ts>` (cache-busting) and compares them with the generated `site-artifacts` output.
   - A difference on two fetches 30 s apart is `SITE_STALE` (error), with Fix "pelen.dev is behind main: re-run the Pages workflow (workflow_dispatch); see `.agents/skills/pelen-site-deploy`".
   - A network failure is `SITE_UNREACHABLE` (warning).
   - It uses the injected `ctx.fetch`.

**Composing with #83 (the documentation corpus).** Gates never list files. They take `ctx.corpus()` and filter by `flags`. #83 adds one provider to `config.corpus`:

```js
generatedReference({ dir: "site/generated/reference" })
```

It returns `kind: "generated"`, `documents: true` and `documentedSymbols`, and adds one entry to `generators`. No gate is edited. Default corpus:

```js
corpus: [
  markdown({ id: "site", globs: ["site/content/*.md"], snippets: true, documents: true, published: "site" }),
  componentsJson({ path: "site/content/components.json" }),                    // snippets (usage) + documents
  markdown({ id: "skills", globs: ["skills/*/SKILL.md"], snippets: true, documents: true, published: "npm+site" }),
  markdown({ id: "readme", globs: ["README.md"], snippets: true, documents: true, published: "npm" }),
  markdown({ id: "glossary", globs: ["GLOSSARY.md"], snippets: false, documents: true, published: false }),
  markdown({ id: "agents", globs: ["AGENTS.md"], snippets: false, documents: false, published: false }),
  source({ id: "code-strings", globs: ["src/ui/**/*.tsx", "demo/**/*.{ts,tsx}"] }),  // model-ids only
]
```

### 2d. Seed-drift test strategy

Each `tests/docs-sync/<gate>.test.ts` builds a context from an in-memory file map. Snippet fixtures include a tiny `dist/fake/index.d.ts` and `exports` that point at it, with the TS lib files read from disk. Each test asserts the **exact** finding: `gate`, `code`, `file`, `line`, and that the `fix` contains the remedy. At least one seed per row:

| Gate | Seeds |
| --- | --- |
| snippets | type error at Markdown line N maps to `doc.md:N`; `ts no-check` without reason; unknown attr `nocheck`; orphan `continue`; a valid `continue` chain compiles; two isolated fences both declaring `router` pass; a `components.json` usage error maps to the usage line; a `js` checkJs error; a fence inside a list item is found |
| model-ids | deprecated ID in prose → replacement in fix; retired ID in a JSON string; unknown `gpt-9-x` → `MODEL_UNKNOWN`; `qwen` ignored; ignore marker with and without reason; `retiresOn` before the injected `now` → `KNOWN_MODELS_STALE` |
| entry-points | add `./testing` to fixture exports → `ENTRY_POINT_MISSING` at every configured site; `@pelen/kit/old` mention → `ENTRY_POINT_STALE`; merged-row table passes |
| claims | "14 Entry Points" vs 13; `64+` with 70 entries passes, with 60 fails; a dead required pattern |
| exports-documented | new value export → error; new type export → notice; stale baseline entry; a provider with `documentedSymbols` documents a name |
| coverage | new `ChatEvent` variant missing in skill; new theme ID missing in `themes.md`; new UI component with Props and no entry; `components.json` `export` not exported |
| generated | fake exec exit 1 → `GENERATED_OUT_OF_DATE` with its stderr; generator returning a different string per call → `GENERATED_NONDETERMINISTIC` |
| site-live | injected fetch with a different body twice → `SITE_STALE`; differs then matches → pass; a throw → warning only |
| CLI | exit codes 0/1/2; `--json` schema; `--format github` annotation line; `--gate` filter; fingerprint ignores line numbers |
| drift reporter | `planDriftIssueAction({ report, openIssues })` → `create` / `comment` / `skip` (same fingerprint) / `close` (green) |

**Real-repo green run.** `tests/docs-sync/repo.test.ts` runs `runDocsCheck(createRepoContext(root))` with every default gate and expects zero errors, with a 60 s timeout. This keeps parity with today's skills snippet test, which ran under `npm test`.

### 2e. CI

**`ci.yml`** gets a new step in the `node` job after "Check theme CSS synchronization" and before "Test with coverage":

```yaml
- name: Check docs/code sync
  run: npm run docs:check -- --format github
```

Update `tests/workflows.test.ts:84-95` to require `npm run docs:check -- --format github`.

This duplicates the real-repo vitest run, costing roughly 10–15 s per matrix leg. I accept that for a clear, separately named failure with annotations. If it matters later, gate the step with `if: matrix.node-version == 24`.

**`pages.yml`** paths: replace `scripts/lib/site-docs.*` with `scripts/lib/**` in both `push` and `pull_request`, so new shared helpers used by extract-api are covered. Update the exact sorted list in `tests/workflows.test.ts:168-181` in the same commit. That test stays exact; it is the cheapest way to make path changes deliberate.

**New test: site-build inputs come from a derived set.** In `tests/workflows.test.ts`, the test:

1. Starts from the `package.json` scripts `build` and `site:build`.
2. Collects every `node scripts/*.mjs` they invoke.
3. Follows static relative `import`s transitively with a regex over `from "./…"` / `"../…"` (no TS needed), plus `site/vite.config.ts`'s `../` reads.
4. Adds the fixed roots `site/**`, `src/**`, `skills/**`, `package.json`, `package-lock.json`, `tsconfig*.json`.
5. Asserts each input matches some `pages.yml` path glob, using a small `**`/`*` glob-to-regex.

The failure message names the file and says to add it to `pages.yml` paths and to the expected list. A new script imported by the site build can no longer be forgotten.

**New `.github/workflows/docs-drift.yml`:**

```yaml
name: Docs drift
on:
  schedule: [{ cron: "17 6 * * 1" }]     # Mondays 06:17 UTC
  workflow_dispatch: {}
permissions: { contents: read, issues: write }
concurrency: { group: docs-drift, cancel-in-progress: false }
jobs:
  drift:
    if: github.repository == 'DennisLoska/pelen'   # no cron on forks
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4   (ref: main, persist-credentials: false)
      - uses: actions/setup-node@v4 (node 24, cache npm)
      - run: npm ci
      - run: npm run build
      - id: check
        run: node scripts/docs-check.mjs --json --live > docs-check.json
        continue-on-error: true
      - run: node scripts/docs-drift-report.mjs docs-check.json
        env: { GH_TOKEN: "${{ github.token }}" }
```

- **Secrets.** None beyond `github.token`. There are no provider keys and no Cloudflare or npm tokens, in line with AGENTS.md's hard rules.
- **Reporter behaviour.** The reporter is shell-free and uses `execFile("gh", […])`, like `verify-package`. It:
  - ensures the label exists (`gh label create docs-drift --force`);
  - lists open issues labelled `docs-drift`;
  - if there are errors and no issue: creates "Docs drift detected" with the findings table and a `<!-- docs-drift:fingerprint=… -->` marker;
  - if there are errors and the fingerprint differs from the last marker: comments;
  - if the fingerprint is unchanged: skips;
  - if the run is green and an issue is open: comments "resolved by <run url>" and closes it.
- **Exit status.** The workflow fails (exit 1) when there are errors, so the run is red too.
- **Tests.** `tests/workflows.test.ts` asserts the triggers, the permission set, the absence of `secrets.*` references, and the repo guard.

### 2f. Content fixes

**Model IDs.** `npm run skills:write` runs after the skills edits.

| File | Old → new |
| --- | --- |
| `site/content/agents.md` | `claude-sonnet-4-5` → `claude-sonnet-5-5`; `gpt-5-mini` → `gpt-6-luna` |
| `site/content/ai.md` | `claude-3-5-sonnet-latest` → `claude-sonnet-5-5`; `glm-5` → `glm-5.4`; `gpt-4o-mini` ×2 → `gpt-6-luna` |
| `site/content/chat.md` | `gpt-4o-mini` ×2 → `gpt-6-luna` |
| `site/content/components.json` | `claude-sonnet-4-5` ×2 → `claude-sonnet-5-5`; `gpt-5-mini` ×2 → `gpt-6-luna` |
| `site/content/eval.md` | `claude-sonnet-4-5` → `claude-sonnet-5-5`; `gpt-5-mini` → `gpt-6-luna` |
| `site/content/getting-started.md` | `claude-3-5-sonnet-latest` → `claude-sonnet-5-5`; `gpt-4o-mini` → `gpt-6-luna` |
| `site/content/rpc.md` | `claude-sonnet-4-5` → `claude-sonnet-5-5`; `gpt-5-mini` → `gpt-6-luna` |
| `skills/pelen-ai/SKILL.md` | `claude-3-5-sonnet-latest` → `claude-sonnet-5-5`; `glm-5` → `glm-5.4`; `gpt-4o-mini` ×2 → `gpt-6-luna` (`qwen` stays: it's a custom vLLM ID) |
| `skills/pelen-chat/SKILL.md` | `gpt-4o-mini` ×2 → `gpt-6-luna` |
| `skills/pelen-eval/SKILL.md` | `claude-sonnet-4-5` → `claude-sonnet-5-5`; `gpt-5-mini` → `gpt-6-luna` |
| `skills/pelen/SKILL.md` | `claude-3-5-sonnet-latest` → `claude-sonnet-5-5`; `gpt-4o-mini` → `gpt-6-luna` |
| `src/ui/eval/eval-scorer-studio.tsx:62-63` | hint `gpt-4o-mini` ×2 → `gpt-6-luna` |

`pelen-ai/SKILL.md`'s `estimateUsageCostUsd("gpt-4o-mini", …, DEFAULT_MODEL_PRICING)` would cost nothing with a current ID, because pricing has no current models. Rewrite it to show the caller supplying pricing:

```ts
estimateUsageCostUsd("gpt-6-luna", 1_000, 500, { ...DEFAULT_MODEL_PRICING, "gpt-6-luna": yourContractPricing })
```

`yourContractPricing` is a `declare const`. See Open question 3.

**Fence markers and placeholders:**

- `ts continue` on `ai.md:60,70,88`, `agents.md:93`, `chat.md:150`, `eval.md:100`, `pelen-ai/SKILL.md:66`.
- Visible `declare` lines in `chat.md:95` (`verifyAdmin`, `db`), `README.md:60` (`verifySessionUserId`) and `agents.md:136` (`response`).
- `import type { StoredChatMessage, ChatSessionSummary } from "@pelen/kit/chat/server"` in `chat.md:75`.

**Latent snippet errors.** Expect them: site pages and README have never been type-checked. The content task triages each one, fixing the snippet or adding `no-check: <reason>` only for intentionally partial code.

**Rule-6 and doc updates the new gates require:**

- **`site/content/ai.md`:** a new "Model IDs" section on `ModelId`, `CurrentModelId`, `KNOWN_MODELS`, lifecycle, editor completion, and the fact that any string still works.
- **`skills/pelen-ai/SKILL.md`:** the same facts in Core API and Composition rules ("prefer current IDs; check `getKnownModel(...).lifecycle`").
- **`skills/pelen/SKILL.md` and `README.md`:** add `npm run docs:check` to the contributor and Key Commands notes. The README also gets a short "Docs stay in sync" note.
- **`AGENTS.md`:**
  - Key Commands: `npm run docs:check` (needs `npm run build` first).
  - Rule 6: add "enforced by `npm run docs:check` (ADR 0014)".
  - A new rule 7: "Model IDs in docs/demo must be current `KNOWN_MODELS` IDs".
- **`GLOSSARY.md`:** the terms in §2g, plus updates to `### Model` and `### Catalog` that cross-reference Known Model and keep "Registry" as a rejected term.
- **`tests/skills/skills.test.ts`:** add the new terms to `REQUIRED_GLOSSARY_TERMS`; delete the `:284` block and the entry-point lists in `requiredFacts`.
- **`tests/public-api.test.ts`:** update the snapshot for the new `ai` and root runtime exports (`KNOWN_MODELS`, `KNOWN_MODEL_PATTERNS`, `getKnownModel`, `findKnownModels`, `isCurrentModelId`, `listKnownModels`).
- **Regenerate the skills bundle:** `npm run skills:write`.

### 2g. ADR 0014 and GLOSSARY

**`docs/adr/0014-docs-code-sync-gates-and-known-models.md`**, in the format of ADR-0013 (title, lead paragraph, Status, Considered Options, Consequences):

- **Lead:** docs and code are kept in sync by checks, not generation. A pluggable Docs Corpus is evaluated by Docs Drift Gates through `npm run docs:check` in CI, and weekly against main and the live pelen.dev. Model IDs come from Known Models.
- **Status:** accepted.
- **Considered options:**
  - all-in-vitest assertions (rejected: hand lists, no actionable or JSON output, no live check);
  - docs generated from templates (rejected for #85: authoring and renderer churn, prose claims still unchecked; kept as the model for #83's reference);
  - twoslash-style hidden preludes (rejected: renderer, llms and skills changes, and readers see code that differs from what was checked);
  - "Model Registry" naming (rejected: GLOSSARY Catalog);
  - strict model-ID type mode (deferred);
  - gates plus corpus plus Known Models (chosen).
- **Consequences:**
  - New Entry Points, chat events, themes and components fail CI until they are documented.
  - Fences are isolated by default, with `continue` and `no-check: <reason>`.
  - Deprecated IDs are not suggested by editors.
  - The undocumented-exports baseline can only shrink.
  - CI gets about 15 s slower.
  - `KNOWN_MODELS` must be edited when vendors change lifecycles. The weekly job catches passed `retiresOn` dates, but not unannounced vendor changes (see the follow-ups).

**GLOSSARY terms** (name: one-line definition):

- **Known Model:** a provider model ID that pelen ships static lifecycle metadata for in `KNOWN_MODELS` (`@pelen/kit/ai`).
- **Model Lifecycle:** a Known Model's status: `current`, `deprecated` (still served, with a replacement and possibly `retiresOn`), or `retired`.
- **Current Model ID:** a Known Model ID whose lifecycle is `current`; the only IDs editors suggest through `ModelId<P>`.
- **Docs Corpus:** every document `docs:check` reads, loaded by pluggable corpus providers (site pages, `components.json`, skills, README, GLOSSARY, AGENTS, code strings, generated references).
- **Docs Drift Gate:** one pure check in `docs:check` (snippets, model-ids, entry-points, claims, exports-documented, coverage, generated, site-live) that returns Docs Findings.
- **Docs Finding:** a gate result with severity, code, `file:line`, message and a concrete fix.
- **Snippet Check:** type-checking every ts/tsx/js/jsx fence and `components.json` usage against the built public types.
- **Snippet Chain:** a fence plus the `continue` fences that follow it, compiled as one module.
- **Fence Directive:** an info-string attribute after the language (`continue`, `no-check: <reason>`) that controls Snippet Check.
- **Docs Claim:** a numeric statement in prose ("13 Entry Points") that is checked against a value derived from code.
- **Docs Baseline:** the shrink-only list of known documentation debt (undocumented exports, unlisted UI components) in `scripts/lib/docs-sync/baseline.json`.
- **Docs Drift Report:** the weekly workflow's deduplicated `docs-drift` issue for drift found on main or on the live pelen.dev.

### 2h. Risks, assumptions, open questions, follow-ups

#### Risks

1. **The snippet backlog is unknown.** About 44 site and README fences and 64 usage snippets have never been type-checked. The content task may hit more real API drift than the list above. Mitigation: triage that task first, before the gates are made blocking. `no-check` needs a reason, and the reasons get reviewed.
2. **Declaration emit could widen `ModelId`.** If `(string & {})` emits as `string`, completions are lost. The dist-based LanguageService test catches this.
3. **False positives in the text scan.** `o3`/`o4` in prose, or new vendor naming. Mitigation: tight patterns, the reasoned ignore marker, and `MODEL_UNKNOWN` fix hints.
4. **Unverified IDs in public types.** OpenCode Go names and OpenAI "Codex catalog" names become public `CurrentModelId` completions. A wrong ID is visible to every consumer (Open questions 1 and 2).
5. **TypeScript upgrades can change diagnostics** in snippets. That's acceptable: they show up as ordinary CI failures with line mapping.
6. **`site-live` flakiness** from CDN propagation. Mitigation: two fetches 30 s apart, cache-busting, warning on network errors, and it never runs on PRs.
7. **Readers see directives.** `continue` and `no-check:` appear in raw `llms-full.txt` and the skills bundle. That's harmless, and stripping them is a follow-up.
8. **Parallel tasks share files.** Mitigated by the stub-first decomposition (§2i).

#### Assumptions

- The ground-truth model lists in `os85-context.md` are correct as of 2026-12-10. OpenAI IDs served through the Codex catalog (`gpt-6.2-sol`, `gpt-6-luna`, …) are valid public OpenAI API IDs; README and demo already use them.
- `gpt-5` and `gpt-5-mini` are the only `gpt-5*` IDs worth listing. Others surface as `MODEL_UNKNOWN`.
- The 8 listed OpenCode Go IDs are verified by the implementer against the host catalog before release, and any that can't be verified are left out.
- `claude-3-opus` and `claude-3-haiku` are listed under the ground-truth names. Dated snapshots fall to `MODEL_UNKNOWN` with a family-based fix.
- `site-postbuild.mjs` publishes `site/generated/llms*.txt` unchanged at the site root (`site-postbuild.mjs:52` copies them), so the live comparison is like-for-like.
- `createDefaultScorerRegistry()` can be enumerated cheaply for the "15 scorers" claim. If it can't, that claim is not seeded in #85.
- The CI runtime budget allows about 15 s extra per node leg.
- Branch protection requires the `CI` workflow, so `docs:check` blocks merges.

#### Open questions

1. What is the full OpenCode Go catalog (8 entries were omitted in the context), and should cross-provider proxied IDs be listed under `opencode-go`?
2. Are the OpenAI sol/astra/luna/terra IDs public API IDs or Codex-only aliases? If Codex-only, docs and demo need a different "current" set.
3. Should verified pricing for current models be added to `DEFAULT_MODEL_PRICING` in #85, so the pelen-ai cost example uses defaults? Recommendation: no, follow-up. Use the caller-supplied pricing example.
4. Should `claude-mythos-*` (restricted access) be offered in editor completions, or marked `current` with a note but left out of `CurrentModelId`?
5. Should the weekly reporter auto-close the issue when green? Proposed yes.
6. Should README count as `published: "npm"` for `exports-documented`? Proposed yes.

#### Follow-up issues (out of scope)

- Strict model-ID type mode (`PelenTypeConfig` augmentation), with an augmentation-through-re-export test matrix.
- A live provider catalog diff (`models:check`) in a secret-scoped environment that skips cleanly without credentials. It would catch unannounced vendor lifecycle changes.
- Verified pricing for current Known Models. Derive `REASONING_MODEL_RE` and capabilities from Known Models.
- Runtime lifecycle warnings: a router hook when `defaultModel` is deprecated or retired.
- Generic model typing for the chat/server `quickPicks` and AI settings overrides.
- Generated entry-point tables or include directives (approach C) once #83 lands.
- Strip Fence Directives from `llms-full.txt` and the skills bundle text.
- An internal link and anchor checker gate for site routes.
- #83: register the `generatedReference` corpus provider and generator, set `exports.enforceTypes: true`, and prune the baseline.

### 2i. Task decomposition

| # | Task | Files owned | Depends on | Seat |
| --- | --- | --- | --- | --- |
| T1 | Known Models: `src/ai/models.ts`; typed `defaultModel` on the openai/anthropic/opencode-go configs; `RequestOptions.model`; `JudgeRouteConfig.model`; exports; LanguageService completion test (dist); pricing-key test; public-api snapshot | `src/ai/models.ts`, `src/ai/types.ts`, `src/ai/index.ts`, `src/eval/server/scorers/llm-judge.ts`, `tests/ai/model-ids.test.ts`, `tests/ai/pricing*.test.ts`, `tests/__snapshots__/public-api.test.ts.snap` | — | **complex** (implementer-deep) |
| T2 | docs-sync core: context, corpus providers (marked), finding model, formatters (text/github/json), CLI and exit codes, config, empty baseline, **stub gates registered** (all eight return `[]`), `.d.mts`, `docs:check` script; CLI tests | `scripts/docs-check.mjs`, `scripts/lib/docs-sync/{index,corpus,config}.mjs`, `index.d.mts`, `baseline.json`, `gates/*.mjs` (stubs), `package.json` (script), `tests/docs-sync/cli.test.ts` | — | **complex** |
| T3 | Snippets gate: harness, fence grammar, chains, components.json usage, line mapping, shared Program; seeds; delete `skills.test.ts:284` | `gates/snippets.mjs`, `api-model.mjs` (Program factory), `tests/docs-sync/snippets.test.ts`, `tests/skills/skills.test.ts` (that block only) | T2 | **complex** |
| T4 | model-ids gate plus `KNOWN_MODEL_PATTERNS` consumption, ignore markers, `now`-based stale check; seeds | `gates/model-ids.mjs`, `tests/docs-sync/model-ids.test.ts` | T1, T2 | implementer |
| T5 | entry-points and claims gates; seeds; trim `workflows.test.ts:528-567` to non-entry-point facts | `gates/{entry-points,claims}.mjs`, `tests/docs-sync/{entry-points,claims}.test.ts`, `tests/workflows.test.ts` (that block) | T2 | implementer |
| T6 | exports-documented and coverage gates; api-model export and ChatEvent extraction; baseline seeding; seeds; trim `requiredFacts` lists and the glossary `THEME_IDS` test | `gates/{exports-documented,coverage}.mjs`, `api-model.mjs` (extraction functions), `baseline.json`, `tests/docs-sync/{exports,coverage}.test.ts` | T2, T3 (shared `api-model.mjs` Program) | **complex** |
| T7 | generated and site-live gates; `generateSiteArtifacts` refactor in `extract-api.mjs` (byte-identical output); seeds | `gates/{generated,site-live}.mjs`, `scripts/extract-api.mjs`, `tests/docs-sync/{generated,site-live}.test.ts` | T2 | implementer |
| T8 | CI: `ci.yml` step; `pages.yml` `scripts/lib/**`; derived site-inputs test; `docs-drift.yml`; `docs-drift-report.mjs` plus `planDriftIssueAction` tests; workflows-test updates | `.github/workflows/*`, `scripts/docs-drift-report.mjs`, `tests/workflows.test.ts` (CI and pages blocks), `tests/docs-sync/drift-report.test.ts` | T2 (flags), T5 (same test file, so sequence after T5) | implementer |
| T9 | Content fixes: model IDs (§2f), fence directives and declares, triage of latent snippet errors, claim and entry-point fixes, Known Models docs in `ai.md` and pelen-ai skill, `skills:write`, `tests/docs-sync/repo.test.ts` green | `site/content/**`, `skills/**`, `README.md`, `src/ui/eval/eval-scorer-studio.tsx`, `src/skills/data.ts`, `tests/docs-sync/repo.test.ts` | T1, T3–T7 | implementer (escalate to deep if the triage exceeds about 15 type errors) |
| T10 | System docs: ADR 0014, GLOSSARY terms and Model/Catalog cross-references, AGENTS.md (Key Commands, rule 6 enforcement, rule 7), `REQUIRED_GLOSSARY_TERMS` update | `docs/adr/0014-*.md`, `GLOSSARY.md`, `AGENTS.md`, `tests/skills/skills.test.ts` (glossary terms list) | T3 (same test file), T9 (the GLOSSARY coverage rule must stay green) | implementer |

**Parallel waves** (file-disjoint within each wave):

1. T1 ∥ T2
2. T3 ∥ T4 (once T1 is done) ∥ T5 ∥ T7. Each owns its own gate file and test file; the T2 stubs mean no shared edits to the index or config.
3. T6 (after T3, because it extends `api-model.mjs`) ∥ T8 (after T5)
4. T9
5. T10

The final `npm run docs:check`, `npm test` and `npm run site:build` verification happens at the end of T10.

The complex tasks (implementer-deep) are T1, T2, T3 and T6.
## 3. Driver decisions (override sections 0-2)

Chosen approach: **A** (docs-sync library + `docs:check` CLI + seed-drift tests + weekly drift workflow), with the amendments below.

### 3.1 Open questions resolved

1. **OpenCode Go table.** Seeded from two sources the driver checked on 2026-12-10: the live host catalog (`opencode-go/*` as listed by the T3 orchestrator) and the models.dev cache (`~/.cache/opencode/models.json`, 2026-11-03). Contributor-program, `-free` and `-preview` IDs are excluded (not stable public IDs).
   - `current`: `glm-5.4`, `glm-5.3`, `glm-5.3-flash`, `deepseek-v4-pro`, `deepseek-v4.1-flash`, `kimi-k3.1-pro`, `kimi-k3`, `minimax-m3`, `qwen3.8-max`, `qwen3.8-flash`, `mimo-v2.6-pro`, `hy4-flash`, `gpt-6-luna`, `claude-haiku-5-5`.
   - `deprecated`: `glm-5` and `glm-5.2` (replacement `glm-5.4`).
   - `claude-sonnet-5-5` is **not** listed under `opencode-go` (neither catalog lists it). The `demo/` use of `opencode-go / claude-sonnet-5-5` still passes the text scan because the scan resolves IDs across providers (`findKnownModels`). Changing the demo's provider mapping is out of scope.
   - `KNOWN_MODEL_PATTERNS` gains `\bqwen\d[\w.-]*`, `\bminimax-m\d[\w.-]*`, `\bmimo-v\d[\w.-]*`. Bare `qwen` (the vLLM custom ID in `pelen-ai`) still never matches.
2. **OpenAI IDs.** `gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.1-sol`, `gpt-6.1-terra`, `gpt-6-astra`, `gpt-6-luna` are treated as public OpenAI API IDs (README, demo and `REASONING_MODEL_RE` already assume `gpt-6*`).
3. **Pricing.** No new prices in #85. The `pelen-ai` cost example switches to caller-supplied pricing (§2f). Follow-up issue for verified current-model pricing.
4. **Mythos.** `claude-mythos-*` stay `current` with `note: "verified organizations only"`; they are real API IDs.
5. **Drift issue auto-close.** Yes.
6. **README** counts as `published: "npm"` and as a `documents: true` corpus document.

### 3.2 Amendments

- **Notice volume.** `exports-documented` type-only findings (hundreds today) are aggregated in text mode into one notice line per Entry Point (`N type-only exports undocumented in @pelen/kit/x; run with --verbose to list`). `--json` always carries every finding. `--verbose` lists them in text mode.
- **site-live stays opt-in.** It runs only in the weekly workflow (`--live`) and never in PR CI or `npm test`. Its fetch is injected so tests never touch the network.
- **CI step.** `npm run docs:check -- --format github` runs in the Node 24 leg only (`if: matrix.node-version == 24`): one annotated failure per PR, and `npm test` already runs the real-repo green test on both legs.
- **Runtime-agnostic code.** `src/ai/models.ts` has zero imports and no `node:*` (it ships in `@pelen/kit/ai`). Scripts under `scripts/` are host tooling and may use `node:*`.
- **Determinism.** The `generated` gate's in-process `generateSiteArtifacts()` must not write to `site/generated/`; the existing `extract-api.mjs` CLI keeps writing it exactly as today.
- **Sibling Entry Points.** No gate, test or config lists Entry Point specifiers. The only Entry Point inputs are `package.json#exports` and the `entryPointSites` table of *files/sections*. When #84/#86/#87 add exports, `docs:check` names every site to update.
- **#83 seam.** #83 registers a corpus provider and a generator in `scripts/lib/docs-sync/config.mjs` and flips `exports.enforceTypes`; no gate edits. `scripts/lib/site-docs.mjs` is untouched by #85.
- **Follow-up issues** (filed at land time, label `enhancement`, referencing #85 and the PR): strict model-ID type mode; live provider catalog diff (`models:check`); verified pricing + capability derivation from Known Models; runtime lifecycle warnings; generic model typing for chat/server quick picks and AI settings; generated entry-point tables (approach C) after #83; stripping Fence Directives from llms-full/skills bundle; internal link/anchor checker gate.

### 3.3 Success criteria (acceptance)

- Every ts/tsx/js/jsx fence in `site/content/**`, `README.md`, `skills/**` and every `components.json` usage type-checks against built public types in CI, or carries `no-check: <reason>`.
- `ModelId<P>` completes current IDs (proven by a LanguageService test against built `dist` types); no deprecated, retired or unknown model ID remains in docs, skills, README, `src/ui` strings or demo.
- `npm run docs:check` runs in CI and fails on each drift category, each proven by a seeded-drift test.
- `pages.yml` paths cover every site-build input (derived-set test); `docs-drift.yml` exists and is structurally tested.
- ADR 0014, GLOSSARY terms, AGENTS.md, skills and README are updated; `npm run skills:write` is clean.
- `npm run typecheck && npm run lint && npm run test && npm run verify:package && npm run site:build && npm run docs:check` are green locally and in CI.
