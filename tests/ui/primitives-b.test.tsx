import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import {
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  SheetTrigger,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Toaster,
  toast,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../src/ui/index.js";

describe("Select", () => {
  it("opens options, transitions controlled selection on click, and reacts to external signal updates", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [value, setValue] = createSignal("a");
    const { unmount } = render(() => (
      <Select
        options={[
          { value: "a", label: "Alpha" },
          { value: "b", label: "Beta" },
        ]}
        label="Pick"
        placeholder="Choose"
        value={value()}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      />
    ));
    const trigger = screen.getByRole("combobox", { name: "Pick" });
    expect(trigger).toHaveTextContent("Alpha");

    await user.click(trigger);
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "Beta" }));
    expect(onChange).toHaveBeenCalledWith("b");
    expect(trigger).toHaveTextContent("Beta");

    setValue("a");
    expect(trigger).toHaveTextContent("Alpha");

    setValue("b");
    expect(trigger).toHaveTextContent("Beta");
    unmount();
  });

  it("shows placeholder when uncontrolled and supports defaultValue", async () => {
    const user = userEvent.setup();
    const { unmount } = render(() => (
      <Select
        options={[{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }]}
        placeholder="Choose"
      />
    ));
    const trigger = screen.getByRole("combobox");
    expect(trigger).toHaveTextContent("Choose");
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Alpha" }));
    expect(trigger).toHaveTextContent("Alpha");
    unmount();

    const second = render(() => (
      <Select
        options={[{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }]}
        defaultValue="b"
      />
    ));
    expect(screen.getByRole("combobox")).toHaveTextContent("Beta");
    second.unmount();
  });

  it("supports shrink-0 chevron, labelClass, ariaLabel without visible label, and keyboard selection", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { unmount } = render(() => (
      <div>
        <Select
          label="Filter tag"
          labelClass="text-xs text-muted-foreground"
          options={[
            { value: "all", label: "All" },
            { value: "music", label: "Music" },
          ]}
          defaultValue="all"
        />
        <Select
          ariaLabel="Dataset filter"
          placeholder="Choose dataset"
          onChange={onChange}
          options={[
            { value: "music", label: "Music" },
            { value: "video", label: "Video" },
          ]}
        />
      </div>
    ));

    const labelEl = screen.getByText("Filter tag");
    expect(labelEl).toHaveClass("text-xs", "text-muted-foreground");

    const labelledTrigger = screen.getByRole("combobox", { name: "Filter tag" });
    expect(labelledTrigger).not.toHaveAttribute("aria-label");
    expect(within(labelledTrigger).getByText("All")).toHaveClass("min-w-0", "flex-1", "text-left");

    const trigger = screen.getByRole("combobox", { name: "Dataset filter" });
    expect(trigger).toHaveClass("px-3");
    expect(within(trigger).getByText("Choose dataset")).toHaveClass(
      "min-w-0",
      "flex-1",
      "text-left",
    );
    const chevronWrapper = trigger.querySelector("svg")?.parentElement;
    expect(chevronWrapper).not.toBeNull();
    expect(chevronWrapper).toHaveClass("shrink-0");

    trigger.focus();
    await user.keyboard("{ArrowDown}");
    expect(await screen.findByRole("region", { name: "Dataset filter options" })).toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith("music");
    expect(trigger).toHaveTextContent("Music");
    expect(within(trigger).getByText("Music")).toHaveClass("min-w-0", "flex-1", "text-left");
    unmount();
  });
});

describe("Switch and Checkbox", () => {
  it("toggles the switch and reports its checked state", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(() => <Switch label="Notifications" onChange={onChange} />);
    const control = screen.getByRole("switch", { name: "Notifications" });
    await user.click(control);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(control).toHaveAttribute("aria-checked", "true");
  });

  it("updates Switch reactively in controlled mode", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [checked, setChecked] = createSignal(false);
    render(() => (
      <Switch
        label="Controlled notifications"
        checked={checked()}
        onChange={(next) => {
          onChange(next);
          setChecked(next);
        }}
      />
    ));
    const control = screen.getByRole("switch", { name: "Controlled notifications" });
    expect(control).toHaveAttribute("aria-checked", "false");
    await user.click(control);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(control).toHaveAttribute("aria-checked", "true");
    setChecked(false);
    expect(control).toHaveAttribute("aria-checked", "false");
    setChecked(true);
    expect(control).toHaveAttribute("aria-checked", "true");
  });

  it("toggles the checkbox and reports its checked state", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(() => <Checkbox label="Accept" onChange={onChange} />);
    const control = screen.getByRole("checkbox", { name: "Accept" });
    await user.click(control);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(control).toBeChecked();
  });

  it("updates Checkbox reactively in controlled mode", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [checked, setChecked] = createSignal(false);
    render(() => (
      <Checkbox
        label="Controlled accept"
        checked={checked()}
        onChange={(next) => {
          onChange(next);
          setChecked(next);
        }}
      />
    ));
    const control = screen.getByRole("checkbox", { name: "Controlled accept" });
    expect(control).not.toBeChecked();
    await user.click(control);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(control).toBeChecked();
    setChecked(false);
    expect(control).not.toBeChecked();
    setChecked(true);
    expect(control).toBeChecked();
  });
});

describe("Tabs", () => {
  it("selects a tab and moves focus with ArrowRight", async () => {
    const user = userEvent.setup();
    render(() => (
      <Tabs defaultValue="one">
        <TabsList>
          <TabsTrigger value="one">First</TabsTrigger>
          <TabsTrigger value="two">Second</TabsTrigger>
        </TabsList>
        <TabsContent value="one">First panel</TabsContent>
        <TabsContent value="two">Second panel</TabsContent>
      </Tabs>
    ));
    const first = screen.getByRole("tab", { name: "First" });
    const second = screen.getByRole("tab", { name: "Second" });
    await user.click(second);
    expect(second).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Second panel")).toBeVisible();
    first.focus();
    await user.keyboard("{ArrowRight}");
    expect(second).toHaveFocus();
  });

  it("keeps inactive forceMount panels in the DOM while hidden", async () => {
    const user = userEvent.setup();
    render(() => (
      <main>
        <Tabs defaultValue="one">
          <TabsList>
            <TabsTrigger value="one">First</TabsTrigger>
            <TabsTrigger value="two">Second</TabsTrigger>
          </TabsList>
          <TabsContent value="one" forceMount>
            First panel
          </TabsContent>
          <TabsContent value="two" forceMount>
            Second panel
          </TabsContent>
        </Tabs>
      </main>
    ));
    const firstPanel = screen.getByText("First panel");
    const secondPanel = screen.getByText("Second panel");
    expect(firstPanel).toBeInTheDocument();
    expect(firstPanel).toBeVisible();
    expect(secondPanel).toBeInTheDocument();
    expect(secondPanel).toHaveAttribute("hidden");
    expect(secondPanel).not.toBeVisible();
    expect(await axe(document.body)).toHaveNoViolations();

    await user.click(screen.getByRole("tab", { name: "Second" }));
    expect(firstPanel).toBeInTheDocument();
    expect(firstPanel).toHaveAttribute("hidden");
    expect(firstPanel).not.toBeVisible();
    expect(secondPanel).toBeVisible();
    expect(secondPanel).not.toHaveAttribute("hidden");
  });
});

describe("Dialog", () => {
  it("opens accessibly and closes with Escape", async () => {
    const user = userEvent.setup();
    render(() => (
      <Dialog>
        <DialogTrigger>Open confirmation</DialogTrigger>
        <DialogContent>
          <DialogTitle>Confirm</DialogTitle>
          <DialogDescription>Continue with this action?</DialogDescription>
        </DialogContent>
      </Dialog>
    ));
    await user.click(screen.getByRole("button", { name: "Open confirmation" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm" });
    expect(dialog).toHaveClass("max-h-[85dvh]", "overflow-y-auto");
    expect(document.querySelector(".bg-black\\/50")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(await axe(document.body)).toHaveNoViolations();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it("omits the blocking overlay when modal is false", async () => {
    const user = userEvent.setup();
    render(() => (
      <Dialog modal={false}>
        <DialogTrigger>Open non-modal</DialogTrigger>
        <DialogContent>
          <DialogTitle>Non-modal</DialogTitle>
        </DialogContent>
      </Dialog>
    ));
    await user.click(screen.getByRole("button", { name: "Open non-modal" }));
    expect(await screen.findByRole("dialog", { name: "Non-modal" })).toBeInTheDocument();
    expect(document.querySelector(".bg-black\\/50")).toBeNull();
  });

  it("renders DialogHeader and DialogFooter and closes via Close button", async () => {
    const user = userEvent.setup();
    render(() => (
      <Dialog>
        <DialogTrigger>Open modal</DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Header title</DialogTitle>
          </DialogHeader>
          <DialogFooter>Footer actions</DialogFooter>
        </DialogContent>
      </Dialog>
    ));
    await user.click(screen.getByRole("button", { name: "Open modal" }));
    const dialog = await screen.findByRole("dialog", { name: "Header title" });
    expect(screen.getByText("Footer actions")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });
});

describe("Sheet", () => {
  it.each([
    ["left", "left-0", "w-72"],
    ["right", "right-0", "w-80"],
    ["bottom", "bottom-0", ""],
  ] as const)("positions the %s sheet", async (side, positionClass, sizeClass) => {
    const user = userEvent.setup();
    render(() => (
      <Sheet>
        <SheetTrigger>Open sheet</SheetTrigger>
        <SheetContent side={side}>Sheet body</SheetContent>
      </Sheet>
    ));
    await user.click(screen.getByRole("button", { name: "Open sheet" }));
    const content = await screen.findByText("Sheet body");
    expect(document.querySelector(".bg-black\\/50")).toBeInTheDocument();
    expect(content.parentElement).toHaveClass(positionClass);
    if (sizeClass) expect(content.parentElement).toHaveClass(sizeClass);
  });

  it("omits the blocking overlay when modal is false", async () => {
    const user = userEvent.setup();
    render(() => (
      <Sheet modal={false}>
        <SheetTrigger>Open non-modal sheet</SheetTrigger>
        <SheetContent>
          <SheetTitle>Non-modal drawer</SheetTitle>
        </SheetContent>
      </Sheet>
    ));
    await user.click(screen.getByRole("button", { name: "Open non-modal sheet" }));
    expect(await screen.findByRole("dialog", { name: "Non-modal drawer" })).toBeInTheDocument();
    expect(document.querySelector(".bg-black\\/50")).toBeNull();
  });

  it("renders SheetTitle and closes via SheetClose", async () => {
    const user = userEvent.setup();
    render(() => (
      <Sheet>
        <SheetTrigger>Open drawer</SheetTrigger>
        <SheetContent>
          <SheetTitle>Drawer heading</SheetTitle>
          <SheetClose>Dismiss</SheetClose>
        </SheetContent>
      </Sheet>
    ));
    await user.click(screen.getByRole("button", { name: "Open drawer" }));
    const dialog = await screen.findByRole("dialog", { name: "Drawer heading" });
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });
});

describe("Popover", () => {
  it("opens from its trigger and closes on outside click", async () => {
    const user = userEvent.setup();
    render(() => (
      <>
        <Popover>
          <PopoverTrigger>Open popover</PopoverTrigger>
          <PopoverContent>Popover body</PopoverContent>
        </Popover>
        <button type="button">Outside</button>
      </>
    ));
    await user.click(screen.getByRole("button", { name: "Open popover" }));
    expect(await screen.findByText("Popover body")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Outside" }));
    await waitFor(() => expect(screen.queryByText("Popover body")).not.toBeInTheDocument());
  });
});

describe("DropdownMenu", () => {
  it("invokes an item's selection callback and defaults to modal={false}", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(() => (
      <>
        <DropdownMenu>
          <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={onSelect}>Run action</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <button type="button">Outside action</button>
      </>
    ));
    await user.click(screen.getByRole("button", { name: "Actions" }));
    const item = await screen.findByRole("menuitem", { name: "Run action" });
    expect(document.body.style.pointerEvents).not.toBe("none");
    expect(screen.getByRole("button", { name: "Outside action" })).toBeInTheDocument();
    await user.click(item);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it("renders labels, separators, and destructive items", async () => {
    const user = userEvent.setup();
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>More</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>Section</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive>Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await user.click(screen.getByRole("button", { name: "More" }));
    expect(await screen.findByText("Section")).toBeInTheDocument();
    expect(screen.getByRole("separator")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveClass("text-destructive");
  });
});

describe("Tooltip", () => {
  it("shows on hover or focus", async () => {
    const user = userEvent.setup();
    render(() => (
      <Tooltip openDelay={0}>
        <TooltipTrigger>Help</TooltipTrigger>
        <TooltipContent>Helpful details</TooltipContent>
      </Tooltip>
    ));
    await user.hover(screen.getByRole("button", { name: "Help" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Helpful details");
  });
});

describe("Toaster and toast", () => {
  it("renders a viewport-safe toast region and dismisses a toast by id", async () => {
    const { unmount } = render(() => <Toaster />);
    const id = toast({ title: "Saved", description: "All good", variant: "success" });
    const region = await screen.findByRole("region");
    expect(region).toHaveClass("w-[calc(100vw-2rem)]", "max-w-sm");
    expect(region).not.toHaveClass("w-full");
    expect(region).toHaveTextContent("Saved");
    expect(screen.getByText("All good")).toBeInTheDocument();
    toast.dismiss(id);
    await waitFor(() => expect(screen.queryByText("Saved")).not.toBeInTheDocument());
    unmount();
  });
});
