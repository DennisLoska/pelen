import { render, screen, waitFor, within } from "@solidjs/testing-library";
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
  ThemeSwitcher,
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

  it("renders desktop navigation in a viewport-anchored fixed rail, active state, default theme footer, and content", () => {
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
    expect(aside).toHaveClass(
      "w-60",
      "bg-card",
      "border-r",
      "md:fixed",
      "md:inset-y-0",
      "md:left-0",
      "md:z-30",
      "md:flex",
    );
    expect(aside).not.toHaveClass("sticky");
    expect(aside).toContainElement(screen.getByRole("navigation", { name: "Main" }));
    expect(aside).toContainElement(screen.getByRole("button", { name: "Change theme" }));
    const contentColumn = screen.getByRole("main").parentElement;
    expect(contentColumn).toHaveClass("md:pl-60");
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

const DESKTOP_MEDIA_QUERY = "(min-width: 48rem)";

function mockDesktopMediaQuery(initialMatches: boolean) {
  const original = window.matchMedia;
  let matches = initialMatches;
  const queries: string[] = [];
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  window.matchMedia = ((query: string) => {
    queries.push(query);
    return {
      get matches() {
        return query === DESKTOP_MEDIA_QUERY ? matches : false;
      },
      media: query,
      addEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
        if (typeof listener === "function") {
          listeners.add(listener as (event: MediaQueryListEvent) => void);
        }
      },
      removeEventListener(_type: string, listener: EventListenerOrEventListenerObject) {
        if (typeof listener === "function") {
          listeners.delete(listener as (event: MediaQueryListEvent) => void);
        }
      },
      addListener() {},
      removeListener() {},
      onchange: null,
      dispatchEvent: () => false,
    } as unknown as MediaQueryList;
  }) as typeof window.matchMedia;

  return {
    queries,
    setMatches(next: boolean) {
      matches = next;
      const event = { matches: next, media: DESKTOP_MEDIA_QUERY } as MediaQueryListEvent;
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
    listenerCount() {
      return listeners.size;
    },
    restore() {
      window.matchMedia = original;
    },
  };
}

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

  it("keeps a preconstructed brand node single-owned across viewport switches and drawer open/close", async () => {
    const user = userEvent.setup();
    const media = mockDesktopMediaQuery(true);
    try {
      const [title, setTitle] = createSignal("Acme");
      const onBrandClick = vi.fn();
      const { container, unmount } = render(() => {
        const brandEl = (
          <button type="button" data-testid="brand-el" onClick={onBrandClick}>
            {title()}
          </button>
        );
        return (
          <AppShell brand={brandEl} currentPath="/" nav={[{ href: "/", label: "Home" }]}>
            content
          </AppShell>
        );
      });
      const aside = container.querySelector("aside");
      const topbar = container.querySelector("header");

      expect(media.queries).toEqual([DESKTOP_MEDIA_QUERY]);
      expect(aside?.querySelector('[data-testid="brand-el"]')).toBeInTheDocument();
      expect(topbar?.querySelector('[data-testid="brand-el"]')).not.toBeInTheDocument();
      expect(screen.getAllByTestId("brand-el")).toHaveLength(1);

      media.setMatches(false);
      expect(topbar?.querySelector('[data-testid="brand-el"]')).toBeInTheDocument();
      expect(aside?.querySelector('[data-testid="brand-el"]')).not.toBeInTheDocument();
      expect(screen.getAllByTestId("brand-el")).toHaveLength(1);

      await user.click(screen.getByTestId("brand-el"));
      expect(onBrandClick).toHaveBeenCalledTimes(1);
      setTitle("Acme Mobile");
      expect(topbar?.querySelector('[data-testid="brand-el"]')).toHaveTextContent("Acme Mobile");

      await user.click(screen.getByRole("button", { name: "Open navigation" }));
      const dialog = await screen.findByRole("dialog");
      expect(dialog).not.toHaveTextContent("Acme Mobile");
      expect(screen.getByRole("heading", { name: "Navigation" })).toHaveClass("sr-only");
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      expect(topbar?.querySelector('[data-testid="brand-el"]')).toBeInTheDocument();
      expect(aside?.querySelector('[data-testid="brand-el"]')).not.toBeInTheDocument();
      expect(screen.getAllByTestId("brand-el")).toHaveLength(1);

      await user.click(await screen.findByRole("button", { name: "Open navigation" }));
      expect(await screen.findByRole("dialog")).toBeInTheDocument();

      media.setMatches(true);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(aside?.querySelector('[data-testid="brand-el"]')).toBeInTheDocument();
      expect(topbar?.querySelector('[data-testid="brand-el"]')).not.toBeInTheDocument();
      expect(screen.getAllByTestId("brand-el")).toHaveLength(1);

      await user.click(screen.getByTestId("brand-el"));
      expect(onBrandClick).toHaveBeenCalledTimes(2);
      setTitle("Acme Desktop");
      expect(aside?.querySelector('[data-testid="brand-el"]')).toHaveTextContent("Acme Desktop");

      unmount();
      expect(media.listenerCount()).toBe(0);
    } finally {
      media.restore();
    }
  });

  it("renders live interactive and reactive brand in mobile topbar and desktop sidebar across viewport switches", async () => {
    const user = userEvent.setup();
    const media = mockDesktopMediaQuery(false);
    try {
      const [title, setTitle] = createSignal("Acme");
      const onBrandClick = vi.fn();
      const { container } = render(() => (
        <AppShell
          brand={
            <button type="button" onClick={onBrandClick}>
              {title()}
            </button>
          }
          currentPath="/"
          nav={[{ href: "/", label: "Home" }]}
        >
          content
        </AppShell>
      ));
      const aside = container.querySelector("aside");
      const topbar = container.querySelector("header");

      expect(media.queries).toEqual([DESKTOP_MEDIA_QUERY]);
      const mobileButton = screen.getByRole("button", { name: "Acme" });
      expect(topbar).toContainElement(mobileButton);
      expect(aside).not.toContainElement(mobileButton);

      await user.click(mobileButton);
      expect(onBrandClick).toHaveBeenCalledTimes(1);
      setTitle("Acme Live");
      expect(mobileButton).toHaveTextContent("Acme Live");

      media.setMatches(true);
      const desktopButton = screen.getByRole("button", { name: "Acme Live" });
      expect(aside).toContainElement(desktopButton);
      expect(topbar).not.toContainElement(desktopButton);
      expect(screen.getAllByRole("button", { name: "Acme Live" })).toHaveLength(1);

      await user.click(desktopButton);
      expect(onBrandClick).toHaveBeenCalledTimes(2);
      setTitle("Acme Wide");
      expect(desktopButton).toHaveTextContent("Acme Wide");

      media.setMatches(false);
      const returnedMobileButton = screen.getByRole("button", { name: "Acme Wide" });
      expect(topbar).toContainElement(returnedMobileButton);
      expect(aside).not.toContainElement(returnedMobileButton);
      await user.click(returnedMobileButton);
      expect(onBrandClick).toHaveBeenCalledTimes(3);
      setTitle("Acme Compact");
      expect(returnedMobileButton).toHaveTextContent("Acme Compact");
    } finally {
      media.restore();
    }
  });

  it("defers matchMedia sync to onMount so initial render deterministically matches SSR desktop default", () => {
    const media = mockDesktopMediaQuery(false);
    try {
      const observations: Array<{ queriesAtRender: number }> = [];
      function BrandProbe() {
        observations.push({ queriesAtRender: media.queries.length });
        return <span data-testid="hydration-brand">Acme</span>;
      }

      const { container, unmount } = render(() => (
        <AppShell brand={<BrandProbe />} currentPath="/" nav={[{ href: "/", label: "Home" }]}>
          content
        </AppShell>
      ));

      // First render pass happens before onMount queries matchMedia (matching SSR default of desktop),
      // then onMount queries matchMedia and syncs brand into the mobile topbar
      expect(observations).toEqual([{ queriesAtRender: 0 }, { queriesAtRender: 1 }]);
      // After onMount runs, matchMedia is queried and brand syncs into the mobile topbar
      expect(media.queries).toEqual([DESKTOP_MEDIA_QUERY]);
      const aside = container.querySelector("aside");
      const topbar = container.querySelector("header");
      expect(topbar?.querySelector('[data-testid="hydration-brand"]')).toBeInTheDocument();
      expect(aside?.querySelector('[data-testid="hydration-brand"]')).not.toBeInTheDocument();
      expect(media.listenerCount()).toBe(1);

      unmount();
      expect(media.listenerCount()).toBe(0);
    } finally {
      media.restore();
    }
  });

  it("defaults brand ownership to the desktop sidebar when matchMedia is unavailable", () => {
    const original = window.matchMedia;
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    try {
      const { container } = render(() => (
        <AppShell brand={<span data-testid="ssr-brand">Acme</span>} currentPath="/" nav={[{ href: "/", label: "Home" }]}>
          content
        </AppShell>
      ));
      const aside = container.querySelector("aside");
      const topbar = container.querySelector("header");
      expect(aside?.querySelector('[data-testid="ssr-brand"]')).toBeInTheDocument();
      expect(topbar?.querySelector('[data-testid="ssr-brand"]')).not.toBeInTheDocument();
    } finally {
      window.matchMedia = original;
    }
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

  it("renders ThemeSwitcher inside a custom AppShell footer as a popover button on desktop and in the mobile drawer without nested Sheet", async () => {
    const user = userEvent.setup();
    render(() => (
      <AppShell
        brand="Acme"
        currentPath="/"
        nav={[{ href: "/", label: "Home" }]}
        footer={
          <div class="grid gap-2">
            <ThemeSwitcher />
            <a href="https://example.com">Docs</a>
          </div>
        }
      >
        content
      </AppShell>
    ));

    // Desktop sidebar: popover trigger only, no mobile sheet trigger or inline radiogroup
    expect(screen.getByRole("button", { name: "Change theme" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Select theme" })).not.toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Theme" })).not.toBeInTheDocument();

    // Mobile drawer: popover button (not an inline list or nested sheet trigger)
    await user.click(screen.getByRole("button", { name: "Open navigation" }));
    const dialog = await screen.findByRole("dialog", { name: "Navigation" });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).queryByRole("radiogroup", { name: "Theme" })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Select theme" })).not.toBeInTheDocument();

    const mobileThemeButton = within(dialog).getByRole("button", { name: "Change theme" });
    expect(mobileThemeButton).toBeInTheDocument();

    await user.click(mobileThemeButton);
    const themeGroup = await within(dialog).findByRole("radiogroup", { name: "Theme" });
    expect(themeGroup).toBeInTheDocument();

    await user.click(within(themeGroup).getByRole("radio", { name: "Light" }));
    expect(document.documentElement.dataset.theme).toBe("light");

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("radiogroup", { name: "Theme" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("dialog", { name: "Navigation" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Navigation" })).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Change theme" })).toBeInTheDocument(),
    );
  });
});

describe("AppShell collapsible icon-only desktop sidebar", () => {
  it("toggles between expanded and collapsed icon-only rail in uncontrolled mode while keeping focus on the toggle button", async () => {
    const user = userEvent.setup();
    const media = mockDesktopMediaQuery(true);
    try {
      const onCollapsedChange = vi.fn();
      const { container } = render(() => (
        <AppShell
          brand={<span data-testid="full-brand">Acme Workspace</span>}
          collapsedBrand={<span data-testid="mini-brand">A</span>}
          collapsible
          onCollapsedChange={onCollapsedChange}
          currentPath="/search"
          nav={[
            {
              title: "Workspace",
              items: [{ href: "/", label: "Home", icon: IconSearch, match: "exact" }],
            },
            {
              title: "Tools",
              items: [{ href: "/search", label: "Search", icon: IconSearch }],
            },
          ]}
        >
          content
        </AppShell>
      ));

      const aside = container.querySelector("aside")!;
      const contentColumn = screen.getByRole("main").parentElement!;
      const toggle = screen.getByRole("button", { name: "Collapse sidebar" });

      expect(aside).toHaveClass("w-60", "motion-reduce:transition-none");
      expect(aside).not.toHaveAttribute("data-collapsed");
      expect(contentColumn).toHaveClass("md:pl-60", "motion-reduce:transition-none");
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByTestId("full-brand")).toBeInTheDocument();
      expect(screen.queryByTestId("mini-brand")).toBeNull();
      expect(screen.getByText("Workspace")).toBeInTheDocument();
      expect(screen.getByText("Tools")).toBeInTheDocument();

      toggle.focus();
      await user.keyboard("{Enter}");

      expect(onCollapsedChange).toHaveBeenCalledWith(true);
      expect(aside).toHaveClass("w-16");
      expect(aside).toHaveAttribute("data-collapsed", "true");
      expect(contentColumn).toHaveClass("md:pl-16");
      expect(toggle).toHaveAccessibleName("Expand sidebar");
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(toggle).toHaveFocus();
      expect(screen.queryByTestId("full-brand")).toBeNull();
      expect(screen.getByTestId("mini-brand")).toBeInTheDocument();
      expect(screen.queryByText("Workspace")).toBeNull();
      expect(screen.queryByText("Tools")).toBeNull();
      expect(within(aside).getByRole("separator")).toBeInTheDocument();
      expect(within(aside).getByRole("link", { name: "Search" })).toHaveAttribute("aria-current", "page");
      expect(within(aside).getByRole("button", { name: "Change theme" })).toBeInTheDocument();
      expect(await axe(container)).toHaveNoViolations();

      await user.click(toggle);
      expect(onCollapsedChange).toHaveBeenCalledWith(false);
      expect(aside).toHaveClass("w-60");
      expect(aside).not.toHaveAttribute("data-collapsed");
      expect(contentColumn).toHaveClass("md:pl-60");
      expect(toggle).toHaveAccessibleName("Collapse sidebar");
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByTestId("full-brand")).toBeInTheDocument();
      expect(screen.queryByTestId("mini-brand")).toBeNull();
    } finally {
      media.restore();
    }
  });

  it("falls back to compact brand and centered default ThemeSwitcher when collapsedBrand and collapsedFooter are omitted", () => {
    const media = mockDesktopMediaQuery(true);
    try {
      const { container } = render(() => (
        <AppShell
          brand={<span data-testid="fallback-brand">Acme</span>}
          collapsible
          defaultCollapsed
          currentPath="/"
          nav={[{ href: "/", label: "Home", icon: IconSearch }]}
        >
          content
        </AppShell>
      ));
      const aside = container.querySelector("aside")!;
      expect(aside).toHaveClass("w-16");
      expect(aside.querySelector('[data-testid="fallback-brand"]')).toBeInTheDocument();
      expect(within(aside).getByRole("button", { name: "Change theme" })).toBeInTheDocument();
    } finally {
      media.restore();
    }
  });

  it("supports defaultCollapsed, controlled collapsed state, and collapsedFooter", async () => {
    const user = userEvent.setup();
    const onCollapsedChange = vi.fn();
    const [collapsed, setCollapsed] = createSignal(true);

    const controlled = render(() => (
      <AppShell
        brand="Acme"
        collapsible
        collapsed={collapsed()}
        onCollapsedChange={onCollapsedChange}
        currentPath="/"
        nav={[{ href: "/", label: "Home", icon: IconSearch }]}
        footer={<div data-testid="expanded-footer">Full Footer</div>}
        collapsedFooter={<div data-testid="compact-footer">Mini</div>}
      >
        content
      </AppShell>
    ));

    const aside = controlled.container.querySelector("aside")!;
    expect(aside).toHaveClass("w-16");
    expect(screen.getByTestId("compact-footer")).toBeInTheDocument();
    expect(screen.queryByTestId("expanded-footer")).toBeNull();

    // Controlled mode does not mutate width until prop changes
    await user.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(onCollapsedChange).toHaveBeenCalledWith(false);
    expect(aside).toHaveClass("w-16");

    setCollapsed(false);
    expect(aside).toHaveClass("w-60");
    expect(screen.getByTestId("expanded-footer")).toBeInTheDocument();
    expect(screen.queryByTestId("compact-footer")).toBeNull();
    controlled.unmount();

    const uncontrolledDefault = render(() => (
      <AppShell
        brand="Acme"
        collapsible
        defaultCollapsed
        collapsedBrand={null}
        collapsedFooter={null}
        currentPath="/"
        nav={[{ href: "/", label: "Home", icon: IconSearch }]}
      >
        content
      </AppShell>
    ));

    const defaultAside = uncontrolledDefault.container.querySelector("aside")!;
    expect(defaultAside).toHaveClass("w-16");
    expect(within(defaultAside).queryByText("Acme")).toBeNull();
    expect(within(defaultAside).queryByRole("button", { name: "Change theme" })).toBeNull();
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
    uncontrolledDefault.unmount();
  });

  it("does not collapse mobile drawer navigation and keeps brand single-owned across viewport switches", async () => {
    const user = userEvent.setup();
    const media = mockDesktopMediaQuery(true);
    try {
      const { container } = render(() => {
        const brandEl = <span data-testid="single-brand">Acme</span>;
        return (
          <AppShell
            brand={brandEl}
            collapsedBrand={<span data-testid="collapsed-mark">A</span>}
            collapsible
            defaultCollapsed
            currentPath="/"
            nav={[
              { title: "Main", items: [{ href: "/", label: "Home", icon: IconSearch }] },
            ]}
          >
            content
          </AppShell>
        );
      });

      const aside = container.querySelector("aside")!;
      expect(aside).toHaveClass("w-16");
      expect(aside.querySelector('[data-testid="collapsed-mark"]')).toBeInTheDocument();
      expect(screen.queryByTestId("single-brand")).toBeNull();

      media.setMatches(false);
      expect(container.querySelector("header")?.querySelector('[data-testid="single-brand"]')).toBeInTheDocument();
      expect(screen.queryByTestId("collapsed-mark")).toBeNull();

      await user.click(screen.getByRole("button", { name: "Open navigation" }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("Main")).toBeInTheDocument();
      expect(within(dialog).getByRole("link", { name: "Home" })).toHaveClass("min-h-11");
    } finally {
      media.restore();
    }
  });

  it("inherits popover mode for ThemeSwitcher inside collapsedFooter and preserves custom footer mount when collapsedFooter is omitted", async () => {
    const user = userEvent.setup();
    const media = mockDesktopMediaQuery(true);
    try {
      const withCollapsedFooter = render(() => (
        <AppShell
          brand="Acme"
          collapsible
          defaultCollapsed
          currentPath="/"
          nav={[{ href: "/", label: "Home", icon: IconSearch }]}
          footer={<div>Expanded footer</div>}
          collapsedFooter={<ThemeSwitcher align="start" />}
        >
          content
        </AppShell>
      ));
      const aside = withCollapsedFooter.container.querySelector("aside")!;
      expect(within(aside).getByRole("button", { name: "Change theme" })).toBeInTheDocument();
      expect(within(aside).queryByRole("button", { name: "Select theme" })).toBeNull();
      withCollapsedFooter.unmount();

      let footerMounts = 0;
      function StatefulFooter() {
        footerMounts += 1;
        return <div data-testid="stateful-footer">Mounted once</div>;
      }
      const withoutCollapsedFooter = render(() => (
        <AppShell
          brand="Acme"
          collapsible
          currentPath="/"
          nav={[{ href: "/", label: "Home", icon: IconSearch }]}
          footer={<StatefulFooter />}
        >
          content
        </AppShell>
      ));
      expect(footerMounts).toBe(1);
      await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
      expect(screen.getByTestId("stateful-footer")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Expand sidebar" }));
      expect(footerMounts).toBe(1);
      withoutCollapsedFooter.unmount();
    } finally {
      media.restore();
    }
  });

  it("ignores collapsible in layout='header' and supports collapsible with mobileNav='bottom-bar'", async () => {
    const user = userEvent.setup();
    const media = mockDesktopMediaQuery(true);
    try {
      const headerView = render(() => (
        <AppShell
          layout="header"
          collapsible
          brand="Acme"
          currentPath="/"
          nav={[{ href: "/", label: "Home", icon: IconSearch }]}
        >
          content
        </AppShell>
      ));
      expect(screen.queryByRole("button", { name: "Collapse sidebar" })).toBeNull();
      headerView.unmount();

      const bottomBarView = render(() => (
        <AppShell
          layout="sidebar"
          mobileNav="bottom-bar"
          collapsible
          brand="Acme"
          currentPath="/"
          nav={[{ href: "/", label: "Home", icon: IconSearch }]}
        >
          content
        </AppShell>
      ));
      const aside = bottomBarView.container.querySelector("aside")!;
      const contentColumn = screen.getByRole("main").parentElement!;
      expect(aside).toHaveClass("w-60");
      expect(contentColumn).toHaveClass("md:pl-60");
      await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
      expect(aside).toHaveClass("w-16");
      expect(contentColumn).toHaveClass("md:pl-16");
      bottomBarView.unmount();
    } finally {
      media.restore();
    }
  });
});
