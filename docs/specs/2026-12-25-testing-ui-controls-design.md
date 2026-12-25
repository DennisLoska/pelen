# Zero-Dependency UI Control Test Helpers in `@pelen/kit/testing`

**Status:** auto-approve: true ("auto-approve: true, skip all approval gates; user explicitly authorized full autonomy with no pauses")
**Date:** 2026-12-25
**Branch:** `feat/testing-ui-controls`
**Risk Tier:** T2 (standard)

## 1. Problem & Goal

Consuming apps using `@pelen/kit/ui` `Select` (and other combobox/listbox portal controls) repeatedly re-implement the same test helpers in two places:
1. Playwright E2E helpers to open a portaled listbox via `aria-expanded` / `aria-controls`, select an option by `data-key` or accessible label, assert the selected value/text, and enumerate options cleanly.
2. DOM unit-test helpers (jsdom / happy-dom / browser) to resolve the `[role="combobox"]` trigger from a wrapper or direct selector, inspect the selected value and disabled state (including ancestor `<fieldset disabled>`), enumerate options from the hidden native `<select>` (skipping leading empty placeholder options), and update selection via a bubbling `change` event.

Adding these helpers directly to `@pelen/kit/testing` gives every consumer a single, tested, framework-free implementation while preserving all `@pelen/kit/testing` boundary invariants:
- Zero external package imports (no `@playwright/test`, no UI peers, no `node:*`).
- Zero literal references to forbidden UI peer package names anywhere in built `dist/testing/*.{js,d.ts}` (including comments and TSDoc).
- 100% hermetic execution under Node, Bun (`bun test`), and Deno (`deno test --no-check --no-prompt`, zero permissions), with no DOM globals required at module load time.

## 2. Approaches Considered

| Criterion | Approach A: Structural types + built-in polling (Recommended) | Approach B: Inject consumer `expect` | Approach C: Playwright `waitFor` only |
| --- | --- | --- | --- |
| Call ergonomics | `chooseOption(trigger, "openai")` | `createSelectControls({ expect })` | `chooseOption(trigger, "openai")` |
| Structural typing | Small interfaces satisfied by real Playwright `Locator` and jsdom/DOM objects | `expect` overloads are impractical to type structurally | Small interfaces plus `waitFor` |
| Failure diagnostics | `PelenAssertionError` with `operator`, `expected`, `actual` | Runner-specific errors | Generic timeouts |
| Hermetic on Node/Bun/Deno | Yes, with plain fake objects | Needs fake `expect` | Yes |
| Trade-off | Owns a small poll loop; uses `timeoutMs` option rather than Playwright `expect.timeout` | Breaks requested top-level function signatures | Cannot poll for attribute/text RegExp match or fallback |

**Decision (auto-approved): Approach A.** A small bounded poll helper (~15 lines) with `SelectWaitOptions` (`timeoutMs`, `pollIntervalMs`) gives exact call-site parity with consumer expectations, rich `PelenAssertionError` diagnostics, and zero external dependencies.

### Hidden `<select>` Discovery Strategy

Consumer apps wrap `Select` in different containers (for example, raw `@pelen/kit/ui` renders `<div role="group">` containing an `aria-hidden="true"` wrapper with `<select>`, whereas custom wrappers may add `data-select-size` or alter roles). Hardcoding one wrapper attribute breaks other consumers.

**Decision (auto-approved):** Walk upward from the resolved trigger (`trigger.parentElement` upward). At each ancestor:
- Stop immediately if the ancestor contains more than one `[role="combobox"]` (prevents crossing into a neighbouring Select).
- Look first for `[aria-hidden="true"] select`, then fall back to `select` within that single-combobox ancestor.
This works uniformly for raw `@pelen/kit/ui` `Select`, custom wrappers, and minimal test fixtures without ever crossing into an adjacent Select.

## 3. Public API (`src/testing/ui-controls.ts`, re-exported from `src/testing/index.ts`)

All types and functions below are exported from `src/testing/ui-controls.ts` and re-exported from `src/testing/index.ts` under `// Section: UI controls`.

### Shared Types

```ts
export type OptionChoice = string | { readonly label: string | RegExp };

export interface SelectOptionEntry {
  readonly value: string;
  readonly label: string;
}

export interface SelectWaitOptions {
  /** Maximum total wait time in milliseconds for the helper call. @default 5000 */
  readonly timeoutMs?: number;
  /** Interval in milliseconds between polls. @default 50 */
  readonly pollIntervalMs?: number;
}
```

### Playwright-Compatible Structural Types

Method shorthand is used intentionally so real Playwright `Locator` and `Page` types satisfy these interfaces directly under strict TypeScript without casts.

```ts
export interface SelectOptionNodeLike {
  readonly textContent: string | null;
  readonly ownerDocument: {
    getElementById(id: string): { readonly textContent: string | null } | null;
  } | null;
  getAttribute(name: string): string | null;
}

export interface PlaywrightPageLike {
  readonly keyboard: {
    press(key: string): Promise<void>;
  };
  locator(selector: string): PlaywrightLocatorLike;
}

export interface PlaywrightLocatorLike {
  count(): Promise<number>;
  isEnabled(options?: { timeout?: number }): Promise<boolean>;
  getAttribute(name: string, options?: { timeout?: number }): Promise<string | null>;
  textContent(options?: { timeout?: number }): Promise<string | null>;
  click(options?: { timeout?: number }): Promise<void>;
  evaluateAll(
    pageFunction: (elements: SelectOptionNodeLike[]) => SelectOptionEntry[],
  ): Promise<SelectOptionEntry[]>;
  locator(selector: string): PlaywrightLocatorLike;
  getByRole(
    role: "option",
    options?: { name?: string | RegExp; exact?: boolean },
  ): PlaywrightLocatorLike;
  page(): PlaywrightPageLike;
}
```

### Playwright-Compatible Helpers

```ts
export function chooseOption(
  trigger: PlaywrightLocatorLike,
  choice: OptionChoice,
  options?: SelectWaitOptions,
): Promise<void>;

export function expectSelected(
  trigger: PlaywrightLocatorLike,
  expected: string | RegExp,
  options?: SelectWaitOptions,
): Promise<void>;

export function listOptions(
  trigger: PlaywrightLocatorLike,
  options?: SelectWaitOptions,
): Promise<SelectOptionEntry[]>;
```

### DOM Structural Types

```ts
export interface DomElementLike {
  readonly parentElement: DomElementLike | null;
  readonly textContent?: string | null;
  readonly disabled?: boolean;
  getAttribute(name: string): string | null;
  matches(selectors: string): boolean;
  querySelector(selectors: string): DomElementLike | null;
  querySelectorAll(selectors: string): ArrayLike<DomElementLike>;
}

export interface DomDocumentLike<E extends DomElementLike = DomElementLike> {
  querySelector(selectors: string): E | null;
}

export interface DomWindowLike {
  readonly document: DomDocumentLike;
  readonly Event: new (type: string, init?: { bubbles?: boolean }) => unknown;
}
```

### DOM Helpers

```ts
export function selectTrigger<E extends DomElementLike = DomElementLike>(
  doc: DomDocumentLike<E>,
  selector: string,
): E;

export function selectedValue(doc: DomDocumentLike, selector: string): string | null;

export function isSelectDisabled(doc: DomDocumentLike, selector: string): boolean;

export function selectOptions(doc: DomDocumentLike, selector: string): SelectOptionEntry[];

export function chooseSelectValue(win: DomWindowLike, selector: string, value: string): void;
```

## 4. Behavioral Specification & Edge Cases

### Shared Internals
- **Option validation:** `timeoutMs` defaults to `5000`; `pollIntervalMs` defaults to `50`. Negative or non-finite `timeoutMs`, or non-finite / `<= 0` `pollIntervalMs`, throws `RangeError`. `timeoutMs: 0` runs a single check per phase without sleeping.
- **Per-read timeout floor:** Playwright's default action timeout is unlimited, and `timeout: 0` also means unlimited. Before every attribute/text/enabled read on a locator, call `count()` (which never waits). When `count() > 0`, pass `{ timeout: Math.max(remainingMs, 1000) }` so reads never hang indefinitely and never fail prematurely with a 1ms Playwright timeout before our diagnostic error.
- **CSS string escaping (`cssString`):** Escape `"`, `\`, and ASCII control characters (`< 0x20` or `0x7f`) using CSS hex escapes (`\<hex> `) instead of `JSON.stringify` (where `\n` is invalid as a CSS newline escape). Used for both `[id=...]` and `[data-key=...]`.
- **Stateless RegExp matching:** Use `actual.search(expected) !== -1` instead of `expected.test(actual)` so global (`/g`) or sticky (`/y`) regexes do not flip across poll iterations.
- **Native Playwright rejections:** Action errors from Playwright (strict mode violations, intercepted clicks, closed pages) propagate unchanged.

### `openListbox` (internal)
1. Poll until `trigger.count() > 0` and `trigger.isEnabled({ timeout })` returns `true`. If `count() === 0` at deadline, throw `PelenAssertionError` (`expected: "enabled"`, `actual: "missing"`). If disabled at deadline, throw `PelenAssertionError` (`expected: "enabled"`, `actual: "disabled"`).
2. Read `aria-expanded` on `trigger`. If it is not `"true"`, call `trigger.click({ timeout })` once (never re-click, which would toggle it closed).
3. Poll until `aria-expanded === "true"`, `aria-controls` is a non-empty string, and `trigger.page().locator(\`[id=${cssString(controlsId)}]\`).count() > 0`. On deadline, throw `PelenAssertionError` (`expected: "open"`, `actual: "closed"`).
4. Return the resolved listbox locator.

### `chooseOption(trigger, choice, options?)`
1. Open the listbox via `openListbox(trigger, deadline, "chooseOption")`.
2. Build the option locator:
   - If `typeof choice === "string"`: `listbox.locator(\`[role="option"][data-key=${cssString(choice)}]\`)`.
   - Else (`{ label }`): `listbox.getByRole("option", { name: choice.label, exact: typeof choice.label === "string" })`.
3. Poll until `option.count() === 1` and `option.getAttribute("aria-disabled", { timeout }) !== "true"`.
   - If `count() === 0` or `count() > 1` at deadline, read available options from `listbox` for diagnostics and throw `PelenAssertionError` (`operator: "chooseOption"`, `expected: choice`, `actual: availableOptions`) leaving the listbox open for screenshot/trace debugging.
   - If `count() === 1` and `aria-disabled === "true"` at deadline, throw `PelenAssertionError` (`operator: "chooseOption"`, `expected: choice`, `actual: "disabled"`).
4. Click `option.click({ timeout })`.
5. Poll until `listbox.count() === 0` (absorbing close animations). On deadline, throw `PelenAssertionError` (`operator: "chooseOption"`, `expected: "closed"`, `actual: "open"`).

### `expectSelected(trigger, expected, options?)`
1. Poll until `trigger.count() > 0` and the trigger's selection matches `expected`:
   - Read `data-value` via `trigger.getAttribute("data-value", { timeout })`.
   - If `data-value !== null`, compare `data-value` verbatim against `expected` (source = `"data-value"`).
   - Otherwise, read `trigger.textContent({ timeout })`, collapse internal whitespace and trim (`(raw ?? "").replace(/\s+/g, " ").trim()`), and compare against `expected` (source = `"visible text"`).
   - String matching is exact (`actual === expected`); RegExp matching uses `actual.search(expected) !== -1`.
2. On deadline, throw `PelenAssertionError`:
   - `operator: "expectSelected"`, `expected`, `actual: lastValue` (`undefined` if trigger never appeared).
   - Message explicitly names the comparison source (e.g. `compared data-value attribute` vs `compared visible text; the trigger has no data-value attribute`) and timeout duration.

### `listOptions(trigger, options?)`
1. Open (or reuse already-open) listbox via `openListbox(trigger, deadline, "listOptions")`.
2. Evaluate options with a self-contained inline arrow passed to `listbox.locator('[role="option"]').evaluateAll(...)` (no outer closures or helper references, since Playwright serializes the function into the browser context):
   - `value`: `node.getAttribute("data-key") ?? ""`.
   - `label`: if `node.getAttribute("aria-labelledby")` is non-empty and `node.ownerDocument` exists, resolve each whitespace-separated id via `ownerDocument.getElementById(id)?.textContent?.trim()`, join non-empty parts with `" "`; fall back to `(node.textContent ?? "").replace(/\s+/g, " ").trim()`.
3. Press Escape via `trigger.page().keyboard.press("Escape")` and poll until `listbox.count() === 0`. On close failure, throw `PelenAssertionError` (`operator: "listOptions"`, `expected: "closed"`, `actual: "open"`).
4. Return the collected `SelectOptionEntry[]` (empty array `[]` when the listbox has no options).

### `selectTrigger(doc, selector)`
1. Call `doc.querySelector(selector)`.
   - If `null`, throw `PelenAssertionError` (`operator: "selectTrigger"`, `expected: selector`, `actual: null`, clear message: no element matched `selector`).
2. If `found.getAttribute("role") === "combobox"`, return `found`.
3. Otherwise call `found.querySelector('[role="combobox"]')`.
   - If `null`, throw `PelenAssertionError` (`operator: "selectTrigger"`, `expected: '[role="combobox"]'`, `actual: null`, clear message: matched `selector` but found no `[role="combobox"]` descendant).
4. Return the resolved combobox element (typed as `E`).

### `selectedValue(doc, selector)`
1. Resolve trigger via `selectTrigger(doc, selector)`.
2. Check `trigger.getAttribute("data-value")`. If `!== null`, return it verbatim.
3. Otherwise locate the hidden `<select>` via the upward single-combobox ancestor search. If not found, throw `PelenAssertionError` (`operator: "selectedValue"`, `expected: "select"`, `actual: null`).
4. Read `selectedIndex` and `options` on the hidden `<select>`:
   - If `selectedIndex < 0` or `options[selectedIndex]` is undefined, return `null`.
   - If `selectedIndex === 0` and the first option is the blank placeholder (`option.value === ""` and `(option.textContent ?? "").trim() === ""`), return `null`.
   - Otherwise return `option.value`.

### `isSelectDisabled(doc, selector)`
1. Resolve trigger via `selectTrigger(doc, selector)`.
2. Return `true` if any of:
   - `trigger.disabled === true` or `trigger.getAttribute("disabled") !== null`
   - `trigger.getAttribute("aria-disabled") === "true"`
   - An ancestor `<fieldset disabled>` exists, respecting the HTML `<legend>` exception: while walking `node = trigger.parentElement` upward with `child = previous node`, if `node.matches("fieldset[disabled]")` and `node.querySelector("legend") !== child`, return `true`.
3. Otherwise return `false`.

### `selectOptions(doc, selector)`
1. Resolve trigger via `selectTrigger(doc, selector)` and locate its hidden `<select>` (throwing `PelenAssertionError` with `operator: "selectOptions"` if absent).
2. Read options from `hiddenSelect.options` (falling back to `hiddenSelect.querySelectorAll("option")` for minimal mocks).
3. If the first option is a blank placeholder (`value === ""` and trimmed `textContent === ""`), omit only that leading option.
4. Map remaining options to `{ value, label }` where `label` is `(option.textContent ?? "").trim()`.

### `chooseSelectValue(win, selector, value)`
1. Check `isSelectDisabled(win.document, selector)`. If `true`, throw `PelenAssertionError` (`operator: "chooseSelectValue"`, `expected: "enabled"`, `actual: "disabled"`) without modifying the DOM.
2. Locate the hidden `<select>` (throwing `PelenAssertionError` with `operator: "chooseSelectValue"` if absent).
3. Find the matching non-placeholder `<option>` whose `value === value`.
   - If none matches, throw `PelenAssertionError` (`operator: "chooseSelectValue"`, `expected: value`, `actual: availableValues`) without modifying the DOM.
   - If the matched `<option>` is disabled (`option.disabled === true || option.getAttribute("disabled") !== null`), throw `PelenAssertionError` (`operator: "chooseSelectValue"`, `expected: "enabled"`, `actual: "disabled"`) without modifying the DOM.
4. Set `hiddenSelect.value = value` and dispatch `new win.Event("change", { bubbles: true })` via `hiddenSelect.dispatchEvent(...)`.

## 5. Testing, Conformance & Documentation Plan

- **`tests/testing/ui-controls.test.ts`** (Vitest `node` project):
  - Comprehensive Playwright helper unit tests using a deterministic fake `PlaywrightLocatorLike` state machine (already-open trigger not re-clicked, late open/close, disabled-then-enabled, missing/ambiguous/disabled option diagnostics, `data-value` vs visible text fallback, `/g` RegExp across polls, `aria-labelledby` vs `textContent` label extraction, CSS selector escaping for quotes/backslashes/newlines, `RangeError` for invalid timing options, per-read timeout floor `>= 1000`, native Playwright error propagation).
  - Compile-time type assignability assertions using `expectTypeOf` confirming real Playwright `Locator`/`Page` satisfy `PlaywrightLocatorLike`/`PlaywrightPageLike`, and DOM `Document`, `typeof window`, and jsdom `DOMWindow` satisfy `DomDocumentLike`/`DomWindowLike`.
- **`tests/testing/ui-controls.dom.test.ts`** (Vitest `dom` project, jsdom):
  - Real jsdom tests covering raw `[role="group"]` and wrapped markup, adjacent Selects (ensuring no cross-Select leakage), missing trigger / missing combobox / missing hidden `<select>`, leading blank placeholder vs real `""` value option, all `<fieldset disabled>` and `<legend>` exception cases, `aria-disabled="true"`, and verifying failed `chooseSelectValue` leaves DOM unchanged and dispatches no events.
- **`tests/ui/select-controls.test.tsx`** (Vitest `ui` project, real SolidJS `@pelen/kit/ui` `<Select>`):
  - Renders real `<Select>` (controlled, uncontrolled, disabled, with option descriptions, with disabled options) and verifies `selectTrigger`, `selectedValue`, `isSelectDisabled`, `selectOptions`, and `chooseSelectValue` end-to-end against real Kobalte `HiddenSelect` behavior.
- **`tests/runtimes/conformance.ts`**:
  - Add 3 DOM-free conformance cases (using inline fakes, zero DOM globals) for `chooseOption`, `expectSelected` mismatch (`PelenAssertionError`), and `selectedValue` hidden-select fallback so `npm run test:runtimes` verifies Node, Bun, and Deno (zero permissions) hermeticity.
- **`tests/public-api.test.ts`**:
  - Update the sorted `@pelen/kit/testing` export list (and snapshot if affected) with the 8 new runtime exports.
- **TSDoc + `@example` blocks**:
  - Full TSDoc following `docs/tsdoc-style.md` on every exported type and function, with runnable `@example` blocks importing only `@pelen/kit/testing` and containing zero forbidden UI peer strings.
- **Docs, Skills & Glossary**:
  - Update `skills/pelen-testing/SKILL.md` and run `npm run skills:write` to sync `src/skills/data.ts`.
  - Add `## Select controls` section to `site/content/testing.md`.
  - Add `Select Control Helper` term to `GLOSSARY.md` and update `@packageDocumentation` in `src/testing/index.ts`.

## 6. Assumptions

Derived from the prompt and codebase inspection under `auto-approve: true`:
1. Single-value combobox/listbox Select controls are targeted (multi-select keeps its listbox open after click).
2. `src/ui/primitives/select.tsx` is intentionally unchanged in this PR so UI rendering and Verification Matrix rows V2/V3/V4 remain unaffected.
3. Triggers are in the main frame (`trigger.page().locator(...)`) and carry `role="combobox"` with single-id `aria-controls`.
4. Virtualized option lists are out of scope (unmounted options cannot be queried in DOM).
