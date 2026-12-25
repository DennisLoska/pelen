import { render, screen } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import type { JSX } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import {
  Button,
  buttonVariants,
  Checkbox,
  IconButton,
  Input,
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
});
