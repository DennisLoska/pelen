import { fireEvent, render, screen } from "@solidjs/testing-library";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import { ColorInput } from "../../src/ui/primitives/color-input.js";

describe("ColorInput", () => {
  it("renders a native color input with semantic token styling", () => {
    const { unmount } = render(() => (
      <ColorInput aria-label="Accent color" data-testid="accent-color" />
    ));

    const input = screen.getByTestId("accent-color");
    expect(input.tagName).toBe("INPUT");
    expect(input).toHaveAttribute("type", "color");
    expect(input).toHaveClass(
      "border-input",
      "bg-background",
      "focus-visible:ring-ring",
      "disabled:cursor-not-allowed",
      "disabled:opacity-50",
    );
    unmount();
  });

  it("forwards native input attributes, event handlers, and custom class", () => {
    const onInput = vi.fn();
    const onChange = vi.fn();

    const { unmount } = render(() => (
      <ColorInput
        id="theme-accent"
        name="accent"
        value="#336699"
        aria-label="Theme accent"
        data-testid="theme-accent-input"
        class="h-10 w-14"
        onInput={onInput}
        onChange={onChange}
      />
    ));

    const input = screen.getByTestId("theme-accent-input") as HTMLInputElement;
    expect(input).toHaveAttribute("id", "theme-accent");
    expect(input).toHaveAttribute("name", "accent");
    expect(input).toHaveAttribute("aria-label", "Theme accent");
    expect(input.value).toBe("#336699");
    expect(input).toHaveClass("h-10", "w-14");

    fireEvent.input(input, { target: { value: "#ff0000" } });
    expect(onInput).toHaveBeenCalledTimes(1);

    fireEvent.change(input, { target: { value: "#00ff00" } });
    expect(onChange).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("supports the disabled attribute", () => {
    const { unmount } = render(() => (
      <ColorInput aria-label="Locked color" disabled />
    ));

    const input = screen.getByLabelText("Locked color");
    expect(input).toBeDisabled();
    unmount();
  });

  it("sets aria-invalid when invalid is true and preserves explicit aria-invalid otherwise", () => {
    const { unmount } = render(() => (
      <div>
        <ColorInput aria-label="Invalid color" invalid />
        <ColorInput aria-label="Explicit invalid" aria-invalid="true" />
        <ColorInput aria-label="Valid color" invalid={false} />
        <ColorInput aria-label="Explicit false" invalid={false} aria-invalid="false" />
        <ColorInput aria-label="Default color" />
      </div>
    ));

    expect(screen.getByLabelText("Invalid color")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Explicit invalid")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Valid color")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText("Explicit false")).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByLabelText("Default color")).not.toHaveAttribute("aria-invalid");
    unmount();
  });

  it("passes axe accessibility checks with label for and aria-label", async () => {
    const withLabel = render(() => (
      <div>
        <label for="primary-color">Primary color</label>
        <ColorInput id="primary-color" value="#123456" />
      </div>
    ));
    expect(await axe(withLabel.container)).toHaveNoViolations();
    withLabel.unmount();

    const withAriaLabel = render(() => (
      <ColorInput aria-label="Secondary color" value="#654321" />
    ));
    expect(await axe(withAriaLabel.container)).toHaveNoViolations();
    withAriaLabel.unmount();
  });
});
