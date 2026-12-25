import { fireEvent, render, screen } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../../src/ui/index.js";

describe("Collapsible", () => {
  it("toggles uncontrolled state by default and satisfies axe in closed and open states", async () => {
    const user = userEvent.setup();
    const { container } = render(() => (
      <main>
        <Collapsible>
          <CollapsibleTrigger>Toggle section</CollapsibleTrigger>
          <CollapsibleContent>
            <a href="/docs">Docs</a>
          </CollapsibleContent>
        </Collapsible>
      </main>
    ));

    const trigger = screen.getByRole("button", { name: "Toggle section" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link")).toBeNull();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const link = screen.getByRole("link", { name: "Docs" });
    const controlsId = trigger.getAttribute("aria-controls");
    expect(controlsId).toBeTruthy();
    const controlled = document.getElementById(controlsId ?? "");
    expect(controlled).not.toBeNull();
    expect(controlled).toContainElement(link);
    expect(await axe(container)).toHaveNoViolations();

    await user.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("starts open when defaultOpen is true", () => {
    render(() => (
      <Collapsible defaultOpen>
        <CollapsibleTrigger>Toggle section</CollapsibleTrigger>
        <CollapsibleContent>
          <a href="/docs">Docs</a>
        </CollapsibleContent>
      </Collapsible>
    ));

    const trigger = screen.getByRole("button", { name: "Toggle section" });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Docs" })).toBeInTheDocument();
  });

  it("toggles with Enter and Space keyboard activation", async () => {
    const user = userEvent.setup();
    render(() => (
      <Collapsible>
        <CollapsibleTrigger>Toggle section</CollapsibleTrigger>
        <CollapsibleContent>
          <a href="/docs">Docs</a>
        </CollapsibleContent>
      </Collapsible>
    ));

    const trigger = screen.getByRole("button", { name: "Toggle section" });
    trigger.focus();
    await user.keyboard("{Enter}");

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Docs" })).toBeInTheDocument();

    trigger.focus();
    await user.keyboard(" ");

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("supports controlled open state and calls onOpenChange", async () => {
    const user = userEvent.setup();
    const [open, setOpen] = createSignal(false);
    const onOpenChange = vi.fn((next: boolean) => setOpen(next));

    render(() => (
      <Collapsible open={open()} onOpenChange={onOpenChange}>
        <CollapsibleTrigger>Toggle section</CollapsibleTrigger>
        <CollapsibleContent>
          <a href="/docs">Docs</a>
        </CollapsibleContent>
      </Collapsible>
    ));

    const trigger = screen.getByRole("button", { name: "Toggle section" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link")).toBeNull();

    await user.click(trigger);

    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Docs" })).toBeInTheDocument();

    await user.click(trigger);

    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("disables the trigger and does not fire onOpenChange when disabled", () => {
    const onOpenChange = vi.fn();
    render(() => (
      <Collapsible disabled onOpenChange={onOpenChange}>
        <CollapsibleTrigger>Toggle section</CollapsibleTrigger>
        <CollapsibleContent>
          <a href="/docs">Docs</a>
        </CollapsibleContent>
      </Collapsible>
    ));

    const trigger = screen.getByRole("button", { name: "Toggle section" });
    expect(trigger).toBeDisabled();
    fireEvent.click(trigger);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("keeps content mounted and hidden while closed when forceMount is true and reveals it when opened", async () => {
    const user = userEvent.setup();
    const { container } = render(() => (
      <main>
        <Collapsible forceMount>
          <CollapsibleTrigger>Toggle section</CollapsibleTrigger>
          <CollapsibleContent data-testid="collapsible-content">
            <a href="/docs">Docs</a>
          </CollapsibleContent>
        </Collapsible>
      </main>
    ));

    const trigger = screen.getByRole("button", { name: "Toggle section" });
    const content = screen.getByTestId("collapsible-content");
    const link = screen.getByText("Docs");

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(link).toBeInTheDocument();
    expect(content).toHaveAttribute("data-closed");
    expect(content).toHaveAttribute("hidden");
    expect(content).not.toBeVisible();
    expect(link).not.toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(content).toHaveAttribute("data-expanded");
    expect(content).not.toHaveAttribute("hidden");
    expect(content).toBeVisible();
    expect(screen.getByRole("link", { name: "Docs" })).toBeVisible();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(content).toHaveAttribute("data-closed");
    expect(content).toHaveAttribute("hidden");
    expect(content).not.toBeVisible();
    expect(link).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(await axe(container)).toHaveNoViolations();
  });
});
