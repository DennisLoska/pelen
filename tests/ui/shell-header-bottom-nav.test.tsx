import { render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AppHeader,
  AppShell,
  Badge,
  Button,
  ChatLauncher,
  ChatSidebar,
  IconCheck,
  IconCpu,
  IconMessage,
  IconSearch,
  MobileBottomNav,
  MobileTopbar,
  PageHeader,
  Toaster,
  TopNav,
  type NavItem,
  type NavSection,
} from "../../src/ui/index.js";

const DESKTOP_MEDIA_QUERY = "(min-width: 48rem)";

function mockDesktopMediaQuery(initialMatches: boolean) {
  const original = window.matchMedia;
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  window.matchMedia = ((query: string) => {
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
    setMatches(next: boolean) {
      matches = next;
      const event = { matches: next, media: DESKTOP_MEDIA_QUERY } as MediaQueryListEvent;
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
    restore() {
      window.matchMedia = original;
    },
  };
}

afterEach(() => {
  document.documentElement.style.removeProperty("--pelen-bottom-nav-inset");
  document.documentElement.style.removeProperty("--pelen-launcher-inset");
  document.documentElement.style.removeProperty("--pelen-chat-inset");
  delete document.documentElement.dataset.pelenChatResizing;
  vi.restoreAllMocks();
});

describe("TopNav and AppHeader", () => {
  it("renders flat and sectioned navigation in pills and tabs variants with inset focus rings and active indicators", async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();

    const { container, unmount } = render(() => {
      const sections: NavSection[] = [
        {
          title: "Core",
          items: [
            { href: "/", label: "Tasks", icon: IconCheck, match: "exact" },
            { href: "/chat", label: "Assistant", icon: IconMessage, badge: <Badge>2</Badge> },
          ],
        },
        {
          title: "Ops",
          items: [
            { href: "/system", label: "System", icon: IconCpu },
            { label: "Read only" },
            { label: "Non-navigable group", children: [{ label: "Static child" }] },
          ],
        },
      ];

      return (
        <TopNav
          nav={sections}
          currentPath="/chat/42"
          variant="pills"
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
        />
      );
    });

    const nav = screen.getByRole("navigation", { name: "Main" });
    const chatLink = within(nav).getByRole("link", { name: /Assistant/ });
    expect(chatLink).toHaveAttribute("aria-current", "page");
    expect(chatLink).toHaveClass("bg-accent", "focus-visible:ring-inset");
    expect(within(nav).getByRole("link", { name: "Tasks" })).not.toHaveAttribute("aria-current");
    expect(within(nav).getByText("2")).toBeInTheDocument();
    expect(within(nav).getByText("Read only")).toBeInTheDocument();
    // Group whose children have no href does not render an empty popover trigger button
    expect(within(nav).queryByRole("button", { name: /Non-navigable group/ })).toBeNull();
    expect(within(nav).getByText("Non-navigable group")).toBeInTheDocument();
    expect(container.querySelectorAll('li[aria-hidden="true"]')).toHaveLength(1);

    await user.click(within(nav).getByRole("link", { name: "System" }));
    expect(onNavigate).toHaveBeenCalledOnce();
    expect(await axe(container)).toHaveNoViolations();
    unmount();

    const tabs = render(() => (
      <TopNav
        nav={[
          { href: "/", label: "Tasks", match: "exact" },
          { href: "/chat", label: "Assistant" },
        ]}
        currentPath="/chat"
        variant="tabs"
        label="Primary tabs"
      />
    ));
    const tabsNav = screen.getByRole("navigation", { name: "Primary tabs" });
    const activeTab = within(tabsNav).getByRole("link", { name: "Assistant" });
    expect(activeTab).toHaveAttribute("aria-current", "page");
    expect(activeTab).toHaveClass("focus-visible:ring-inset");
    expect(activeTab.querySelector("span.bg-primary")).toBeInTheDocument();
    expect(await axe(tabs.container)).toHaveNoViolations();
    tabs.unmount();
  });

  it("renders nested submenu items in a Popover, preserves parent badge across open/close, and exposes badge in accessible name", async () => {
    const user = userEvent.setup();
    const [path, setPath] = createSignal("/components/button");

    const { container } = render(() => {
      const items: NavItem[] = [
        { href: "/", label: "Home", match: "exact" },
        {
          label: "Components",
          href: "/components",
          badge: <Badge data-testid="submenu-badge">3</Badge>,
          match: "exact",
          children: [
            { href: "/components/button", label: "Button", match: "exact" },
            { href: "/components/card", label: "Card", match: "exact" },
          ],
        },
      ];
      return (
        <TopNav
          nav={items}
          currentPath={path()}
          link={(props) => (
            <a
              {...props}
              onClick={(e) => {
                e.preventDefault();
                props.onClick?.(e);
                setPath(props.href);
              }}
            />
          )}
        />
      );
    });

    const trigger = screen.getByRole("button", { name: /Components.*3/ });
    expect(trigger).toHaveClass("bg-accent");
    expect(trigger).toContainElement(screen.getByTestId("submenu-badge"));

    await user.click(trigger);

    const cardLink = await screen.findByRole("link", { name: "Card" });
    expect(screen.getByRole("link", { name: "Button" })).toHaveAttribute("aria-current", "page");
    // Parent badge remains owned by PopoverTrigger while popover is open
    expect(trigger).toContainElement(screen.getByTestId("submenu-badge"));
    expect(await axe(container)).toHaveNoViolations();

    await user.click(cardLink);
    expect(path()).toBe("/components/card");
    await waitFor(() => expect(screen.queryByRole("link", { name: "Card" })).not.toBeInTheDocument());
    // Parent badge is still present inside PopoverTrigger after closing
    expect(trigger).toContainElement(screen.getByTestId("submenu-badge"));
  });

  it("renders full-width AppHeader with single-evaluated nav, truncatable mobile brand, statusStrip, actions, and mobile menuTrigger", async () => {
    let badgeMounts = 0;
    function SpyBadge() {
      badgeMounts += 1;
      return <Badge data-testid="spy-badge">7</Badge>;
    }

    const { container } = render(() => (
      <AppHeader
        brand={<span class="truncate">Acme AI Workspace</span>}
        currentPath="/chat"
        nav={[
          { href: "/", label: "Home", match: "exact" },
          { href: "/chat", label: "Assistant", icon: IconMessage, badge: <SpyBadge /> },
        ]}
        menuTrigger={<button type="button">Menu</button>}
        statusStrip={<span data-testid="status-strip">CPU 12%</span>}
        actions={<Button size="sm">Upgrade</Button>}
      />
    ));

    const header = container.querySelector("header");
    expect(header).toHaveClass("sticky", "top-0", "w-full", "border-b");
    const brandGroup = header?.firstElementChild?.firstElementChild;
    expect(brandGroup).toHaveClass("min-w-0", "flex-1", "md:flex-none", "md:shrink-0");
    expect(screen.getByText("Acme AI Workspace")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(header).toContainElement(screen.getByTestId("status-strip"));
    // statusStrip does not duplicate AppShell's headerStrip landmark region
    expect(screen.queryByRole("region", { name: "Header status" })).toBeNull();
    expect(screen.getByRole("button", { name: "Upgrade" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Menu" })).toBeInTheDocument();
    expect(badgeMounts).toBe(1);
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("MobileBottomNav and --pelen-bottom-nav-inset", () => {
  it("renders icons, shortLabel fallback, badges, active descendant state, safe-area padding, and manages --pelen-bottom-nav-inset across viewports", async () => {
    const media = mockDesktopMediaQuery(false);
    try {
      const user = userEvent.setup();
      const onNavigate = vi.fn();
      const { container, unmount } = render(() => (
        <MobileBottomNav
          currentPath="/chat/1"
          onNavigate={onNavigate}
          nav={[
            {
              title: "Main",
              items: [
                { href: "/", label: "Tasks", icon: IconCheck, match: "exact" },
                {
                  href: "/chat",
                  label: "AI Copilot",
                  shortLabel: "Chat",
                  icon: IconMessage,
                  match: "exact",
                  badge: <Badge>4</Badge>,
                  children: [{ href: "/chat/1", label: "Thread 1", match: "exact" }],
                },
                {
                  label: "More",
                  children: [{ href: "/search", label: "Search" }],
                },
              ],
            },
          ]}
          link={(props) => (
            <a
              {...props}
              onClick={(e) => {
                e.preventDefault();
                props.onClick?.(e);
              }}
            />
          )}
        />
      ));

      const nav = screen.getByRole("navigation", { name: "Mobile navigation" });
      expect(nav).toHaveClass(
        "sticky",
        "bottom-0",
        "md:hidden",
        "pb-[env(safe-area-inset-bottom,0px)]",
      );

      // Active descendant highlights parent tab even when parent uses match="exact"
      const chatLink = within(nav).getByRole("link", { name: /Chat/ });
      expect(chatLink).toHaveAttribute("aria-current", "page");
      expect(within(nav).getByText("4")).toBeInTheDocument();
      expect(within(nav).getByRole("link", { name: "Search" })).toBeInTheDocument();
      expect(document.documentElement.style.getPropertyValue("--pelen-bottom-nav-inset")).toBe(
        "calc(3.75rem + env(safe-area-inset-bottom, 0px))",
      );

      await user.click(within(nav).getByRole("link", { name: "Tasks" }));
      expect(onNavigate).toHaveBeenCalledOnce();
      expect(await axe(container)).toHaveNoViolations();

      // Switching to desktop clears the inset
      media.setMatches(true);
      expect(document.documentElement.style.getPropertyValue("--pelen-bottom-nav-inset")).toBe("");

      // Switching back to mobile restores it
      media.setMatches(false);
      expect(document.documentElement.style.getPropertyValue("--pelen-bottom-nav-inset")).toBe(
        "calc(3.75rem + env(safe-area-inset-bottom, 0px))",
      );

      unmount();
      expect(document.documentElement.style.getPropertyValue("--pelen-bottom-nav-inset")).toBe("");
    } finally {
      media.restore();
    }
  });

  it("supports publishInset={false} for embedded previews without setting document inset", () => {
    const media = mockDesktopMediaQuery(false);
    try {
      const { unmount } = render(() => (
        <MobileBottomNav
          responsive={false}
          publishInset={false}
          currentPath="/"
          nav={[{ href: "/", label: "Tasks", icon: IconCheck }]}
        />
      ));
      expect(screen.getByRole("navigation", { name: "Mobile navigation" })).toBeInTheDocument();
      expect(document.documentElement.style.getPropertyValue("--pelen-bottom-nav-inset")).toBe("");
      unmount();
    } finally {
      media.restore();
    }
  });

  it("publishes measured height from ResizeObserver when non-zero and supports responsive={false}", () => {
    const media = mockDesktopMediaQuery(true);
    const originalRO = globalThis.ResizeObserver;
    let triggerResize: (() => void) | undefined;
    let measuredHeight = 64;

    globalThis.ResizeObserver = class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe() {
        triggerResize = () => this.cb([], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    };

    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () =>
        ({
          height: measuredHeight,
          width: 390,
          top: 0,
          left: 0,
          bottom: measuredHeight,
          right: 390,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect,
    );

    try {
      const { unmount } = render(() => (
        <MobileBottomNav
          responsive={false}
          currentPath="/"
          nav={[{ href: "/", label: "Tasks", icon: IconCheck }]}
        />
      ));
      const nav = screen.getByRole("navigation", { name: "Mobile navigation" });
      expect(nav).not.toHaveClass("md:hidden");
      expect(document.documentElement.style.getPropertyValue("--pelen-bottom-nav-inset")).toBe(
        "64px",
      );

      measuredHeight = 94;
      triggerResize?.();
      expect(document.documentElement.style.getPropertyValue("--pelen-bottom-nav-inset")).toBe(
        "94px",
      );

      unmount();
      expect(document.documentElement.style.getPropertyValue("--pelen-bottom-nav-inset")).toBe("");
    } finally {
      rectSpy.mockRestore();
      globalThis.ResizeObserver = originalRO;
      media.restore();
    }
  });
});

describe("AppShell layout='header', mobileNav='bottom-bar', and fillViewport", () => {
  it("renders layout='header' with mobileNav='drawer' (default), single-slot badge ownership, combined statusStrip + headerStrip axe compliance, and single-instantiated headerActions", async () => {
    const user = userEvent.setup();
    const media = mockDesktopMediaQuery(true);
    let actionMounts = 0;
    function SpyAction() {
      actionMounts += 1;
      return <Button size="sm">Profile</Button>;
    }

    try {
      const { container } = render(() => {
        const badgeEl = <Badge data-testid="hdr-badge">5</Badge>;
        return (
          <AppShell
            layout="header"
            brand={<span data-testid="hdr-brand">Acme Header</span>}
            currentPath="/chat"
            navVariant="tabs"
            nav={[
              { href: "/", label: "Tasks", match: "exact" },
              { href: "/chat", label: "Chat", icon: IconMessage, badge: badgeEl },
            ]}
            statusStrip={<span data-testid="hdr-status">CPU 20%</span>}
            headerStrip={<span data-testid="banner-strip">Offline mode</span>}
            headerActions={<SpyAction />}
          >
            <div>Body</div>
          </AppShell>
        );
      });

      expect(container.querySelector("aside")).toBeNull();
      const header = container.querySelector("header");
      expect(header).toBeInTheDocument();
      expect(header).toContainElement(screen.getByTestId("hdr-brand"));
      expect(header).toContainElement(screen.getByTestId("hdr-status"));
      expect(header).toContainElement(screen.getByTestId("hdr-badge"));
      expect(screen.getByRole("region", { name: "Header status" })).toContainElement(
        screen.getByTestId("banner-strip"),
      );
      expect(actionMounts).toBe(1);
      expect(await axe(container)).toHaveNoViolations();

      // Open drawer on mobile: badge moves into drawer and returns on close
      media.setMatches(false);
      await user.click(screen.getByRole("button", { name: "Open navigation" }));
      const dialog = await screen.findByRole("dialog");
      expect(dialog).toContainElement(screen.getByTestId("hdr-badge"));
      expect(header?.querySelector('[data-testid="hdr-badge"]')).toBeNull();
      expect(within(dialog).queryByRole("button", { name: "Change theme" })).toBeNull();

      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(header?.querySelector('[data-testid="hdr-badge"]')).toBeInTheDocument();
    } finally {
      media.restore();
    }
  });

  it("renders layout='header' with mobileNav='bottom-bar' without a drawer menu button and transfers nav ownership across viewports", async () => {
    const media = mockDesktopMediaQuery(true);
    try {
      const { container, unmount } = render(() => {
        const badgeEl = <Badge data-testid="bottom-badge">9</Badge>;
        return (
          <AppShell
            layout="header"
            mobileNav="bottom-bar"
            brand="Acme"
            currentPath="/chat"
            headerActions={null}
            nav={[
              { href: "/", label: "Tasks", icon: IconCheck, match: "exact" },
              { href: "/chat", label: "AI Copilot", shortLabel: "Chat", icon: IconMessage, badge: badgeEl },
            ]}
          >
            <div>Workspace</div>
          </AppShell>
        );
      });

      expect(screen.queryByRole("button", { name: "Open navigation" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Change theme" })).toBeNull();
      expect(screen.getByRole("navigation", { name: "Main" })).toContainElement(
        screen.getByTestId("bottom-badge"),
      );
      expect(screen.queryByRole("navigation", { name: "Mobile navigation" })).toBeNull();
      expect(document.documentElement.style.getPropertyValue("--pelen-bottom-nav-inset")).toBe("");
      expect(await axe(container)).toHaveNoViolations();

      // Switch to mobile viewport: bottom nav mounts, desktop nav unmounts, inset is set
      media.setMatches(false);
      const bottomNav = screen.getByRole("navigation", { name: "Mobile navigation" });
      expect(bottomNav).toContainElement(screen.getByTestId("bottom-badge"));
      expect(within(bottomNav).getByRole("link", { name: /Chat/ })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
      expect(document.documentElement.style.getPropertyValue("--pelen-bottom-nav-inset")).toBe(
        "calc(3.75rem + env(safe-area-inset-bottom, 0px))",
      );
      expect(await axe(container)).toHaveNoViolations();

      unmount();
      expect(document.documentElement.style.getPropertyValue("--pelen-bottom-nav-inset")).toBe("");
    } finally {
      media.restore();
    }
  });

  it("renders layout='sidebar' with mobileNav='bottom-bar' hiding the MobileTopbar menu trigger, unmounting desktop footer on mobile, and not instantiating custom footer outside context", async () => {
    const media = mockDesktopMediaQuery(false);
    try {
      const { container, unmount } = render(() => (
        <AppShell
          layout="sidebar"
          mobileNav="bottom-bar"
          brand="Acme Sidebar"
          currentPath="/search"
          nav={[
            { href: "/", label: "Tasks", icon: IconCheck, match: "exact" },
            { href: "/search", label: "Search", icon: IconSearch },
            { href: "/system", label: "System", icon: IconCpu },
          ]}
          mobileNavItems={[
            { href: "/", label: "Tasks", icon: IconCheck, match: "exact" },
            { href: "/search", label: "Search", icon: IconSearch },
          ]}
        >
          <div>Sidebar Body</div>
        </AppShell>
      ));

      expect(container.querySelector("aside")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Open navigation" })).toBeNull();
      // Only mobile sheet trigger is mounted on mobile; desktop sidebar popover switcher is unmounted
      expect(screen.getByRole("button", { name: "Select theme" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Change theme" })).toBeNull();
      const mobileNav = screen.getByRole("navigation", { name: "Mobile navigation" });
      expect(within(mobileNav).getAllByRole("link")).toHaveLength(2);
      expect(within(mobileNav).getByRole("link", { name: "Search" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(document.documentElement.style.getPropertyValue("--pelen-bottom-nav-inset")).toBe(
        "calc(3.75rem + env(safe-area-inset-bottom, 0px))",
      );
      expect(await axe(container)).toHaveNoViolations();
      unmount();

      // Custom footer is unmounted on mobile after onMount sync and is never re-invoked by MobileTopbar actions
      let footerMounts = 0;
      function SpyFooter() {
        footerMounts += 1;
        return <div>Custom Footer</div>;
      }
      render(() => (
        <AppShell
          layout="sidebar"
          mobileNav="bottom-bar"
          brand="Acme"
          currentPath="/"
          footer={<SpyFooter />}
          nav={[{ href: "/", label: "Tasks", icon: IconCheck }]}
        >
          <div>Body</div>
        </AppShell>
      ));
      // Initial SSR-default desktop pass mounts once inside ShellFooter, then onMount unmounts it on mobile
      expect(footerMounts).toBe(1);
      expect(screen.queryByText("Custom Footer")).toBeNull();
      expect(screen.queryByRole("button", { name: "Select theme" })).toBeNull();
      media.setMatches(true);
      expect(footerMounts).toBe(2);
      expect(screen.getByText("Custom Footer")).toBeInTheDocument();
    } finally {
      media.restore();
    }
  });

  it("locks viewport height and makes <main> a flex column when fillViewport is enabled in both layouts", () => {
    const headerShell = render(() => (
      <AppShell
        layout="header"
        mobileNav="bottom-bar"
        fillViewport
        brand="Acme"
        currentPath="/chat"
        mainClass="bg-card/20"
        nav={[{ href: "/chat", label: "Chat" }]}
      >
        <div class="flex min-h-0 flex-1 flex-col">Full-height chat</div>
      </AppShell>
    ));

    expect(headerShell.container.firstElementChild).toHaveClass("h-dvh", "overflow-hidden");
    expect(screen.getByRole("main")).toHaveClass(
      "min-w-0",
      "flex-1",
      "flex",
      "min-h-0",
      "flex-col",
      "overflow-hidden",
      "bg-card/20",
    );
    headerShell.unmount();

    const sidebarShell = render(() => (
      <AppShell
        layout="sidebar"
        fillViewport
        brand="Acme"
        currentPath="/chat"
        nav={[{ href: "/chat", label: "Chat" }]}
      >
        <div>Full-height sidebar chat</div>
      </AppShell>
    ));
    expect(sidebarShell.container.firstElementChild).toHaveClass("h-dvh", "overflow-hidden");
    expect(screen.getByRole("main")).toHaveClass("flex", "min-h-0", "flex-col", "overflow-hidden");
    sidebarShell.unmount();
  });
});

describe("Coordinated bottom insets, PageHeader, and MobileTopbar consistency", () => {
  it("composes --pelen-bottom-nav-inset and bottomOffset (including unitless zero handling) across ChatLauncher and Toaster", async () => {
    const [offset, setOffset] = createSignal<string | number | undefined>(48);

    const { unmount } = render(() => (
      <>
        <MobileBottomNav
          responsive={false}
          currentPath="/"
          nav={[{ href: "/", label: "Home", icon: IconCheck }]}
        />
        <ChatLauncher open={false} onOpen={vi.fn()} bottomOffset={offset()} />
        <Toaster placement="bottom-right" />
      </>
    ));

    const launcher = screen.getByRole("button", { name: "Open assistant" });
    expect(launcher).toHaveClass(
      "bottom-[calc(1rem+var(--pelen-bottom-nav-inset,0px)+var(--pelen-launcher-offset,0px))]",
    );
    expect(launcher.style.getPropertyValue("--pelen-launcher-offset")).toBe("48px");
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe(
      "calc(4rem + 48px)",
    );
    expect(document.documentElement.style.getPropertyValue("--pelen-bottom-nav-inset")).toBe(
      "calc(3.75rem + env(safe-area-inset-bottom, 0px))",
    );

    const region = await screen.findByRole("region");
    expect(region).toHaveClass(
      "bottom-[calc(1rem+var(--pelen-bottom-nav-inset,0px)+var(--pelen-launcher-inset,0px))]",
    );

    setOffset("2.5rem");
    expect(launcher.style.getPropertyValue("--pelen-launcher-offset")).toBe("2.5rem");
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe(
      "calc(4rem + 2.5rem)",
    );

    // Unitless zero strings must not produce invalid CSS calc(... + 0)
    setOffset("0");
    expect(launcher.style.getPropertyValue("--pelen-launcher-offset")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("4rem");

    setOffset("0.0");
    expect(launcher.style.getPropertyValue("--pelen-launcher-offset")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("4rem");

    setOffset(undefined);
    expect(launcher.style.getPropertyValue("--pelen-launcher-offset")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("4rem");

    unmount();
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("");
    expect(document.documentElement.style.getPropertyValue("--pelen-bottom-nav-inset")).toBe("");
  });

  it("renders full-width PageHeader default and flush variants with wrapping-compatible actions and MobileTopbar hideMenu", () => {
    const { container } = render(() => (
      <div>
        <MobileTopbar brand="Brand" hideMenu class="custom-topbar" actions={<Button>Act</Button>} />
        <PageHeader title="Default" actions={<Button>One</Button>} />
        <PageHeader title="Flush" description="Edge to edge" variant="flush" actions={<Button>Two</Button>} />
      </div>
    ));

    expect(screen.queryByRole("button", { name: "Open navigation" })).toBeNull();
    expect(container.querySelector("header")).toHaveClass("custom-topbar", "w-full", "shrink-0");

    const defaultHeader = screen.getByRole("heading", { name: "Default" }).closest("div.border-b");
    expect(defaultHeader).toHaveClass("w-full", "pb-4", "sm:flex-wrap");
    const defaultActions = screen.getByRole("button", { name: "One" }).parentElement;
    expect(defaultActions).toHaveClass("max-w-full", "flex-wrap");
    expect(defaultActions).not.toHaveClass("shrink-0");

    const flushHeader = screen.getByRole("heading", { name: "Flush" }).closest("div.border-b");
    expect(flushHeader).toHaveClass("w-full", "shrink-0", "bg-card/40", "px-4", "py-4", "md:px-6");
  });

  it("coordinates --pelen-chat-inset across AppShell (sidebar and header layouts), Toaster, and ChatLauncher", async () => {
    const media = mockDesktopMediaQuery(true);
    try {
      const [open, setOpen] = createSignal(false);
      const sidebarShell = render(() => (
        <>
          <AppShell
            layout="sidebar"
            brand="Acme"
            currentPath="/"
            nav={[{ href: "/", label: "Home" }]}
          >
            <div>Sidebar Content</div>
          </AppShell>
          <ChatLauncher open={open()} onOpen={() => setOpen(true)} />
          <ChatSidebar open={open()} mode="push" onClose={() => setOpen(false)}>
            Assistant
          </ChatSidebar>
          <Toaster placement="bottom-right" />
        </>
      ));

      expect(sidebarShell.container.firstElementChild).toHaveClass(
        "md:pr-[var(--pelen-chat-inset,0px)]",
        "md:transition-[padding-right]",
        "md:duration-[var(--pelen-chat-transition-duration,200ms)]",
        "md:ease-[var(--ease-out-expo)]",
      );
      expect(screen.getByRole("button", { name: "Open assistant" })).toHaveClass(
        "right-4",
        "md:right-[calc(1rem+var(--pelen-chat-inset,0px))]",
      );

      const toastRegion = await screen.findByRole("region");
      expect(toastRegion).toHaveClass(
        "right-4",
        "md:right-[calc(1rem+var(--pelen-chat-inset,0px))]",
      );

      setOpen(true);
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("420px");
      expect(screen.queryByRole("button", { name: "Open assistant" })).toBeNull();
      sidebarShell.unmount();
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("");

      const headerShell = render(() => (
        <>
          <AppShell
            layout="header"
            brand="Acme"
            currentPath="/"
            nav={[{ href: "/", label: "Home" }]}
          >
            <div>Header Content</div>
          </AppShell>
          <Toaster placement="top-right" />
        </>
      ));

      expect(headerShell.container.firstElementChild).toHaveClass(
        "md:pr-[var(--pelen-chat-inset,0px)]",
        "md:transition-[padding-right]",
        "md:duration-[var(--pelen-chat-transition-duration,200ms)]",
        "md:ease-[var(--ease-out-expo)]",
      );
      const topRightRegion = await screen.findByRole("region");
      expect(topRightRegion).toHaveClass(
        "top-4",
        "right-4",
        "md:right-[calc(1rem+var(--pelen-chat-inset,0px))]",
      );
      headerShell.unmount();
    } finally {
      media.restore();
    }
  });
});
