# LanguagePicker Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the accessible, responsive, searchable `LanguagePicker` UI primitive (`DEFAULT_LANGUAGES` + `LanguagePicker`) in `@pelen/kit/ui`, wire it into the Pelenloth demo Settings header and Verification Matrix, and publish its catalog entry, live docs preview, and public skill documentation.

**Auto-approved:** auto-approve: true

**Architecture:** Co-locate `LanguagePicker` in `src/ui/primitives/language-picker.tsx` backed by existing `@pelen/kit/ui` overlays (`Popover`, `Sheet`, `buttonVariants`, `cn`, `ThemeSwitcherModeContext`) and `@pelen/kit/themes` Semantic Tokens, with zero new dependencies and zero i18n-runtime coupling. Keep `ICON_CATALOG` at 68 icons via an internal 24x24 geometric `GlobeIcon` SVG. Group demo Settings integration (`demo/src/views/SettingsView.tsx`), Verification Matrix mapping (`SHARED_UI_ELSEWHERE.settings`), and Playwright settings E2E coverage into one commit so `tests/scripts/verification-reach.test.ts` stays green.

**Tech Stack:** SolidJS 1.9, TypeScript (strict ESM), `@kobalte/core` (`Popover` / `Sheet`), Tailwind v4 Semantic Tokens, Vitest + `@solidjs/testing-library` + `@testing-library/user-event` + `vitest-axe`, Playwright E2E, Vite docs site.

---

## Task 1: Core `LanguagePicker` Component, Unit/A11y Tests, and Public Exports

**Files:**
- Create: `tests/ui/language-picker.test.tsx`
- Create: `src/ui/primitives/language-picker.tsx`
- Modify: `src/ui/index.ts`
- Modify: `tests/ui/public-api.test.tsx`
- Update snapshot: `tests/ui/__snapshots__/public-api.test.tsx.snap`

### Step 1: Write failing unit and accessibility tests (`tester` red step, uncommitted)

- [ ] Create `tests/ui/language-picker.test.tsx` covering:
  - Default rendering of 14 frozen `DEFAULT_LANGUAGES` entries, trigger variants (`default`, `compact`, `icon`), responsive `mode="auto"` (desktop `hidden md:inline-flex` + mobile `inline-flex md:hidden`), and `mode="popover"` / `mode="sheet"` / `mode="inline"`.
  - `ThemeSwitcherModeContext` inheritance (omitted `mode` inherits `"inline"`, explicit `mode="popover"` overrides inherited context).
  - Controlled vs uncontrolled state (`value`, `defaultValue`, first-enabled fallback, unknown controlled `value` showing `placeholder`, duplicate code deduplication keeping first occurrence, custom `option.flag`, secondary line omission when `englishName === nativeName` with no `region`, `showDirectionBadge` for RTL).
  - Diacritic-tolerant search (`"francais"` -> `Français`, `"espanol"` -> `Español`, `"nihongo"` -> `日本語`, `"zh-hans"` -> `简体中文`, `"turkiye"` -> `Türkçe`), polite `role="status"` match announcement, clear button (`aria-label="Clear search"`) restoring focus, empty state rendered outside `role="listbox"`, and search reset on overlay close.
  - Full keyboard contract in searchable mode (`ArrowDown` / `ArrowUp` wrapping and skipping disabled options, `Home` / `End`, `Enter` selecting and closing Popover/Sheet, `Escape` clearing non-empty query without closing Popover, second `Escape` closing Popover) and non-searchable mode (`searchable={false}` roving `tabIndex`, `ArrowDown` / `ArrowUp` / `Home` / `End`, `Enter` / `Space`, single-character typeahead).
  - Safe edge cases: empty `languages={[]}` list and all-disabled list (no infinite loops, safe keyboard no-ops).
  - Opt-in side effects: `storageKey` read on mount (uncontrolled only, ignoring disabled/unknown stored values) and write on select (safe when `localStorage` throws); `syncDocumentLang` and `syncDocumentDir` updating `document.documentElement.lang` and `document.documentElement.dir` only when enabled.
  - Zero `vitest-axe` violations across `default`, `compact`, `icon` closed triggers, open desktop Popover, open mobile Sheet, `"inline"` mode, non-searchable mode, and filtered empty state.

```tsx
import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import {
  DEFAULT_LANGUAGES,
  LanguagePicker,
  type LanguageOption,
} from "../../src/ui/index.js";
import { ThemeSwitcherModeContext } from "../../src/ui/theme/theme-switcher-context.js";

const SMALL_LANGUAGES: readonly LanguageOption[] = [
  { code: "en", nativeName: "English", englishName: "English" },
  { code: "de", nativeName: "Deutsch", englishName: "German" },
  { code: "ar", nativeName: "العربية", englishName: "Arabic", dir: "rtl" },
  { code: "fr", nativeName: "Français", englishName: "French", disabled: true },
];

describe("LanguagePicker", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("lang");
    document.documentElement.removeAttribute("dir");
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("exports 14 frozen DEFAULT_LANGUAGES covering Latin, CJK, Devanagari, and RTL scripts", () => {
    expect(DEFAULT_LANGUAGES).toHaveLength(14);
    expect(Object.isFrozen(DEFAULT_LANGUAGES)).toBe(true);
    expect(Object.isFrozen(DEFAULT_LANGUAGES[0])).toBe(true);
    expect(DEFAULT_LANGUAGES.map((l) => l.code)).toEqual([
      "en",
      "de",
      "fr",
      "es",
      "it",
      "pt",
      "nl",
      "pl",
      "tr",
      "ja",
      "ko",
      "zh-Hans",
      "ar",
      "hi",
    ]);
    expect(DEFAULT_LANGUAGES.find((l) => l.code === "ar")?.dir).toBe("rtl");
  });

  it("renders responsive desktop and mobile triggers in mode='auto' and passes axe across trigger variants", async () => {
    const { unmount } = render(() => <LanguagePicker />);
    const buttons = screen.getAllByRole("button", { name: /Language: English/ });
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toHaveClass("hidden", "md:inline-flex");
    expect(buttons[1]).toHaveClass("inline-flex", "md:hidden");
    expect(await axe(document.body)).toHaveNoViolations();
    unmount();

    const compact = render(() => <LanguagePicker mode="popover" variant="compact" />);
    expect(screen.getByRole("button", { name: "Language: EN" })).toBeInTheDocument();
    expect(await axe(document.body)).toHaveNoViolations();
    compact.unmount();

    render(() => <LanguagePicker mode="popover" variant="icon" />);
    expect(screen.getByRole("button", { name: "Language: English" })).toBeInTheDocument();
    expect(await axe(document.body)).toHaveNoViolations();
  });

  it("opens desktop popover, filters with diacritic-tolerant search, announces matches, and selects an option", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onOpenChange = vi.fn();
    render(() => (
      <LanguagePicker
        mode="popover"
        onChange={onChange}
        onOpenChange={onOpenChange}
      />
    ));

    const trigger = screen.getByRole("button", { name: /Language: English/ });
    await user.click(trigger);
    expect(onOpenChange).toHaveBeenCalledWith(true);

    const search = await screen.findByRole("combobox", { name: "Search languages…" });
    await waitFor(() => expect(document.activeElement).toBe(search));
    expect(screen.getAllByRole("option")).toHaveLength(14);
    expect(await axe(document.body)).toHaveNoViolations();

    // Diacritic-tolerant match: "francais" matches "Français"
    await user.type(search, "francais");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option", { name: /Français/ })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 language available");

    // Clear button restores focus and full list
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(document.activeElement).toBe(search);
    expect(screen.getAllByRole("option")).toHaveLength(14);

    // Romanization keyword match
    await user.type(search, "nihongo");
    const japanese = screen.getByRole("option", { name: /日本語/ });
    await user.click(japanese);

    expect(onChange).toHaveBeenCalledWith("ja", expect.objectContaining({ code: "ja", nativeName: "日本語" }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole("button", { name: /Language: 日本語/ })).toBeInTheDocument();

    // Reopening starts with cleared query
    await user.click(screen.getByRole("button", { name: /Language: 日本語/ }));
    const reopenedSearch = await screen.findByRole("combobox", { name: "Search languages…" });
    expect(reopenedSearch).toHaveValue("");
  });

  it("renders filtered empty state outside role='listbox' with zero axe violations", async () => {
    const user = userEvent.setup();
    render(() => <LanguagePicker mode="popover" emptyMessage="Nothing matches" />);

    await user.click(screen.getByRole("button", { name: /Language: English/ }));
    const search = await screen.findByRole("combobox");
    await user.type(search, "zzzz-no-match");

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByText("Nothing matches")).toBeInTheDocument();
    expect(search).not.toHaveAttribute("aria-activedescendant");
    expect(search).not.toHaveAttribute("aria-controls");
    expect(await axe(document.body)).toHaveNoViolations();
  });

  it("supports searchable keyboard navigation, Escape query-clear before close, and skipping disabled options", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(() => (
      <LanguagePicker
        mode="popover"
        languages={SMALL_LANGUAGES}
        searchable
        onChange={onChange}
      />
    ));

    await user.click(screen.getByRole("button", { name: /Language: English/ }));
    const search = await screen.findByRole("combobox");

    // Start on index 0 (en); ArrowDown -> de; ArrowDown -> ar; ArrowDown wraps past disabled fr -> en
    await user.keyboard("{ArrowDown}");
    const deOpt = screen.getByRole("option", { name: /Deutsch/ });
    expect(search).toHaveAttribute("aria-activedescendant", deOpt.id);

    await user.keyboard("{ArrowDown}");
    const arOpt = screen.getByRole("option", { name: /العربية/ });
    expect(search).toHaveAttribute("aria-activedescendant", arOpt.id);

    await user.keyboard("{ArrowDown}");
    const enOpt = screen.getByRole("option", { name: /English/ });
    expect(search).toHaveAttribute("aria-activedescendant", enOpt.id);

    // End jumps to last enabled (ar, skipping disabled fr); Home jumps to first enabled (en)
    await user.keyboard("{End}");
    expect(search).toHaveAttribute("aria-activedescendant", arOpt.id);
    await user.keyboard("{Home}");
    expect(search).toHaveAttribute("aria-activedescendant", enOpt.id);

    // Escape clears non-empty query without closing popover
    await user.type(search, "arab");
    expect(search).toHaveValue("arab");
    await user.keyboard("{Escape}");
    expect(search).toHaveValue("");
    expect(screen.getByRole("combobox")).toBeInTheDocument();

    // Second Escape closes popover
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("combobox")).not.toBeInTheDocument());

    // Reopen and press ArrowDown + Enter to select Deutsch
    await user.click(screen.getByRole("button", { name: /Language: English/ }));
    await screen.findByRole("combobox");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onChange).toHaveBeenCalledWith("de", expect.objectContaining({ code: "de" }));
    await waitFor(() => expect(screen.queryByRole("combobox")).not.toBeInTheDocument());
  });

  it("supports non-searchable listbox with roving tabIndex, keyboard navigation, and prefix typeahead", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(() => (
      <LanguagePicker
        mode="inline"
        languages={SMALL_LANGUAGES}
        searchable={false}
        onChange={onChange}
      />
    ));

    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    const listbox = screen.getByRole("listbox", { name: "Language" });
    expect(listbox).toBeInTheDocument();

    const enOpt = screen.getByRole("option", { name: /English/ });
    const deOpt = screen.getByRole("option", { name: /Deutsch/ });
    const arOpt = screen.getByRole("option", { name: /العربية/ });

    expect(enOpt).toHaveAttribute("tabindex", "0");
    expect(deOpt).toHaveAttribute("tabindex", "-1");

    enOpt.focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(deOpt);
    expect(deOpt).toHaveAttribute("tabindex", "0");

    // Prefix typeahead "a" jumps to Arabic (englishName: "Arabic")
    await user.keyboard("a");
    expect(document.activeElement).toBe(arOpt);

    // Space selects active option
    await user.keyboard(" ");
    expect(onChange).toHaveBeenCalledWith("ar", expect.objectContaining({ code: "ar" }));
    expect(await axe(document.body)).toHaveNoViolations();
  });

  it("opens mobile bottom Sheet with title and passes axe", async () => {
    const user = userEvent.setup();
    render(() => <LanguagePicker mode="sheet" title="Choose language" />);

    await user.click(screen.getByRole("button", { name: /Language: English/ }));
    expect(await screen.findByRole("heading", { name: "Choose language" })).toBeInTheDocument();
    expect(await axe(document.body)).toHaveNoViolations();

    await user.click(screen.getByRole("option", { name: /Deutsch/ }));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Choose language" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: /Language: Deutsch/ })).toBeInTheDocument();
  });

  it("inherits ThemeSwitcherModeContext when mode is omitted and lets explicit mode override", () => {
    const inherited = render(() => (
      <ThemeSwitcherModeContext.Provider value="inline">
        <LanguagePicker languages={SMALL_LANGUAGES} />
      </ThemeSwitcherModeContext.Provider>
    ));
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Language:/ })).not.toBeInTheDocument();
    inherited.unmount();

    render(() => (
      <ThemeSwitcherModeContext.Provider value="inline">
        <LanguagePicker mode="popover" languages={SMALL_LANGUAGES} />
      </ThemeSwitcherModeContext.Provider>
    ));
    expect(screen.getByRole("button", { name: /Language: English/ })).toBeInTheDocument();
  });

  it("handles controlled state, unknown controlled values, deduplication, custom flags, and RTL badge toggle", async () => {
    const user = userEvent.setup();
    const [locale, setLocale] = createSignal("missing");
    const custom: readonly LanguageOption[] = [
      { code: "en", nativeName: "English", englishName: "English", flag: <span>US</span> },
      { code: "EN", nativeName: "Duplicate English" },
      { code: "ar", nativeName: "العربية", englishName: "Arabic", dir: "rtl" },
    ];

    render(() => (
      <LanguagePicker
        mode="inline"
        languages={custom}
        value={locale()}
        onChange={(code) => setLocale(code)}
        showDirectionBadge={false}
      />
    ));

    // Deduplicated to 2 options
    expect(screen.getAllByRole("option")).toHaveLength(2);
    expect(screen.queryByText("Duplicate English")).not.toBeInTheDocument();
    // Custom flag rendered instead of monogram pill
    expect(screen.getByText("US")).toBeInTheDocument();
    // RTL badge hidden when showDirectionBadge={false}
    expect(screen.queryByText("RTL")).not.toBeInTheDocument();
    // No option selected for unknown controlled value
    expect(screen.getByRole("option", { name: /English/ })).toHaveAttribute("aria-selected", "false");

    await user.click(screen.getByRole("option", { name: /العربية/ }));
    expect(locale()).toBe("ar");
    expect(screen.getByRole("option", { name: /العربية/ })).toHaveAttribute("aria-selected", "true");
  });

  it("handles empty and all-disabled lists safely without throwing or looping", async () => {
    const user = userEvent.setup();
    const empty = render(() => (
      <LanguagePicker mode="popover" languages={[]} placeholder="No locale" emptyMessage="None" />
    ));
    expect(screen.getByRole("button", { name: /No locale/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /No locale/ }));
    expect(await screen.findByText("None")).toBeInTheDocument();
    empty.unmount();

    const allDisabled: readonly LanguageOption[] = [
      { code: "en", nativeName: "English", disabled: true },
      { code: "de", nativeName: "Deutsch", disabled: true },
    ];
    render(() => <LanguagePicker mode="inline" languages={allDisabled} searchable />);
    const search = screen.getByRole("combobox");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "ArrowUp" });
    fireEvent.keyDown(search, { key: "Home" });
    fireEvent.keyDown(search, { key: "End" });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(search).not.toHaveAttribute("aria-activedescendant");
  });

  it("persists to localStorage only when storageKey is set and syncs html lang/dir only when opted in", async () => {
    const user = userEvent.setup();
    localStorage.setItem("app:locale", "ar");

    render(() => (
      <LanguagePicker
        mode="inline"
        languages={SMALL_LANGUAGES}
        storageKey="app:locale"
        syncDocumentLang
        syncDocumentDir
      />
    ));

    await waitFor(() => {
      expect(screen.getByRole("option", { name: /العربية/ })).toHaveAttribute("aria-selected", "true");
      expect(document.documentElement.lang).toBe("ar");
      expect(document.documentElement.dir).toBe("rtl");
    });

    await user.click(screen.getByRole("option", { name: /Deutsch/ }));
    expect(localStorage.getItem("app:locale")).toBe("de");
    expect(document.documentElement.lang).toBe("de");
    expect(document.documentElement.dir).toBe("ltr");
  });
});
```

- [ ] Also update `tests/ui/public-api.test.tsx` (line 19) to expect `"LanguagePicker"` and `"DEFAULT_LANGUAGES"` in the exported symbol assertion right after `"Select"`.

- [ ] Run the new test file to confirm it fails before implementation (TDD red step):
  - Command: `npx vitest run --project ui tests/ui/language-picker.test.tsx`
  - Expected: FAIL (`LanguagePicker` / `DEFAULT_LANGUAGES` not exported from `src/ui/index.js`).

### Step 2: Implement `LanguagePicker` and export it (`implementer` green step)

- [ ] Create `src/ui/primitives/language-picker.tsx` with full TSDoc, compilable `@example` blocks, Semantic Token styling, reactive SolidJS trigger reads (`selectedOption()` evaluated inside JSX expressions, not eagerly outside), and strict subpath boundary compliance (imports only `solid-js`, `../cn.js`, `../icons.js`, `./button.js`, `./popover.js`, `./sheet.js`, `../theme/theme-switcher-context.js`):

```tsx
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  onMount,
  Show,
  Switch,
  useContext,
  type JSX,
} from "solid-js";
import { cn } from "../cn.js";
import { IconCheck, IconChevronDown, IconSearch, IconX } from "../icons.js";
import { ThemeSwitcherModeContext } from "../theme/theme-switcher-context.js";
import { buttonVariants } from "./button.js";
import { Popover, PopoverContent, PopoverTrigger } from "./popover.js";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "./sheet.js";

/** Presentation mode for {@link LanguagePicker}. */
export type LanguagePickerMode = "auto" | "popover" | "sheet" | "inline";

/** Trigger button visual style for {@link LanguagePicker}. */
export type LanguagePickerVariant = "default" | "compact" | "icon";

/** Single language entry rendered by {@link LanguagePicker}. */
export interface LanguageOption {
  /** BCP-47 language tag emitted to `onChange` and applied to the native label's `lang` attribute. */
  readonly code: string;
  /** Language name rendered in its native script (e.g. `"Deutsch"`, `"日本語"`). */
  readonly nativeName: string;
  /** Optional secondary name shown below `nativeName` and matched during search. */
  readonly englishName?: string;
  /** Optional region or script qualifier appended to the secondary line (`englishName · region`). */
  readonly region?: string;
  /** Short monogram code displayed in the pill and `"compact"` trigger. Defaults to the uppercased primary BCP-47 subtag. */
  readonly shortCode?: string;
  /** Optional custom flag emoji or element rendered instead of the monospace monogram pill. */
  readonly flag?: JSX.Element;
  /** Text direction of the language script. @default "ltr" */
  readonly dir?: "ltr" | "rtl";
  /** Disables selection of this language entry when `true`. @default false */
  readonly disabled?: boolean;
  /** Additional search keywords (romanizations, regions, aliases) matched during filtering. */
  readonly keywords?: readonly string[];
}

/** Props for {@link LanguagePicker}. */
export interface LanguagePickerProps {
  /** Available language options. @default DEFAULT_LANGUAGES */
  languages?: readonly LanguageOption[];
  /** Controlled active BCP-47 language code. */
  value?: string;
  /** Initial active BCP-47 language code in uncontrolled mode; defaults to the first enabled option. */
  defaultValue?: string;
  /** Called when the user selects an enabled language option. */
  onChange?: (code: string, option: LanguageOption) => void;
  /** Called when the desktop popover or mobile sheet opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /**
   * Presentation mode of the picker.
   *
   * - `"auto"` (default): desktop popover + mobile bottom sheet.
   * - `"popover"`: desktop popover trigger only.
   * - `"sheet"`: mobile bottom sheet trigger only.
   * - `"inline"`: renders the searchable or plain listbox directly in place.
   *
   * Inside the {@link AppShell} footer, an omitted `mode` follows the shell.
   * @default "auto"
   */
  mode?: LanguagePickerMode;
  /** Visual style of the trigger button; ignored in `"inline"` mode. @default "default" */
  variant?: LanguagePickerVariant;
  /** Horizontal alignment of the desktop popover relative to its trigger. @default "end" */
  align?: "start" | "end";
  /** Enables the embedded search bar. Defaults to `true` when deduplicated options count is at least `searchThreshold`. */
  searchable?: boolean;
  /** Minimum number of deduplicated languages required to auto-enable search. @default 8 */
  searchThreshold?: number;
  /** Placeholder and accessible label for the search input. @default "Search languages…" */
  searchPlaceholder?: string;
  /** Message displayed when no options exist or match the search query. @default "No languages found" */
  emptyMessage?: string;
  /** Heading rendered inside the mobile bottom {@link Sheet}. @default "Language" */
  title?: string;
  /** Accessible label prefix for triggers and the listbox. @default "Language" */
  ariaLabel?: string;
  /** Fallback trigger text when no language option matches the active value. @default "Select language" */
  placeholder?: string;
  /** Displays a subtle `RTL` badge beside right-to-left languages. @default true */
  showDirectionBadge?: boolean;
  /** Disables the trigger or inline selection when `true`. @default false */
  disabled?: boolean;
  /** Opt-in `localStorage` key for persisting and restoring the selected BCP-47 code in uncontrolled mode. */
  storageKey?: string;
  /** Synchronizes `document.documentElement.lang` to the active language code when `true`. @default false */
  syncDocumentLang?: boolean;
  /** Synchronizes `document.documentElement.dir` to the active language direction when `true`. @default false */
  syncDocumentDir?: boolean;
  /** Additional classes merged onto the trigger button(s) or inline container. */
  class?: string;
}

/**
 * Curated list of 14 frozen {@link LanguageOption} entries spanning Latin, CJK, Devanagari, and RTL scripts.
 *
 * @example
 * ```tsx
 * import { DEFAULT_LANGUAGES, LanguagePicker } from "@pelen/kit/ui";
 *
 * export function SubsetPicker() {
 *   const subset = DEFAULT_LANGUAGES.filter((l) => ["en", "de", "ja", "ar"].includes(l.code));
 *   return <LanguagePicker languages={subset} defaultValue="en" />;
 * }
 * ```
 */
export const DEFAULT_LANGUAGES: readonly LanguageOption[] = Object.freeze([
  Object.freeze({
    code: "en",
    nativeName: "English",
    englishName: "English",
    shortCode: "EN",
    keywords: Object.freeze(["united states", "uk", "british", "american"]),
  }),
  Object.freeze({
    code: "de",
    nativeName: "Deutsch",
    englishName: "German",
    shortCode: "DE",
    keywords: Object.freeze(["deutschland", "austria", "swiss"]),
  }),
  Object.freeze({
    code: "fr",
    nativeName: "Français",
    englishName: "French",
    shortCode: "FR",
    keywords: Object.freeze(["francais", "france", "canada"]),
  }),
  Object.freeze({
    code: "es",
    nativeName: "Español",
    englishName: "Spanish",
    shortCode: "ES",
    keywords: Object.freeze(["espanol", "castellano", "spain", "latam"]),
  }),
  Object.freeze({
    code: "it",
    nativeName: "Italiano",
    englishName: "Italian",
    shortCode: "IT",
    keywords: Object.freeze(["italy"]),
  }),
  Object.freeze({
    code: "pt",
    nativeName: "Português",
    englishName: "Portuguese",
    shortCode: "PT",
    keywords: Object.freeze(["portugues", "brazil", "brasil", "portugal"]),
  }),
  Object.freeze({
    code: "nl",
    nativeName: "Nederlands",
    englishName: "Dutch",
    shortCode: "NL",
    keywords: Object.freeze(["netherlands", "holland", "flemish"]),
  }),
  Object.freeze({
    code: "pl",
    nativeName: "Polski",
    englishName: "Polish",
    shortCode: "PL",
    keywords: Object.freeze(["poland"]),
  }),
  Object.freeze({
    code: "tr",
    nativeName: "Türkçe",
    englishName: "Turkish",
    shortCode: "TR",
    keywords: Object.freeze(["turkce", "turkey", "turkiye"]),
  }),
  Object.freeze({
    code: "ja",
    nativeName: "日本語",
    englishName: "Japanese",
    shortCode: "JA",
    keywords: Object.freeze(["nihongo", "japan", "jp"]),
  }),
  Object.freeze({
    code: "ko",
    nativeName: "한국어",
    englishName: "Korean",
    shortCode: "KO",
    keywords: Object.freeze(["hangugeo", "hangul", "korea", "kr"]),
  }),
  Object.freeze({
    code: "zh-Hans",
    nativeName: "简体中文",
    englishName: "Chinese",
    region: "Simplified",
    shortCode: "ZH",
    keywords: Object.freeze(["zhongwen", "mandarin", "putonghua", "china", "cn"]),
  }),
  Object.freeze({
    code: "ar",
    nativeName: "العربية",
    englishName: "Arabic",
    shortCode: "AR",
    dir: "rtl",
    keywords: Object.freeze(["al-arabiyyah", "arab", "mena"]),
  }),
  Object.freeze({
    code: "hi",
    nativeName: "हिन्दी",
    englishName: "Hindi",
    shortCode: "HI",
    keywords: Object.freeze(["india", "devanagari"]),
  }),
]);

function normalizeText(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function shortCodeOf(option: LanguageOption): string {
  const explicit = option.shortCode?.trim();
  if (explicit) return explicit.toUpperCase();
  const primary = option.code.split(/[-_]/)[0]?.trim();
  return (primary || option.code).toUpperCase();
}

function secondaryLabelOf(option: LanguageOption): string | undefined {
  const english = option.englishName?.trim();
  const region = option.region?.trim();
  const showEnglish = Boolean(english && english !== option.nativeName);
  if (showEnglish && region) return `${english} · ${region}`;
  if (showEnglish) return english;
  if (region) return region;
  return undefined;
}

function matchesQuery(option: LanguageOption, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  if (normalizeText(option.code).includes(normalizedQuery)) return true;
  if (normalizeText(shortCodeOf(option)).includes(normalizedQuery)) return true;
  if (normalizeText(option.nativeName).includes(normalizedQuery)) return true;
  if (option.englishName && normalizeText(option.englishName).includes(normalizedQuery)) return true;
  if (option.region && normalizeText(option.region).includes(normalizedQuery)) return true;
  if (option.keywords?.some((kw) => normalizeText(kw).includes(normalizedQuery))) return true;
  return false;
}

function findNextEnabled(list: readonly LanguageOption[], start: number, step: 1 | -1): number {
  const len = list.length;
  if (len === 0) return -1;
  for (let offset = 1; offset <= len; offset++) {
    const idx = (start + step * offset + len * 2) % len;
    if (!list[idx]?.disabled) return idx;
  }
  return -1;
}

function findEdgeEnabled(list: readonly LanguageOption[], fromEnd: boolean): number {
  if (fromEnd) {
    for (let i = list.length - 1; i >= 0; i--) {
      if (!list[i]?.disabled) return i;
    }
    return -1;
  }
  return list.findIndex((opt) => !opt.disabled);
}

function GlobeIcon(props: { size?: number; class?: string }): JSX.Element {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={props.size ?? 16}
      height={props.size ?? 16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      class={cn("shrink-0", props.class)}
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a13.5 13.5 0 0 1 0 18a13.5 13.5 0 0 1 0-18Z" />
    </svg>
  );
}

interface LanguageListPanelProps {
  idPrefix: string;
  languages: () => readonly LanguageOption[];
  selectedCode: () => string | undefined;
  searchable: () => boolean;
  searchPlaceholder: () => string;
  emptyMessage: () => string;
  ariaLabel: () => string;
  showDirectionBadge: () => boolean;
  disabled: () => boolean;
  autoFocus: boolean;
  listMaxHeightClass: string;
  onSelect: (option: LanguageOption) => void;
}

function LanguageListPanel(props: LanguageListPanelProps): JSX.Element {
  const [query, setQuery] = createSignal("");
  const [activeIndex, setActiveIndex] = createSignal(-1);
  let inputRef: HTMLInputElement | undefined;
  const optionRefs: Array<HTMLLIElement | undefined> = [];

  const listboxId = `${props.idPrefix}-listbox`;
  const optionId = (index: number): string => `${props.idPrefix}-opt-${index}`;

  const filtered = createMemo<readonly LanguageOption[]>(() => {
    const all = props.languages();
    if (!props.searchable()) return all;
    const norm = normalizeText(query());
    if (!norm) return all;
    return all.filter((opt) => matchesQuery(opt, norm));
  });

  createEffect(() => {
    const list = filtered();
    const currentCode = props.selectedCode();
    const selectedIdx = list.findIndex((o) => o.code === currentCode && !o.disabled);
    if (selectedIdx >= 0) {
      setActiveIndex(selectedIdx);
      return;
    }
    setActiveIndex(findEdgeEnabled(list, false));
  });

  onMount(() => {
    if (props.autoFocus && props.searchable()) {
      queueMicrotask(() => inputRef?.focus());
    }
  });

  const activeOptionId = (): string | undefined => {
    const list = filtered();
    const idx = activeIndex();
    if (idx < 0 || idx >= list.length || list[idx]?.disabled) return undefined;
    return optionId(idx);
  };

  const scrollOptionIntoView = (idx: number): void => {
    optionRefs[idx]?.scrollIntoView?.({ block: "nearest" });
  };

  const handleSelectOption = (option: LanguageOption): void => {
    if (props.disabled() || option.disabled) return;
    props.onSelect(option);
  };

  const handleSearchKeyDown = (event: KeyboardEvent): void => {
    const list = filtered();
    const current = activeIndex();

    switch (event.key) {
      case "ArrowDown": {
        event.preventDefault();
        const next = findNextEnabled(list, current < 0 ? -1 : current, 1);
        if (next >= 0) {
          setActiveIndex(next);
          scrollOptionIntoView(next);
        }
        break;
      }
      case "ArrowUp": {
        event.preventDefault();
        const prev = findNextEnabled(list, current < 0 ? 0 : current, -1);
        if (prev >= 0) {
          setActiveIndex(prev);
          scrollOptionIntoView(prev);
        }
        break;
      }
      case "Home": {
        event.preventDefault();
        const first = findEdgeEnabled(list, false);
        if (first >= 0) {
          setActiveIndex(first);
          scrollOptionIntoView(first);
        }
        break;
      }
      case "End": {
        event.preventDefault();
        const last = findEdgeEnabled(list, true);
        if (last >= 0) {
          setActiveIndex(last);
          scrollOptionIntoView(last);
        }
        break;
      }
      case "Enter": {
        event.preventDefault();
        const target = current >= 0 ? list[current] : undefined;
        if (target && !target.disabled) {
          handleSelectOption(target);
        }
        break;
      }
      case "Escape": {
        if (query().length > 0) {
          event.preventDefault();
          event.stopPropagation();
          setQuery("");
        }
        break;
      }
    }
  };

  const handleOptionKeyDown = (index: number, option: LanguageOption, event: KeyboardEvent): void => {
    const list = filtered();
    const focusAt = (next: number): void => {
      if (next < 0) return;
      setActiveIndex(next);
      optionRefs[next]?.focus();
      scrollOptionIntoView(next);
    };

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        focusAt(findNextEnabled(list, index, 1));
        return;
      case "ArrowUp":
        event.preventDefault();
        focusAt(findNextEnabled(list, index, -1));
        return;
      case "Home":
        event.preventDefault();
        focusAt(findEdgeEnabled(list, false));
        return;
      case "End":
        event.preventDefault();
        focusAt(findEdgeEnabled(list, true));
        return;
      case "Enter":
      case " ":
        event.preventDefault();
        handleSelectOption(option);
        return;
    }

    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const char = normalizeText(event.key);
      if (!char) return;
      for (let offset = 1; offset <= list.length; offset++) {
        const idx = (index + offset) % list.length;
        const candidate = list[idx];
        if (!candidate || candidate.disabled) continue;
        if (
          normalizeText(candidate.nativeName).startsWith(char) ||
          (candidate.englishName && normalizeText(candidate.englishName).startsWith(char)) ||
          normalizeText(candidate.code).startsWith(char)
        ) {
          event.preventDefault();
          focusAt(idx);
          return;
        }
      }
    }
  };

  return (
    <div class="flex flex-col">
      <Show when={props.searchable()}>
        <div class="mb-1.5 border-b border-border/60 pb-2">
          <div class="relative">
            <IconSearch
              size={14}
              class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <input
              ref={(el) => {
                inputRef = el;
              }}
              type="text"
              role="combobox"
              aria-label={props.searchPlaceholder()}
              aria-autocomplete="list"
              aria-expanded="true"
              aria-controls={filtered().length > 0 ? listboxId : undefined}
              aria-activedescendant={activeOptionId()}
              value={query()}
              disabled={props.disabled()}
              placeholder={props.searchPlaceholder()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={handleSearchKeyDown}
              class="h-8 w-full rounded-md border border-input bg-background pl-8 pr-7 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            />
            <Show when={query().length > 0}>
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setQuery("");
                  inputRef?.focus();
                }}
                class="absolute right-1.5 top-1/2 inline-flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <IconX size={13} />
              </button>
            </Show>
          </div>
          <Show when={query().trim().length > 0}>
            <div role="status" aria-live="polite" class="sr-only">
              {filtered().length === 0
                ? props.emptyMessage()
                : `${filtered().length} ${filtered().length === 1 ? "language" : "languages"} available`}
            </div>
          </Show>
        </div>
      </Show>

      <Show
        when={filtered().length > 0}
        fallback={
          <p class="px-2.5 py-6 text-center text-sm text-muted-foreground">
            {props.emptyMessage()}
          </p>
        }
      >
        <ul
          id={listboxId}
          role="listbox"
          aria-label={props.ariaLabel()}
          class={cn("flex flex-col gap-0.5 overflow-y-auto pr-0.5", props.listMaxHeightClass)}
        >
          <For each={filtered()}>
            {(option, index) => {
              const isSelected = () => props.selectedCode() === option.code;
              const isDisabled = () => Boolean(option.disabled || props.disabled());
              const isHighlighted = () => activeIndex() === index() && !isDisabled();
              const secondary = secondaryLabelOf(option);
              const shortCode = shortCodeOf(option);

              return (
                <li
                  ref={(el) => {
                    optionRefs[index()] = el;
                  }}
                  id={optionId(index())}
                  role="option"
                  aria-selected={isSelected()}
                  aria-disabled={isDisabled() ? "true" : undefined}
                  tabIndex={
                    props.searchable()
                      ? undefined
                      : activeIndex() === index() && !isDisabled()
                        ? 0
                        : -1
                  }
                  onMouseDown={(e) => {
                    if (props.searchable()) e.preventDefault();
                  }}
                  onMouseEnter={() => {
                    if (!isDisabled()) setActiveIndex(index());
                  }}
                  onClick={() => handleSelectOption(option)}
                  onKeyDown={(e) => {
                    if (!props.searchable()) handleOptionKeyDown(index(), option, e);
                  }}
                  class={cn(
                    "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-popover-foreground transition-colors select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isSelected() && "bg-accent/60 font-medium",
                    isHighlighted() && "bg-accent text-accent-foreground",
                    isDisabled() && "pointer-events-none cursor-not-allowed opacity-45",
                  )}
                >
                  <Show
                    when={option.flag !== undefined}
                    fallback={
                      <span
                        aria-hidden="true"
                        class={cn(
                          "grid h-6 min-w-8 shrink-0 place-items-center rounded-md border px-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider",
                          isSelected()
                            ? "border-primary/40 bg-primary/10 text-primary"
                            : "border-border bg-muted/60 text-muted-foreground",
                        )}
                      >
                        {shortCode}
                      </span>
                    }
                  >
                    <span
                      aria-hidden="true"
                      class="grid size-7 shrink-0 place-items-center rounded-md border border-border/70 bg-muted/50 text-sm"
                    >
                      {option.flag}
                    </span>
                  </Show>

                  <span class="min-w-0 flex-1">
                    <span
                      lang={option.code}
                      dir={option.dir ?? "ltr"}
                      class="block truncate text-sm leading-snug"
                    >
                      {option.nativeName}
                    </span>
                    <Show when={secondary}>
                      {(label) => (
                        <span class="block truncate text-xs text-muted-foreground">
                          {label()}
                        </span>
                      )}
                    </Show>
                  </span>

                  <span class="flex shrink-0 items-center gap-1.5">
                    <Show when={props.showDirectionBadge() && option.dir === "rtl"}>
                      <span
                        aria-hidden="true"
                        class="rounded border border-border bg-muted/60 px-1 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-muted-foreground"
                      >
                        RTL
                      </span>
                    </Show>
                    <Show when={isSelected()}>
                      <IconCheck size={14} class="text-primary" />
                    </Show>
                  </span>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>
    </div>
  );
}

/**
 * Accessible, responsive, searchable language selector built on {@link Popover}, {@link Sheet},
 * and `@pelen/kit/themes` Semantic Tokens.
 *
 * @param props - Language options, selection callbacks, trigger variant, presentation mode, and opt-in persistence/document sync.
 * @returns The rendered language picker trigger and overlay or inline listbox.
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { LanguagePicker } from "@pelen/kit/ui";
 *
 * export function LocaleBar() {
 *   const [locale, setLocale] = createSignal("en");
 *   return (
 *     <LanguagePicker
 *       value={locale()}
 *       onChange={(code) => setLocale(code)}
 *       align="end"
 *     />
 *   );
 * }
 * ```
 */
export function LanguagePicker(props: LanguagePickerProps): JSX.Element {
  const uid = createUniqueId();
  const inheritedMode = useContext(ThemeSwitcherModeContext);
  const [internalValue, setInternalValue] = createSignal<string | undefined>(undefined);
  const [popoverOpen, setPopoverOpen] = createSignal(false);
  const [sheetOpen, setSheetOpen] = createSignal(false);

  const dedupedLanguages = createMemo<readonly LanguageOption[]>(() => {
    const source = props.languages ?? DEFAULT_LANGUAGES;
    const seen = new Set<string>();
    const result: LanguageOption[] = [];
    for (const option of source) {
      const key = option.code.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(option);
    }
    return result;
  });

  const isControlled = (): boolean => props.value !== undefined;
  const mode = (): LanguagePickerMode => props.mode ?? inheritedMode ?? "auto";
  const variant = (): LanguagePickerVariant => props.variant ?? "default";
  const ariaLabel = (): string => props.ariaLabel ?? "Language";
  const placeholder = (): string => props.placeholder ?? "Select language";
  const title = (): string => props.title ?? "Language";
  const searchPlaceholder = (): string => props.searchPlaceholder ?? "Search languages…";
  const emptyMessage = (): string => props.emptyMessage ?? "No languages found";
  const showDirectionBadge = (): boolean => props.showDirectionBadge ?? true;
  const isDisabled = (): boolean => Boolean(props.disabled);
  const isSearchable = (): boolean =>
    props.searchable ?? dedupedLanguages().length >= (props.searchThreshold ?? 8);

  const selectedCode = createMemo<string | undefined>(() => {
    if (isControlled()) return props.value;
    const stored = internalValue();
    if (stored !== undefined) return stored;
    const list = dedupedLanguages();
    if (props.defaultValue !== undefined) {
      const explicit = list.find((o) => o.code === props.defaultValue);
      if (explicit) return explicit.code;
    }
    return list.find((o) => !o.disabled)?.code;
  });

  const selectedOption = createMemo<LanguageOption | undefined>(() => {
    const code = selectedCode();
    if (code === undefined) return undefined;
    return dedupedLanguages().find((o) => o.code === code);
  });

  onMount(() => {
    if (isControlled() || !props.storageKey) return;
    try {
      const saved = window.localStorage.getItem(props.storageKey);
      if (!saved) return;
      const match = dedupedLanguages().find((o) => o.code === saved && !o.disabled);
      if (match) setInternalValue(match.code);
    } catch {
      // Ignore restricted or unavailable storage environments.
    }
  });

  createEffect(() => {
    if (typeof document === "undefined") return;
    const current = selectedOption();
    if (!current) return;
    if (props.syncDocumentLang) {
      document.documentElement.lang = current.code;
    }
    if (props.syncDocumentDir) {
      document.documentElement.dir = current.dir ?? "ltr";
    }
  });

  const selectOption = (option: LanguageOption): void => {
    if (isDisabled() || option.disabled) return;
    if (!isControlled()) {
      setInternalValue(option.code);
    }
    if (props.storageKey) {
      try {
        window.localStorage.setItem(props.storageKey, option.code);
      } catch {
        // Ignore restricted or unavailable storage environments.
      }
    }
    props.onChange?.(option.code, option);
  };

  const handlePopoverOpenChange = (next: boolean): void => {
    setPopoverOpen(next);
    props.onOpenChange?.(next);
  };

  const handleSheetOpenChange = (next: boolean): void => {
    setSheetOpen(next);
    props.onOpenChange?.(next);
  };

  const triggerClass = (responsiveClass: string): string => {
    const v = variant();
    if (v === "icon") {
      return cn(
        buttonVariants({ variant: "ghost", size: "icon" }),
        responsiveClass,
        props.class,
      );
    }
    if (v === "compact") {
      return cn(
        buttonVariants({ variant: "outline", size: "sm" }),
        "gap-1.5 px-2.5",
        responsiveClass,
        props.class,
      );
    }
    return cn(
      buttonVariants({ variant: "outline", size: "md" }),
      "gap-2 px-3",
      responsiveClass,
      props.class,
    );
  };

  const iconAriaLabel = (): string | undefined => {
    if (variant() !== "icon") return undefined;
    const active = selectedOption();
    return active ? `${ariaLabel()}: ${active.nativeName}` : ariaLabel();
  };

  const renderTriggerBody = (isOpen: () => boolean): JSX.Element => (
    <Switch>
      <Match when={variant() === "icon"}>
        <GlobeIcon size={16} />
      </Match>
      <Match when={variant() === "compact"}>
        <>
          <span class="sr-only">{ariaLabel()}: </span>
          <GlobeIcon size={15} class="text-muted-foreground" />
          <span class="font-mono text-xs font-semibold uppercase tracking-wide">
            {selectedOption() ? shortCodeOf(selectedOption()!) : placeholder()}
          </span>
          <IconChevronDown
            size={14}
            class={cn(
              "text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
              isOpen() && "rotate-180",
            )}
          />
        </>
      </Match>
      <Match when={variant() === "default"}>
        <>
          <span class="sr-only">{ariaLabel()}: </span>
          <GlobeIcon size={16} class="text-muted-foreground" />
          <span
            lang={selectedOption()?.code}
            dir={selectedOption()?.dir ?? "ltr"}
            class={cn(
              "max-w-36 truncate font-medium",
              !selectedOption() && "text-muted-foreground",
            )}
          >
            {selectedOption()?.nativeName ?? placeholder()}
          </span>
          <Show when={selectedOption()}>
            {(opt) => (
              <span
                aria-hidden="true"
                class="rounded bg-muted px-1 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground"
              >
                {shortCodeOf(opt())}
              </span>
            )}
          </Show>
          <IconChevronDown
            size={14}
            class={cn(
              "text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
              isOpen() && "rotate-180",
            )}
          />
        </>
      </Match>
    </Switch>
  );

  const renderPopover = (responsive: boolean): JSX.Element => (
    <Popover
      open={popoverOpen()}
      onOpenChange={handlePopoverOpenChange}
      placement={props.align === "start" ? "bottom-start" : "bottom-end"}
    >
      <PopoverTrigger
        disabled={isDisabled()}
        aria-label={iconAriaLabel()}
        class={triggerClass(responsive ? "hidden md:inline-flex" : "inline-flex")}
      >
        {renderTriggerBody(popoverOpen)}
      </PopoverTrigger>
      <PopoverContent aria-label={ariaLabel()} class="w-72 p-2">
        <LanguageListPanel
          idPrefix={`${uid}-popover`}
          languages={dedupedLanguages}
          selectedCode={selectedCode}
          searchable={isSearchable}
          searchPlaceholder={searchPlaceholder}
          emptyMessage={emptyMessage}
          ariaLabel={ariaLabel}
          showDirectionBadge={showDirectionBadge}
          disabled={isDisabled}
          autoFocus
          listMaxHeightClass="max-h-72"
          onSelect={(option) => {
            selectOption(option);
            handlePopoverOpenChange(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );

  const renderSheet = (responsive: boolean): JSX.Element => (
    <Sheet open={sheetOpen()} onOpenChange={handleSheetOpenChange}>
      <SheetTrigger
        disabled={isDisabled()}
        aria-label={iconAriaLabel()}
        class={triggerClass(responsive ? "inline-flex md:hidden" : "inline-flex")}
      >
        {renderTriggerBody(sheetOpen)}
      </SheetTrigger>
      <SheetContent side="bottom">
        <SheetTitle class="mb-3">{title()}</SheetTitle>
        <LanguageListPanel
          idPrefix={`${uid}-sheet`}
          languages={dedupedLanguages}
          selectedCode={selectedCode}
          searchable={isSearchable}
          searchPlaceholder={searchPlaceholder}
          emptyMessage={emptyMessage}
          ariaLabel={ariaLabel}
          showDirectionBadge={showDirectionBadge}
          disabled={isDisabled}
          autoFocus
          listMaxHeightClass="max-h-[55dvh]"
          onSelect={(option) => {
            selectOption(option);
            handleSheetOpenChange(false);
          }}
        />
      </SheetContent>
    </Sheet>
  );

  return (
    <Switch>
      <Match when={mode() === "inline"}>
        <div class={cn("flex flex-col gap-2", props.class)}>
          <LanguageListPanel
            idPrefix={`${uid}-inline`}
            languages={dedupedLanguages}
            selectedCode={selectedCode}
            searchable={isSearchable}
            searchPlaceholder={searchPlaceholder}
            emptyMessage={emptyMessage}
            ariaLabel={ariaLabel}
            showDirectionBadge={showDirectionBadge}
            disabled={isDisabled}
            autoFocus={false}
            listMaxHeightClass="max-h-72"
            onSelect={selectOption}
          />
        </div>
      </Match>
      <Match when={mode() === "popover"}>{renderPopover(false)}</Match>
      <Match when={mode() === "sheet"}>{renderSheet(false)}</Match>
      <Match when={mode() === "auto"}>
        <>
          {renderPopover(true)}
          {renderSheet(true)}
        </>
      </Match>
    </Switch>
  );
}
```

- [ ] Export `LanguagePicker`, `DEFAULT_LANGUAGES`, and all types from `src/ui/index.ts` (alphabetically right after `Label`):

```ts
export { Label, type LabelProps } from "./primitives/label.js";
export {
  DEFAULT_LANGUAGES,
  LanguagePicker,
  type LanguageOption,
  type LanguagePickerMode,
  type LanguagePickerProps,
  type LanguagePickerVariant,
} from "./primitives/language-picker.js";
```

- [ ] Build and update the public API snapshot, then inspect `git diff tests/ui/__snapshots__/public-api.test.tsx.snap` to confirm only `"DEFAULT_LANGUAGES"` and `"LanguagePicker"` were added:
  - Command: `npm run build && npx vitest run --project ui tests/ui/public-api.test.tsx -u`
  - Expected: PASS, snapshot diff adds strictly `"DEFAULT_LANGUAGES"` and `"LanguagePicker"`.

- [ ] Run Task 1 verification gates:
  - Command: `npx vitest run --project ui tests/ui/language-picker.test.tsx tests/ui/public-api.test.tsx && npx vitest run tests/boundaries.test.ts && npm run docs:coverage -- --entry ui`
  - Expected: All UI unit/a11y tests pass (0 axe violations), subpath boundary tests pass, and `docs:coverage` for `ui` passes with 0 missing TSDoc entries or failing `@example` snippets.
  - Note: `tests/scripts/verification-reach.test.ts` is intentionally verified in Task 2 once `demo/src/views/SettingsView.tsx` and `scripts/lib/verification-matrix.mjs` are updated together.

- [ ] Commit Task 1:
  - `git add src/ui/primitives/language-picker.tsx src/ui/index.ts tests/ui/language-picker.test.tsx tests/ui/public-api.test.tsx tests/ui/__snapshots__/public-api.test.tsx.snap`
  - `git commit -m "feat(ui): add LanguagePicker primitive and DEFAULT_LANGUAGES"`

---

## Task 2: Demo Settings Integration, Verification Matrix Mapping, and Settings E2E Coverage

**Files:**
- Modify: `tests/scripts/verification-matrix.test.ts`
- Modify: `scripts/lib/verification-matrix.mjs`
- Modify: `demo/src/views/SettingsView.tsx`
- Modify: `tests/e2e/settings.e2e.ts`

### Step 1: Write failing Verification Matrix test (`tester` red step, uncommitted)

- [ ] In `tests/scripts/verification-matrix.test.ts`, add the `language-picker.tsx` row right after `src/ui/primitives/label.tsx` in the `planFor path map` `it.each([...])` table:

```ts
    ["src/ui/primitives/label.tsx", "V0 V1 V2 V3 V9", "eval,settings", "eval,settings"],
    ["src/ui/primitives/language-picker.tsx", "V0 V1 V2 V3 V9", "settings", "settings"],
```

- [ ] Run the matrix test to confirm it fails before updating the path map (TDD red step):
  - Command: `npx vitest run tests/scripts/verification-matrix.test.ts`
  - Expected: FAIL (`src/ui/primitives/language-picker.tsx` currently falls through to `"shared UI"` with journeys `"tasks,eval"` and shots `ALL` instead of `"settings"`).

### Step 2: Update Verification Matrix, wire `SettingsView.tsx`, and add E2E test (`implementer` green step)

- [ ] In `scripts/lib/verification-matrix.mjs`, add `"src/ui/primitives/language-picker.tsx"` to `SHARED_UI_ELSEWHERE.settings`:

```js
  settings: [
    "src/ui/primitives/label.tsx",
    "src/ui/primitives/language-picker.tsx",
  ],
```

- [ ] In `demo/src/views/SettingsView.tsx`, import `LanguagePicker` from `@pelen/kit/ui` (never `../src/*`) and render it inside `<header class="page-heading">` beside `<h1>Settings</h1>`:

```tsx
import {
  AiSettingsPanel,
  Badge,
  CodeBlock,
  LanguagePicker,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  UsageCostPanel,
} from "@pelen/kit/ui";
```

And in `SettingsView`:

```tsx
      <header class="page-heading">
        <h1>Settings</h1>
        <LanguagePicker align="end" storageKey="pelenloth:language" syncDocumentLang />
      </header>
```

- [ ] In `tests/e2e/settings.e2e.ts`, append a dedicated Playwright E2E test verifying offline search, selection, `<html lang>` sync, reload persistence, and axe accessibility on `settings`:

```ts
test("changes the UI language, persists across reload, and syncs html lang", async ({ page, open, checkA11y }) => {
  await open("settings");

  const trigger = page.getByRole("button", { name: /^Language:/ });
  await expect(trigger).toBeVisible();
  await expect(trigger).toContainText("English");

  await trigger.click();
  const search = page.getByRole("combobox", { name: "Search languages…" });
  await expect(search).toBeFocused();
  await search.fill("francais");
  await page.getByRole("option", { name: /Français/ }).click();

  await expect(trigger).toContainText("Français");
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("fr");
  await checkA11y("settings");

  await page.reload();
  await expect(page.getByRole("button", { name: /^Language:/ })).toContainText("Français");
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("fr");

  // Reset back to English
  await page.getByRole("button", { name: /^Language:/ }).click();
  await page.getByRole("combobox", { name: "Search languages…" }).fill("english");
  await page.getByRole("option", { name: /English/ }).click();
  await expect(page.getByRole("button", { name: /^Language:/ })).toContainText("English");
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("en");
});
```

- [ ] Run Task 2 verification gates:
  - Command: `npm run build && npx vitest run tests/scripts/verification-matrix.test.ts tests/scripts/verification-reach.test.ts && npm --prefix demo run typecheck`
  - Expected: All matrix tests and demo reachability assertions pass (`selectedButNotImported`, `missing`, and `withoutJourney` are all empty), and `demo` TypeScript check passes with 0 errors.

- [ ] Commit Task 2:
  - `git add scripts/lib/verification-matrix.mjs tests/scripts/verification-matrix.test.ts demo/src/views/SettingsView.tsx tests/e2e/settings.e2e.ts`
  - `git commit -m "feat(demo): add LanguagePicker to SettingsView and map verification surface"`

---

## Task 3: Site Catalog, Interactive Preview, Docs, and Public `pelen-ui` Skill

**Files:**
- Modify: `site/content/components.json`
- Modify: `site/content/components.md`
- Modify: `site/src/registry/previews.tsx`
- Modify: `skills/pelen-ui/SKILL.md`
- Regenerate: `src/skills/data.ts` (via `npm run skills:write`)
- Verify (already present): `GLOSSARY.md` (already defines `### Language Picker`)

### Step 1: Confirm existing docs/site gate fails before registration (`tester` red step, uncommitted)

- [ ] Run `npm run build && npm run docs:check` to confirm Rule 6 detects `LanguagePicker` as missing from `site/content/components.json` and `skills/pelen-ui/SKILL.md`:
  - Command: `npm run build && npm run docs:check`
  - Expected: FAIL reporting `LanguagePicker` missing from `site/content/components.json` and/or `skills/pelen-ui/SKILL.md`.

### Step 2: Register `LanguagePicker` in site catalog, docs, preview, and skill (`implementer` green step)

- [ ] In `site/content/components.json`, add the `"language-picker"` entry under `"primitives"` immediately after the `"select"` entry:

```json
  {
    "slug": "language-picker",
    "name": "LanguagePicker",
    "export": "LanguagePicker",
    "category": "primitives",
    "description": "Responsive, searchable language selector (desktop popover, mobile bottom sheet, or inline listbox) with curated DEFAULT_LANGUAGES, diacritic-tolerant search, script-aware lang/dir rendering, and opt-in persistence.",
    "usage": "import { createSignal } from \"solid-js\";\nimport { LanguagePicker } from \"@pelen/kit/ui\";\n\nexport function LocaleControl() {\n  const [locale, setLocale] = createSignal(\"en\");\n  return <LanguagePicker value={locale()} onChange={(code) => setLocale(code)} align=\"end\" />;\n}",
    "propsInterface": "LanguagePickerProps"
  },
```

- [ ] In `site/content/components.md` (Primitives bullet), add `` `LanguagePicker` `` right after `` `Select` ``:
  - Replace: `` `Field`, `Select`, `Switch`, ``
  - With: `` `Field`, `Select`, `LanguagePicker`, `Switch`, ``

- [ ] In `site/src/registry/previews.tsx`:
  1. Add `DEFAULT_LANGUAGES` and `LanguagePicker` to the `@pelen/kit/ui` import list (alphabetically).
  2. Add `LanguagePickerPreview` beside `Header`:

```tsx
function LanguagePickerPreview() {
  const [locale, setLocale] = createSignal("en");
  const active = () => DEFAULT_LANGUAGES.find((option) => option.code === locale()) ?? DEFAULT_LANGUAGES[0];

  return (
    <div class="flex flex-wrap items-center gap-3">
      <LanguagePicker
        mode="popover"
        variant="default"
        value={locale()}
        onChange={(code) => setLocale(code)}
        align="start"
      />
      <LanguagePicker
        mode="popover"
        variant="compact"
        value={locale()}
        onChange={(code) => setLocale(code)}
        align="start"
      />
      <LanguagePicker
        mode="popover"
        variant="icon"
        value={locale()}
        onChange={(code) => setLocale(code)}
        align="start"
      />
      <Badge variant="outline">
        {active().code} · {(active().dir ?? "ltr").toUpperCase()}
      </Badge>
    </div>
  );
}
```

  3. Register `"language-picker": LanguagePickerPreview,` inside `PREVIEWS` right after `"select": ProviderSelect,`.

- [ ] In `skills/pelen-ui/SKILL.md` (`### Core UI Primitives & 68 Icons`), document `LanguagePicker` and `DEFAULT_LANGUAGES`:
  - Replace: `- Forms: \`Input\`, \`Textarea\`, \`Label\`, \`Field\`, \`Select\`, \`Switch\`, \`Checkbox\`.`
  - With: `- Forms: \`Input\`, \`Textarea\`, \`Label\`, \`Field\`, \`Select\`, \`LanguagePicker\` (\`DEFAULT_LANGUAGES\`), \`Switch\`, \`Checkbox\`.`

- [ ] Verify `GLOSSARY.md` contains `### Language Picker` (already committed; no edit required).

- [ ] Regenerate embedded skill data:
  - Command: `npm run skills:write`
  - Expected: `src/skills/data.ts` updated with the edited `skills/pelen-ui/SKILL.md`.

- [ ] Run Task 3 verification gates (V6 + docs sync):
  - Command: `npm run build && npx vitest run tests/site tests/skills && npm run docs:check && npm run site:build && npm run guard:bundle -- --bundle site/dist`
  - Expected: All site and skill tests pass, `docs:check` passes with 0 errors (snippets compile, Rule 6 coverage satisfied), `site:build` generates `/components/language-picker` cleanly, and `guard:bundle` passes with 0 secret/server leaks.

- [ ] Commit Task 3:
  - `git add site/content/components.json site/content/components.md site/src/registry/previews.tsx skills/pelen-ui/SKILL.md src/skills/data.ts`
  - `git commit -m "docs(ui): register LanguagePicker in site catalog, preview, and pelen-ui skill"`

---

## Task 4: Full Verification Matrix Execution (Phase 4)

- [ ] Compute the authoritative Verification Plan: `npm run verify:plan` (and run V8 `npm run verify:package` if selected).
- [ ] Run V0 and V1 root gates: `npm run guard && npm run lint && npm run typecheck && npm run test && npm run docs:coverage && npm run docs:check`.
- [ ] Run V2 and V3 offline demo verification with screenshots: `npm run verify:demo -- --surface settings --shots --before`, plus an ad-hoc open-popover / open-sheet visual capture if helpful, inspect every PNG, publish media with `npm run verify:publish-media`, and capture local summary paths with `npm run verify:publish-media -- --summary`.
- [ ] Verify V6 generated site page `site/dist/components/language-picker/index.html` and bundle scan.
- [ ] Confirm V9 cleanup and pass `npm run verify:check`.
