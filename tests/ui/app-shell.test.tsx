import { render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import {
  AppShell,
  Badge,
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

describe("App Shell slot ownership and focus", () => {
  it("normalizes query strings, hash fragments, and trailing slashes in isNavItemActive", () => {
    const settings = { href: "/settings", label: "Settings" };
    expect(isNavItemActive(settings, "/settings?tab=ai#models")).toBe(true);
    expect(isNavItemActive(settings, "/settings/")).toBe(true);
    expect(isNavItemActive(settings, "/settings#models")).toBe(true);
    expect(isNavItemActive(settings, "/settings/ai?tab=models")).toBe(true);
    expect(isNavItemActive(settings, "/settings-extra?x=1")).toBe(false);
    expect(isNavItemActive({ ...settings, match: "exact" }, "/settings?tab=ai")).toBe(true);
    expect(isNavItemActive({ ...settings, match: "exact" }, "/settings/?tab=ai#x")).toBe(true);
    expect(isNavItemActive({ ...settings, match: "exact" }, "/settings/ai?tab=ai")).toBe(false);
    expect(isNavItemActive({ href: "/settings/?tab=ai#models", label: "Settings" }, "/settings")).toBe(true);
    expect(isNavItemActive({ href: "/?ref=nav", label: "Home" }, "/#top")).toBe(true);
    expect(isNavItemActive({ href: "/", label: "Home" }, "/?q=1")).toBe(true);
    expect(isNavItemActive({ href: "/", label: "Home" }, "/settings?q=1")).toBe(false);
  });

  it("keeps a preconstructed brand node in the desktop sidebar while mirroring it in the topbar", async () => {
    const user = userEvent.setup();
    const { container } = render(() => {
      const brandEl = <span data-testid="brand-el">Acme</span>;
      return (
        <AppShell brand={brandEl} currentPath="/" nav={[{ href: "/", label: "Home" }]}>
          content
        </AppShell>
      );
    });
    const aside = container.querySelector("aside");
    const topbar = container.querySelector("header");
    expect(aside).toHaveTextContent("Acme");
    expect(topbar).toHaveTextContent("Acme");
    expect(aside?.querySelector('[data-testid="brand-el"]')).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).not.toHaveTextContent("Acme");
    expect(screen.getByRole("heading", { name: "Navigation" })).toHaveClass("sr-only");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    expect(aside).toHaveTextContent("Acme");
    expect(topbar).toHaveTextContent("Acme");
    expect(aside?.querySelector('[data-testid="brand-el"]')).toBeInTheDocument();
  });

  it("moves a preconstructed footer into the open drawer and back into the sidebar on close", async () => {
    const user = userEvent.setup();
    const { container } = render(() => {
      const footerEl = <div data-testid="custom-footer">Custom Footer</div>;
      return (
        <AppShell brand="Acme" currentPath="/" nav={[{ href: "/", label: "Home" }]} footer={footerEl}>
          content
        </AppShell>
      );
    });
    const aside = container.querySelector("aside");
    expect(aside?.querySelector('[data-testid="custom-footer"]')).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.querySelector('[data-testid="custom-footer"]')).toBeInTheDocument();
    expect(aside?.querySelector('[data-testid="custom-footer"]')).not.toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(aside?.querySelector('[data-testid="custom-footer"]')).toBeInTheDocument();
    expect(screen.getAllByTestId("custom-footer")).toHaveLength(1);
    expect(screen.getByTestId("custom-footer")).toHaveTextContent("Custom Footer");
  });

  it("restores preconstructed nav badges to the desktop sidebar after the drawer closes", async () => {
    const user = userEvent.setup();
    const { container } = render(() => {
      const badgeEl = <Badge data-testid="nav-badge">3</Badge>;
      return (
        <AppShell brand="Acme" currentPath="/" nav={[{ href: "/inbox", label: "Inbox", badge: badgeEl }]}>
          content
        </AppShell>
      );
    });
    const aside = container.querySelector("aside");
    expect(aside?.querySelector("nav")?.querySelector('[data-testid="nav-badge"]')).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.querySelector('[data-testid="nav-badge"]')).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const restored = aside?.querySelector("nav")?.querySelector('[data-testid="nav-badge"]');
    expect(restored).toBeInTheDocument();
    expect(restored).toHaveTextContent("3");
  });

  it("restores focus to the menu button when the drawer closes", async () => {
    const user = userEvent.setup();
    render(() => (
      <AppShell brand="Acme" currentPath="/" nav={[{ href: "/", label: "Home" }]}>
        content
      </AppShell>
    ));
    const menu = screen.getByRole("button", { name: "Open navigation" });
    await user.click(menu);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(menu).not.toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(menu).toHaveFocus();

    await waitFor(() => expect(screen.getByRole("button", { name: "Open navigation" })).toBe(menu));
    await user.click(menu);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(menu).not.toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(menu).toHaveFocus();
  });

  it("renders a custom menu trigger in MobileTopbar without onMenu", () => {
    render(() => <MobileTopbar brand="Brand" menuTrigger={<button type="button">Custom menu</button>} />);
    expect(screen.getByRole("button", { name: "Custom menu" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Open navigation" })).not.toBeInTheDocument();
  });
});
