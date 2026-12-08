import * as ui from "../../dist/ui/index.js";
import { describe, expect, it } from "vitest";

describe("UI public API", () => {
  it("exports the documented component and helper surface", () => {
    expect(Object.keys(ui).sort()).toMatchSnapshot();
    expect(Object.keys(ui)).toEqual(expect.arrayContaining([
      "Button", "IconButton", "Badge", "Card", "Input", "Textarea", "Label", "Field", "Select", "Switch", "Checkbox", "Tabs", "Dialog", "Sheet", "Popover", "DropdownMenu", "DropdownMenuCheckboxItem", "DropdownMenuRadioGroup", "DropdownMenuRadioItem", "DropdownMenuGroup", "DropdownMenuGroupLabel", "Tooltip", "Toaster", "toast", "Alert", "EmptyState", "Skeleton", "Spinner", "Separator", "Table", "Kbd",
      "ThemeSwitcher", "AppShell", "SidebarNav", "MobileTopbar", "PageHeader", "createPelenChat", "Markdown", "ToolCallPill", "ChatActivityIndicator", "AttachmentStrip", "ChatComposer", "createVoiceRecorder", "ChatMessage", "ChatThread", "ChatSessionList", "ChatPanel", "ChatLauncher", "ChatSidebar", "AiSettingsPanel", "ModelPicker", "ProviderStatusList", "createAiSettings", "cn", "createTheme",
      "ICON_CATALOG", "CodeBlock", "AudioPlayer", "VideoPlayer", "ImageViewer", "MediaCard", "AssetGrid", "DataTable", "SequenceCard", "ProgressBar", "BarChart", "CompareBar", "DiffView", "computeLineDiff", "MetricCard", "createSystemTelemetry", "SystemStatusStrip", "HardwareCard", "Sparkline", "CpuCard", "GpuCard", "RamCard", "DiskCard",
      "createEvalLab", "EvalArtifactPreview", "EvalHumanReviewForm", "EvalOverview", "EvalCaseInspector", "EvalRunLaunchDialog", "EvalDatasetWorkspace", "EvalScorerStudio", "EvalRunWorkspace", "EvalCompareView", "EvalLab",
    ]));
  });
});
