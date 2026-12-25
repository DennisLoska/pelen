# UI Primitives Hardening: Core Kobalte Primitives and Responsive Touch Targets

- Status: approved (`auto-approve: true`, trigger phrase: "auto-approve: true, skip all approval gates; user explicitly authorized full autonomy with no pauses")
- Date: 2026-12-25
- Branch: `feat/ui-primitives-hardening`
- Risk Tier: `T2`

## 1. Purpose, constraints, success criteria

### 1.1 Purpose

Telos currently wraps `@pelen/kit/ui` primitives in local adapters that patch attributes after mount, force overlay inputs with descendant selectors, guard `Select` rebuilds, and restore `Dialog` focus. This work moves those hardened behaviors directly into `@pelen/kit/ui` so consumers need no wrappers, and gives interactive controls 44px touch targets below Tailwind's `md` breakpoint (`768px`).

### 1.2 Constraints

- `src/ui` imports only `themes`, `chat`, `system`, `eval` (clients) and UI optional peers (`solid-js`, `@kobalte/core`, `clsx`, `tailwind-merge`, `class-variance-authority`). No new dependencies.
- Existing tests stay green without weakening assertions, except `tests/ui/__snapshots__/public-api.test.tsx.snap`, which gains `DialogClose`.
- Every new public export and prop carries TSDoc conforming to `docs/tsdoc-style.md` (`npm run docs:coverage`).
- Tailwind class names are complete literals because `src/ui/tailwind.css` scans `./` via `@source "./"`.
- `hideLabel` on `Checkbox` and `Switch` keeps the same prop name and behavior as PR #354 (visually hides label via `sr-only` and drops root `gap-2` when no visible label is rendered).
- Zero emdashes (U+2014) anywhere in prose, code, comments, or commit messages.

### 1.3 Success criteria

1. Consumers (including Telos) can drop their `Select`, `Checkbox`, `Switch`, `Tabs`, `Dialog`, `Sheet`, and `Input` workarounds and pass plain props directly to `@pelen/kit/ui`.
2. Replacing `options` while a `Select` is open leaves it open without firing `onChange`. Re-picking the already-selected option via click or Enter closes the menu without firing duplicate `onChange` (unless `allowDuplicateSelectionEvents={true}`).
3. Playwright `.check()` and `.uncheck()` work on `Checkbox` and `Switch` without `force`, and ancestor `<fieldset disabled>` blocks interaction on `Checkbox`, `Switch`, and `Select` (honoring HTML's first-`<legend>` exemption).
4. The active `TabsTrigger` has a valid `aria-controls` linked to its `TabsContent` `id` on initial mount before any tab switch (and omits `aria-controls` when no matching panel exists).
5. A controlled `Dialog` or `Sheet` without a `Trigger` captures and restores focus to its opener on close, supports `initialFocus`, `dismissible`, `hideCloseButton`, and exports `DialogClose`.
6. At 390px, `"auto"` controls are at least 44px tall and `Select` popups never overflow the viewport. At 768px and wider (`md:`), default geometry is unchanged.

### 1.4 Non-goals

- Touch target changes on `Textarea`, `DropdownMenu`, `Popover`, or `LanguagePicker`.
- `required`, `readOnly`, or `indeterminate` on `Checkbox` and `Switch`.
- An `alertdialog` role or multi-select mode.

## 2. Assumptions and decisions

### 2.1 Assumptions

- A1. "Mobile" means below Tailwind `md` (`768px`, i.e. `max-md:`), not `pointer: coarse`.
- A2. PR #354's `hideLabel` visually hides the label (`sr-only`), preserves it as the accessible name, and removes root `gap-2` when no visible label is shown.
- A3. Consumers import `@pelen/kit/ui/tailwind.css` as documented.
- A4. Consumers read `Select` changes via `onChange`, not via a bubbling form `change` event from `HiddenSelect`.

### 2.2 Accessible name rules

| Primitive | `label` only | `aria-label` only | Both |
| --- | --- | --- | --- |
| `Select` | label names it | `aria-label` names it | visible label wins (current documented behavior) |
| `Checkbox`, `Switch` | label names it | `aria-label` names it | `aria-label` wins; label renders as a visual `<span>` so no dangling `aria-labelledby` is attached |

### 2.3 Default touch target

`"auto"` everywhere (`Input`, `Button`, `IconButton`, `Select`, `Checkbox`, `Switch`, `TabsTrigger`), except `IconButton` with `size="xs"`, which defaults to `"compact"` unless `touchTarget="auto"` is explicitly passed.

### 2.4 Design refinements (verified against existing tests and Kobalte)

- **D1. Use `h-9 max-md:min-h-11` (base desktop height + `max-md:min-h-11`) instead of `h-auto min-h-11 md:min-h-0 md:h-9`.** Rendered heights are identical because CSS `min-height` always overrides a smaller `height` (and `max-md:` applies only below `768px`, so at `md` and above `min-height` is unset and `h-9` applies cleanly without conflict). This preserves existing unit tests that assert `h-9`, `h-8`, and `size-9` tokens, and lets consumers override desktop height with `class="h-7"` without colliding with an unoverridable `md:h-9`.
- **D2. Overlay input classes use Tailwind v4 `!` suffix.** Verified in `@kobalte/core`: `CheckboxInput` and `SwitchInput` set `style={combineStyle(visuallyHiddenStyles, local.style)}`, which overrides non-important utilities. Using Tailwind v4 `!` utilities (`absolute! inset-0! z-10 m-0! size-full! cursor-pointer opacity-0 [clip:auto]! [clip-path:none]! disabled:cursor-not-allowed`) overrides Kobalte's inline styles cleanly.
- **D3. `data-value` reflects current value (controlled or uncontrolled).** Controlled selects stamp `props.value ?? ""`; uncontrolled selects stamp the real selected value instead of always `""`.
- **D4. Empty `options` with a `placeholder` displays the placeholder, not `(unavailable)`.** An empty list usually indicates loading options. When `options` is non-empty (or no `placeholder` is provided) and `value` is non-empty and absent from `options`, `formatUnknownValue` renders (default `${value} (unavailable)`).

### 2.5 Confirmed Kobalte internals (verified against installed `@kobalte/core`)

- **K1 (Select):** `SelectBase` passes `allowDuplicateSelectionEvents: () => access(local.allowDuplicateSelectionEvents)`, read lazily inside `createSingleSelectListState`. Guarding via a reactive getter `() => !rebuilding` works cleanly.
- **K2 (Dialog):** `@kobalte/core/dialog` exports `useDialogContext()`, exposing `isOpen()`, `triggerRef()`, `modal()`, and `close()`.
- **K3 (Popper):** `PopperPositioner` sets inline `"min-width": "max-content"` on `[data-popper-positioner]`. Therefore both `[data-popper-positioner] { max-width: calc(100vw - 1rem); }` in `src/ui/tailwind.css` AND `max-w-[calc(100vw-1rem)]` on `KobalteSelect.Content` are required so intrinsic width never exceeds the viewport.
- **K4 (Checkbox / Switch):** Both `CheckboxInput` and `SwitchInput` read `name` from `formControlContext.name()` and `value` from `context.value()`, so `name` and `value` pass to `<KobalteCheckbox>` / `<KobalteSwitch>` roots while `id`, `title`, `data-testid`, `aria-label`, and `aria-describedby` pass to `.Input`.
- **K5 (Tabs):** `TabsTrigger` and `TabsContent` spread `{...others}` after Kobalte's `aria-controls` / `aria-labelledby`, so explicit attributes passed before `{...rest}` work cleanly and user props in `rest` override defaults.
- **K6 (DialogClose / SheetClose):** `KobalteDialog.CloseButton` unconditionally sets `aria-label={local["aria-label"] || context.translations().dismiss}` (`"Close"`), which overrides child text like `<DialogClose>Done</DialogClose>`. Both `DialogClose` and `SheetClose` therefore render a native `<button type="button">` wired to `useDialogContext().close()`, passing `aria-label={local["aria-label"] ?? (hasChildren ? undefined : "Close")}` (or preserving explicit `aria-label`).

## 3. Approaches

| Approach | Pros | Cons |
| --- | --- | --- |
| A. Inline in each primitive | Zero new internal files | Duplicates Dialog/Sheet focus + dismissible logic and overlay/touch classes across 7+ files; copies drift |
| B. Two small internal helper modules (**recommended**) | Single source of truth for touch targets, overlay input, and Dialog/Sheet behavior; zero new public API exports; primitives remain concise | Two internal files (`touch-target.ts`, `dialog-behavior.ts`) under `src/ui/primitives/` |
| C. Wrapper layer around current primitives | Leaves existing files untouched | Reproduces Telos's problem: post-mount attribute patching, extra DOM wrappers, two layers per primitive |

**Chosen approach: B (auto-approved).** Neither helper module is exported from `src/ui/index.ts`. Public prop interfaces spell out `"auto" | "compact"` inline so no unexported helper type leaks into generated `.d.ts` files.

### Internal helper 1: `src/ui/primitives/touch-target.ts`

```ts
export type TouchTarget = "auto" | "compact";

const TOUCH_HEIGHT = "max-md:min-h-11";
const TOUCH_SQUARE = "max-md:min-h-11 max-md:min-w-11";

export function touchTargetClass(
  mode: TouchTarget | undefined,
  shape: "row" | "square" = "row",
): string | undefined {
  if (mode === "compact") return undefined;
  return shape === "square" ? TOUCH_SQUARE : TOUCH_HEIGHT;
}

/** Stretches Kobalte's visually hidden input over its row. `!` beats Kobalte's inline styles. */
export const OVERLAY_INPUT_CLASS =
  "absolute! inset-0! z-10 m-0! size-full! cursor-pointer opacity-0 [clip:auto]! [clip-path:none]! disabled:cursor-not-allowed";
```

### Internal helper 2: `src/ui/primitives/dialog-behavior.ts`

Exports `DialogDismissibleContentProps`, `createDialogContentBehavior(props)`, and `DialogCloseButtonBase` (shared by `DialogClose` and `SheetClose`).

## 4. Per-primitive design

### 4.1 Select (`src/ui/primitives/select.tsx` + `src/ui/tailwind.css`)

**New props on `SelectProps`:**
- `open?: boolean` - controlled open state.
- `defaultOpen?: boolean` - initial uncontrolled open state (`false`).
- `formatUnknownValue?: (value: string) => string` - fallback label when `value` is non-empty and absent from `options` (default `` `${value} (unavailable)` ``).
- `size?: "xs" | "sm" | "md"` - trigger size scale (default `"md"`, or `"sm"` when `variant="pill"` and `size` is omitted).
- `variant?: "default" | "pill"` - visual style (default `"default"`).
- `touchTarget?: "auto" | "compact"` - mobile 44px touch target mode (default `"auto"`).
- `id?: string`, `title?: string`, `"data-testid"?: string`, `"aria-label"?: string` (keeping `ariaLabel` as backward-compatible alias), `"aria-describedby"?: string`, `"aria-disabled"?: boolean | "true" | "false"`, `ref?: HTMLButtonElement | ((element: HTMLButtonElement) => void)` - all forwarded directly to `KobalteSelect.Trigger` (`[role="combobox"]`), along with `data-value={currentValue() ?? ""}`. `class` stays on the root, which adds `relative min-w-0`.

**Options rebuild guard:**
Track a synchronous `rebuilding` flag inside a `createMemo` over `props.options`, cleared in `queueMicrotask(() => { rebuilding = false; })`. Pass `allowDuplicateSelectionEvents={acceptsRepick()}` where `const acceptsRepick = () => !rebuilding;` (must be a function call in JSX so Solid makes it reactive). During rebuild, Kobalte does not emit a duplicate selection event and does not close the menu. Outside rebuild, Kobalte accepts re-picks so clicking or pressing Enter on the already-selected option closes the menu; `handleChange` filters out duplicate `onChange` emissions unless `props.allowDuplicateSelectionEvents === true`.

Note: `allowDuplicateSelectionEvents` default changes from `true` to `false` for `onChange` notifications while keeping re-pick menu-close behavior.

**Open state & `<fieldset disabled>`:**
Own internal open signal (`const [internalOpen, setInternalOpen] = createSignal(props.defaultOpen ?? false);`, `isOpen = () => props.open ?? internalOpen()`). In `handleOpenChange(next)`: if `next && isNativelyDisabled(triggerEl)` return early without opening. `isNativelyDisabled(el)` checks `el.matches(":disabled")` and falls back to `closest("fieldset[disabled]")` while respecting HTML's first-`<legend>` exemption (`fieldset.querySelector(":scope > legend")` containing `el`).

**HiddenSelect event isolation:**
Wrap `<KobalteSelect.HiddenSelect />` in `<div class="contents" ref={...}>` and attach native `input` and `change` listeners calling `e.stopPropagation()` (cleaned up via `onCleanup`), because Solid's delegated `onInput` runs at document level after ancestor form listeners.

**Unknown value fallback:**
When `currentValue()` is non-empty and not found in `options()`, and either `options().length > 0` or `!props.placeholder`, render `(props.formatUnknownValue ?? defaultFormatUnknownValue)(val)` in the truncating muted span.

**Sizes, pill variant, and popup clamp:**
- `md`: `h-9 px-3 py-1 text-sm`
- `sm`: `h-8 px-2 py-1 text-xs`
- `xs`: `h-7 px-1.5 py-0 text-[11px]`
- `pill` (merged after size): `rounded-full border-border bg-muted px-3 py-0 text-xs font-medium shadow-none hover:bg-accent hover:text-accent-foreground`
- Apply `touchTargetClass(props.touchTarget)` to both `KobalteSelect.Trigger` and each `KobalteSelect.Item` (`[role="option"]`).
- In `src/ui/tailwind.css`, add:
  ```css
  [data-popper-positioner] {
    max-width: calc(100vw - 1rem);
  }
  ```
  and add `max-w-[calc(100vw-1rem)]` on `KobalteSelect.Content`.

### 4.2 Checkbox (`src/ui/primitives/checkbox.tsx`)

**Props:** Make `label?: JSX.Element` optional. Add `hideLabel?: boolean`, `labelClass?: string`, `align?: "center" | "start"` (default `"center"`), `touchTarget?: "auto" | "compact"` (default `"auto"`), `id?: string`, `name?: string`, `value?: string`, `title?: string`, `"data-testid"?: string`, `"aria-label"?: string`, `"aria-describedby"?: string`.

**Structure & accessibility:**
- Resolve `props.label` once via `createMemo(() => props.label)` to avoid duplicate JSX instantiation.
- `hasVisibleLabel = () => Boolean(resolvedLabel()) && !props.hideLabel`.
- Root (`KobalteCheckbox`): receives `name`, `value`, `checked`, `defaultChecked`, `onChange`, `disabled`; classes include `relative isolate inline-flex min-w-0 has-disabled:cursor-not-allowed`, `hasVisibleLabel() && "gap-2"`, alignment (`items-center` vs `items-start`), and touch target (`touchTargetClass(props.touchTarget, hasVisibleLabel() ? "row" : "square")`, plus `max-md:justify-center` when no visible label and `max-md:py-3` when `align === "start"` and touch target is auto).
- Input (`KobalteCheckbox.Input`): `class={cn("peer", OVERLAY_INPUT_CLASS)}` and receives `id`, `title`, `data-testid`, `aria-label`, `aria-describedby`.
- Control (`KobalteCheckbox.Control`): add `peer-disabled:opacity-50` alongside `data-[disabled]` styles so disabled fieldsets dim it too; add `mt-0.5` when `align === "start"`.
- Label rendering:
  - `resolvedLabel() && !props["aria-label"]`: `<KobalteCheckbox.Label>` (`sr-only` when `hideLabel`, otherwise visible with `min-w-0 peer-disabled:opacity-50 [&_:is(a,button)]:relative [&_:is(a,button)]:z-20` + `props.labelClass`).
  - `resolvedLabel() && props["aria-label"] && !props.hideLabel`: plain `<span>` with the visible label classes (so Kobalte registers no `aria-labelledby` and `aria-label` wins cleanly).
  - Otherwise: omit label element.

### 4.3 Switch (`src/ui/primitives/switch.tsx`)

Same structure, label handling (`createMemo`, `hideLabel`, `labelClass`, `aria-label` precedence, link z-index), overlay input, disabled fieldset dimming (`peer-disabled:opacity-50`), and `touchTarget` rules as `Checkbox`, using `KobalteSwitch` parts. Keeps `gap-2.5` when a visible label is rendered. Does not add `align`.

### 4.4 Tabs (`src/ui/primitives/tabs.tsx`)

- **Passthrough types:**
  - `TabsProps extends Omit<JSX.HTMLAttributes<HTMLDivElement>, "onChange">` + `"data-testid"?: string`
  - `TabsListProps extends JSX.HTMLAttributes<HTMLDivElement>` + `"data-testid"?: string`
  - `TabsTriggerProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement>` + `"data-testid"?: string`, `touchTarget?: "auto" | "compact"`
  - `TabsContentProps extends JSX.HTMLAttributes<HTMLDivElement>` + `"data-testid"?: string`
- **Layout & motion:**
  - `Tabs`: add `min-w-0 max-w-full`.
  - `TabsList`: replace `h-9` with `relative h-auto max-w-full overflow-x-auto [scrollbar-width:none]`.
  - `TabsTrigger`: replace `transition-all` with `transition-[color,background-color,box-shadow]`, add `min-h-7` and `touchTargetClass(local.touchTarget)`.
- **Initial `aria-controls` & `aria-labelledby`:**
  - `Tabs` creates an internal context with `prefix = () => local.id ?? generatedPrefix` (`"tabs-" + createUniqueId()`) and two reactive signal-backed maps (`contentIds`, `triggerIds`) with `registerContent(value, id)` / `registerTrigger(value, id)` helpers.
  - Default IDs use `encodeURIComponent(value)` so values containing spaces never produce invalid IDREFs.
  - `TabsContent` computes `resolvedId = () => local.id ?? `${prefix}-content-${encodeURIComponent(local.value)}``, registers it in `createRenderEffect` (with ownership-checked cleanup), and passes `id={resolvedId()}` and `aria-labelledby={triggerId()}` before `{...rest}` so explicit user overrides win.
  - `TabsTrigger` registers its `resolvedId` similarly and passes `id={resolvedId()}` and `aria-controls={contentId()}` (undefined when no matching `TabsContent` is registered) before `{...rest}`.

### 4.5 Dialog & Sheet (`src/ui/primitives/dialog.tsx`, `src/ui/primitives/sheet.tsx`, `src/ui/primitives/dialog-behavior.ts`)

- **Passthrough & new props on `DialogContentProps` and `SheetContentProps`:**
  - Extend `JSX.HTMLAttributes<HTMLDivElement>`.
  - Add `initialFocus?: string | (() => HTMLElement | null | undefined)`, `dismissible?: boolean` (default `true`), `hideCloseButton?: boolean` (default `!dismissible`), `as?: ValidComponent`, `"data-testid"?: string`, `onOpenAutoFocus`, `onCloseAutoFocus`, `onEscapeKeyDown`, `onPointerDownOutside`, `onInteractOutside`.
- **`DialogTitleProps` & `SheetTitleProps`:** extend `JSX.HTMLAttributes<HTMLHeadingElement>`, add `as?: ValidComponent`, `"data-testid"?: string`.
- **`DialogDescriptionProps`:** extend `JSX.HTMLAttributes<HTMLParagraphElement>`, add `as?: ValidComponent`, `"data-testid"?: string`.
- **Shared `createDialogContentBehavior(props)`:**
  - Uses `useDialogContext()` from `@kobalte/core/dialog`.
  - Captures `document.activeElement` (when `instanceof HTMLElement` and not `document.body`) in `createComputed` on the `false -> true` transition of `dialogContext.isOpen()`.
  - `onOpenAutoFocus`: calls user callback first; if `!event.defaultPrevented && props.initialFocus !== undefined`, calls `event.preventDefault()`, captures `contentEl = event.currentTarget`, and schedules `setTimeout(..., 0)` (cleaned up via `onCleanup`) to resolve selector (inside `contentEl` first, then `document`) or getter; if missing, disconnected, or disabled, falls back to `contentEl.focus({ preventScroll: true })`.
  - `onCloseAutoFocus`: calls user callback first; if `event.defaultPrevented`, `dialogContext.triggerRef()`, `!opener?.isConnected`, or focus is already on a non-body element outside the closing content, does nothing; otherwise prevents default and calls `opener.focus({ preventScroll: true })`.
  - `onEscapeKeyDown`, `onPointerDownOutside`, `onInteractOutside`: call user callback first; if `props.dismissible === false`, call `event.preventDefault()`.
- **Close button:** conditionally rendered via `<Show when={!(local.hideCloseButton ?? local.dismissible === false)}>`, with mobile 44px touch target (`max-md:min-h-11 max-md:min-w-11 max-md:right-2 max-md:top-2`).
- **`DialogClose` & `SheetClose`:** export `DialogClose` and `DialogCloseProps` from `src/ui/primitives/dialog.tsx` and `src/ui/index.ts`. Render a `<button type="button">` bound to `useDialogContext().close()` that preserves child text as the accessible name (defaulting `aria-label="Close"` only when no children and no `aria-label` are passed).

### 4.6 Input, Button, IconButton (`src/ui/primitives/{input,button,icon-button}.tsx`)

- **`Input`:** add `touchTarget?: "auto" | "compact"` (split out before DOM spread), apply `touchTargetClass(local.touchTarget)` alongside `h-9`, and add `file:border-0 file:bg-transparent file:text-sm file:font-medium`.
- **`Button` & `buttonVariants`:** add `touchTarget: { auto: "max-md:min-h-11", compact: "" }` variant + compound variant `{ size: "icon", touchTarget: "auto", class: "max-md:min-w-11" }` to `buttonVariants` (no default on `buttonVariants` so standalone `buttonVariants()` link callers keep existing geometry; `Button` defaults `touchTarget` to `"auto"`).
- **`IconButton`:** add `touchTarget?: "auto" | "compact"`, defaulting to `size === "xs" ? "compact" : "auto"`, applying `touchTargetClass(resolvedTouchTarget, "square")`.

### 4.7 Call-site audit

Audit dense mobile call sites across `src/ui/`, `demo/`, and `site/` (chat composer, session list cards, inline `variant="link"` buttons, dense tables/pills) and pass `touchTarget="compact"` only where 44px would break layout.

## 5. Verification, Testing, and Docs Sync

- **Unit tests (TDD red-first):** Create `tests/ui/primitives-hardening.test.tsx` covering all 6 requirement groups + axe checks. Update `tests/ui/__snapshots__/public-api.test.tsx.snap` for `DialogClose`.
- **Browser verification (`demo/` + Playwright):** Run `npm run verify:demo` with V2 journeys, V3 `--shots --before` across planned surfaces (1280px and 390px, light and dark), V4 `--record` if triggered by `Tabs` transition / `Dialog` focus motion, plus an ad-hoc Playwright spec verifying real layout geometry (44px touch targets at 390px, `Checkbox`/`Switch` `.check()` without `force`, `<fieldset disabled>`, and `Select` popup width clamping at 390px). Inspect every screenshot and publish via `npm run verify:publish-media`.
- **Docs & skills sync:**
  - `skills/pelen-ui/SKILL.md` + `npm run skills:write` (updates `src/skills/data.ts`)
  - `site/content/components.json`
  - `GLOSSARY.md` (add `Touch Target` under UI concepts)
  - `scripts/lib/verification-matrix.mjs` (verify `src/ui/primitives/{touch-target,dialog-behavior}.ts` are classified cleanly; run `npm run matrix:write` if updated)
- **Full gates:** `npm run guard`, `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`, `npm run docs:coverage`, `npm run docs:check`, `npm run site:build`, `npm run guard:bundle -- --bundle site/dist`, `npm run verify:package`, `npm run verify:check`.
