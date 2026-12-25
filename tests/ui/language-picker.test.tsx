import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal, Show } from "solid-js";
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

    await user.keyboard("{ArrowDown}");
    const deOpt = screen.getByRole("option", { name: /Deutsch/ });
    expect(search).toHaveAttribute("aria-activedescendant", deOpt.id);

    await user.keyboard("{ArrowDown}");
    const arOpt = screen.getByRole("option", { name: /العربية/ });
    expect(search).toHaveAttribute("aria-activedescendant", arOpt.id);

    await user.keyboard("{ArrowDown}");
    const enOpt = screen.getByRole("option", { name: /English/ });
    expect(search).toHaveAttribute("aria-activedescendant", enOpt.id);

    await user.keyboard("{End}");
    expect(search).toHaveAttribute("aria-activedescendant", arOpt.id);
    await user.keyboard("{Home}");
    expect(search).toHaveAttribute("aria-activedescendant", enOpt.id);

    await user.type(search, "arab");
    expect(search).toHaveValue("arab");
    await user.keyboard("{Escape}");
    expect(search).toHaveValue("");
    expect(screen.getByRole("combobox")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("combobox")).not.toBeInTheDocument());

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
      <main>
        <LanguagePicker
          mode="inline"
          languages={SMALL_LANGUAGES}
          searchable={false}
          onChange={onChange}
        />
      </main>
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

    await user.keyboard("a");
    expect(document.activeElement).toBe(arOpt);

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
    expect(await screen.findByRole("button", { name: /Language: Deutsch/ })).toBeInTheDocument();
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

    expect(screen.getAllByRole("option")).toHaveLength(2);
    expect(screen.queryByText("Duplicate English")).not.toBeInTheDocument();
    expect(screen.getByText("US")).toBeInTheDocument();
    expect(screen.queryByText("RTL")).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: /English/ })).toHaveAttribute("aria-selected", "false");

    await user.click(screen.getByRole("option", { name: /العربية/ }));
    expect(locale()).toBe("ar");
    expect(screen.getByRole("option", { name: /العربية/ })).toHaveAttribute("aria-selected", "true");
  });

  it("renders single-line native names with built-in SVG flags and falls back to monogram pills for custom locales", async () => {
    const user = userEvent.setup();
    const mixed: readonly LanguageOption[] = [
      ...DEFAULT_LANGUAGES,
      { code: "sv", nativeName: "Svenska", englishName: "Swedish" },
      { code: "en-US", nativeName: "English (US)", englishName: "English", region: "United States" },
      { code: "pt-BR", nativeName: "Português (Brasil)", englishName: "Portuguese", region: "Brazil" },
      { code: "zh-TW", nativeName: "繁體中文", englishName: "Chinese", region: "Taiwan" },
    ];
    const { unmount } = render(() => <LanguagePicker mode="popover" languages={mixed} />);

    const trigger = screen.getByRole("button", { name: /Language: English/ });
    expect(trigger.querySelector('svg[data-flag="en"]')).toBeInTheDocument();

    await user.click(trigger);
    // Single-line rows omit English subtitles from the DOM while still matching English/region search terms
    expect(screen.queryByText("German")).not.toBeInTheDocument();
    expect(screen.queryByText("Japanese")).not.toBeInTheDocument();
    expect(screen.queryByText("Simplified")).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Deutsch" }).querySelector('svg[data-flag="de"]')).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "日本語" }).querySelector('svg[data-flag="ja"]')).toBeInTheDocument();

    // Custom and unmapped regional locales fall back to monogram pills instead of showing another country's flag
    const svOpt = screen.getByRole("option", { name: "Svenska" });
    expect(svOpt.querySelector("svg[data-flag]")).toBeNull();
    expect(svOpt).toHaveTextContent("SV");

    for (const [label, short] of [
      ["English (US)", "EN"],
      ["Português (Brasil)", "PT"],
      ["繁體中文", "ZH"],
    ] as const) {
      const opt = screen.getByRole("option", { name: label });
      expect(opt.querySelector("svg[data-flag]")).toBeNull();
      expect(opt).toHaveTextContent(short);
    }

    const search = screen.getByRole("combobox");
    await user.type(search, "Japanese");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option", { name: "日本語" })).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "Simplified");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option", { name: "简体中文" })).toBeInTheDocument();
    unmount();

    // Compact variant shows built-in flag for mapped codes and falls back to GlobeIcon for unmapped regional locales
    const compactBuiltIn = render(() => <LanguagePicker mode="popover" variant="compact" defaultValue="de" />);
    const compactDeBtn = screen.getByRole("button", { name: "Language: DE" });
    expect(compactDeBtn.querySelector('svg[data-flag="de"]')).toBeInTheDocument();
    compactBuiltIn.unmount();

    const compactRegional = render(() => (
      <LanguagePicker mode="popover" variant="compact" languages={mixed} defaultValue="en-US" />
    ));
    const compactUsBtn = screen.getByRole("button", { name: "Language: EN" });
    expect(compactUsBtn.querySelector("svg[data-flag]")).toBeNull();
    expect(compactUsBtn.querySelectorAll("svg")).toHaveLength(2);
    expect(compactUsBtn.querySelector("svg circle")).toBeInTheDocument();
    compactRegional.unmount();
  });

  it("clones custom JSX and control-flow flags so mode='auto' and popover open/close never steal the trigger node", async () => {
    const user = userEvent.setup();
    const customWithJsxFlag: readonly LanguageOption[] = [
      { code: "en-US", nativeName: "English", flag: <span data-custom-flag="us">US</span> },
      {
        code: "de-CH",
        nativeName: "Deutsch",
        flag: (
          <Show when={true}>
            <span data-custom-flag="ch">CH</span>
          </Show>
        ),
      },
    ];

    const autoRender = render(() => <LanguagePicker mode="auto" languages={customWithJsxFlag} defaultValue="en-US" />);
    const autoButtons = screen.getAllByRole("button", { name: /Language: English/ });
    expect(autoButtons).toHaveLength(2);
    expect(autoButtons[0]?.querySelector('[data-custom-flag="us"]')).toBeInTheDocument();
    expect(autoButtons[1]?.querySelector('[data-custom-flag="us"]')).toBeInTheDocument();
    autoRender.unmount();

    const autoFlowRender = render(() => (
      <LanguagePicker mode="auto" languages={customWithJsxFlag} defaultValue="de-CH" />
    ));
    const autoChButtons = screen.getAllByRole("button", { name: /Language: Deutsch/ });
    expect(autoChButtons).toHaveLength(2);
    expect(autoChButtons[0]?.querySelector('[data-custom-flag="ch"]')).toBeInTheDocument();
    expect(autoChButtons[1]?.querySelector('[data-custom-flag="ch"]')).toBeInTheDocument();
    autoFlowRender.unmount();

    render(() => <LanguagePicker mode="popover" languages={customWithJsxFlag} defaultValue="de-CH" />);
    const trigger = screen.getByRole("button", { name: /Language: Deutsch/ });
    expect(trigger.querySelector('[data-custom-flag="ch"]')).toBeInTheDocument();

    await user.click(trigger);
    const chOpt = await screen.findByRole("option", { name: "Deutsch" });
    expect(chOpt.querySelector('[data-custom-flag="ch"]')).toBeInTheDocument();
    expect(trigger.querySelector('[data-custom-flag="ch"]')).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(trigger.querySelector('[data-custom-flag="ch"]')).toBeInTheDocument();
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

  it("does not mutate html lang/dir by default and tolerates storage errors", async () => {
    const user = userEvent.setup();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });

    render(() => (
      <LanguagePicker
        mode="inline"
        languages={SMALL_LANGUAGES}
        storageKey="app:locale"
      />
    ));

    await user.click(screen.getByRole("option", { name: /Deutsch/ }));
    expect(document.documentElement.getAttribute("lang")).toBeNull();
    expect(document.documentElement.getAttribute("dir")).toBeNull();
  });

  it("keeps non-searchable keyboard focus and searchable scrollIntoView aligned when options reorder or filter/clear", async () => {
    const user = userEvent.setup();
    const en: LanguageOption = { code: "en", nativeName: "English", englishName: "English" };
    const de: LanguageOption = { code: "de", nativeName: "Deutsch", englishName: "German" };
    const ar: LanguageOption = { code: "ar", nativeName: "العربية", englishName: "Arabic", dir: "rtl" };
    const es: LanguageOption = { code: "es", nativeName: "Español", englishName: "Spanish" };

    const [langs, setLangs] = createSignal<readonly LanguageOption[]>([en, de, ar]);
    const nonSearchable = render(() => (
      <LanguagePicker mode="inline" languages={langs()} searchable={false} />
    ));

    // Prepend a new option while reusing existing object references so <For> shifts indices
    setLangs([es, en, de, ar]);
    const esOpt = screen.getByRole("option", { name: /Español/ });
    const enOpt = screen.getByRole("option", { name: /English/ });
    esOpt.focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(enOpt);
    nonSearchable.unmount();

    // Searchable mode: filter down to a reused option, then clear and navigate back to it
    render(() => (
      <LanguagePicker mode="inline" languages={SMALL_LANGUAGES} searchable />
    ));
    const search = screen.getByRole("combobox");
    const arInitial = screen.getByRole("option", { name: /العربية/ });
    const arScrollSpy = vi.fn();
    arInitial.scrollIntoView = arScrollSpy;

    await user.type(search, "arab");
    await user.keyboard("{ArrowDown}");
    expect(arScrollSpy).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    arScrollSpy.mockClear();

    const arAfterClear = screen.getByRole("option", { name: /العربية/ });
    expect(arAfterClear).toBe(arInitial);
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(arScrollSpy).toHaveBeenCalledTimes(1);
  });

  it("omits aria-activedescendant and disables clear button when inline searchable picker is disabled", async () => {
    const user = userEvent.setup();
    const staticDisabled = render(() => (
      <LanguagePicker mode="inline" languages={SMALL_LANGUAGES} disabled searchable />
    ));
    expect(screen.getByRole("combobox")).not.toHaveAttribute("aria-activedescendant");
    staticDisabled.unmount();

    const [disabled, setDisabled] = createSignal(false);
    render(() => (
      <LanguagePicker
        mode="inline"
        languages={SMALL_LANGUAGES}
        disabled={disabled()}
        searchable
      />
    ));
    const search = screen.getByRole("combobox");
    await user.type(search, "de");
    const clearBtn = screen.getByRole("button", { name: "Clear search" });
    expect(clearBtn).toBeEnabled();

    setDisabled(true);
    expect(search).not.toHaveAttribute("aria-activedescendant");
    expect(clearBtn).toBeDisabled();
  });

  it("does not write storageKey to localStorage in controlled mode", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");

    render(() => (
      <LanguagePicker
        mode="inline"
        languages={SMALL_LANGUAGES}
        value="en"
        storageKey="controlled:locale"
        onChange={onChange}
      />
    ));

    await user.click(screen.getByRole("option", { name: /Deutsch/ }));
    expect(onChange).toHaveBeenCalledWith("de", expect.objectContaining({ code: "de" }));
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(localStorage.getItem("controlled:locale")).toBeNull();
  });

  it("ignores Enter, ArrowDown, Escape, and keyCode 229 during IME composition in searchable mode", async () => {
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
    await user.type(search, "e");

    const enOpt = screen.getByRole("option", { name: /English/ });
    expect(search).toHaveValue("e");
    expect(search).toHaveAttribute("aria-activedescendant", enOpt.id);

    fireEvent.keyDown(search, { key: "ArrowDown", isComposing: true });
    expect(search).toHaveAttribute("aria-activedescendant", enOpt.id);

    fireEvent.keyDown(search, { key: "Escape", isComposing: true });
    expect(search).toHaveValue("e");
    expect(screen.getByRole("combobox")).toBeInTheDocument();

    fireEvent.keyDown(search, { key: "Enter", isComposing: true });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox")).toBeInTheDocument();

    fireEvent.keyDown(search, { key: "Enter", keyCode: 229 });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox")).toBeInTheDocument();
  });

  it("keeps roving tabIndex and DOM focus aligned on hover in non-searchable mode", async () => {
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

    const enOpt = screen.getByRole("option", { name: /English/ });
    const deOpt = screen.getByRole("option", { name: /Deutsch/ });

    enOpt.focus();
    expect(document.activeElement).toBe(enOpt);
    expect(enOpt).toHaveAttribute("tabindex", "0");
    expect(deOpt).toHaveAttribute("tabindex", "-1");

    fireEvent.mouseEnter(deOpt);
    expect(enOpt).toHaveAttribute("tabindex", "0");
    expect(deOpt).toHaveAttribute("tabindex", "-1");
    expect(document.activeElement).toBe(enOpt);
    expect(enOpt).toHaveClass("bg-accent");
    expect(deOpt).not.toHaveClass("bg-accent");
    expect(deOpt).toHaveClass("hover:bg-accent/70", "hover:text-accent-foreground");

    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("en", expect.objectContaining({ code: "en" }));
  });
});
