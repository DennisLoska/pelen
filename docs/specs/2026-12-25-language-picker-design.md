# LanguagePicker Component Design

auto-approve: true ("in full auto mode")

## Overview

Add a polished, accessible, responsive `LanguagePicker` component to `@pelen/kit/ui` (`src/ui/primitives/language-picker.tsx`), backed by `@pelen/kit/themes` Semantic Tokens and `@kobalte/core` overlays (`Popover` and `Sheet`). Consumers get a drop-in language selector that works out of the box with curated `DEFAULT_LANGUAGES` (14 languages spanning Latin, CJK, Devanagari, and RTL scripts), instant diacritic-tolerant search, three trigger styles (`default`, `compact`, `icon`), responsive presentation (`auto`, `popover`, `sheet`, `inline`), and optional `localStorage` and `<html lang>` / `<html dir>` synchronization.

## Assumptions

Derived from the request (`"in full auto mode"`, without Anthropic/Claude models) and repository architecture rules:

1. **i18n-runtime agnostic:** `LanguagePicker` is a pure UI primitive with zero coupling to any translation library (`i18next`, `@solid-primitives/i18n`, Paraglide, etc.).
2. **Strict subpath boundaries & zero new dependencies:** Lives in `src/ui/primitives/language-picker.tsx` and imports only `solid-js`, internal UI modules (`cn`, `buttonVariants`, `Popover`, `Sheet`, `icons`, `ThemeSwitcherModeContext`), and Tailwind v4 Semantic Tokens.
3. **Preserve 68-icon catalog count:** `LanguagePicker` renders an internal 24×24 geometric globe SVG matching `createIcon` (`stroke-width="1.75"`, `aria-hidden="true"`) and reuses `IconSearch`, `IconCheck`, `IconChevronDown`, and `IconX` from `src/ui/icons.js`, keeping `ICON_CATALOG` at 68 icons without churning unrelated docs.
4. **Cross-platform inline SVG flags with monogram fallback:** The 14 `DEFAULT_LANGUAGES` render crisp 24x18 inline vector flags (zero external CDN requests and consistent across Windows, Linux, and macOS), consumer-supplied `option.flag` values override the built-in flag (cloned per mount site for DOM nodes), and custom or unmapped regional locales fall back cleanly to uppercase monospace BCP-47 monogram pills (`SV`, `PT`, `ZH`, ...).
5. **Opt-in side effects:** `storageKey`, `syncDocumentLang`, and `syncDocumentDir` default to off (`undefined` / `false`) so multi-instance pages (docs previews, tests, SSR) never collide or mutate `<html>` unexpectedly.
6. **Demo integration scope:** The Pelenloth demo renders `LanguagePicker` in `demo/src/views/SettingsView.tsx` using only `@pelen/kit/ui`, persisting locale preference and syncing `<html lang>`, without translating all demo copy.

## Approaches Considered

### File Placement

- **Option A (Chosen): `src/ui/primitives/language-picker.tsx`** — Co-located with standalone selectors (`Select`, `Popover`, `Sheet`), categorized under `"primitives"` in `site/content/components.json`, and cleanly isolated from `src/themes/`.
- **Option B: `src/ui/i18n/language-picker.tsx`** — Implies an i18n runtime that `@pelen/kit` intentionally omits.
- **Option C: `src/ui/theme/language-picker.tsx`** — Semantically mismatched because locale selection is orthogonal to theme palettes.

### Interaction Model

- **Option A: Wrap `@kobalte/core/select`** — Cannot cleanly embed a search input inside the listbox or switch to a mobile bottom sheet / inline mode.
- **Option B: Wrap `@kobalte/core/combobox`** — Forces an `<input>` trigger, breaking `"compact"` and `"icon"` toolbar buttons as well as mobile bottom sheets.
- **Option C (Chosen): Composite `Popover` + `Sheet` + `inline` listbox** - Mirrors `ThemeSwitcher`'s responsive `mode="auto" | "popover" | "sheet" | "inline"` architecture and `AppShell` footer context inheritance, while providing an embedded search bar, uniform single-line native option rows with inline SVG flags, and full WAI-ARIA keyboard navigation.

### Demo Placement

- **Option A (Chosen): `demo/src/views/SettingsView.tsx` page header** — `.page-heading` already uses `flex flex-wrap items-center justify-between gap-3`. Placing `<LanguagePicker align="end" storageKey="pelenloth:language" syncDocumentLang />` beside `<h1>Settings</h1>` makes it immediately visible in both 1280px and 390px light/dark V3 screenshots without crowding the sidebar footer or breaking existing e2e tests.
- **Option B: `demo/src/app.tsx` sidebar footer** — Hidden on 390px mobile screenshots until the drawer opens and crowds the mobile drawer footer alongside the 21-item inline `ThemeSwitcher`.

*All design sections below are auto-approved (`auto-approve: true`).*

## Public API (`@pelen/kit/ui`)

Exported from `src/ui/primitives/language-picker.tsx` and re-exported in `src/ui/index.ts`:

- `LanguagePickerMode = "auto" | "popover" | "sheet" | "inline"`
- `LanguagePickerVariant = "default" | "compact" | "icon"`
- `LanguageOption`:
  - `readonly code: string` — BCP-47 tag emitted to `onChange` and applied to the native label's `lang` attribute.
  - `readonly nativeName: string` — Language name in its native script.
  - `readonly englishName?: string` - Optional English or secondary name matched during search and typeahead.
  - `readonly region?: string` - Optional region/script qualifier matched during search.
  - `readonly shortCode?: string` - Short monogram code displayed in `"compact"` triggers and fallback badges (defaults to uppercased primary BCP-47 subtag, e.g. `"ZH"` for `"zh-Hans"`).
  - `readonly flag?: JSX.Element` - Optional custom flag emoji or element rendered in place of the built-in SVG flag or fallback monogram pill.
  - `readonly dir?: "ltr" | "rtl"` — Script direction (`@default "ltr"`).
  - `readonly disabled?: boolean` — Disables selection (`@default false`).
  - `readonly keywords?: readonly string[]` — Additional search keywords (romanizations, regions, aliases).
- `LanguagePickerProps`:
  - `languages?: readonly LanguageOption[]` (`@default DEFAULT_LANGUAGES`)
  - `value?: string` (controlled BCP-47 code)
  - `defaultValue?: string` (uncontrolled initial BCP-47 code; defaults to first enabled option)
  - `onChange?: (code: string, option: LanguageOption) => void`
  - `onOpenChange?: (open: boolean) => void`
  - `mode?: LanguagePickerMode` (`@default "auto"`; inherits `ThemeSwitcherModeContext` when omitted inside `AppShell` footer)
  - `variant?: LanguagePickerVariant` (`@default "default"`; ignored in `"inline"` mode)
  - `align?: "start" | "end"` (`@default "end"`)
  - `searchable?: boolean` (defaults to `dedupedLanguages.length >= searchThreshold`)
  - `searchThreshold?: number` (`@default 8`)
  - `searchPlaceholder?: string` (`@default "Search languages…"`)
  - `emptyMessage?: string` (`@default "No languages found"`)
  - `title?: string` (`@default "Language"`, heading inside mobile `Sheet`)
  - `ariaLabel?: string` (`@default "Language"`)
  - `placeholder?: string` (`@default "Select language"`)
  - `showDirectionBadge?: boolean` (`@default true`)
  - `disabled?: boolean` (`@default false`)
  - `storageKey?: string` (opt-in `localStorage` persistence)
  - `syncDocumentLang?: boolean` (`@default false`)
  - `syncDocumentDir?: boolean` (`@default false`)
  - `class?: string`
- `DEFAULT_LANGUAGES: readonly LanguageOption[]` — 14 frozen curated languages: `en` (English), `de` (Deutsch), `fr` (Français), `es` (Español), `it` (Italiano), `pt` (Português), `nl` (Nederlands), `pl` (Polski), `tr` (Türkçe), `ja` (日本語), `ko` (한국어), `zh-Hans` (简体中文), `ar` (العربية, `dir: "rtl"`), `hi` (हिन्दी).
- `LanguagePicker(props: LanguagePickerProps): JSX.Element`

Every public export carries full TSDoc with `@default` tags and compilable `@example` blocks complying with `docs/tsdoc-style.md` (`npm run docs:coverage`).

## Visual Design & Layout Anatomy

All visuals use `@pelen/kit/themes` Semantic Tokens only:

1. **Trigger Variants:**
   - `"default"`: `buttonVariants({ variant: "outline", size: "md" })` (`h-9 px-3 gap-2`) - leading custom flag, built-in 20x15 inline SVG flag, or `GlobeIcon` fallback, native name (`lang`, `dir`, `max-w-36 truncate font-medium`), and rotating `IconChevronDown` (`motion-reduce:transition-none`).
   - `"compact"`: `buttonVariants({ variant: "outline", size: "sm" })` (`h-8 px-2.5 gap-1.5`) - leading custom flag, built-in 16x12 inline SVG flag, or `GlobeIcon` fallback, monospace short code (`text-xs font-semibold uppercase tracking-wide`), and rotating `IconChevronDown`.
   - `"icon"`: `buttonVariants({ variant: "ghost", size: "icon" })` (`size-9`, matching `ThemeSwitcher`) - 16px `GlobeIcon`.
2. **Panel Chrome:**
   - Desktop `PopoverContent`: `w-72 p-2`, pinned search bar with hairline divider (`border-b border-border/60 pb-2 mb-1.5`), scrollable listbox (`max-h-72 overflow-y-auto pr-0.5`).
   - Mobile `SheetContent side="bottom"`: `<SheetTitle class="mb-3">{title}</SheetTitle>`, pinned search bar, scrollable listbox (`max-h-[55dvh] overflow-y-auto pr-0.5`).
   - Inline (`mode="inline"`): `flex flex-col gap-2`, optional search bar, scrollable listbox (`max-h-72 overflow-y-auto pr-0.5`).
3. **Option Row:**
   - Leading indicator: custom `option.flag` (cloned per mount site when a DOM `Node`), or built-in 20x15 4:3 inline SVG country flag with an internal `stroke-opacity="0.16"` hairline border for exact mapped codes, or monospace monogram pill fallback (`border-primary/40 bg-primary/10 text-primary` when selected, `border-border bg-muted/60 text-muted-foreground` otherwise).
   - Center label (`min-w-0 flex-1`): uniform single-line `<span lang={option.code} dir={option.dir ?? "ltr"} class="min-w-0 flex-1 truncate text-sm leading-snug">{option.nativeName}</span>` (`englishName` and `region` remain indexed for search/typeahead without rendering a second line).
   - Trailing slot: optional `RTL` badge (`aria-hidden="true"`) when `showDirectionBadge` is true and `option.dir === "rtl"`, plus `IconCheck` (`text-primary`, `aria-hidden="true"`) when selected.
   - Highlighted rows use `bg-accent text-accent-foreground`; selected rows use `bg-accent/60 font-medium`; disabled rows use `opacity-45 pointer-events-none cursor-not-allowed`.

## Accessibility, Search & Keyboard Contract

- **Zero `vitest-axe` violations** across all variants, modes, open states, and filtered empty states.
- **Label in Name (WCAG 2.5.3):** `"default"` and `"compact"` triggers include an `sr-only` prefix before the visible label; `"icon"` sets `aria-label` with the active language name.
- **Diacritic-tolerant search:** Normalizes query and fields (`code`, `shortCode`, `nativeName`, `englishName`, `region`, `keywords`) with `normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim()`. Clear button (`aria-label="Clear search"`) restores focus to the input. Polite `sr-only` `role="status"` announces match counts while filtering. Query clears whenever Popover/Sheet closes.
- **Searchable keyboard mode:** Input carries `role="combobox"`, `aria-autocomplete="list"`, `aria-expanded="true"`, `aria-controls={listboxId}`, and `aria-activedescendant={activeOptionId()}` (omitted when empty). Auto-focused on Popover/Sheet open (never on `"inline"` mount). `ArrowDown` / `ArrowUp` (wrapping, skipping disabled), `Home` / `End`, `Enter` (select + close Popover/Sheet), and `Escape` (clears non-empty query with `stopPropagation()`, or closes Popover/Sheet when empty).
- **Non-searchable keyboard mode:** `<ul role="listbox">` with roving `tabIndex` (`0` / `-1`) on `<li role="option">` items, `ArrowDown` / `ArrowUp` / `Home` / `End`, `Enter` / `Space`, and single-character prefix typeahead.
- **Strict ARIA structure:** Empty state renders outside `role="listbox"` (`<Show when={filtered().length > 0} fallback={...}>`). Options are `<li role="option">` with zero nested interactive descendants. In `mode="auto"`, desktop Popover and mobile Sheet use distinct ID prefixes (`${uid}-popover-*` vs `${uid}-sheet-*`).

## State, Persistence & Edge Cases

- **Deduplication:** Duplicate `code` entries (case-insensitive) deduplicate in a `createMemo`, keeping the first occurrence.
- **Controlled vs uncontrolled:** `props.value !== undefined` is controlled (calls `onChange` without mutating internal state); uncontrolled initializes from `defaultValue` (if matching an option) or the first enabled option.
- **SSR & storage safety:** Zero synchronous `window`/`document`/`localStorage` reads at module or render time. `storageKey` reads inside `onMount` (uncontrolled only, verifying stored code matches an enabled option) and writes in selection handlers inside `try/catch`. `syncDocumentLang` and `syncDocumentDir` run in `createEffect` guarded by `typeof document !== "undefined"`.
- **Empty / unknown / all-disabled lists:** Empty array shows `placeholder` and `emptyMessage` with safe no-op keyboard handlers; unknown controlled `value` displays `placeholder` with no selected option; all-disabled lists use bounded iteration to avoid infinite loops.

## Integration & Docs Surface

1. **Exports & Snapshot:** Re-export from `src/ui/index.ts`; update `tests/ui/__snapshots__/public-api.test.tsx.snap`.
2. **Demo (`demo/src/views/SettingsView.tsx`):** Render `<LanguagePicker align="end" storageKey="pelenloth:language" syncDocumentLang />` in `<header class="page-heading">` beside `<h1>Settings</h1>`.
3. **Verification Matrix (`scripts/lib/verification-matrix.mjs` & `tests/scripts/verification-matrix.test.ts`):** Add `"src/ui/primitives/language-picker.tsx"` to `SHARED_UI_ELSEWHERE.settings`.
4. **Site (`site/content/components.json`, `site/content/components.md`, `site/src/registry/previews.tsx`):** Register `"language-picker"` under `"primitives"` with an interactive `LanguagePickerPreview` showing `default`, `compact`, and `icon` triggers synced to shared state and a live locale/direction badge.
5. **Skills & Glossary:** Document `LanguagePicker` (`DEFAULT_LANGUAGES`) in `skills/pelen-ui/SKILL.md`, regenerate `src/skills/data.ts` via `npm run skills:write`, and add `Language Picker` to `GLOSSARY.md`.

## Verification Plan

- **V0:** `npm run guard`, `npm run lint`, `npm run build && npm run docs:check`; PR `## Verification Evidence`; green CI.
- **V1:** Failing-first unit & a11y tests in `tests/ui/language-picker.test.tsx`, `npm run typecheck`, `npm run test`, `npm run docs:coverage`.
- **V2 & V3:** Add `LanguagePicker` e2e assertions in `tests/e2e/settings.e2e.ts`; run `npm run verify:demo -- --surface settings --shots --before` (plus open-picker visual inspection), inspect every PNG, and publish via `npm run verify:publish-media`.
- **V6:** `npx vitest run tests/site tests/skills`, `npm run site:build`, `npm run guard:bundle -- --bundle site/dist`; verify `/components/language-picker` renders cleanly.
- **V9:** Reconcile all run-owned servers/processes and pass `npm run verify:check`.
