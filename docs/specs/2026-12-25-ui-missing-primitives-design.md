# Missing UI Primitives Design Spec

- **Status:** Auto-approved
- **Date:** 2026-12-25
- **Auto-approve:** auto-approve: true ("auto-approve: true, skip all approval gates; user explicitly authorized full autonomy with no pauses")
- **Branch:** `feat/ui-missing-primitives`
- **Risk tier:** `T2` (standard)

## Purpose & Scope

Add six missing form, selection, and container UI primitives to `@pelen/kit/ui` with zero new npm dependencies, matching existing `@pelen/kit/ui` semantic token styling, `@kobalte/core` accessibility semantics, TSDoc coverage, docs-sync gates, and responsive 390 px mobile touch targets:

1. `Combobox` (`src/ui/primitives/combobox.tsx`)
2. `ScrollArea` and `ScrollBar` (`src/ui/primitives/scroll-area.tsx` + `src/ui/tailwind.css`)
3. `RadioGroup`, `RadioGroupItem`, and `RadioInput` (`src/ui/primitives/radio-group.tsx`)
4. `Slider` and `RangeInput` (`src/ui/primitives/slider.tsx`)
5. `ColorInput` (`src/ui/primitives/color-input.tsx`)
6. `FileInput` and `FileDropzone` (`src/ui/primitives/file-input.tsx`)

## Constraints

- Zero new npm dependencies (`@kobalte/core@^0.13.15` already provides `combobox`, `radio-group`, `slider`, and `file-field`).
- Do NOT edit `select.tsx`, `checkbox.tsx`, `switch.tsx`, `tabs.tsx`, `dialog.tsx`, `sheet.tsx`, `input.tsx`, `button.tsx`, or `src/ui/media/*` (owned by sibling parallel waves).
- Strict `@pelen/kit/ui` import boundaries: import only from `solid-js`, `@kobalte/core/*`, `../cn.js`, `../icons.js`, and existing sibling types (`SelectOption` from `./select.js`).
- Semantic tokens only (`bg-background`, `bg-popover`, `text-foreground`, `text-muted-foreground`, `border-input`, `border-border`, `ring-ring`, `bg-primary`, `bg-accent`, `accent-primary`, `border-destructive`, etc.). No hardcoded palette hex values.
- Full TSDoc + runnable `@example` blocks on every public export (`npm run docs:coverage`).
- Zero emdash characters anywhere.
- Every exported component with a `*Props` type gets a `site/content/components.json` entry, a live preview in `site/src/registry/previews.tsx`, a slug in `tests/site/site-docs.test.ts`, a mention in `skills/pelen-ui/SKILL.md` (keeping `SKILL.md` <= 12,000 bytes), `site/content/components.md`, `GLOSSARY.md` updates, and `scripts/lib/verification-matrix.mjs` + `tests/scripts/verification-matrix.test.ts` updates.

## Assumptions (derived under auto-approve)

1. `ComboboxOption` is exported as a type alias of `SelectOption` (`export type ComboboxOption = SelectOption`) so consumers can pass `SelectOption[]` interchangeably or import `ComboboxOption` directly.
2. `Combobox` uses `IconChevronDown` (rotating on `data-[expanded]`) and `IconCheck` from `../icons.js` to stay visually consistent with `Select` and avoid altering the 68-icon `ICON_CATALOG` count.
3. `FileInput` and `FileDropzone` wrap a visually hidden native `<input type="file">` (rather than Kobalte's `FileField` multi-part list state) because consumers pass an imperative `onFiles: (files: File[]) => void` callback and expect automatic `input.value = ""` reset after every pick so re-selecting the same file fires `onFiles` again.
4. `Slider` supports both single-thumb (`value?: number[]` with 1 item, or default `[0]`) and multi-thumb range sliders (`value: [20, 80]`) via Kobalte's `Slider` array contract, rendering one `<KobalteSlider.Thumb>` per value in the array.
5. `ScrollArea` styles thin themed scrollbars via a `.pelen-scrollbar` CSS utility class in `src/ui/tailwind.css` using `scrollbar-width: thin` and `var(--border)` / `transparent` (plus WebKit pseudo-elements using `var(--border)` and `var(--muted-foreground)`) so all 20 themes work automatically, including nested `[data-theme="..."]` containers.
6. The 6 new primitive files are added to the `"UI without a Demo Surface"` rule in `scripts/lib/verification-matrix.mjs` (`["V1", "V6"]`), while edits to `src/ui/index.ts` and `src/ui/tailwind.css` still exercise V2/V3 across the demo surfaces via `npm run verify:demo`.

## Approaches Considered

### Approach 1: Kobalte-backed accessible primitives + thin token-styled native inputs (Recommended)

- Use `@kobalte/core/combobox`, `@kobalte/core/radio-group`, and `@kobalte/core/slider` for the rich interactive primitives (`Combobox`, `RadioGroup`/`RadioGroupItem`, `Slider`), paired with lightweight token-styled native inputs (`RadioInput`, `RangeInput`, `ColorInput`) and clean semantic containers/wrappers (`ScrollArea`/`ScrollBar`, `FileInput`/`FileDropzone`).
- **Pros:** Full WAI-ARIA keyboard navigation, roving tabindex, popper positioning, screen-reader labels/descriptions, zero extra dependencies, direct drop-in ergonomics for Telos and general SolidJS apps, and consistent with `Select`, `Checkbox`, and `Switch`.
- **Cons:** Kobalte `Combobox` and `Slider` require careful prop bridging (string-to-option lookup for `Combobox`; `For` over thumb indices for `Slider`).

### Approach 2: Pure native HTML controls for all six

- Use `<datalist>`, native `<input type="radio">`, `<input type="range">`, `<input type="color">`, and `<input type="file">` everywhere.
- **Pros:** Minimal bundle size.
- **Cons:** `<datalist>` cannot style options, descriptions, icons, or empty states consistently across browsers, and native range inputs cannot express dual-thumb ranges or accessible formatted value labels. Fails the spec requirements.

### Approach 3: Custom from-scratch ARIA implementations without Kobalte

- Hand-roll listbox focus management, typeahead, pointer drag math, and roving radio focus.
- **Pros:** Full control over DOM structure.
- **Cons:** Duplicates complex accessibility state machines already installed in `@kobalte/core`, increases bug surface, and diverges from `Select`/`Checkbox`/`Switch`.

**Decision:** Approach 1 (auto-approved).

## Component Designs (auto-approved)

### 1. `Combobox` (`src/ui/primitives/combobox.tsx`)

- **Exports:** `Combobox`, `ComboboxProps`, `ComboboxOption` (`type ComboboxOption = SelectOption`).
- **Props:**
  - `options: ComboboxOption[]`
  - `value?: string`
  - `defaultValue?: string`
  - `onChange?: (value: string) => void`
  - `label?: string`
  - `labelClass?: string`
  - `"aria-label"?: string`
  - `"aria-describedby"?: string`
  - `placeholder?: string`
  - `emptyText?: string` (default `"No matching options."`)
  - `disabled?: boolean`
  - `open?: boolean`
  - `defaultOpen?: boolean`
  - `onOpenChange?: (open: boolean) => void`
  - `id?: string`
  - `name?: string`
  - `"data-testid"?: string`
  - `class?: string`
- **Behavior:**
  - Uses `@kobalte/core/combobox` (`KobalteCombobox<ComboboxOption>`) with `optionValue="value"`, `optionTextValue="label"`, `optionLabel="label"`, `optionDisabled="disabled"`, `defaultFilter="contains"`, `sameWidth={true}`, `gutter={4}`, `flip={true}`.
  - Maps `value` / `defaultValue` string to matching `ComboboxOption` (returning `null` when controlled `value` is not found so Kobalte stays controlled cleanly). Emits `next.value` to `onChange` when an option is selected.
  - Renders `KobalteCombobox.Label` when `label` is set; forwards `"aria-label"` (when no visible label) and `"aria-describedby"` onto `KobalteCombobox.Input`.
  - Renders `KobalteCombobox.HiddenSelect` for native form submission when `name` is provided.
  - Trigger button gets accessible label ``Show ${props.label ?? props["aria-label"] ?? "options"} options`` (or `"Toggle options"`).
  - Responsive 44px mobile touch targets: `min-h-11 md:min-h-0` on control/input/trigger and option items (`KobalteCombobox.Item`).
  - Safe popper width clamping: `max-w-[calc(100vw-1rem)]` on `KobalteCombobox.Content` wrapped in a `<div role="region" data-kb-top-layer="" aria-label={...}>` inside `KobalteCombobox.Portal` (matching `Select`).
  - Empty state: shows `emptyText` inside the listbox container when the filtered collection is empty (via a small helper reading `useComboboxContext().collection().size === 0` or `KobalteCombobox.Listbox` + conditional empty message).

### 2. `ScrollArea` & `ScrollBar` (`src/ui/primitives/scroll-area.tsx` + `src/ui/tailwind.css`)

- **Exports:** `ScrollArea`, `ScrollAreaProps`, `ScrollBar`, `ScrollBarProps`, `ScrollAreaOrientation`.
- **Props:**
  - `ScrollAreaProps`: `JSX.HTMLAttributes<HTMLDivElement>` + `orientation?: "vertical" | "horizontal" | "both"` (default `"vertical"`), `class?: string`, `children?: JSX.Element`.
  - `ScrollBarProps`: `{ orientation?: "vertical" | "horizontal"; class?: string }`.
- **Behavior:**
  - `ScrollArea` renders a `<div data-slot="scroll-area">` with overflow classes mapped from `orientation`: `"vertical"` -> `"overflow-y-auto overflow-x-hidden"`, `"horizontal"` -> `"overflow-x-auto overflow-y-hidden"`, `"both"` -> `"overflow-auto"`, plus `"pelen-scrollbar"` class. Passes through all remaining `JSX.HTMLAttributes<HTMLDivElement>`.
  - `ScrollBar` renders a decorative `<span data-slot="scroll-bar" data-orientation={props.orientation ?? "vertical"} aria-hidden="true" class={cn("hidden", props.class)} />` for shadcn API parity.
  - `src/ui/tailwind.css`: adds `.pelen-scrollbar` (and `.scrollbar-thin` alias if helpful, let's define `.pelen-scrollbar`) with:
    ```css
    .pelen-scrollbar {
      scrollbar-width: thin;
      scrollbar-color: color-mix(in oklab, var(--border) 85%, transparent) transparent;
    }
    .pelen-scrollbar::-webkit-scrollbar {
      width: 8px;
      height: 8px;
    }
    .pelen-scrollbar::-webkit-scrollbar-track {
      background: transparent;
    }
    .pelen-scrollbar::-webkit-scrollbar-thumb {
      background-color: color-mix(in oklab, var(--border) 85%, transparent);
      border-radius: 9999px;
      border: 2px solid transparent;
      background-clip: content-box;
    }
    .pelen-scrollbar::-webkit-scrollbar-thumb:hover {
      background-color: var(--muted-foreground);
    }
    ```

### 3. `RadioGroup`, `RadioGroupItem`, and `RadioInput` (`src/ui/primitives/radio-group.tsx`)

- **Exports:** `RadioGroup`, `RadioGroupProps`, `RadioGroupItem`, `RadioGroupItemProps`, `RadioInput`, `RadioInputProps`, `RadioGroupOrientation`.
- **`RadioGroupProps`:**
  - `value?: string`, `defaultValue?: string`, `onChange?: (value: string) => void`
  - `orientation?: "vertical" | "horizontal"` (default `"vertical"`)
  - `disabled?: boolean`
  - `label?: string`, `description?: string`
  - `name?: string`, `id?: string`, `"data-testid"?: string`
  - `"aria-label"?: string`, `"aria-describedby"?: string`
  - `class?: string`, `children?: JSX.Element`
- **`RadioGroupItemProps`:**
  - `value: string`, `label: JSX.Element`, `description?: JSX.Element`, `disabled?: boolean`, `id?: string`, `"data-testid"?: string`, `class?: string`
- **Behavior:**
  - `RadioGroup` wraps `@kobalte/core/radio-group` (`KobalteRadioGroup`), rendering optional `KobalteRadioGroup.Label` and `KobalteRadioGroup.Description`, plus a layout container (`flex flex-col gap-2` for vertical, `flex flex-wrap items-center gap-4` for horizontal) around `props.children`.
  - `RadioGroupItem` wraps `KobalteRadioGroup.Item` with `ItemInput` (`peer sr-only`), `ItemControl` (circular ring with `peer-focus-visible:ring-2`, `data-[checked]:border-primary`, inner dot via `ItemIndicator`), `ItemLabel`, and optional `ItemDescription`.
- **`RadioInput`:**
  - `RadioInputProps = Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "type"> & { "data-testid"?: string; invalid?: boolean }`.
  - Lightweight token-styled `<input type="radio">` with `size-4 shrink-0 cursor-pointer border-input accent-primary`, focus-visible ring, disabled opacity, and optional `invalid` (`aria-invalid="true"`).

### 4. `Slider` and `RangeInput` (`src/ui/primitives/slider.tsx`)

- **Exports:** `Slider`, `SliderProps`, `RangeInput`, `RangeInputProps`.
- **`SliderProps`:**
  - `value?: number[]`, `defaultValue?: number[]`, `onChange?: (value: number[]) => void`
  - `min?: number` (default `0`), `max?: number` (default `100`), `step?: number` (default `1`)
  - `disabled?: boolean`
  - `label?: string`
  - `showValue?: boolean` (default `false`)
  - `formatValue?: (values: number[]) => string` (default joins values with `" - "`)
  - `"data-testid"?: string`, `"aria-label"?: string`, `class?: string`, `name?: string`, `id?: string`
- **Behavior:**
  - Backed by `@kobalte/core/slider` (`KobalteSlider`).
  - Header row shows `KobalteSlider.Label` (when `label` is set) and `KobalteSlider.ValueLabel` (when `showValue` is true, powered by `getValueLabel={(params) => props.formatValue ? props.formatValue(params.values) : params.values.join(" - ")}`).
  - Track (`relative h-2 w-full rounded-full bg-secondary`) + `KobalteSlider.Fill` (`absolute h-full rounded-full bg-primary`).
  - Renders one `KobalteSlider.Thumb` (with `KobalteSlider.Input`) per active thumb count (`Math.max(1, (props.value ?? props.defaultValue)?.length ?? 1)`), styled as a circular thumb with focus ring and `min-h-5 min-w-5` (touch-friendly hit area).
  - Forwards `"aria-label"` onto `KobalteSlider.Thumb` / `KobalteSlider.Input` when no visible `label` is provided so `vitest-axe` passes with either `label` or `aria-label`.
- **`RangeInput`:**
  - `RangeInputProps = Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "type"> & { "data-testid"?: string; invalid?: boolean }`.
  - Applies `min`, `max`, and `step` BEFORE `value` inside a `createEffect` so browsers never prematurely clamp reactive values on mount (exact fix from Telos's `native-inputs.tsx`). Forwards `ref` safely (callback ref).

### 5. `ColorInput` (`src/ui/primitives/color-input.tsx`)

- **Exports:** `ColorInput`, `ColorInputProps`.
- **`ColorInputProps`:** `Omit<JSX.InputHTMLAttributes<HTMLInputElement>, "type"> & { invalid?: boolean; "data-testid"?: string }`.
- **Behavior:**
  - Token-styled native `<input type="color">` with `h-9 w-12 cursor-pointer rounded-md border border-input bg-background p-1 shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive`.
  - Sets `aria-invalid={local.invalid ? "true" : local["aria-invalid"]}` matching `Input`.

### 6. `FileInput` & `FileDropzone` (`src/ui/primitives/file-input.tsx`)

- **Exports:** `FileInput`, `FileInputProps`, `FileDropzone`, `FileDropzoneProps`.
- **`FileInputProps`:**
  - `accept?: string`
  - `multiple?: boolean` (default `false`)
  - `disabled?: boolean` (default `false`)
  - `onFiles: (files: File[]) => void`
  - `id?: string`, `name?: string`, `"data-testid"?: string`, `"aria-label"?: string`
  - `class?: string`
  - `children?: JSX.Element` (optional custom trigger content; defaults to a themed button label `"Choose file"` / `"Choose files"` with `IconUpload`)
- **Behavior (`FileInput`):**
  - Renders a hidden `<input type="file" class="sr-only" tabindex={-1} aria-hidden="true">` and an accessible `<button type="button">` trigger that calls `inputRef.click()` when clicked and not disabled.
  - On `onChange`, reads `Array.from(e.currentTarget.files ?? [])`, immediately resets `e.currentTarget.value = ""` so re-selecting the same file works, and calls `props.onFiles(files)` when `files.length > 0`.
  - Associates `id` with the trigger button (or input) and applies `aria-label` to the trigger button when provided.
- **`FileDropzoneProps`:**
  - `accept?: string`, `multiple?: boolean`, `disabled?: boolean`
  - `onFiles: (files: File[]) => void`
  - `title?: string` (default `"Drop files here or click to browse"` / singular when `!multiple`)
  - `description?: string` (optional helper text / accept hint)
  - `id?: string`, `name?: string`, `"data-testid"?: string`, `"aria-label"?: string`
  - `class?: string`, `children?: JSX.Element`
- **Behavior (`FileDropzone`):**
  - Renders a keyboard-accessible drop zone using a native `<button type="button">` (giving built-in `Enter`/`Space` activation and avoiding nested-interactive-element axe violations when children are non-interactive).
  - Handles `onDragEnter`, `onDragOver` (`e.preventDefault()`, sets `dragging(true)` when `!disabled`), `onDragLeave` (clears dragging when leaving the zone via a drag depth counter), and `onDrop` (`e.preventDefault()`, clears dragging, extracts `Array.from(e.dataTransfer?.files ?? [])`, slices to the first file when `!props.multiple`, and calls `props.onFiles(files)` when non-empty and not disabled).
  - Applies drag-over highlight styles (`data-dragging={dragging() ? "true" : undefined}`, `border-primary bg-accent/50`) and `disabled` styles (`cursor-not-allowed opacity-50`).
  - Wraps the same hidden `<input type="file">` with automatic `input.value = ""` reset.

## Integration, Docs, & Verification Plan

1. **Exports:** Re-export all new components and types from `src/ui/index.ts`. Update `tests/ui/public-api.test.tsx` and its snapshot (`tests/ui/__snapshots__/public-api.test.tsx.snap`).
2. **Unit & a11y tests:** Add dedicated test files under `tests/ui/` (`combobox.test.tsx`, `scroll-area.test.tsx`, `radio-group.test.tsx`, `slider.test.tsx`, `color-input.test.tsx`, `file-input.test.tsx`) covering controlled/uncontrolled state, keyboard & mouse interaction, disabled/invalid states, `RangeInput` bounds-before-value non-clamping, `FileInput` same-file re-selection reset, `FileDropzone` drag/drop + keyboard activation, and `vitest-axe` zero-violation assertions.
3. **Docs & Skills:**
   - Update `skills/pelen-ui/SKILL.md` (keeping <= 12,000 bytes) and run `npm run skills:write` to update `src/skills/data.ts`.
   - Add 10 entries to `site/content/components.json` (`combobox`, `scroll-area`, `scroll-bar`, `radio-group`, `radio-input`, `slider`, `range-input`, `color-input`, `file-input`, `file-dropzone`), update `site/content/components.md`, add live previews to `site/src/registry/previews.tsx`, and update `slugs` in `tests/site/site-docs.test.ts`.
   - Update `GLOSSARY.md` (`UI Primitive` section / entries).
4. **Verification Matrix:**
   - Add the 6 new primitive files to `"UI without a Demo Surface"` in `scripts/lib/verification-matrix.mjs`, add cases in `tests/scripts/verification-matrix.test.ts`, and run `npm run matrix:write`.
   - Run full V0, V1, V2, V3 (`--shots --before`, inspect all images, `npm run verify:publish-media`), V6 (`tests/site tests/skills`, `site:build`, `guard:bundle`), V8 (`verify:package`), V9, and `npm run verify:check`.
