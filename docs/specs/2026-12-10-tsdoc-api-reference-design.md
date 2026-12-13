# Design: TSDoc for the entire public API, Doc Coverage Gate, and generated API Reference (#83)

auto-approve: true "The user has pre-approved all designs, specs and plans for this issue" (DX PROTOCOL, coordinator brief for #83)

Risk tier: T3. Lands last in the five-issue DX initiative (#83-#87).

## Problem

About half of the public surface of `@pelen/kit` ships with no documentation in the emitted `.d.ts`, so editor hovers are empty for the functions people call first. Measured with the TS checker over `dist/*.d.ts` at `170fbf8`: ~866 unique public exports, ~346 callable exports, ~2,068 own members of exported interfaces/classes (~1,300 undocumented, nearly all outside `ui`), and exactly one `@example`. The API reference on pelen.dev is hand-written Markdown that can drift from the code.

## Goal

Every public export of every Entry Point (including Entry Points added later by sibling issues) carries TSDoc that meets a written standard, enforced by a CI gate over the **built** `.d.ts`. Every `@example` type-checks against the published types. pelen.dev and `llms-full.txt` carry an API Reference generated from the same declarations at `site:build`, so it cannot drift.

## Approaches considered

| # | Approach | Verdict |
|---|---|---|
| A | `@microsoft/api-extractor` + `api-documenter` | Rejected: one config per Entry Point, rejects our `@default` (wants `@defaultValue`, 127 existing uses), weak Markdown, no example checking, heavy dependency. |
| B | TypeDoc (+ markdown plugin) with `validation.notDocumented` | Rejected: lags TS releases (we are on TS 6), its JSON/anchor model fights our site and `llms` pipeline, no example compilation, cannot express our exemptions. |
| C | **In-house API Model over the built `.d.ts` using the repo's own `typescript`** | **Chosen.** No new dependencies; one model feeds the gate, the example checker and the renderer; exact rules and anchors; extends TS-checker code the repo already has (`extractApi`, the skills snippet checker). Cost: ~1.5k lines of tooling we own. |

Site rendering: render the **generated Markdown** through the existing `DocPage`/`DocProse` components (chosen) rather than dedicated Solid components fed from JSON, so the site page, copy-as-Markdown, `/docs/api/<slug>.md` and `llms-full.txt` are one artifact and cannot diverge.

## Architecture

All tooling modules are `// @ts-check` `.mjs` with a sibling `.d.mts`, matching `scripts/lib/site-docs.mjs`.

```
package.json#exports ──► api-model.mjs ──► ApiModel (JSON-serializable)
                                         ├─► doc-rules.mjs       → Violation[]  ─┐
                                         ├─► check-examples.mjs  → Violation[]  ─┼─► scripts/doc-coverage.mjs (CLI, npm run docs:coverage)
                                         │                                         └─► tests/docs/*.test.ts (npm test, CI)
                                         └─► api-reference.mjs   → Markdown pages ──► extract-api.mjs (site:build)
                                                                                     ├─► site/generated/docs/api/<slug>.md (+ index.md)
                                                                                     ├─► site/generated/api-reference.json
                                                                                     └─► llms.txt / llms-full.txt (site-docs.mjs, optional input)
```

### `scripts/lib/api-model.mjs`

- `typesEntries(pkgJson, packageRoot): EntryDescriptor[]`: one descriptor `{ key, specifier, slug, typesFile }` per `exports` entry that has a `types` condition, in `exports` order. Slug: strip `./`, replace `/` with `-`; the `.` entry is `kit`. CSS-only and `./package.json` entries are skipped. **Data-driven:** new Entry Points from #84/#86/#87 are picked up without code changes.
- `loadApiModel({ packageRoot, entries? }): ApiModel`: one `ts.Program` over every `typesFile` (`skipLibCheck`, NodeNext, `jsx: preserve`, `jsxImportSource: solid-js`, strict).
- `exportAnchor(name): string`: `name.toLowerCase()` (matches `slugify` of a `` ### `Name` `` heading).

Model (full types live in `api-model.d.mts`):

```ts
interface ApiModel { packageName: string; version: string; entries: ApiEntry[]; symbols: Record<string, ApiSymbol> }
interface ApiEntry { key: string; specifier: string; slug: string; summary?: string; aliasOf?: string;
  exports: { name: string; symbolId: string; canonical: boolean }[] }
interface ApiSymbol { id: string /* `${homeSlug}#${name}` */; name: string; home: string; anchor: string;
  kind: "function" | "component" | "icon" | "class" | "interface" | "type" | "const" | "enum" | "namespace";
  isError: boolean; callable: boolean; signatures: string[]; typeParams: { name: string; doc?: string }[];
  params: { name: string; type: string; optional: boolean; doc?: string }[];
  returns?: { type: string; doc?: string }; members: ApiMember[]; doc: ApiDoc;
  location: { dts: string; line: number; src?: string; srcLine?: number } }
interface ApiDoc { summary: string; body?: string; remarks?: string; default?: string; deprecated?: string;
  experimental: boolean; internal: boolean;
  examples: { title?: string; blocks: { lang: string; code: string; line: number }[] }[];
  throws: { target?: string; text: string }[]; see: string[]; paramDocs: Record<string, string>;
  links: { text: string; target?: string; external: boolean }[]; tags: string[]; returnsDoc?: string }
interface ApiMember { path: string /* "retry.maxAttempts" */;
  kind: "property" | "method" | "constructor" | "call" | "index" | "enumMember";
  type: string; optional: boolean; readonly: boolean; discriminant: boolean; doc: ApiDoc }
```

Key behaviors:

- **Doc text** is Markdown. `{@link X}` / `{@link X | text}` resolve at model time to `[text](/api/<home>#<anchor>)` (member links `X.y` resolve to the owner's anchor); unresolved links stay plain text and are recorded with no `target`.
- **`@example` text is sliced raw** from the comment's source range (TS JSDoc text may reflow whitespace). Fenced blocks are parsed out of it; text before the first fence is the title.
- **Source location** decodes the emitted `.d.ts.map` (tiny in-repo VLQ decoder, no dependency) so violations point at `src/...:line`.
- **Signatures** are printed from the shipped declaration with comments removed. Consts print `const X: <declared type text>`, capped at 40 lines with `// … truncated` (keeps Zod schemas readable).

**Canonical Home (dedup).** Aliases resolve to their target `ts.Symbol`, which is the identity. Home is the exporting Entry Point whose `dist` directory is the longest prefix of the declaration file (`dist/ai/**` → `ai`, `dist/chat/server/**` → `chat-server`); fallback is the first exporting entry in `exports` order. Non-home exports are listed under "Re-exports" linking to the home. An entry whose exports are all non-canonical with one shared home gets `aliasOf` (today `.` is an alias of `./ai`): it gets no own page and the index links it to its target. If #84 changes `.`, it automatically gets an `/api/kit` page.

**Kinds.** Callable = function declaration, or const whose type has call signatures. Component = callable, PascalCase, every signature returns `JSX.Element`. Icon = component const named `/^Icon[A-Z]/` typed `Component<IconProps>`. Error class = class extending `Error` transitively. Classes are not callable.

**Members.** Interfaces: own members declared in `dist` (properties, methods, call/construct/index signatures); inherited lib/`node_modules` members dropped by location. Classes: public members plus the constructor (its parameters need `@param`); `Error` lib members and private members excluded. Type aliases: walk a `TypeLiteral` RHS and recurse into union/intersection arms that are `TypeLiteral`s; each arm's members count as alias members. A **discriminant** (literal-typed property present in every arm) is exempt. Nested inline object types recurse with dotted paths. Enums: every enum member. **Consts never have members** (keeps Zod `ZodObject<{…}>` shapes and lookup records out).

### `scripts/lib/doc-rules.mjs`

`checkDocCoverage(model, { entries?, declPath? }): Violation[]` (pure). `Violation = { rule, specifier, symbol, member?, message, location }`. Rules, all errors, 100% target:

| Rule | Requirement |
|---|---|
| `entry-summary` | Every non-alias Entry Point has an `@packageDocumentation` comment at the top of `src/<entry>/index.ts` (T1 spikes that it survives to `dist`; fallback: a summary map in `scripts/lib/entry-summaries.json`). |
| `summary` | Every canonical export has a summary sentence ending with `.`, `!` or `?` (a code span or link may end it before the period). |
| `member-summary` | Every member (above) has a summary; discriminants exempt. |
| `example-required` | Functions, callable consts, components and non-error classes with a public constructor have ≥1 `@example` with a fenced `ts`/`tsx` block. Icons (instances of the `createIcon` factory, documented via `createIcon`'s example and the Icon Catalog) and error classes are exempt. |
| `param` / `param-unknown` | Every parameter of every overload has `@param`; stale `@param` names fail. Binding-pattern params match by position. Components exempt (the Props interface documents them). |
| `returns` / `returns-void` | `@returns` required unless the return type is `void`, `Promise<void>`, `never`, or a component's `JSX.Element`; `@returns` on `void` fails. |
| `throws-format` | `@throws` starts with `{@link X}` where X resolves to an error class. |
| `default-required` | Optional, non-function members of interfaces/aliases named `*Options`, `*Config`, `*Init`, `*Settings` have `@default`. When there is no default value, write `@default undefined` followed by prose. `*Props` exempt. |
| `unknown-tag` | Only the vocabulary below. |
| `unresolved-link` / `link-private` | `{@link}` targets resolve to a public symbol (URLs allowed). |
| `internal-export` | `@internal` on anything reachable from an Entry Point fails. |
| `deprecated-reason` | `@deprecated` has text naming the replacement. |
| `example-fence`, `example-import`, `example-compiles` | Owned by `check-examples`. |

Overloads: the summary may come from any overload (first documented wins); all signatures render. Re-exports take JSDoc from the target.

### `scripts/lib/check-examples.mjs`

- `collectExamples(model, filter?): ExampleUnit[]` and `compileExamples(units, { packageRoot }): Violation[]`, plus a generic `compileVirtualModules(files, { packageRoot })` that #85 may reuse (if #85 lands a shared checker first, `compileExamples` wraps it instead).
- **One program for all examples.** Each fenced block becomes a virtual module `<root>/__api_examples__/<slug>/<Export>.<n>.<ts|tsx>` with `export {}` appended. `paths` map `@pelen/kit` and `@pelen/kit/*` to the `typesEntries` files (same approach as `tests/skills/skills.test.ts`).
- Options: `module: ESNext`, `moduleResolution: Bundler`, `target: ES2023` (top-level `await` allowed), `lib: ES2023 + DOM`, `types: ["node"]`, `jsx: preserve` + `jsxImportSource: solid-js`, strict flags from `tsconfig.json`.
- Imports limited to `@pelen/kit*`, `solid-js*`, `zod`, `@trpc/*`, `node:*`; others fail `example-import`. Host values are scaffolded visibly with `declare const store: ChatSessionStore;`.
- Error format (shared by all violations):
  `@pelen/kit/chat#reduceChat example 1:3 TS2345: <message> (dist/chat/reducer.d.ts:42 → src/chat/reducer.ts:88)`

### `scripts/doc-coverage.mjs` (CLI) and wiring

- Flags: `--entry <key|slug>` (repeatable), `--decl-path <dist subdir>`, `--examples`, `--json`, `--strict` (ignore baseline), `--update-baseline`. Exits 1 on violations; prints a per-Entry-Point coverage table.
- `npm run docs:coverage` = `node scripts/doc-coverage.mjs --examples` (after `npm run build`).
- `tests/docs/doc-coverage.test.ts` and `tests/docs/api-examples.test.ts` run in the existing `node` Vitest project, so `npm test` and CI's `test:coverage` step enforce them. No new CI job.
- **Temporary baseline** `scripts/doc-coverage-baseline/<slug>.json` (sorted violation ids) exists only on the branch while slices land: tests fail only on violations not in the baseline. Finalization deletes it and the test asserts the directory is absent, so `main` ships at 100%.
- Perf budget: model load ≤ 3 s; coverage test ≤ 10 s; examples test (~350 units, one program) ≤ 30 s (timeout 60 s); extra `extract-api` time ≤ 10 s.

### `scripts/lib/api-reference.mjs` and site integration

- `apiReferencePages(model): ApiReferencePage[]` (`{ slug, specifier, title, summary, markdown, aliasOf? }`), `renderApiReferenceMarkdown(model, slug)`, `renderApiIndexMarkdown(model)`.
- Page format: `` # `@pelen/kit/chat` API reference ``, a "Generated from the published type declarations of @pelen/kit vX.Y.Z. Do not edit." line, the entry summary, a Contents list, H2 kind groups in order Functions, Components, Classes, Constants, Interfaces, Types, Enums, Icons (one table), Re-exports. Each export is an H3 `` ### `name` `` with its signature fence, then bold-labelled **Parameters**, **Returns**, **Throws**, **Members** (with defaults), **Remarks**, **Example**, **See also**. Labels are bold text, not headings, so the only anchors are exports; the renderer asserts unique anchors per page (case-insensitive). Cross-links are absolute `/api/<slug>#<anchor>`.
- `extract-api.mjs` additionally writes `site/generated/api-reference.json` (page index), `site/generated/docs/api/<slug>.md` and `site/generated/docs/api/index.md`; it fails if a `typesFile` is missing.
- `site-docs.mjs` (small, composable): `buildLlmsTxt` and `buildLlmsFull` gain an optional `apiReference?: ApiReferencePage[]`. `llms.txt` gets an `## API reference` section; `llms-full.txt` order is docs, components, API reference (exports order, alias entries skipped), skills. New `apiRoutes(pages)` returns `/api` plus `/api/<slug>` for non-alias pages; `siteRoutes` is unchanged.
- `site-postbuild.mjs` copies `generated/docs/**` recursively and passes `[...siteRoutes(c), ...apiRoutes(pages)]` to `writeRouteHtmlFiles` and the sitemap (flat `api.html`, `api/<slug>.html`).
- SPA: `site/src/registry/api.ts` (eager, empty-safe glob of `api-reference.json`; lazy `?raw` glob of `generated/docs/api/*.md`, one chunk per page), `routes/api-index.tsx` and `routes/api-page.tsx` using `DocPage` with `docPath="docs/api/<slug>.md"` (copy-as-Markdown), scroll to `location.hash` after render; `app.tsx` routes, an "API reference" nav section and `KNOWN_PATHS`; hand-written guide pages get an "API reference →" link; `resolveDocHref` accepts `/route#hash`.

## TSDoc standard (`docs/tsdoc-style.md`) and ADR-0014

`docs/tsdoc-style.md` sets the bar; ADR-0014 "Built-declaration API Model as the single source for doc coverage, example checking and the generated API Reference" records approach C. Standard contents:

1. Source of truth is the shipped `.d.ts`; run `npm run docs:coverage [-- --entry <slug>]`.
2. Anatomy: one-sentence summary ending in `.`; functions start with a verb ("Creates…"), types with a noun phrase ("Options for {@link createRouter}."); never restate the name. Blank line, body, then block tags in order `@typeParam`, `@param`, `@returns`, `@throws`, `@default`, `@remarks`, `@example`, `@see`, `@experimental`/`@deprecated`.
3. Vocabulary: `@param`, `@typeParam`, `@returns`, `@throws`, `@default`, `@remarks`, `@example`, `@see`, `@deprecated`, `@experimental`, `@packageDocumentation`, inline `{@link}`; `@internal` only on non-exported code. Rejected: `@return` → `@returns`, `@defaultValue` → `@default`, `@beta`/`@alpha` → `@experimental`, `@since`, `@privateRemarks`.
4. `@param name - Description.` Options objects are documented on their `*Options` interface, never `@param options.x`.
5. `@returns` describes the value; promises "Resolves to …"; streams say what is yielded.
6. `@throws {@link PelenError} with \`code\` \`"routes_exhausted"\` when every Route fails.` Link the most specific class (`ModelNotAllowedError`), including non-`PelenError` classes (`ChatEngineError` + its `ChatEngineErrorCode` value). Async: "Rejects with {@link …}". Only deliberate errors, not misuse `TypeError`s.
7. `@default <TS expression>` (`@default 3`, `@default "pelen-chat-width"`); computed or absent defaults in prose (`@default undefined — streaming is disabled.`).
8. `@example`: optional title line, then a ` ```ts `/` ```tsx ` fence; self-contained with public imports only; `declare const` for host values; keys from `process.env.*`; `https://example.com` URLs; top-level `await` OK; aim for ≤ 25 lines; components in Solid TSX; never write `*/` and no line starts with `@`. Type-checked, not executed.
9. `@remarks` for runtime caveats: server-only/Node APIs, isomorphic guarantees, required optional peers, SSE/streaming semantics, quota and Cooldown behavior.
10. `@see {@link X}` one per tag; URLs allowed.
11. `@deprecated` names the replacement; `@experimental` marks unstable APIs.
12. Members: every field has a summary; optional option fields have `@default`; callbacks state when they are called; discriminants need no doc.
13. Entry Point intro: `@packageDocumentation` block at the top of `src/<entry>/index.ts`.
14. Use GLOSSARY.md terms with consistent capitalization.

## Data flow and error handling

`npm run build` → `dist/**/*.d.ts` (+ maps) → `loadApiModel` → rules/examples → violations printed in the shared format, exit 1. `site:build` runs `extract-api.mjs` (needs `dist`) → generated Markdown → Vite + postbuild. Missing `dist` or `typesFile`: clear error and exit 1 (same as today). Example compile diagnostics are mapped back to the doc comment's source line.

## Testing

- `tests/docs/api-model.test.ts` on a fixture package `tests/fixtures/api-model/` (own `package.json#exports`, hand-written `.d.ts`): kinds, Canonical Home + alias entry, overloads, renamed re-exports, union arms + discriminants, nested members, Zod-like consts without members, icons, error classes, `{@link}` resolution, raw `@example` slicing.
- `tests/docs/doc-coverage.test.ts`: each rule fires on a failing fixture case and is quiet on a passing one; the real package passes (with the temporary baseline until finalization, then strictly).
- `tests/docs/api-examples.test.ts`: a failing fixture example yields the exact error format; the real package's examples all compile.
- `tests/site/api-reference.test.ts`: rendered sections, unique anchors, cross-links, `llms.txt`/`llms-full.txt` contain every non-alias entry, `apiRoutes` covers every `types` entry, `resolveDocHref` hash case; extend `dogfood-and-build.test.ts` for `dist/docs/api/*.md` and `api/*.html`.

## Implementation decomposition

T0 standard + ADR + glossary; T1 tooling (model, rules, examples, CLI, baseline, tests); then in parallel worktrees: documentation slices per Entry Point (`src/<dir>/**` only) and T2 renderer + site; then T3 finalization (rebase on siblings, document their new surface, delete the baseline, update `skills/`, AGENTS.md, README, full verification).

## Assumptions

- Examples are type-checked, never executed.
- The 100% target applies at merge; the baseline exists only on the branch.
- `eslint-plugin-jsdoc` is not added: the gate is the single rule set (avoids two diverging rule engines).
- The existing UI props `extractApi` stays; re-basing it on the API Model is a follow-up.
- Signatures that reference unexported types (`import("./x").Foo`) render as-is; improving that is a follow-up.
- Sibling Entry Points (#84 `server`, #86 `testing`, #87, #85) arrive before #83 lands and are documented in finalization; the gate covers them automatically.

## Glossary additions

API Model, Canonical Home, Doc Coverage Gate, Doc Example, API Reference.
