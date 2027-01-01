import { fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal, onMount, Show } from "solid-js";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { axe } from "vitest-axe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UiMessage } from "../../src/chat/index.js";
import { initTheme } from "../../src/themes/index.js";
import {
  AppShell,
  Badge,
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
  it("renders option description and icon", async () => {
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
    await user.click(trigger);
    await screen.findByRole("listbox");
    expect(screen.getByText("Lowest latency")).toBeInTheDocument();
    expect(screen.getByTestId("fast-icon")).toBeInTheDocument();

    expect(await axe(document.body)).toHaveNoViolations();

    await user.click(screen.getByRole("option", { name: /Fast/i }));
    expect(onChange).toHaveBeenCalledWith("fast");
  });
});

describe("DropdownMenu polish & subcomponents", () => {
  it("renders item icon/shortcut, checkbox, radio, and groups", async () => {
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
    await screen.findByRole("menu");

    expect(screen.getByText("Actions")).toBeInTheDocument();
    const quickRun = screen.getByRole("menuitem", { name: /Quick run/i });
    expect(within(quickRun).getByTestId("menu-item-icon")).toBeInTheDocument();
    expect(within(quickRun).getByText("⌘K")).toBeInTheDocument();

    expect(screen.getByRole("menuitem", { name: "Delete item" })).toBeInTheDocument();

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

describe("Dialog & Sheet polish", () => {
  it("renders an overlay and a mobile-safe width on Dialog", async () => {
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
    expect(document.querySelector(".fixed.inset-0")).not.toBeNull();
    expect(await axe(document.body)).toHaveNoViolations();
  });

  it.each([
    ["left", "pelen-slide-in-left"],
    ["right", "pelen-slide-in-right"],
    ["bottom", "pelen-slide-in-bottom"],
  ] as const)("applies the %s directional slide animation on Sheet", async (side, animName) => {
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
  });
});

describe("Sheet spacing", () => {
  async function openSheet(contentClass?: string) {
    const user = userEvent.setup();
    render(() => (
      <Sheet>
        <SheetTrigger>Open sheet</SheetTrigger>
        <SheetContent class={contentClass}>
          <SheetTitle>Panel</SheetTitle>
          Sheet body
        </SheetContent>
      </Sheet>
    ));
    await user.click(screen.getByRole("button", { name: "Open sheet" }));
    return screen.findByRole("dialog", { name: "Panel" });
  }

  it("spaces its children and keeps the title clear of the close button", async () => {
    const dialog = await openSheet();
    expect(dialog).toHaveClass("gap-4");
    expect(screen.getByText("Panel").parentElement).toHaveClass("gap-[inherit]");
    expect(screen.getByText("Panel")).toHaveClass("pr-8");
  });

  it("lets the caller override the gap", async () => {
    const dialog = await openSheet("gap-0");
    expect(dialog).toHaveClass("gap-0");
    expect(dialog).not.toHaveClass("gap-4");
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

  it("positions Toaster with --pelen-launcher-inset by default, supports placement variants, and renders semantic variant icons", async () => {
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
  it("renders Button and every IconButton size accessibly", async () => {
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

    for (const name of ["Save", "Tiny action", "Small action", "Medium action", "Large action"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(await axe(container)).toHaveNoViolations();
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

  it("sizes TabsList to its triggers unless the caller widens it", () => {
    render(() => (
      <Tabs defaultValue="one">
        <TabsList aria-label="Hugging">
          <TabsTrigger value="one">One</TabsTrigger>
        </TabsList>
        <TabsList aria-label="Widened" class="w-full">
          <TabsTrigger value="two">Two</TabsTrigger>
        </TabsList>
      </Tabs>
    ));

    expect(screen.getByRole("tablist", { name: "Hugging" })).toHaveClass("w-fit", "self-start");
    const widened = screen.getByRole("tablist", { name: "Widened" });
    expect(widened).toHaveClass("w-full");
    expect(widened).not.toHaveClass("w-fit");
  });

  it("fills the outline Badge so it reads as large as the other variants", () => {
    render(() => <Badge variant="outline">Draft</Badge>);
    expect(screen.getByText("Draft")).toHaveClass("bg-foreground/8", "border-border");
  });

  it("keeps coloured outline Badges unfilled so their small text stays readable", () => {
    const root = resolve("src/ui");
    const coloured = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".tsx"))
      .flatMap((file) => readFileSync(resolve(root, file), "utf8").match(/<Badge\b[^<]*?>/g) ?? [])
      .filter((tag) => tag.includes('variant="outline"') && /\btext-(warning|destructive)\b/.test(tag));

    expect(coloured).toHaveLength(2);
    for (const tag of coloured) expect(tag).toContain("bg-transparent");

    render(() => <Badge variant="outline" class="bg-transparent text-warning">Not loaded</Badge>);
    expect(screen.getByText("Not loaded")).not.toHaveClass("bg-foreground/8");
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
  it("renders an IconGrip inside the ChatSidebar resize separator", () => {
    render(() => (
      <ChatSidebar open onClose={vi.fn()}>
        Sidebar body
      </ChatSidebar>
    ));

    expect(screen.getByRole("complementary", { name: "Assistant" })).toBeInTheDocument();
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
