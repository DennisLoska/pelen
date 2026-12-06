import { render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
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
  it("opens options, selects a value, and reflects a controlled selection", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { unmount } = render(() => (
      <Select
        options={[{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }]}
        label="Pick"
        placeholder="Choose"
        value="b"
        onChange={onChange}
      />
    ));
    const trigger = screen.getByRole("combobox", { name: "Pick" });
    expect(trigger).toHaveTextContent("Beta");
    await user.click(trigger);
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "Beta" }));
    expect(onChange).toHaveBeenCalledWith("b");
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

  it("toggles the checkbox and reports its checked state", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(() => <Checkbox label="Accept" onChange={onChange} />);
    const control = screen.getByRole("checkbox", { name: "Accept" });
    await user.click(control);
    expect(onChange).toHaveBeenCalledWith(true);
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
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(await axe(document.body)).toHaveNoViolations();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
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
    expect(content.parentElement).toHaveClass(positionClass);
    if (sizeClass) expect(content.parentElement).toHaveClass(sizeClass);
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
  it("invokes an item's selection callback", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(() => (
      <DropdownMenu>
        <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={onSelect}>Run action</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ));
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Run action" }));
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
  it("renders a toast in a region and dismisses it by id", async () => {
    const { unmount } = render(() => <Toaster />);
    const id = toast({ title: "Saved", description: "All good", variant: "success" });
    expect(await screen.findByRole("region")).toHaveTextContent("Saved");
    expect(screen.getByText("All good")).toBeInTheDocument();
    toast.dismiss(id);
    await waitFor(() => expect(screen.queryByText("Saved")).not.toBeInTheDocument());
    unmount();
  });
});
