import { fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal, onMount, Show } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UiMessage } from "../../src/chat/index.js";
import { initTheme } from "../../src/themes/index.js";
import {
  AppShell,
  Button,
  ChatLauncher,
  ChatSidebar,
  ChatThread,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuGroupLabel,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  IconPlus,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ThemeSwitcher,
  Toaster,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  toast,
} from "../../src/ui/index.js";

const activeToastIds: number[] = [];

function showTrackedToast(opts: Parameters<typeof toast>[0]): number {
  const id = toast(opts);
  activeToastIds.push(id);
  return id;
}

afterEach(async () => {
  document.documentElement.style.removeProperty("--pelen-launcher-inset");
  document.documentElement.style.removeProperty("--pelen-bottom-nav-inset");
  while (activeToastIds.length > 0) {
    const id = activeToastIds.pop();
    if (id !== undefined) {
      toast.dismiss(id);
    }
  }
  await waitFor(() => {
    expect(document.querySelectorAll('[role="region"] li[role="status"]')).toHaveLength(0);
  });
});

describe("Select polish", () => {
  it("renders option description and icon, trigger hover, rotating chevron, and pop animation", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(() => (
      <main>
        <Select
          label="Quality"
          placeholder="Select quality"
          onChange={onChange}
          options={[
            {
              value: "fast",
              label: "Fast",
              description: "Lowest latency",
              icon: <span data-testid="fast-icon">F</span>,
            },
            {
              value: "deep",
              label: "Deep",
              description: "Highest reasoning depth",
            },
          ]}
        />
      </main>
    ));

    const trigger = screen.getByRole("combobox", { name: "Quality" });
    expect(trigger.className).toMatch(/hover:/);

    const chevronSvg = trigger.querySelector("svg");
    const chevronWrapper = chevronSvg?.parentElement;
    expect(chevronWrapper?.className ?? chevronSvg?.getAttribute("class") ?? "").toContain(
      "data-[expanded]:rotate-180",
    );

    await user.click(trigger);
    const listbox = await screen.findByRole("listbox");
    expect(screen.getByText("Lowest latency")).toBeInTheDocument();
    expect(screen.getByTestId("fast-icon")).toBeInTheDocument();

    const content = listbox.parentElement;
    expect(content?.className ?? "").toContain("pelen-pop-in");

    expect(await axe(document.body)).toHaveNoViolations();

    await user.click(screen.getByRole("option", { name: /Fast/i }));
    expect(onChange).toHaveBeenCalledWith("fast");
  });
});

describe("DropdownMenu polish & subcomponents", () => {
  it("renders pop animation, item icon/shortcut, cursor-pointer, destructive hover tint, checkbox, radio, and groups", async () => {
    expect(DropdownMenuGroup).toBeDefined();
    expect(DropdownMenuGroupLabel).toBeDefined();
    expect(DropdownMenuCheckboxItem).toBeDefined();
    expect(DropdownMenuRadioGroup).toBeDefined();
    expect(DropdownMenuRadioItem).toBeDefined();

    const user = userEvent.setup();
    const [showGrid, setShowGrid] = createSignal(false);
    const [sortBy, setSortBy] = createSignal("newest");

    render(() => (
      <main>
        <DropdownMenu>
          <DropdownMenuTrigger>Options</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuGroup>
              <DropdownMenuGroupLabel>Actions</DropdownMenuGroupLabel>
              <DropdownMenuItem
                icon={<span data-testid="menu-item-icon">*</span>}
                shortcut="⌘K"
              >
                Quick run
              </DropdownMenuItem>
              <DropdownMenuItem destructive>Delete item</DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem checked={showGrid()} onChange={setShowGrid}>
              Show grid
            </DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup value={sortBy()} onChange={setSortBy}>
              <DropdownMenuRadioItem value="newest">Newest</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="oldest">Oldest</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </main>
    ));

    await user.click(screen.getByRole("button", { name: "Options" }));
    const menu = await screen.findByRole("menu");
    expect(menu.className).toContain("pelen-pop-in");

    expect(screen.getByText("Actions")).toBeInTheDocument();
    const quickRun = screen.getByRole("menuitem", { name: /Quick run/i });
    expect(quickRun).toHaveClass("cursor-pointer");
    expect(within(quickRun).getByTestId("menu-item-icon")).toBeInTheDocument();
    expect(within(quickRun).getByText("⌘K")).toBeInTheDocument();

    const deleteItem = screen.getByRole("menuitem", { name: "Delete item" });
    expect(deleteItem).toHaveClass("cursor-pointer");
    expect(deleteItem.className).toMatch(/bg-destructive\//);

    const checkboxItem = screen.getByRole("menuitemcheckbox", { name: "Show grid" });
    expect(checkboxItem).toHaveAttribute("aria-checked", "false");
    await user.click(checkboxItem);
    expect(showGrid()).toBe(true);

    await user.click(screen.getByRole("button", { name: "Options" }));
    const oldest = await screen.findByRole("menuitemradio", { name: "Oldest" });
    expect(oldest).toHaveAttribute("aria-checked", "false");
    await user.click(oldest);
    expect(sortBy()).toBe("oldest");

    await user.click(screen.getByRole("button", { name: "Options" }));
    await screen.findByRole("menu");
    expect(await axe(document.body)).toHaveNoViolations();
  });

  it("renders a dash indicator when DropdownMenuCheckboxItem has indeterminate={true}", async () => {
    const user = userEvent.setup();
    const [checked, setChecked] = createSignal(false);
    const [indeterminate, setIndeterminate] = createSignal(true);

    render(() => (
      <main>
        <DropdownMenu>
          <DropdownMenuTrigger>Selection</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuCheckboxItem
              checked={checked()}
              indeterminate={indeterminate()}
              onChange={setChecked}
            >
              Select all
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </main>
    ));

    await user.click(screen.getByRole("button", { name: "Selection" }));
    const item = await screen.findByRole("menuitemcheckbox", { name: "Select all" });
    expect(item).toHaveAttribute("aria-checked", "mixed");
    expect(item.querySelector("svg line")).not.toBeNull();
    expect(item.querySelector("svg polyline")).toBeNull();

    setChecked(true);
    expect(item).toHaveAttribute("aria-checked", "mixed");
    expect(item.querySelector("svg line")).not.toBeNull();
    expect(item.querySelector("svg polyline")).toBeNull();

    setIndeterminate(false);
    expect(item).toHaveAttribute("aria-checked", "true");
    expect(item.querySelector("svg polyline")).not.toBeNull();
    expect(item.querySelector("svg line")).toBeNull();

    setChecked(false);
    expect(item).toHaveAttribute("aria-checked", "false");
    expect(item.querySelector("svg")).toBeNull();
  });
});

describe("Popover & Tooltip animations", () => {
  it("applies pop animation and popper transform-origin on PopoverContent", async () => {
    const user = userEvent.setup();
    render(() => (
      <Popover>
        <PopoverTrigger>Open info</PopoverTrigger>
        <PopoverContent>Popover details</PopoverContent>
      </Popover>
    ));

    await user.click(screen.getByRole("button", { name: "Open info" }));
    const content = await screen.findByText("Popover details");
    expect(content.className).toContain("pelen-pop-in");
    expect(content.className).toContain(
      "[transform-origin:var(--kb-popper-content-transform-origin)]",
    );
  });

  it("applies pop animation and popper transform-origin on TooltipContent", async () => {
    const user = userEvent.setup();
    render(() => (
      <Tooltip openDelay={0}>
        <TooltipTrigger>Hover me</TooltipTrigger>
        <TooltipContent>Tooltip hint</TooltipContent>
      </Tooltip>
    ));

    await user.hover(screen.getByRole("button", { name: "Hover me" }));
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.className).toContain("pelen-pop-in");
    expect(tooltip.className).toContain(
      "[transform-origin:var(--kb-popper-content-transform-origin)]",
    );
  });
});

describe("Dialog & Sheet polish", () => {
  it("uses backdrop-blur-xs overlay and mobile-safe w-[calc(100%-2rem)] width on Dialog", async () => {
    const user = userEvent.setup();
    render(() => (
      <Dialog>
        <DialogTrigger>Open modal</DialogTrigger>
        <DialogContent>
          <DialogTitle>Confirm action</DialogTitle>
          <DialogDescription>Mobile-safe dialog body.</DialogDescription>
        </DialogContent>
      </Dialog>
    ));

    await user.click(screen.getByRole("button", { name: "Open modal" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm action" });
    expect(dialog).toHaveClass("w-[calc(100%-2rem)]");
    expect(dialog.className).toMatch(/pelen-(pop|fade)-in/);

    const overlay = document.querySelector(".fixed.inset-0");
    expect(overlay).not.toBeNull();
    expect(overlay).toHaveClass("backdrop-blur-xs");
    expect(await axe(document.body)).toHaveNoViolations();
  });

  it.each([
    ["left", "pelen-slide-in-left"],
    ["right", "pelen-slide-in-right"],
    ["bottom", "pelen-slide-in-bottom"],
  ] as const)("applies backdrop-blur-xs and %s directional slide animation on Sheet", async (side, animName) => {
    const user = userEvent.setup();
    render(() => (
      <Sheet>
        <SheetTrigger>Open sheet</SheetTrigger>
        <SheetContent side={side}>
          <SheetTitle>Panel</SheetTitle>
          Sheet body
        </SheetContent>
      </Sheet>
    ));

    await user.click(screen.getByRole("button", { name: "Open sheet" }));
    const dialog = await screen.findByRole("dialog", { name: "Panel" });
    expect(dialog.className).toContain(animName);

    const overlay = document.querySelector(".fixed.inset-0");
    expect(overlay).toHaveClass("backdrop-blur-xs");
  });
});

describe("Toast & ChatLauncher inset coordination", () => {
  it("sets --pelen-launcher-inset on documentElement while ChatLauncher is visible and removes it on hide or unmount", () => {
    const [open, setOpen] = createSignal(false);
    const [hidden, setHidden] = createSignal(false);

    const { unmount } = render(() => (
      <ChatLauncher open={open()} hidden={hidden()} onOpen={() => setOpen(true)} />
    ));

    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("4rem");

    setOpen(true);
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("");

    setOpen(false);
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("4rem");

    setHidden(true);
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("");

    setHidden(false);
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("4rem");

    unmount();
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("");
  });

  it("positions Toaster with --pelen-launcher-inset by default, supports placement variants, and renders semantic variant icons + animations", async () => {
    const { unmount } = render(() => <Toaster />);
    const successId = showTrackedToast({ title: "Saved", variant: "success" });
    const warnId = showTrackedToast({ title: "Careful", variant: "warning" });
    const errId = showTrackedToast({ title: "Failed", variant: "destructive" });
    const infoId = showTrackedToast({ title: "FYI", variant: "info" });

    const region = await screen.findByRole("region");
    expect(region).toHaveClass(
      "bottom-[calc(1rem+var(--pelen-bottom-nav-inset,0px)+var(--pelen-launcher-inset,0px))]",
      "right-4",
    );

    for (const id of [successId, warnId, errId, infoId]) {
      const toastEl = document.querySelector<HTMLElement>(`[data-toast-id="${id}"]`);
      expect(toastEl).not.toBeNull();
      // Semantic leading icon + close button icon
      expect(toastEl!.querySelectorAll("svg").length).toBeGreaterThanOrEqual(2);
      expect(toastEl!.className).toMatch(/pelen-(slide|fade|pop)-in/);
    }
    unmount();

    const topLeft = render(() => <Toaster placement="top-left" />);
    const tlRegion = await screen.findByRole("region");
    expect(tlRegion).toHaveClass("top-4", "left-4");
    topLeft.unmount();

    const topRight = render(() => <Toaster placement="top-right" />);
    const trRegion = await screen.findByRole("region");
    expect(trRegion).toHaveClass("top-4", "right-4");
    topRight.unmount();

    const bottomLeft = render(() => <Toaster placement="bottom-left" />);
    const blRegion = await screen.findByRole("region");
    expect(blRegion).toHaveClass("bottom-[calc(1rem+var(--pelen-bottom-nav-inset,0px))]", "left-4");
    bottomLeft.unmount();
  });
});

describe("Button, IconButton & Tabs polish", () => {
  it("adds active press scale feedback to Button and supports xs/sm/md/lg sizes on IconButton", async () => {
    const { container } = render(() => (
      <main>
        <Button>Save</Button>
        <IconButton size="xs" label="Tiny action">
          <IconPlus />
        </IconButton>
        <IconButton size="sm" label="Small action">
          <IconPlus />
        </IconButton>
        <IconButton size="md" label="Medium action">
          <IconPlus />
        </IconButton>
        <IconButton size="lg" label="Large action">
          <IconPlus />
        </IconButton>
      </main>
    ));

    expect(screen.getByRole("button", { name: "Save" })).toHaveClass("active:scale-[0.98]");

    const xs = screen.getByRole("button", { name: "Tiny action" });
    const sm = screen.getByRole("button", { name: "Small action" });
    const md = screen.getByRole("button", { name: "Medium action" });
    const lg = screen.getByRole("button", { name: "Large action" });

    expect(xs).toHaveClass("active:scale-[0.98]");
    expect(xs.className).toMatch(/\b(size-6|h-6\b.*\bw-6|w-6\b.*\bh-6)\b/);
    expect(sm.className).toMatch(/\b(size-8|h-8\b.*\bw-8|w-8\b.*\bh-8)\b/);
    expect(md.className).toMatch(/\b(size-9|h-9\b.*\bw-9|w-9\b.*\bh-9)\b/);
    expect(lg.className).toMatch(/\b(size-10|h-10\b.*\bw-10|w-10\b.*\bh-10)\b/);

    expect(await axe(container)).toHaveNoViolations();
  });

  it("enables horizontal scrolling on TabsList", () => {
    render(() => (
      <Tabs defaultValue="one">
        <TabsList>
          <TabsTrigger value="one">One</TabsTrigger>
          <TabsTrigger value="two">Two</TabsTrigger>
        </TabsList>
        <TabsContent value="one">Panel one</TabsContent>
        <TabsContent value="two">Panel two</TabsContent>
      </Tabs>
    ));

    expect(screen.getByRole("tablist")).toHaveClass("overflow-x-auto");
  });

  it("aligns TabsList items with justify-start instead of justify-center to avoid clipping on overflow", () => {
    render(() => (
      <Tabs defaultValue="one">
        <TabsList>
          <TabsTrigger value="one">One</TabsTrigger>
          <TabsTrigger value="two">Two</TabsTrigger>
        </TabsList>
        <TabsContent value="one">Panel one</TabsContent>
        <TabsContent value="two">Panel two</TabsContent>
      </Tabs>
    ));

    const tablist = screen.getByRole("tablist");
    expect(tablist).toHaveClass("overflow-x-auto", "justify-start");
    expect(tablist).not.toHaveClass("justify-center");
  });

  it("applies compact mobile sizing classes on TabsTrigger", () => {
    render(() => (
      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="datasets">Datasets</TabsTrigger>
          <TabsTrigger value="scorers">Scorers</TabsTrigger>
          <TabsTrigger value="runs">Runs</TabsTrigger>
          <TabsTrigger value="compare">Compare</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">Overview panel</TabsContent>
        <TabsContent value="datasets">Datasets panel</TabsContent>
        <TabsContent value="scorers">Scorers panel</TabsContent>
        <TabsContent value="runs">Runs panel</TabsContent>
        <TabsContent value="compare">Compare panel</TabsContent>
      </Tabs>
    ));

    const compareTab = screen.getByRole("tab", { name: "Compare" });
    expect(compareTab).toHaveClass("px-2.5", "text-xs", "sm:px-3", "sm:text-sm");
  });
});

describe("ThemeSwitcher modes & AppShell strips/mobile drawer", () => {
  beforeEach(() => {
    initTheme();
  });

  it("renders ThemeSwitcher mode='inline' directly without nested sheet or popover triggers", async () => {
    const user = userEvent.setup();
    const { container } = render(() => (
      <main>
        <ThemeSwitcher mode="inline" />
      </main>
    ));

    expect(screen.queryByRole("button", { name: "Change theme" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Select theme" })).toBeNull();

    const group = screen.getByRole("radiogroup", { name: "Theme" });
    expect(group).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Light" }));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(await axe(container)).toHaveNoViolations();
  });

  it("supports explicit popover and sheet modes on ThemeSwitcher", () => {
    const pop = render(() => <ThemeSwitcher mode="popover" />);
    expect(screen.getByRole("button", { name: "Change theme" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Select theme" })).toBeNull();
    pop.unmount();

    const sheet = render(() => <ThemeSwitcher mode="sheet" />);
    expect(screen.getByRole("button", { name: "Select theme" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change theme" })).toBeNull();
    sheet.unmount();
  });

  it("renders headerStrip and footerStrip slots and uses popover ThemeSwitcher button inside the mobile drawer", async () => {
    const user = userEvent.setup();
    const { container } = render(() => (
      <AppShell
        brand={<span>Pelen</span>}
        currentPath="/"
        nav={[{ href: "/", label: "Home" }]}
        headerStrip={<div data-testid="hdr-strip">CPU 12%</div>}
        footerStrip={<div data-testid="ftr-strip">GPU 40%</div>}
      >
        <p>Dashboard content</p>
      </AppShell>
    ));

    expect(screen.getByTestId("hdr-strip")).toHaveTextContent("CPU 12%");
    expect(screen.getByTestId("ftr-strip")).toHaveTextContent("GPU 40%");
    expect(await axe(container)).toHaveNoViolations();

    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    const drawer = await screen.findByRole("dialog", { name: "Navigation" });

    // Popover ThemeSwitcher trigger inside the mobile drawer (no inline list, no nested sheet trigger)
    expect(within(drawer).queryByRole("button", { name: "Select theme" })).toBeNull();
    expect(within(drawer).queryByRole("radiogroup", { name: "Theme" })).toBeNull();
    const themeButton = within(drawer).getByRole("button", { name: "Change theme" });
    expect(themeButton).toBeInTheDocument();

    await user.click(themeButton);
    const themeGroup = await screen.findByRole("radiogroup", { name: "Theme" });
    expect(themeGroup).toBeInTheDocument();

    await user.click(within(themeGroup).getByRole("radio", { name: "Rosé Pine" }));
    expect(document.documentElement.dataset.theme).toBe("rose-pine");
  });

  it("mounts AppShell headerStrip/footerStrip and DropdownMenuItem/Select icon components only once", async () => {
    const user = userEvent.setup();
    let headerCreates = 0;
    let headerMounts = 0;
    let footerCreates = 0;
    let footerMounts = 0;
    let menuIconCreates = 0;
    let menuIconMounts = 0;
    let selectIconCreates = 0;
    let selectIconMounts = 0;

    function HeaderTelemetry() {
      headerCreates += 1;
      onMount(() => {
        headerMounts += 1;
      });
      return <div data-testid="single-hdr-strip">Header telemetry</div>;
    }

    function FooterTelemetry() {
      footerCreates += 1;
      onMount(() => {
        footerMounts += 1;
      });
      return <div data-testid="single-ftr-strip">Footer telemetry</div>;
    }

    function MenuActionIcon() {
      menuIconCreates += 1;
      onMount(() => {
        menuIconMounts += 1;
      });
      return <span data-testid="single-menu-icon">*</span>;
    }

    function SelectOptionIcon() {
      selectIconCreates += 1;
      onMount(() => {
        selectIconMounts += 1;
      });
      return <span data-testid="single-select-icon">S</span>;
    }

    const selectOptions = [
      {
        value: "a",
        label: "Alpha",
        get icon() {
          return <SelectOptionIcon />;
        },
      },
    ];

    render(() => (
      <AppShell
        brand={<span>Pelen</span>}
        currentPath="/"
        nav={[{ href: "/", label: "Home" }]}
        headerStrip={<HeaderTelemetry />}
        footerStrip={<FooterTelemetry />}
      >
        <DropdownMenu>
          <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem icon={<MenuActionIcon />}>Run once</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Select label="Mode" options={selectOptions} />
      </AppShell>
    ));

    expect(screen.getByTestId("single-hdr-strip")).toBeInTheDocument();
    expect(screen.getByTestId("single-ftr-strip")).toBeInTheDocument();
    expect(headerCreates).toBe(1);
    expect(headerMounts).toBe(1);
    expect(footerCreates).toBe(1);
    expect(footerMounts).toBe(1);

    await user.click(screen.getByRole("button", { name: "Actions" }));
    expect(await screen.findByTestId("single-menu-icon")).toBeInTheDocument();
    expect(menuIconCreates).toBe(1);
    expect(menuIconMounts).toBe(1);

    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("combobox", { name: "Mode" }));
    expect(await screen.findByTestId("single-select-icon")).toBeInTheDocument();
    expect(selectIconCreates).toBe(1);
    expect(selectIconMounts).toBe(1);
  });

  it("omits headerStrip and footerStrip wrappers when conditional children resolve falsy without double-mounting", () => {
    const [showHeader, setShowHeader] = createSignal(false);
    const [showFooter, setShowFooter] = createSignal(false);
    let headerCreates = 0;
    let headerMounts = 0;
    let footerCreates = 0;
    let footerMounts = 0;

    function ConditionalHeader() {
      headerCreates += 1;
      onMount(() => {
        headerMounts += 1;
      });
      return <div data-testid="cond-hdr-strip">Live header</div>;
    }

    function ConditionalFooter() {
      footerCreates += 1;
      onMount(() => {
        footerMounts += 1;
      });
      return <div data-testid="cond-ftr-strip">Live footer</div>;
    }

    const { container } = render(() => (
      <AppShell
        brand={<span>Pelen</span>}
        currentPath="/"
        nav={[{ href: "/", label: "Home" }]}
        headerStrip={
          <Show when={showHeader()}>
            <ConditionalHeader />
          </Show>
        }
        footerStrip={
          <Show when={showFooter()}>
            <ConditionalFooter />
          </Show>
        }
      >
        <p>Body</p>
      </AppShell>
    ));

    expect(screen.queryByRole("region", { name: "Header status" })).toBeNull();
    expect(container.querySelector("footer")).toBeNull();
    expect(headerCreates).toBe(0);
    expect(footerCreates).toBe(0);

    setShowHeader(true);
    setShowFooter(true);
    const headerRegion = screen.getByRole("region", { name: "Header status" });
    expect(within(headerRegion).getByTestId("cond-hdr-strip")).toHaveTextContent("Live header");
    const footerEl = container.querySelector("footer");
    expect(footerEl).not.toBeNull();
    expect(within(footerEl!).getByTestId("cond-ftr-strip")).toHaveTextContent("Live footer");
    expect(headerCreates).toBe(1);
    expect(headerMounts).toBe(1);
    expect(footerCreates).toBe(1);
    expect(footerMounts).toBe(1);

    setShowHeader(false);
    setShowFooter(false);
    expect(screen.queryByRole("region", { name: "Header status" })).toBeNull();
    expect(container.querySelector("footer")).toBeNull();
  });
});

describe("ChatSidebar & ChatThread polish", () => {
  it("renders an IconGrip inside the ChatSidebar resize separator and slide animation on aside", () => {
    render(() => (
      <ChatSidebar open onClose={vi.fn()}>
        Sidebar body
      </ChatSidebar>
    ));

    const aside = screen.getByRole("complementary", { name: "Assistant" });
    expect(aside.className).toMatch(/pelen-slide-in-right|transition-transform/);

    const separator = screen.getByRole("separator", { name: "Resize assistant" });
    const gripSvg = separator.querySelector("svg");
    expect(gripSvg).not.toBeNull();
    expect(gripSvg?.querySelectorAll("circle").length).toBe(6);
  });

  it("renders IconArrowDown inside the ChatThread Jump-to-latest pill", () => {
    const messages: UiMessage[] = [
      { id: "m1", role: "assistant", parts: [{ type: "text", text: "Hello" }], status: "done", createdAt: 0 },
    ];
    const { container } = render(() => <ChatThread messages={messages} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    Object.defineProperty(log, "scrollHeight", { configurable: true, value: 600 });
    Object.defineProperty(log, "clientHeight", { configurable: true, value: 200 });
    Object.defineProperty(log, "scrollTop", { configurable: true, writable: true, value: 50 });

    fireEvent.scroll(log);

    const jumpButton = screen.getByRole("button", { name: /Jump to latest/i });
    const arrowSvg = jumpButton.querySelector("svg");
    expect(arrowSvg).not.toBeNull();
  });
});
