# UI Primitives Hardening Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the hardened `Select`, `Checkbox`, `Switch`, `Tabs`, `Dialog`, `Sheet`, and `Input` behaviors into `@pelen/kit/ui`, and give interactive controls 44px touch targets below Tailwind's `md` breakpoint (`768px`).

**Auto-approved:** auto-approve: true

**Architecture:** Two internal modules under `src/ui/primitives/` hold the shared logic: `touch-target.ts` (touch classes, overlay input and label classes, native disabled check) and `dialog-behavior.tsx` (opener focus capture/restore, initial focus, dismissal, close button base). Each primitive composes them. Neither helper module is exported from `src/ui/index.ts`, and public prop interfaces spell `"auto" | "compact"` inline. `DialogClose` and `DialogCloseProps` are the only new public exports.

**Tech Stack:** SolidJS 1.9, `@kobalte/core`, Tailwind v4, `class-variance-authority`, `tailwind-merge`, Vitest (`jsdom` + `vitest-axe`), Playwright.

**Spec:** `docs/specs/2026-12-25-ui-primitives-hardening-design.md`
**Branch:** `feat/ui-primitives-hardening`
**Risk Tier:** `T2`

---

## Execution Rules & Wave Checkpoints

- **Run Tasks 1 to 7 in order, never in parallel.** They share `tests/ui/primitives-hardening.test.tsx`, and later tasks import earlier helpers.
- Never write U+2014 (emdash) in code, comments, docs, or commit messages.
- Existing test assertions remain intact; only `tests/ui/__snapshots__/public-api.test.tsx.snap` changes (adding `"DialogClose"`).
- **TSDoc rules (`npm run docs:coverage`):** every exported symbol and every declared prop needs a doc comment, including quoted props (`"data-testid"`, `"aria-label"`, etc.). Exported components need a compiling `@example`. Run `npm run build` before `npm run docs:coverage`.

| Checkpoint | When | Reviewer |
| --- | --- | --- |
| Wave 1 | After Tasks 1 to 3 | One merged `task-reviewer` (`T2`) over Tasks 1-3: class geometry, accessible names, ID registry cleanup |
| Wave 2 | After Tasks 4 to 6 | One merged `task-reviewer` (`T2`) over Tasks 4-6: focus restore, `Select` state, call-site audit, docs sync |
| Final | After Phase 4/5/6.5 | `council` on the whole branch |

---

## Task 1: Touch target helper, Input, Button, IconButton

**Files:**
- Create: `src/ui/primitives/touch-target.ts`
- Modify: `src/ui/primitives/input.tsx`, `src/ui/primitives/button.tsx`, `src/ui/primitives/icon-button.tsx`
- Test (create): `tests/ui/primitives-hardening.test.tsx`

- [ ] **Step 1: Write the failing tests (`tester` red step)**

Create `tests/ui/primitives-hardening.test.tsx`:

```tsx
import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { Button, buttonVariants, IconButton, Input } from "../../src/ui/index.js";

describe("touch targets: Input, Button, IconButton", () => {
  it("adds a 44px mobile minimum by default and keeps desktop sizes", () => {
    render(() => (
      <>
        <Input aria-label="Name" />
        <Button>Save</Button>
        <Button size="icon" aria-label="Square">x</Button>
        <IconButton label="Copy">x</IconButton>
      </>
    ));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveClass("h-9", "max-md:min-h-11");
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toHaveClass("h-9", "max-md:min-h-11");
    expect(save).not.toHaveClass("max-md:min-w-11");
    for (const name of ["Square", "Copy"]) {
      expect(screen.getByRole("button", { name })).toHaveClass(
        "size-9",
        "max-md:min-h-11",
        "max-md:min-w-11",
      );
    }
  });

  it("drops the minimum when compact and never leaks the prop to the DOM", () => {
    render(() => (
      <>
        <Input aria-label="Name" touchTarget="compact" />
        <Button touchTarget="compact">Save</Button>
        <IconButton label="Copy" touchTarget="compact">x</IconButton>
      </>
    ));
    for (const element of [screen.getByRole("textbox"), ...screen.getAllByRole("button")]) {
      expect(element).not.toHaveClass("max-md:min-h-11");
      expect(element).not.toHaveAttribute("touchtarget");
    }
  });

  it("defaults extra small icon buttons to compact unless auto is explicit", () => {
    render(() => (
      <>
        <IconButton label="Dense" size="xs">x</IconButton>
        <IconButton label="Roomy" size="xs" touchTarget="auto">x</IconButton>
      </>
    ));
    expect(screen.getByRole("button", { name: "Dense" })).not.toHaveClass("max-md:min-h-11");
    expect(screen.getByRole("button", { name: "Roomy" })).toHaveClass(
      "size-6",
      "max-md:min-h-11",
      "max-md:min-w-11",
    );
  });

  it("keeps standalone buttonVariants geometry unchanged", () => {
    expect(buttonVariants()).not.toContain("max-md:");
    expect(buttonVariants({ touchTarget: "auto" })).toContain("max-md:min-h-11");
  });

  it("styles the native file selector button", () => {
    render(() => <Input type="file" aria-label="Upload" />);
    expect(screen.getByLabelText("Upload")).toHaveClass(
      "file:border-0",
      "file:bg-transparent",
      "file:text-sm",
      "file:font-medium",
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/primitives-hardening.test.tsx`
Expected: FAIL (missing `max-md:min-h-11` / `file:*` classes or leaked `touchtarget` attribute).

- [ ] **Step 3: Write minimal implementation**

Create `src/ui/primitives/touch-target.ts`:
```ts
/** Mobile touch target mode shared by interactive primitives. */
export type TouchTarget = "auto" | "compact";

const TOUCH_HEIGHT = "max-md:min-h-11";
const TOUCH_SQUARE = "max-md:min-h-11 max-md:min-w-11";

/** Returns the classes that keep a control at least 44px below the `md` breakpoint. */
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

/**
 * Visible label beside an overlay input. Links and buttons sit above the overlay.
 * A disabled label is raised as a whole because its opacity creates a stacking context.
 */
export const OVERLAY_LABEL_CLASS =
  "min-w-0 cursor-pointer select-none text-sm font-medium text-foreground data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 peer-disabled:relative peer-disabled:z-20 peer-disabled:cursor-not-allowed peer-disabled:opacity-50 [&_:is(a,button)]:relative [&_:is(a,button)]:z-20";
```

Update `src/ui/primitives/input.tsx`:
- Import `touchTargetClass` from `./touch-target.js`.
- Add `touchTarget?: "auto" | "compact"` with TSDoc to `InputProps`.
- Split `"touchTarget"` out of `props`, add `file:border-0 file:bg-transparent file:text-sm file:font-medium` and `touchTargetClass(local.touchTarget)`.

Update `src/ui/primitives/button.tsx`:
- Update `@param props` TSDoc on `buttonVariants` to mention `touchTarget`.
- Add `touchTarget: { auto: "max-md:min-h-11", compact: "" }` variant and `compoundVariants: [{ size: "icon", touchTarget: "auto", class: "max-md:min-w-11" }]` to `buttonVariants`.
- Add `touchTarget?: "auto" | "compact"` with TSDoc to `ButtonProps`, split `"touchTarget"` out, and pass `touchTarget: local.touchTarget ?? "auto"` to `buttonVariants(...)`.

Update `src/ui/primitives/icon-button.tsx`:
- Add `touchTarget?: "auto" | "compact"` with TSDoc to `IconButtonProps`, split `"touchTarget"` out, and pass `touchTarget={local.touchTarget ?? (local.size === "xs" ? "compact" : "auto")}` to `<Button>`.

- [ ] **Step 4: Verify**

Run: `npx vitest run tests/ui/primitives-hardening.test.tsx tests/ui/primitives-a.test.tsx && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/primitives/touch-target.ts src/ui/primitives/input.tsx src/ui/primitives/button.tsx src/ui/primitives/icon-button.tsx tests/ui/primitives-hardening.test.tsx
git commit -m "feat(ui): add responsive touch targets to Input, Button and IconButton"
```

---

## Task 2: Checkbox and Switch

**Files:**
- Modify: `src/ui/primitives/checkbox.tsx`, `src/ui/primitives/switch.tsx`
- Test: `tests/ui/primitives-hardening.test.tsx`

- [ ] **Step 1: Write the failing tests (`tester` red step)**

Import `userEvent` from `"@testing-library/user-event"`, `axe` from `"vitest-axe"`, `type JSX` from `"solid-js"`, `vi` from `"vitest"`, and `Checkbox, Switch` from `"../../src/ui/index.js"`, then append `describe.each([["Checkbox", Checkbox, "checkbox"], ["Switch", Switch, "switch"]])` covering:
- Full-row overlay input (`peer`, `absolute!`, `inset-0!`, `size-full!`, `opacity-0`, not `sr-only`) and root `relative isolate max-md:min-h-11`.
- Attribute forwarding (`id`, `name`, `value`, `title`, `data-testid`, `aria-describedby`) to the native input.
- `hideLabel` keeps accessible name via `sr-only`, removes `gap-*`, adds `max-md:min-w-11 max-md:justify-center`.
- Omitting `label` with `aria-label` renders no `<label>` and no `aria-labelledby`.
- Both `label` and `aria-label`: `aria-label` wins, no `aria-labelledby`, label renders as `<span>` with `labelClass`.
- `label` JSX evaluated once (`createMemo`).
- Ancestor `<fieldset disabled>` disables input, blocks clicks, and control carries `peer-disabled:opacity-50`.
- `touchTarget="compact"` omits `max-md:min-h-11` and `axe` passes on all states.
- `Checkbox` `align="start"` applies `items-start max-md:py-3` on root and `mt-0.5` on control.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/primitives-hardening.test.tsx`
Expected: FAIL on new Checkbox/Switch tests.

- [ ] **Step 3: Write minimal implementation**

Update `src/ui/primitives/checkbox.tsx` and `src/ui/primitives/switch.tsx` per spec sections 4.2 and 4.3:
- Optional `label?: JSX.Element`, `hideLabel?: boolean`, `labelClass?: string`, `touchTarget?: "auto" | "compact"`, `id`, `name`, `value`, `title`, `"data-testid"`, `"aria-label"`, `"aria-describedby"` (plus `align?: "center" | "start"` on `Checkbox`).
- `createMemo(() => props.label)` once; `SwitchFlow` / `Match` rendering `<Kobalte*.Label>` when `!props["aria-label"]`, plain `<span>` when `hasVisibleLabel() && props["aria-label"]`, or nothing.
- Full-row overlay `<Kobalte*.Input class={cn("peer", OVERLAY_INPUT_CLASS)} ... />` with `name`/`value` on Kobalte root and `id`/`title`/`data-testid`/`aria-label`/`aria-describedby` on `.Input`.
- Root `relative isolate inline-flex min-w-0 has-disabled:cursor-not-allowed`, `gap-2` (`Checkbox`) / `gap-2.5` (`Switch`) only when `hasVisibleLabel()`, `peer-disabled:opacity-50` on `.Control`.

- [ ] **Step 4: Verify**

Run: `npx vitest run tests/ui/primitives-hardening.test.tsx tests/ui/primitives-b.test.tsx && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/primitives/checkbox.tsx src/ui/primitives/switch.tsx tests/ui/primitives-hardening.test.tsx
git commit -m "feat(ui): harden Checkbox and Switch labels, hit areas and form attributes"
```

---

## Task 3: Tabs

**Files:**
- Modify: `src/ui/primitives/tabs.tsx`
- Test: `tests/ui/primitives-hardening.test.tsx`

- [ ] **Step 1: Write the failing tests (`tester` red step)**

Import `Tabs, TabsContent, TabsList, TabsTrigger` and append tests verifying:
- Active `TabsTrigger` has `aria-controls` matching `TabsContent`'s `id` (`encodeURIComponent` for values with spaces) on initial mount and after switching tabs; `TabsContent` has `aria-labelledby` matching `TabsTrigger`'s `id`; inactive trigger has no `aria-controls` when its panel is unmounted.
- Omitting `TabsContent` omits `aria-controls` on `TabsTrigger`.
- Explicit `id` and DOM/ARIA passthrough attributes (`title`, `data-testid`, `aria-label`) work on all 4 parts.
- Root has `min-w-0 max-w-full`; `TabsList` has `relative h-auto max-w-full overflow-x-auto` (not `h-9`); `TabsTrigger` has `min-h-7 max-md:min-h-11 transition-[color,background-color,box-shadow]` (not `transition-all`) and respects `touchTarget="compact"`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/primitives-hardening.test.tsx`
Expected: FAIL on initial `aria-controls`, panel ID, `h-9`, and `transition-all`.

- [ ] **Step 3: Write minimal implementation**

Update `src/ui/primitives/tabs.tsx` per spec section 4.4:
- Full DOM/ARIA passthrough interfaces (`TabsProps`, `TabsListProps`, `TabsTriggerProps`, `TabsContentProps`), adding `touchTarget?: "auto" | "compact"` on `TabsTriggerProps` and `"data-testid"?: string` on all four.
- Internal `TabsIdsContext` with `createIdRegistry()` (signal-backed `ReadonlyMap<string, string>` with ownership-checked `onCleanup`) and deterministic prefix `props.id ?? "tabs-" + createUniqueId()`.
- `TabsContent` uses `useTabsContext()` to register its `contentId` in `createRenderEffect` only when `isSelected() || props.forceMount`.
- `TabsTrigger` passes `id={triggerId()}` and `aria-controls={ids.contents.get(props.value)}` before `{...rest}` so explicit user overrides win.
- Layout & transition updates (`min-w-0 max-w-full`, `relative h-auto max-w-full overflow-x-auto [scrollbar-width:none]`, `transition-[color,background-color,box-shadow]`, `min-h-7`, `touchTargetClass(local.touchTarget)`).

- [ ] **Step 4: Verify**

Run: `npx vitest run tests/ui/primitives-hardening.test.tsx tests/ui/primitives-b.test.tsx && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/primitives/tabs.tsx tests/ui/primitives-hardening.test.tsx
git commit -m "feat(ui): link Tabs panels on mount and forward DOM attributes"
```

**Wave 1 Checkpoint (`T2`):** Run `npm run lint && npm run typecheck && npm run test`, then dispatch merged `task-reviewer` over Tasks 1-3 (`base..HEAD`).

---

## Task 4: Dialog and Sheet

**Files:**
- Create: `src/ui/primitives/dialog-behavior.tsx`
- Modify: `src/ui/primitives/touch-target.ts`, `src/ui/primitives/dialog.tsx`, `src/ui/primitives/sheet.tsx`, `src/ui/index.ts`
- Test: `tests/ui/primitives-hardening.test.tsx`, `tests/ui/__snapshots__/public-api.test.tsx.snap`

- [ ] **Step 1: Write the failing tests (`tester` red step)**

Import `fireEvent`, `waitFor`, `createSignal`, and `Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, Sheet, SheetClose, SheetContent, SheetTitle`, and append `describe.each` for `Dialog` and `Sheet` covering:
- Controlled open without a `Trigger` captures `document.activeElement` and restores focus on Escape close.
- `onCloseAutoFocus` calling `event.preventDefault()` skips focus restore.
- `initialFocus` by CSS selector (`"#second"`) and getter (`() => ...`), plus fallback to surface when target is disabled/missing.
- `dismissible={false}` blocks Escape and outside pointer-down dismissal and hides built-in close button while `<Close>Done</Close>` still closes.
- `hideCloseButton` overrides built-in close button independently of `dismissible`, and mobile close button has `max-md:min-h-11 max-md:min-w-11 max-md:right-2`.
- `DialogClose` / `SheetClose`: child text `"Done"` is the accessible name (no injected `aria-label="Close"`), empty `<Close />` defaults to `aria-label="Close"`, and `onClick` runs before closing.
- DOM passthroughs + `as` prop on Content, Title, and `DialogDescription`, plus `axe` check.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/primitives-hardening.test.tsx`
Expected: FAIL (`DialogClose` undefined; focus restore, `initialFocus`, `dismissible`, `"Done"` name failing).

- [ ] **Step 3: Write minimal implementation**

1. Add `isNativelyDisabled(element)` (checks `element.disabled === true` and walks ancestor `fieldset[disabled]` honoring `:scope > legend` exemption) to `src/ui/primitives/touch-target.ts`.
2. Create `src/ui/primitives/dialog-behavior.tsx` with `DialogDismissibleContentProps`, `createDialogContentBehavior`, and `DialogCloseButtonBase`.
3. Update `src/ui/primitives/dialog.tsx` (`DialogContentProps`, `DialogContent`, `DialogTitleProps`, `DialogDescriptionProps`, export `DialogClose` and `DialogCloseProps`).
4. Update `src/ui/primitives/sheet.tsx` (`SheetContentProps`, `SheetContent`, `SheetTitleProps`, `SheetCloseProps` TSDoc, `SheetClose` using `DialogCloseButtonBase`).
5. Export `DialogClose` and `DialogCloseProps` from `src/ui/index.ts`.

- [ ] **Step 4: Verify**

Run:
```bash
npx vitest run tests/ui/primitives-hardening.test.tsx tests/ui/primitives-b.test.tsx tests/ui/app-shell.test.tsx && npm run typecheck && npm run lint
npm run build && npx vitest run tests/ui/public-api.test.tsx -u
git diff tests/ui/__snapshots__/public-api.test.tsx.snap
```
Expected: PASS, and snapshot diff adds only `"DialogClose",`.

- [ ] **Step 5: Commit**

```bash
git add src/ui/primitives/dialog-behavior.tsx src/ui/primitives/touch-target.ts src/ui/primitives/dialog.tsx src/ui/primitives/sheet.tsx src/ui/index.ts tests/ui/primitives-hardening.test.tsx tests/ui/__snapshots__/public-api.test.tsx.snap
git commit -m "feat(ui): harden Dialog and Sheet focus, dismissal and close parts"
```

---

## Task 5: Select and Popover Width Clamp

**Files:**
- Modify: `src/ui/primitives/select.tsx`, `src/ui/tailwind.css`
- Test: `tests/ui/primitives-hardening.test.tsx`

- [ ] **Step 1: Write the failing tests (`tester` red step)**

Import `Select` and append tests covering:
- Replacing `options` array identity while open keeps listbox open and does not fire `onChange`.
- Re-picking selected option by click closes listbox with 0 `onChange` calls by default, and 1 call with `allowDuplicateSelectionEvents={true}`.
- Re-picking selected option via keyboard Enter closes listbox without `onChange`.
- Synchronous `options` rebuild inside `onChange` still closes listbox after picking a different option.
- `defaultOpen` and controlled `open` + `onOpenChange`.
- Trigger forwarding: `id`, `title`, `data-testid`, `aria-label`, `aria-describedby`, `aria-disabled`, `ref`, and reactive `data-value`.
- `HiddenSelect` `input` and `change` events do not bubble to ancestor `<form>` while `FormData` still submits the selected value.
- Unknown value fallback: default `${value} (unavailable)`, custom `formatUnknownValue`, empty `options` with `placeholder` shows placeholder, empty `options` without `placeholder` shows fallback.
- Ancestor `<fieldset disabled>` blocks opening, except inside its first `<legend>`.
- `size` (`xs`/`sm`/`md`), `variant="pill"`, `touchTarget` on trigger and options, `max-w-[calc(100vw-1rem)]` on content, and `axe` check.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/primitives-hardening.test.tsx`
Expected: FAIL on rebuild close, duplicate `onChange`, trigger attributes, hidden select bubbling, unknown value fallback, disabled fieldset, and sizes/pill.

- [ ] **Step 3: Write minimal implementation**

Update `src/ui/primitives/select.tsx` per spec section 4.1:
- All new props with complete TSDoc.
- `rebuilding` flag in `options` `createMemo` cleared in `queueMicrotask`, reactive `allowDuplicateSelectionEvents={acceptsRepick()}`.
- Controlled/uncontrolled value + open state owned by `Select`, `isNativelyDisabled(triggerElement)` check in `handleOpenChange`.
- `<div class="contents" ref={isolateFormEvents}><KobalteSelect.HiddenSelect /></div>`.
- Trigger attributes, `ref`, `data-value={currentValue() ?? ""}`, sizes (`xs`/`sm`/`md`), `variant="pill"`, `touchTargetClass` on trigger and items, `max-w-[calc(100vw-1rem)]` on `KobalteSelect.Content`.
Update `src/ui/tailwind.css` to clamp `[data-popper-positioner] { max-width: calc(100vw - 1rem); }`.

- [ ] **Step 4: Verify**

Run: `npx vitest run tests/ui && npm run typecheck && npm run lint`
Expected: PASS across all UI tests.

- [ ] **Step 5: Commit**

```bash
git add src/ui/primitives/select.tsx src/ui/tailwind.css tests/ui/primitives-hardening.test.tsx
git commit -m "feat(ui): harden Select state, trigger attributes and popup width"
```

---

## Task 6: Call-site Audit and Docs / Skills / Glossary / Matrix Sync

**Files:**
- Modify: dense call sites identified by audit in `src/ui/`, `demo/`, `site/` (including `LanguagePicker` if needed)
- Modify: `skills/pelen-ui/SKILL.md`, `src/skills/data.ts` (generated via `npm run skills:write`), `site/content/components.json`, `GLOSSARY.md`
- Check: `scripts/lib/verification-matrix.mjs`
- Test: `tests/ui/primitives-hardening.test.tsx`

- [ ] **Step 1: Audit call sites and add guard tests**

Search `src/ui`, `demo`, `site/src` for dense `Button` (`variant="link"`, `size="sm"`), `IconButton`, `Input`, `Select`, `Checkbox`, `Switch`, `TabsTrigger`, `SheetClose`, and `allowDuplicateSelectionEvents`. Add tests for any `src/ui` call sites kept compact (including `LanguagePicker`).

- [ ] **Step 2: Apply audit fixes and sync docs**

- Pass `touchTarget="compact"` only on dense call sites where 44px breaks mobile layout.
- Update `skills/pelen-ui/SKILL.md` and run `npm run skills:write`.
- Update `site/content/components.json` descriptions for the 9 updated primitives.
- Add `Touch Target` to `GLOSSARY.md` next to `UI Primitive`.
- Check `npm run verify:plan` to confirm `src/ui/primitives/touch-target.ts` and `src/ui/primitives/dialog-behavior.tsx` are classified (update `scripts/lib/verification-matrix.mjs` + `npm run matrix:write` only if unclassified).

- [ ] **Step 3: Verify**

Run:
```bash
npm run build && npm run docs:coverage && npm run docs:check
npm run lint && npm run typecheck && npm run test
npx vitest run tests/site tests/skills
npm run site:build && npm run guard:bundle -- --bundle site/dist
npm run verify:plan
```
Expected: ALL PASS.

- [ ] **Step 4: Commit**

```bash
git add <audited files> skills/pelen-ui/SKILL.md src/skills/data.ts site/content/components.json GLOSSARY.md tests/ui/primitives-hardening.test.tsx
git commit -m "docs(ui): sync skills, glossary and dense mobile call sites"
```

**Wave 2 Checkpoint (`T2`):** Dispatch merged `task-reviewer` over Tasks 4-6 (`wave1-head..HEAD`).

---

## Task 7: Browser Verification & Verification Matrix (Phase 4)

**Files:**
- Create (gitignored, never committed): `demo/.verify/adhoc/ui-primitives-hardening.e2e.ts`

- [ ] **Step 1: Write ad-hoc Playwright geometry spec**

Using `import { expect, test } from "../../../tests/e2e/fixture.js"` (per `pelen-demo-e2e`), verify real layout on live demo surfaces (`tasks`, `eval`, `settings`):
- 44px mobile touch height at 390px and <=36.5px desktop height at 1280px for `Select`, `Checkbox`/`Switch`, `TabsTrigger`.
- `.check()` and `.uncheck()` without `force` on overlay inputs.
- Ancestor `<fieldset disabled>` blocks overlay input and `Select` (with first-`<legend>` exemption).
- Long option label in `Select` never overflows 390px viewport.
- Link inside a `Checkbox` label is clickable without toggling the checkbox.

- [ ] **Step 2: Run full Verification Matrix**

Run all planned rows from `npm run verify:plan`:
- V0: `npm run guard`, `npm run lint`, `npm run build && npm run docs:check`
- V1: `npm run typecheck`, `npm run test`, `npm run docs:coverage`
- V2 + V3 (+ V4 if selected): `npm run verify:demo -- --surface ... --shots --before --adhoc demo/.verify/adhoc/ui-primitives-hardening.e2e.ts` (and `--record` if V4 selected)
- V6: `npx vitest run tests/site tests/skills`, `npm run site:build`, `npm run guard:bundle -- --bundle site/dist`
- V8: `npm run verify:package`
- Inspect every V3 screenshot (and V4 keyframes if generated) with `read_file`, write `demo/.verify/pr.md`, run `npm run verify:publish-media`, and confirm `npm run verify:check` passes!
