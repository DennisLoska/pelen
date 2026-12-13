# TSDoc, Doc Coverage Gate and API Reference Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every public export of every `@pelen/kit` Entry Point carries TSDoc that meets `docs/tsdoc-style.md`. A Doc Coverage Gate over the **built** `.d.ts` enforces it, every Doc Example type-checks against the published types, and pelen.dev plus `llms-full.txt` carry an API Reference generated from the same API Model. Spec: `docs/specs/2026-12-10-tsdoc-api-reference-design.md` (#83).

**Auto-approved:** `auto-approve: true`

**Architecture:** Tooling lives in `// @ts-check` `.mjs` modules with sibling `.d.mts` files (same style as `scripts/lib/site-docs.mjs`):

- `scripts/lib/api-model.mjs`: one `ts.Program` over every `package.json#exports` `types` file, producing a JSON-serializable API Model with Canonical Homes, kinds, members, docs, `{@link}` resolution and source locations.
- Three consumers read that model:
  - `doc-rules.mjs` (rules and Violations).
  - `check-examples.mjs` (one virtual-module program for all Doc Examples).
  - `api-reference.mjs` (Markdown pages).
- `scripts/doc-coverage.mjs` is the CLI.
- `tests/docs/*.test.ts` run in the existing `node` Vitest project, so CI needs no new job.
- A temporary per-Entry-Point baseline lets the 11 documentation slices land in parallel. Finalization deletes the baseline and makes the gate strict.

**Tech Stack:** TypeScript 6 compiler API (the repo's own `typescript`), Node ≥ 22 ESM, Vitest 5, SolidJS 1.9 + `@solidjs/router` (site), `marked` (site), Vite 8 `import.meta.glob`.

---

## Planner notes (spec gaps, contradictions and refinements, all resolved below)

1. **Anchor collisions on the real package.** `exportAnchor(name) = name.toLowerCase()` gives the same anchor to different exports on the same page:
   - `ToolMediaResult` / `toolMediaResult` (ai)
   - `THEME_INLINE_SCRIPT` / `themeInlineScript` (themes; `slugify` strips `_`)
   - `ZodStructuredSchema` / `zodStructuredSchema` (rpc)

   The spec's "renderer asserts unique anchors" would therefore fail. **Resolution:** the model assigns anchors by simulating `site/src/docs/doc-prose.tsx` heading-id generation over the page's heading sequence in render order, so later duplicates get `-2`, `-3`. `exportAnchor(name)` is kept as the *base* slug, which is `headingSlug` of `` `name` ``. A real-package test pins `ai#toolMediaResult → toolmediaresult` and `ai#ToolMediaResult → toolmediaresult-2`. An end-to-end test renders every page through the real `renderMarkdown` and checks that every generated `/api/<slug>#<anchor>` link target exists.
2. **External re-exports exist.** `ClassValue` comes from `clsx` (ui); `inferRouterInputs` and `inferRouterOutputs` come from `@trpc/server` (rpc). They cannot be documented by us. **Resolution:** add `ApiSymbol.external?: string` (the package name). These symbols are `canonical: false`, exempt from every rule, and rendered under "Re-exports" as "re-exported from `clsx`".
3. **Discriminated unions are common** (16 aliases, 79 inline arms, e.g. `ChatEvent`, `StreamEvent`, `RouterEvent`). Member `path` for arm members is `[<disc>=<literal>].<prop>` (e.g. `[type="delta"].text`), or `[<armIndex>].<prop>` when there is no discriminant. The discriminant properties themselves are exempt.
4. **Violation ids need a `detail` slot** (param names, tag names, example index) to stay unique. `Violation` gains `detail?: string`. Id format: `<rule>|<specifier>[#<symbol>][.<member>][:<detail>]`.
5. **Page header order.** `DocPage`/`splitDoc` treat the first paragraph after the H1 as the header description. So pages render H1, then the entry summary, then the "Generated … Do not edit." line as a blockquote. This is the spec's order with the two lines swapped.
6. **Built-in errors cannot satisfy `throws-format`.** `TypeError`, `RangeError`, `SyntaxError`, plain `Error` and `TRPCError` are not public `@pelen/kit` symbols. The style guide says to describe deliberately thrown built-ins in `@remarks` (or "Rejects with an `Error` when …" in `@returns`). `@throws` is reserved for pelen error classes.
7. **Mid-line `@default` (127 existing uses, `/** Text. @default 2 */`).** TS parses this as a block tag, and its text runs to the next tag, swallowing any following paragraph (verified). The model uses TS tag positions (`tag.pos` is at the `@`, verified) and takes the **first line** of the `@default` text as the value and the rest as prose. Any `@word` outside a code span becomes a tag, so `@pelen/kit` in prose must be backticked or it fires `unknown-tag`. TS has the same behavior in editor hovers.
8. **Spike result (pre-verified with the repo's TS 6).** A leading `/** … @packageDocumentation */` survives into the emitted `.d.ts` both with a following blank line and attached directly to `export * from`. The blank line collapses. Because TS can attach that comment to the first statement, the model **ignores any JSDoc block containing `@packageDocumentation` when reading a symbol's docs**. The `entry-summaries.json` fallback is not needed. T1a re-runs the spike as a guard.
9. **Raw-text boundary scan.** `tests/boundaries.test.ts:199` fails if any non-`ui`, non-`skills` `dist/**/*.{js,d.ts}` file contains the text `solid-js` or `@kobalte`, and comments count. Slices S1–S8 must never write those strings in comments or examples.
10. **`.gitignore` ignores `dist/` at any depth**, so the fixture package keeps its declarations under `tests/fixtures/api-model/lib/`. "Declared in dist" is generalized to "declared inside `packageRoot` and outside `node_modules`".
11. **T1 is split into T1a (model), T1b (rules), T1c (examples + CLI + baseline)** for reviewable units. T1a runs on `implementer-deep`. T2 depends only on T1a.
12. **`example-fence` lives in `doc-rules.mjs`, not `check-examples.mjs`.** It is model-only, and without it `doc-coverage` without `--examples` would accept fence-less examples. `example-import` and `example-compiles` stay in `check-examples`.
13. **Slice S3 is `src/chat/**` minus `src/chat/server/**`** (client code also lives in `highlight/` and `transports/`). Slice gates use `--entry`: a scan of today's package found zero symbols whose Canonical Home differs from their directory. UI slices add `--decl-path`.
14. **Existing tests need edits in T2:** the `KNOWN_PATHS` parity test (`tests/site/site-docs.test.ts:722`) because `/api` routes are added; `site/vite.config.ts` dev middleware so `docs/api/*.md` is served in `site:dev`.
15. **Overloads.** `@param` docs are pooled across all overload comments (first documented name wins). `param-unknown` fires only when a `@param` matches no parameter of any overload. Binding-pattern parameter *i* is satisfied by the *i*-th pooled `@param` tag.
16. **The CLI gains `--root <dir>` and `--baseline-dir <dir>`** so it can be tested against the fixture without writing into the repo. Example units with an `example-import` violation are not compiled.
17. **Signature rendering.** Functions print every overload. Type aliases and consts print in full, capped at 40 lines. Classes, interfaces and enums print a header only (`class X<T> extends Y`), because the Members table carries the body.
18. **Measured at `8a645e3`:** 14 `types` entries, 933 unique symbols, model load ~0.5 s.
19. `src/ai/providers/opencode-go.ts` is rewritten by `scripts/sync-version.mjs`. S1 must keep the line `export const PELEN_VERSION = "x.y.z";` byte-identical; put any doc comment on the line above.

---

## Shared contracts (type declarations, created in T1a–T2 exactly as written)

### `scripts/lib/api-model.d.mts` (T1a)

```ts
export interface EntryDescriptor {
  /** `package.json#exports` key, e.g. `"./chat/server"`. */
  key: string;
  /** Public specifier, e.g. `"@pelen/kit/chat/server"`. */
  specifier: string;
  /** `"chat-server"`; the `.` entry is `"kit"`. */
  slug: string;
  /** Absolute path of the `types` file. */
  typesFile: string;
}
export type ApiKind =
  | "function" | "component" | "icon" | "class" | "interface" | "type" | "const" | "enum" | "namespace";
export interface ApiLocation { dts: string; line: number; src?: string; srcLine?: number }
export interface ApiLink {
  /** Raw target as written, e.g. `"WidgetOptions.name"`. */
  raw: string;
  text: string;
  /** Resolved symbol id (`"core#WidgetOptions"`) or URL; absent when unresolved. */
  target?: string;
  /** Target exists in scope but is not a public export. */
  private?: boolean;
  external: boolean;
}
export interface ApiExampleBlock { lang: string; code: string; line: number }
export interface ApiExample { title?: string; blocks: ApiExampleBlock[]; line: number; problems: string[] }
export interface ApiDoc {
  summary: string;
  body?: string;
  remarks?: string;
  default?: string;
  deprecated?: string;
  experimental: boolean;
  internal: boolean;
  examples: ApiExample[];
  throws: { target?: string; text: string }[];
  see: string[];
  /** Insertion order = `@param` tag order (used for binding-pattern matching). */
  paramDocs: Record<string, string>;
  links: ApiLink[];
  /** Every block tag name and non-`link` inline tag name found, e.g. `["param", "since", "linkcode"]`. */
  tags: string[];
  returnsDoc?: string;
}
export interface ApiParam { name: string; type: string; optional: boolean; binding: boolean; doc?: string }
export interface ApiMember {
  path: string;
  kind: "property" | "method" | "constructor" | "call" | "index" | "enumMember";
  type: string;
  optional: boolean;
  readonly: boolean;
  discriminant: boolean;
  doc: ApiDoc;
  params?: ApiParam[];
  location: ApiLocation;
}
export interface ApiSymbol {
  /** `${homeSlug}#${name}`, or `external:<package>#<name>`. */
  id: string;
  name: string;
  home: string;
  anchor: string;
  kind: ApiKind;
  isError: boolean;
  callable: boolean;
  external?: string;
  returnKind: "value" | "void" | "element" | "none";
  signatures: string[];
  typeParams: { name: string; doc?: string }[];
  params: ApiParam[];
  returns?: { type: string; doc?: string };
  members: ApiMember[];
  doc: ApiDoc;
  location: ApiLocation;
}
export interface ApiEntry {
  key: string;
  specifier: string;
  slug: string;
  /** Path relative to the package root, e.g. `"dist/chat/index.d.ts"`. */
  typesFile: string;
  summary?: string;
  summaryLocation: ApiLocation;
  aliasOf?: string;
  exports: { name: string; symbolId: string; canonical: boolean }[];
}
export interface ApiModel {
  packageName: string;
  version: string;
  entries: ApiEntry[];
  symbols: Record<string, ApiSymbol>;
}
export interface ApiGroup { title: string; symbols: ApiSymbol[] }
export declare const GROUP_TITLES: readonly string[];
export function typesEntries(pkgJson: { name: string; exports?: Record<string, unknown> }, packageRoot: string): EntryDescriptor[];
export function loadApiModel(options: { packageRoot: string; entries?: EntryDescriptor[] }): ApiModel;
export function headingSlug(text: string): string;
export function exportAnchor(name: string): string;
export function decodeVlq(segment: string): number[];
export function groupOf(symbol: ApiSymbol): string;
export function groupedHomeSymbols(model: ApiModel, slug: string): ApiGroup[];
```

### `scripts/lib/doc-rules.d.mts` (T1b)

```ts
import type { ApiLocation, ApiModel } from "./api-model.mjs";
export type RuleId =
  | "entry-summary" | "summary" | "member-summary" | "example-required" | "param" | "param-unknown"
  | "returns" | "returns-void" | "throws-format" | "default-required" | "unknown-tag" | "unresolved-link"
  | "link-private" | "internal-export" | "deprecated-reason" | "example-fence" | "example-import" | "example-compiles";
export interface Violation {
  rule: RuleId;
  specifier: string;
  /** Export name; `""` for `entry-summary`. */
  symbol: string;
  member?: string;
  detail?: string;
  message: string;
  location: ApiLocation;
}
export interface CoverageFilter {
  /** Entry keys (`./chat`) or slugs (`chat`). */
  entries?: readonly string[];
  /** Package-root-relative prefixes of the declaring `.d.ts` file (OR-ed). */
  declPath?: readonly string[];
}
export interface CoverageRow { slug: string; specifier: string; exports: number; documented: number; violations: number }
export declare const TAG_VOCABULARY: readonly string[];
export function checkDocCoverage(model: ApiModel, filter?: CoverageFilter): Violation[];
export function matchesFilter(model: ApiModel, home: string, location: ApiLocation, filter?: CoverageFilter): boolean;
export function violationId(violation: Violation): string;
export function formatViolation(violation: Violation): string;
export function readBaseline(dir: string): Set<string>;
export function writeBaseline(dir: string, violations: readonly Violation[], model: ApiModel): string[];
export function coverageRows(model: ApiModel, violations: readonly Violation[], filter?: CoverageFilter): CoverageRow[];
```

### `scripts/lib/check-examples.d.mts` (T1c)

```ts
import type { ApiLocation, ApiModel } from "./api-model.mjs";
import type { CoverageFilter, Violation } from "./doc-rules.mjs";
export interface ExampleUnit {
  specifier: string;
  symbol: string;
  member?: string;
  exampleIndex: number;
  blockIndex: number;
  lang: "ts" | "tsx";
  code: string;
  fileName: string;
  /** Points at the block's first code line. */
  location: ApiLocation;
}
export interface VirtualModule { fileName: string; source: string }
export interface ExampleDiagnostic { fileName: string; line: number; column: number; code: number; message: string }
export function collectExamples(model: ApiModel, filter?: CoverageFilter): ExampleUnit[];
export function isAllowedExampleImport(specifier: string, packageName: string): boolean;
export function compileVirtualModules(
  files: readonly VirtualModule[],
  options: { packageRoot: string; paths?: Record<string, string[]> },
): ExampleDiagnostic[];
export function compileExamples(units: readonly ExampleUnit[], options: { packageRoot: string }): Violation[];
```

### `scripts/lib/api-reference.d.mts` (T2)

```ts
import type { ApiModel } from "./api-model.mjs";
export interface ApiReferencePage {
  slug: string;
  specifier: string;
  /** Plain specifier, used as link text. */
  title: string;
  summary: string;
  /** `""` for alias entries (no own page). */
  markdown: string;
  aliasOf?: string;
}
export type ApiReferenceIndexEntry = Omit<ApiReferencePage, "markdown">;
export function apiReferencePages(model: ApiModel): ApiReferencePage[];
export function renderApiReferenceMarkdown(model: ApiModel, slug: string): string;
export function renderApiIndexMarkdown(model: ApiModel): string;
```

---

### Task T0: TSDoc standard, ADR-0014 and glossary terms

**Files:**
- Create: `docs/tsdoc-style.md`
- Create: `docs/adr/0014-built-declaration-api-model.md`
- Modify: `GLOSSARY.md` (append five entries at the end)

**Depends on:** none (can run in parallel with T1a)
**Seat:** implementer only (docs, no behavior)
**Glossary terms / seams preserved:** introduces API Model, Canonical Home, Doc Coverage Gate, Doc Example, API Reference. Uses Entry Point, Cooldown, Route, Chat Engine and Optional Peer with existing capitalization.

- [ ] **Step 1: Write `docs/tsdoc-style.md` with exactly this content**

````markdown
# TSDoc standard for `@pelen/kit`

Every public export of every Entry Point is documented to this standard. The **Doc Coverage Gate** checks the shipped `.d.ts`, not `src/`, because the declarations are what editors and the generated **API Reference** read.

```bash
npm run build
npm run docs:coverage                                    # every Entry Point, including Doc Examples
node scripts/doc-coverage.mjs --entry chat --examples    # one Entry Point
node scripts/doc-coverage.mjs --entry ui --decl-path dist/ui/eval/ --examples --strict
```

Violations print as `<specifier>#<export>[.<member>] <rule>: <message> (dist/…d.ts:<line> → src/…:<line>)`.

## 1. Anatomy

```ts
/**
 * Creates a Router that walks the configured Routes and applies Cooldowns.   ← one-sentence summary
 *
 * Retries and Fallback follow the {@link RoutingPolicy}.                     ← optional body (Markdown)
 *
 * @typeParam T - …
 * @param config - Providers, policy and stores.
 * @returns A ready Router.
 * @throws {@link PelenError} with `code` `"configuration"` when no provider is configured.
 * @remarks Server-only: reads provider keys from `process.env`.
 * @example
 * ```ts
 * …
 * ```
 * @see {@link pelen}
 */
```

Block tags appear in this order: `@typeParam`, `@param`, `@returns`, `@throws`, `@default`, `@remarks`, `@example`, `@see`, `@experimental` / `@deprecated`.

## 2. Summary (`summary`, `member-summary`)

One sentence ending in `.`, `!` or `?`. A code span or `{@link}` may come right before the period. Functions start with a verb; types and members start with a noun phrase. Never restate the name.

```ts
// ✅
/** Creates a Cooldown store backed by a JSON file. */
/** Options for {@link fileCooldownStore}. */
// ❌ restates the name, no period
/** fileCooldownStore */
// ❌ no terminal punctuation
/** Options for the file store */
```

Doc comments never contain Markdown headings (`#`); use bold text instead.

## 3. Tag vocabulary (`unknown-tag`)

Allowed: `@param`, `@typeParam`, `@returns`, `@throws`, `@default`, `@remarks`, `@example`, `@see`, `@deprecated`, `@experimental`, `@packageDocumentation`, inline `{@link}`. `@internal` may only appear on code that no Entry Point exports (`internal-export`).

| Rejected | Use |
| --- | --- |
| `@return` | `@returns` |
| `@defaultValue` | `@default` |
| `@beta`, `@alpha` | `@experimental` |
| `@since`, `@privateRemarks`, `{@linkcode}`, `{@inheritDoc}` | prose, or nothing |

Any `@word` outside a code span starts a tag (TypeScript parses it that way in hovers too). Write `` `@pelen/kit/ui` ``, never a bare @pelen/kit/ui.

```ts
// ✅
/** Re-exported from `@pelen/kit/ai`. */
// ❌ "@pelen" becomes an unknown tag and the hover is truncated
/** Re-exported from @pelen/kit/ai. */
```

## 4. Parameters (`param`, `param-unknown`)

`@param name - Description.` for every parameter of every overload. Docs are pooled across overloads, so one comment may document all of them. Stale names fail. A destructured parameter is matched by position. Components are exempt because their `*Props` interface documents the props. Document options objects on their `*Options` interface, never with `@param options.x`.

```ts
// ✅
/** … @param state - Current chat state. @param input - Event or action to apply. */
// ❌ missing `input`, stale `event`
/** … @param state - Current chat state. @param event - Event. */
```

## 5. Returns (`returns`, `returns-void`)

`@returns` describes the value. Promises say "Resolves to …"; streams say what is yielded. It is omitted for `void`, `Promise<void>`, `never` and components (`JSX.Element`), and writing it there fails. Built-in errors that are thrown or rejected deliberately (`TypeError`, `RangeError`, `SyntaxError`, plain `Error`, tRPC `TRPCError`) are described in `@remarks` (or "Rejects with an `Error` when …" inside `@returns`), never in `@throws`.

```ts
// ✅
/** … @returns Resolves to the latest snapshot. */
// ❌ on a void function
/** … @returns Nothing. */
```

## 6. Throws (`throws-format`)

`@throws` starts with `{@link X}`, where `X` is a public error class. Link the most specific class and name the code. For async APIs write "Rejects with". Only document deliberate errors.

```ts
// ✅
/** @throws {@link PelenError} with `code` `"routes_exhausted"` when every Route fails. */
/** @throws {@link ChatEngineError} with `code` `"busy"` when the session already streams. */
/** @throws {@link ModelNotAllowedError} when the model is outside the Allowlist. */
// ❌ no link
/** @throws Error when it fails. */
```

Error classes: `PelenError` (+ `ModelNotAllowedError`, `RoutesExhaustedError`; `ErrorCode`), `ChatEngineError` (`ChatEngineErrorCode`), `AiSettingsError` (`AiSettingsErrorCode`), `ChatSessionNotFoundError`, `EvalEngineError` (`EvalErrorCode`), `EvalClientError`.

## 7. Defaults (`default-required`)

Every optional, non-function member of an interface or alias named `*Options`, `*Config`, `*Init` or `*Settings` has `@default`. The value is a TypeScript expression on the first line; prose may follow. A computed or absent default is written `@default undefined` followed by prose. `*Props` interfaces are exempt.

```ts
// ✅
/** Lock wait in milliseconds. @default 2000 */
/** Storage key. @default "pelen-theme" */
/**
 * File path.
 * @default undefined — resolves to `pelen/cooldowns.json` in the per-user cache directory.
 */
// ❌ default in prose only
/** Lock wait in milliseconds. Default `2000`. */
```

## 8. Examples (`example-required`, `example-fence`, `example-import`, `example-compiles`)

Functions, callable consts, components and non-error classes with a public constructor need at least one `@example` containing a ` ```ts ` or ` ```tsx ` fence. Icons (documented by `createIcon` and the Icon Catalog) and error classes are exempt. Every Doc Example is compiled, never executed, against the published types as its own module. Rules for examples:

- Optional title line, then the fence.
- Self-contained, with public imports only: `@pelen/kit*`, `solid-js*`, `zod`, `@trpc/*`, `node:*`.
- Host values use `declare const store: ChatSessionStore;`.
- Keys come from `process.env.*`; URLs use `https://example.com`.
- Top-level `await` is allowed. Aim for 25 lines or fewer.
- Components use Solid TSX.
- Never write `*/`, and no line may start with `@`.
- Outside `src/ui` and `src/skills`, never mention `solid-js` or `@kobalte`, because `tests/boundaries.test.ts` scans built server files as text.

```ts
// ✅
/**
 * @example
 * ```ts
 * import { fileCooldownStore, pelen } from "@pelen/kit/ai";
 *
 * const builder = pelen().cooldowns(fileCooldownStore({ lockTimeoutMs: 5_000 }));
 * ```
 */
// ❌ no fence, relative import, inline secret
/**
 * @example
 * import { pelen } from "../src/ai";
 * pelen({ providers: [openai({ apiKey: "sk-live-…" })] });
 */
```

## 9. Remarks

Use `@remarks` for runtime caveats: server-only or Node APIs, isomorphic guarantees, required Optional Peers, SSE/streaming semantics, quota and Cooldown behavior, and deliberately thrown built-in errors.

## 10. See also

One `@see` per reference: `@see {@link createChatHandler}` or a URL.

## 11. Deprecation and stability (`deprecated-reason`)

`@deprecated` names the replacement with `{@link}` or a code span. `@experimental` marks APIs that may change in a minor release.

```ts
// ✅
/** @deprecated Use {@link createChatEngine} instead. */
// ❌
/** @deprecated */
```

## 12. Members (`member-summary`)

Every member has a summary. Callbacks say when they are called. Discriminant properties of a discriminated union (`type: "delta"`) need no doc.

## 13. Links (`unresolved-link`, `link-private`)

`{@link X}`, `{@link X | text}` and `{@link X.member}` must resolve to a public export; URLs are allowed. Links render as `/api/<entry>#<anchor>` in the API Reference.

## 14. Entry Point intro (`entry-summary`)

Every Entry Point that is not an alias starts `src/<entry>/index.ts` with:

```ts
/**
 * Fetch-standard chat server handlers, the Chat Engine and Chat Session Stores.
 *
 * @packageDocumentation
 */
```

## 15. Vocabulary

Use GLOSSARY.md terms with their capitalization (Router, Route, Cooldown, Entry Point, Chat Engine, Eval Engine, …).
````

- [ ] **Step 2: Write `docs/adr/0014-built-declaration-api-model.md` with exactly this content**

```markdown
# ADR-0014: Built-declaration API Model as the single source for doc coverage, example checking, and the generated API Reference

`@pelen/kit` documents its public surface with TSDoc in `src/`. It verifies and publishes that documentation from one in-house **API Model** built with the repository's own `typescript` over the **built** `dist/**/*.d.ts` files of every `package.json#exports` `types` entry. The Doc Coverage Gate (`scripts/lib/doc-rules.mjs`), Doc Example compilation (`scripts/lib/check-examples.mjs`), and the API Reference renderer (`scripts/lib/api-reference.mjs`) all read that model.

**Status:** accepted

**Considered Options:**
- **`@microsoft/api-extractor` + `api-documenter`:** Rejected because it needs one config per Entry Point, rejects our `@default` tag (it wants `@defaultValue`; 127 existing uses), produces weak Markdown, cannot compile examples, and is a heavy dependency.
- **TypeDoc (+ markdown plugin) with `validation.notDocumented`:** Rejected because it lags TypeScript releases (we are on TS 6), its JSON and anchor model fights the site and `llms` pipeline, it cannot compile examples, and it cannot express our exemptions (icons, discriminants, `*Props` defaults, Canonical Homes).
- **In-house API Model over the built `.d.ts` (chosen):** Adds no dependencies. One model feeds the gate, the example checker and the renderer with exact rules and anchors. It extends TS-checker code the repo already owns (`extractApi`, the skills snippet checker). New Entry Points are picked up from `package.json#exports` without code changes.

**Consequences:**
- Documentation is enforced against what consumers' editors actually show (`.d.ts` hovers), so `npm run build` must run before `npm run docs:coverage`.
- Each exported symbol has exactly one Canonical Home (the exporting Entry Point whose `dist` directory is the longest prefix of its declaration file). Other Entry Points list it under "Re-exports".
- pelen.dev pages, `/docs/api/<slug>.md`, and `llms-full.txt` are one generated Markdown artifact rendered through the existing `DocPage`/`DocProse` components and cannot drift from the code.
- We own about 1.5k lines of tooling and its tests (`tests/docs/**`, fixture package `tests/fixtures/api-model/`).
- `main` ships at 100% coverage. A per-Entry-Point baseline (`scripts/doc-coverage-baseline/`) may exist only on a feature branch while documentation slices land.
```

- [ ] **Step 3: Append to the end of `GLOSSARY.md` exactly**

```markdown

### API Model

The JSON-serializable description of every public export of every Entry Point (`ApiModel`, built by `loadApiModel` in `scripts/lib/api-model.mjs`), read from the built `.d.ts` files with the repository's own TypeScript compiler. It feeds the Doc Coverage Gate, Doc Example compilation, and the API Reference.

_Considered_: API extract, doc model, declaration index.

### Canonical Home

The single Entry Point that owns an exported symbol in the API Model: the exporting Entry Point whose `dist` directory is the longest prefix of the symbol's declaration file, falling back to the first exporting Entry Point in `package.json#exports` order. Other Entry Points list the symbol as a re-export that links to its Canonical Home.

_Considered_: Primary entry, owner module, source entry.

### Doc Coverage Gate

The CI-enforced rule set (`checkDocCoverage` plus Doc Example compilation, run by `npm run docs:coverage` and `tests/docs/*.test.ts`) requiring every public export, member, parameter, and Entry Point to carry TSDoc that meets `docs/tsdoc-style.md`.

_Considered_: Doc lint, documentation check, coverage threshold.

### Doc Example

A fenced `ts` or `tsx` block inside an `@example` TSDoc tag, compiled (never executed) against the published `@pelen/kit` types as its own virtual module.

_Considered_: Snippet, code sample, doctest.

### API Reference

The per-Entry-Point Markdown reference (`/api/<slug>` on pelen.dev, `/docs/api/<slug>.md`, and the API section of `llms-full.txt`) generated at `site:build` from the API Model, so it cannot drift from the published declarations.

_Considered_: API docs, TypeDoc output, reference manual.
```

- [ ] **Step 4: Verify nothing regressed**

Run: `npx vitest run tests/skills/skills.test.ts`
Expected: PASS (glossary section assertions still hold).

- [ ] **Step 5: Commit**

```bash
git add docs/tsdoc-style.md docs/adr/0014-built-declaration-api-model.md GLOSSARY.md
git commit -m "docs: TSDoc standard, ADR-0014 and API Model glossary terms (#83)"
```

---

### Task T1a: API Model over built declarations

**Files:**
- Create: `scripts/lib/api-model.mjs`, `scripts/lib/api-model.d.mts` (contract above)
- Create fixture: `tests/fixtures/api-model/package.json`, `lib/index.d.ts`, `lib/core/{index,fns,types,errors,consts,bad}.d.ts`, `lib/core/fns.d.ts.map`, `lib/extra/index.d.ts`, `lib/ui/index.d.ts`
- Test: `tests/docs/api-model.test.ts`
- Modify: `tsconfig.json` (`exclude` += `"tests/fixtures/api-model"`), `eslint.config.mjs` (`ignores` += `"tests/fixtures/api-model/**"`)

**Depends on:** none
**Seat:** tester (red: fixture + test + config edits), then implementer-deep
**Glossary terms / seams preserved:** API Model, Canonical Home, Entry Point. There are no `src/` changes, and the import-direction invariants are untouched (tooling lives in `scripts/`).

Config findings: Vitest's `node` project already includes `tests/**/*.test.ts`, so no `vitest.config.ts` change is needed. `tsconfig.json` includes `tests/**/*.ts`, which matches the fixture `.d.ts` files, so the fixture is excluded to keep its deliberate defects out of `npm run typecheck`. `typescript-eslint` lints `.d.ts`, so the fixture is ignored there too.

- [ ] **Step 1 (tester): Create the fixture package exactly**

`tests/fixtures/api-model/package.json`:

```json
{
  "name": "@fixture/kit",
  "version": "1.2.3",
  "type": "module",
  "exports": {
    ".": { "types": "./lib/index.d.ts", "import": "./lib/index.js" },
    "./core": { "types": "./lib/core/index.d.ts", "import": "./lib/core/index.js" },
    "./core/styles.css": "./lib/core/styles.css",
    "./extra": { "types": "./lib/extra/index.d.ts", "import": "./lib/extra/index.js" },
    "./ui": { "types": "./lib/ui/index.d.ts", "solid": "./lib/ui/index.jsx", "import": "./lib/ui/index.js" },
    "./package.json": "./package.json"
  }
}
```

`lib/index.d.ts`:

```ts
export * from "./core/index.js";
```

`lib/core/index.d.ts`:

```ts
/**
 * Core utilities of the fixture kit.
 *
 * @packageDocumentation
 */
export * from "./fns.js";
export * from "./types.js";
export * from "./errors.js";
export * from "./consts.js";
export * from "./bad.js";
```

`lib/core/fns.d.ts`:

````ts
import type { Pair, Widget, WidgetEvent, WidgetOptions } from "./types.js";
/**
 * Creates a widget.
 *
 * Widgets render once per call.
 *
 * @param options - Widget options.
 * @returns The new widget.
 * @throws {@link KitError} when `options.name` is empty.
 * @example Basic usage
 * ```ts
 * import { createWidget } from "@fixture/kit/core";
 *
 * const widget = createWidget({ name: "a" });
 * if (widget) {
 *     widget.render();
 * }
 * ```
 */
export declare function createWidget(options: WidgetOptions): Widget;
/**
 * Formats a value.
 *
 * @param value - Value to format.
 * @param digits - Fraction digits.
 * @returns The formatted text.
 * @example
 * ```ts
 * import { format } from "@fixture/kit/core";
 *
 * format(1);
 * format(1, 2);
 * ```
 */
export declare function format(value: number): string;
export declare function format(value: number, digits: number): string;
/**
 * Creates a widget event.
 *
 * @param type - Event type.
 * @returns The event.
 * @example
 * ```ts
 * import { widgetEvent } from "@fixture/kit/core";
 *
 * const event = widgetEvent("open");
 * ```
 */
export declare function widgetEvent(type: "open"): WidgetEvent;
/**
 * Formats quickly.
 *
 * @param value - Value to format.
 * @returns The formatted text.
 * @example
 * ```ts
 * import { quickFormat } from "@fixture/kit/core";
 *
 * const text: string = quickFormat(2);
 * ```
 */
export declare const quickFormat: (value: number) => string;
/**
 * Waits for pending renders.
 *
 * @example
 * ```ts
 * import { promiseVoid } from "@fixture/kit/core";
 *
 * await promiseVoid();
 * ```
 */
export declare function promiseVoid(): Promise<void>;
/**
 * Sums a pair.
 *
 * @param pair - The pair to sum.
 * @returns The sum.
 * @example
 * ```ts
 * import { withBinding } from "@fixture/kit/core";
 *
 * const sum = withBinding({ a: 1, b: 2 });
 * ```
 */
export declare function withBinding({ a, b }: Pair): number;
````

`lib/core/fns.d.ts.map`: one JSON line. Generate it with
`node -e 'process.stdout.write(JSON.stringify({version:3,file:"fns.d.ts",sourceRoot:"",sources:["../../src/core/fns.ts"],names:[],mappings:"AAoBA"+";AACA".repeat(99)}))' > tests/fixtures/api-model/lib/core/fns.d.ts.map`.

The first segment `AAoBA` maps generated line 1 to source line 21 (VLQ `oB` = +20, which exercises continuation digits), and every `;AACA` adds one line. So for every line L, `srcLine = L + 20`.

`lib/core/types.d.ts`:

```ts
/** Options for {@link createWidget}. */
export interface WidgetOptions {
    /** Widget name. */
    name: string;
    /**
     * Render retries.
     * @default 3
     */
    retries?: number;
    size?: number;
    /** Optional label without a default. */
    label?: string;
    /** Called after each render. */
    onRender?: () => void;
    /**
     * Nested retry policy.
     * @default undefined — retries are disabled.
     */
    retry?: {
        /** Maximum attempts. @default 2 */
        maxAttempts?: number;
        backoff?: number;
    };
}
/** A rendered widget. */
export interface Widget {
    /** Renders the widget. */
    render(): void;
}
/** Props of {@link Widget} views. */
export interface WidgetProps {
    /** Optional title. */
    title?: string;
}
/** Events emitted by a widget. */
export type WidgetEvent = {
    type: "open";
    /** Opening timestamp. */
    at: number;
} | {
    type: "close";
    reason: string;
};
/** A pair of numbers. */
export type Pair = {
    /** First value. */
    a: number;
    /** Second value. */
    b: number;
};
/** Widget sizes. */
export declare enum WidgetSize {
    /** Small widgets. */
    Small = 0,
    Large = 1
}
interface Base {
    /** Stable identifier. */
    id: string;
}
/** A child record. */
export interface Child extends Base {
    /** Display name. */
    name: string;
}
export {};
```

`lib/core/errors.d.ts`:

```ts
/** Failure codes of {@link KitError}. */
export type KitErrorCode = "denied" | "exhausted";
/** Base error of the fixture kit. */
export declare class KitError extends Error {
    /** Machine-readable failure code. */
    readonly code: KitErrorCode;
    /**
     * Creates a kit error.
     *
     * @param code - Failure code.
     */
    constructor(code: KitErrorCode);
}
/** Raised when {@link WidgetOptions.name | a name} is not allowed. */
export declare class NotAllowedError extends KitError {
    /** Creates the error. */
    constructor();
}
```

`lib/core/consts.d.ts`:

````ts
import type { Widget, WidgetOptions } from "./types.js";
/** Default widget options. */
export declare const DEFAULT_OPTIONS: Readonly<WidgetOptions>;
/** Schema validating widget input. */
export declare const WidgetSchema: {
    shape: {
        name: string;
    };
    parse(input: unknown): Widget;
};
/**
 * Caches widgets.
 *
 * @example
 * ```ts
 * import { WidgetCache } from "@fixture/kit/core";
 *
 * const cache = new WidgetCache(10);
 * cache.clear();
 * ```
 */
export declare class WidgetCache {
    private store;
    /**
     * Creates a cache.
     *
     * @param size - Maximum entries.
     */
    constructor(size: number);
    /** Number of cached widgets. */
    get count(): number;
    /** Clears the cache. */
    clear(): void;
}
````

`lib/core/bad.d.ts` (one deliberate defect per export):

````ts
export declare function noSummary(): void;
/**
 * Does a thing
 *
 * @example
 * ```ts
 * import { noPeriod } from "@fixture/kit/core";
 *
 * noPeriod();
 * ```
 */
export declare function noPeriod(): void;
/**
 * Joins values.
 *
 * @param a - First value.
 * @param c - Stale name.
 * @returns The joined text.
 * @example
 * ```ts
 * import { missingParam } from "@fixture/kit/core";
 *
 * missingParam("a", 1);
 * ```
 */
export declare function missingParam(a: string, b: number): string;
/**
 * Does nothing.
 *
 * @returns Nothing.
 * @example
 * ```ts
 * import { voidWithReturns } from "@fixture/kit/core";
 *
 * voidWithReturns();
 * ```
 */
export declare function voidWithReturns(): void;
/**
 * Reads a value.
 *
 * @example
 * ```ts
 * import { noReturns } from "@fixture/kit/core";
 *
 * noReturns();
 * ```
 */
export declare function noReturns(): string;
/**
 * Fails loudly.
 *
 * @throws Error when it fails.
 * @example
 * ```ts
 * import { badThrows } from "@fixture/kit/core";
 *
 * badThrows();
 * ```
 */
export declare function badThrows(): void;
/**
 * Fails with a non-error link.
 *
 * @throws {@link WidgetOptions} when it fails.
 * @example
 * ```ts
 * import { badThrowsNonError } from "@fixture/kit/core";
 *
 * badThrowsNonError();
 * ```
 */
export declare function badThrowsNonError(): void;
/**
 * Uses legacy tags.
 *
 * @since 1.0
 * @return Nothing.
 * @example
 * ```ts
 * import { badTag } from "@fixture/kit/core";
 *
 * badTag();
 * ```
 */
export declare function badTag(): void;
/**
 * Calls {@link nowhere} and {@link Hidden}.
 *
 * @example
 * ```ts
 * import { badLink } from "@fixture/kit/core";
 *
 * badLink();
 * ```
 */
export declare function badLink(): void;
/**
 * Old API.
 *
 * @deprecated
 * @example
 * ```ts
 * import { deprecatedNoReason } from "@fixture/kit/core";
 *
 * deprecatedNoReason();
 * ```
 */
export declare function deprecatedNoReason(): void;
/**
 * Hidden helper.
 *
 * @internal
 * @example
 * ```ts
 * import { internalFn } from "@fixture/kit/core";
 *
 * internalFn();
 * ```
 */
export declare function internalFn(): void;
/**
 * Has a bare example.
 *
 * @example
 * badExampleFence();
 */
export declare function badExampleFence(): void;
/**
 * Imports a foreign package.
 *
 * @example
 * ```ts
 * import { chunk } from "lodash";
 *
 * chunk([1], 1);
 * ```
 */
export declare function badExampleImport(): void;
/**
 * Has a broken example.
 *
 * @example
 * ```ts
 * import { badExampleCompile } from "@fixture/kit/core";
 * badExampleCompile(1);
 * ```
 */
export declare function badExampleCompile(): void;
interface Hidden {
    /** Hidden value. */
    value: number;
}
export {};
````

`lib/extra/index.d.ts` (no `@packageDocumentation`, on purpose):

````ts
export { createWidget, format as formatValue } from "../core/fns.js";
export type { ClassValue } from "clsx";
/**
 * Doubles a number.
 *
 * @param n - Input value.
 * @returns Twice `n`.
 * @example
 * ```ts
 * import { double } from "@fixture/kit/extra";
 *
 * const four: number = double(2);
 * ```
 */
export declare function double(n: number): number;
````

`lib/ui/index.d.ts`:

````ts
/**
 * Fixture UI components.
 *
 * @packageDocumentation
 */
import type { Component, JSX } from "solid-js";
/** Props of {@link Panel}. */
export interface PanelProps {
    /** Panel title. */
    title: string;
    /** Optional footer content. */
    footer?: JSX.Element;
}
/**
 * Renders a titled panel.
 *
 * @example
 * ```tsx
 * import { Panel } from "@fixture/kit/ui";
 *
 * const view = <Panel title="Hello" />;
 * ```
 */
export declare function Panel(props: PanelProps): JSX.Element;
/** Renders a badge. */
export declare function Badge(props: PanelProps): JSX.Element;
/** Props shared by icons. */
export interface IconProps {
    /** Size in pixels. */
    size?: number;
}
/**
 * Creates an icon component.
 *
 * @param name - Display name.
 * @returns The icon component.
 * @example
 * ```tsx
 * import { createIcon } from "@fixture/kit/ui";
 *
 * const IconStar = createIcon("Star");
 * const view = <IconStar size={16} />;
 * ```
 */
export declare function createIcon(name: string): Component<IconProps>;
/** Geometric dot icon. */
export declare const IconDot: Component<IconProps>;
````

- [ ] **Step 2 (tester): Config edits.** In `tsconfig.json` set `"exclude": ["site", "demo", "dist", "tests/fixtures/api-model"]`. In `eslint.config.mjs` add `"tests/fixtures/api-model/**",` to the first `ignores` array.

- [ ] **Step 3 (tester): Write `tests/docs/api-model.test.ts`**

```ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  decodeVlq,
  exportAnchor,
  groupedHomeSymbols,
  headingSlug,
  loadApiModel,
  typesEntries,
} from "../../scripts/lib/api-model.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const fixtureRoot = resolve(repoRoot, "tests/fixtures/api-model");
const fixturePkg = JSON.parse(readFileSync(resolve(fixtureRoot, "package.json"), "utf8")) as {
  name: string;
  exports: Record<string, unknown>;
};
const model = loadApiModel({ packageRoot: fixtureRoot });
const sym = (id: string) => {
  const symbol = model.symbols[id];
  if (!symbol) throw new Error(`missing symbol ${id}`);
  return symbol;
};
const entry = (slug: string) => {
  const found = model.entries.find((candidate) => candidate.slug === slug);
  if (!found) throw new Error(`missing entry ${slug}`);
  return found;
};

describe("typesEntries", () => {
  it("lists one descriptor per exports entry with a types condition, in exports order", () => {
    expect(typesEntries(fixturePkg, fixtureRoot)).toEqual([
      { key: ".", specifier: "@fixture/kit", slug: "kit", typesFile: resolve(fixtureRoot, "lib/index.d.ts") },
      { key: "./core", specifier: "@fixture/kit/core", slug: "core", typesFile: resolve(fixtureRoot, "lib/core/index.d.ts") },
      { key: "./extra", specifier: "@fixture/kit/extra", slug: "extra", typesFile: resolve(fixtureRoot, "lib/extra/index.d.ts") },
      { key: "./ui", specifier: "@fixture/kit/ui", slug: "ui", typesFile: resolve(fixtureRoot, "lib/ui/index.d.ts") },
    ]);
  });

  it("derives nested slugs and skips CSS and package.json entries", () => {
    const pkg = {
      name: "@x/y",
      exports: {
        "./chat/server": { types: "./dist/chat/server/index.d.ts", import: "./dist/chat/server/index.js" },
        "./a.css": "./dist/a.css",
        "./package.json": "./package.json",
      },
    };
    expect(typesEntries(pkg, "/root")).toEqual([
      { key: "./chat/server", specifier: "@x/y/chat/server", slug: "chat-server", typesFile: resolve("/root", "dist/chat/server/index.d.ts") },
    ]);
  });
});

describe("loadApiModel on the fixture package", () => {
  it("reads package metadata and entries in exports order", () => {
    expect(model.packageName).toBe("@fixture/kit");
    expect(model.version).toBe("1.2.3");
    expect(model.entries.map((e) => e.slug)).toEqual(["kit", "core", "extra", "ui"]);
    expect(entry("core").typesFile).toBe("lib/core/index.d.ts");
  });

  it("reads @packageDocumentation summaries and detects alias entries", () => {
    expect(entry("core").summary).toBe("Core utilities of the fixture kit.");
    expect(entry("ui").summary).toBe("Fixture UI components.");
    expect(entry("extra").summary).toBeUndefined();
    expect(entry("kit").aliasOf).toBe("core");
    expect(entry("core").aliasOf).toBeUndefined();
    expect(entry("extra").aliasOf).toBeUndefined();
  });

  it("assigns Canonical Homes and lists re-exports, renamed re-exports, and external re-exports", () => {
    expect(entry("extra").exports).toEqual([
      { name: "ClassValue", symbolId: "external:clsx#ClassValue", canonical: false },
      { name: "createWidget", symbolId: "core#createWidget", canonical: false },
      { name: "double", symbolId: "extra#double", canonical: true },
      { name: "formatValue", symbolId: "core#format", canonical: false },
    ]);
    expect(sym("external:clsx#ClassValue").external).toBe("clsx");
    expect(sym("core#createWidget").home).toBe("core");
    expect(entry("kit").exports.every((e) => !e.canonical)).toBe(true);
  });

  it("classifies kinds, callables, components, icons and error classes", () => {
    const kinds = Object.fromEntries(
      ["createWidget", "format", "quickFormat", "WidgetCache", "KitError", "NotAllowedError", "WidgetOptions",
        "WidgetEvent", "WidgetSize", "DEFAULT_OPTIONS", "WidgetSchema"].map((n) => [n, sym(`core#${n}`).kind]),
    );
    expect(kinds).toEqual({
      createWidget: "function", format: "function", quickFormat: "const", WidgetCache: "class", KitError: "class",
      NotAllowedError: "class", WidgetOptions: "interface", WidgetEvent: "type", WidgetSize: "enum",
      DEFAULT_OPTIONS: "const", WidgetSchema: "const",
    });
    expect(sym("core#quickFormat").callable).toBe(true);
    expect(sym("core#WidgetCache").callable).toBe(false);
    expect(sym("core#KitError").isError).toBe(true);
    expect(sym("core#NotAllowedError").isError).toBe(true);
    expect(sym("core#WidgetCache").isError).toBe(false);
    expect(sym("ui#Panel").kind).toBe("component");
    expect(sym("ui#Badge").kind).toBe("component");
    expect(sym("ui#IconDot").kind).toBe("icon");
    expect(sym("ui#createIcon").kind).toBe("function");
    expect(sym("ui#Panel").returnKind).toBe("element");
    expect(sym("core#promiseVoid").returnKind).toBe("void");
    expect(sym("core#createWidget").returnKind).toBe("value");
  });

  it("prints every overload signature with comments removed", () => {
    expect(sym("core#format").signatures).toEqual([
      "function format(value: number): string;",
      "function format(value: number, digits: number): string;",
    ]);
    expect(sym("core#quickFormat").signatures).toEqual(["const quickFormat: (value: number) => string;"]);
    expect(sym("core#WidgetCache").signatures).toEqual(["class WidgetCache"]);
    expect(sym("core#format").params.map((p) => p.name)).toEqual(["value", "digits"]);
    expect(sym("core#withBinding").params).toEqual([
      { name: "{ a, b }", type: "Pair", optional: false, binding: true, doc: "The pair to sum." },
    ]);
  });

  it("walks own, nested, inherited-hidden, class, enum and union-arm members", () => {
    const paths = (id: string) => sym(id).members.map((m) => m.path);
    expect(paths("core#WidgetOptions")).toEqual([
      "name", "retries", "size", "label", "onRender", "retry", "retry.maxAttempts", "retry.backoff",
    ]);
    expect(paths("core#WidgetCache")).toEqual(["constructor", "count", "clear"]);
    expect(paths("core#WidgetSize")).toEqual(["Small", "Large"]);
    expect(paths("core#Child")).toEqual(["name", "id"]);
    expect(paths("core#WidgetSchema")).toEqual([]);
    expect(paths("core#DEFAULT_OPTIONS")).toEqual([]);
    const event = sym("core#WidgetEvent").members;
    expect(event.map((m) => [m.path, m.discriminant])).toEqual([
      ['[type="open"].type', true],
      ['[type="open"].at', false],
      ['[type="close"].type', true],
      ['[type="close"].reason', false],
    ]);
    const retries = sym("core#WidgetOptions").members.find((m) => m.path === "retries")!;
    expect(retries).toMatchObject({ optional: true, readonly: false, type: "number", kind: "property" });
    expect(retries.doc.default).toBe("3");
    const maxAttempts = sym("core#WidgetOptions").members.find((m) => m.path === "retry.maxAttempts")!;
    expect(maxAttempts.doc).toMatchObject({ summary: "Maximum attempts.", default: "2" });
    const ctor = sym("core#WidgetCache").members[0]!;
    expect(ctor.params).toEqual([{ name: "size", type: "number", optional: false, binding: false, doc: "Maximum entries." }]);
  });

  it("parses docs, resolves links, and slices @example text raw", () => {
    const doc = sym("core#createWidget").doc;
    expect(doc.summary).toBe("Creates a widget.");
    expect(doc.body).toBe("Widgets render once per call.");
    expect(doc.paramDocs).toEqual({ options: "Widget options." });
    expect(doc.returnsDoc).toBe("The new widget.");
    expect(doc.throws).toEqual([
      { target: "core#KitError", text: "[`KitError`](/api/core#kiterror) when `options.name` is empty." },
    ]);
    expect(doc.examples).toHaveLength(1);
    expect(doc.examples[0]!.title).toBe("Basic usage");
    const block = doc.examples[0]!.blocks[0]!;
    expect(block.lang).toBe("ts");
    expect(block.code).toContain("if (widget) {\n    widget.render();\n}");
    const dtsLines = readFileSync(resolve(fixtureRoot, "lib/core/fns.d.ts"), "utf8").split("\n");
    expect(dtsLines[block.line - 1]).toContain('import { createWidget } from "@fixture/kit/core";');

    expect(sym("core#WidgetOptions").doc.summary).toBe("Options for [`createWidget`](/api/core#createwidget).");
    expect(sym("core#NotAllowedError").doc.summary).toBe("Raised when [a name](/api/core#widgetoptions) is not allowed.");
    expect(sym("core#badLink").doc.links).toEqual([
      { raw: "nowhere", text: "nowhere", external: false },
      { raw: "Hidden", text: "Hidden", private: true, external: false },
    ]);
    expect(sym("core#badLink").doc.summary).toBe("Calls `nowhere` and `Hidden`.");
    expect(sym("core#badTag").doc.tags).toEqual(["since", "return", "example"]);
    expect(sym("core#deprecatedNoReason").doc.deprecated).toBe("");
    expect(sym("core#internalFn").doc.internal).toBe(true);
    expect(sym("core#badExampleFence").doc.examples[0]!.blocks).toEqual([]);
  });

  it("assigns page anchors that match DocProse heading ids, deduplicating case collisions", () => {
    expect(headingSlug("`createWidget`")).toBe("createwidget");
    expect(exportAnchor("THEME_INLINE_SCRIPT")).toBe("themeinlinescript");
    expect(sym("core#widgetEvent").anchor).toBe("widgetevent");
    expect(sym("core#WidgetEvent").anchor).toBe("widgetevent-2");
    expect(sym("core#DEFAULT_OPTIONS").anchor).toBe("defaultoptions");
    expect(sym("ui#IconDot").anchor).toBe("icons");
    expect(groupedHomeSymbols(model, "core").map((g) => g.title)).toEqual([
      "Functions", "Classes", "Constants", "Interfaces", "Types", "Enums",
    ]);
    expect(groupedHomeSymbols(model, "ui").map((g) => g.title)).toEqual(["Functions", "Components", "Interfaces", "Icons"]);
  });

  it("maps declarations back to source lines through .d.ts.map", () => {
    expect(decodeVlq("AAoBA")).toEqual([0, 0, 20, 0]);
    expect(decodeVlq("D")).toEqual([-1]);
    const location = sym("core#createWidget").location;
    expect(location.dts).toBe("lib/core/fns.d.ts");
    expect(location.src).toBe("src/core/fns.ts");
    expect(location.srcLine).toBe(location.line + 20);
    expect(sym("core#KitError").location.src).toBeUndefined();
  });

  it("is JSON-serializable", () => {
    expect(JSON.parse(JSON.stringify(model))).toEqual(model);
  });

  it("fails clearly when a types file is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "api-model-missing-"));
    try {
      mkdirSync(join(dir, "lib"));
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "@x/y", version: "0.0.0", exports: { ".": { types: "./lib/missing.d.ts" } } }));
      expect(() => loadApiModel({ packageRoot: dir })).toThrow(/types file missing: lib\/missing\.d\.ts\. Run `npm run build` first\./);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("loadApiModel on the real @pelen/kit package", () => {
  it("loads every Entry Point within budget with Canonical Homes, aliases and collision-safe anchors", () => {
    const started = performance.now();
    const real = loadApiModel({ packageRoot: repoRoot });
    // Spec budget is 3 s; the guard is generous for slow CI runners.
    expect(performance.now() - started).toBeLessThan(10_000);
    expect(real.entries.find((e) => e.key === "./chat/server")?.slug).toBe("chat-server");
    expect(real.entries.find((e) => e.slug === "kit")?.aliasOf).toBe("ai");
    expect(real.symbols["ai#PelenError"]?.isError).toBe(true);
    expect(real.symbols["chat#reduceChat"]?.location.src).toBe("src/chat/reducer.ts");
    expect(real.symbols["ai#toolMediaResult"]?.anchor).toBe("toolmediaresult");
    expect(real.symbols["ai#ToolMediaResult"]?.anchor).toBe("toolmediaresult-2");
    expect(real.symbols["ui#IconBot"]?.kind).toBe("icon");
    expect(real.symbols["ui#Button"]?.kind).toBe("component");
    expect(real.entries.find((e) => e.slug === "ui")?.exports.find((e) => e.name === "ClassValue")?.symbolId).toBe(
      "external:clsx#ClassValue",
    );
  }, 30_000);
});
```

- [ ] **Step 4 (tester): Run and confirm red**

Run: `npm run build && npx vitest run tests/docs/api-model.test.ts`
Expected: FAIL with `Failed to load url ../../scripts/lib/api-model.mjs` (module missing). Leave the tests uncommitted and hand them to the implementer.

- [ ] **Step 5 (implementer-deep): Spike guard for `@packageDocumentation`** (outside the repo; read-only for the worktree)

```bash
T=$(mktemp -d) && mkdir -p "$T/src" && printf '/**\n * Entry.\n *\n * @packageDocumentation\n */\n\nexport * from "./a.js";\n' > "$T/src/index.ts" && printf '/** A. */\nexport const a = 1;\n' > "$T/src/a.ts" && node -e 'const ts=require(process.argv[1]+"/node_modules/typescript");ts.createProgram([process.argv[2]+"/src/index.ts"],{declaration:true,emitDeclarationOnly:true,outDir:process.argv[2]+"/out",module:ts.ModuleKind.NodeNext,moduleResolution:ts.ModuleResolutionKind.NodeNext,rootDir:process.argv[2]+"/src"}).emit()' "$PWD" "$T" && head -6 "$T/out/index.d.ts"
```

Expected: the first five lines are the `/** … @packageDocumentation */` comment (the planner verified this with TS 6). If it ever stops surviving, the fallback is `scripts/lib/entry-summaries.json` (`{ "<slug>": "<summary>" }`) read by `loadApiModel` when the leading comment is absent. Document that in the PR and do not implement it now.

- [ ] **Step 6 (implementer-deep): Implement `scripts/lib/api-model.mjs`** (`// @ts-check`, imports only `node:*` and `typescript`) and copy the `api-model.d.mts` contract verbatim. Key parts:

```js
const COMPILER_OPTIONS = {
  skipLibCheck: true, strict: true, noEmit: true, target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
  jsx: ts.JsxEmit.Preserve, jsxImportSource: "solid-js",
};
export const GROUP_TITLES = ["Functions", "Components", "Classes", "Constants", "Interfaces", "Types", "Enums", "Namespaces", "Icons"];
export function groupOf(s) {
  if (s.kind === "function" || (s.kind === "const" && s.callable)) return "Functions";
  return { component: "Components", class: "Classes", const: "Constants", interface: "Interfaces",
    type: "Types", enum: "Enums", namespace: "Namespaces", icon: "Icons" }[s.kind];
}
/** Port of `slugify` in site/src/docs/doc-prose.tsx — keep byte-identical behavior. */
export function headingSlug(text) {
  return text.toLowerCase().replace(/<[^>]*>/g, "").replace(/[`*_~[\]()]/g, "")
    .replace(/[^\p{Letter}\p{Number}\s-]/gu, "").trim().replace(/\s+/g, "-");
}
export const exportAnchor = (name) => headingSlug(`\`${name}\``);
```

`typesEntries`: iterate `Object.entries(pkg.exports ?? {})` and keep values that are objects with a string `types`. `sub = key === "." ? "" : key.replace(/^\.\//, "")`, `specifier = sub ? `${pkg.name}/${sub}` : pkg.name`, `slug = sub ? sub.replaceAll("/", "-") : "kit"`, `typesFile = resolve(packageRoot, value.types)`.

`loadApiModel({ packageRoot, entries })` runs in passes:

1. **Validate.** For every entry, `existsSync(typesFile)` or `throw new Error(`api-model: types file missing: ${rel}. Run \`npm run build\` first.`)`, where `rel` is the POSIX relative path.
2. **Collect exports.** Build one `ts.createProgram(typesFiles, COMPILER_OPTIONS)`. For each entry, call `checker.getExportsOfModule(checker.getSymbolAtLocation(sf))`. The target is `exp.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exp) : exp`. Group by target `ts.Symbol` (a `Map`) as `exporters: { entry, name }[]`.
3. **Identity and home.** Let `ownDecl = decls.find(d => isOwn(d.getSourceFile().fileName))`, where `isOwn(f) = f.startsWith(packageRoot + sep) && !f.includes(`${sep}node_modules${sep}`)`.
   - No own declaration → **external**: `pkgName` comes from the path after the last `node_modules/` (`@scope/name` or `name`); `id = `external:${pkgName}#${name}``; home is the first exporter in exports order; `canonical: false` everywhere.
   - Otherwise, **home** is the exporter whose `dirname(entry.typesFile) + sep` is the longest prefix of the declaration file, falling back to the first exporter in exports order. The canonical name is the home's export name. `id = `${home.slug}#${name}``. In every entry, `canonical = (entry.slug === home.slug)`.
4. **Kind** (per own declaration, value declarations first):
   - `ClassDeclaration` → `class`. `isError`: walk `checker.getBaseTypes(type)[0]` from `checker.getDeclaredTypeOfSymbol(target)` until a type whose symbol is named `Error` with a declaration where `program.isSourceFileDefaultLibrary(sf)` holds.
   - `FunctionDeclaration` → `function`, or `component` when PascalCase (`/^[A-Z][A-Za-z0-9]*$/`) and every signature returns `JSX.Element`. The JSX check: `const s = t.aliasSymbol ?? t.getSymbol(); s && checker.getFullyQualifiedName(s).endsWith("JSX.Element")`.
   - `VariableDeclaration` → callable when `checker.getSignaturesOfType(type, ts.SignatureKind.Call).length > 0`. A callable PascalCase const returning `JSX.Element` is `component`; it is `icon` instead when its name matches `/^Icon[A-Z]/` and `decl.type?.getText()` is `Component<IconProps>`. Other consts are `const`.
   - `InterfaceDeclaration` → `interface`, `TypeAliasDeclaration` → `type`, `EnumDeclaration` → `enum`, `ModuleDeclaration` → `namespace`.
   - `returnKind`: `element` for components and icons; `none` for non-callables; otherwise `void` when every signature's return type has flags `Void | Never`, or is `Promise<T>` with `T` void (`checker.getTypeArguments`); otherwise `value`.
5. **Signatures.** Print with `ts.createPrinter({ removeComments: true })` and `printer.printNode(ts.EmitHint.Unspecified, decl, sf)`, then strip `^export (declare )?(default )?`.
   - Functions: one string per overload.
   - Consts: `const ${name}: ${decl.type.getText(sf)};`.
   - Type aliases: printed in full.
   - Classes and interfaces: header only, `${keyword} ${name}${typeParams}${heritage}`.
   - Enums: `enum ${name}`.
   - Cap every string at 40 lines; the 40th line becomes `// … truncated`.
6. **Docs.** `jsDocOf(decl) = ts.getJSDocCommentsAndTags(decl).filter(ts.isJSDoc).filter(d => !(d.tags ?? []).some(t => t.tagName.text === "packageDocumentation")).at(-1)`. Parse raw text:

```js
function stripMargin(text) {
  return text.split(/\r?\n/).map((line, i) => (i === 0 ? line.replace(/^ /, "") : line.replace(/^\s*\*(?!\/) ?/, ""))).join("\n");
}
function parseJsDoc(sf, jsDoc) {
  const text = sf.text, tags = jsDoc.tags ?? [], end = jsDoc.end - 2; // before "*/"
  const mainEnd = tags.length ? tags[0].pos : end;            // tag.pos is at "@" (verified)
  const main = stripMargin(text.slice(jsDoc.pos + 3, mainEnd)).trim();
  const [summary = "", ...rest] = main.split(/\n[ \t]*\n/);
  const blocks = tags.map((tag, i) => ({
    name: tag.tagName.text,
    raw: stripMargin(text.slice(tag.tagName.end, i + 1 < tags.length ? tags[i + 1].pos : end)).replace(/^ /, "").replace(/\s+$/, ""),
    line: sf.getLineAndCharacterOfPosition(tag.pos).line + 1,
    tag,
  }));
  return { summary: summary.replace(/\s*\n\s*/g, " "), body: rest.join("\n\n").trim() || undefined, blocks };
}
```

   Tag mapping:
   - `param`: name is `tag.name.getText(sf)` (a `JSDocParameterTag`); text is `raw` after the name with a leading `- ` stripped. Pool docs across every overload's JSDoc; the first documented name wins.
   - `typeParam`: the first word of `raw` is the name; the rest is the doc.
   - `returns`: `returnsDoc = raw`.
   - `default`: the first line is the value; anything after a newline is appended as ` — <prose>`.
   - `remarks`, `see` (each `raw`), and `deprecated`: `raw` may be `""`.
   - `experimental` and `internal`: flags.
   - `throws`: `{ text, target }`, where `target` is the resolved id of the first link only when `raw` starts with `{@link`.
   - `example`: see below.

   Every block tag name is pushed to `tags`, and so is every inline `{@x …}` whose `x !== "link"` (regex `/\{@(\w+)/g` over raw text outside fences).

   **Examples:**

```js
function parseExample(raw, firstLine /* d.ts line of the tag */) {
  const lines = raw.split("\n");
  const blocks = []; const problems = []; let title; let open = null;
  lines.forEach((line, i) => {
    const fence = /^```(\w*)\s*$/.exec(line.trim());
    if (open) {
      if (fence && fence[1] === "") { blocks.push({ lang: open.lang, code: open.code.join("\n"), line: open.line }); open = null; return; }
      if (/^\s*@/.test(line)) problems.push(`line starts with "@"`);
      open.code.push(line); return;
    }
    if (fence) { open = { lang: fence[1], code: [], line: firstLine + i + 1 }; return; }
    if (i === 0 && line.trim()) title = line.trim();
  });
  if (open) problems.push("unterminated fence");
  return { title, blocks, line: firstLine, problems };
}
```

   `firstLine + i` holds because `raw` starts on the tag's own line (the text after `@example` on that line is line 0).
7. **Members** (only for interfaces, classes, type aliases and enums; consts get `[]`):
   - Interface: `typeElementMembers(decl.members, "")`, then for each heritage `extends` type whose symbol is own but **not** a public export, append its `typeElementMembers` (recursively).
   - Class: public members only. Skip `ModifierFlags.Private | Protected` and `PrivateIdentifier` names. The constructor becomes path `"constructor"` with `params`. Get accessors are `property`, `readonly` unless a setter exists; dedupe by path.
   - Enum: each member is `enumMember` with `type = initializer?.getText() ?? ""`.
   - Type alias: `aliasMembers(decl.type, "")`:

```js
function aliasMembers(node, prefix) {
  node = unwrap(node); // strip ParenthesizedType
  if (ts.isTypeLiteralNode(node)) return typeElementMembers(node.members, prefix);
  if (ts.isIntersectionTypeNode(node)) return node.types.flatMap((t) => aliasMembers(t, prefix));
  if (ts.isUnionTypeNode(node)) {
    const arms = node.types.map(unwrap);
    const literalArms = arms.filter(ts.isTypeLiteralNode);
    if (literalArms.length === 0) return [];
    const disc = literalArms.length > 1 ? discriminantNames(literalArms) : [];
    return arms.flatMap((arm, index) => {
      if (!ts.isTypeLiteralNode(arm)) return [];
      const label = disc[0] ? `[${disc[0]}=${propTypeText(arm, disc[0])}]` : `[${index}]`;
      return typeElementMembers(arm.members, `${prefix}${label}.`).map((m) =>
        ({ ...m, discriminant: disc.includes(m.path.slice(`${prefix}${label}.`.length)) }));
    });
  }
  return [];
}
// discriminantNames: property names present in every literal arm whose type node is ts.isLiteralTypeNode in every arm.
```

   `typeElementMembers(members, prefix)` maps:
   - `PropertySignature` → `property`; when its type (minus a `| undefined` arm) contains a `TypeLiteral`, emit the property itself with `type: "{ … }"` and then recurse `aliasMembers(type, `${path}.`)`.
   - `MethodSignature` → `method`, type = printed member text without the trailing `;`.
   - `CallSignature` → `call`, path `(call)`.
   - `ConstructSignature` → `call`, path `(new)`.
   - `IndexSignature` → `index`, path `[key]`.

   Every member records `optional` (`questionToken`), `readonly` (modifier), `doc` (`jsDocOf(member)`), and `location`.
8. **Location.** `line = sf.getLineAndCharacterOfPosition(decl.getStart(sf)).line + 1` (`getStart` skips JSDoc); `dts` is POSIX-relative to `packageRoot`. If `${file}.map` exists (cached per file), decode it:

```js
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function decodeVlq(segment) {
  const out = []; let value = 0, shift = 0;
  for (const ch of segment) {
    const digit = B64.indexOf(ch);
    if (digit < 0) throw new Error(`api-model: invalid VLQ digit "${ch}"`);
    value += (digit & 31) << shift;
    if (digit & 32) shift += 5;
    else { out.push(value & 1 ? -(value >>> 1) : value >>> 1); value = 0; shift = 0; }
  }
  return out;
}
function mapLine(map, line /* 1-based */) {
  let source = 0, srcLine = 0, hit;
  const rows = map.mappings.split(";");
  for (let g = 0; g < rows.length && g < line; g++) {
    for (const seg of rows[g].split(",")) {
      if (!seg) continue;
      const f = decodeVlq(seg);
      if (f.length < 4) continue;
      source += f[1]; srcLine += f[2];
      hit = { source, line: srcLine + 1 }; // last mapping at or before `line`
      if (g === line - 1) return { file: map.sources[source], line: srcLine + 1 };
    }
  }
  return hit && { file: map.sources[hit.source], line: hit.line };
}
```

   `src` is `relative(packageRoot, resolve(dirname(mapFile), map.sourceRoot ?? "", file))` with POSIX separators.
9. **Anchors.** For each home slug, take `groupedHomeSymbols(model, slug)`: non-external canonical symbols bucketed by `groupOf` in `GROUP_TITLES` order, each bucket sorted by `a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || (a.name < b.name ? -1 : 1)`, empty buckets dropped. Simulate DocProse ids with `used = new Set()` and `assign(text) { base = headingSlug(text) || "section"; s = base; n = 2; while (used.has(s)) s = `${base}-${n++}`; used.add(s); return s; }`, in this order:
   - `assign("Contents")`
   - for each group: `groupSlug = assign(title)`; for non-`Icons` groups, `sym.anchor = assign(`\`${sym.name}\``)` per symbol; every icon gets `anchor = groupSlug`
   - finally `assign("Re-exports")` when the entry has non-canonical exports

   The H1 is excluded because `splitDoc` removes it before DocProse renders.
10. **Links.** Resolve after anchors exist. Over summary, body, remarks, returnsDoc, param docs, throws, see, deprecated and member docs, outside fences, replace `/\{@link\s+([^\s|}]+)(?:\s*\|\s*|\s+)?([^}]*)\}/g`:
    - URL (`/^https?:\/\//`) → `[text || url](url)` with `external: true`.
    - Otherwise split `X.y`. Scope lookup comes first: build a per-source-file cache `Map<name, ts.Symbol>` from `checker.getSymbolsInScope(sf.statements[0] ?? sf, Type | Value | Alias | Namespace)`. Resolve aliases. If the target is a public symbol, link it. If found but not public, mark `private: true`, unresolved.
    - Else fall back to a public-name map: same-home candidate first, then exports order.
    - Resolved → `` [text || `X[.y]`](/api/${home}#${anchor}) `` (member links use the owner's anchor), `target = id`.
    - Unresolved → `` `text || X` ``.
11. **Entries.** `summary` comes from `ts.getLeadingCommentRanges(sf.text, 0)`: the first `/**` range containing `@packageDocumentation`, run through `stripMargin`, cut at `@packageDocumentation`, whitespace collapsed, empty → `undefined`. `summaryLocation = { dts: entryRel, line: 1 }`. `aliasOf` is set when every export is non-canonical and every non-external export shares one home slug ≠ the entry's slug. Sort `exports` by name (the same comparator as groups).
12. `version` and `packageName` come from `package.json`. Return a plain object (no class instances, no `undefined` inside arrays).

- [ ] **Step 7: Run the tests and confirm green**

Run: `npm run build && npx vitest run tests/docs/api-model.test.ts && npm run typecheck && npx eslint scripts/lib/api-model.mjs tests/docs`
Expected: `Test Files 1 passed`, all tests green, and typecheck and lint exit 0.

- [ ] **Step 8: Commit**

```bash
git add scripts/lib/api-model.mjs scripts/lib/api-model.d.mts tests/fixtures/api-model tests/docs/api-model.test.ts tsconfig.json eslint.config.mjs
git commit -m "feat(tooling): API Model over built declarations with Canonical Homes (#83)"
```

---

### Task T1b: Doc rules, violation ids and baseline helpers

**Files:**
- Create: `scripts/lib/doc-rules.mjs`, `scripts/lib/doc-rules.d.mts` (contract above)
- Test: `tests/docs/doc-coverage.test.ts`

**Depends on:** T1a
**Seat:** tester, then implementer
**Glossary terms / seams preserved:** Doc Coverage Gate. The rules are pure over `ApiModel`; there is no I/O except the baseline helpers.

- [ ] **Step 1 (tester): Write `tests/docs/doc-coverage.test.ts`**

```ts
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadApiModel } from "../../scripts/lib/api-model.mjs";
import {
  checkDocCoverage,
  coverageRows,
  formatViolation,
  readBaseline,
  violationId,
  writeBaseline,
} from "../../scripts/lib/doc-rules.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const fixtureRoot = resolve(repoRoot, "tests/fixtures/api-model");
const model = loadApiModel({ packageRoot: fixtureRoot });
const violations = checkDocCoverage(model);
const rulesFor = (symbol: string) =>
  [...new Set(violations.filter((v) => v.symbol === symbol).map((v) => v.rule))].sort();
const idsFor = (symbol: string) => violations.filter((v) => v.symbol === symbol).map(violationId).sort();

describe("checkDocCoverage on the fixture package", () => {
  it.each([
    ["createWidget", []], ["format", []], ["widgetEvent", []], ["quickFormat", []], ["promiseVoid", []],
    ["withBinding", []], ["WidgetCache", []], ["KitError", []], ["NotAllowedError", []], ["KitErrorCode", []],
    ["DEFAULT_OPTIONS", []], ["WidgetSchema", []], ["Widget", []], ["WidgetProps", []], ["Pair", []], ["Child", []],
    ["Panel", []], ["IconDot", []], ["createIcon", []], ["PanelProps", []], ["IconProps", []], ["double", []],
    ["badExampleImport", []], ["badExampleCompile", []],
    ["noSummary", ["example-required", "summary"]],
    ["noPeriod", ["summary"]],
    ["missingParam", ["param", "param-unknown"]],
    ["voidWithReturns", ["returns-void"]],
    ["noReturns", ["returns"]],
    ["badThrows", ["throws-format"]],
    ["badThrowsNonError", ["throws-format"]],
    ["badTag", ["unknown-tag"]],
    ["badLink", ["link-private", "unresolved-link"]],
    ["deprecatedNoReason", ["deprecated-reason"]],
    ["internalFn", ["internal-export"]],
    ["badExampleFence", ["example-fence"]],
    ["WidgetOptions", ["default-required", "member-summary"]],
    ["WidgetEvent", ["member-summary"]],
    ["WidgetSize", ["member-summary"]],
    ["Badge", ["example-required"]],
  ] as const)("%s → %j", (symbol, expected) => {
    expect(rulesFor(symbol)).toEqual([...expected]);
  });

  it("emits stable, detailed violation ids", () => {
    expect(idsFor("missingParam")).toEqual([
      "param-unknown|@fixture/kit/core#missingParam:c",
      "param|@fixture/kit/core#missingParam:b",
    ]);
    expect(idsFor("WidgetOptions")).toEqual([
      "default-required|@fixture/kit/core#WidgetOptions.label",
      "default-required|@fixture/kit/core#WidgetOptions.retry.backoff",
      "default-required|@fixture/kit/core#WidgetOptions.size",
      "member-summary|@fixture/kit/core#WidgetOptions.retry.backoff",
      "member-summary|@fixture/kit/core#WidgetOptions.size",
    ]);
    expect(idsFor("WidgetEvent")).toEqual(['member-summary|@fixture/kit/core#WidgetEvent.[type="close"].reason']);
    expect(idsFor("badTag")).toEqual([
      "unknown-tag|@fixture/kit/core#badTag:return",
      "unknown-tag|@fixture/kit/core#badTag:since",
    ]);
    expect(idsFor("badLink")).toEqual([
      "link-private|@fixture/kit/core#badLink:Hidden",
      "unresolved-link|@fixture/kit/core#badLink:nowhere",
    ]);
    expect(idsFor("badExampleFence")).toEqual(["example-fence|@fixture/kit/core#badExampleFence:1"]);
  });

  it("requires @packageDocumentation on non-alias entries only", () => {
    expect(violations.filter((v) => v.rule === "entry-summary").map(violationId)).toEqual([
      "entry-summary|@fixture/kit/extra",
    ]);
  });

  it("checks each symbol once under its Canonical Home and never checks external re-exports", () => {
    expect(violations.every((v) => v.specifier !== "@fixture/kit")).toBe(true);
    expect(violations.filter((v) => v.specifier === "@fixture/kit/extra").map((v) => v.rule)).toEqual(["entry-summary"]);
    expect(violations.some((v) => v.symbol === "ClassValue" || v.symbol === "formatValue")).toBe(false);
  });

  it("filters by entry and by declaring file prefix", () => {
    expect(checkDocCoverage(model, { entries: ["ui"] }).map(violationId)).toEqual([
      "example-required|@fixture/kit/ui#Badge",
    ]);
    expect(checkDocCoverage(model, { entries: ["./ui"] }).map(violationId)).toEqual([
      "example-required|@fixture/kit/ui#Badge",
    ]);
    const onlyTypes = checkDocCoverage(model, { declPath: ["lib/core/types.d.ts"] });
    expect(new Set(onlyTypes.map((v) => v.symbol))).toEqual(new Set(["WidgetOptions", "WidgetEvent", "WidgetSize"]));
  });

  it("formats violations with declaration and source locations", () => {
    const noPeriod = violations.find((v) => v.symbol === "noPeriod")!;
    const lines = readFileSync(resolve(fixtureRoot, "lib/core/bad.d.ts"), "utf8").split("\n");
    const line = lines.findIndex((l) => l.startsWith("export declare function noPeriod")) + 1;
    expect(formatViolation(noPeriod)).toBe(
      `@fixture/kit/core#noPeriod summary: summary must end with ".", "!" or "?" (lib/core/bad.d.ts:${line})`,
    );
    const mapped = checkDocCoverage(model, { declPath: ["lib/core/fns.d.ts"] });
    expect(mapped).toEqual([]);
    const fake = { ...noPeriod, location: { dts: "lib/core/fns.d.ts", line: 3, src: "src/core/fns.ts", srcLine: 23 } };
    expect(formatViolation(fake)).toMatch(/\(lib\/core\/fns\.d\.ts:3 → src\/core\/fns\.ts:23\)$/);
  });

  it("reports per-entry coverage rows", () => {
    expect(coverageRows(model, violations).map((r) => [r.slug, r.violations > 0])).toEqual([
      ["core", true], ["extra", true], ["ui", true],
    ]);
    const ui = coverageRows(model, violations).find((r) => r.slug === "ui")!;
    expect(ui).toMatchObject({ specifier: "@fixture/kit/ui", exports: 6, documented: 5, violations: 1 });
  });

  it("round-trips the per-entry baseline", () => {
    const dir = mkdtempSync(join(tmpdir(), "doc-baseline-"));
    try {
      const written = writeBaseline(dir, violations, model).map((file) => file.slice(dir.length + 1)).sort();
      expect(written).toEqual(["core.json", "extra.json", "ui.json"]);
      expect(JSON.parse(readFileSync(join(dir, "ui.json"), "utf8"))).toEqual(["example-required|@fixture/kit/ui#Badge"]);
      expect(readBaseline(dir)).toEqual(new Set(violations.map(violationId)));
      expect(readBaseline(join(dir, "missing"))).toEqual(new Set());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
```

(ui canonical exports: `Panel`, `Badge`, `createIcon`, `IconDot`, `PanelProps`, `IconProps` = 6. Only `Badge` has a violation, so 5 are documented.)

- [ ] **Step 2 (tester): Run and confirm red**

Run: `npx vitest run tests/docs/doc-coverage.test.ts`
Expected: FAIL, because `scripts/lib/doc-rules.mjs` cannot be resolved.

- [ ] **Step 3 (implementer): Implement `scripts/lib/doc-rules.mjs`** (`// @ts-check`, imports `node:fs`, `node:path` and `./api-model.mjs` types only)

```js
export const TAG_VOCABULARY = ["param", "typeParam", "returns", "throws", "default", "remarks", "example", "see",
  "deprecated", "experimental", "packageDocumentation", "internal"];
const SUMMARY_END = /[.!?]["')\]`*_]*$/;
const OPTION_OWNER = /(Options|Config|Init|Settings)$/;
export function violationId(v) {
  return `${v.rule}|${v.specifier}${v.symbol ? `#${v.symbol}` : ""}${v.member ? `.${v.member}` : ""}${v.detail ? `:${v.detail}` : ""}`;
}
export function formatViolation(v) {
  const where = `${v.specifier}${v.symbol ? `#${v.symbol}` : ""}${v.member ? `.${v.member}` : ""}`;
  const loc = `${v.location.dts}:${v.location.line}${v.location.src ? ` → ${v.location.src}:${v.location.srcLine}` : ""}`;
  return v.rule === "example-compiles" ? `${where} ${v.message} (${loc})` : `${where} ${v.rule}: ${v.message} (${loc})`;
}
```

`matchesFilter(model, home, location, filter)`:
- `entries` match the home entry's `slug` or `key`.
- `declPath` is a list of prefixes; `location.dts.startsWith(prefix)` for any of them.
- Both filters must hold when both are given.
- `entry-summary` checks use `entry.summaryLocation`.

`checkDocCoverage(model, filter)`:
- For each non-alias entry passing the filter: if `!summary`, emit `entry-summary` with message `missing @packageDocumentation summary`. If the summary fails `SUMMARY_END`, emit message `summary must end with ".", "!" or "?"`.
- For each symbol with `!external` that is canonical in its home and passes the filter (specifier = home entry's specifier), let `d = sym.doc`:
  - `summary`: `""` → `missing summary`; else `!SUMMARY_END` → `summary must end with ".", "!" or "?"`.
  - `example-required`: needs at least one example. It applies to `kind === "function"`, callable consts, `component`, and `class` when `!isError` and a `constructor` member exists. It fires only when `d.examples.length === 0`; message ``missing @example with a ```ts or ```tsx block``. Icons and error classes are exempt.
  - `example-fence` (detail = 1-based example index): an example with no `ts`/`tsx` block → `` @example <n> has no ```ts or ```tsx fence ``; each entry of `problems` → `@example <n>: <problem>`.
  - `param` / `param-unknown` (detail = name): run for non-components with `callable` true, and for the `constructor` member of classes (using `member.params` and `member.doc.paramDocs`, with `member: "constructor"`). Let `tagNames = Object.keys(paramDocs)`.
    - Param i is documented when `binding ? tagNames.length > i : name in paramDocs` → otherwise `missing @param <name>`.
    - A tag name is unknown when it matches no non-binding param name and its index is not a binding param's index → `@param <name> does not match any parameter`.
  - `returns`: `returnKind === "value"` and `returnsDoc === undefined` → `missing @returns`.
  - `returns-void`: `returnKind === "void"` and `returnsDoc !== undefined` → `@returns on a void-returning function`.
  - `throws-format` (detail = 1-based index): fires when the throw has no `target`, or the target symbol is not `isError` → `@throws must start with {@link <ErrorClass>}`. `target` is set only when the raw text starts with `{@link`.
  - `unknown-tag` (detail = tag): for `tags` not in `TAG_VOCABULARY`, deduplicated → `unknown tag @<tag>`.
  - Links: `private` → `link-private` (detail = raw) with message `{@link <raw>} points at a non-public symbol`. No target and not private → `unresolved-link` with message `unresolved {@link <raw>}`.
  - `internal-export`: `d.internal` → `@internal on a public export`.
  - `deprecated-reason`: `d.deprecated !== undefined && !/\{@link\s|`[^`]+`/.test(d.deprecated)` (checked on the raw-resolved text: a resolved link renders as `` [`X`](…) ``, which also matches the code-span branch) → `@deprecated must name the replacement`.
- Members (with `member: path`, `location: member.location`):
  - `member-summary`: `!discriminant && !summary` → `missing member summary`.
  - `default-required`: when the owner name matches `OPTION_OWNER` and the owner is an interface or type alias, for `optional && kind === "property" && !isFunctionType(type)` with `doc.default === undefined` → `missing @default on optional option member`. Here `isFunctionType` tests the member's type text with `/^\(.*\)\s*=>/` after stripping `| undefined`.
  - Member docs also run the `unknown-tag`, link, `internal-export` and `deprecated-reason` checks.
- Return the violations sorted by `violationId` (plain code-unit comparison).

`coverageRows(model, violations, filter)`: one row per non-alias entry passing the filter, in exports order:
- `exports` = canonical, non-external symbols of that home that pass the filter.
- `documented` = those with zero violations.
- `violations` = the count of violations whose specifier is that entry's specifier.

`readBaseline(dir)`: if `existsSync(dir)` is false, return an empty set; otherwise read every `*.json` file (each a JSON array of ids) into one set.

`writeBaseline(dir, violations, model)`:
- `mkdirSync(dir, { recursive: true })`.
- Group ids by the slug of the entry whose specifier matches.
- Write `<slug>.json` as `JSON.stringify(sortedUniqueIds, null, 2) + "\n"` only for non-empty groups.
- Delete stale `*.json` files for slugs without violations.
- Return absolute paths of written files.

- [ ] **Step 4: Run and confirm green**

Run: `npx vitest run tests/docs && npm run typecheck && npx eslint scripts/lib tests/docs`
Expected: both test files pass; typecheck and lint exit 0.

- [ ] **Step 5: Commit**

```bash
git add scripts/lib/doc-rules.mjs scripts/lib/doc-rules.d.mts tests/docs/doc-coverage.test.ts
git commit -m "feat(tooling): Doc Coverage Gate rules and violation baseline helpers (#83)"
```

---

### Task T1c: Doc Example compilation, `doc-coverage` CLI, temporary baseline

**Files:**
- Create: `scripts/lib/check-examples.mjs`, `scripts/lib/check-examples.d.mts`, `scripts/doc-coverage.mjs`
- Create (generated): `scripts/doc-coverage-baseline/<slug>.json`
- Modify: `package.json` (`"docs:coverage": "node scripts/doc-coverage.mjs --examples"`, inserted after `"skills:write"`)
- Test: `tests/docs/api-examples.test.ts`; extend `tests/docs/doc-coverage.test.ts` (CLI and real package)

**Depends on:** T1b
**Seat:** tester, then implementer
**Glossary terms / seams preserved:** Doc Example, Doc Coverage Gate. `compileVirtualModules` is generic, and #85 may reuse it.

- [ ] **Step 1 (tester): Write `tests/docs/api-examples.test.ts`**

```ts
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadApiModel } from "../../scripts/lib/api-model.mjs";
import {
  collectExamples,
  compileExamples,
  compileVirtualModules,
  isAllowedExampleImport,
} from "../../scripts/lib/check-examples.mjs";
import { formatViolation, readBaseline, violationId } from "../../scripts/lib/doc-rules.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const fixtureRoot = resolve(repoRoot, "tests/fixtures/api-model");
const model = loadApiModel({ packageRoot: fixtureRoot });
const units = collectExamples(model);
const violations = compileExamples(units, { packageRoot: fixtureRoot });

describe("Doc Example compilation on the fixture package", () => {
  it("creates one virtual module per fenced ts/tsx block", () => {
    const names = units.map((u) => relative(fixtureRoot, u.fileName));
    expect(names).toContain(join("__api_examples__", "core", "createWidget.1.1.ts"));
    expect(names).toContain(join("__api_examples__", "ui", "Panel.1.1.tsx"));
    expect(names.some((n) => n.includes("badExampleFence"))).toBe(false);
    expect(units.every((u) => u.specifier !== "@fixture/kit")).toBe(true);
  });

  it("allows only public package, solid-js, zod, @trpc and node: imports", () => {
    for (const ok of ["@fixture/kit", "@fixture/kit/ui", "solid-js", "solid-js/web", "zod", "@trpc/server", "node:fs"]) {
      expect(isAllowedExampleImport(ok, "@fixture/kit"), ok).toBe(true);
    }
    for (const bad of ["lodash", "../src/core", "@fixture/kitchen", "fs"]) {
      expect(isAllowedExampleImport(bad, "@fixture/kit"), bad).toBe(false);
    }
  });

  it("reports compile errors in the shared format, mapped to the d.ts line", () => {
    const lines = readFileSync(resolve(fixtureRoot, "lib/core/bad.d.ts"), "utf8").split("\n");
    const line = lines.findIndex((l) => l.includes("badExampleCompile(1);")) + 1;
    expect(violations.map(formatViolation)).toContain(
      `@fixture/kit/core#badExampleCompile example 1:2 TS2554: Expected 0 arguments, but got 1. (lib/core/bad.d.ts:${line})`,
    );
    expect(violations.find((v) => v.symbol === "badExampleCompile")?.rule).toBe("example-compiles");
  });

  it("rejects foreign imports without compiling the unit", () => {
    const own = violations.filter((v) => v.symbol === "badExampleImport");
    expect(own.map((v) => [v.rule, v.message])).toEqual([
      ["example-import", 'example 1:1 imports "lodash" (allowed: @fixture/kit*, solid-js*, zod, @trpc/*, node:*)'],
    ]);
  });

  it("compiles every other fixture example cleanly", () => {
    const others = violations.filter((v) => v.symbol !== "badExampleCompile" && v.symbol !== "badExampleImport");
    expect(others.map(formatViolation)).toEqual([]);
  });

  it("exposes a generic virtual-module compiler", () => {
    const fileName = resolve(fixtureRoot, "__virtual__/a.ts");
    const diagnostics = compileVirtualModules(
      [{ fileName, source: 'import { double } from "@fixture/kit/extra";\nconst s: string = double(2);\nexport {};\n' }],
      { packageRoot: fixtureRoot },
    );
    expect(diagnostics).toEqual([
      { fileName, line: 2, column: 7, code: 2322, message: "Type 'number' is not assignable to type 'string'." },
    ]);
  });
});

describe("Doc Examples of the real @pelen/kit package", () => {
  it("compile against the published types (temporary baseline until finalization)", () => {
    const real = loadApiModel({ packageRoot: repoRoot });
    const baseline = readBaseline(resolve(repoRoot, "scripts/doc-coverage-baseline"));
    const fresh = compileExamples(collectExamples(real), { packageRoot: repoRoot })
      .filter((v) => !baseline.has(violationId(v)))
      .map(formatViolation);
    expect(fresh).toEqual([]);
  }, 60_000);
});
```

- [ ] **Step 2 (tester): Append to `tests/docs/doc-coverage.test.ts`** (add `existsSync` to the `node:fs` import and `spawnSync` from `node:child_process`)

```ts
const cli = (args: string[]) =>
  spawnSync(process.execPath, [resolve(repoRoot, "scripts/doc-coverage.mjs"), ...args], { cwd: repoRoot, encoding: "utf8" });

describe("doc-coverage CLI", () => {
  it("prints a coverage table and violations, exiting 1", () => {
    const run = cli(["--root", "tests/fixtures/api-model", "--entry", "ui", "--strict"]);
    expect(run.status).toBe(1);
    expect(run.stdout).toContain("Entry Point");
    expect(run.stdout).toContain("@fixture/kit/ui#Badge example-required:");
  });

  it("emits JSON", () => {
    const run = cli(["--root", "tests/fixtures/api-model", "--entry", "ui", "--strict", "--json"]);
    const parsed = JSON.parse(run.stdout) as { violations: { rule: string }[]; coverage: { slug: string }[] };
    expect(parsed.violations.map((v) => v.rule)).toEqual(["example-required"]);
    expect(parsed.coverage.map((c) => c.slug)).toEqual(["ui"]);
  });

  it("writes and honors a baseline, and --strict ignores it", () => {
    const dir = mkdtempSync(join(tmpdir(), "doc-cli-baseline-"));
    try {
      const root = ["--root", "tests/fixtures/api-model", "--baseline-dir", dir];
      expect(cli([...root, "--examples", "--update-baseline"]).status).toBe(0);
      expect(existsSync(join(dir, "core.json"))).toBe(true);
      expect(cli([...root, "--examples"]).status).toBe(0);
      expect(cli([...root, "--examples", "--strict"]).status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects --update-baseline with filters and unknown entries", () => {
    expect(cli(["--root", "tests/fixtures/api-model", "--entry", "ui", "--update-baseline"]).status).toBe(2);
    const unknown = cli(["--root", "tests/fixtures/api-model", "--entry", "nope"]);
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toContain("unknown entry nope (expected one of: kit, core, extra, ui)");
  });
});

describe("real @pelen/kit package", () => {
  it("has no doc violations outside the temporary baseline", () => {
    const real = loadApiModel({ packageRoot: repoRoot });
    const baseline = readBaseline(resolve(repoRoot, "scripts/doc-coverage-baseline"));
    const fresh = checkDocCoverage(real).filter((v) => !baseline.has(violationId(v))).map(formatViolation);
    expect(fresh).toEqual([]);
  }, 20_000);
});
```

- [ ] **Step 3 (tester): Run and confirm red**

Run: `npx vitest run tests/docs`
Expected: FAIL. `api-examples.test.ts` cannot resolve `check-examples.mjs`, and the CLI tests fail with exit status 1 and `Cannot find module …/scripts/doc-coverage.mjs`.

- [ ] **Step 4 (implementer): Implement `scripts/lib/check-examples.mjs`**

```js
export function isAllowedExampleImport(specifier, packageName) {
  const pkg = packageName.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  return new RegExp(`^(?:${pkg}(?:/.+)?|solid-js(?:/.+)?|zod(?:/.+)?|@trpc/.+|node:.+)$`).test(specifier);
}
const OPTIONS = (paths) => ({
  target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ["lib.es2023.d.ts", "lib.dom.d.ts"], types: ["node"], jsx: ts.JsxEmit.Preserve, jsxImportSource: "solid-js",
  strict: true, noUncheckedIndexedAccess: true, noEmit: true, skipLibCheck: true, paths,
});
export function compileVirtualModules(files, { packageRoot, paths }) {
  const resolvedPaths = paths ?? pathsFor(packageRoot); // typesEntries(pkg) → { [specifier]: [typesFile] }
  const virtual = new Map(files.map((f) => [resolve(f.fileName), f.source]));
  const options = OPTIONS(resolvedPaths);
  const host = ts.createCompilerHost(options);
  const getSourceFile = host.getSourceFile.bind(host), fileExists = host.fileExists.bind(host), readFile = host.readFile.bind(host);
  host.getSourceFile = (name, lv, onError) => {
    const text = virtual.get(resolve(name));
    return text !== undefined ? ts.createSourceFile(name, text, lv, true) : getSourceFile(name, lv, onError);
  };
  host.fileExists = (name) => virtual.has(resolve(name)) || fileExists(name);
  host.readFile = (name) => virtual.get(resolve(name)) ?? readFile(name);
  const program = ts.createProgram([...virtual.keys()], options, host);
  const out = [];
  for (const d of [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics()]) {
    out.push({ fileName: "<global>", line: 0, column: 0, code: d.code, message: ts.flattenDiagnosticMessageText(d.messageText, " ") });
  }
  for (const name of virtual.keys()) {
    const sf = program.getSourceFile(name);
    for (const d of ts.getPreEmitDiagnostics(program, sf)) {
      if (!d.file || resolve(d.file.fileName) !== name || d.start === undefined) continue;
      const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
      out.push({ fileName: name, line: line + 1, column: character + 1, code: d.code, message: ts.flattenDiagnosticMessageText(d.messageText, " ") });
    }
  }
  return out;
}
```

`collectExamples(model, filter)`:
- Walk canonical, non-external symbols, then their members, that pass `matchesFilter`.
- For each example `e` (1-based) and each block `b` (1-based) with lang `ts` or `tsx`, create a unit.
- `fileName` = `resolve(model-packageRoot, "__api_examples__", home, `${symbol}${member ? "." + safe(member) : ""}.${e}.${b}.${lang}`)`, where `safe` replaces `/[^\w.-]/g` with `_`.
- `location = { dts, line: block.line, src: srcLine && symbol.location.src, srcLine: symbol.location.srcLine === undefined ? undefined : symbol.location.srcLine - (symbol.location.line - block.line) }`.

`ApiModel` does not store `packageRoot`. Instead `collectExamples` uses `model.packageRoot`, so **add** `packageRoot: string` (absolute) to `ApiModel`: the T1a implementer adds the field and its `.d.mts` line, and the T1c tester updates the JSON-serializable test only if needed (it is unaffected).

`compileExamples(units, { packageRoot })`:
1. For each unit, parse the source (`ts.createSourceFile`) and collect module specifiers from `ImportDeclaration`, `ExportDeclaration.moduleSpecifier`, `ImportTypeNode` and dynamic `import()`. Any disallowed specifier yields an `example-import` violation with message ``example ${e}:${line} imports "${spec}" (allowed: ${packageName}*, solid-js*, zod, @trpc/*, node:*)``, `detail: `${e}.${b}``, location at that line. Such units are skipped from compilation.
2. Compile the remaining units in one call with `source = code + "\nexport {};\n"`.
3. Each diagnostic becomes `example-compiles` with ``message: `example ${e}:${diag.line} TS${diag.code}: ${diag.message}` ``, `detail: `${e}.${b}``, and location `line = unit.location.line + diag.line - 1` (and `srcLine` likewise).
4. Global diagnostics throw `Error("check-examples: compiler setup failed: …")`.

Sort results by `violationId`.

- [ ] **Step 5 (implementer): Implement `scripts/doc-coverage.mjs`**

```js
#!/usr/bin/env node
// @ts-check
import { parseArgs } from "node:util";
// ...
const { values } = parseArgs({ options: {
  entry: { type: "string", multiple: true }, "decl-path": { type: "string", multiple: true },
  examples: { type: "boolean" }, json: { type: "boolean" }, strict: { type: "boolean" },
  "update-baseline": { type: "boolean" }, root: { type: "string" }, "baseline-dir": { type: "string" },
} });
```

Behavior:
- `packageRoot = resolve(values.root ?? repoRoot)`; `baselineDir = resolve(values["baseline-dir"] ?? join(packageRoot, "scripts/doc-coverage-baseline"))`.
- `--update-baseline` combined with `--entry` or `--decl-path` → stderr `doc-coverage: --update-baseline cannot be combined with --entry/--decl-path`, exit 2.
- Load the model inside try/catch; on error, print `doc-coverage: ${message}` and exit 1.
- Unknown entry (matching neither key nor slug) → stderr ``doc-coverage: unknown entry ${x} (expected one of: ${slugs.join(", ")})``, exit 2.
- `violations = checkDocCoverage(model, filter)` plus, with `--examples`, `compileExamples(collectExamples(model, filter), { packageRoot })`, sorted by id.
- `--update-baseline` → `writeBaseline(baselineDir, violations, model)` (always the full set), print `doc-coverage: wrote N baseline files to <rel dir>`, exit 0.
- Without `--strict`, remove ids present in `readBaseline(baselineDir)`.
- `--json` → `console.log(JSON.stringify({ violations, coverage: coverageRows(model, violations, filter) }, null, 2))`.
- Otherwise print the table:

```
Entry Point                    Exports  Documented  Coverage  Violations
@pelen/kit/ai                      132          33     25.0%         412
```

  (columns padded with `padEnd`/`padStart`; coverage = `documented / exports`, `100.0%` when 0/0), followed by one `formatViolation` line per violation and a final line `doc-coverage: N violation(s)`.
- Exit with `violations.length ? 1 : 0`.

- [ ] **Step 6 (implementer): Add the npm script and generate the temporary baseline**

In `package.json` scripts, add `"docs:coverage": "node scripts/doc-coverage.mjs --examples",` right after `"skills:write"`.

Run: `npm run build && node scripts/doc-coverage.mjs --examples --update-baseline && node scripts/doc-coverage.mjs --examples`
Expected: the first command prints `doc-coverage: wrote 12 baseline files to scripts/doc-coverage-baseline` (one per non-alias Entry Point with violations; `kit` is an alias). The second prints the table and `doc-coverage: 0 violation(s)` and exits 0.

- [ ] **Step 7: Run and confirm green**

Run: `npx vitest run tests/docs && npm run typecheck && npm run lint`
Expected: `api-model`, `doc-coverage` and `api-examples` all pass; the real-package examples test finishes in under 30 s. Typecheck and lint exit 0.

- [ ] **Step 8: Commit**

```bash
git add scripts/lib/check-examples.mjs scripts/lib/check-examples.d.mts scripts/doc-coverage.mjs scripts/doc-coverage-baseline package.json tests/docs scripts/lib/api-model.mjs scripts/lib/api-model.d.mts
git commit -m "feat(tooling): Doc Example compilation, docs:coverage CLI and temporary baseline (#83)"
```

---

### Task T2: API Reference renderer, site routes and llms integration

**Files:**
- Create: `scripts/lib/api-reference.mjs`, `scripts/lib/api-reference.d.mts`, `site/src/registry/api.ts`, `site/src/routes/api-index.tsx`, `site/src/routes/api-page.tsx`, `site/src/docs/use-scroll-to-hash.ts`, `tests/site/helpers/load-doc-prose.ts`, `tests/site/api-reference.test.ts`
- Modify: `scripts/extract-api.mjs`, `scripts/site-postbuild.mjs`, `scripts/lib/site-docs.mjs` + `.d.mts`, `site/src/app.tsx`, `site/src/docs/doc-prose.tsx`, `site/src/docs/doc-page.tsx`, `site/vite.config.ts`, the guide routes `site/src/routes/{ai,agents,chat,system,eval,rpc,themes,icons,components-index,skills}.tsx`, `tests/site/dogfood-and-build.test.ts`, `tests/site/site-docs.test.ts`

**Depends on:** T1a (runs in parallel with T1b, T1c and the slices; touches no `src/**`)
**Seat:** tester, then implementer
**Glossary terms / seams preserved:** API Reference, Canonical Home. Public-specifier dogfooding: `site/src` imports only `@pelen/kit/*` plus type-only `scripts/lib/*.mjs` (allowed, like `registry/content.ts`). `siteRoutes` is unchanged.

- [ ] **Step 1 (tester): Extract the doc-prose loader into `tests/site/helpers/load-doc-prose.ts`.** Move `loadDocProseRenderMarkdown` from `tests/site/dogfood-and-build.test.ts` verbatim, renamed to `export function loadDocProseModule(): { renderMarkdown(md: string, o?: { idPrefix?: string }): string; resolveDocHref(raw: string, idPrefix?: string): { href: string; external: boolean; newTab: boolean } | null; splitDoc(md: string): { title: string; summary: string; body: string }; slugify(text: string): string }`. It returns the transpiled module's exports, cached in a module-level variable. In `dogfood-and-build.test.ts`, replace the local function with `const loadDocProseRenderMarkdown = () => loadDocProseModule().renderMarkdown;` and the import `import { loadDocProseModule } from "./helpers/load-doc-prose.js";`. Remove imports that become unused (`markedModule`, `pelenChat`, `existsSync`, if unused).

- [ ] **Step 2 (tester): Write `tests/site/api-reference.test.ts`**

````ts
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadApiModel, typesEntries } from "../../scripts/lib/api-model.mjs";
import {
  apiReferencePages,
  renderApiIndexMarkdown,
  renderApiReferenceMarkdown,
} from "../../scripts/lib/api-reference.mjs";
import { apiRoutes, buildLlmsFull, buildLlmsTxt } from "../../scripts/lib/site-docs.mjs";
import { loadDocProseModule } from "./helpers/load-doc-prose.js";
import { readFileSync } from "node:fs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const fixture = loadApiModel({ packageRoot: resolve(repoRoot, "tests/fixtures/api-model") });
const core = renderApiReferenceMarkdown(fixture, "core");
const extra = renderApiReferenceMarkdown(fixture, "extra");

describe("renderApiReferenceMarkdown", () => {
  it("starts with title, entry summary, and the generated notice", () => {
    expect(core.startsWith(
      "# `@fixture/kit/core` API reference\n\nCore utilities of the fixture kit.\n\n" +
        "> Generated from the published type declarations of `@fixture/kit` v1.2.3. Do not edit.\n\n## Contents\n",
    )).toBe(true);
    expect(core).toContain("- [Functions](#functions) (20)");
  });

  it("orders kind groups and renders bold labels, never sub-headings", () => {
    const order = ["## Functions", "## Classes", "## Constants", "## Interfaces", "## Types", "## Enums"].map((h) => core.indexOf(h));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(core).not.toMatch(/^#### /m);
  });

  it("renders a function section with signature, parameters, returns, throws and raw example", () => {
    const start = core.indexOf("### `createWidget`");
    const section = core.slice(start, core.indexOf("\n### ", start + 1));
    expect(section).toContain("```ts\nfunction createWidget(options: WidgetOptions): Widget;\n```");
    expect(section).toContain("Creates a widget.\n\nWidgets render once per call.");
    expect(section).toContain("**Parameters**\n\n| Name | Type | Description |\n| --- | --- | --- |\n| `options` | `WidgetOptions` | Widget options. |");
    expect(section).toContain("**Returns** `Widget` — The new widget.");
    expect(section).toContain("**Throws**\n\n- [`KitError`](/api/core#kiterror) when `options.name` is empty.");
    expect(section).toContain("**Example** — Basic usage\n\n```ts\nimport { createWidget }");
    expect(section).toContain("if (widget) {\n    widget.render();\n}");
  });

  it("renders all overloads and member tables with defaults", () => {
    expect(core).toContain("```ts\nfunction format(value: number): string;\nfunction format(value: number, digits: number): string;\n```");
    expect(core).toContain("| Member | Type | Default | Description |");
    expect(core).toContain("| `name` (required) | `string` | — | Widget name. |");
    expect(core).toContain("| `retries` | `number` | `3` | Render retries. |");
    expect(core).toContain("| `retry` | `{ … }` | `undefined` — retries are disabled. | Nested retry policy. |");
    expect(core).toContain('| `[type="close"].reason` (required) | `string` | — | — |');
  });

  it("lists re-exports with links to the Canonical Home and external packages", () => {
    expect(extra).toContain("## Re-exports");
    expect(extra).toContain("| `ClassValue` | re-exported from `clsx` |");
    expect(extra).toContain("| `createWidget` | [`@fixture/kit/core`](/api/core#createwidget) |");
    expect(extra).toContain("| `formatValue` | [`@fixture/kit/core` → `format`](/api/core#format) |");
  });

  it("renders icons as one table and refuses alias entries", () => {
    const ui = renderApiReferenceMarkdown(fixture, "ui");
    expect(ui).toContain("## Icons\n\n| Icon | Summary |\n| --- | --- |\n| `IconDot` | Geometric dot icon. |");
    expect(() => renderApiReferenceMarkdown(fixture, "kit")).toThrow(/alias of core/);
  });
});

describe("pages, index, routes and llms", () => {
  const pages = apiReferencePages(fixture);

  it("returns one page per entry with alias pages left empty", () => {
    expect(pages.map((p) => [p.slug, p.aliasOf ?? null, p.markdown === ""])).toEqual([
      ["kit", "core", true], ["core", null, false], ["extra", null, false], ["ui", null, false],
    ]);
    expect(pages[1]).toMatchObject({ specifier: "@fixture/kit/core", title: "@fixture/kit/core", summary: "Core utilities of the fixture kit." });
  });

  it("renders the index with every entry and aliases pointing at their target", () => {
    const index = renderApiIndexMarkdown(fixture);
    expect(index).toContain("# API reference");
    expect(index).toContain("| [`@fixture/kit`](/api/core) | Alias of `@fixture/kit/core`. |");
    expect(index).toContain("| [`@fixture/kit/extra`](/api/extra) | — |");
  });

  it("emits /api plus one route per non-alias page", () => {
    expect(apiRoutes(pages)).toEqual(["/api", "/api/core", "/api/extra", "/api/ui"]);
  });

  it("covers every real types entry and adds the API reference to llms.txt and llms-full.txt", () => {
    const real = loadApiModel({ packageRoot: repoRoot });
    const realPages = apiReferencePages(real);
    const pkg = JSON.parse(readFileSync(resolve(repoRoot, "package.json"), "utf8"));
    const nonAlias = typesEntries(pkg, repoRoot).map((e) => e.slug).filter((s) => !realPages.find((p) => p.slug === s)?.aliasOf);
    expect(apiRoutes(realPages)).toEqual(["/api", ...nonAlias.map((s) => `/api/${s}`)]);

    const skills = [{ name: "pelen-ui", description: "UI", content: "# SKILL BODY" }];
    const component = { slug: "button", name: "Button", export: "Button", category: "primitives" as const, description: "B", usage: 'import { Button } from "@pelen/kit/ui";', propsInterface: "ButtonProps" };
    const txt = buildLlmsTxt({ baseUrl: "https://pelen.dev/", docs: [], components: [component], skills, apiReference: realPages });
    expect(txt).toContain("## API reference");
    for (const slug of nonAlias) expect(txt).toContain(`https://pelen.dev/docs/api/${slug}.md`);
    expect(txt).not.toContain("https://pelen.dev/docs/api/kit.md");

    const full = buildLlmsFull({ docs: [], components: [component], api: {}, skills, apiReference: realPages });
    const chat = realPages.find((p) => p.slug === "chat")!.markdown.trim();
    expect(full.indexOf("# Button")).toBeLessThan(full.indexOf(chat));
    expect(full.indexOf(chat)).toBeLessThan(full.indexOf("# SKILL BODY"));
  }, 30_000);
});

describe("rendered through the site's DocProse", () => {
  const { renderMarkdown, resolveDocHref, splitDoc } = loadDocProseModule();

  it("resolves /route#hash links as SPA links", () => {
    expect(resolveDocHref("/api/chat#reducechat")).toEqual({ href: "/api/chat#reducechat", external: false, newTab: false });
  });

  it("produces unique heading ids and every generated cross-link targets an existing anchor", () => {
    const real = loadApiModel({ packageRoot: repoRoot });
    const ids = new Map<string, Set<string>>();
    const pages = apiReferencePages(real).filter((p) => !p.aliasOf);
    for (const page of pages) {
      const html = renderMarkdown(splitDoc(page.markdown).body);
      const found = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]!);
      expect(new Set(found).size, page.slug).toBe(found.length);
      ids.set(page.slug, new Set(found));
    }
    for (const symbol of Object.values(real.symbols)) {
      if (symbol.external || !ids.has(symbol.home)) continue;
      expect(ids.get(symbol.home)!.has(symbol.anchor), symbol.id).toBe(true);
    }
    for (const page of pages) {
      for (const [, slug, anchor] of page.markdown.matchAll(/\]\(\/api\/([\w-]+)#([\w-]+)\)/g)) {
        expect(ids.get(slug!)?.has(anchor!), `${page.slug} → /api/${slug}#${anchor}`).toBe(true);
      }
    }
  }, 60_000);
});
````

- [ ] **Step 3 (tester): Extend existing site tests**

In `tests/site/site-docs.test.ts`, replace the body of the `KNOWN_PATHS` parity test from `const routeStaticPaths` onward:

```ts
    expect(knownPathsBlock![1]).toMatch(/\.\.\.API_PATHS/);
    const routeStaticPaths = Array.from(
      appSource.matchAll(/<Route\s+path=["'](\/[^"':*]*)["']/g),
      (match) => match[1]!,
    ).filter((path) => path !== "/api");
    expect(appSource).toMatch(/<Route\s+path=["']\/components\/:slug["']/);
    expect(appSource).toMatch(/<Route\s+path=["']\/api["']/);
    expect(appSource).toMatch(/<Route\s+path=["']\/api\/:slug["']/);

    const componentPaths = components.map((component) => `/components/${component.slug}`);
    const expectedRoutes = siteRoutes(components as never);

    expect([...knownStaticPaths, ...componentPaths]).toEqual(expectedRoutes);
    expect([...routeStaticPaths, ...componentPaths]).toEqual(expectedRoutes);
```

Also add to `site-docs.test.ts` (import `copyMarkdownTree` and `apiRoutes` from `site-docs.mjs`):

```ts
  it("copies generated docs recursively and emits flat API route html files", () => {
    const from = mkdtempSync(join(tmpdir(), "pelen-gen-"));
    const to = mkdtempSync(join(tmpdir(), "pelen-dist-"));
    try {
      mkdirSync(join(from, "components"), { recursive: true });
      mkdirSync(join(from, "api"), { recursive: true });
      writeFileSync(join(from, "components/button.md"), "# Button\n");
      writeFileSync(join(from, "api/chat.md"), "# chat\n");
      writeFileSync(join(from, "api/index.md"), "# API reference\n");
      writeFileSync(join(from, "api/ignore.json"), "{}");
      expect(copyMarkdownTree(from, to).sort()).toEqual(["api/chat.md", "api/index.md", "components/button.md"]);
      expect(readFileSync(join(to, "api/chat.md"), "utf8")).toBe("# chat\n");
      const written = writeRouteHtmlFiles({
        distDir: to,
        baseHtml: '<html><head><link rel="canonical" href="https://pelen.dev/" /></head></html>',
        siteUrl: "https://pelen.dev",
        routes: apiRoutes([{ slug: "kit", aliasOf: "ai" }, { slug: "chat" }]),
      });
      expect(written).toEqual(["api.html", "api/chat.html", "404.html"]);
      expect(readFileSync(join(to, "api/chat.html"), "utf8")).toContain('href="https://pelen.dev/api/chat"');
    } finally {
      rmSync(from, { recursive: true, force: true });
      rmSync(to, { recursive: true, force: true });
    }
  });
```

In `tests/site/dogfood-and-build.test.ts` add:

```ts
  it("links hand-written guide pages to their generated API reference and lazy-loads API pages", () => {
    const expected: Record<string, string[]> = {
      "ai.tsx": ["ai"], "agents.tsx": ["ai"], "chat.tsx": ["chat", "chat-server"], "system.tsx": ["system", "system-server"],
      "eval.tsx": ["eval", "eval-server"], "rpc.tsx": ["rpc", "rpc-server"], "themes.tsx": ["themes"], "icons.tsx": ["ui"],
      "components-index.tsx": ["ui"], "skills.tsx": ["skills"],
    };
    for (const [file, slugs] of Object.entries(expected)) {
      const source = readFileSync(resolve(siteSrcDir, "routes", file), "utf8");
      const match = /<DocPage\b[^>]*?\bapi=(?:"([\w-]+)"|\{\[([^\]]*)\]\})/.exec(source);
      expect(match, `${file} must pass api= to <DocPage>`).not.toBeNull();
      const actual = match![1] ? [match![1]] : Array.from(match![2]!.matchAll(/"([\w-]+)"/g), (m) => m[1]!);
      expect(actual, file).toEqual(slugs);
    }
    const registry = readFileSync(resolve(siteSrcDir, "registry/api.ts"), "utf8");
    expect(registry).toMatch(/import\.meta\.glob<[^>]*>\(\s*"\.\.\/\.\.\/generated\/api-reference\.json",\s*\{\s*eager:\s*true\s*\}\)/);
    expect(registry).toMatch(/import\.meta\.glob<string>\(\s*"\.\.\/\.\.\/generated\/docs\/api\/\*\.md",\s*\{\s*query:\s*"\?raw",\s*import:\s*"default"\s*\}\)/);
    expect(registry).toContain("?? []");
    expect(readFileSync(resolve(siteDir, "vite.config.ts"), "utf8")).toMatch(/docs\\\/api\\\//);
  });
```

- [ ] **Step 4 (tester): Run and confirm red**

Run: `npx vitest run tests/site`
Expected: FAIL. `api-reference.test.ts` cannot resolve `api-reference.mjs`; `apiRoutes` and `copyMarkdownTree` are not functions; the `KNOWN_PATHS` test fails on `...API_PATHS`; the guide-link test fails on `ai.tsx must pass api=`.

- [ ] **Step 5 (implementer): Implement `scripts/lib/api-reference.mjs`** (`// @ts-check`; imports `./api-model.mjs` (`groupedHomeSymbols`) and `codeCell`/`escapeTableCell` from `./site-docs.mjs`). Page assembly:
  1. `# \`${specifier}\` API reference`, blank line.
  2. The entry summary paragraph (if any), blank line.
  3. ``> Generated from the published type declarations of `${packageName}` v${version}. Do not edit.``, blank line.
  4. `## Contents` and one bullet per group, `- [${title}](#${groupSlug}) (${count})`, then `- [Re-exports](#re-exports) (${n})` when any. The slugs come from the same `headingSlug` and dedupe as the model, so recompute them by calling `groupedHomeSymbols` and reproducing the `assign` order; export that helper from api-model as `pageHeadingIds(model, slug)` if convenient. The group slug equals its anchor in the simulation.
  5. Per group: `## ${title}`. Icons get a single table `| Icon | Summary |`; every other symbol gets an H3 section.
  6. `## Re-exports`: table `| Export | Canonical home |` with rows sorted by name. External → `re-exported from \`${pkg}\``; same name → `` [`${homeSpecifier}`](/api/${home}#${anchor}) ``; renamed → `` [`${homeSpecifier}` → `${name}`](/api/${home}#${anchor}) ``.
  7. Join with `\n` and end with a single trailing newline.

   Symbol section, in order, blocks separated by blank lines:
   - `### \`${name}\``
   - ```` ```ts ```` + `signatures.join("\n")` + ```` ``` ````
   - the summary; the body
   - `**Deprecated** — ${text}`
   - `**Experimental** — this API may change in a minor release.`
   - `**Type parameters**` table `| Name | Description |` (only when a `typeParams` doc exists)
   - `**Parameters**` table `| Name | Type | Description |`: for `callable && kind !== "component"`; the cell is `` `name` `` plus ` (optional)`, `codeCell(type)`, then `escapeTableCell(doc) || "—"`
   - `` **Returns** `${type}` — ${doc} `` when `returnKind === "value"`
   - `**Throws**` bullets `- ${text}`
   - `**Members**` table `| Member | Type | Default | Description |`. The member cell is `` codeCell(path) + (optional || kind !== "property" ? "" : " (required)") ``; type is `codeCell(type)`. The default cell is `—` when absent; otherwise `` `${value}` `` plus ` — ${prose}`, splitting `doc.default` at the first ` — `. The description is `escapeTableCell([summary, body].filter(Boolean).join(" ")) || "—"`. Discriminant rows are included, with description `—`.
   - `**Remarks**` + text
   - Examples: `**Example**`, or `**Example ${i}**` when there are several, plus ` — ${title}` when titled; then every block as ```` ```${lang}\n${code}\n``` ````.
   - `**See also**` bullets.

   In all doc prose (not in fences), escape lines starting with `#` as `\#`. After rendering, assert anchors are unique by recomputing ids from the H2 and H3 lines with the same dedupe. If a simulated id differs from `symbol.anchor`, throw `Error("api-reference: anchor drift for <id>")`.

   `renderApiReferenceMarkdown` throws ``api-reference: ${slug} is an alias of ${aliasOf}`` for alias entries and ``api-reference: unknown entry ${slug}`` for unknown ones. `apiReferencePages(model)` returns one page per entry in exports order: `{ slug, specifier, title: specifier, summary: summary ?? "", markdown: aliasOf ? "" : render(...), aliasOf }`, with the `aliasOf` key omitted when undefined.

   `renderApiIndexMarkdown(model)`:

   ```
   # API reference

   Every `@pelen/kit` Entry Point, generated from the published type declarations.

   > Generated from the published type declarations of `<pkg>` v<ver>. Do not edit.

   | Entry Point | Summary |
   | --- | --- |
   ```

   Alias rows read `` | [`${specifier}`](/api/${aliasOf}) | Alias of `${targetSpecifier}`. | ``; other rows read `` | [`${specifier}`](/api/${slug}) | ${escapeTableCell(summary) || "—"} | ``. In the first sentence, use `` `${packageName}` `` instead of the hard-coded name.

- [ ] **Step 6 (implementer): `scripts/lib/site-docs.mjs` and `.d.mts`.**

   Add `import type { ApiReferencePage } from "./api-reference.mjs";` to the `.d.mts`, then:
   - `buildLlmsTxt(o: { …; apiReference?: ApiReferencePage[] })` and `buildLlmsFull(o: { …; apiReference?: ApiReferencePage[] })`.
   - `apiRoutes(pages: { slug: string; aliasOf?: string }[]): string[]` = `["/api", ...pages.filter(p => !p.aliasOf).map(p => `/api/${p.slug}`)]`.
   - `copyMarkdownTree(fromDir: string, toDir: string): string[]` copies `*.md` recursively, creates directories, returns POSIX-relative paths, and returns `[]` when `fromDir` is missing.

   In `buildLlmsTxt`, insert after the Components block, when `apiReference` has non-alias pages:

   ```js
   "## API reference", "",
   `- [Overview](${joinUrl(baseUrl, "docs/api/index.md")}): every Entry Point with its summary`,
   ...apiReference.filter((p) => !p.aliasOf).map((p) => `- [${p.specifier}](${joinUrl(baseUrl, `docs/api/${p.slug}.md`)})${p.summary ? `: ${oneLine(p.summary)}` : ""}`),
   "",
   ```

   Also change the Optional line to "every docs page, component page, API reference page, and skill". In `buildLlmsFull`, add `...(apiReference ?? []).filter((p) => !p.aliasOf).map((p) => p.markdown.trim())` between the components and the skills.

- [ ] **Step 7 (implementer): `scripts/extract-api.mjs`.**

   Import `loadApiModel` and `apiReferencePages`/`renderApiIndexMarkdown`. Before `rmSync(generatedDir…)`:

   ```js
   let model;
   try {
     model = loadApiModel({ packageRoot: repoRoot });
   } catch (error) {
     console.error(`extract-api: ${error instanceof Error ? error.message : String(error)}`);
     process.exit(1);
   }
   const apiPages = apiReferencePages(model);
   ```

   After the component docs:

   ```js
   const apiDocsDir = resolve(generatedDir, "docs/api");
   mkdirSync(apiDocsDir, { recursive: true });
   for (const page of apiPages) if (!page.aliasOf) writeFileSync(resolve(apiDocsDir, `${page.slug}.md`), page.markdown);
   writeFileSync(resolve(apiDocsDir, "index.md"), renderApiIndexMarkdown(model));
   writeFileSync(resolve(generatedDir, "api-reference.json"), `${JSON.stringify(apiPages.map(({ markdown: _markdown, ...rest }) => rest), null, 2)}\n`);
   ```

   Pass `apiReference: apiPages` to both llms builders, and append `, ${apiPages.filter((p) => !p.aliasOf).length} API reference pages` to the log line.

- [ ] **Step 8 (implementer): `scripts/site-postbuild.mjs`.**
   - Import `apiRoutes` and `copyMarkdownTree`.
   - After the `llms.txt` existence check, add:

     ```js
     const apiIndexFile = resolve(generatedDir, "api-reference.json");
     if (!existsSync(apiIndexFile)) {
       console.error("site-postbuild: site/generated/api-reference.json is missing. Run `node scripts/extract-api.mjs` first.");
       process.exit(1);
     }
     ```

   - Replace the `componentDocsDir` copy loop with `copyMarkdownTree(resolve(generatedDir, "docs"), resolve(distDir, "docs"));`.
   - Set `const allRoutes = [...siteRoutes(components), ...apiRoutes(JSON.parse(readFileSync(apiIndexFile, "utf8")))];`, which feeds `writeRouteHtmlFiles` and the sitemap.

- [ ] **Step 9 (implementer): Site SPA.**

`site/src/registry/api.ts`:

```ts
import type { ApiReferenceIndexEntry } from "../../../scripts/lib/api-reference.mjs";

export type { ApiReferenceIndexEntry };

// `site/generated/*` is written by `scripts/extract-api.mjs` before `vite` runs and is gitignored.
// Glob imports keep `tsc` green on a fresh checkout where the files do not exist yet.
const indexModules = import.meta.glob<{ default: ApiReferenceIndexEntry[] }>("../../generated/api-reference.json", { eager: true });

/** Every API reference page in `package.json#exports` order; alias entries carry `aliasOf`. */
export const apiPages: ApiReferenceIndexEntry[] = Object.values(indexModules)[0]?.default ?? [];

/** Pages with their own `/api/<slug>` route. */
export const apiRoutePages = apiPages.filter((page) => !page.aliasOf);

/** Every site path served by the API reference routes. */
export const API_PATHS: string[] = ["/api", ...apiRoutePages.map((page) => `/api/${page.slug}`)];

const markdownModules = import.meta.glob<string>("../../generated/docs/api/*.md", { query: "?raw", import: "default" });

/** Lazily loads one generated page (`index` for the overview); one chunk per page. */
export async function loadApiMarkdown(slug: string): Promise<string | undefined> {
  const load = markdownModules[`../../generated/docs/api/${slug}.md`];
  return load ? load() : undefined;
}

/** Public specifier for an API reference slug, e.g. `chat-server` → `@pelen/kit/chat/server`. */
export function apiSpecifier(slug: string): string | undefined {
  return apiPages.find((page) => page.slug === slug)?.specifier;
}
```

`site/src/docs/use-scroll-to-hash.ts`:

```ts
import { useLocation } from "@solidjs/router";
import { createEffect, on, type Accessor } from "solid-js";

/** Scrolls to `location.hash` after lazily loaded content renders. */
export function useScrollToHash(content: Accessor<unknown>): void {
  const location = useLocation();
  createEffect(
    on([content, () => location.hash], ([value, hash]) => {
      if (!value || !hash) return;
      requestAnimationFrame(() =>
        document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: "start" }),
      );
    }),
  );
}
```

`site/src/routes/api-index.tsx`:

```tsx
import { createResource, Show } from "solid-js";
import { DocPage } from "../docs/doc-page";
import { useScrollToHash } from "../docs/use-scroll-to-hash";
import { loadApiMarkdown } from "../registry/api";
import { NotFound } from "./not-found";

export function ApiIndex() {
  const [markdown] = createResource(() => loadApiMarkdown("index"));
  useScrollToHash(markdown);
  return (
    <Show when={!markdown.loading} fallback={<p class="text-sm text-muted-foreground">Loading API reference…</p>}>
      <Show when={markdown()} fallback={<NotFound />}>
        {(md) => <DocPage markdown={md()} docPath="docs/api/index.md" eyebrow="API reference" />}
      </Show>
    </Show>
  );
}
```

`site/src/routes/api-page.tsx`:

```tsx
import { useParams } from "@solidjs/router";
import { createResource, Show } from "solid-js";
import { DocPage } from "../docs/doc-page";
import { useScrollToHash } from "../docs/use-scroll-to-hash";
import { apiRoutePages, loadApiMarkdown } from "../registry/api";
import { NotFound } from "./not-found";

export function ApiPage() {
  const params = useParams<{ slug: string }>();
  const page = () => apiRoutePages.find((candidate) => candidate.slug === params.slug);
  const [markdown] = createResource(() => page()?.slug, loadApiMarkdown);
  useScrollToHash(markdown);
  return (
    <Show when={page()} fallback={<NotFound />}>
      {(current) => (
        <Show when={markdown()} fallback={<p class="text-sm text-muted-foreground">Loading API reference…</p>}>
          {(md) => (
            <DocPage markdown={md()} docPath={`docs/api/${current().slug}.md`} eyebrow={`API reference · ${current().specifier}`} />
          )}
        </Show>
      )}
    </Show>
  );
}
```

`site/src/app.tsx`:
- Import `ApiIndex`, `ApiPage`, and `API_PATHS, apiRoutePages` from `./registry/api`.
- Insert a nav section after "Docs": `{ title: "API reference", items: [{ href: "/api", label: "Overview", icon: IconCode, match: "exact" }, ...apiRoutePages.map((page) => ({ href: `/api/${page.slug}`, label: page.specifier.replace(/^@pelen\/kit\/?/, "") || "kit", match: "exact" as const }))] }`.
- Append `...API_PATHS,` as the last element of `KNOWN_PATHS` (after the components spread).
- Add `<Route path="/api" component={ApiIndex} />` and `<Route path="/api/:slug" component={ApiPage} />` before `*404`.

`site/src/docs/doc-prose.tsx`: in `resolveDocHref`, change the route regex to `/^\/[\w/-]*(#[\w-]*)?$/`, keeping `` `${ROUTER_BASE}${href}` ``.

`site/src/docs/doc-page.tsx`:
- Add the prop `/** Generated API reference slugs linked from the header, e.g. `"chat"` or `["chat", "chat-server"]`. */ api?: string | readonly string[];`.
- Import `A` from `@solidjs/router`, `buttonVariants` from `@pelen/kit/ui`, and `apiSpecifier` from `../registry/api.js`.
- Inside the actions `<div>`, before `{props.actions}`, render `<For each={apiSlugs()}>{(slug) => <A href={`/api/${slug}`} class={buttonVariants({ variant: "ghost", size: "sm" })}>{apiSlugs().length === 1 ? "API reference →" : `${apiSpecifier(slug) ?? slug} API →`}</A>}</For>`, where `apiSlugs = () => (props.api === undefined ? [] : typeof props.api === "string" ? [props.api] : [...props.api])`.

Guide routes: add `api=` to each `<DocPage …>`, matching the test map exactly: `api="ai"` (ai, agents), `api={["chat", "chat-server"]}`, `api={["system", "system-server"]}`, `api={["eval", "eval-server"]}`, `api={["rpc", "rpc-server"]}`, `api="themes"`, `api="ui"` (icons, components-index), `api="skills"`.

`site/vite.config.ts` (`rawDocsDevServer`): add `const apiDoc = /^docs\/api\/([\w-]+)\.md$/.exec(path);` before `component`, and the branch `if (apiDoc) body = read(resolve(siteDir, "generated/docs/api", `${apiDoc[1]}.md`)); else if (component) …`.

- [ ] **Step 10: Run and confirm green**

Run: `npm run build && npx vitest run tests/site tests/docs && npm run typecheck && npm run lint && npm run site:build && ls site/dist/api.html site/dist/api/chat-server.html site/dist/docs/api/index.md site/dist/docs/api/ai.md && grep -c "## API reference" site/dist/llms.txt`
Expected: all tests pass; `site:build` logs `… API reference pages`; the four paths exist; grep prints `1`.

- [ ] **Step 11: Commit**

```bash
git add scripts/lib/api-reference.mjs scripts/lib/api-reference.d.mts scripts/lib/site-docs.mjs scripts/lib/site-docs.d.mts scripts/extract-api.mjs scripts/site-postbuild.mjs site/src site/vite.config.ts tests/site
git commit -m "feat(site): generated API Reference pages, /api routes and llms integration (#83)"
```

---

## Slice contract (applies to S1–S11)

- **Seat:** implementer only. Run in an isolated worktree branched from the issue branch after T1c has merged. **Depends on:** T1c.
- **Edit only the listed `src/**` files: JSDoc comments, plus `@packageDocumentation` in the slice's `index.ts`.** No code changes, no new exports, and no edits to tests, scripts, `scripts/doc-coverage-baseline/**`, `skills/`, `site/` or another slice's files. A violation outside the slice's files (for example a type declared in another directory) is left for T3.
- Follow `docs/tsdoc-style.md`. Write examples in the editor and keep them under 25 lines.
- **S1–S8 must not contain the text `solid-js` or `@kobalte` anywhere** (enforced by `tests/boundaries.test.ts`).
- Built-in errors (`TypeError`, `RangeError`, `SyntaxError`, plain `Error`, `TRPCError`) go in `@remarks`, never in `@throws`.
- Loop: `npm run build && node scripts/doc-coverage.mjs <gate filters> --examples --strict` until it prints `doc-coverage: 0 violation(s)`.
- Before committing, also run `npx vitest run tests/docs tests/boundaries.test.ts tests/public-api.test.ts && npm run lint`. Expected: pass. The tests stay green because they use the baseline.
- Commit: `git add <slice paths> && git commit -m "docs(<entry>): TSDoc for @pelen/kit/<entry> (#83)"`.

### Task S1: `@pelen/kit/ai` (+ `src/index.ts`)

**Files:** Modify `src/ai/**`, `src/index.ts` (alias entry; no `@packageDocumentation` needed)
**Depends on:** T1c · **Seat:** implementer · **Glossary:** Router, Route, Pinned Route, Allowlist, Ladder, Attempt, Retry, Fallback, Deadline, Cooldown, CooldownStore, Quota Scope, Transport, Protocol, Capability, Catalog, Structured Output, Usage Ledger, Budget Policy, Defined Tool, Prompt Template, Guardrail, Agent Definition.

- [ ] **Step 1: Red run.** `npm run build && node scripts/doc-coverage.mjs --entry ai --examples --strict`. Expected: exit 1 with roughly 400+ violations (99 of 132 exports have no summary).
- [ ] **Step 2: Document.** `@throws` targets: `PelenError` (`code` ∈ `rate_limited`, `provider_unavailable`, `timeout`, `aborted`, `auth`, `policy`, `invalid_request`, `unsupported_capability`, `model_not_allowed`, `route_unresolved`, `invalid_output`, `routes_exhausted`, `configuration`, `internal`; 68 throw sites), `ModelNotAllowedError`, `RoutesExhaustedError`. `SyntaxError`, `RangeError` and `TypeError` from prompt parsing go in `@remarks`. Factories and callables needing examples: `pelen` (both overloads), `createRouter`, `opencodeGo`, `openai`, `anthropic`, `openaiCompatible`, `lmstudio`, `custom`, `memoryCooldownStore`, `fileCooldownStore`, `parseRateLimitHeaders`, `estimateUsageCostUsd`, `evaluateProviderBudget`, `memoryUsageLedger`, `defineTool`, `isDefinedTool`, `toolMediaResult`, `isToolMediaResult`, `loadPromptDir`, `loadPromptFile`, `parsePromptMarkdown`, `renderPromptTemplate`, `defineAgent`, the `*Guardrail` factories, `runInputGuardrails`, `runOutputGuardrails`, `runToolGuardrails`. Add `@packageDocumentation` at the top of `src/ai/index.ts`. Keep `export const PELEN_VERSION = "…";` in `src/ai/providers/opencode-go.ts` byte-identical (it is rewritten by `sync-version.mjs`). Model to follow:

````ts
/** Options for {@link fileCooldownStore}. */
export interface FileCooldownStoreOptions {
  /**
   * JSON file that persists Cooldowns.
   * @default undefined — resolves to `pelen/cooldowns.json` in the per-user cache directory.
   */
  path?: string;
  /**
   * Milliseconds to wait for the cross-process file lock before giving up.
   * @default 2000
   */
  lockTimeoutMs?: number;
}

/**
 * Creates a {@link CooldownStore} that persists provider Cooldowns to a JSON file, so restarts and
 * parallel processes on one machine share quota state.
 *
 * @param options - File location and lock timeout.
 * @returns A Cooldown store for `pelen().cooldowns(…)` or `RouterConfig.cooldowns`.
 * @remarks Server-only (`node:fs`). Writes are serialized with a lock file next to the JSON file.
 * @example
 * ```ts
 * import { fileCooldownStore, pelen } from "@pelen/kit/ai";
 *
 * const builder = pelen().cooldowns(fileCooldownStore({ lockTimeoutMs: 5_000 }));
 * ```
 */
export function fileCooldownStore(options?: FileCooldownStoreOptions): CooldownStore {
````

- [ ] **Step 3: Green.** The same command prints `doc-coverage: 0 violation(s)` and exits 0.
- [ ] **Step 4: Regression.** `npx vitest run tests/docs tests/boundaries.test.ts tests/public-api.test.ts tests/ai && npm run lint`. Expected: pass.
- [ ] **Step 5: Commit.** `git add src/ai src/index.ts && git commit -m "docs(ai): TSDoc for @pelen/kit/ai (#83)"`

### Task S2: `@pelen/kit/themes` and `@pelen/kit/skills`

**Files:** Modify `src/themes/**`, `src/skills/index.ts`. Do **not** edit `src/skills/data.ts`: it is generated, and its `SKILL_SOURCES` is not public.
**Depends on:** T1c · **Seat:** implementer · **Glossary:** Theme, Theme Group, Theme Preference, Resolved Theme, Semantic Token, Chart Token, Syntax Token, Pre-paint Script, Agent Skill.

- [ ] **Step 1: Red run.** `npm run build && node scripts/doc-coverage.mjs --entry themes --entry skills --examples --strict`. Expected: exit 1 (all 31 themes exports and all 5 skills exports are undocumented).
- [ ] **Step 2: Document.** There are no error classes. The one `throw new Error` in skills goes in `@remarks` if it is reachable from a public function. Examples are needed for `initTheme`, `resolveTheme`, `normalizeThemeValue`, `isThemePreference`, `themeInlineScript`, every other exported themes function, `listSkills` and `getSkill`. `THEME_INLINE_SCRIPT` and `DEFAULT_THEME_STORAGE_KEY` are consts and need summaries only. Add `@packageDocumentation` to `src/themes/index.ts` and `src/skills/index.ts`. Model to follow:

````ts
/**
 * Looks up one packaged Agent Skill by name.
 *
 * @param name - Skill name, for example `"pelen-ui"`.
 * @returns The skill with its Markdown `content`, or `undefined` for an unknown name.
 * @example
 * ```ts
 * import { getSkill } from "@pelen/kit/skills";
 *
 * const ui = getSkill("pelen-ui");
 * console.log(ui?.content.length ?? 0);
 * ```
 */
export function getSkill(name: string): PelenSkill | undefined {
````

and on `InitThemeOptions.storageKey`: `/** `localStorage` key holding the Theme Preference. @default "pelen-theme" */`; `defaultPreference`: `@default "system"`.

- [ ] **Step 3: Green.** The same command exits 0.
- [ ] **Step 4: Regression.** `npx vitest run tests/docs tests/boundaries.test.ts tests/themes tests/skills && npm run lint`. Expected: pass.
- [ ] **Step 5: Commit.** `git add src/themes src/skills/index.ts && git commit -m "docs(themes): TSDoc for @pelen/kit/themes and @pelen/kit/skills (#83)"`

### Task S3: `@pelen/kit/chat` (client)

**Files:** Modify `src/chat/**` **except** `src/chat/server/**` (includes `highlight/`, `highlight.ts`, `transports/`, `attachment-url.ts`, `media-url.ts`, `protocol.ts`, `sse.ts`, `reducer.ts`, `stream.ts`, `index.ts`)
**Depends on:** T1c · **Seat:** implementer · **Glossary:** Chat Protocol, Chat Event, Chat Transport, Scripted Transport, Media Part, Syntax Token, Activity Indicator.

- [ ] **Step 1: Red run.** `npm run build && node scripts/doc-coverage.mjs --entry chat --examples --strict`. Expected: exit 1 (57/57 undocumented).
- [ ] **Step 2: Document.** There are no error classes. `ChatErrorCode` values travel inside `error` Chat Events and are not thrown; the one `RangeError` goes in `@remarks`. The `ChatEvent` union arms need a summary on every non-`type` property (e.g. `[type="delta"].text`). Examples are needed for `reduceChat`, `initialChatState`, `messageText`, `sseTransport`, `scriptedTransport`, the SSE parser and encoder functions, `tokenizeCode`, `safeMediaUrl`, and the stream helpers. Examples are plain TypeScript, never Solid. Add `@packageDocumentation` to `src/chat/index.ts`. Model to follow:

````ts
/**
 * Applies one Chat Event or UI action to the chat state and returns the next state.
 *
 * Pure and isomorphic: safe in browsers, servers and tests.
 *
 * @param state - Current chat state.
 * @param input - Chat Event from the stream or a local {@link ChatAction}.
 * @param now - Clock value in milliseconds used for timestamps.
 * @returns The next chat state; `state` is never mutated.
 * @example
 * ```ts
 * import { initialChatState, reduceChat } from "@pelen/kit/chat";
 *
 * let state = initialChatState();
 * state = reduceChat(state, { type: "delta", text: "Hello" });
 * ```
 */
````

(Verify the action and event literal shapes against `src/chat/protocol.ts` and `src/chat/reducer.ts`; the gate compiles the example.)

- [ ] **Step 3: Green.** The same command exits 0.
- [ ] **Step 4: Regression.** `npx vitest run tests/docs tests/boundaries.test.ts tests/chat && npm run lint`. Expected: pass.
- [ ] **Step 5: Commit.** `git add src/chat --ignore-errors -- ':!src/chat/server' && git commit -m "docs(chat): TSDoc for @pelen/kit/chat (#83)"`

### Task S4: `@pelen/kit/chat/server`

**Files:** Modify `src/chat/server/**`
**Depends on:** T1c · **Seat:** implementer · **Glossary:** Chat Session, Chat Session Store, Router Stream Adapter, Chat Engine, Chat Handler, Chat Sessions Handler, Tool Loop, AI Settings Snapshot, AI Settings Service, Model Override, Quick Pick.

- [ ] **Step 1: Red run.** `npm run build && node scripts/doc-coverage.mjs --entry chat-server --examples --strict`. Expected: exit 1.
- [ ] **Step 2: Document.** `@throws` targets: `ChatEngineError` (`code` ∈ `invalid_request`, `too_long`, `not_found`, `nothing_to_regenerate`, `busy`, `superseded`, `internal`; 12 sites), `AiSettingsError` (`invalid_request`, `unknown_model`), `ChatSessionNotFoundError`. `TypeError` and `RangeError` go in `@remarks`. Handlers return SSE `error` events rather than throwing; say so in `@remarks`. Examples are needed for `createChatHandler`, `createChatSessionsHandler`, `createAiSettingsHandler`, `createAiSettingsService`, `createChatEngine`, `createSSEResponse`, `memorySessionStore`, the router adapter, tool-loop and message-mapper functions, and the error-map helpers. Use `declare const router: Router;` for host values and `https://example.com` URLs. Add `@packageDocumentation` to `src/chat/server/index.ts`. Model to follow:

````ts
/**
 * Creates an in-memory {@link ChatSessionStore} for development, tests and single-process servers.
 *
 * @typeParam Ctx - Request context passed to handlers.
 * @param opts - Principal mapping and retention limits.
 * @returns A store for {@link createChatHandler} and {@link createChatSessionsHandler}.
 * @remarks Sessions are lost on restart. Throws a `TypeError` when an object `Ctx` is used without
 * `principalOf`.
 * @example
 * ```ts
 * import { memorySessionStore } from "@pelen/kit/chat/server";
 *
 * const store = memorySessionStore<{ userId: string }>({ principalOf: (ctx) => ctx.userId });
 * ```
 */
````

(Verify the option name against `MemorySessionStoreOptions`; the gate compiles the example.)

- [ ] **Step 3: Green.** The same command exits 0.
- [ ] **Step 4: Regression.** `npx vitest run tests/docs tests/boundaries.test.ts tests/chat && npm run lint`. Expected: pass.
- [ ] **Step 5: Commit.** `git add src/chat/server && git commit -m "docs(chat/server): TSDoc for @pelen/kit/chat/server (#83)"`

### Task S5: `@pelen/kit/system` and `@pelen/kit/system/server`

**Files:** Modify `src/system/**` (client and server)
**Depends on:** T1c · **Seat:** implementer · **Glossary:** System Snapshot, System Probe, System Sampler, System Telemetry Client.

- [ ] **Step 1: Red run.** `npm run build && node scripts/doc-coverage.mjs --entry system --entry system-server --examples --strict`. Expected: exit 1.
- [ ] **Step 2: Document.** There are no error classes. The client's four `throw new Error` sites become "Rejects with an `Error` when …" in `@returns` or `@remarks`. Examples are needed for `createTelemetryHistory`, `formatBytesPerSec`, `formatGib`, `formatPercent`, `formatTempC`, `fetchSystemSnapshot`, `sseSystemTelemetryClient`, `createNativeSystemProbe`, `createSystemSampler`, `createSystemHandler`, `createSystemSSEHandler`. Convert existing prose defaults (`Default \`1000\`.`) to `@default 1000`. Add `@packageDocumentation` to both `index.ts` files. Model to follow:

````ts
/**
 * Creates a System Sampler that caches snapshots so concurrent requests share one probe run.
 *
 * @param options - Probe, sampling interval and GPU/hostname toggles.
 * @returns A sampler whose `sample()` resolves to the latest {@link SystemSnapshot}.
 * @remarks Server-only. Uses {@link createNativeSystemProbe} unless `options.probe` is set.
 * @example
 * ```ts
 * import { createSystemSampler } from "@pelen/kit/system/server";
 *
 * const sampler = createSystemSampler({ minIntervalMs: 2_000, enableGpu: false });
 * const snapshot = await sampler.sample();
 * ```
 */
````

- [ ] **Step 3: Green.** The same command exits 0.
- [ ] **Step 4: Regression.** `npx vitest run tests/docs tests/boundaries.test.ts tests/system && npm run lint`. Expected: pass.
- [ ] **Step 5: Commit.** `git add src/system && git commit -m "docs(system): TSDoc for @pelen/kit/system and system/server (#83)"`

### Task S6: `@pelen/kit/eval` (client)

**Files:** Modify `src/eval/*.ts` (`artifact-url`, `client`, `compare`, `index`, `jsonl`, `protocol`, `reducer`, `stats`, `types`); not `src/eval/server/**`
**Depends on:** T1c · **Seat:** implementer · **Glossary:** Eval Dataset, Eval Case, Eval Artifact, Eval Target, Eval Scorer, Hard Fail, Eval Event, Eval Client.

- [ ] **Step 1: Red run.** `npm run build && node scripts/doc-coverage.mjs --entry eval --examples --strict`. Expected: exit 1.
- [ ] **Step 2: Document.** `@throws` and rejection target: `EvalClientError` (`status`, optional `code`), used by `createEvalClient` methods ("Rejects with {@link EvalClientError} …"). The 26 plain `Error` throws (JSONL and protocol parsing) and `RangeError` go in `@remarks`. Examples are needed for `createEvalClient`, `safeArtifactUrl`, `createEvalSSEParser`, `encodeEvalSSE`, `isEvalArtifact`, `isEvalEvent`, `isEvalTargetToolCall`, `initialEvalRunStreamState`, `reduceEvalRun`, `computeConcordance`, `computeRunMetrics`, `percentile`, `wilsonInterval95`, `compareRuns`, `parseEvalDatasetJsonl`, `serializeEvalDatasetJsonl`. `EvalClient` interface methods each need a member summary. Add `@packageDocumentation` to `src/eval/index.ts`. Model to follow:

````ts
/**
 * Creates an isomorphic Eval Client for an Eval Handler mounted at `baseUrl`.
 *
 * @param options - Base URL, `fetch` implementation, headers and credentials.
 * @returns An {@link EvalClient}; every method rejects with {@link EvalClientError} on non-2xx responses.
 * @example
 * ```ts
 * import { createEvalClient } from "@pelen/kit/eval";
 *
 * const client = createEvalClient({ baseUrl: "https://example.com/api/eval" });
 * const datasets = await client.listDatasets();
 * ```
 */
````

- [ ] **Step 3: Green.** The same command exits 0.
- [ ] **Step 4: Regression.** `npx vitest run tests/docs tests/boundaries.test.ts tests/eval && npm run lint`. Expected: pass.
- [ ] **Step 5: Commit.** `git add src/eval/*.ts && git commit -m "docs(eval): TSDoc for @pelen/kit/eval (#83)"`

### Task S7: `@pelen/kit/eval/server`

**Files:** Modify `src/eval/server/**`
**Depends on:** T1c · **Seat:** implementer · **Glossary:** Eval Engine, Eval Handler, Eval Ingestion Adapter, Eval Scorer, Hard Fail, Eval Target.

- [ ] **Step 1: Red run.** `npm run build && node scripts/doc-coverage.mjs --entry eval-server --examples --strict`. Expected: exit 1.
- [ ] **Step 2: Document.** `@throws` target: `EvalEngineError` (`code` ∈ `bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `payload_too_large`, `rate_limited`, `timeout`, `cancelled`, `internal`; 51 sites). Engine methods are async, so write "Rejects with {@link EvalEngineError} with `code` `"not_found"` when …". Examples are needed for `memoryEvalStore`, `fileEvalStore`, the `create*Target` functions, `createJsonlIngestionAdapter`, `createRecordMapperAdapter`, every `score*` function, `validateJsonSchema`, `createLlmJudgeScorer`, `createJudgePanelScorer`, `escapeUntrustedTag`, `createDefaultScorerRegistry`, `createEvalEngine`, `createEvalSSEHandler`, `createEvalHandler`, `createEvalCopilotAgent`, `createEvalCopilotTools`, `redactEvalSecrets`, `sanitizeEvalError`. Add `@packageDocumentation` to `src/eval/server/index.ts`. Model to follow:

````ts
/**
 * Creates an in-memory Eval Store, optionally seeded with datasets, cases, runs and reviews.
 *
 * @param seed - Records loaded before first use.
 * @returns An {@link EvalStore} for {@link createEvalEngine}.
 * @remarks Data is lost on restart; use {@link fileEvalStore} or your own `EvalStore` for persistence.
 * @example
 * ```ts
 * import { createEvalEngine, memoryEvalStore } from "@pelen/kit/eval/server";
 *
 * const engine = createEvalEngine({ store: memoryEvalStore() });
 * ```
 */
````

- [ ] **Step 3: Green.** The same command exits 0.
- [ ] **Step 4: Regression.** `npx vitest run tests/docs tests/boundaries.test.ts tests/eval && npm run lint`. Expected: pass.
- [ ] **Step 5: Commit.** `git add src/eval/server && git commit -m "docs(eval/server): TSDoc for @pelen/kit/eval/server (#83)"`

### Task S8: `@pelen/kit/rpc` and `@pelen/kit/rpc/server`

**Files:** Modify `src/rpc/**` (client and server)
**Depends on:** T1c · **Seat:** implementer · **Glossary:** RPC Router, RPC Fetch Handler, Optional Peer, Structured Output.

- [ ] **Step 1: Red run.** `npm run build && node scripts/doc-coverage.mjs --entry rpc --entry rpc-server --examples --strict`. Expected: exit 1. `inferRouterInputs`, `inferRouterOutputs` and `ClassValue` are external and exempt.
- [ ] **Step 2: Document.** No pelen error class is thrown here. `TRPCError`, `TypeError` and `RangeError` go in `@remarks` (e.g. "Fails the procedure with a tRPC `BAD_REQUEST` error"). Links to `ChatEngineError` and `EvalEngineError` are allowed in prose. The `*Schema` Zod consts get a one-sentence summary each and no members or examples. Examples are needed for `createPelenClient`, `trpcChatTransport`, `trpcAiSettingsClient`, `trpcSystemTelemetryClient`, `trpcEvalClient`, `zodStructuredSchema`, `createPelenTrpc`, `zodChatTool`, `createChatTrpcRouter`, `createAiSettingsTrpcRouter`, `createSystemTrpcRouter`, `createEvalTrpcRouter`, `createPelenRouter`, `createPelenFetchHandler`, `createHonoTrpcRoute`. Examples may import `zod` and `@trpc/*`. Add `@packageDocumentation` to both `index.ts` files. Model to follow:

````ts
/**
 * Creates a typed tRPC client for a pelen RPC Router, streaming `chat.send`, `system.stream` and
 * `eval.stream` over `httpBatchStreamLink`.
 *
 * @typeParam TRouter - Router type, usually {@link PelenRouter}.
 * @param options - Endpoint URL, headers, `fetch` and streaming predicate.
 * @returns A tRPC client typed by `TRouter`.
 * @remarks Requires the Optional Peers `@trpc/client` and `zod`.
 * @example
 * ```ts
 * import { createPelenClient } from "@pelen/kit/rpc";
 *
 * const client = createPelenClient({ url: "https://example.com/trpc" });
 * ```
 */
````

- [ ] **Step 3: Green.** The same command exits 0.
- [ ] **Step 4: Regression.** `npx vitest run tests/docs tests/boundaries.test.ts tests/rpc && npm run lint && npm run verify:package`. Expected: pass.
- [ ] **Step 5: Commit.** `git add src/rpc && git commit -m "docs(rpc): TSDoc for @pelen/kit/rpc and rpc/server (#83)"`

### Task S9: `@pelen/kit/ui` primitives, shell, theme, icons, code, sequence, data, media

**Files:** Modify `src/ui/{primitives,shell,theme,icons,code,sequence,data,media}/**`, `src/ui/cn.ts`, `src/ui/icons.tsx`, `src/ui/index.ts`
**Depends on:** T1c · **Seat:** implementer · **Glossary:** UI Primitive, App Shell, Shell Link, Theme Controller, Theme Switcher, Icon Catalog, Sequence Card, Syntax Token.

- [ ] **Step 1: Red run.** `npm run build && node scripts/doc-coverage.mjs --entry ui --decl-path dist/ui/primitives/ --decl-path dist/ui/shell/ --decl-path dist/ui/theme/ --decl-path dist/ui/icons/ --decl-path dist/ui/code/ --decl-path dist/ui/sequence/ --decl-path dist/ui/data/ --decl-path dist/ui/media/ --decl-path dist/ui/cn.d.ts --decl-path dist/ui/icons.d.ts --decl-path dist/ui/index.d.ts --examples --strict`. Expected: exit 1.
- [ ] **Step 2: Document.** There are no error classes. Every component (`Button`, `Card*`, `Dialog*`, `DropdownMenu*`, `AppShell`, `ThemeSwitcher`, `CodeBlock`, `DataTable`, `SequenceCard`, `AudioPlayer`, `ImageViewer`, `MediaCard`, `AssetGrid`, …) needs a TSX example. Callable consts (`buttonVariants`, `badgeVariants`) need `@param props`, `@returns` and an example. `cn`, `createTheme`, `createIcon` and `toast` need examples. Every `Icon*` const needs a summary only ("Geometric bot icon."). `*Props` members need summaries but no `@default` (existing `@default` tags stay). Add `@packageDocumentation` to `src/ui/index.ts` (it may mention `solid-js`). Model to follow:

````tsx
/**
 * Renders an accessible button with Pelen variants, sizes and an optional loading spinner.
 *
 * @example
 * ```tsx
 * import { Button } from "@pelen/kit/ui";
 *
 * const view = (
 *   <Button variant="outline" size="sm" loading={false} onClick={() => console.log("saved")}>
 *     Save
 *   </Button>
 * );
 * ```
 */
export function Button(props: ButtonProps): JSX.Element {
````

- [ ] **Step 3: Green.** The same command exits 0.
- [ ] **Step 4: Regression.** `npx vitest run tests/docs && npx vitest run --project ui && npm run lint`. Expected: pass.
- [ ] **Step 5: Commit.** `git add src/ui/primitives src/ui/shell src/ui/theme src/ui/icons src/ui/code src/ui/sequence src/ui/data src/ui/media src/ui/cn.ts src/ui/icons.tsx src/ui/index.ts && git commit -m "docs(ui): TSDoc for @pelen/kit/ui primitives, shell and media (#83)"`

### Task S10: `@pelen/kit/ui` chat, AI Settings, system

**Files:** Modify `src/ui/{chat,ai,system}/**`
**Depends on:** T1c · **Seat:** implementer · **Glossary:** Chat Sidebar, Chat Composer, Voice Recorder, Activity Indicator, AI Settings Client, Model Override, Quick Pick.

- [ ] **Step 1: Red run.** `npm run build && node scripts/doc-coverage.mjs --entry ui --decl-path dist/ui/chat/ --decl-path dist/ui/ai/ --decl-path dist/ui/system/ --examples --strict`. Expected: exit 1.
- [ ] **Step 2: Document.** There are no error classes. Examples are needed for `ChatComposer`, `ChatMessage`, `ChatThread`, `ChatSessionList`, `ChatPanel`, `ChatLauncher`, `ChatSidebar`, `ChatActivityIndicator`, `ToolCallPill`, `AttachmentStrip`, `Markdown`, `AiSettingsPanel`, `ModelPicker`, `ProviderStatusList`, `createAiSettings` and the chat controller factories, `SystemStatusStrip`, `HardwareCard`, `CpuCard`, `GpuCard`, `RamCard`, `DiskCard`. Use `declare const transport: ChatTransport;` (imported from `@pelen/kit/chat`) for host values. The `@internal` helpers in `create-ai-settings.ts` and `theme-switcher-context.ts` are not reachable from the Entry Point; leave them. Model to follow:

````tsx
/**
 * Renders the floating button that opens the chat surface and hides itself while it is open.
 *
 * @example
 * ```tsx
 * import { ChatLauncher } from "@pelen/kit/ui";
 * import { createSignal } from "solid-js";
 *
 * const [open, setOpen] = createSignal(false);
 * const view = <ChatLauncher open={open()} onOpen={() => setOpen(true)} />;
 * ```
 */
````

- [ ] **Step 3: Green.** The same command exits 0.
- [ ] **Step 4: Regression.** `npx vitest run tests/docs && npx vitest run --project ui && npm run lint`. Expected: pass.
- [ ] **Step 5: Commit.** `git add src/ui/chat src/ui/ai src/ui/system && git commit -m "docs(ui): TSDoc for @pelen/kit/ui chat, AI Settings and system (#83)"`

### Task S11: `@pelen/kit/ui` Eval Lab

**Files:** Modify `src/ui/eval/**`
**Depends on:** T1c · **Seat:** implementer · **Glossary:** Eval Lab, Eval Client, Eval Run, Human Review, Eval Baseline.

- [ ] **Step 1: Red run.** `npm run build && node scripts/doc-coverage.mjs --entry ui --decl-path dist/ui/eval/ --examples --strict`. Expected: exit 1.
- [ ] **Step 2: Document.** There are no error classes. Examples are needed for `EvalLab`, `createEvalLab` and every exported `Eval*` component or chart (`MetricCard`, `ProgressBar`, `BarChart`, `VideoPlayer`, `DiffView`, `CompareBar`, …, whichever live under `src/ui/eval/`). `pickDefaultDatasetId` (`@internal`, not re-exported) stays as is. `CreateEvalLabOptions` needs `@default` on every optional option member (`initialTab` already has `@default "overview"`; `initialDatasetId` → `@default undefined — selects the first dataset with at least one run.`). Model to follow:

````tsx
/**
 * Creates the reactive Eval Lab controller that loads datasets, runs and reviews through an Eval Client.
 *
 * @param options - Eval Client and initial tab, dataset and run selection.
 * @returns The controller consumed by {@link EvalLab}.
 * @example
 * ```tsx
 * import { createEvalClient } from "@pelen/kit/eval";
 * import { createEvalLab, EvalLab } from "@pelen/kit/ui";
 *
 * const lab = createEvalLab({ client: createEvalClient({ baseUrl: "https://example.com/api/eval" }) });
 * const view = <EvalLab controller={lab} />;
 * ```
 */
````

(Verify the `EvalLab` prop name against `EvalLabProps`; the gate compiles the example.)

- [ ] **Step 3: Green.** The same command exits 0.
- [ ] **Step 4: Regression.** `npx vitest run tests/docs && npx vitest run --project ui && npm run lint`. Expected: pass.
- [ ] **Step 5: Commit.** `git add src/ui/eval && git commit -m "docs(ui): TSDoc for @pelen/kit/ui Eval Lab (#83)"`

---

### Task T3: Finalization (sibling surfaces, strict gate, skills, AGENTS, README)

**Files:**
- Modify: `tests/docs/doc-coverage.test.ts`, `tests/docs/api-examples.test.ts`, `tests/skills/skills.test.ts`, `skills/{pelen,pelen-ai,pelen-chat,pelen-themes,pelen-ui,pelen-eval}/SKILL.md`, `src/skills/data.ts` (regenerated), `AGENTS.md`, `README.md`, any `src/**` with remaining violations (including sibling Entry Points), `GLOSSARY.md` (Entry Point list, if siblings did not update it)
- Delete: `scripts/doc-coverage-baseline/`

**Depends on:** T0, T1a–T1c, T2, S1–S11 all merged into the issue branch
**Seat:** tester (red: strict tests + skill facts), then implementer-deep
**Glossary terms / seams preserved:** all; "Entry Point" must list every `types` entry after the rebase.

- [ ] **Step 1 (implementer-deep, first): Rebase.** `git fetch origin && git rebase origin/main`. Resolve conflicts, preferring sibling content in `GLOSSARY.md`, `AGENTS.md`, `skills/`, `site/` and `package.json#exports`, and re-applying this branch's additions on top. Then run `npm run build && node scripts/doc-coverage.mjs --examples --strict | tail -n 40`. Expected: new Entry Points from #84, #86, #87 or #85 appear in the table automatically.

- [ ] **Step 2 (tester): Make the gate strict.** Replace the `describe("real @pelen/kit package", …)` block in `tests/docs/doc-coverage.test.ts`:

```ts
describe("real @pelen/kit package", () => {
  it("ships at 100%: no temporary baseline and zero doc violations", () => {
    expect(existsSync(resolve(repoRoot, "scripts/doc-coverage-baseline"))).toBe(false);
    const real = loadApiModel({ packageRoot: repoRoot });
    expect(checkDocCoverage(real).map(formatViolation)).toEqual([]);
  }, 20_000);
});
```

Replace the real-package test in `tests/docs/api-examples.test.ts`:

```ts
describe("Doc Examples of the real @pelen/kit package", () => {
  it("all compile against the published types", () => {
    const real = loadApiModel({ packageRoot: repoRoot });
    expect(compileExamples(collectExamples(real), { packageRoot: repoRoot }).map(formatViolation)).toEqual([]);
  }, 60_000);
});
```

Remove the now-unused `readBaseline` and `violationId` imports from `api-examples.test.ts`. In `tests/skills/skills.test.ts` `requiredFacts`, add these facts:

| Skill | Facts to add |
| --- | --- |
| `pelen` | `"https://pelen.dev/docs/api/index.md"` |
| `pelen-themes` | `"https://pelen.dev/docs/api/themes.md"` |
| `pelen-ai` | `"https://pelen.dev/docs/api/ai.md"` |
| `pelen-chat` | `"https://pelen.dev/docs/api/chat.md"`, `"https://pelen.dev/docs/api/chat-server.md"` |
| `pelen-ui` | `"https://pelen.dev/docs/api/ui.md"` |
| `pelen-eval` | `"https://pelen.dev/docs/api/eval.md"`, `"https://pelen.dev/docs/api/eval-server.md"` |

Run: `npx vitest run tests/docs tests/skills`
Expected: FAIL. The baseline directory still exists, the strict lists are non-empty if Step 1 found sibling violations, and the skills are missing the API URLs.

- [ ] **Step 3 (implementer-deep): Document the remaining surface.** Document every violation from `npm run build && node scripts/doc-coverage.mjs --examples --strict`, following `docs/tsdoc-style.md`. This includes sibling Entry Points (each gets `@packageDocumentation`) and cross-directory leftovers from slices. Then `git rm -r scripts/doc-coverage-baseline`. Re-run until it prints `doc-coverage: 0 violation(s)`.

- [ ] **Step 4 (implementer-deep): Skills.** In each `skills/<name>/SKILL.md`, add one line under the first reference or intro section (each skill stays ≤ 12,000 bytes):
   - `pelen`: ``- API reference (generated from the published types, every export with examples): `https://pelen.dev/docs/api/index.md` (one page per Entry Point at `https://pelen.dev/docs/api/<entry>.md`, e.g. `chat-server`). Editor hovers carry the same TSDoc.``
   - `pelen-ai`: ``API reference: `https://pelen.dev/docs/api/ai.md`.``
   - `pelen-chat`: ``API reference: `https://pelen.dev/docs/api/chat.md` and `https://pelen.dev/docs/api/chat-server.md`.``
   - `pelen-themes`: ``API reference: `https://pelen.dev/docs/api/themes.md`.``
   - `pelen-ui`: ``API reference: `https://pelen.dev/docs/api/ui.md`.``
   - `pelen-eval`: ``API reference: `https://pelen.dev/docs/api/eval.md` and `https://pelen.dev/docs/api/eval-server.md`.``

   Then run `npm run skills:write` to regenerate `src/skills/data.ts` (`build-skills.mjs --check` runs in `npm run build`).

- [ ] **Step 5 (implementer-deep): AGENTS.md and README.md.**
   - In `AGENTS.md` "Key Commands", after `npm run build`, add ``- `npm run docs:coverage` — Doc Coverage Gate over the built `.d.ts` (TSDoc rules + Doc Example compilation; run `npm run build` first; `-- --entry <slug>` to scope)``.
   - Under "Core Architectural Rules", add rule 7: ``**Document every public export.** TSDoc follows `docs/tsdoc-style.md` and is enforced by the Doc Coverage Gate (`npm run docs:coverage`, `tests/docs/`). The API Reference (`/api/<entry>`, `/docs/api/<entry>.md`, `llms-full.txt`) is generated from the built declarations at `site:build`; never hand-edit it.``
   - In `README.md` line 9, insert `[API reference](https://pelen.dev/api) · ` after `[Components](…) · `.
   - In the README development command block, add `npm run docs:coverage  # TSDoc gate over dist/*.d.ts (after npm run build)`.
   - In `GLOSSARY.md` "Entry Point", make sure every `package.json#exports` `types` specifier is listed.

- [ ] **Step 6: Full verification**

Run: `npm run typecheck && npm run lint && npm run test && npm run verify:package && npm run site:build && npm run docs:coverage && test ! -d scripts/doc-coverage-baseline && ls site/dist/api.html site/dist/docs/api/index.md`
Expected:
- every command exits 0
- `npm run test` reports all projects passing, including `tests/docs/*` with strict assertions
- `docs:coverage` prints `100.0%` for every Entry Point and `doc-coverage: 0 violation(s)`
- the final `ls` lists both files

Follow `verify`'s runtime cleanup contract (no servers are started by these commands).

- [ ] **Step 7: Commit**

```bash
git add -A src skills tests/docs tests/skills AGENTS.md README.md GLOSSARY.md
git commit -m "docs: finalize TSDoc coverage at 100%, strict gate, skills and AGENTS (#83)"
```

---

## Execution order and parallelism

| Wave | Tasks | Notes |
| --- | --- | --- |
| 1 | T0, T1a | Independent |
| 2 | T1b → T1c (sequential); T2 starts once T1a lands | T2 touches no `src/**` |
| 3 | S1–S11 in parallel isolated worktrees, after T1c | Each slice owns disjoint `src/**` paths; none touches the baseline |
| 4 | T3 | After every wave-2 and wave-3 task has merged, and after sibling issues #84–#87 have landed on `main` |

**Risk tier:** T3. The council reviews the final branch after T3. The slices are doc-only, and their correctness is machine-checked by the strict gate plus example compilation.
