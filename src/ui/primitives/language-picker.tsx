import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
  useContext,
  type JSX,
} from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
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
  /** Optional English or secondary name matched during search and typeahead. */
  readonly englishName?: string;
  /** Optional region or script qualifier matched during search. */
  readonly region?: string;
  /** Short monogram code displayed in `"compact"` triggers and fallback badges. Defaults to the uppercased primary BCP-47 subtag. */
  readonly shortCode?: string;
  /** Optional custom flag emoji or element rendered in place of the built-in country flag or fallback monogram pill. */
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

type BuiltInFlagKey =
  | "en"
  | "de"
  | "fr"
  | "es"
  | "it"
  | "pt"
  | "nl"
  | "pl"
  | "tr"
  | "ja"
  | "ko"
  | "zh"
  | "ar"
  | "hi";

const BUILT_IN_FLAG_BY_CODE: Readonly<Record<string, BuiltInFlagKey>> = Object.freeze({
  en: "en",
  "en-gb": "en",
  de: "de",
  "de-de": "de",
  fr: "fr",
  "fr-fr": "fr",
  es: "es",
  "es-es": "es",
  it: "it",
  "it-it": "it",
  pt: "pt",
  "pt-pt": "pt",
  nl: "nl",
  "nl-nl": "nl",
  pl: "pl",
  "pl-pl": "pl",
  tr: "tr",
  "tr-tr": "tr",
  ja: "ja",
  "ja-jp": "ja",
  ko: "ko",
  "ko-kr": "ko",
  "zh-hans": "zh",
  "zh-cn": "zh",
  ar: "ar",
  "ar-sa": "ar",
  hi: "hi",
  "hi-in": "hi",
});

function builtInFlagKeyOf(code: string): BuiltInFlagKey | undefined {
  const normalized = code.trim().toLowerCase().replace(/_/g, "-");
  return Object.hasOwn(BUILT_IN_FLAG_BY_CODE, normalized)
    ? BUILT_IN_FLAG_BY_CODE[normalized]
    : undefined;
}

function cloneFlagElement(flag: JSX.Element): JSX.Element {
  if (typeof flag === "function") {
    return cloneFlagElement((flag as () => JSX.Element)());
  }
  if (typeof Node !== "undefined" && flag instanceof Node) {
    return flag.cloneNode(true) as JSX.Element;
  }
  if (Array.isArray(flag)) {
    return flag.map((item) => cloneFlagElement(item));
  }
  return flag;
}

function BuiltInFlag(props: { code: BuiltInFlagKey; class?: string }): JSX.Element {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 18"
      aria-hidden="true"
      data-flag={props.code}
      class={cn(
        "block h-[15px] w-[20px] shrink-0 overflow-hidden rounded-[3px]",
        props.class,
      )}
    >
      <Switch>
        <Match when={props.code === "en"}>
          <>
            <rect width="24" height="18" fill="#012169" />
            <path d="M0 0L24 18M24 0L0 18" stroke="#FFFFFF" stroke-width="3.6" />
            <path d="M0 0L24 18M24 0L0 18" stroke="#C8102E" stroke-width="1.8" />
            <path d="M12 0V18M0 9H24" stroke="#FFFFFF" stroke-width="5.2" />
            <path d="M12 0V18M0 9H24" stroke="#C8102E" stroke-width="3" />
          </>
        </Match>
        <Match when={props.code === "de"}>
          <>
            <rect width="24" height="6" y="0" fill="#111111" />
            <rect width="24" height="6" y="6" fill="#DD0000" />
            <rect width="24" height="6" y="12" fill="#FFCE00" />
          </>
        </Match>
        <Match when={props.code === "fr"}>
          <>
            <rect width="8" height="18" x="0" fill="#002395" />
            <rect width="8" height="18" x="8" fill="#FFFFFF" />
            <rect width="8" height="18" x="16" fill="#ED2939" />
          </>
        </Match>
        <Match when={props.code === "es"}>
          <>
            <rect width="24" height="18" fill="#AA151B" />
            <rect width="24" height="9" y="4.5" fill="#F1BF00" />
            <rect width="2.6" height="3.6" x="5.4" y="7.2" rx="0.6" fill="#AA151B" />
          </>
        </Match>
        <Match when={props.code === "it"}>
          <>
            <rect width="8" height="18" x="0" fill="#009246" />
            <rect width="8" height="18" x="8" fill="#FFFFFF" />
            <rect width="8" height="18" x="16" fill="#CE2B37" />
          </>
        </Match>
        <Match when={props.code === "pt"}>
          <>
            <rect width="24" height="18" fill="#DA291C" />
            <rect width="9.5" height="18" fill="#006600" />
            <circle cx="9.5" cy="9" r="3.2" fill="#FFCC00" />
            <circle cx="9.5" cy="9" r="1.8" fill="#DA291C" />
          </>
        </Match>
        <Match when={props.code === "nl"}>
          <>
            <rect width="24" height="6" y="0" fill="#AE1C28" />
            <rect width="24" height="6" y="6" fill="#FFFFFF" />
            <rect width="24" height="6" y="12" fill="#21468B" />
          </>
        </Match>
        <Match when={props.code === "pl"}>
          <>
            <rect width="24" height="9" y="0" fill="#FFFFFF" />
            <rect width="24" height="9" y="9" fill="#DC143C" />
          </>
        </Match>
        <Match when={props.code === "tr"}>
          <>
            <rect width="24" height="18" fill="#E30A17" />
            <circle cx="9.6" cy="9" r="4.2" fill="#FFFFFF" />
            <circle cx="10.9" cy="9" r="3.3" fill="#E30A17" />
            <polygon
              points="15.4,6.9 16.0,8.5 17.7,8.5 16.3,9.5 16.8,11.1 15.4,10.1 14.0,11.1 14.5,9.5 13.1,8.5 14.8,8.5"
              fill="#FFFFFF"
            />
          </>
        </Match>
        <Match when={props.code === "ja"}>
          <>
            <rect width="24" height="18" fill="#FFFFFF" />
            <circle cx="12" cy="9" r="4.8" fill="#BC002D" />
          </>
        </Match>
        <Match when={props.code === "ko"}>
          <>
            <rect width="24" height="18" fill="#FFFFFF" />
            <path d="M12 4.8A4.2 4.2 0 0 1 16.2 9A2.1 2.1 0 0 1 12 9A2.1 2.1 0 0 0 7.8 9A4.2 4.2 0 0 1 12 4.8Z" fill="#CD2E3A" />
            <path d="M12 13.2A4.2 4.2 0 0 1 7.8 9A2.1 2.1 0 0 1 12 9A2.1 2.1 0 0 0 16.2 9A4.2 4.2 0 0 1 12 13.2Z" fill="#0047A0" />
            <path d="M4.2 5.4L6.4 3.4M5.4 6.6L7.6 4.6M19.8 5.4L17.6 3.4M18.6 6.6L16.4 4.6M4.2 12.6L6.4 14.6M5.4 11.4L7.6 13.4M19.8 12.6L17.6 14.6M18.6 11.4L16.4 13.4" stroke="#111111" stroke-width="0.95" stroke-linecap="round" />
          </>
        </Match>
        <Match when={props.code === "zh"}>
          <>
            <rect width="24" height="18" fill="#DE2910" />
            <polygon
              points="5.6,3.2 6.3,5.1 8.3,5.1 6.7,6.3 7.3,8.2 5.6,7.0 3.9,8.2 4.5,6.3 2.9,5.1 4.9,5.1"
              fill="#FFDE00"
            />
            <circle cx="9.8" cy="3.4" r="0.8" fill="#FFDE00" />
            <circle cx="11.1" cy="5.0" r="0.8" fill="#FFDE00" />
            <circle cx="11.1" cy="7.2" r="0.8" fill="#FFDE00" />
            <circle cx="9.8" cy="8.8" r="0.8" fill="#FFDE00" />
          </>
        </Match>
        <Match when={props.code === "ar"}>
          <>
            <rect width="24" height="18" fill="#006C35" />
            <rect x="6" y="6.2" width="12" height="2.2" rx="1.1" fill="#FFFFFF" />
            <rect x="6.5" y="11" width="11" height="1.2" rx="0.6" fill="#FFFFFF" />
          </>
        </Match>
        <Match when={props.code === "hi"}>
          <>
            <rect width="24" height="6" y="0" fill="#FF9933" />
            <rect width="24" height="6" y="6" fill="#FFFFFF" />
            <rect width="24" height="6" y="12" fill="#138808" />
            <circle cx="12" cy="9" r="2.1" fill="none" stroke="#000080" stroke-width="0.9" />
            <circle cx="12" cy="9" r="0.55" fill="#000080" />
          </>
        </Match>
      </Switch>
      <rect
        x="0.5"
        y="0.5"
        width="23"
        height="17"
        rx="2.5"
        fill="none"
        stroke="currentColor"
        stroke-opacity="0.16"
        stroke-width="1"
      />
    </svg>
  );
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
  const ui = usePelenUi();
  const [query, setQuery] = createSignal("");
  const [activeIndex, setActiveIndex] = createSignal(-1);
  let inputRef: HTMLInputElement | undefined;
  const optionRefs = new Map<string, HTMLLIElement>();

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
    if (props.disabled()) return undefined;
    const list = filtered();
    const idx = activeIndex();
    if (idx < 0 || idx >= list.length || list[idx]?.disabled) return undefined;
    return optionId(idx);
  };

  const scrollOptionIntoView = (idx: number): void => {
    const code = filtered()[idx]?.code;
    const el = code ? optionRefs.get(code) : undefined;
    el?.scrollIntoView?.({ block: "nearest" });
  };

  const handleSelectOption = (option: LanguageOption): void => {
    if (props.disabled() || option.disabled) return;
    props.onSelect(option);
  };

  const handleSearchKeyDown = (event: KeyboardEvent): void => {
    // keyCode 229 covers IME composition in browsers that do not set isComposing.
    if (event.isComposing || event.keyCode === 229) {
      if (event.key === "Escape") event.stopPropagation();
      return;
    }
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
      const code = filtered()[next]?.code;
      const el = code ? optionRefs.get(code) : undefined;
      el?.focus();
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
              aria-expanded={filtered().length > 0 ? "true" : "false"}
              aria-controls={filtered().length > 0 ? listboxId : undefined}
              aria-activedescendant={activeOptionId()}
              value={query()}
              disabled={props.disabled()}
              placeholder={props.searchPlaceholder()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              on:keydown={handleSearchKeyDown}
              class="h-8 w-full rounded-md border border-input bg-background pl-8 pr-7 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            />
            <Show when={query().length > 0}>
              <button
                type="button"
                aria-label={ui.messages().primitives.languageClearSearch}
                disabled={props.disabled()}
                onClick={() => {
                  setQuery("");
                  inputRef?.focus();
                }}
                class="absolute right-1.5 top-1/2 inline-flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
              >
                <IconX size={13} />
              </button>
            </Show>
          </div>
          <Show when={query().trim().length > 0 && filtered().length > 0}>
            <div role="status" aria-live="polite" class="sr-only">
              {ui.messages().primitives.languageAvailableCount(filtered().length)}
            </div>
          </Show>
        </div>
      </Show>

      <Show
        when={filtered().length > 0}
        fallback={
          <p
            role="status"
            aria-live="polite"
            class="px-2.5 py-6 text-center text-sm text-muted-foreground"
          >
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
              const shortCode = shortCodeOf(option);
              const builtInFlag = builtInFlagKeyOf(option.code);
              let rowEl: HTMLLIElement | undefined;

              onCleanup(() => {
                if (rowEl && optionRefs.get(option.code) === rowEl) {
                  optionRefs.delete(option.code);
                }
              });

              return (
                <li
                  ref={(el) => {
                    rowEl = el;
                    optionRefs.set(option.code, el);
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
                    if (props.searchable() && !isDisabled()) setActiveIndex(index());
                  }}
                  onClick={() => handleSelectOption(option)}
                  onKeyDown={(e) => {
                    if (!props.searchable()) handleOptionKeyDown(index(), option, e);
                  }}
                  class={cn(
                    "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left text-popover-foreground transition-colors select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    !props.searchable() && "hover:bg-accent/70 hover:text-accent-foreground",
                    isSelected() && "bg-accent/60 font-medium",
                    isHighlighted() && "bg-accent text-accent-foreground",
                    isDisabled() && "pointer-events-none cursor-not-allowed opacity-45",
                  )}
                >
                  <Show
                    when={option.flag !== undefined}
                    fallback={
                      <Show
                        when={builtInFlag}
                        fallback={
                          <span
                            aria-hidden="true"
                            class={cn(
                              "grid h-5 min-w-6 shrink-0 place-items-center rounded border px-1 font-mono text-[10px] font-semibold uppercase tracking-wider",
                              isSelected()
                                ? "border-primary/40 bg-primary/10 text-primary"
                                : "border-border bg-muted/60 text-muted-foreground",
                            )}
                          >
                            {shortCode}
                          </span>
                        }
                      >
                        {(flagKey) => <BuiltInFlag code={flagKey()} />}
                      </Show>
                    }
                  >
                    <span
                      aria-hidden="true"
                      class="grid h-5 min-w-5 shrink-0 place-items-center text-sm leading-none"
                    >
                      {cloneFlagElement(option.flag)}
                    </span>
                  </Show>

                  <span
                    lang={option.code}
                    dir={option.dir ?? "ltr"}
                    class="min-w-0 flex-1 truncate text-sm leading-snug"
                  >
                    {option.nativeName}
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
  const ui = usePelenUi();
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
  const ariaLabel = (): string => props.ariaLabel ?? ui.messages().primitives.languageAriaLabel;
  const placeholder = (): string => props.placeholder ?? ui.messages().primitives.languagePlaceholder;
  const title = (): string => props.title ?? ui.messages().primitives.languageTitle;
  const searchPlaceholder = (): string =>
    props.searchPlaceholder ?? ui.messages().primitives.languageSearchPlaceholder;
  const emptyMessage = (): string => props.emptyMessage ?? ui.messages().primitives.languageEmpty;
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
    if (!isControlled() && props.storageKey) {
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

  const renderTriggerLeading = (size: "sm" | "md"): JSX.Element => (
    <Show
      when={selectedOption()}
      fallback={<GlobeIcon size={size === "sm" ? 15 : 16} class="text-muted-foreground" />}
    >
      {(opt) => (
        <Show
          when={opt().flag !== undefined}
          fallback={
            <Show
              when={builtInFlagKeyOf(opt().code)}
              fallback={<GlobeIcon size={size === "sm" ? 15 : 16} class="text-muted-foreground" />}
            >
              {(flagKey) => (
                <BuiltInFlag
                  code={flagKey()}
                  class={size === "sm" ? "h-[12px] w-[16px]" : "h-[15px] w-[20px]"}
                />
              )}
            </Show>
          }
        >
          <span aria-hidden="true" class="inline-flex shrink-0 items-center text-sm leading-none">
            {cloneFlagElement(opt().flag)}
          </span>
        </Show>
      )}
    </Show>
  );

  const renderTriggerBody = (isOpen: () => boolean): JSX.Element => (
    <Switch>
      <Match when={variant() === "icon"}>
        <GlobeIcon size={16} />
      </Match>
      <Match when={variant() === "compact"}>
        <>
          <span class="sr-only">{ariaLabel()}:</span>
          {" "}
          {renderTriggerLeading("sm")}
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
          <span class="sr-only">{ariaLabel()}:</span>
          {" "}
          {renderTriggerLeading("md")}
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
