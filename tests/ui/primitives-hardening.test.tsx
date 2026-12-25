import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { Show, createSignal, type JSX } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { chooseSelectValue } from "../../src/testing/index.js";
import {
  Button,
  buttonVariants,
  ChatComposer,
  Checkbox,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  IconX,
  Input,
  LanguagePicker,
  Select,
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../../src/ui/index.js";

describe("touch targets: Input, Button, IconButton", () => {
  it("adds a 44px mobile minimum by default and keeps desktop sizes", () => {
    render(() => (
      <>
        <Input aria-label="Name" />
        <Button>Save</Button>
        <Button size="icon" aria-label="Square">x</Button>
        <IconButton label="Copy">x</IconButton>
      </>
    ));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveClass("h-9", "max-md:min-h-11");
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toHaveClass("h-9", "max-md:min-h-11");
    expect(save).not.toHaveClass("max-md:min-w-11");
    for (const name of ["Square", "Copy"]) {
      expect(screen.getByRole("button", { name })).toHaveClass(
        "size-9",
        "max-md:min-h-11",
        "max-md:min-w-11",
      );
    }
  });

  it("drops the minimum when compact and never leaks the prop to the DOM", () => {
    render(() => (
      <>
        <Input aria-label="Name" touchTarget="compact" />
        <Button touchTarget="compact">Save</Button>
        <IconButton label="Copy" touchTarget="compact">x</IconButton>
      </>
    ));
    for (const element of [screen.getByRole("textbox"), ...screen.getAllByRole("button")]) {
      expect(element).not.toHaveClass("max-md:min-h-11");
      expect(element).not.toHaveAttribute("touchtarget");
    }
  });

  it("defaults extra small icon buttons to compact unless auto is explicit", () => {
    render(() => (
      <>
        <IconButton label="Dense" size="xs">x</IconButton>
        <IconButton label="Roomy" size="xs" touchTarget="auto">x</IconButton>
      </>
    ));
    expect(screen.getByRole("button", { name: "Dense" })).not.toHaveClass("max-md:min-h-11");
    expect(screen.getByRole("button", { name: "Roomy" })).toHaveClass(
      "size-6",
      "max-md:min-h-11",
      "max-md:min-w-11",
    );
  });

  it("keeps standalone buttonVariants geometry unchanged", () => {
    expect(buttonVariants()).not.toContain("max-md:");
    expect(buttonVariants({ touchTarget: "auto" })).toContain("max-md:min-h-11");
  });

  it("styles the native file selector button", () => {
    render(() => <Input type="file" aria-label="Upload" />);
    expect(screen.getByLabelText("Upload")).toHaveClass(
      "file:border-0",
      "file:bg-transparent",
      "file:text-sm",
      "file:font-medium",
    );
  });
});

describe.each([
  ["Checkbox", Checkbox, "checkbox"],
  ["Switch", Switch, "switch"],
] as const)("%s hardening", (_name, Choice, role) => {
  it("stretches the native input over the row", () => {
    render(() => <Choice label="Accept" />);
    const input = screen.getByRole(role, { name: "Accept" });
    expect(input).toHaveClass("peer", "absolute!", "inset-0!", "size-full!", "opacity-0");
    expect(input).not.toHaveClass("sr-only");
    expect(input.parentElement).toHaveClass("relative", "isolate", "max-md:min-h-11");
  });

  it("forwards form and DOM attributes to the input", () => {
    render(() => (
      <>
        <p id="hint">Hint text</p>
        <Choice
          label="Accept"
          id="accept"
          name="consent"
          value="yes"
          title="Consent"
          data-testid="consent-input"
          aria-describedby="hint"
        />
      </>
    ));
    const input = screen.getByTestId("consent-input");
    expect(input).toBe(screen.getByRole(role, { name: "Accept" }));
    expect(input).toHaveAttribute("id", "accept");
    expect(input).toHaveAttribute("name", "consent");
    expect(input).toHaveAttribute("value", "yes");
    expect(input).toHaveAttribute("title", "Consent");
    expect(input).toHaveAccessibleDescription("Hint text");
  });

  it("keeps a hidden label as the accessible name without a gap", () => {
    render(() => <Choice label="Accept" hideLabel />);
    const input = screen.getByRole(role, { name: "Accept" });
    expect(screen.getByText("Accept")).toHaveClass("sr-only");
    expect(input.parentElement?.className).not.toMatch(/(^|\s)gap-/);
    expect(input.parentElement).toHaveClass("max-md:min-w-11", "max-md:justify-center");
  });

  it("accepts aria-label without a label", () => {
    render(() => <Choice aria-label="Select row" />);
    const input = screen.getByRole(role, { name: "Select row" });
    expect(input).not.toHaveAttribute("aria-labelledby");
    expect(document.querySelector("label")).toBeNull();
  });

  it("lets aria-label win and renders the label as plain text", () => {
    render(() => <Choice label="Terms" labelClass="text-xs" aria-label="Accept the terms" />);
    const input = screen.getByRole(role);
    expect(input).toHaveAccessibleName("Accept the terms");
    expect(input).not.toHaveAttribute("aria-labelledby");
    const text = screen.getByText("Terms");
    expect(text.tagName).toBe("SPAN");
    expect(text).toHaveClass("text-xs");
  });

  it("creates label JSX once", () => {
    const created = vi.fn();
    const Label = (): JSX.Element => {
      created();
      return <span>Terms</span>;
    };
    render(() => <Choice label={<Label />} />);
    expect(created).toHaveBeenCalledTimes(1);
  });

  it("respects an ancestor disabled fieldset and dims the control", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(() => (
      <fieldset disabled>
        <Choice label="Accept" onChange={onChange} />
      </fieldset>
    ));
    const input = screen.getByRole(role, { name: "Accept" });
    expect(input).toBeDisabled();
    expect(input.nextElementSibling).toHaveClass("peer-disabled:opacity-50");
    await user.click(input);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("supports compact touch targets and has no axe violations", async () => {
    render(() => (
      <main>
        <Choice label="Visible" touchTarget="compact" />
        <Choice label="Hidden" hideLabel />
        <Choice aria-label="Named" />
      </main>
    ));
    expect(screen.getByRole(role, { name: "Visible" }).parentElement).not.toHaveClass(
      "max-md:min-h-11",
    );
    expect(await axe(document.body)).toHaveNoViolations();
  });
});

describe("Checkbox alignment", () => {
  it("aligns to the first label line with mobile padding", () => {
    render(() => <Checkbox label="Long text" align="start" />);
    const input = screen.getByRole("checkbox");
    expect(input.parentElement).toHaveClass("items-start", "max-md:py-3");
    expect(input.nextElementSibling).toHaveClass("mt-0.5");
  });
});

describe("Tabs hardening", () => {
  it("links the active tab and its panel on initial mount and after a switch", async () => {
    const user = userEvent.setup();
    render(() => (
      <Tabs id="docs" defaultValue="get started">
        <TabsList>
          <TabsTrigger value="get started">Get started</TabsTrigger>
          <TabsTrigger value="api">API</TabsTrigger>
        </TabsList>
        <TabsContent value="get started">Intro</TabsContent>
        <TabsContent value="api">Reference</TabsContent>
      </Tabs>
    ));
    const start = screen.getByRole("tab", { name: "Get started" });
    const api = screen.getByRole("tab", { name: "API" });
    const panel = screen.getByRole("tabpanel");
    expect(panel.id).toBe("docs-content-get%20started");
    expect(start).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toHaveAttribute("aria-labelledby", start.id);
    expect(api).not.toHaveAttribute("aria-controls");

    await user.click(api);
    expect(api).toHaveAttribute("aria-controls", screen.getByRole("tabpanel").id);
  });

  it("omits aria-controls without a matching panel", () => {
    render(() => (
      <Tabs defaultValue="all">
        <TabsList>
          <TabsTrigger value="all">All</TabsTrigger>
        </TabsList>
      </Tabs>
    ));
    expect(screen.getByRole("tab", { name: "All" })).not.toHaveAttribute("aria-controls");
  });

  it("uses explicit ids and forwards DOM attributes on every part", () => {
    render(() => (
      <Tabs defaultValue="a" data-testid="root" title="Sections">
        <TabsList data-testid="list" aria-label="Sections">
          <TabsTrigger value="a" id="tab-a" data-testid="trigger" title="First">A</TabsTrigger>
        </TabsList>
        <TabsContent value="a" id="panel-a" data-testid="panel">Panel</TabsContent>
      </Tabs>
    ));
    expect(screen.getByTestId("root")).toHaveAttribute("title", "Sections");
    expect(screen.getByTestId("list")).toHaveAttribute("aria-label", "Sections");
    expect(screen.getByTestId("trigger")).toHaveAttribute("title", "First");
    expect(screen.getByTestId("trigger")).toHaveAttribute("aria-controls", "panel-a");
    expect(screen.getByTestId("panel")).toHaveAttribute("aria-labelledby", "tab-a");
  });

  it("sizes fluidly and limits transitions to paint properties", () => {
    render(() => (
      <Tabs defaultValue="a" data-testid="root">
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
          <TabsTrigger value="b" touchTarget="compact">B</TabsTrigger>
        </TabsList>
      </Tabs>
    ));
    expect(screen.getByTestId("root")).toHaveClass("min-w-0", "max-w-full");
    const list = screen.getByRole("tablist");
    expect(list).toHaveClass("relative", "h-auto", "max-w-full", "overflow-x-auto");
    expect(list).not.toHaveClass("h-9");
    const auto = screen.getByRole("tab", { name: "A" });
    expect(auto).toHaveClass(
      "min-h-7",
      "max-md:min-h-11",
      "transition-[color,background-color,box-shadow]",
    );
    expect(auto).not.toHaveClass("transition-all");
    expect(screen.getByRole("tab", { name: "B" })).not.toHaveClass("max-md:min-h-11");
  });

  it("removes aria-controls from the active tab when its content unmounts", () => {
    const [showPanel, setShowPanel] = createSignal(true);
    render(() => (
      <Tabs id="docs" defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">A</TabsTrigger>
        </TabsList>
        <Show when={showPanel()}>
          <TabsContent value="a">Panel A</TabsContent>
        </Show>
      </Tabs>
    ));
    const tab = screen.getByRole("tab", { name: "A" });
    expect(tab).toHaveAttribute("aria-controls", "docs-content-a");

    setShowPanel(false);
    expect(tab).not.toHaveAttribute("aria-controls");
  });

  it("removes aria-labelledby from a forceMount panel when its trigger unmounts", () => {
    const [showTrigger, setShowTrigger] = createSignal(true);
    render(() => (
      <Tabs id="docs" defaultValue="a">
        <TabsList>
          <Show when={showTrigger()}>
            <TabsTrigger value="a">A</TabsTrigger>
          </Show>
          <TabsTrigger value="b">B</TabsTrigger>
        </TabsList>
        <TabsContent value="a" forceMount data-testid="panel-a">
          Panel A
        </TabsContent>
      </Tabs>
    ));
    const panel = screen.getByTestId("panel-a");
    expect(panel).toHaveAttribute("aria-labelledby", "docs-trigger-a");

    setShowTrigger(false);
    expect(panel).not.toHaveAttribute("aria-labelledby");
  });
});

describe.each([
  ["Dialog", Dialog, DialogContent, DialogTitle, DialogClose],
  ["Sheet", Sheet, SheetContent, SheetTitle, SheetClose],
] as const)("%s hardening", (_name, Root, Content, Title, Close) => {
  it("restores focus to the opener of a controlled overlay without a trigger", async () => {
    const user = userEvent.setup();
    const [open, setOpen] = createSignal(false);
    render(() => (
      <>
        <button type="button" onClick={() => setOpen(true)}>Edit</button>
        <Root open={open()} onOpenChange={setOpen}>
          <Content><Title>Edit item</Title></Content>
        </Root>
      </>
    ));
    const opener = screen.getByRole("button", { name: "Edit" });
    await user.click(opener);
    const dialog = await screen.findByRole("dialog", { name: "Edit item" });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("leaves focus alone when onCloseAutoFocus prevents the default", async () => {
    const user = userEvent.setup();
    const [open, setOpen] = createSignal(false);
    const onCloseAutoFocus = vi.fn((event: Event) => event.preventDefault());
    render(() => (
      <>
        <button type="button" onClick={() => setOpen(true)}>Edit</button>
        <Root open={open()} onOpenChange={setOpen}>
          <Content onCloseAutoFocus={onCloseAutoFocus}><Title>Edit item</Title></Content>
        </Root>
      </>
    ));
    const opener = screen.getByRole("button", { name: "Edit" });
    await user.click(opener);
    const dialog = await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(onCloseAutoFocus).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(opener).not.toHaveFocus();
  });

  it.each([
    ["a selector", "#second"],
    ["a getter", () => document.querySelector<HTMLElement>("#second")],
  ] as const)("focuses initialFocus given as %s", async (_kind, initialFocus) => {
    render(() => (
      <Root defaultOpen>
        <Content initialFocus={initialFocus}>
          <Title>Form</Title>
          <input aria-label="First" />
          <input id="second" aria-label="Second" />
        </Content>
      </Root>
    ));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Second" })).toHaveFocus());
  });

  it("falls back to the surface when initialFocus is disabled", async () => {
    render(() => (
      <Root defaultOpen>
        <Content initialFocus="#locked">
          <Title>Form</Title>
          <input id="locked" aria-label="Locked" disabled />
          <input aria-label="Open" />
        </Content>
      </Root>
    ));
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveFocus());
  });

  it("blocks dismissal and hides the close button when not dismissible", async () => {
    const user = userEvent.setup();
    const onEscapeKeyDown = vi.fn();
    render(() => (
      <Root defaultOpen>
        <Content dismissible={false} onEscapeKeyDown={onEscapeKeyDown}>
          <Title>Working</Title>
          <Close>Done</Close>
        </Content>
      </Root>
    ));
    const dialog = await screen.findByRole("dialog", { name: "Working" });
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    await user.keyboard("{Escape}");
    expect(onEscapeKeyDown).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(document.body);
    expect(dialog).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it("controls the close button independently of dismissal", async () => {
    render(() => (
      <>
        <Root defaultOpen modal={false}>
          <Content dismissible={false} hideCloseButton={false} data-testid="shown">
            <Title>Shown</Title>
          </Content>
        </Root>
        <Root defaultOpen modal={false}>
          <Content hideCloseButton data-testid="hidden">
            <Title>Hidden</Title>
          </Content>
        </Root>
      </>
    ));
    const shown = await screen.findByTestId("shown");
    expect(shown.querySelector('button[aria-label="Close"]')).toHaveClass(
      "max-md:min-h-11",
      "max-md:min-w-11",
      "max-md:right-2",
    );
    const hidden = await screen.findByTestId("hidden");
    expect(hidden.querySelector('button[aria-label="Close"]')).toBeNull();
  });

  it("names the close part from its text and defaults to Close", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(() => (
      <Root defaultOpen>
        <Content hideCloseButton>
          <Title>Named</Title>
          <Close />
          <Close onClick={onClick}>Done</Close>
        </Content>
      </Root>
    ));
    expect(await screen.findByRole("button", { name: "Close" })).toHaveAttribute("type", "button");
    const done = screen.getByRole("button", { name: "Done" });
    expect(done).not.toHaveAttribute("aria-label");
    await user.click(done);
    expect(onClick).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("falls back to Close for icon-only close parts and preserves explicit or visible names", async () => {
    render(() => (
      <Root defaultOpen>
        <Content hideCloseButton>
          <Title>Icon close</Title>
          <span id="custom-close-label">Labelled close</span>
          <Close>
            <IconX />
          </Close>
          <Close aria-label="Dismiss panel">
            <IconX />
          </Close>
          <Close aria-labelledby="custom-close-label">
            <IconX />
          </Close>
          <Close>
            <IconX />
            <span>Done</span>
          </Close>
          <Close>
            <IconX />
            <span class="sr-only">Exit</span>
          </Close>
          <Close>
            <img src="close.png" alt="Shut" />
          </Close>
        </Content>
      </Root>
    ));
    const fallback = await screen.findByRole("button", { name: "Close" });
    expect(fallback).toHaveAttribute("aria-label", "Close");

    const custom = screen.getByRole("button", { name: "Dismiss panel" });
    expect(custom).toHaveAttribute("aria-label", "Dismiss panel");

    const labelledBy = screen.getByRole("button", { name: "Labelled close" });
    expect(labelledBy).not.toHaveAttribute("aria-label");

    const withText = screen.getByRole("button", { name: "Done" });
    expect(withText).not.toHaveAttribute("aria-label");

    const srOnly = screen.getByRole("button", { name: "Exit" });
    expect(srOnly).not.toHaveAttribute("aria-label");

    const withImg = screen.getByRole("button", { name: "Shut" });
    expect(withImg).not.toHaveAttribute("aria-label");
  });

  it("forwards DOM attributes and the title element", async () => {
    render(() => (
      <Root defaultOpen>
        <Content data-testid="surface" lang="en">
          <Title as="h3" data-testid="heading">Custom</Title>
        </Content>
      </Root>
    ));
    expect(await screen.findByTestId("surface")).toHaveAttribute("lang", "en");
    expect(screen.getByTestId("heading").tagName).toBe("H3");
    expect(await axe(document.body)).toHaveNoViolations();
  });
});

describe("DialogDescription", () => {
  it("forwards DOM attributes and the element type", async () => {
    render(() => (
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>Details</DialogTitle>
          <DialogDescription as="div" data-testid="description">More</DialogDescription>
        </DialogContent>
      </Dialog>
    ));
    expect((await screen.findByTestId("description")).tagName).toBe("DIV");
  });
});

const LETTERS = [
  { value: "a", label: "Alpha" },
  { value: "b", label: "Beta" },
];

describe("Select hardening", () => {
  it("stays open without onChange when options are rebuilt", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [options, setOptions] = createSignal(LETTERS);
    render(() => <Select label="Letter" value="a" options={options()} onChange={onChange} />);
    await user.click(screen.getByRole("combobox", { name: "Letter" }));
    await screen.findByRole("listbox");
    setOptions([...LETTERS.map((option) => ({ ...option })), { value: "c", label: "Gamma" }]);
    expect(await screen.findByRole("option", { name: "Gamma" })).toBeInTheDocument();
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();

    setOptions([...LETTERS.map((option) => ({ ...option })), { value: "d", label: "Delta" }]);
    expect(await screen.findByRole("option", { name: "Delta" })).toBeInTheDocument();
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("accepts a synchronous selection in the same tick right after rebuilding options", () => {
    const providerModels: Record<string, { value: string; label: string }[]> = {
      anthropic: [
        { value: "claude-sonnet", label: "Claude Sonnet" },
        { value: "claude-opus", label: "Claude Opus" },
      ],
      openai: [
        { value: "gpt-4.1", label: "GPT-4.1" },
        { value: "gpt-4.1-mini", label: "GPT-4.1 Mini" },
      ],
    };
    const [provider, setProvider] = createSignal("anthropic");
    const [modelOptions, setModelOptions] = createSignal(providerModels.anthropic!);
    const [model, setModel] = createSignal("claude-sonnet");
    const onModelChange = vi.fn((next: string) => setModel(next));

    render(() => (
      <>
        <div data-testid="provider">
          <Select
            aria-label="Provider"
            value={provider()}
            options={[
              { value: "anthropic", label: "Anthropic" },
              { value: "openai", label: "OpenAI" },
            ]}
            onChange={(next) => {
              setProvider(next);
              setModelOptions(providerModels[next]!);
            }}
          />
        </div>
        <div data-testid="model">
          <Select
            aria-label="Model"
            value={model()}
            options={modelOptions()}
            onChange={onModelChange}
          />
        </div>
      </>
    ));

    // Synchronously switch provider (rebuilding model options) and pick a model in the same tick.
    chooseSelectValue(window, '[data-testid="provider"]', "openai");
    chooseSelectValue(window, '[data-testid="model"]', "gpt-4.1-mini");

    expect(onModelChange).toHaveBeenCalledTimes(1);
    expect(onModelChange).toHaveBeenCalledWith("gpt-4.1-mini");
    expect(model()).toBe("gpt-4.1-mini");
  });

  it("accepts synchronously re-picking the selected option in the same tick after rebuilding options", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [options, setOptions] = createSignal(LETTERS);
    render(() => (
      <Select
        label="Letter"
        value="a"
        options={options()}
        onChange={onChange}
        allowDuplicateSelectionEvents
      />
    ));
    await user.click(screen.getByRole("combobox", { name: "Letter" }));
    await screen.findByRole("listbox");

    // Rebuild options (must stay open and not emit onChange), then re-pick in the same tick.
    setOptions([...LETTERS.map((option) => ({ ...option })), { value: "c", label: "Gamma" }]);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();

    const alpha = screen.getByRole("option", { name: "Alpha" });
    fireEvent.pointerDown(alpha);
    fireEvent.pointerUp(alpha);
    fireEvent.click(alpha);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("a");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("stays open without onChange when options are rebuilt after a value change", async () => {
    const user = userEvent.setup();
    const [value, setValue] = createSignal("a");
    const [options, setOptions] = createSignal(LETTERS);
    const onChange = vi.fn((next: string) => setValue(next));
    render(() => (
      <Select label="Letter" value={value()} options={options()} onChange={onChange} />
    ));

    const trigger = screen.getByRole("combobox", { name: "Letter" });
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Beta" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith("b");
    onChange.mockClear();

    await user.click(trigger);
    await screen.findByRole("listbox");

    setOptions(LETTERS.map((option) => ({ ...option })));
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole("option", { name: "Beta" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onChange).not.toHaveBeenCalled();
  });

  it("stays open without onChange on options rebuild after value change with allowDuplicateSelectionEvents", async () => {
    const user = userEvent.setup();
    const [value, setValue] = createSignal("a");
    const [options, setOptions] = createSignal(LETTERS);
    const onChange = vi.fn((next: string) => setValue(next));
    render(() => (
      <Select
        label="Letter"
        value={value()}
        options={options()}
        onChange={onChange}
        allowDuplicateSelectionEvents
      />
    ));

    const trigger = screen.getByRole("combobox", { name: "Letter" });
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Beta" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith("b");
    onChange.mockClear();

    await user.click(trigger);
    await screen.findByRole("listbox");

    setOptions(LETTERS.map((option) => ({ ...option })));
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole("option", { name: "Beta" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("b");
  });

  it("still closes when picking a new option synchronously rebuilds options", async () => {
    const user = userEvent.setup();
    const [value, setValue] = createSignal("a");
    const [options, setOptions] = createSignal(LETTERS);
    render(() => (
      <Select
        label="Letter"
        value={value()}
        options={options()}
        onChange={(next) => {
          setValue(next);
          setOptions(LETTERS.map((option) => ({ ...option })));
        }}
      />
    ));
    await user.click(screen.getByRole("combobox", { name: "Letter" }));
    await user.click(await screen.findByRole("option", { name: "Beta" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(value()).toBe("b");
  });

  it.each([
    [undefined, 0],
    [true, 1],
  ] as const)("closes on re-pick with allowDuplicateSelectionEvents=%s", async (allow, calls) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(() => (
      <Select
        label="Letter"
        value="a"
        options={LETTERS}
        onChange={onChange}
        allowDuplicateSelectionEvents={allow}
      />
    ));
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Alpha" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onChange).toHaveBeenCalledTimes(calls);
  });

  it("closes on Enter over the selected option without onChange", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(() => <Select label="Letter" defaultValue="a" options={LETTERS} onChange={onChange} />);
    screen.getByRole("combobox").focus();
    await user.keyboard("{ArrowDown}");
    await screen.findByRole("listbox");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onChange).not.toHaveBeenCalled();
  });

  it("supports defaultOpen and controlled open", async () => {
    const user = userEvent.setup();
    const first = render(() => <Select label="Letter" options={LETTERS} defaultOpen />);
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
    first.unmount();

    const onOpenChange = vi.fn();
    render(() => (
      <Select label="Letter" options={LETTERS} open={false} onOpenChange={onOpenChange} />
    ));
    await user.click(screen.getByRole("combobox"));
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("forwards attributes, ref and the current value to the trigger", async () => {
    const user = userEvent.setup();
    let element: HTMLButtonElement | undefined;
    render(() => (
      <>
        <p id="hint">Pick one</p>
        <Select
          id="letter"
          title="Letter"
          data-testid="letter-trigger"
          aria-label="Letter"
          aria-describedby="hint"
          aria-disabled="true"
          ref={(el) => (element = el)}
          options={LETTERS}
          defaultValue="a"
        />
      </>
    ));
    const trigger = screen.getByTestId("letter-trigger");
    expect(trigger).toBe(element);
    expect(trigger).toBe(screen.getByRole("combobox", { name: "Letter" }));
    expect(trigger).toHaveAttribute("id", "letter");
    expect(trigger).toHaveAttribute("title", "Letter");
    expect(trigger).toHaveAttribute("aria-disabled", "true");
    expect(trigger).toHaveAccessibleDescription(/Pick one/);
    expect(trigger).toHaveAttribute("data-value", "a");
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Beta" }));
    expect(trigger).toHaveAttribute("data-value", "b");
  });

  it("omits data-value when unselected and preserves explicit empty string values", () => {
    render(() => (
      <>
        <Select aria-label="Unselected" options={LETTERS} />
        <Select
          aria-label="Empty value"
          options={[{ value: "", label: "All" }, ...LETTERS]}
          value=""
        />
      </>
    ));
    expect(screen.getByRole("combobox", { name: "Unselected" })).not.toHaveAttribute("data-value");
    expect(screen.getByRole("combobox", { name: "Empty value" })).toHaveAttribute("data-value", "");
  });

  it("keeps hidden select events inside the component and still submits", async () => {
    const user = userEvent.setup();
    const onFormEvent = vi.fn();
    const { container } = render(() => (
      <form>
        <Select label="Letter" name="letter" options={LETTERS} defaultValue="a" />
      </form>
    ));
    const form = container.querySelector("form")!;
    form.addEventListener("input", onFormEvent);
    form.addEventListener("change", onFormEvent);
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Beta" }));
    await waitFor(() => expect(new FormData(form).get("letter")).toBe("b"));
    const native = form.querySelector("select")!;
    native.dispatchEvent(new Event("input", { bubbles: true }));
    native.dispatchEvent(new Event("change", { bubbles: true }));
    expect(onFormEvent).not.toHaveBeenCalled();
  });

  it("renders a fallback for unknown values and the placeholder while loading", () => {
    render(() => (
      <>
        <Select aria-label="Default" options={LETTERS} value="z" placeholder="Choose" />
        <Select
          aria-label="Custom"
          options={LETTERS}
          value="z"
          formatUnknownValue={(value) => `Missing: ${value}`}
        />
        <Select aria-label="Loading" options={[]} value="z" placeholder="Loading letters" />
        <Select aria-label="Empty" options={[]} value="z" />
      </>
    ));
    expect(screen.getByText("Missing: z")).toHaveClass("truncate", "text-muted-foreground");
    expect(screen.getByText("Loading letters")).toBeInTheDocument();
    expect(screen.getAllByText("z (unavailable)")).toHaveLength(2);
  });

  it("does not open inside a disabled fieldset except in its first legend", async () => {
    render(() => (
      <fieldset disabled>
        <legend><Select aria-label="Exempt" options={LETTERS} /></legend>
        <Select aria-label="Blocked" options={LETTERS} />
      </fieldset>
    ));
    const [exempt, blocked] = screen.getAllByRole("combobox");
    fireEvent.keyDown(blocked!, { key: "ArrowDown" });
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.keyDown(exempt!, { key: "ArrowDown" });
    expect(await screen.findByRole("listbox")).toBeInTheDocument();
  });

  it("blocks selection when an ancestor fieldset becomes disabled while the listbox is open", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [fieldsetDisabled, setFieldsetDisabled] = createSignal(false);
    render(() => (
      <fieldset disabled={fieldsetDisabled()}>
        <Select label="Letter" defaultValue="a" options={LETTERS} onChange={onChange} />
      </fieldset>
    ));
    const trigger = screen.getByRole("combobox", { name: "Letter" });
    await user.click(trigger);
    await screen.findByRole("listbox");

    setFieldsetDisabled(true);
    await user.click(screen.getByRole("option", { name: "Beta" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger).toHaveAttribute("data-value", "a");
  });

  it("blocks keyboard value changes and defaultOpen inside a disabled fieldset", () => {
    const onChange = vi.fn();
    render(() => (
      <fieldset disabled>
        <Select label="Letter" defaultValue="a" defaultOpen options={LETTERS} onChange={onChange} />
      </fieldset>
    ));
    expect(screen.queryByRole("listbox")).toBeNull();
    const trigger = screen.getByRole("combobox", { name: "Letter" });
    fireEvent.keyDown(trigger, { key: "ArrowRight" });
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger).toHaveAttribute("data-value", "a");
  });

  it("resets an uncontrolled select on form.reset() while inside a disabled fieldset", async () => {
    const user = userEvent.setup();
    const [saving, setSaving] = createSignal(false);
    const { container } = render(() => (
      <form>
        <fieldset disabled={saving()}>
          <Select name="choice" label="Choice" defaultValue="a" options={LETTERS} />
        </fieldset>
      </form>
    ));
    const form = container.querySelector("form")!;
    const trigger = screen.getByRole("combobox", { name: "Choice" });

    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Beta" }));
    expect(trigger).toHaveTextContent("Beta");
    expect(trigger).toHaveAttribute("data-value", "b");

    setSaving(true);
    form.reset();

    expect(trigger).toHaveTextContent("Alpha");
    expect(trigger).toHaveAttribute("data-value", "a");

    // Still blocks user interaction immediately after form.reset() while disabled.
    fireEvent.keyDown(trigger, { key: "ArrowRight" });
    expect(trigger).toHaveAttribute("data-value", "a");

    setSaving(false);
    expect(new FormData(form).get("choice")).toBe("a");
  });

  it("resets a disabled select when microtasks drain between capture and bubble reset listeners", async () => {
    const user = userEvent.setup();
    const [saving, setSaving] = createSignal(false);
    const { container } = render(() => (
      <form>
        <fieldset disabled={saving()}>
          <Select name="choice" label="Choice" defaultValue="a" options={LETTERS} />
        </fieldset>
        <button type="reset">Reset</button>
      </form>
    ));
    const form = container.querySelector("form")!;
    const trigger = screen.getByRole("combobox", { name: "Choice" });

    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Beta" }));
    expect(trigger).toHaveTextContent("Beta");
    expect(trigger).toHaveAttribute("data-value", "b");

    setSaving(true);

    const pendingMicrotasks: VoidFunction[] = [];
    const originalQueueMicrotask = globalThis.queueMicrotask;
    const flushQueuedMicrotasks = (): void => {
      while (pendingMicrotasks.length > 0) {
        pendingMicrotasks.shift()!();
      }
    };
    // Simulate the browser HTML microtask checkpoint that runs after capture-phase
    // reset listeners return and before bubble-phase reset listeners execute.
    form.addEventListener("reset", flushQueuedMicrotasks, { capture: true });
    globalThis.queueMicrotask = (callback: VoidFunction) => {
      pendingMicrotasks.push(callback);
    };
    try {
      await user.click(screen.getByRole("button", { name: "Reset" }));
    } finally {
      globalThis.queueMicrotask = originalQueueMicrotask;
      form.removeEventListener("reset", flushQueuedMicrotasks, true);
      while (pendingMicrotasks.length > 0) {
        originalQueueMicrotask(pendingMicrotasks.shift()!);
      }
    }

    expect(trigger).toHaveTextContent("Alpha");
    expect(trigger).toHaveAttribute("data-value", "a");

    setSaving(false);
    expect(new FormData(form).get("choice")).toBe("a");
  });

  it("clears the reset guard via macrotask fallback if stopImmediatePropagation blocks onResetEnd", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [saving, setSaving] = createSignal(false);
    const { container } = render(() => (
      <form>
        <fieldset disabled={saving()}>
          <Select
            name="choice"
            label="Choice"
            defaultValue="a"
            options={LETTERS}
            onChange={onChange}
          />
        </fieldset>
      </form>
    ));
    const form = container.querySelector("form")!;
    const trigger = screen.getByRole("combobox", { name: "Choice" });

    await user.click(trigger);
    await screen.findByRole("listbox");

    setSaving(true);
    const blockBubble = (event: Event): void => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    form.addEventListener("reset", blockBubble, { capture: true });
    try {
      form.dispatchEvent(new Event("reset", { cancelable: true }));
    } finally {
      form.removeEventListener("reset", blockBubble, true);
    }

    // Wait for the macrotask fallback timer to clear resettingForm.
    await new Promise((resolve) => setTimeout(resolve, 0));

    await user.click(screen.getByRole("option", { name: "Beta" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(trigger).toHaveAttribute("data-value", "a");
  });

  it("never mounts a listbox or steals focus for defaultOpen when disabled or in a disabled fieldset", async () => {
    const before = document.createElement("button");
    before.type = "button";
    before.textContent = "Before";
    document.body.appendChild(before);

    const addedListboxes: Element[] = [];
    const collectListboxes = (records: MutationRecord[]): void => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches('[role="listbox"]')) addedListboxes.push(node);
          addedListboxes.push(...node.querySelectorAll('[role="listbox"]'));
        }
      }
    };

    const observer = new MutationObserver(collectListboxes);
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      before.focus();
      expect(before).toHaveFocus();

      const first = render(() => (
        <fieldset disabled>
          <Select label="Blocked" defaultOpen options={LETTERS} />
        </fieldset>
      ));
      collectListboxes(observer.takeRecords());
      await Promise.resolve();
      expect(addedListboxes).toHaveLength(0);
      expect(before).toHaveFocus();
      first.unmount();

      before.focus();
      expect(before).toHaveFocus();

      const second = render(() => (
        <Select label="Disabled" disabled defaultOpen options={LETTERS} />
      ));
      collectListboxes(observer.takeRecords());
      await Promise.resolve();
      expect(addedListboxes).toHaveLength(0);
      expect(before).toHaveFocus();
      second.unmount();
    } finally {
      observer.disconnect();
      before.remove();
    }
  });

  it("applies sizes, the pill variant, touch targets and the popup clamp", async () => {
    const user = userEvent.setup();
    render(() => (
      <main>
        <Select aria-label="Medium" options={LETTERS} class="w-40" />
        <Select aria-label="Tiny" options={LETTERS} size="xs" touchTarget="compact" />
        <Select aria-label="Pill" options={LETTERS} variant="pill" />
      </main>
    ));
    const medium = screen.getByRole("combobox", { name: "Medium" });
    expect(medium).toHaveClass("h-9", "px-3", "text-sm", "max-md:min-h-11");
    expect(medium.parentElement).toHaveClass("relative", "min-w-0", "w-40");
    const tiny = screen.getByRole("combobox", { name: "Tiny" });
    expect(tiny).toHaveClass("h-7", "px-1.5", "text-[11px]");
    expect(tiny).not.toHaveClass("max-md:min-h-11");
    const pill = screen.getByRole("combobox", { name: "Pill" });
    expect(pill).toHaveClass("h-8", "rounded-full", "bg-muted");
    expect(pill).not.toHaveClass("rounded-md");
    await user.click(medium);
    expect(await screen.findByRole("option", { name: "Alpha" })).toHaveClass("max-md:min-h-11");
    expect(screen.getByRole("listbox").parentElement).toHaveClass("max-w-[calc(100vw-1rem)]");
    expect(await axe(document.body)).toHaveNoViolations();
  });
});

describe("touch target call sites", () => {
  it("keeps inline LanguagePicker free of mobile touch-target minimums", () => {
    const { container } = render(() => <LanguagePicker mode="inline" />);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    const withMobileMin = Array.from(container.querySelectorAll("*")).filter((el) =>
      el.classList.contains("max-md:min-h-11"),
    );
    expect(withMobileMin).toHaveLength(0);
  });

  it("keeps the ChatComposer attach button compact in the composer row", () => {
    render(() => <ChatComposer onSend={() => {}} onAttach={() => {}} />);
    const attach = screen.getByRole("button", { name: "Attach files" });
    expect(attach).not.toHaveClass("max-md:min-h-11");
    expect(attach).not.toHaveClass("max-md:min-w-11");
  });
});
