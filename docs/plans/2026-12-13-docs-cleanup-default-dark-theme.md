# Docs Cleanup, Matte Black Default Dark Theme, and Site Redeploy Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Matte Black the default dark Theme, unify documentation page titles, improve documentation and API reference accuracy, and verify the resulting pelen.dev deployment.

**Auto-approved:** auto-approve: true

**Architecture:** Keep the default dark Theme ID internal to the themes module and derive the UI System swatch through the public theme resolver. Share a dependency-free route-title module between SolidJS and the Node postbuild process. Preserve the existing package boundaries, generated artifact ownership, documentation coverage gates, and automatic Cloudflare Pages deployment.

**Tech Stack:** TypeScript, SolidJS, Vitest, jsdom, Vite, Node.js ESM, Markdown, TSDoc, TypeScript compiler API, Cloudflare Pages.

---

**Approved spec:** `docs/specs/2026-12-13-docs-cleanup-default-dark-theme-design.md`

**Risk tier:** T2

**Execution constraints:**

- Work on the active feature branch. Check `git branch --show-current` before making changes.
- Use a fresh `tester` for each changed test set. The tester writes tests, verifies the intended failure, and leaves changes uncommitted. A fresh `implementer` owns the corresponding production changes, green verification, and commit.
- Run `npm run build` before the first targeted test run to establish the built declarations and UI test dependencies. Rebuild after changes affecting built imports.
- Preserve the 18 Theme IDs, three Theme Groups, 18 package Entry Points, published API, existing storage compatibility, and optional peer boundaries.
- Keep generated CSS and embedded skills synchronized using their generators. Leave generated API reference pages to the site build.
- Do not change the package version, publish a package, create a release tag, or change deployment configuration.
- Run the tasks in order. Tasks 1 and 2 share the site theme regression suite. Tasks 3 and 7 share site documentation tests.

## File structure and responsibilities

| Area | Responsibility |
|---|---|
| `src/themes/` | Internal default, Theme Preference normalization, Resolved Theme, Pre-paint Script, CSS generation |
| `src/ui/theme/` | System swatches and public usage examples |
| `site/src/lib/site-theme.ts`, `site/src/docs/theme-strip.tsx` | Explicit site default and featured previews |
| `site/src/lib/route-titles.mjs`, `site/src/lib/route-titles.d.mts` | Shared route labels and title resolution |
| `site/src/app.tsx`, `scripts/lib/site-docs.mjs`, `scripts/site-postbuild.mjs` | SPA and generated HTML metadata |
| `scripts/lib/api-reference.mjs`, `docs/tsdoc-style.md` | API reference formatting and public error documentation |
| `GLOSSARY.md`, `skills/`, `src/skills/data.ts` | Canonical terminology, agent guidance, generated skill bundle |
| `README.md`, `site/content/`, `site/src/routes/` | Public documentation, page headings, examples, route copy |
| `tests/themes/`, `tests/ui/`, `tests/site/`, `tests/docs/` | Behavioral, rendering, metadata, compilation, and documentation regressions |

### Task 1: Resolve dark System preferences to Matte Black

**Type:** Behavioral TDD.

**Files:**
- Modify: `src/themes/palettes.ts`
- Modify: `src/themes/runtime.ts`
- Modify: `src/themes/inline-script.ts`
- Modify: `src/themes/css.ts`
- Regenerate: `src/themes/themes.css`
- Modify: `src/ui/theme/theme-switcher.tsx`
- Modify: `src/ui/theme/create-theme.ts`
- Test: `tests/themes/runtime.dom.test.ts`
- Test: `tests/themes/inline-script.dom.test.ts`
- Test: `tests/themes/css.test.ts`
- Test: `tests/ui/theme-switcher.test.tsx`
- Test: `tests/ui/site-theme.test.tsx` (stored System preference only)

**Preserve:** Theme, Theme ID, Theme Group, Theme Preference, Resolved Theme, Pre-paint Script, Semantic Tokens, Chart Tokens, Syntax Tokens. Keep the public themes barrel unchanged.

- [ ] **Step 1: Write runtime and pre-paint regression tests**

Update dark-System and legacy-dark expectations in the runtime and inline-script suites. Add direct assertions independent of the production resolver.

```ts
expect(normalizeThemeValue("dark")).toBe("matte-black");
expect(normalizeThemeValue("light")).toBe("light");
expect(resolveTheme("system", true)).toBe("matte-black");
expect(resolveTheme("system", false)).toBe("light");
expect(resolveTheme("tokyo-night", true)).toBe("tokyo-night");
expect(resolveTheme("obsidian", false)).toBe("obsidian");
```

Exercise an OS light-to-dark transition under System preference. Confirm the stored preference remains `"system"` and the resolved DOM Theme becomes `"matte-black"`. Keep the existing listener cleanup, cross-tab synchronization, legacy-key priority, invalid storage, and explicit-theme cases.

Retain both existing strict script-size assertions.

```ts
expect(THEME_INLINE_SCRIPT.length).toBeLessThan(800);
expect(new TextEncoder().encode(THEME_INLINE_SCRIPT).length).toBeLessThan(800);
```

In `tests/ui/site-theme.test.tsx`, update the existing stored-System/dark-OS row to `"matte-black"`. Leave the fresh-site default assertions for Task 2.

- [ ] **Step 2: Write CSS and System swatch regression tests**

In `tests/themes/css.test.ts`, extract the media fallback declaration block.

```ts
const fallback = renderThemesCss().match(
  /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme\]\)\s*\{([^}]*)\}/s,
)?.[1];

expect(fallback).toContain("--background: #121212;");
expect(fallback).toContain("--primary: #e68e0d;");
expect(fallback).toContain("--ring: #e68e0d;");
```

Update the semantic-token fallback fixture to use `"matte-black"`. Continue checking the explicit Tokyo Night block against its own palette.

In the existing `ThemeSwitcher` radiogroup test, import `PALETTES` from the existing themes barrel and check the System option’s three swatches.

```ts
const system = screen.getByRole("radio", { name: "System" });
const swatches = system.querySelectorAll("span");
const expected = [
  PALETTES["matte-black"].colors.background,
  PALETTES.light.colors.background,
  PALETTES["matte-black"].colors.primary,
];

expect(swatches).toHaveLength(3);
expected.forEach((color, index) => {
  expect(swatches[index]).toHaveStyle({
    backgroundColor: normalizedColor(color),
  });
});
```

- [ ] **Step 3: Verify red**

```bash
npx vitest run tests/themes/runtime.dom.test.ts tests/themes/inline-script.dom.test.ts tests/themes/css.test.ts tests/ui/theme-switcher.test.tsx tests/ui/site-theme.test.tsx
```

Expected failures identify the existing Tokyo Night dark resolution, CSS fallback, and System swatch. Leave tests uncommitted.

- [ ] **Step 4: Introduce the shared internal default**

In `src/themes/palettes.ts`, alongside the Theme ID definitions, add:

```ts
export const DEFAULT_DARK_THEME_ID: ThemeId = "matte-black";
```

Import this constant directly from `./palettes.js` in `runtime.ts`, `inline-script.ts`, and `css.ts`. Do not re-export it from `src/themes/index.ts`.

Use the constant in `normalizeThemeValue` for `"dark"` and in `resolveTheme` for System on a dark OS. Keep `"light"`, all explicit IDs, and the library’s `"system"` default unchanged.

Update affected TSDoc, including the `createTheme` usage example.

- [ ] **Step 5: Update the Pre-paint Script, CSS fallback, and swatches**

In `themeInlineScript`, serialize the default through the existing safe JSON helper.

```ts
const dark = safeJson(DEFAULT_DARK_THEME_ID);
```

Interpolate `${dark}` into the minified script’s legacy-dark assignment and dark branch of the System ternary. Preserve option escaping, storage precedence, read-only pre-paint behavior, and error handling.

In `renderThemesCss`, use:

```ts
...renderPaletteDeclarations(PALETTES[DEFAULT_DARK_THEME_ID], "    "),
```

In `theme-switcher.tsx`, add `resolveTheme` to the existing `../../themes/index.js` import and define:

```ts
const systemDark = PALETTES[resolveTheme("system", true)];
```

Use `systemDark.colors.background`, `PALETTES.light.colors.background`, and `systemDark.colors.primary` for the System swatches.

- [ ] **Step 6: Regenerate and verify green**

```bash
node scripts/build-themes.mjs --write
npm run build
npx vitest run tests/themes/runtime.dom.test.ts tests/themes/inline-script.dom.test.ts tests/themes/css.test.ts tests/ui/theme-switcher.test.tsx tests/ui/site-theme.test.tsx
git diff --check
```

Expected result is green across all targeted tests. Inspect the generated CSS diff to confirm the dark media fallback changed and all explicit theme definitions remain intact.

- [ ] **Step 7: Commit**

Stage only the files listed for this task.

```bash
git commit -m "feat(themes): use Matte Black for dark system preferences"
```

### Task 2: Set the site default and featured Theme previews

**Type:** Behavioral TDD with demo documentation correction for #27.

**Files:**
- Modify: `site/src/lib/site-theme.ts`
- Modify: `site/src/docs/theme-strip.tsx`
- Modify: `demo/server/tools.ts`
- Test: `tests/ui/site-theme.test.tsx`
- Test: `tests/ui/theme-strip-toast.test.tsx`

**Preserve:** Theme Preference, Resolved Theme, Pre-paint Script, Theme Group. Site and demo imports must retain public package specifiers.

- [ ] **Step 1: Write fresh-site and stored-preference tests**

Change the fresh-site and real-entry expectations from Obsidian to Matte Black. Extend the existing pre-paint/runtime parity table.

| Stored value | Dark OS | Expected Theme |
|---|---|---|
| Missing | false | `matte-black` |
| Missing | true | `matte-black` |
| Invalid | false | `matte-black` |
| `system` | false | `light` |
| `system` | true | `matte-black` |
| `dark` | false | `matte-black` |
| `tokyo-night` | false | `tokyo-night` |
| `obsidian` | true | `obsidian` |
| `rose-pine` | true | `rose-pine` |

Use the existing `expectedAppearance`, `resetRoot`, and `appliedTheme` helpers to verify `data-theme`, dark class, and color scheme for both initialization paths.

- [ ] **Step 2: Write featured-strip and toast regressions**

Update the existing preview button, toast title, and `data-theme` assertions for the first tile to `"matte-black"`.

Within the existing `SavePreview` test, verify exact rendering order.

```ts
expect(
  screen.getAllByRole("button", { name: /^Save / })
    .map((button) => button.textContent)
    .filter((label) => label !== "Save global"),
).toEqual(["Save matte-black", "Save rose-pine", "Save light"]);
```

Preserve coverage for concurrent toasts, global unscoped toasts, observer cleanup, dismissal, and unrelated explicit theme fixtures.

- [ ] **Step 3: Verify red**

```bash
npx vitest run tests/ui/site-theme.test.tsx tests/ui/theme-strip-toast.test.tsx
```

Expected failures identify the current fresh-site Obsidian default and Tokyo Night preview.

- [ ] **Step 4: Update site options and demo copy**

Set the shared site options to:

```ts
export const SITE_THEME_OPTIONS = {
  defaultPreference: "matte-black",
} as const;
```

Set the featured preview IDs in the existing declaration to:

```ts
["matte-black", "rose-pine", "light"]
```

Retain existing type constraints and the site’s shared options path through Vite pre-paint injection and `initTheme`.

Replace the stale demo search snippet with:

```ts
`@pelen/kit/themes: ${THEMES.length} built-in themes with Tailwind v4.`,
```

Leave the scaffold and demo initialization at System. No template regeneration is required.

- [ ] **Step 5: Verify green and commit**

```bash
npx vitest run tests/ui/site-theme.test.tsx tests/ui/theme-strip-toast.test.tsx
npm run typecheck
git diff --check
git add site/src/lib/site-theme.ts site/src/docs/theme-strip.tsx demo/server/tools.ts tests/ui/site-theme.test.tsx tests/ui/theme-strip-toast.test.tsx
git commit -m "feat(site): default to Matte Black and refresh theme previews"
```

### Task 3: Share navigation labels and route titles across SPA and static HTML

**Type:** Behavioral TDD.

**Files:**
- Create: `site/src/lib/route-titles.mjs`
- Create: `site/src/lib/route-titles.d.mts`
- Modify: `site/src/app.tsx`
- Modify: `scripts/lib/site-docs.mjs`
- Modify: `scripts/lib/site-docs.d.mts`
- Modify: `scripts/site-postbuild.mjs`
- Test: `tests/site/site-docs.test.ts`

**Preserve:** Entry Point, API Reference, component registry, public-specifier dogfooding, base-path normalization, canonical URLs, flat Cloudflare Pages routes, alias exclusion, and 404 `noindex`.

- [ ] **Step 1: Write route-title resolution tests**

Use `tests/site/site-docs.test.ts`, which already tests `rewriteRouteHtml`, `writeRouteHtmlFiles`, and `siteRoutes`.

Import the new module. Build fixture data with the existing component registry and these API pages.

```ts
const apiPages = [
  { slug: "chat", specifier: "@pelen/kit/chat" },
  { slug: "chat-server", specifier: "@pelen/kit/chat/server" },
];
const registry = { components, apiPages };
```

Assert these exact outputs.

| Path | Title |
|---|---|
| `/` | `pelen · Open-source TypeScript kit for AI apps` |
| `/getting-started` | `Getting started · pelen` |
| `/ai` | `AI router · pelen` |
| `/agents` | `Agents & tools · pelen` |
| `/components/chat-sidebar` | `ChatSidebar · pelen` |
| `/api` | `API reference · pelen` |
| `/api/chat` | `@pelen/kit/chat · API reference · pelen` |
| `/api/chat-server` | `@pelen/kit/chat/server · API reference · pelen` |
| `/components/missing`, `/api/missing`, `/missing` | `Not found · pelen` |

Assert fixed-route coverage with:

```ts
expect(Object.keys(DOC_PAGE_TITLES).sort()).toEqual(
  [...siteRoutes([]).filter((path) => path !== "/"), "/api"].sort(),
);
```

- [ ] **Step 2: Write static metadata regression tests**

Extend the existing HTML fixture with `<title>Old</title>`, an `og:title` meta element, and a `twitter:title` meta element. Include a reversed attribute-order case.

Use the actual helper signature:

```ts
const result = siteDocs.rewriteRouteHtml(sampleHtml, {
  canonicalUrl: "https://pelen.dev/agents",
  title: 'Agents & <tools> "$1" · pelen',
});
```

Assert all three title values are escaped, `$1` survives literally, and canonical/OG URL metadata remains correct. Verify a second rewrite produces one of each tag.

For 404 output, assert `Not found · pelen` appears in all three title fields, exactly one robots `noindex` remains, and canonical and `og:url` are absent.

Extend the temporary-directory `writeRouteHtmlFiles` test to verify `index.html`, `agents.html`, `components/chat-sidebar.html`, `api/chat-server.html`, and `404.html` receive the correct titles. Keep the existing invocation without title options valid.

- [ ] **Step 3: Verify red**

```bash
npx vitest run tests/site/site-docs.test.ts
```

Expected failure begins with the absent route-title module. After introducing the module, verify the remaining metadata assertions fail before changing the HTML writer.

- [ ] **Step 4: Implement the shared route metadata**

Create `site/src/lib/route-titles.mjs` with these exports.

```js
export const HOME_TITLE = "pelen · Open-source TypeScript kit for AI apps";
export const NOT_FOUND_TITLE = "Not found · pelen";

export const DOC_PAGE_TITLES = Object.freeze({
  "/getting-started": "Getting started",
  "/server": "Server",
  "/runtimes": "Runtimes",
  "/themes": "Themes",
  "/icons": "Icons",
  "/ai": "AI router",
  "/agents": "Agents & tools",
  "/chat": "Chat",
  "/system": "System telemetry",
  "/eval": "Evaluation Lab",
  "/rpc": "RPC (tRPC + Zod)",
  "/testing": "Testing kit",
  "/components": "Components",
  "/skills": "Agent skills",
  "/api": "API reference",
});

export function resolveRouteTitle(path, { components, apiPages }) {
  if (path === "/") return HOME_TITLE;
  if (Object.hasOwn(DOC_PAGE_TITLES, path)) {
    return `${DOC_PAGE_TITLES[path]} · pelen`;
  }
  const component = components.find((entry) => `/components/${entry.slug}` === path);
  if (component) return `${component.name} · pelen`;
  const page = apiPages.find((entry) => `/api/${entry.slug}` === path);
  if (page) return `${page.specifier} · API reference · pelen`;
  return NOT_FOUND_TITLE;
}
```

Supply JSDoc types for parameters and the string-keyed fixed-title lookup. Declare the corresponding exports in `route-titles.d.mts`. Type the registry inputs as readonly arrays of `{ slug: string; name: string }` and `{ slug: string; specifier: string }`. Give the fixed map literal route keys so sidebar label lookups resolve to `string` under strict indexing.

- [ ] **Step 5: Consume titles in the SPA**

In `site/src/app.tsx`, replace the raw URL-segment title calculation with:

```ts
document.title = resolveRouteTitle(path, {
  components,
  apiPages: apiRoutePages,
});
```

Source fixed documentation labels and the API and Components section headings from `DOC_PAGE_TITLES`. Retain contextual actions such as “Overview” and “Browse all”, component names, icons, and route matching.

Keep `stripBase`, `KNOWN_PATHS`, `API_PATHS`, canonical handling, robots handling, and unknown-route cleanup intact.

- [ ] **Step 6: Wire static title rewriting**

Extend the existing `rewriteRouteHtml(html, options = {})` JSDoc and declaration with `title?: string`. Before the `options.noindex` branch:

1. Escape `options.title` using the existing `escapeHtmlAttr`.
2. Replace the `<title>` content and matching `og:title` and `twitter:title` meta content through callback replacements.
3. Match meta attributes independently of order. Add missing title tags before `</head>` when a title is supplied.
4. Preserve old behavior when the title option is omitted.

Extend `writeRouteHtmlFiles` with optional `titleForRoute?: (route: string) => string` and `notFoundTitle?: string` in JavaScript and `.d.mts`. Pass `titleForRoute?.(route)` to each normal rewrite and `notFoundTitle` to the 404 rewrite.

In `scripts/site-postbuild.mjs`, parse the API index once. Derive routes with the existing `apiRoutes` helper and pass non-alias API pages to the resolver.

```js
titleForRoute: (route) => resolveRouteTitle(route, { components, apiPages }),
notFoundTitle: NOT_FOUND_TITLE,
```

- [ ] **Step 7: Verify green and commit**

```bash
npx vitest run tests/site/site-docs.test.ts
npm run typecheck
npm run site:build
git diff --check
git add site/src/lib/route-titles.mjs site/src/lib/route-titles.d.mts site/src/app.tsx scripts/lib/site-docs.mjs scripts/lib/site-docs.d.mts scripts/site-postbuild.mjs tests/site/site-docs.test.ts
git commit -m "feat(site): share page titles across navigation and static metadata"
```

Confirm generated flat HTML files have the expected title text and 404 metadata. Keep build outputs untracked.

### Task 4: Correct API reference Markdown rendering and error documentation

**Type:** Behavioral TDD plus TSDoc style guide update for #135.

**Files:**
- Modify: `scripts/lib/api-reference.mjs`
- Modify: `docs/tsdoc-style.md`
- Test: `tests/docs/api-reference.test.ts`

**Preserve:** API Reference, Entry Point, Web-standard Core, Host Entry Point, Runtime, public error classes, generated anchors, and Doc Coverage Gate.

- [ ] **Step 1: Add public-renderer regression fixtures**

Extend the existing `renderEntry("@pelen/kit", "ui")` assertion to require the Browser (SolidJS) runtime label, a server-bundle caveat, and `https://pelen.dev/runtimes`. Retain the assertion that UI has no edge-bundle label.

Use the existing `r1-model` fixture loaded by `loadApiModel`. Clone the model for each test, select a documented symbol with members, and set a member’s `doc.remarks` or `doc.default`. Render using `renderApiReferenceMarkdown(model, "kit")`. Fail explicitly if the fixture has no suitable member.

For each of these remarks, require a separate `**Remarks · \`member\`**` block and unchanged Markdown structure outside the members table.

```ts
[
  "- first\n- second",
  "* first\n* second",
  "+ first\n+ second",
  "1. first\n2. second",
  "| A | B |\n| --- | --- |\n| x | y |",
  "> quoted text",
]
```

Check that one-line ordinary remarks remain in the description cell.

- [ ] **Step 2: Add default-value and nested-heading tests**

Use the following default-value matrix.

| Input | Expected rendered value |
|---|---|
| `[API](/api/chat)` | Markdown link |
| `[Guide](https://pelen.dev/runtimes)` | Markdown link |
| `[Local](http://localhost/docs)` | Markdown link |
| `` `[a](b)` `` | Inline code containing `[a](b)` |
| `handlers[0](req)` | Inline code containing `handlers[0](req)` |
| `` `[API](/api/chat)` `` | Inline code containing the complete link syntax |
| `42 — retry count` | Inline code `42` followed by the explanation |

Put the following prose into a rendered symbol’s body.

```text
> ## Quoted heading
> Quoted title
> ===

- ### List heading
- List title
  ---

1. ## Ordered heading

> - ### Nested heading
```

Assert the ATX markers and setext underlines are escaped while quote and list markers survive. Add a fenced example containing `## heading` and `---` and assert its source stays unchanged. Confirm generated export headings and anchors remain intact.

- [ ] **Step 3: Verify red**

```bash
npx vitest run tests/docs/api-reference.test.ts
```

Expected failures cover the missing UI caveat, flattened block remarks, overly broad link detection, and nested headings.

- [ ] **Step 4: Implement renderer fixes**

In the UI runtime branch, keep `**Runtimes:** Browser (SolidJS)` and add a separate paragraph:

```md
Use the UI in browser apps. Keep SolidJS and UI dependencies out of server-only bundles. See the [Runtime guide](https://pelen.dev/runtimes).
```

Extend `isBlockProse` to recognize blank paragraphs, existing fences, and Markdown block starts.

```js
return /\n\s*\n|^ {0,3}(?:`{3,}|~{3,}|[-*+]\s+|\d+\.\s+|\||>)/m.test(text.trim());
```

In `defaultCell`, retain the result of the original backtick-wrapper match. Only use `markdownCell` when the entire unwrapped value matches the allowed link shape and the original value had no code wrapper.

```js
const isLink =
  !wrapped && /^\[[^\]\n]+\]\((?:\/api\/|https?:\/\/)[^)\s]+\)$/.test(value);
const rendered = isLink ? markdownCell(value) : codeCell(value);
```

Preserve the existing em-dash split and explanatory prose formatting.

In `escapeProse`, identify leading indentation and repeated blockquote/list prefixes, then escape heading markers in the remaining content. Preserve prefixes verbatim. Apply the existing nonempty previous-line and outside-fence conditions to setext handling. Keep existing raw HTML opener protection and fenced-code handling.

- [ ] **Step 5: Update the style guide**

Add `PelenAssertionError` and `PelenScriptError` from `@pelen/kit/testing` to the existing public error class guidance in `docs/tsdoc-style.md`.

- [ ] **Step 6: Verify green and commit**

```bash
npx vitest run tests/docs/api-reference.test.ts
npm run docs:coverage
npm run site:build
git diff --check
git add scripts/lib/api-reference.mjs docs/tsdoc-style.md tests/docs/api-reference.test.ts
git commit -m "fix(docs): preserve API reference Markdown and clarify UI runtime support"
```

### Task 5: Synchronize glossary definitions and packaged skills

**Type:** Documentation and generated artifact update with regression verification for #28, #133, #146, and #147.

**Files:**
- Modify: `GLOSSARY.md`
- Modify: `skills/pelen/SKILL.md`
- Modify: `skills/pelen-themes/SKILL.md`
- Regenerate: `src/skills/data.ts`
- Test: existing `tests/skills/` and `tests/docs/` suites

**Preserve:** Theme, Resolved Theme, Defined Tool, Media Part, Custom Part, Route Ladder, Ladder Store, Endpoint Helpers, AI Settings, Host Entry Point. Retain all checked identifiers and the strict skill byte budget.

- [ ] **Step 1: Correct canonical glossary definitions**

Under `### Theme`, use:

> One of Pelen’s 18 built-in themes across 3 core, 10 Omarchy, and 5 editorial options.

Keep all 18 existing quoted Theme IDs and their group membership. Update `### Resolved Theme` to explain that System resolves to `matte-black` on a dark OS and `light` on a light OS, and legacy `"dark"` resolves to `matte-black`.

Extend `### Defined Tool` with `toolCustomResult` and `CustomPart` alongside `toolMediaResult` and `MediaPart`.

Add a separate `### Ladder Store` entry beside the existing Route Ladder definitions.

> An `AiLadderStore` persists a principal’s Route Ladder. `read(ctx)` loads the saved ladder, and `compareAndSet(ctx, input)` applies an update against the expected revision.

Extend `### Endpoint Helpers` with `aiSettingsLadderEndpoints`, which derives the `ladder` and `models` paths from an AI Settings endpoint.

- [ ] **Step 2: Update agent guidance**

In `skills/pelen/SKILL.md`, describe the two typed tool-result helpers together. Replace the version-specific anti-pattern with current guidance identifying the Host Entry Points `@pelen/kit/ai/fs`, `@pelen/kit/eval/fs`, and `@pelen/kit/system/native`.

In `skills/pelen-themes/SKILL.md`, document the System resolution and legacy-dark mapping. Retain the library’s System preference, existing theme inventory, token guidance, and runtime `localStorage` migration instructions.

- [ ] **Step 3: Verify skill sizes and regenerate**

```bash
node --input-type=module -e '
import { readdirSync, readFileSync } from "node:fs";
for (const entry of readdirSync("skills", { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const path = `skills/${entry.name}/SKILL.md`;
  const size = readFileSync(path).byteLength;
  console.log(path, size);
  if (size >= 12000) process.exitCode = 1;
}'
npm run skills:write
npm run build
```

Expected result is every skill below 12,000 bytes and a synchronized `src/skills/data.ts`.

- [ ] **Step 4: Run regressions and commit**

```bash
npx vitest run tests/skills tests/docs
npm run docs:check
git diff --check
git add GLOSSARY.md skills/pelen/SKILL.md skills/pelen-themes/SKILL.md src/skills/data.ts
git commit -m "docs: synchronize theme, tool result, and ladder terminology"
```

### Task 6: Refresh README and core guides

**Type:** Documentation cleanup with regression tests for #27 and #82 and removal of obsolete migration instructions.

**Files:**
- Modify: `README.md`
- Modify: `site/content/index.md`
- Modify: `site/content/getting-started.md`
- Modify: `site/content/server.md`
- Modify: `site/content/runtimes.md`
- Modify: `site/content/themes.md`
- Modify: `site/content/icons.md`
- Modify: `site/content/components.md`
- Modify: `site/content/skills.md`
- Test: `tests/site/site-docs.test.ts`

**Preserve:** Entry Points, Host Entry Points, Web-standard Core, Origin Guard, Health Endpoint, Custom Routes, Theme, Resolved Theme, Semantic Tokens, Chart Tokens, Syntax Tokens. Keep runtime storage migration guidance and all checked examples.

- [ ] **Step 1: Write focused documentation regression tests**

In `tests/site/site-docs.test.ts`, read the README Features section between `## Features` and the next level-two heading. Require both public subpaths for each of the four feature families.

```ts
for (const area of ["chat", "system", "eval", "rpc"]) {
  expect(features).toContain(`@pelen/kit/${area}`);
  expect(features).toContain(`@pelen/kit/${area}/server`);
}
```

Require the getting-started guide to mention `18 built-in themes` and `matte-black`.

Check `README.md`, `site/content/runtimes.md`, and `skills/pelen/SKILL.md` for the obsolete phrases.

```ts
expect(source).not.toMatch(
  /upgrading from 0\.1|migrating from 0\.1|0\.1 migration table|moved in 0\.2/i,
);
```

Assert the current README still says `under 800 bytes` and retains `localStorage` guidance. Keep the existing runtime and Origin Guard assertions.

- [ ] **Step 2: Verify red**

```bash
npx vitest run tests/site/site-docs.test.ts
```

Expected failures identify missing feature subpaths, stale theme copy, and remaining 0.1 migration references.

- [ ] **Step 3: Rewrite README feature descriptions**

Use separate concise feature bullets that explicitly identify:

- `@pelen/kit/chat` for the client protocol and `@pelen/kit/chat/server` for Fetch handlers and sessions.
- `@pelen/kit/system` for telemetry clients and `@pelen/kit/system/server` for samplers and handlers.
- `@pelen/kit/eval` for evaluation clients and `@pelen/kit/eval/server` for scoring and execution.
- `@pelen/kit/rpc` for typed clients and `@pelen/kit/rpc/server` for router factories and adapters.

Retain the LLM router, accessible SolidJS UI, themes, Testing Kit, and agent skill descriptions.

Remove the introductory upgrade sentence and the runtime-guide reference to the 0.1 migration table. Keep the Runtime guide link. Update dark-default examples to Matte Black and preserve the existing script size claim for #26.

- [ ] **Step 4: Update core guides and remove obsolete migration material**

| File | Required change |
|---|---|
| `index.md` | Lead with what developers can build and link to the installation and architecture guides. |
| `getting-started.md` | Replace the three-theme statement with “Choose from 18 built-in themes, including `matte-black`, `tokyo-night`, and `light`.” |
| `server.md` | Keep `# Server` and shorten setup and integration headings while retaining Origin Guard, Health Endpoint, and Custom Routes. |
| `runtimes.md` | Delete `## Migrating from 0.1` and its Before/After table. Retain runtime capabilities, supported versions, adapter instructions, and current imports. |
| `themes.md` | Document System’s dark and light resolution, legacy `"dark"`, the site default, and explicit Theme Preference precedence. Preserve the storage migration section and all checked theme tokens. |
| `icons.md` | Shorten usage and accessibility headings. Preserve accessible `IconButton` examples and decorative icon semantics. |
| `components.md` | Clarify component discovery, imports, and usage. Preserve registry links and public export spellings. |
| `skills.md` | Simplify installation and download instructions while retaining individual skill and combined bundle URLs. |

Use sentence case for headings and preserve proper nouns. Move lengthy implementation qualifiers from headings into opening sentences. Update inbound Markdown anchors affected by heading changes.

- [ ] **Step 5: Verify green and commit**

```bash
npx vitest run tests/site/site-docs.test.ts
npm run docs:check
npm run site:build
git diff --check
git add README.md site/content/index.md site/content/getting-started.md site/content/server.md site/content/runtimes.md site/content/themes.md site/content/icons.md site/content/components.md site/content/skills.md tests/site/site-docs.test.ts
git commit -m "docs: refresh core guides and remove obsolete migration instructions"
```

### Task 7: Tighten domain guides and compile the paired RPC example

**Type:** Behavioral snippet regression TDD for #102 plus documentation and route-copy review.

**Files:**
- Modify: `site/content/ai.md`
- Modify: `site/content/agents.md`
- Modify: `site/content/chat.md`
- Modify: `site/content/system.md`
- Modify: `site/content/eval.md`
- Modify: `site/content/rpc.md`
- Modify: `site/content/testing.md`
- Create test: `tests/docs/rpc-snippets.test.ts`
- Test: `tests/site/site-docs.test.ts`
- Review for copy corrections: `site/src/routes/home.tsx`, `site/src/routes/getting-started.tsx`, `site/src/routes/server.tsx`, `site/src/routes/runtimes.tsx`, `site/src/routes/themes.tsx`, `site/src/routes/icons.tsx`, `site/src/routes/ai.tsx`, `site/src/routes/agents.tsx`, `site/src/routes/chat.tsx`, `site/src/routes/system.tsx`, `site/src/routes/eval.tsx`, `site/src/routes/rpc.tsx`, `site/src/routes/testing.tsx`, `site/src/routes/components-index.tsx`, `site/src/routes/component-page.tsx`, `site/src/routes/skills.tsx`, `site/src/routes/api-index.tsx`, `site/src/routes/api-page.tsx`, `site/src/routes/not-found.tsx`

**Preserve:** Router, Hard-Fail Invariant, Defined Tool, Custom Parts, Chat Protocol v1, Chat Events, System Probe, Evaluation Lab, Test Clock, Scripted Providers, Attempt Trace, Entry Points, and all known model IDs.

- [ ] **Step 1: Write the paired RPC compilation test**

Create `tests/docs/rpc-snippets.test.ts`. Read the real Markdown guide and extract fenced TypeScript bodies using `marked`’s lexer. Select the server and client blocks by their exported declarations, independent of heading wording.

```ts
const blocks = marked.lexer(markdown).filter(
  (token): token is Tokens.Code => token.type === "code",
);

const server = blocks.find((block) =>
  block.text.includes("export type AppRouter = typeof appRouter"),
);
const client = blocks.find((block) =>
  block.text.includes("createPelenClient<AppRouter>"),
);

expect(server).toBeDefined();
expect(client).toBeDefined();
expect(client!.lang).toBe(
  "ts no-check: imports AppRouter from reader's server module",
);
expect(client!.text).toMatch(
  /^import type \{ AppRouter \} from "\.\.\/server\/router";$/m,
);
```

Create a test-owned temporary directory beneath the repository root using `mkdtempSync`. Write the unmodified extracted text to `server/router.ts` and `client/index.ts` beneath that directory. Use `try/finally` to remove only this test-owned directory.

Compile both files together using the TypeScript compiler API.

```ts
const program = ts.createProgram({
  rootNames: [serverPath, clientPath],
  options: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: ["node"],
  },
});

const diagnostics = ts.getPreEmitDiagnostics(program);
expect(
  diagnostics.map((diagnostic) =>
    ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
  ),
).toEqual([]);
```

Use a 30-second test timeout for compiler startup. Do not concatenate the snippets, inject an `AppRouter` declaration, execute example code, or substitute imports.

- [ ] **Step 2: Verify red**

```bash
npx vitest run tests/docs/rpc-snippets.test.ts
```

Expected failures identify the existing `ts continue` fence and commented-out router import. The independent client module must fail compilation without a real imported type.

- [ ] **Step 3: Restore the RPC client module**

In `site/content/rpc.md`, replace the client fence with:

````md
```ts no-check: imports AppRouter from reader's server module
````

Replace the commented import instruction with:

```ts
import type { AppRouter } from "../server/router";
```

Keep the server’s `export type AppRouter = typeof appRouter`, the actual `createPelenClient<AppRouter>` call, and `trpcEvalClient(trpc.eval)` intact. Explain the two-file layout directly before the examples.

- [ ] **Step 4: Standardize the remaining guide headings and prose**

| File | H1 | Focus |
|---|---|---|
| `ai.md` | AI router | Provider setup, fallbacks, quota behavior, Hard-Fail Invariant |
| `agents.md` | Agents & tools | Agent definitions, Defined Tools, structured results, Custom Parts |
| `chat.md` | Chat | Chat Protocol v1, Fetch handler signatures, stream handling, sessions |
| `system.md` | System telemetry | System Probe, sampler, HTTP and SSE clients, native integration |
| `eval.md` | Evaluation Lab | Dataset setup, scoring, comparison, and preview behavior |
| `rpc.md` | RPC (tRPC + Zod) | Optional peers, server composition, client adapters, schema helpers |
| `testing.md` | Testing kit | Test Clock, Scripted Providers, Attempt Trace, and route assertions |

Move tRPC v11 and Zod v4 version details into the RPC introduction. Preserve checked examples, all protocol names, required numeric claims, and the documented Evaluation Lab first-dataset selection behavior.

Review every listed `site/src/routes/` file. Correct redundant or inconsistent visible copy, keeping route components, interactive previews, public imports, and heading hierarchy intact. Leave files unchanged where their existing copy already satisfies the approved spec.

- [ ] **Step 5: Check heading consistency and links**

Use the existing site tests and generated site output to verify the 15 source pages retain one page-level heading each. Confirm changed headings retain working inbound anchors and guide links.

Keep the generated API reference separate from the 15 authored Markdown files. Preserve `CHANGELOG.md` and historical ADRs.

- [ ] **Step 6: Verify green and commit**

```bash
npx vitest run tests/docs/rpc-snippets.test.ts tests/site/site-docs.test.ts
npm run typecheck
npm run docs:check
npm run site:build
git diff --check
```

Stage the seven guides and new test, plus only the route files with intentional copy changes.

```bash
git add site/content/ai.md site/content/agents.md site/content/chat.md site/content/system.md site/content/eval.md site/content/rpc.md site/content/testing.md tests/docs/rpc-snippets.test.ts
git commit -m "docs: streamline domain guides and verify paired RPC examples"
```

## Integrated verification and landing

- [ ] **Step 1: Synchronize with the latest main branch**

Fetch `origin/main` and compare it with the branch base. Rebase cleanly if sibling work advanced main. Resolve conflicts within the approved scope and rerun verification on the resulting HEAD.

```bash
git fetch origin main
git rev-list --left-right --count HEAD...origin/main
git status --short
```

- [ ] **Step 2: Run the complete verification suite**

Use the harness verification and tester contracts. Record the command, result, and verified commit SHA for each check.

```bash
npm run build
npm run typecheck
npm run lint
npm run test
npm run site:build
npm run docs:coverage
npm run docs:check
git diff --check
git status --short
```

Expected results are successful builds, green tests, no coverage or documentation drift, no new baseline exemptions, and a clean working tree.

- [ ] **Step 3: Inspect generated output**

Verify the generated HTML for the homepage, `/getting-started`, `/agents`, `/components/chat-sidebar`, `/api/chat-server`, and `404.html`.

Confirm:

- Site pre-paint uses the explicit `matte-black` default.
- All three title fields agree on each route.
- The agents title escapes its ampersand in HTML.
- The nested API title contains `@pelen/kit/chat/server`.
- The 404 page has `Not found · pelen`, exactly one `noindex` directive, and no canonical or `og:url`.
- Skill downloads and generated API reference content reflect the source updates.
- The package version remains unchanged.

- [ ] **Step 4: Complete review and merge**

Run the T2 merged task review and available council review against the verified HEAD. Resolve accepted findings under the harness escalation rules. Record the final verdict and actual verification evidence.

Create the PR with the theme behavior matrix, documentation changes, issue references #27, #28, #82, #102, #133, #135, #146, and #147, and verification results. Record #26 as already satisfied. Include any deferred findings in the PR backlog.

Require green actual checks and matching local, reviewed, and remote PR HEADs before merging. Reverify after any rebases or fixes.

- [ ] **Step 5: Verify production deployment**

Load `.agents/skills/pelen-site-deploy/SKILL.md` before deployment verification. Follow the repository’s automatic Pages deployment workflow after merge to `main`. Identify the workflow run corresponding to the merged commit and confirm it succeeds.

Run the maintainer skill’s production smoke checks against `https://pelen.dev`. Additionally verify the live pre-paint default and the title metadata for `/`, `/agents`, `/components/chat-sidebar`, `/api/chat-server`, and an unknown route.

Reserve manual production deployment for recovery from a confirmed failed automatic deployment under the maintainer runbook.

- [ ] **Step 6: Finish and report**

Complete the runtime and process cleanup contract. Report the PR, merged commit, verification results, production deployment outcome, resolved documentation issues, and any remaining backlog. Explicitly record that no package version bump or npm release occurred.

## Planning decisions

1. **Seven commits** separate the two theme behaviors, route metadata, API renderer, glossary and skills, core guides, and domain guides.
2. **Existing HTML helper compatibility** is preserved by adding `title` to `rewriteRouteHtml(html, options)`. This is the actual repository signature.
3. **The site System preference assertion belongs in Task 1** because the library resolver changes its result immediately. Fresh-site behavior remains isolated in Task 2.
4. **The RPC example gets an independent two-module compiler test.** Its documented `no-check` fence reflects the reader-owned relative import, while the paired test verifies the complete example.
5. **The 15 authored pages include `index.md`.** The API overview and individual API reference pages remain generated.
6. **No new public API or ADR is required.** The default Theme ID stays internal, Matte Black retains its Omarchy classification, and all explicit saved Theme Preferences remain valid.