import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@solidjs/testing-library";
import { axe } from "vitest-axe";
import { describe, expect, it } from "vitest";
import { ScrollArea, ScrollBar } from "../../src/ui/primitives/scroll-area.js";

describe("ScrollArea", () => {
  it("defaults to vertical orientation with pelen-scrollbar and data-slot", () => {
    const { unmount } = render(() => (
      <ScrollArea data-testid="vertical-area">
        <div>Scrollable content</div>
      </ScrollArea>
    ));

    const area = screen.getByTestId("vertical-area");
    expect(area).toHaveAttribute("data-slot", "scroll-area");
    expect(area).toHaveClass("relative", "overflow-y-auto", "overflow-x-hidden", "pelen-scrollbar");
    expect(screen.getByText("Scrollable content")).toBeInTheDocument();
    unmount();
  });

  it("supports horizontal and both orientations", () => {
    const { unmount } = render(() => (
      <div>
        <ScrollArea orientation="horizontal" data-testid="horizontal-area">
          <span>Wide content</span>
        </ScrollArea>
        <ScrollArea orientation="both" data-testid="both-area">
          <span>Matrix content</span>
        </ScrollArea>
      </div>
    ));

    const horizontal = screen.getByTestId("horizontal-area");
    expect(horizontal).toHaveAttribute("data-slot", "scroll-area");
    expect(horizontal).toHaveClass("overflow-x-auto", "overflow-y-hidden", "pelen-scrollbar");

    const both = screen.getByTestId("both-area");
    expect(both).toHaveAttribute("data-slot", "scroll-area");
    expect(both).toHaveClass("overflow-auto", "pelen-scrollbar");
    unmount();
  });

  it("forwards HTML div attributes, merges custom class, and renders children", () => {
    const { unmount } = render(() => (
      <ScrollArea
        id="log-viewer"
        role="region"
        aria-label="Log output"
        tabIndex={0}
        data-testid="custom-area"
        class="max-h-64 rounded-md"
      >
        <p>First line</p>
        <p>Second line</p>
      </ScrollArea>
    ));

    const area = screen.getByRole("region", { name: "Log output" });
    expect(area).toBe(screen.getByTestId("custom-area"));
    expect(area).toHaveAttribute("id", "log-viewer");
    expect(area).toHaveAttribute("tabindex", "0");
    expect(area).toHaveClass("max-h-64", "rounded-md", "pelen-scrollbar");
    expect(screen.getByText("First line")).toBeInTheDocument();
    expect(screen.getByText("Second line")).toBeInTheDocument();
    unmount();
  });

  it("renders ScrollBar as a decorative span with default vertical and optional horizontal orientation", () => {
    const { container, unmount } = render(() => (
      <div>
        <ScrollBar />
        <ScrollBar orientation="horizontal" class="h-2 bg-border" />
      </div>
    ));

    const bars = container.querySelectorAll('span[data-slot="scroll-bar"]');
    expect(bars).toHaveLength(2);

    const verticalBar = bars[0];
    expect(verticalBar).toHaveAttribute("aria-hidden", "true");
    expect(verticalBar).toHaveAttribute("data-orientation", "vertical");

    const horizontalBar = bars[1];
    expect(horizontalBar).toHaveAttribute("aria-hidden", "true");
    expect(horizontalBar).toHaveAttribute("data-orientation", "horizontal");
    expect(horizontalBar).toHaveClass("h-2", "bg-border");
    unmount();
  });

  it("defines .pelen-scrollbar with thin scrollbar-width and direct semantic token variables in tailwind.css", () => {
    const cssPath = resolve(process.cwd(), "src/ui/tailwind.css");
    const css = readFileSync(cssPath, "utf8");
    const scrollbarRules = css.match(/\.pelen-scrollbar[^{]*\{[^}]*\}/g) ?? [];
    const scrollbarCss = scrollbarRules.join("\n");

    expect(scrollbarRules.length).toBeGreaterThan(0);
    expect(scrollbarCss).toMatch(/scrollbar-width\s*:\s*thin/);
    expect(scrollbarCss).toContain("var(--border)");
    expect(scrollbarCss).toContain("var(--muted-foreground)");
    expect(scrollbarCss).not.toContain("var(--color-border)");
    expect(scrollbarCss).not.toContain("var(--color-muted-foreground)");
  });

  it("passes axe accessibility checks", async () => {
    const { container, unmount } = render(() => (
      <ScrollArea role="region" aria-label="Scrollable panel" tabIndex={0}>
        <p>Accessible content inside scroll area</p>
        <ScrollBar orientation="vertical" />
      </ScrollArea>
    ));

    expect(await axe(container)).toHaveNoViolations();
    unmount();
  });
});
