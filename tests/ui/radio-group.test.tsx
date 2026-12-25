import { render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import {
  RadioGroup,
  RadioGroupItem,
  RadioInput,
} from "../../src/ui/primitives/radio-group.js";

describe("RadioGroup", () => {
  it("renders accessible radiogroup with visible label, description, name, id, data-testid, aria-describedby, and aria-label fallback", () => {
    const { unmount } = render(() => (
      <div>
        <span id="routing-extra-help">Applies to new chat turns</span>
        <RadioGroup
          id="routing-mode"
          name="routing"
          data-testid="routing-group"
          label="Routing mode"
          description="Choose how requests are routed across models"
          aria-describedby="routing-extra-help"
          defaultValue="auto"
        >
          <RadioGroupItem value="auto" label="Auto" />
          <RadioGroupItem value="strict" label="Strict" />
        </RadioGroup>

        <RadioGroup
          aria-label="Fallback priority"
          name="priority"
          defaultValue="balanced"
        >
          <RadioGroupItem value="fast" label="Fast" />
          <RadioGroupItem value="balanced" label="Balanced" />
        </RadioGroup>
      </div>
    ));

    const labeledGroup = screen.getByRole("radiogroup", { name: "Routing mode" });
    expect(labeledGroup).toBeInTheDocument();
    expect(labeledGroup).toHaveAttribute("id", "routing-mode");
    expect(screen.getByTestId("routing-group")).toBe(labeledGroup);
    expect(screen.getByText("Routing mode")).toBeInTheDocument();
    expect(screen.getByText("Choose how requests are routed across models")).toBeInTheDocument();
    expect(labeledGroup.getAttribute("aria-describedby") ?? "").toContain("routing-extra-help");

    const autoRadio = screen.getByRole("radio", { name: "Auto" });
    const strictRadio = screen.getByRole("radio", { name: "Strict" });
    expect(autoRadio).toHaveAttribute("name", "routing");
    expect(strictRadio).toHaveAttribute("name", "routing");
    expect(autoRadio).toBeChecked();
    expect(strictRadio).not.toBeChecked();

    const ariaLabeledGroup = screen.getByRole("radiogroup", { name: "Fallback priority" });
    expect(ariaLabeledGroup).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Balanced" })).toBeChecked();
    unmount();
  });

  it("supports controlled value and onChange on click and keyboard arrow keys", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const [value, setValue] = createSignal("anthropic");

    const { unmount } = render(() => (
      <RadioGroup
        label="Provider"
        value={value()}
        onChange={(next) => {
          onChange(next);
          setValue(next);
        }}
      >
        <RadioGroupItem value="anthropic" label="Anthropic" />
        <RadioGroupItem value="openai" label="OpenAI" />
        <RadioGroupItem value="google" label="Google" />
      </RadioGroup>
    ));

    const anthropic = screen.getByRole("radio", { name: "Anthropic" });
    const openai = screen.getByRole("radio", { name: "OpenAI" });
    const google = screen.getByRole("radio", { name: "Google" });

    expect(anthropic).toBeChecked();

    await user.click(openai);
    expect(onChange).toHaveBeenCalledWith("openai");
    expect(openai).toBeChecked();
    expect(anthropic).not.toBeChecked();

    openai.focus();
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(google).toBeChecked());
    expect(onChange).toHaveBeenCalledWith("google");

    setValue("anthropic");
    await waitFor(() => expect(anthropic).toBeChecked());
    unmount();
  });

  it("supports uncontrolled defaultValue and updates on click and keyboard arrow keys", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { unmount } = render(() => (
      <RadioGroup
        label="Density"
        defaultValue="compact"
        onChange={onChange}
      >
        <RadioGroupItem value="compact" label="Compact" />
        <RadioGroupItem value="comfortable" label="Comfortable" />
      </RadioGroup>
    ));

    const compact = screen.getByRole("radio", { name: "Compact" });
    const comfortable = screen.getByRole("radio", { name: "Comfortable" });

    expect(compact).toBeChecked();
    await user.click(comfortable);
    expect(onChange).toHaveBeenCalledWith("comfortable");
    expect(comfortable).toBeChecked();

    comfortable.focus();
    await user.keyboard("{ArrowUp}");
    await waitFor(() => expect(compact).toBeChecked());
    expect(onChange).toHaveBeenCalledWith("compact");
    unmount();
  });

  it("supports vertical default orientation and horizontal orientation", () => {
    const { unmount } = render(() => (
      <div>
        <RadioGroup label="Vertical group" data-testid="vertical-group" defaultValue="a">
          <RadioGroupItem value="a" label="A" />
          <RadioGroupItem value="b" label="B" />
        </RadioGroup>
        <RadioGroup
          label="Horizontal group"
          data-testid="horizontal-group"
          orientation="horizontal"
          defaultValue="x"
        >
          <RadioGroupItem value="x" label="X" />
          <RadioGroupItem value="y" label="Y" />
        </RadioGroup>
      </div>
    ));

    const vertical = screen.getByTestId("vertical-group");
    const horizontal = screen.getByTestId("horizontal-group");

    expect(vertical).toHaveAttribute("aria-orientation", "vertical");
    expect(horizontal).toHaveAttribute("aria-orientation", "horizontal");

    const hasHorizontalLayout =
      horizontal.className.includes("flex-row") ||
      Array.from(horizontal.querySelectorAll("*")).some((el) =>
        el.className?.toString().includes("flex-row"),
      );
    expect(hasHorizontalLayout).toBe(true);
    unmount();
  });

  it("respects group-level disabled and item-level disabled", async () => {
    const user = userEvent.setup();
    const onGroupChange = vi.fn();
    const onItemChange = vi.fn();

    const { unmount } = render(() => (
      <div>
        <RadioGroup
          label="Disabled group"
          disabled
          defaultValue="one"
          onChange={onGroupChange}
        >
          <RadioGroupItem value="one" label="One" />
          <RadioGroupItem value="two" label="Two" />
        </RadioGroup>
        <RadioGroup
          label="Partial disabled group"
          defaultValue="enabled"
          onChange={onItemChange}
        >
          <RadioGroupItem value="enabled" label="Enabled item" />
          <RadioGroupItem value="blocked" label="Blocked item" disabled />
        </RadioGroup>
      </div>
    ));

    const two = screen.getByRole("radio", { name: "Two" });
    expect(two).toBeDisabled();
    await user.click(two);
    expect(onGroupChange).not.toHaveBeenCalled();

    const blocked = screen.getByRole("radio", { name: "Blocked item" });
    const enabled = screen.getByRole("radio", { name: "Enabled item" });
    expect(blocked).toBeDisabled();
    await user.click(blocked);
    expect(onItemChange).not.toHaveBeenCalled();
    expect(enabled).toBeChecked();
    expect(blocked).not.toBeChecked();
    unmount();
  });

  it("renders item description when provided", () => {
    const { unmount } = render(() => (
      <RadioGroup label="Billing plan" defaultValue="free">
        <RadioGroupItem
          value="free"
          label="Free"
          description="Includes 100 requests per day"
          id="plan-free"
          data-testid="plan-free-item"
        />
        <RadioGroupItem
          value="pro"
          label="Pro"
          description="Unlimited requests with priority routing"
        />
      </RadioGroup>
    ));

    expect(screen.getByText("Includes 100 requests per day")).toBeInTheDocument();
    expect(screen.getByText("Unlimited requests with priority routing")).toBeInTheDocument();
    expect(screen.getByTestId("plan-free-item")).toBeInTheDocument();
    unmount();
  });

  it("passes axe accessibility checks with visible label and with aria-label", async () => {
    const withLabel = render(() => (
      <RadioGroup
        label="Theme mode"
        description="Select a preferred color mode"
        defaultValue="system"
      >
        <RadioGroupItem value="system" label="System" description="Match OS setting" />
        <RadioGroupItem value="dark" label="Dark" />
      </RadioGroup>
    ));
    expect(await axe(withLabel.container)).toHaveNoViolations();
    withLabel.unmount();

    const withAriaLabel = render(() => (
      <RadioGroup aria-label="Sort order" orientation="horizontal" defaultValue="asc">
        <RadioGroupItem value="asc" label="Ascending" />
        <RadioGroupItem value="desc" label="Descending" />
      </RadioGroup>
    ));
    expect(await axe(withAriaLabel.container)).toHaveNoViolations();
    withAriaLabel.unmount();
  });
});

describe("RadioInput", () => {
  it("renders native radio input forwarding attributes, invalid state, and semantic focus/accent classes", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { unmount } = render(() => (
      <div>
        <RadioInput
          name="row-choice"
          value="alpha"
          aria-label="Select Alpha"
          data-testid="radio-alpha"
          checked={false}
          onChange={onChange}
        />
        <RadioInput
          name="row-choice"
          value="beta"
          aria-label="Select Beta"
          data-testid="radio-beta"
          invalid
          disabled
        />
      </div>
    ));

    const alpha = screen.getByTestId("radio-alpha");
    expect(alpha.tagName).toBe("INPUT");
    expect(alpha).toHaveAttribute("type", "radio");
    expect(alpha).toHaveAttribute("name", "row-choice");
    expect(alpha).toHaveAttribute("value", "alpha");
    expect(alpha).toHaveAttribute("aria-label", "Select Alpha");
    expect(alpha).not.toBeChecked();
    expect(alpha.className).toMatch(/accent-primary|border-primary/);
    expect(alpha.className).toMatch(/focus-visible:ring-ring/);

    await user.click(alpha);
    expect(onChange).toHaveBeenCalledTimes(1);

    const beta = screen.getByTestId("radio-beta");
    expect(beta).toHaveAttribute("aria-invalid", "true");
    expect(beta).toBeDisabled();
    unmount();
  });

  it("passes axe accessibility checks", async () => {
    const { container, unmount } = render(() => (
      <div>
        <RadioInput name="pick" value="1" aria-label="Pick option 1" />
        <RadioInput name="pick" value="2" aria-label="Pick option 2" invalid />
      </div>
    ));
    expect(await axe(container)).toHaveNoViolations();
    unmount();
  });
});
