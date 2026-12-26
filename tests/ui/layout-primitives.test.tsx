import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { Divider, Grid, HStack, VStack } from "../../src/ui/index.js";

describe("HStack", () => {
  it("renders a horizontal flex row with default classes and forwards attributes", () => {
    render(() => (
      <HStack data-testid="row" aria-label="Toolbar" role="group">
        <span>One</span>
        <span>Two</span>
      </HStack>
    ));
    const el = screen.getByTestId("row");
    expect(el.tagName).toBe("DIV");
    expect(el).toHaveClass("flex", "flex-row", "gap-3", "items-center", "justify-start", "flex-nowrap");
    expect(el).toHaveAttribute("aria-label", "Toolbar");
  });

  it("supports gap, align, justify, wrap, inline, custom class, and semantic tags", () => {
    render(() => (
      <HStack
        as="nav"
        gap="lg"
        align="baseline"
        justify="between"
        wrap
        inline
        class="w-full"
        aria-label="Links"
      >
        <a href="#a">A</a>
        <a href="#b">B</a>
      </HStack>
    ));
    const el = screen.getByRole("navigation", { name: "Links" });
    expect(el.tagName).toBe("NAV");
    expect(el).toHaveClass(
      "inline-flex",
      "flex-row",
      "gap-4",
      "items-baseline",
      "justify-between",
      "flex-wrap",
      "w-full",
    );
  });
});

describe("VStack", () => {
  it("renders a vertical flex column with default stretch alignment", () => {
    render(() => (
      <VStack data-testid="col">
        <span>Top</span>
        <span>Bottom</span>
      </VStack>
    ));
    const el = screen.getByTestId("col");
    expect(el.tagName).toBe("DIV");
    expect(el).toHaveClass("flex", "flex-col", "gap-3", "items-stretch", "justify-start", "flex-nowrap");
  });

  it("supports semantic tags, spacing, and alignment options", () => {
    render(() => (
      <VStack as="section" gap="xl" align="center" justify="evenly" aria-label="Summary">
        <p>Item</p>
      </VStack>
    ));
    const el = screen.getByRole("region", { name: "Summary" });
    expect(el.tagName).toBe("SECTION");
    expect(el).toHaveClass("flex", "flex-col", "gap-6", "items-center", "justify-evenly");
  });
});

describe("Grid", () => {
  it("renders a responsive 1/2/3 column grid by default", () => {
    render(() => (
      <Grid data-testid="grid">
        <div>A</div>
        <div>B</div>
        <div>C</div>
      </Grid>
    ));
    const el = screen.getByTestId("grid");
    expect(el.tagName).toBe("DIV");
    expect(el).toHaveClass("grid", "grid-cols-1", "sm:grid-cols-2", "lg:grid-cols-3", "gap-4");
  });

  it("supports fixed numeric columns and custom responsive maps", () => {
    render(() => (
      <>
        <Grid data-testid="fixed" columns={4} gap="sm" align="start">
          <div>1</div>
        </Grid>
        <Grid data-testid="resp" as="ul" columns={{ base: 1, md: 2, xl: 4 }} gap="xl">
          <li>1</li>
        </Grid>
      </>
    ));
    expect(screen.getByTestId("fixed")).toHaveClass("grid", "grid-cols-4", "gap-2", "items-start");
    const resp = screen.getByTestId("resp");
    expect(resp.tagName).toBe("UL");
    expect(resp).toHaveClass("grid", "grid-cols-1", "md:grid-cols-2", "xl:grid-cols-4", "gap-6");
  });

  it("supports auto-fill fluid columns with minItemWidth and merges style", () => {
    render(() => (
      <Grid data-testid="auto" columns="auto" minItemWidth="14rem" style={{ padding: "8px" }}>
        <div>Item</div>
      </Grid>
    ));
    const el = screen.getByTestId("auto");
    expect(el).toHaveClass("grid", "gap-4");
    expect(el.style.gridTemplateColumns).toBe("repeat(auto-fill, minmax(min(100%, 14rem), 1fr))");
    expect(el.style.padding).toBe("8px");
  });
});

describe("Divider", () => {
  it("renders semantic horizontal/vertical dividers and decorative dividers", async () => {
    const { container } = render(() => (
      <main>
        <VStack gap="md">
          <p>Section A</p>
          <Divider />
          <p>Section B</p>
          <HStack gap="sm">
            <span>Left</span>
            <Divider orientation="vertical" />
            <span>Right</span>
          </HStack>
          <Divider decorative data-testid="decorative" />
        </VStack>
      </main>
    ));

    const separators = screen.getAllByRole("separator");
    expect(separators).toHaveLength(2);
    expect(separators[0]).toHaveAttribute("aria-orientation", "horizontal");
    expect(separators[0]).toHaveClass("h-px", "w-full");
    expect(separators[1]).toHaveAttribute("aria-orientation", "vertical");
    expect(separators[1]).toHaveClass("h-full", "w-px");

    const decorative = screen.getByTestId("decorative");
    expect(decorative).toHaveAttribute("role", "none");
    expect(decorative).not.toHaveAttribute("aria-orientation");

    expect(await axe(container)).toHaveNoViolations();
  });
});
