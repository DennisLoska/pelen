import { render, screen } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import {
  AppShell,
  Button,
  IconSearch,
  MobileTopbar,
  PageHeader,
  SidebarNav,
  isNavItemActive,
} from "../../src/ui/index.js";

describe("App Shell navigation", () => {
  it("matches root exactly and other routes by segment prefix by default", () => {
    expect(isNavItemActive({ href: "/", label: "Home" }, "/")).toBe(true);
    expect(isNavItemActive({ href: "/", label: "Home" }, "/settings")).toBe(false);
    expect(isNavItemActive({ href: "/settings", label: "Settings" }, "/settings")).toBe(true);
    expect(isNavItemActive({ href: "/settings", label: "Settings" }, "/settings/ai")).toBe(true);
    expect(isNavItemActive({ href: "/settings", label: "Settings" }, "/settings-extra")).toBe(false);
    expect(isNavItemActive({ href: "/settings", label: "Settings", match: "exact" }, "/settings/ai")).toBe(false);
  });

  it("renders desktop navigation, active state, default theme footer, and content", () => {
    const { container } = render(() => (
      <AppShell
        brand="Acme"
        currentPath="/settings/ai"
        nav={[{ href: "/", label: "Home" }, { href: "/settings", label: "Settings" }]}
      >
        content
      </AppShell>
    ));
    const aside = container.querySelector("aside");
    expect(aside).toHaveClass("w-60", "bg-card", "border-r", "sticky", "md:flex");
    const settings = screen.getByRole("link", { name: "Settings" });
    expect(settings).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
    expect(settings.querySelector("span")).toHaveClass("bg-primary");
    expect(settings).toHaveClass("h-9");
    expect(screen.getByRole("button", { name: "Change theme" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveTextContent("content");
  });

  it("opens a mobile navigation dialog with mobile-sized links", async () => {
    const user = userEvent.setup();
    const { container } = render(() => (
      <AppShell brand="Acme" currentPath="/" nav={[{ href: "/", label: "Home" }]}>
        content
      </AppShell>
    ));
    const topbar = container.querySelector("header");
    expect(topbar).toHaveClass("h-14", "backdrop-blur", "md:hidden");
    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Home" })).toHaveClass("min-h-11");
  });

  it("closes the mobile drawer when currentPath changes", async () => {
    const user = userEvent.setup();
    const [path, setPath] = createSignal("/settings");
    render(() => (
      <AppShell brand="Acme" currentPath={path()} nav={[{ href: "/settings", label: "Settings" }]}>
        content
      </AppShell>
    ));
    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    setPath("/");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("uses the custom link seam", () => {
    render(() => (
      <AppShell
        brand="Acme"
        currentPath="/"
        nav={[{ href: "/", label: "Home" }]}
        link={(props) => <a data-testid="custom" {...props} />}
      >
        content
      </AppShell>
    ));
    expect(screen.getAllByTestId("custom").length).toBeGreaterThan(0);
  });

  it("renders grouped navigation headings", () => {
    render(() => (
      <AppShell brand="Acme" currentPath="/" nav={[{ title: "Main", items: [{ href: "/", label: "Home" }] }]}>
        content
      </AppShell>
    ));
    expect(screen.getByText("Main")).toBeInTheDocument();
  });

  it("renders a page header title, description, and actions", () => {
    render(() => <PageHeader title="Dashboard" description="Overview" actions={<Button>New</Button>} />);
    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByText("Overview")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New" })).toBeInTheDocument();
  });

  it("passes the accessibility audit", async () => {
    const { container } = render(() => (
      <AppShell brand="Acme" currentPath="/" nav={[{ href: "/", label: "Home" }]}>
        content
      </AppShell>
    ));
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("App Shell edge cases", () => {
  it("normalizes trailing slashes in isNavItemActive", () => {
    expect(isNavItemActive({ href: "/settings/", label: "Settings" }, "/settings")).toBe(true);
    expect(isNavItemActive({ href: "/settings", label: "Settings" }, "/settings/")).toBe(true);
    expect(isNavItemActive({ href: "/settings/", label: "Settings", match: "exact" }, "/settings")).toBe(true);
    expect(isNavItemActive({ href: "/", label: "Home" }, "///")).toBe(true);
  });

  it("supports icons, badges, empty nav, custom footer, null footer, and topbarActions", () => {
    const { unmount } = render(() => (
      <AppShell
        brand="Acme"
        currentPath="/search"
        nav={[
          {
            title: "Tools",
            items: [{ href: "/search", label: "Search", icon: IconSearch, badge: <span>3</span> }],
          },
        ]}
        footer={null}
        topbarActions={<Button>Sign in</Button>}
      >
        body
      </AppShell>
    ));
    expect(screen.queryByRole("button", { name: "Change theme" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Search/ }).querySelector("svg")).toBeInTheDocument();
    unmount();

    const custom = render(() => (
      <AppShell brand="Acme" currentPath="/" nav={[]} footer={<div>Custom footer</div>}>
        empty
      </AppShell>
    ));
    expect(screen.getByText("Custom footer")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change theme" })).not.toBeInTheDocument();
    custom.unmount();
  });

  it("closes the mobile drawer on link click and passes axe while open", async () => {
    const user = userEvent.setup();
    render(() => (
      <AppShell
        brand="Acme"
        currentPath="/"
        nav={[{ href: "/", label: "Home" }, { href: "/docs", label: "Docs" }]}
        link={(linkProps) => (
          <a
            {...linkProps}
            onClick={(e) => {
              e.preventDefault();
              linkProps.onClick?.(e);
            }}
          />
        )}
      >
        content
      </AppShell>
    ));
    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Mobile navigation" })).toBeInTheDocument();
    expect(await axe(document.body)).toHaveNoViolations();
    await user.click(screen.getByRole("link", { name: "Docs" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("supports standalone SidebarNav, MobileTopbar, and minimal PageHeader", async () => {
    const user = userEvent.setup();
    const onMenu = vi.fn();
    const onNavigate = vi.fn();
    render(() => (
      <div>
        <MobileTopbar brand="Brand" onMenu={onMenu} />
        <SidebarNav
          nav={[{ href: "/a", label: "Alpha" }]}
          currentPath="/a"
          label="Custom nav"
          onNavigate={onNavigate}
          link={(linkProps) => (
            <a
              {...linkProps}
              onClick={(e) => {
                e.preventDefault();
                linkProps.onClick?.(e);
              }}
            />
          )}
        />
        <PageHeader title="Only title" class="mb-6" />
      </div>
    ));
    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    expect(onMenu).toHaveBeenCalledOnce();
    expect(screen.getByRole("navigation", { name: "Custom nav" })).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Alpha" }));
    expect(onNavigate).toHaveBeenCalledOnce();
    expect(screen.getByRole("heading", { level: 1, name: "Only title" })).toBeInTheDocument();
  });
});
