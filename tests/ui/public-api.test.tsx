import * as ui from "../../dist/ui/index.js";
import { describe, expect, it } from "vitest";

describe("UI public API", () => {
  it("exports the documented component and helper surface", () => {
    expect(Object.keys(ui).sort()).toMatchSnapshot();
    expect(Object.keys(ui)).toEqual(expect.arrayContaining([
      "Button", "IconButton", "Badge", "Card", "Input", "Textarea", "Label", "Field", "Select", "Switch", "Checkbox", "Tabs", "Dialog", "Sheet", "Popover", "DropdownMenu", "Tooltip", "Toaster", "toast", "Alert", "EmptyState", "Skeleton", "Spinner", "Separator", "Table", "Kbd",
      "ThemeSwitcher", "AppShell", "SidebarNav", "MobileTopbar", "PageHeader", "createPelenChat", "Markdown", "ToolCallPill", "AttachmentStrip", "ChatComposer", "ChatMessage", "ChatThread", "ChatSessionList", "ChatPanel", "ChatLauncher", "ChatSidebar", "AiSettingsPanel", "ModelPicker", "ProviderStatusList", "createAiSettings", "cn", "createTheme",
    ]));
  });
});
