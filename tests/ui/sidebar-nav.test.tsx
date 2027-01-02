import { render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  Badge,
  IconCode,
  SidebarNav,
  isNavItemActive,
  type NavSection,
} from "../../src/ui/index.js";

function collapsibleNav(): NavSection[] {
  return [
    {
      id: "docs",
      title: "Docs",
      collapsible: true,
      defaultOpen: true,
      items: [{ href: "/docs", label: "Getting started" }],
    },
    {
      id: "components",
      title: "Components",
      collapsible: true,
      defaultOpen: false,
      items: [
        { href: "/components", label: "Browse all" },
        {
          id: "primitives",
          label: "Primitives",
          defaultOpen: false,
          children: [
            { href: "/components/button", label: "Button" },
            { href: "/components/tabs", label: "Tabs" },
          ],
        },
      ],
    },
    {
      id: "api",
      title: "API Reference",
      collapsible: true,
      defaultOpen: false,
      items: [{ href: "/api/ui", label: "UI API" }],
    },
  ];
}

// A closed tooltip leaves timers behind (100 ms to close, then 300 ms of skip delay) that read `window`.
// Let them fire before jsdom is torn down, or the run fails with "window is not defined".
afterAll(() => new Promise((resolve) => setTimeout(resolve, 500)));

describe("SidebarNav", () => {
  it("returns false from isNavItemActive when href is undefined and true when href matches", () => {
    expect(isNavItemActive({ label: "Primitives" }, "/components/button")).toBe(false);
    expect(isNavItemActive({ label: "Primitives", href: undefined }, "/components/button")).toBe(false);
    expect(isNavItemActive({ href: "/components/button", label: "Button" }, "/components/button")).toBe(true);
    expect(isNavItemActive({ href: "/components/button", label: "Button" }, "/components/button/")).toBe(true);
  });

  it("keeps static NavItem[] and non-collapsible NavSection[] rendering backward compatible", async () => {
    const flat = render(() => (
      <SidebarNav
        currentPath="/chat"
        nav={[
          { href: "/", label: "Home", match: "exact" },
          { href: "/chat", label: "Chat", icon: IconCode },
        ]}
      />
    ));
    expect(screen.getByRole("link", { name: "Chat" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Chat" }).querySelector("svg")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(await axe(flat.container)).toHaveNoViolations();
    flat.unmount();

    const sectioned = render(() => (
      <SidebarNav
        currentPath="/docs"
        nav={[
          {
            title: "Workspace",
            items: [
              { href: "/chat", label: "Chat" },
              { href: "/docs", label: "Docs", badge: <Badge>3</Badge> },
            ],
          },
        ]}
      />
    ));
    expect(screen.getByText("Workspace")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Workspace" })).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByRole("link", { name: /Docs/ })).toHaveAttribute("aria-current", "page");
    expect(await axe(sectioned.container)).toHaveNoViolations();
  });

  it("honors defaultOpen on collapsible sections and nested children, unmounting collapsed links", async () => {
    const user = userEvent.setup();
    const { container } = render(() => <SidebarNav currentPath="/" nav={collapsibleNav()} />);

    const docs = screen.getByRole("button", { name: "Docs" });
    const components = screen.getByRole("button", { name: "Components" });
    const api = screen.getByRole("button", { name: "API Reference" });

    expect(docs).toHaveAttribute("aria-expanded", "true");
    expect(components).toHaveAttribute("aria-expanded", "false");
    expect(api).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("link", { name: "Getting started" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Browse all" })).toBeNull();
    expect(screen.queryByRole("link", { name: "UI API" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Primitives" })).toBeNull();

    await user.click(components);

    expect(components).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Browse all" })).toBeInTheDocument();
    const primitives = screen.getByRole("button", { name: "Primitives" });
    expect(primitives).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "Button" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Tabs" })).toBeNull();

    await user.click(primitives);

    expect(primitives).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Button" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Tabs" })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("unmounts every link inside a single collapsed section", () => {
    render(() => (
      <SidebarNav
        currentPath="/"
        nav={[
          {
            id: "components",
            title: "Components",
            collapsible: true,
            defaultOpen: false,
            items: [{ href: "/components", label: "Browse all" }],
          },
        ]}
      />
    ));

    expect(screen.getByRole("button", { name: "Components" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("defaults collapsible sections to expanded when defaultOpen is omitted", () => {
    render(() => (
      <SidebarNav
        currentPath="/"
        nav={[
          {
            id: "docs",
            title: "Docs",
            collapsible: true,
            items: [{ href: "/docs", label: "Overview" }],
          },
        ]}
      />
    ));

    expect(screen.getByRole("button", { name: "Docs" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Overview" })).toBeInTheDocument();
  });

  it("auto-expands active ancestors on initial mount", () => {
    render(() => <SidebarNav currentPath="/components/tabs" nav={collapsibleNav()} />);

    expect(screen.getByRole("button", { name: "Components" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Primitives" })).toHaveAttribute("aria-expanded", "true");
    const tabs = screen.getByRole("link", { name: "Tabs" });
    expect(tabs).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Docs" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "API Reference" })).toHaveAttribute("aria-expanded", "false");
  });

  it("auto-expands active ancestors when currentPath changes while keeping open sections open", async () => {
    const [path, setPath] = createSignal("/");
    render(() => <SidebarNav currentPath={path()} nav={collapsibleNav()} />);

    expect(screen.getByRole("button", { name: "API Reference" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "UI API" })).toBeNull();

    setPath("/api/ui");

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "API Reference" })).toHaveAttribute("aria-expanded", "true");
    });
    expect(screen.getByRole("link", { name: "UI API" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("button", { name: "Docs" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Getting started" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Components" })).toHaveAttribute("aria-expanded", "false");
  });

  it("lets the user manually collapse active submenus and sections without rendering a dot indicator", async () => {
    const user = userEvent.setup();
    render(() => <SidebarNav currentPath="/components/tabs" nav={collapsibleNav()} />);

    const components = screen.getByRole("button", { name: "Components" });
    const primitives = screen.getByRole("button", { name: "Primitives" });

    expect(components).toHaveAttribute("aria-expanded", "true");
    expect(primitives).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Tabs" })).toHaveAttribute("aria-current", "page");

    await user.click(primitives);

    expect(primitives).toHaveAttribute("aria-expanded", "false");
    expect(primitives).not.toHaveAttribute("data-active-dot");
    expect(primitives.querySelector(".bg-primary")).toBeNull();
    expect(screen.queryByRole("link", { name: "Tabs" })).toBeNull();

    await user.click(components);

    expect(components).toHaveAttribute("aria-expanded", "false");
    expect(components).not.toHaveAttribute("data-active-dot");
    expect(components.querySelector(".bg-primary")).toBeNull();
    expect(screen.queryByRole("button", { name: "Primitives" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Tabs" })).toBeNull();
    expect(screen.getByRole("link", { name: "Getting started" })).toBeInTheDocument();
  });

  it("renders a split link and toggle button as non-nested siblings without invoking onNavigate on toggle", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const { container } = render(() => (
      <SidebarNav
        currentPath="/guides"
        onNavigate={onNavigate}
        nav={[
          {
            title: "Resources",
            items: [
              {
                id: "guides",
                href: "/guides",
                label: "Guides",
                children: [{ href: "/guides/themes", label: "Themes Guide" }],
              },
            ],
          },
        ]}
      />
    ));

    const link = screen.getByRole("link", { name: "Guides" });
    const toggle = screen.getByRole("button", { name: "Toggle Guides" });

    expect(link).toHaveAttribute("aria-current", "page");
    expect(link.contains(toggle)).toBe(false);
    expect(toggle.contains(link)).toBe(false);
    expect(link.closest("li")).toBe(toggle.closest("li"));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: "Themes Guide" })).toBeNull();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(onNavigate).not.toHaveBeenCalled();
    const child = screen.getByRole("link", { name: "Themes Guide" });
    expect(child).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(child);
    expect(onNavigate).toHaveBeenCalledTimes(1);

    await user.click(link);
    expect(onNavigate).toHaveBeenCalledTimes(2);
  });

  it("auto-expands deeply nested active descendants on route change and re-expands manually collapsed ancestors", async () => {
    const user = userEvent.setup();
    const [path, setPath] = createSignal("/");
    const deepNav: NavSection[] = [
      {
        id: "library",
        title: "Library",
        collapsible: true,
        defaultOpen: false,
        items: [
          {
            id: "ui",
            label: "UI",
            children: [
              {
                id: "inputs",
                label: "Inputs",
                children: [
                  { href: "/ui/inputs/text", label: "Text Field" },
                  { href: "/ui/inputs/select", label: "Select" },
                ],
              },
            ],
          },
        ],
      },
      {
        id: "other",
        title: "Other",
        collapsible: true,
        defaultOpen: false,
        items: [{ href: "/other", label: "Misc" }],
      },
    ];

    render(() => <SidebarNav currentPath={path()} nav={deepNav} />);

    expect(screen.getByRole("button", { name: "Library" })).toHaveAttribute("aria-expanded", "false");

    setPath("/ui/inputs/text");
    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Text Field" })).toHaveAttribute("aria-current", "page");
    });
    expect(screen.getByRole("button", { name: "Library" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "UI" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Inputs" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Other" })).toHaveAttribute("aria-expanded", "false");

    // Collapse Library manually, then navigate to another route inside Library
    await user.click(screen.getByRole("button", { name: "Library" }));
    expect(screen.getByRole("button", { name: "Library" })).toHaveAttribute("aria-expanded", "false");

    setPath("/ui/inputs/select");
    await waitFor(() => {
      expect(screen.getByRole("link", { name: "Select" })).toHaveAttribute("aria-current", "page");
    });
    expect(screen.getByRole("button", { name: "Library" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Other" })).toHaveAttribute("aria-expanded", "false");
  });

  it("uses touch-friendly sizing in mobile mode and does not invoke onNavigate when toggling sections or submenus", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    render(() => (
      <SidebarNav
        currentPath="/"
        size="mobile"
        onNavigate={onNavigate}
        nav={collapsibleNav()}
      />
    ));

    const components = screen.getByRole("button", { name: "Components" });
    expect(components).toHaveClass("min-h-10");
    await user.click(components);
    expect(onNavigate).not.toHaveBeenCalled();

    const primitives = screen.getByRole("button", { name: "Primitives" });
    expect(primitives).toHaveClass("min-h-11");
    await user.click(primitives);
    expect(onNavigate).not.toHaveBeenCalled();

    const buttonLink = screen.getByRole("link", { name: "Button" });
    expect(buttonLink).toHaveClass("min-h-11");
    await user.click(buttonLink);
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("keeps section and nested collapsible content overflow-visible so focus rings are not clipped", async () => {
    const user = userEvent.setup();
    render(() => <SidebarNav currentPath="/" nav={collapsibleNav()} />);

    const componentsTrigger = screen.getByRole("button", { name: "Components" });
    await user.click(componentsTrigger);

    const sectionControlsId = componentsTrigger.getAttribute("aria-controls");
    expect(sectionControlsId).toBeTruthy();
    const sectionContent = document.getElementById(sectionControlsId ?? "");
    expect(sectionContent).not.toBeNull();
    expect(sectionContent).toHaveClass("overflow-visible");
    expect(sectionContent).not.toHaveClass("overflow-hidden");
    expect(sectionContent).toHaveClass("[&[hidden]]:hidden");

    const primitivesTrigger = screen.getByRole("button", { name: "Primitives" });
    await user.click(primitivesTrigger);

    const nestedControlsId = primitivesTrigger.getAttribute("aria-controls");
    expect(nestedControlsId).toBeTruthy();
    const nestedContent = document.getElementById(nestedControlsId ?? "");
    expect(nestedContent).not.toBeNull();
    expect(nestedContent).toHaveClass("overflow-visible");
    expect(nestedContent).not.toHaveClass("overflow-hidden");
    expect(nestedContent).toHaveClass("[&[hidden]]:hidden");
  });

  it("renders collapsed icon-only rail with section dividers, monogram fallback, hover/focus tooltips, and submenu popovers", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const { container } = render(() => (
      <SidebarNav
        collapsed
        currentPath="/components/button"
        onNavigate={onNavigate}
        link={(props) => (
          <a
            {...props}
            onClick={(e) => {
              e.preventDefault();
              props.onClick?.(e);
            }}
          />
        )}
        nav={[
          {
            id: "workspace",
            title: "Workspace",
            items: [
              { href: "/", label: "Dashboard", icon: IconCode, match: "exact" },
              { href: "/notes", label: "Notes" },
            ],
          },
          {
            id: "components",
            title: "Components",
            collapsible: true,
            defaultOpen: false,
            items: [
              {
                id: "primitives",
                label: "Primitives",
                icon: IconCode,
                children: [
                  { href: "/components/button", label: "Button", match: "exact" },
                  { href: "/components/tabs", label: "Tabs", match: "exact" },
                ],
              },
            ],
          },
        ]}
      />
    ));

    // Section heading text is hidden and replaced with a horizontal divider between sections
    expect(screen.queryByText("Workspace")).toBeNull();
    expect(screen.queryByText("Components")).toBeNull();
    const dividers = screen.getAllByRole("separator");
    expect(dividers).toHaveLength(1);
    expect(dividers[0]).toHaveAttribute("aria-orientation", "horizontal");

    // Icon-only links preserve accessible names via sr-only and use monogram fallback when icon is omitted
    const dashboardLink = screen.getByRole("link", { name: "Dashboard" });
    expect(dashboardLink.querySelector("svg")).toBeInTheDocument();
    const notesLink = screen.getByRole("link", { name: "Notes" });
    expect(notesLink.querySelector("svg")).toBeNull();
    expect(notesLink.querySelector('[aria-hidden="true"]')).toHaveTextContent("N");

    // Keyboard focus reveals the right-placed tooltip
    dashboardLink.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Dashboard");
    dashboardLink.blur();
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    // Hover reveals the tooltip
    await user.hover(notesLink);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Notes");
    await user.unhover(notesLink);

    // Nested children open in a popover when collapsed, with active indicator on parent trigger
    const submenuTrigger = screen.getByRole("button", { name: "Primitives" });
    expect(submenuTrigger).toHaveClass("bg-accent");
    await user.click(submenuTrigger);
    expect(await screen.findByRole("link", { name: "Button" })).toHaveAttribute("aria-current", "page");
    const tabsLink = screen.getByRole("link", { name: "Tabs" });
    await user.click(tabsLink);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("link", { name: "Tabs" })).toBeNull());

    expect(await axe(container)).toHaveNoViolations();
  });

  it("handles collapsed tooltip coordination, Escape, pointercancel, blank/emoji monograms, and parent href+badge submenus", async () => {
    const user = userEvent.setup();
    const { container } = render(() => (
      <SidebarNav
        collapsed
        size="mobile"
        currentPath="/deploy"
        link={(props) => (
          <a
            {...props}
            onClick={(e) => {
              e.preventDefault();
              props.onClick?.(e);
            }}
          />
        )}
        nav={[
          { href: "/deploy", label: "🚀 Deploy", shortLabel: "   " },
          { href: "/logs", label: "Logs", icon: IconCode },
          {
            id: "guides",
            href: "/guides",
            label: "Guides",
            badge: <Badge data-testid="guides-badge">4</Badge>,
            children: [{ href: "/guides/themes", label: "Themes" }],
          },
        ]}
      />
    ));

    // Monogram falls back past blank shortLabel and preserves full surrogate pair for emoji
    const deployLink = screen.getByRole("link", { name: "🚀 Deploy" });
    const hiddenSpans = Array.from(deployLink.querySelectorAll('[aria-hidden="true"]'));
    expect(hiddenSpans.some((el) => el.textContent === "🚀")).toBe(true);

    // Generic tooltip wrapper div never carries an orphaned aria-describedby
    deployLink.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("🚀 Deploy");
    expect(deployLink.parentElement).not.toHaveAttribute("aria-describedby");

    // Escape dismisses open tooltip
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    // Hovering another link while a previous link is focused keeps only one tooltip open
    const logsLink = screen.getByRole("link", { name: "Logs" });
    deployLink.blur();
    deployLink.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("🚀 Deploy");
    await user.hover(logsLink);
    await waitFor(() => {
      const tips = screen.getAllByRole("tooltip");
      expect(tips).toHaveLength(1);
      expect(tips[0]).toHaveTextContent("Logs");
    });

    // pointercancel clears pointerDown so keyboard focus still opens tooltips afterwards
    deployLink.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    window.dispatchEvent(new Event("pointercancel"));
    deployLink.blur();
    await user.unhover(logsLink);
    deployLink.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("🚀 Deploy");
    deployLink.blur();

    // Parent item with href + badge + children renders parent link with badge and mobile sizing in popover
    await user.click(screen.getByRole("button", { name: "Guides" }));
    const guidesLink = await screen.findByRole("link", { name: /Guides/ });
    expect(guidesLink).toHaveClass("min-h-11");
    expect(guidesLink).toContainElement(screen.getByTestId("guides-badge"));
    expect(screen.getByRole("link", { name: "Themes" })).toHaveClass("min-h-11");

    expect(await axe(container)).toHaveNoViolations();
  });
});
