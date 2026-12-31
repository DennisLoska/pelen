import * as ui from "../../dist/ui/index.js";
import type {
  AiCapabilityCardProps,
  AiCapabilityCardSections,
  AiSettingsPanelProps,
  AiSettingsPanelSections,
  AppShellProps,
  AudioPlayerLayout,
  AudioPlayerProps,
  BarChartProps,
  ChatLauncherPosition,
  ChatLauncherProps,
  ChatMessageProps,
  ChatPanelProps,
  ChatPartRenderer,
  ChatRenderContext,
  ChatRendererProps,
  ChatSessionAction,
  ChatSessionListProps,
  ChatSettingsController,
  ChatSettingsPanelProps,
  ChatSettingsPanelSections,
  ChatSettingsProviderProps,
  ChatSettingsState,
  ChatSidebarMode,
  ChatSidebarProps,
  ChatThreadProps,
  CreateChatSettingsOptions,
  DropdownMenuContentProps,
  FallbackLadderEditorProps,
  ModelManagerProps,
  PelenUiAiCapabilityMessages,
  PelenUiChatSettingsMessages,
  PelenUiMessagesOverrides,
  PelenUiProviderProps,
  PelenUiVoiceMessages,
  ProgressBarProps,
  ProgressSize,
  ProgressValueFormat,
  ProgressValuePosition,
  SettingsCardConfig,
  SidebarBreakpoint,
  SidebarContextValue,
  SidebarMode,
  SidebarNavProps,
  SidebarPopOutOptions,
  SidebarProps,
  SidebarSide,
  VoiceSettingsCardProps,
} from "../../dist/ui/index.js";
import type { ChatSessionSummary, CustomPart } from "../../dist/chat/index.js";
import type { AiCapability } from "../../dist/chat/index.js";
import { describe, expect, expectTypeOf, it } from "vitest";

describe("UI public API", () => {
  it("exports the documented component and helper surface", () => {
    expect(Object.keys(ui).sort()).toMatchSnapshot();
    expect(Object.keys(ui)).toEqual(expect.arrayContaining([
      "Button", "IconButton", "Badge", "Card", "Input", "Textarea", "Label", "Field", "Select", "Combobox", "ColorInput", "RadioGroup", "RadioGroupItem", "RadioInput", "Slider", "RangeInput", "FileInput", "FileDropzone", "ScrollArea", "ScrollBar", "LanguagePicker", "DEFAULT_LANGUAGES", "Switch", "Checkbox", "Collapsible", "CollapsibleTrigger", "CollapsibleContent", "Tabs", "Dialog", "Sheet", "Popover", "DropdownMenu", "DropdownMenuCheckboxItem", "DropdownMenuRadioGroup", "DropdownMenuRadioItem", "DropdownMenuGroup", "DropdownMenuGroupLabel", "Tooltip", "Toaster", "toast", "Alert", "EmptyState", "Skeleton", "Spinner", "Divider", "HStack", "VStack", "Grid", "Table", "Kbd",
      "ThemeSwitcher", "AppHeader", "AppShell", "TopNav", "Sidebar", "useSidebar", "clampSidebarWidth", "SidebarNav", "MobileTopbar", "MobileBottomNav", "PageHeader", "createPelenChat", "Markdown", "ToolCallPill", "ChatActivityIndicator", "AttachmentStrip", "ChatComposer", "createVoiceRecorder", "createVoiceController", "createBrowserSpeechRecognizer", "detectBrowserSpeechSupport", "LOCAL_VOICE_MODELS", "createLocalWebGpuEngine", "VoiceSettingsCard", "DEFAULT_VOICE_LANGUAGES", "ChatMessage", "ChatThread", "ChatSessionList", "ChatPanel", "ChatSettingsProvider", "ChatSettingsPanel", "createChatSettings", "useChatSettings", "DEFAULT_CHAT_SETTINGS_STORAGE_KEY", "ChatLauncher", "ChatSidebar", "AiSettingsPanel", "FallbackLadderEditor", "ModelManager", "ModelPicker", "ProviderStatusList", "createAiSettings", "cn", "createTheme",
      "ICON_CATALOG", "CodeBlock", "AudioPlayer", "VideoPlayer", "ImageViewer", "MediaCard", "AssetGrid", "DataTable", "SequenceCard", "ProgressBar", "BarChart", "CompareBar", "DiffView", "computeLineDiff", "MetricCard", "createSystemTelemetry", "SystemStatusStrip", "HardwareCard", "Sparkline", "CpuCard", "GpuCard", "RamCard", "DiskCard",
      "createEvalLab", "EvalArtifactPreview", "EvalHumanReviewForm", "EvalOverview", "EvalCaseInspector", "EvalRunLaunchDialog", "EvalDatasetWorkspace", "EvalScorerStudio", "EvalRunWorkspace", "EvalCompareView", "EvalLab",
      "PelenUiProvider", "usePelenUi", "getPelenUiMessages", "PELEN_UI_MESSAGES_EN", "PELEN_UI_MESSAGES_DE",
    ]));
  });

  it("exports the UI localization provider and section controls", () => {
    expect(typeof ui.PelenUiProvider).toBe("function");
    expect(typeof ui.usePelenUi).toBe("function");
    expect(typeof ui.getPelenUiMessages).toBe("function");
    expectTypeOf<PelenUiProviderProps>().toHaveProperty("locale");
    expectTypeOf<PelenUiProviderProps>().toHaveProperty("messages");
    expectTypeOf<PelenUiMessagesOverrides>().toHaveProperty("aiSettings");
    expectTypeOf<PelenUiMessagesOverrides>().toHaveProperty("chatSettings");
    expectTypeOf<PelenUiMessagesOverrides>().toHaveProperty("voice");
    expectTypeOf<PelenUiChatSettingsMessages>().toHaveProperty("floatingButtonLabel");
    expectTypeOf<PelenUiVoiceMessages>().toHaveProperty("modeBrowserLabel");
    expectTypeOf<AiSettingsPanelSections>().toHaveProperty("activeModel");
    expectTypeOf<AiSettingsPanelSections>().toHaveProperty("modelOverride");
    expect(typeof ui.ChatSettingsProvider).toBe("function");
    expect(typeof ui.ChatSettingsPanel).toBe("function");
    expect(typeof ui.createChatSettings).toBe("function");
    expect(typeof ui.useChatSettings).toBe("function");
    expect(ui.DEFAULT_CHAT_SETTINGS_STORAGE_KEY).toBe("pelen-chat-settings");
    expectTypeOf<ChatSettingsState>().toHaveProperty("showFloatingButton");
    expectTypeOf<CreateChatSettingsOptions>().toHaveProperty("storageKey");
    expectTypeOf<ChatSettingsController>().toHaveProperty("sttEnabled");
    expectTypeOf<ChatSettingsProviderProps>().toHaveProperty("settings");
    expectTypeOf<ChatSettingsPanelSections>().toHaveProperty("stt");
    expectTypeOf<ChatSettingsPanelProps>().toHaveProperty("voiceController");
    expect(typeof ui.VoiceSettingsCard).toBe("function");
    expectTypeOf<VoiceSettingsCardProps>().toHaveProperty("controller");
    expectTypeOf<VoiceSettingsCardProps>().toHaveProperty("voiceSettings");
  });

  it("exports the capability card, its props contract and its messages", () => {
    expect(typeof ui.AiCapabilityCard).toBe("function");
    expectTypeOf<AiCapabilityCardProps>().toExtend<SettingsCardConfig>();
    expectTypeOf<AiCapabilityCardProps["capability"]>().toEqualTypeOf<AiCapability>();
    expectTypeOf<AiCapabilityCardProps>().toHaveProperty("controller");
    expectTypeOf<AiCapabilityCardProps>().toHaveProperty("snapshot");
    expectTypeOf<AiCapabilityCardSections>().toHaveProperty("fallbackLadder");
    expectTypeOf<AiSettingsPanelProps>().toHaveProperty("capabilities");
    expectTypeOf<AiSettingsPanelProps>().toHaveProperty("capabilityCards");
    expectTypeOf<PelenUiMessagesOverrides>().toHaveProperty("aiCapabilities");
    expectTypeOf<PelenUiAiCapabilityMessages>().toHaveProperty("reindexTitle");
  });

  it("exports the Fallback Ladder Editor and its props contract", () => {
    expect(typeof ui.FallbackLadderEditor).toBe("function");
    expectTypeOf<FallbackLadderEditorProps>().toHaveProperty("state");
    expectTypeOf<FallbackLadderEditorProps>().toHaveProperty("providers");
    expectTypeOf<FallbackLadderEditorProps>().toHaveProperty("activeOverride");
  });

  it("publishes the renderer contract on each chat surface", () => {
    expectTypeOf<ChatMessageProps>().toExtend<ChatRendererProps>();
    expectTypeOf<ChatThreadProps>().toExtend<ChatRendererProps>();
    expectTypeOf<ChatPanelProps>().toExtend<ChatRendererProps>();
    expectTypeOf<ChatSidebarProps>().toExtend<ChatRendererProps>();
    expectTypeOf<ChatSidebarProps["mode"]>().toEqualTypeOf<ChatSidebarMode | undefined>();
    expectTypeOf<ChatSidebarProps["onWidthChange"]>().toEqualTypeOf<((width: number) => void) | undefined>();
    expectTypeOf<ChatSidebarProps["publishInset"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<ChatSidebarProps["popOut"]>().toEqualTypeOf<boolean | SidebarPopOutOptions | undefined>();
    expectTypeOf<ChatSidebarProps["poppedOut"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<ChatSidebarProps["defaultPoppedOut"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<ChatSidebarProps["onPoppedOutChange"]>().toEqualTypeOf<((poppedOut: boolean) => void) | undefined>();
    expectTypeOf<NonNullable<ChatRendererProps["renderers"]>[string]>()
      .toEqualTypeOf<ChatPartRenderer<CustomPart> | undefined>();
    expectTypeOf<ChatRenderContext["sessionId"]>().toEqualTypeOf<string | undefined>();
    expectTypeOf<ChatRenderContext["messageId"]>().toEqualTypeOf<string>();
  });

  it("publishes the session action contract", () => {
    expectTypeOf<ChatSessionAction["onSelect"]>().parameters.toEqualTypeOf<[ChatSessionSummary]>();
    expectTypeOf<NonNullable<ChatSessionListProps["sessionActions"]>>()
      .returns.toEqualTypeOf<readonly ChatSessionAction[]>();
    expectTypeOf<DropdownMenuContentProps>().toHaveProperty("onCloseAutoFocus");
  });

  it("publishes ProgressBar centered value and BarChart barWidth props", () => {
    expectTypeOf<ProgressBarProps["valuePosition"]>().toEqualTypeOf<ProgressValuePosition | undefined>();
    expectTypeOf<ProgressBarProps["valueFormat"]>().toEqualTypeOf<ProgressValueFormat | undefined>();
    expectTypeOf<ProgressBarProps["size"]>().toEqualTypeOf<ProgressSize | undefined>();
    expectTypeOf<BarChartProps["barWidth"]>().toEqualTypeOf<number | undefined>();
  });

  it("publishes collapsible sidebar props on AppShell and SidebarNav", () => {
    expectTypeOf<AppShellProps["collapsible"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<AppShellProps["collapsed"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<AppShellProps["defaultCollapsed"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<AppShellProps["onCollapsedChange"]>().toEqualTypeOf<((collapsed: boolean) => void) | undefined>();
    expectTypeOf<AppShellProps>().toHaveProperty("collapsedBrand");
    expectTypeOf<AppShellProps>().toHaveProperty("collapsedFooter");
    expectTypeOf<SidebarNavProps["collapsed"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<SidebarProps["side"]>().toEqualTypeOf<SidebarSide | undefined>();
    expectTypeOf<SidebarProps["mode"]>().toEqualTypeOf<SidebarMode | undefined>();
    expectTypeOf<SidebarProps["desktopBreakpoint"]>().toEqualTypeOf<SidebarBreakpoint | undefined>();
    expectTypeOf<SidebarProps["popOut"]>().toEqualTypeOf<boolean | SidebarPopOutOptions | undefined>();
    expectTypeOf<SidebarContextValue>().toHaveProperty("popOutProgress");
    expectTypeOf<SidebarContextValue>().toHaveProperty("popOut");
    expectTypeOf<SidebarContextValue>().toHaveProperty("dock");
  });

  it("publishes draggable ChatLauncher props and position contract", () => {
    expectTypeOf<ChatLauncherProps["draggable"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<ChatLauncherProps["position"]>().toEqualTypeOf<ChatLauncherPosition | undefined>();
    expectTypeOf<ChatLauncherProps["defaultPosition"]>().toEqualTypeOf<ChatLauncherPosition | undefined>();
    expectTypeOf<ChatLauncherProps["onPositionChange"]>().toEqualTypeOf<
      ((position: ChatLauncherPosition) => void) | undefined
    >();
    expectTypeOf<ChatLauncherProps["storageKey"]>().toEqualTypeOf<string | undefined>();
  });

  it("publishes AudioPlayer layout prop contract", () => {
    expectTypeOf<AudioPlayerProps["layout"]>().toEqualTypeOf<AudioPlayerLayout | undefined>();
  });

  it("publishes SettingsCardConfig and collapsible settings card prop contracts", () => {
    expectTypeOf<SettingsCardConfig["collapsible"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<SettingsCardConfig["defaultOpen"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<SettingsCardConfig["open"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<SettingsCardConfig["onOpenChange"]>().toEqualTypeOf<((open: boolean) => void) | undefined>();
    expectTypeOf<SettingsCardConfig>().toHaveProperty("title");
    expectTypeOf<SettingsCardConfig>().toHaveProperty("description");
    expectTypeOf<SettingsCardConfig>().toHaveProperty("headerActions");
    expectTypeOf<SettingsCardConfig>().toHaveProperty("class");
    expectTypeOf<SettingsCardConfig>().toHaveProperty("contentClass");

    expectTypeOf<ModelManagerProps>().toExtend<SettingsCardConfig>();
    expectTypeOf<ModelManagerProps["searchable"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<ModelManagerProps["showRefreshButton"]>().toEqualTypeOf<boolean | undefined>();

    expectTypeOf<FallbackLadderEditorProps>().toExtend<SettingsCardConfig>();

    expectTypeOf<VoiceSettingsCardProps>().toExtend<SettingsCardConfig>();
    expectTypeOf<VoiceSettingsCardProps["searchable"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<VoiceSettingsCardProps["showModeBadge"]>().toEqualTypeOf<boolean | undefined>();

    expectTypeOf<AiSettingsPanelProps["collapsible"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<AiSettingsPanelProps>().toHaveProperty("defaultOpen");
    expectTypeOf<AiSettingsPanelProps>().toHaveProperty("cards");
    expectTypeOf<AiSettingsPanelProps>().toHaveProperty("modelManagerProps");
    expectTypeOf<AiSettingsPanelProps>().toHaveProperty("fallbackLadderProps");

    expectTypeOf<ChatSettingsPanelProps["collapsible"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<ChatSettingsPanelProps>().toHaveProperty("defaultOpen");
    expectTypeOf<ChatSettingsPanelProps>().toHaveProperty("cards");
  });
});
