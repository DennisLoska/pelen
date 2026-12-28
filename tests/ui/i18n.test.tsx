import { cleanup, render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  scriptedTransport,
  type AiLadderClient,
  type AiModelsClient,
  type AiSettingsSnapshot,
  type ChatSessionSummary,
  type UiMessage,
  type UsageSnapshot,
} from "../../src/chat/index.js";
import type { EvalClient } from "../../src/eval/index.js";
import { initTheme } from "../../src/themes/index.js";
import {
  AiSettingsPanel,
  AppShell,
  AssetGrid,
  AttachmentStrip,
  AudioPlayer,
  ChatActivityIndicator,
  ChatComposer,
  ChatLauncher,
  ChatMessage,
  ChatPanel,
  ChatSessionList,
  ChatSettingsPanel,
  ChatSidebar,
  ChatThread,
  CodeBlock,
  Combobox,
  CostBadge,
  CpuCard,
  DataTable,
  Dialog,
  DialogContent,
  DialogTitle,
  DiffView,
  DiskCard,
  EvalLab,
  FallbackLadderEditor,
  FileDropzone,
  FileInput,
  GpuCard,
  ImageViewer,
  LanguagePicker,
  ModelManager,
  PELEN_UI_MESSAGES_DE,
  PELEN_UI_MESSAGES_EN,
  PelenUiProvider,
  ProviderStatusList,
  RamCard,
  Select,
  SequenceCard,
  Spinner,
  SystemStatusStrip,
  ThemeSwitcher,
  Toaster,
  ToolCallPill,
  UsageCostPanel,
  VideoPlayer,
  Button,
  createPelenChat,
  createUsageCost,
  formatCooldownTime,
  formatCostUsd,
  formatTokenCount,
  getPelenUiMessages,
  toast,
  usePelenUi,
  type AiModelsController,
  type PelenUiLocale,
} from "../../src/ui/index.js";
import { defaultsSnapshot } from "./fixtures/ai-settings.js";

afterEach(cleanup);

function makeUsageSnapshot(): UsageSnapshot {
  return {
    generatedAt: Date.UTC(2026, 11, 26, 14, 30, 0),
    query: {},
    totals: {
      requests: 1234,
      inputTokens: 1_500_000,
      outputTokens: 900_000,
      totalTokens: 2_400_000,
      cachedInputTokens: 250_000,
      estimatedCostUsd: 12.48,
      unpricedRequests: 2,
      unreportedRequests: 1,
    },
    budget: {
      mode: "warn",
      total: {
        spentUsd: 12.48,
        capUsd: 20,
        utilization: 0.624,
        exceeded: false,
        blocked: false,
      },
      providers: [
        {
          provider: "anthropic",
          spentUsd: 10,
          capUsd: 10,
          utilization: 1,
          exceeded: true,
          blocked: true,
        },
      ],
    },
    byProvider: [
      {
        key: "anthropic",
        requests: 1000,
        inputTokens: 1_000_000,
        outputTokens: 600_000,
        totalTokens: 1_600_000,
        estimatedCostUsd: 10.0,
      },
    ],
    byModel: [
      {
        key: "claude-x",
        requests: 1000,
        inputTokens: 1_000_000,
        outputTokens: 600_000,
        totalTokens: 1_600_000,
        estimatedCostUsd: 10.0,
      },
    ],
    byScope: [
      {
        key: null,
        requests: 234,
        inputTokens: 500_000,
        outputTokens: 300_000,
        totalTokens: 800_000,
        estimatedCostUsd: 2.48,
      },
    ],
    truncated: true,
  };
}

function makeRichAiSnapshot(): AiSettingsSnapshot {
  return {
    ...defaultsSnapshot,
    ladderRoutes: [
      { provider: "anthropic", model: "claude-x", state: "ready" },
      { provider: "openai", model: "gpt-x", state: "cooldown" },
    ],
    ladderSettings: {
      deployment: [
        { provider: "anthropic", model: "claude-x" },
        { provider: "openai", model: "gpt-x" },
      ],
      saved: null,
      revision: "rev-1",
      invalid: false,
    },
    modelSettings: {
      disabled: [{ provider: "openai", model: "gpt-mini" }],
      inUse: [{ provider: "anthropic", model: "claude-x", usedBy: "ladder" }],
      editable: true,
    },
  };
}

function makeFakeModelsController(): AiModelsController {
  return {
    entry: (provider) => ({
      loading: false,
      refreshing: false,
      failed: false,
      result: {
        provider,
        models: [
          {
            provider,
            model: provider === "anthropic" ? "claude-x" : "gpt-x",
            label: provider === "anthropic" ? "Claude X" : "GPT X",
            capabilities: [],
            source: "live",
          },
          ...(provider === "openai"
            ? [
                {
                  provider: "openai",
                  model: "gpt-mini",
                  label: "GPT Mini",
                  capabilities: [],
                  source: "catalog" as const,
                },
              ]
            : []),
        ],
        issues: provider === "opencode-go" ? ["unconfigured"] : [],
        checkedAt: "2026-12-26T14:30:00.000Z",
      },
    }),
    ensure: vi.fn(),
    refresh: vi.fn(async () => {}),
    setEnabled: vi.fn(async () => true),
    pending: () => false,
    error: () => undefined,
  };
}

describe("PelenUiProvider and dictionaries", () => {
  it("keeps EN and DE dictionaries structurally identical", () => {
    const sections = Object.keys(PELEN_UI_MESSAGES_EN).sort();
    expect(Object.keys(PELEN_UI_MESSAGES_DE).sort()).toEqual(sections);

    for (const section of sections as Array<keyof typeof PELEN_UI_MESSAGES_EN>) {
      const enSection = PELEN_UI_MESSAGES_EN[section];
      const deSection = PELEN_UI_MESSAGES_DE[section];
      expect(Object.keys(deSection).sort()).toEqual(Object.keys(enSection).sort());
      for (const key of Object.keys(enSection)) {
        expect(typeof (deSection as unknown as Record<string, unknown>)[key]).toBe(
          typeof (enSection as unknown as Record<string, unknown>)[key],
        );
      }
    }
  });

  it("defaults to English outside a provider and supports regional tags, custom overrides, and nesting", () => {
    let outsideLocale = "";
    let outsideFormatLocale: string | undefined = "sentinel";
    let outsideClose = "";

    function Probe(props: { onRead: (l: string, f: string | undefined, c: string) => void }) {
      const ui = usePelenUi();
      props.onRead(ui.locale(), ui.formatLocale(), ui.messages().primitives.close);
      return (
        <div data-testid="probe">
          {ui.locale()}|{ui.formatLocale() ?? "none"}|{ui.messages().primitives.close}|
          {ui.messages().chat.assistantTitle}
        </div>
      );
    }

    const { unmount } = render(() => (
      <Probe
        onRead={(l, f, c) => {
          outsideLocale = l;
          outsideFormatLocale = f;
          outsideClose = c;
        }}
      />
    ));
    expect(outsideLocale).toBe("en");
    expect(outsideFormatLocale).toBeUndefined();
    expect(outsideClose).toBe("Close");
    unmount();

    const [locale, setLocale] = createSignal<PelenUiLocale>("de-DE");
    render(() => (
      <PelenUiProvider locale={locale()} messages={{ chat: { assistantTitle: "Lothendil KI" } }}>
        <PelenUiProvider messages={{ primitives: { close: "Zumachen" } }}>
          <Probe onRead={() => {}} />
        </PelenUiProvider>
      </PelenUiProvider>
    ));

    expect(screen.getByTestId("probe")).toHaveTextContent("de-DE|de-DE|Zumachen|Lothendil KI");

    setLocale("fr");
    expect(screen.getByTestId("probe")).toHaveTextContent("fr|fr|Zumachen|Lothendil KI");

    const custom = getPelenUiMessages("de-AT", { theme: { theme: "Farbschema" } });
    expect(custom.theme.theme).toBe("Farbschema");
    expect(custom.theme.changeTheme).toBe("Design wechseln");
  });
});

describe("Select and Combobox live option-label reactivity", () => {
  it("updates both the visible trigger and hidden native <select> <option> elements on live locale switch", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [locale, setLocale] = createSignal<PelenUiLocale>("en");
    const [value, setValue] = createSignal("7d");

    function LocalizedRangeSelect() {
      const ui = usePelenUi();
      return (
        <Select
          label={ui.messages().usage.timeRangeLabel}
          value={value()}
          onChange={(next) => {
            onChange(next);
            setValue(next);
          }}
          options={[
            { value: "24h", label: ui.messages().usage.range24h },
            { value: "7d", label: ui.messages().usage.range7d },
            { value: "30d", label: ui.messages().usage.range30d },
            { value: "all", label: ui.messages().usage.rangeAll },
          ]}
        />
      );
    }

    const { container } = render(() => (
      <PelenUiProvider locale={locale()}>
        <LocalizedRangeSelect />
      </PelenUiProvider>
    ));

    const hiddenOptionTexts = () =>
      Array.from(container.querySelectorAll<HTMLOptionElement>("select option[value]")).map((el) => ({
        value: el.value,
        text: el.textContent,
      }));

    expect(screen.getByRole("combobox")).toHaveTextContent("Last 7 days");
    expect(hiddenOptionTexts()).toEqual([
      { value: "24h", text: "Last 24 hours" },
      { value: "7d", text: "Last 7 days" },
      { value: "30d", text: "Last 30 days" },
      { value: "all", text: "All time" },
    ]);

    // Switch live en -> de without unmounting.
    setLocale("de");
    await waitFor(() => {
      expect(screen.getByRole("combobox")).toHaveTextContent("Letzte 7 Tage");
      expect(hiddenOptionTexts()).toEqual([
        { value: "24h", text: "Letzte 24 Stunden" },
        { value: "7d", text: "Letzte 7 Tage" },
        { value: "30d", text: "Letzte 30 Tage" },
        { value: "all", text: "Gesamter Zeitraum" },
      ]);
    });
    expect(onChange).not.toHaveBeenCalled();

    // Open dropdown in German and verify listbox items & portal aria-label.
    await user.click(screen.getByRole("combobox"));
    expect(await screen.findByRole("region", { name: "Zeitraum-Optionen" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Letzte 24 Stunden" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Gesamter Zeitraum" })).toBeInTheDocument();

    // Switch back de -> en while dropdown is open.
    setLocale("en");
    await waitFor(() => {
      expect(screen.getByRole("combobox")).toHaveTextContent("Last 7 days");
      expect(screen.getByRole("option", { name: "Last 24 hours" })).toBeInTheDocument();
      expect(hiddenOptionTexts()).toEqual([
        { value: "24h", text: "Last 24 hours" },
        { value: "7d", text: "Last 7 days" },
        { value: "30d", text: "Last 30 days" },
        { value: "all", text: "All time" },
      ]);
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("localizes Select unknown value fallback and Combobox hidden options and empty text", async () => {
    const [locale, setLocale] = createSignal<PelenUiLocale>("en");

    function Controls() {
      const ui = usePelenUi();
      return (
        <>
          <Select
            ariaLabel={ui.messages().aiSettings.providerLabel}
            value="removed-provider"
            options={[{ value: "all", label: ui.messages().aiSettings.allProviders }]}
          />
          <Combobox
            label={ui.messages().aiSettings.providerLabel}
            value="all"
            options={[{ value: "all", label: ui.messages().aiSettings.allProviders }]}
          />
        </>
      );
    }

    const { container } = render(() => (
      <PelenUiProvider locale={locale()}>
        <Controls />
      </PelenUiProvider>
    ));

    expect(screen.getByText("removed-provider (unavailable)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show Provider options" })).toBeInTheDocument();

    setLocale("de");
    await waitFor(() => {
      expect(screen.getByText("removed-provider (nicht verfügbar)")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Optionen für Anbieter anzeigen" })).toBeInTheDocument();
      const allOptions = Array.from(
        container.querySelectorAll<HTMLOptionElement>('select option[value="all"]'),
      ).map((el) => el.textContent);
      expect(allOptions).toEqual(["Alle Anbieter", "Alle Anbieter"]);
    });
  });

  it("keeps uncontrolled and multi-option Combobox input, open showAllOptions list, and hidden options synced live", async () => {
    const user = userEvent.setup();
    const [locale, setLocale] = createSignal<PelenUiLocale>("en");
    const onChange = vi.fn();

    function UncontrolledRangeCombobox() {
      const ui = usePelenUi();
      const options = () => [
        { value: "24h", label: ui.messages().usage.range24h },
        { value: "7d", label: ui.messages().usage.range7d },
        { value: "30d", label: ui.messages().usage.range30d },
      ];
      return (
        <Combobox
          label={ui.messages().usage.timeRangeLabel}
          defaultValue="7d"
          onChange={onChange}
          options={options()}
        />
      );
    }

    const { container } = render(() => (
      <PelenUiProvider locale={locale()}>
        <UncontrolledRangeCombobox />
      </PelenUiProvider>
    ));

    const input = screen.getByRole<HTMLInputElement>("combobox");
    expect(input.value).toBe("Last 7 days");
    const hiddenOptionEntries = () =>
      Array.from(container.querySelectorAll<HTMLOptionElement>("select option[value]")).map(
        (el) => ({ value: el.value, text: el.textContent }),
      );
    expect(hiddenOptionEntries()).toEqual([{ value: "7d", text: "Last 7 days" }]);

    // Switch locale en -> de while closed and unfocused (uncontrolled mode).
    setLocale("de");
    await waitFor(() => {
      expect(input.value).toBe("Letzte 7 Tage");
      expect(hiddenOptionEntries()).toEqual([{ value: "7d", text: "Letzte 7 Tage" }]);
    });
    expect(onChange).not.toHaveBeenCalled();

    // Open via trigger (showAllOptions=true); all 3 renamed options must render and stay open across locale switch.
    await user.click(screen.getByRole("button", { name: "Optionen für Zeitraum anzeigen" }));
    expect(await screen.findByRole("option", { name: "Letzte 24 Stunden" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Letzte 7 Tage" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Letzte 30 Tage" })).toBeInTheDocument();
    expect(hiddenOptionEntries()).toEqual([
      { value: "24h", text: "Letzte 24 Stunden" },
      { value: "7d", text: "Letzte 7 Tage" },
      { value: "30d", text: "Letzte 30 Tage" },
    ]);

    // Switch locale de -> en while open (showAllOptions must NOT collapse!).
    setLocale("en");
    await waitFor(() => {
      expect(screen.getByRole("option", { name: "Last 24 hours" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "Last 7 days" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "Last 30 days" })).toBeInTheDocument();
      expect(hiddenOptionEntries()).toEqual([
        { value: "24h", text: "Last 24 hours" },
        { value: "7d", text: "Last 7 days" },
        { value: "30d", text: "Last 30 days" },
      ]);
    });
    expect(onChange).not.toHaveBeenCalled();

    // User selects another option in uncontrolled mode (leaving input focused, closed), then switches locale en -> de without blurring.
    await user.click(screen.getByRole("option", { name: "Last 30 days" }));
    expect(onChange).toHaveBeenCalledWith("30d");
    expect(document.activeElement).toBe(input);
    setLocale("de");
    await waitFor(() => {
      expect(input.value).toBe("Letzte 30 Tage");
      expect(hiddenOptionEntries()).toEqual([{ value: "30d", text: "Letzte 30 Tage" }]);
    });
  });

  it("keeps controlled multi-option Combobox open showAllOptions list intact and preserves in-progress typing across live locale switches", async () => {
    const user = userEvent.setup();
    const [locale, setLocale] = createSignal<PelenUiLocale>("en");
    const [value, setValue] = createSignal("7d");
    const onChange = vi.fn((next: string) => setValue(next));

    function ControlledRangeCombobox() {
      const ui = usePelenUi();
      const options = () => [
        { value: "24h", label: ui.messages().usage.range24h },
        { value: "7d", label: ui.messages().usage.range7d },
        { value: "30d", label: ui.messages().usage.range30d },
      ];
      return (
        <Combobox
          label={ui.messages().usage.timeRangeLabel}
          value={value()}
          onChange={onChange}
          options={options()}
        />
      );
    }

    const { container } = render(() => (
      <PelenUiProvider locale={locale()}>
        <ControlledRangeCombobox />
      </PelenUiProvider>
    ));

    const input = screen.getByRole<HTMLInputElement>("combobox");
    const hiddenOptionEntries = () =>
      Array.from(container.querySelectorAll<HTMLOptionElement>("select option[value]")).map(
        (el) => ({ value: el.value, text: el.textContent }),
      );

    expect(input.value).toBe("Last 7 days");
    expect(hiddenOptionEntries()).toEqual([{ value: "7d", text: "Last 7 days" }]);

    // Closed + unfocused controlled locale switch updates input & hidden option.
    setLocale("de");
    await waitFor(() => {
      expect(input.value).toBe("Letzte 7 Tage");
      expect(hiddenOptionEntries()).toEqual([{ value: "7d", text: "Letzte 7 Tage" }]);
    });

    // Open via trigger (showAllOptions=true); switching de -> en must NOT collapse the 3-option listbox or HiddenSelect.
    await user.click(screen.getByRole("button", { name: "Optionen für Zeitraum anzeigen" }));
    expect(await screen.findByRole("option", { name: "Letzte 24 Stunden" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Letzte 7 Tage" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Letzte 30 Tage" })).toBeInTheDocument();

    setLocale("en");
    await waitFor(() => {
      expect(screen.getByRole("option", { name: "Last 24 hours" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "Last 7 days" })).toBeInTheDocument();
      expect(screen.getByRole("option", { name: "Last 30 days" })).toBeInTheDocument();
      expect(hiddenOptionEntries()).toEqual([
        { value: "24h", text: "Last 24 hours" },
        { value: "7d", text: "Last 7 days" },
        { value: "30d", text: "Last 30 days" },
      ]);
    });
    expect(onChange).not.toHaveBeenCalled();

    // Selecting an option keeps input focused and closed; switching en -> de without blur still updates input & hidden option.
    await user.click(screen.getByRole("option", { name: "Last 30 days" }));
    expect(value()).toBe("30d");
    expect(document.activeElement).toBe(input);
    setLocale("de");
    await waitFor(() => {
      expect(input.value).toBe("Letzte 30 Tage");
      expect(hiddenOptionEntries()).toEqual([{ value: "30d", text: "Letzte 30 Tage" }]);
    });

    // Typing custom filter text must NOT be overwritten when options update under the same selected value.
    await user.clear(input);
    await user.type(input, "24");
    expect(input.value).toBe("24");
    setLocale("en");
    await waitFor(() => {
      expect(screen.getByRole("option", { name: "Last 24 hours" })).toBeInTheDocument();
    });
    expect(input.value).toBe("24");
  });
});

describe("Spinner, Button, LanguagePicker, ThemeSwitcher, and Dialog/Toast", () => {
  beforeEach(() => {
    initTheme();
  });

  it("localizes Spinner by default, suppresses sr-only when label is empty, and keeps Button loading clean", async () => {
    const [locale, setLocale] = createSignal<PelenUiLocale>("en");
    const { container } = render(() => (
      <PelenUiProvider locale={locale()}>
        <div data-testid="default-spinner">
          <Spinner />
        </div>
        <div data-testid="decorative-spinner">
          <Spinner label="" />
        </div>
        <div data-testid="custom-spinner">
          <Spinner label="Syncing" />
        </div>
        <Button loading>Speichern</Button>
      </PelenUiProvider>
    ));

    expect(screen.getByTestId("default-spinner")).toHaveTextContent("Loading");
    expect(screen.getByTestId("decorative-spinner").querySelector(".sr-only")).toBeNull();
    expect(screen.getByTestId("decorative-spinner").firstElementChild).not.toHaveAttribute("role");
    expect(screen.getByTestId("decorative-spinner").firstElementChild).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.getByTestId("custom-spinner")).toHaveTextContent("Syncing");

    setLocale("de");
    await waitFor(() => {
      expect(screen.getByTestId("default-spinner")).toHaveTextContent("Wird geladen");
    });
    expect(screen.getByTestId("custom-spinner")).toHaveTextContent("Syncing");
    expect(screen.getByRole("button", { name: "Speichern" }).textContent).toBe("Speichern");
    expect(container.textContent).not.toContain("Loading");

    setLocale("en");
    await waitFor(() => {
      expect(screen.getByTestId("default-spinner")).toHaveTextContent("Loading");
    });
  });

  it("localizes LanguagePicker defaults reactively while letting explicit props override", async () => {
    const user = userEvent.setup();
    const [locale, setLocale] = createSignal<PelenUiLocale>("en");
    render(() => (
      <PelenUiProvider locale={locale()}>
        <LanguagePicker mode="inline" value="de" />
        <LanguagePicker
          mode="inline"
          value="de"
          searchPlaceholder="Custom search"
          emptyMessage="Nothing here"
        />
      </PelenUiProvider>
    ));

    const inputs = screen.getAllByRole("combobox");
    expect(inputs[0]).toHaveAttribute("placeholder", "Search languages…");
    expect(inputs[1]).toHaveAttribute("placeholder", "Custom search");

    setLocale("de");
    await waitFor(() => {
      expect(inputs[0]).toHaveAttribute("placeholder", "Sprachen suchen…");
    });
    expect(inputs[1]).toHaveAttribute("placeholder", "Custom search");

    await user.type(inputs[0]!, "zzzzzz");
    expect(screen.getByText("Keine Sprachen gefunden")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Suche leeren" })).toBeInTheDocument();

    setLocale("en");
    await waitFor(() => {
      expect(screen.getByText("No languages found")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Clear search" })).toBeInTheDocument();
    });
  });

  it("localizes ThemeSwitcher triggers, sheet title, and System/Light labels live", async () => {
    const user = userEvent.setup();
    const [locale, setLocale] = createSignal<PelenUiLocale>("en");
    render(() => (
      <PelenUiProvider locale={locale()}>
        <ThemeSwitcher />
      </PelenUiProvider>
    ));

    expect(screen.getByRole("button", { name: "Change theme" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Select theme" })).toBeInTheDocument();

    setLocale("de");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Design wechseln" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Design auswählen" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: "Design auswählen" }));
    expect(await screen.findByRole("heading", { name: "Design" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "System" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Hell" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Schließen" })).toBeInTheDocument();

    setLocale("en");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Theme" })).toBeInTheDocument();
      expect(screen.getByRole("radio", { name: "Light" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
    });
  });

  it("invokes custom theme.themeLabel callback for system, light, and dark themes", () => {
    const calls: Array<{ id: string; defaultLabel: string }> = [];
    render(() => (
      <PelenUiProvider
        locale="de"
        messages={{
          theme: {
            themeLabel: (id, defaultLabel) => {
              calls.push({ id, defaultLabel });
              return `[${id}:${defaultLabel}]`;
            },
          },
        }}
      >
        <ThemeSwitcher mode="inline" />
      </PelenUiProvider>
    ));

    expect(screen.getByRole("radio", { name: "[system:System]" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "[light:Hell]" })).toBeInTheDocument();
    expect(calls.some((c) => c.id === "system" && c.defaultLabel === "System")).toBe(true);
    expect(calls.some((c) => c.id === "light" && c.defaultLabel === "Hell")).toBe(true);
    expect(calls.some((c) => c.id === "matte-black")).toBe(true);
  });

  it("localizes Dialog, Toaster, FileInput, and FileDropzone close and default labels", async () => {
    const [locale, setLocale] = createSignal<PelenUiLocale>("de");
    render(() => (
      <PelenUiProvider locale={locale()}>
        <Dialog open>
          <DialogContent>
            <DialogTitle>Details</DialogTitle>
          </DialogContent>
        </Dialog>
        <FileInput onFiles={vi.fn()} />
        <FileDropzone accept=".png" onFiles={vi.fn()} />
        <Toaster />
      </PelenUiProvider>
    ));

    expect(screen.getByRole("button", { name: "Schließen" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Datei auswählen" })).toBeInTheDocument();
    expect(screen.getByText("Datei hier ablegen oder zum Durchsuchen klicken")).toBeInTheDocument();
    expect(screen.getByText("Akzeptiert: .png")).toBeInTheDocument();

    const id = toast({ title: "Gespeichert" });
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: "Schließen" }).length).toBeGreaterThanOrEqual(2);
    });
    toast.dismiss(id);

    setLocale("en");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Choose file" })).toBeInTheDocument();
    });
  });
});

describe("Chat components live localization", () => {
  it("switches ChatSidebar, ChatLauncher, ChatComposer, ChatPanel, ChatMessage, ChatThread, AttachmentStrip, ToolCallPill, and ChatSessionList live", async () => {
    const [locale, setLocale] = createSignal<PelenUiLocale>("en");
    const chat = createPelenChat({
      transport: scriptedTransport({ script: [] }),
    });
    const sessions: ChatSessionSummary[] = [
      { id: "s1", title: "Alpha", messageCount: 1, updatedAt: Date.UTC(2026, 11, 26, 10, 0, 0) },
    ];
    const message: UiMessage = {
      id: "m1",
      role: "assistant",
      status: "aborted",
      createdAt: Date.UTC(2026, 11, 26, 10, 0, 0),
      parts: [
        { type: "reasoning", text: "Step by step" },
        { type: "text", text: "Hello world" },
        { type: "tool", id: "t1", name: "lookup", args: {}, status: "done" },
      ],
    };

    render(() => (
      <PelenUiProvider locale={locale()}>
        <ChatLauncher open={false} onOpen={vi.fn()} />
        <ChatSidebar open onClose={vi.fn()} onNewChat={vi.fn()} expandHref="/chat">
          <ChatPanel chat={chat} variant="drawer" suggestions={["Hi"]} />
        </ChatSidebar>
        <ChatComposer
          onSend={vi.fn()}
          onAttach={vi.fn()}
          voice={{ state: "idle", onToggle: vi.fn() }}
        />
        <ChatThread messages={[message]} onRetry={vi.fn()} />
        <ChatMessage message={message} onRetry={vi.fn()} showToolDetails />
        <ChatActivityIndicator
          streaming
          steps={[{ type: "tool", id: "t2", name: "scan", args: {}, status: "done" }]}
        />
        <AttachmentStrip
          attachments={[
            { id: "a1", name: "notes.txt", size: 120, mimeType: "text/plain", status: "queued" },
          ]}
          onRemove={vi.fn()}
        />
        <ToolCallPill part={{ type: "tool", id: "t3", name: "fetch", args: {}, status: "running" }} />
        <ChatSessionList
          sessions={sessions}
          onSelect={vi.fn()}
          onNew={vi.fn()}
          onBulkDelete={vi.fn()}
        />
      </PelenUiProvider>
    ));

    expect(screen.getByRole("button", { name: "Open assistant" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Assistant" })).toBeInTheDocument();
    expect(screen.getByRole("separator", { name: "Resize assistant" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close assistant" })).toBeInTheDocument();
    expect(screen.getByText("Open full page")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Attach files" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start voice input" })).toBeInTheDocument();
    expect(screen.getByText("Thinking…")).toBeInTheDocument();
    expect(screen.getAllByText("1 step").length).toBeGreaterThan(0);
    expect(screen.getByRole("list", { name: "Attachments" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove notes.txt" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Conversations" })).toBeInTheDocument();
    expect(screen.getByText("1 message")).toBeInTheDocument();

    setLocale("de");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Assistent öffnen" })).toBeInTheDocument();
      expect(screen.getByRole("complementary", { name: "Assistent" })).toBeInTheDocument();
      expect(screen.getByRole("separator", { name: "Assistentenbreite anpassen" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Assistent schließen" })).toBeInTheDocument();
      expect(screen.getByText("Im Vollbild öffnen")).toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: "Neuer Chat" }).length).toBeGreaterThan(0);
      expect(screen.getByRole("button", { name: "Dateien anhängen" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Spracheingabe starten" })).toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: "Nachricht senden" }).length).toBeGreaterThan(0);
      expect(screen.getAllByPlaceholderText("Nachricht…").length).toBeGreaterThan(0);
      expect(screen.getByText("Denkt nach…")).toBeInTheDocument();
      expect(screen.getAllByText("1 Schritt").length).toBeGreaterThan(0);
      expect(screen.getAllByText("Gedankengang").length).toBeGreaterThan(0);
      expect(screen.getAllByText("Gestoppt").length).toBeGreaterThan(0);
      expect(screen.getAllByRole("button", { name: "Nachricht kopieren" }).length).toBeGreaterThan(0);
      expect(screen.getAllByRole("button", { name: "Antwort neu generieren" }).length).toBeGreaterThan(0);
      expect(screen.getByRole("list", { name: "Anhänge" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "notes.txt entfernen" })).toBeInTheDocument();
      expect(screen.getByText("In Warteschlange")).toBeInTheDocument();
      expect(screen.getByText("Läuft")).toBeInTheDocument();
      expect(screen.getByRole("navigation", { name: "Unterhaltungen" })).toBeInTheDocument();
      expect(screen.getByText("1 Nachricht")).toBeInTheDocument();
    });

    setLocale("en");
    await waitFor(() => {
      expect(screen.getByRole("complementary", { name: "Assistant" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Close assistant" })).toBeInTheDocument();
      expect(screen.getByText("1 message")).toBeInTheDocument();
    });
  });

  it("localizes ChatSettingsPanel live across en -> de -> en", async () => {
    const [locale, setLocale] = createSignal<PelenUiLocale>("en");
    render(() => (
      <PelenUiProvider locale={locale()}>
        <ChatSettingsPanel persist={false} />
      </PelenUiProvider>
    ));

    expect(screen.getByRole("heading", { name: "Chat" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Floating chat button" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "File uploads" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Speech-to-text" })).toBeInTheDocument();

    setLocale("de");
    await waitFor(() => {
      expect(screen.getByRole("switch", { name: "Schwebender Chat-Button" })).toBeInTheDocument();
      expect(screen.getByRole("switch", { name: "Datei-Uploads" })).toBeInTheDocument();
      expect(screen.getByRole("switch", { name: "Spracherkennung" })).toBeInTheDocument();
    });

    setLocale("en");
    await waitFor(() => {
      expect(screen.getByRole("switch", { name: "Floating chat button" })).toBeInTheDocument();
      expect(screen.getByRole("switch", { name: "File uploads" })).toBeInTheDocument();
      expect(screen.getByRole("switch", { name: "Speech-to-text" })).toBeInTheDocument();
    });
  });
});

describe("AI Settings and Usage live localization", () => {
  it("localizes AiSettingsPanel, FallbackLadderEditor, ModelManager, ProviderStatusList, and supports section toggles", async () => {
    const [locale, setLocale] = createSignal<PelenUiLocale>("en");
    const snap = makeRichAiSnapshot();
    const ladderClient: AiLadderClient = {
      save: vi.fn(async () => snap),
      models: vi.fn(async (provider: string) => ({
        provider,
        models: [
          {
            provider,
            model: "claude-x",
            label: "Claude X",
            capabilities: [],
            source: "live" as const,
          },
        ],
        issues: [],
        checkedAt: "2026-12-26T14:30:00.000Z",
      })),
      refreshModels: vi.fn(async (provider: string) => ({
        provider,
        models: [
          {
            provider,
            model: "claude-x",
            label: "Claude X",
            capabilities: [],
            source: "live" as const,
          },
        ],
        issues: [],
        checkedAt: "2026-12-26T14:30:00.000Z",
      })),
    };
    const modelsClient: AiModelsClient = {
      list: vi.fn(async (provider: string) => ({
        provider,
        models: [
          {
            provider,
            model: provider === "anthropic" ? "claude-x" : "gpt-x",
            capabilities: [],
            source: "live" as const,
          },
        ],
        issues: [],
        checkedAt: "2026-12-26T14:30:00.000Z",
      })),
      refresh: vi.fn(async (provider: string) => ({
        provider,
        models: [
          {
            provider,
            model: provider === "anthropic" ? "claude-x" : "gpt-x",
            capabilities: [],
            source: "live" as const,
          },
        ],
        issues: [],
        checkedAt: "2026-12-26T14:30:00.000Z",
      })),
      setEnabled: vi.fn(async () => snap),
    };

    const { container } = render(() => (
      <PelenUiProvider locale={locale()}>
        <AiSettingsPanel
          snapshot={snap}
          ladderClient={ladderClient}
          modelsClient={modelsClient}
          onRefresh={vi.fn()}
        />
      </PelenUiProvider>
    ));

    expect(screen.getByText("Active AI Model")).toBeInTheDocument();
    expect(screen.getByText("Deployment Defaults")).toBeInTheDocument();
    expect(screen.getByText("Model override")).toBeInTheDocument();
    expect(screen.getByText("Fallback ladder")).toBeInTheDocument();
    expect(screen.getByText("Models")).toBeInTheDocument();
    expect(screen.getByText("Providers")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Override" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save ladder" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();

    setLocale("de");
    await waitFor(() => {
      expect(screen.getByText("Aktives KI-Modell")).toBeInTheDocument();
      expect(screen.getByText("Standardkonfiguration")).toBeInTheDocument();
      expect(screen.getByText("Modell-Überschreibung")).toBeInTheDocument();
      expect(screen.getByText("Fallback-Kette")).toBeInTheDocument();
      expect(screen.getByText("Modelle")).toBeInTheDocument();
      expect(screen.getByText("Anbieter")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Überschreibung speichern" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Kette speichern" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Änderungen verwerfen" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Fallback-Schritt hinzufügen" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Modelle aktualisieren" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Aktualisieren" })).toBeInTheDocument();
      expect(screen.getAllByText("bereit").length).toBeGreaterThan(0);
      expect(screen.getAllByText("Abkühlzeit").length).toBeGreaterThan(0);
      expect(screen.getByText("nicht konfiguriert")).toBeInTheDocument();
      // Provider filter Select hidden <option> updated live too!
      const allProvidersOpt = container.querySelector<HTMLOptionElement>('select option[value="*"]');
      expect(allProvidersOpt?.textContent).toBe("Alle Anbieter");
    });

    setLocale("en");
    await waitFor(() => {
      expect(screen.getByText("Active AI Model")).toBeInTheDocument();
      expect(screen.getByText("Fallback ladder")).toBeInTheDocument();
      const allProvidersOpt = container.querySelector<HTMLOptionElement>('select option[value="*"]');
      expect(allProvidersOpt?.textContent).toBe("All providers");
    });
  });

  it("allows consumers to hide Active AI Model and Model Override sections via sections prop", () => {
    const snap = makeRichAiSnapshot();
    render(() => (
      <PelenUiProvider locale="de">
        <AiSettingsPanel
          snapshot={snap}
          sections={{ activeModel: false, modelOverride: false }}
        />
      </PelenUiProvider>
    ));

    expect(screen.queryByText("Aktives KI-Modell")).not.toBeInTheDocument();
    expect(screen.queryByText("Modell-Überschreibung")).not.toBeInTheDocument();
    expect(screen.getByText("Fallback-Kette")).toBeInTheDocument();
    expect(screen.getByText("Anbieter")).toBeInTheDocument();
  });

  it("localizes standalone FallbackLadderEditor, ModelManager, and ProviderStatusList", async () => {
    const snap = makeRichAiSnapshot();
    const models = makeFakeModelsController();
    render(() => (
      <PelenUiProvider locale="de">
        <FallbackLadderEditor
          state={snap.ladderSettings!}
          providers={snap.providers}
          activeOverride={{ provider: "openai", model: "gpt-x" }}
        />
        <ModelManager
          providers={snap.providers}
          catalog={snap.catalog}
          modelSettings={snap.modelSettings!}
          models={models}
        />
        <ProviderStatusList
          providers={[
            {
              id: "anthropic",
              label: "Anthropic",
              state: "ready",
              usage: {
                requests: 100,
                inputTokens: 10_000,
                outputTokens: 5_000,
                estimatedCostUsd: 12.5,
                capUsd: 10,
                exceeded: true,
              },
              rateLimits: {
                remainingRequests: 5,
                limitRequests: 10,
                remainingTokens: 2400,
                remainingCredits: 1,
                balanceUsd: 4.5,
              },
            },
          ]}
          ladder={["anthropic"]}
        />
      </PelenUiProvider>
    ));

    expect(
      screen.getByText(
        "Der Chat ist auf gpt-x fixiert. Modell-Überschreibung entfernen, um diese Kette zu verwenden.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Dieser Anbieter ist nicht für die Modellerkennung konfiguriert."),
    ).toBeInTheDocument();
    expect(screen.getByText("In Verwendung")).toBeInTheDocument();
    expect(screen.getByText("Deaktiviert")).toBeInTheDocument();
    expect(screen.getByText("Limit überschritten")).toBeInTheDocument();
    expect(screen.getByText("5/10 Anfr.")).toBeInTheDocument();
    expect(screen.getByText("2,4k Tok. übrig")).toBeInTheDocument();
    expect(screen.getByText("1 Credit")).toBeInTheDocument();
    expect(screen.getByText(/Guthaben 4,50/)).toBeInTheDocument();
  });

  it("localizes UsageCostPanel, CostBadge, and formatters live across en -> de -> en", async () => {
    const [locale, setLocale] = createSignal<PelenUiLocale>("en");
    const snap = makeUsageSnapshot();
    const ctrl = createUsageCost({
      client: {
        get: vi.fn(async () => snap),
      },
    });
    await ctrl.refresh();

    const { container } = render(() => (
      <PelenUiProvider locale={locale()}>
        <UsageCostPanel controller={ctrl} />
        <CostBadge costUsd={0.42} tokens={2_400} costIncomplete />
      </PelenUiProvider>
    ));

    expect(screen.getByRole("heading", { name: "Usage & cost" })).toBeInTheDocument();
    expect(screen.getByText("Estimated spend")).toBeInTheDocument();
    expect(screen.getByText("1,234")).toBeInTheDocument();
    expect(screen.getByText("$12.48")).toBeInTheDocument();
    expect(screen.getByText("Warn only")).toBeInTheDocument();
    expect(screen.getByText("Blocked")).toBeInTheDocument();
    expect(screen.getByText("~$0.420 · 2.4k tok")).toBeInTheDocument();

    setLocale("de");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Nutzung & Kosten" })).toBeInTheDocument();
      expect(screen.getByText("Geschätzte Ausgaben")).toBeInTheDocument();
      expect(screen.getByText("1.234")).toBeInTheDocument();
      expect(screen.getAllByText(/12,48/).length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText("Nur Warnung")).toBeInTheDocument();
      expect(screen.getByText("Blockiert")).toBeInTheDocument();
      expect(screen.getByText("Gesamtausgaben")).toBeInTheDocument();
      expect(screen.getByText("Aufschlüsselung")).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Anbieter" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Modelle" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Bereiche" })).toBeInTheDocument();
      expect(screen.getByText("Verlauf gekürzt")).toBeInTheDocument();
      expect(screen.getByText(/~0,420.*· 2,4k Tok\./)).toBeInTheDocument();
      // Hidden select options in UsageCostPanel time range selector updated live!
      const hiddenRangeLabels = Array.from(
        container.querySelectorAll<HTMLOptionElement>("select option[value]"),
      ).map((el) => el.textContent);
      expect(hiddenRangeLabels).toEqual([
        "Letzte 24 Stunden",
        "Letzte 7 Tage",
        "Letzte 30 Tage",
        "Gesamter Zeitraum",
      ]);
    });

    // Switch back to English and verify full round-trip.
    setLocale("en");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Usage & cost" })).toBeInTheDocument();
      expect(screen.getByText("1,234")).toBeInTheDocument();
      expect(screen.getByText("~$0.420 · 2.4k tok")).toBeInTheDocument();
    });

    // Direct formatter locale checks.
    expect(formatCostUsd(12.48, { locale: "de" })).toMatch(/^12,48\s\$$/);
    expect(formatCostUsd(0.00001, { locale: "de" })).toMatch(/^<0,0001\s\$$/);
    expect(formatTokenCount(1_234_567, { compact: false, locale: "de" })).toBe("1.234.567");
    expect(formatTokenCount(2_400, { locale: "de" })).toBe("2,4k");
    expect(formatCooldownTime("invalid", "de")).toBe("invalid");
    expect(formatCooldownTime("2026-12-26T14:30:00.000Z", "de")).toMatch(/\d{2}:\d{2}/);
  });
});

describe("Shell, Code, Data, Media, and System localization", () => {
  it("localizes AppShell, CodeBlock, DataTable, DiffView, SequenceCard, Media, and System cards", async () => {
    const [locale, setLocale] = createSignal<PelenUiLocale>("de");
    render(() => (
      <PelenUiProvider locale={locale()}>
        <AppShell collapsible brand={<span>App</span>} nav={[{ href: "/", label: "Start" }]} currentPath="/">
          <CodeBlock code="const x = 1;" />
          <DataTable
            rows={[]}
            columns={[{ key: "name", header: "Name" }]}
            getRowId={(row: { id: string }) => row.id}
            searchable
            densityToggle
          />
          <DiffView before="same" after="same" />
          <SequenceCard
            snapshot={{
              title: "Pipeline",
              status: "running",
              steps: [{ id: "s1", label: "Build", tone: "running" }],
            }}
          />
          <AudioPlayer src="javascript:alert(1)" />
          <AudioPlayer src="/sample.mp3" layout="minimal" title="Demo" durationSec={12} />
          <VideoPlayer src="javascript:alert(1)" />
          <ImageViewer open={false} onOpenChange={vi.fn()} images={[]} />
          <AssetGrid items={[{ id: "aud-1", kind: "audio", url: "/track.mp3", title: "Track", durationSec: 10 }]} />
          <AssetGrid items={[]} />
          <SystemStatusStrip onClick={() => {}} />
          <CpuCard
            snapshot={{
              timestamp: Date.now(),
              hostname: "host",
              platform: "linux",
              uptimeSec: 100,
              cpu: { model: "CPU", usagePercent: 20, cores: [20], loadAvg: [0.5, 0.4, 0.3] },
              memory: {
                totalBytes: 16e9,
                usedBytes: 8e9,
                freeBytes: 4e9,
                cachedBytes: 4e9,
                swapTotalBytes: 0,
                swapUsedBytes: 0,
              },
              gpus: [],
              disks: [],
            }}
          />
          <GpuCard
            snapshot={{
              timestamp: Date.now(),
              hostname: "host",
              platform: "linux",
              uptimeSec: 100,
              cpu: { model: "CPU", usagePercent: 20, cores: [20], loadAvg: [0.5, 0.4, 0.3] },
              memory: {
                totalBytes: 16e9,
                usedBytes: 8e9,
                freeBytes: 4e9,
                cachedBytes: 4e9,
                swapTotalBytes: 0,
                swapUsedBytes: 0,
              },
              gpus: [],
              disks: [],
            }}
          />
          <RamCard />
          <DiskCard
            snapshot={{
              timestamp: Date.now(),
              hostname: "host",
              platform: "linux",
              uptimeSec: 100,
              cpu: { model: "CPU", usagePercent: 20, cores: [20], loadAvg: [0.5, 0.4, 0.3] },
              memory: {
                totalBytes: 16e9,
                usedBytes: 8e9,
                freeBytes: 4e9,
                cachedBytes: 4e9,
                swapTotalBytes: 0,
                swapUsedBytes: 0,
              },
              gpus: [],
              disks: [],
            }}
          />
        </AppShell>
      </PelenUiProvider>
    ));

    const user = userEvent.setup();
    expect(screen.getByRole("navigation", { name: "Hauptnavigation" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Navigation öffnen" })).toBeInTheDocument();
    const collapseButton = screen.getByRole("button", { name: "Seitenleiste einklappen" });
    expect(collapseButton).toBeInTheDocument();
    await user.click(collapseButton);
    expect(screen.getByRole("button", { name: "Seitenleiste ausklappen" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Seitenleiste ausklappen" }));
    expect(screen.getByRole("button", { name: "Code kopieren" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Suchen…")).toBeInTheDocument();
    expect(screen.getByText("Keine Ergebnisse gefunden.")).toBeInTheDocument();
    expect(screen.getByText("Keine Unterschiede")).toBeInTheDocument();
    expect(screen.getByText("Läuft")).toBeInTheDocument();
    expect(screen.getByText("Audio nicht verfügbar: ungültige oder unsichere Audio-URL.")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Audioplayer: Demo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Track abspielen" })).toBeInTheDocument();
    expect(screen.getByText("Video nicht verfügbar: ungültige oder unsichere Video-URL.")).toBeInTheDocument();
    expect(screen.getByText("Keine Medien")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Systemtelemetrie wird geladen" })).toBeInTheDocument();
    expect(screen.getByText("1 Kern")).toBeInTheDocument();
    expect(screen.getByText("Systemlast")).toBeInTheDocument();
    expect(screen.getByText("Auf diesem Host wurde keine GPU erkannt.")).toBeInTheDocument();
    expect(screen.getByText("Arbeitsspeicher")).toBeInTheDocument();
    expect(screen.getByText("Keine Speicher-Mounts gemeldet.")).toBeInTheDocument();

    setLocale("en");
    await waitFor(() => {
      expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
      expect(screen.getByRole("group", { name: "Audio player: Demo" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Play Track" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Copy code" })).toBeInTheDocument();
      expect(screen.getByText("No results found.")).toBeInTheDocument();
      expect(screen.getByText("No differences")).toBeInTheDocument();
      expect(screen.getByText("1 core")).toBeInTheDocument();
      expect(screen.getByText("Memory")).toBeInTheDocument();
    });
  });

  it("localizes EvalLab shell chrome live across en -> de -> en", async () => {
    const [locale, setLocale] = createSignal<PelenUiLocale>("en");
    const mockEvalClient = {
      listDatasets: vi.fn(async () => []),
      listCases: vi.fn(async () => []),
      listScorers: vi.fn(async () => []),
      listCustomScorers: vi.fn(async () => []),
      listRuns: vi.fn(async () => []),
      listTargets: vi.fn(async () => []),
    } as unknown as EvalClient;

    render(() => (
      <PelenUiProvider locale={locale()}>
        <EvalLab client={mockEvalClient} />
      </PelenUiProvider>
    ));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Evaluation Lab" })).toBeInTheDocument();
    });
    expect(screen.getByRole("tab", { name: "Overview" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Datasets" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Scorers" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Runs" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Compare" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();

    setLocale("de");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Evaluationslabor" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Übersicht" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Datensätze" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Scorer" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Läufe" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Vergleich" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Aktualisieren" })).toBeInTheDocument();
    });

    setLocale("en");
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Evaluation Lab" })).toBeInTheDocument();
      expect(screen.getByRole("tab", { name: "Overview" })).toBeInTheDocument();
    });
  });
});
