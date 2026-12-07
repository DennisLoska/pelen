import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { Button, createTheme, Field, IconCheck, Input, Spinner } from "../../src/ui/index.js";
import { getTheme, setTheme } from "../../src/themes/index.js";

describe("UI defaults", () => {
  it("renders icons at 16px by default and merges custom classes", () => {
    const { container } = render(() => <IconCheck class="text-primary" />);
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("width", "16");
    expect(svg).toHaveAttribute("height", "16");
    expect(svg).toHaveClass("shrink-0", "text-primary");
  });

  it("lets createTheme run without a reactive owner and dispose explicitly", () => {
    const theme = createTheme();
    expect(theme.resolved()).toBe(getTheme().resolved);
    setTheme("light");
    expect(theme.preference()).toBe("light");
    theme.dispose();
  });

  it("generates unique field ids and omits describedBy without helper text", () => {
    render(() => (
      <>
        <Field label="First">{(field) => <Input id={field.id} aria-describedby={field.describedBy} />}</Field>
        <Field label="Second">{(field) => <Input id={field.id} aria-describedby={field.describedBy} />}</Field>
      </>
    ));
    const first = screen.getByRole("textbox", { name: "First" });
    const second = screen.getByRole("textbox", { name: "Second" });
    expect(first.id).not.toBe("");
    expect(first.id).not.toBe(second.id);
    expect(first).not.toHaveAttribute("aria-describedby");
    expect(first).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps idle buttons enabled without aria-busy and honors explicit types", () => {
    render(() => <Button type="submit">Send</Button>);
    const button = screen.getByRole("button", { name: "Send" });
    expect(button).toHaveAttribute("type", "submit");
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute("aria-busy");
  });

  it("marks loading buttons busy without leaking spinner text into the name", () => {
    render(() => <Button loading>Save</Button>);
    expect(screen.getByRole("button", { name: "Save" })).toHaveAttribute("aria-busy", "true");
  });

  it("announces a default spinner label", () => {
    render(() => <Spinner />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
  });
});
