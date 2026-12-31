import { fireEvent, render, screen } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal, onCleanup, onMount } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatSidebar } from "../../src/ui/chat/chat-sidebar.js";
import {
  clampSidebarWidth,
  Sidebar,
  useSidebar,
  type SidebarContextValue,
  type SidebarMode,
} from "../../src/ui/shell/sidebar.js";
import { mockDesktopMediaQuery, mockMatchMedia, REDUCED_MOTION_QUERY } from "./helpers/match-media.js";

describe("clampSidebarWidth", () => {
  it("clamps to min, max, viewport ratio, and handles non-finite inputs", () => {
    expect(clampSidebarWidth(400, 260, 640, 1280)).toBe(400);
    expect(clampSidebarWidth(120, 260, 640, 1280)).toBe(260);
    expect(clampSidebarWidth(900, 260, 640, 1280)).toBe(640);
    expect(clampSidebarWidth(900, 260, 640, 800)).toBe(600);
    expect(clampSidebarWidth(900, 260, 640, 800, 0.5)).toBe(400);
    expect(clampSidebarWidth(312.6, 260, 640, 1280)).toBe(313);
    expect(clampSidebarWidth(Number.NaN, 260, 640, 1280)).toBe(260);
    expect(clampSidebarWidth(Number.POSITIVE_INFINITY, 260, 640, 1280)).toBe(640);
    expect(clampSidebarWidth(Number.NEGATIVE_INFINITY, 260, 640, 1280)).toBe(260);
    expect(clampSidebarWidth(9999, Number.NaN, Number.NaN, Number.NaN, Number.NaN)).toBe(640);
    expect(clampSidebarWidth(9999, 260, 640, 200)).toBe(260);
  });
});

describe("Sidebar", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1600 });
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    document.documentElement.style.removeProperty("--pelen-sidebar-inset");
    document.documentElement.style.removeProperty("--pelen-chat-inset");
    delete document.documentElement.dataset.pelenSidebarResizing;
    delete document.documentElement.dataset.pelenChatResizing;
  });

  it("returns undefined from useSidebar outside a Sidebar", () => {
    let seen: SidebarContextValue | undefined = {} as SidebarContextValue;
    function Probe() {
      seen = useSidebar();
      return null;
    }
    render(() => <Probe />);
    expect(seen).toBeUndefined();
  });

  it("renders left and right sides, modes, breakpoints, and landmark naming", () => {
    const { container, unmount } = render(() => (
      <Sidebar side="left" mode="inline" label="Inspector">
        <div>left body</div>
      </Sidebar>
    ));
    const leftAside = screen.getByRole("complementary", { name: "Inspector" });
    expect(container.firstElementChild).toBe(leftAside);
    expect(leftAside).toHaveAttribute("data-side", "left");
    expect(leftAside).toHaveAttribute("data-mode", "inline");
    expect(leftAside).toHaveClass("relative", "border-r", "md:w-[var(--pelen-sidebar-width)]");
    expect(leftAside).toHaveStyle({ "--pelen-sidebar-width": "360px" });
    const leftSep = screen.getByRole("separator", { name: "Resize sidebar" });
    expect(leftSep).toHaveClass("right-0", "translate-x-1/2", "md:flex");
    unmount();

    const { unmount: unmountRight } = render(() => (
      <>
        <h2 id="panel-title">Properties</h2>
        <Sidebar side="right" mode="overlay" desktopBreakpoint="lg" labelledBy="panel-title">
          <div>right body</div>
        </Sidebar>
      </>
    ));
    const rightAside = screen.getByRole("complementary", { name: "Properties" });
    expect(rightAside).toHaveAttribute("data-side", "right");
    expect(rightAside).toHaveAttribute("data-mode", "overlay");
    expect(rightAside).toHaveClass("fixed", "right-0", "border-l", "shadow-xl", "lg:w-[var(--pelen-sidebar-width)]");
    const rightSep = screen.getByRole("separator");
    expect(rightSep).toHaveClass("left-0", "-translate-x-1/2", "lg:flex");
    unmountRight();
  });

  it("renders nothing when open is false and omits separator when resizable is false", () => {
    const { container, unmount } = render(() => (
      <Sidebar open={false} label="Hidden">
        body
      </Sidebar>
    ));
    expect(container).toBeEmptyDOMElement();
    unmount();

    render(() => (
      <Sidebar resizable={false} label="Static">
        body
      </Sidebar>
    ));
    expect(screen.getByRole("complementary", { name: "Static" })).toBeInTheDocument();
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("resizes by pointer drag and keyboard on left and right sides, respects maxViewportRatio, resets on double click, and persists only with storageKey", () => {
    // Left side without storageKey: no persistence
    const { unmount } = render(() => (
      <Sidebar side="left" minWidth={240} maxWidth={600} defaultWidth={320} maxViewportRatio={0.5}>
        body
      </Sidebar>
    ));
    const sepLeft = screen.getByRole("separator");
    expect(sepLeft).toHaveAttribute("aria-valuenow", "320");
    // Dragging RIGHT grows a left sidebar
    fireEvent.pointerDown(sepLeft, { clientX: 320, button: 0, pointerId: 1 });
    expect(document.documentElement.dataset.pelenSidebarResizing).toBe("true");
    fireEvent.pointerMove(window, { clientX: 420, pointerId: 1 });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(document.documentElement.dataset.pelenSidebarResizing).toBeUndefined();
    expect(sepLeft).toHaveAttribute("aria-valuenow", "420");
    expect(localStorage.length).toBe(0);

    // Keyboard on left side: ArrowRight grows, ArrowLeft shrinks
    fireEvent.keyDown(sepLeft, { key: "ArrowRight" });
    expect(sepLeft).toHaveAttribute("aria-valuenow", "436");
    fireEvent.keyDown(sepLeft, { key: "ArrowLeft", shiftKey: true });
    expect(sepLeft).toHaveAttribute("aria-valuenow", "372");
    fireEvent.keyDown(sepLeft, { key: "End" });
    expect(sepLeft).toHaveAttribute("aria-valuenow", "600");
    fireEvent.keyDown(sepLeft, { key: "Home" });
    expect(sepLeft).toHaveAttribute("aria-valuenow", "240");
    fireEvent.doubleClick(sepLeft);
    expect(sepLeft).toHaveAttribute("aria-valuenow", "320");
    unmount();

    // Right side with storageKey & viewport ratio clamp (800 * 0.5 = 400)
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
    render(() => (
      <Sidebar
        side="right"
        minWidth={240}
        maxWidth={600}
        defaultWidth={320}
        maxViewportRatio={0.5}
        storageKey="my-right-sidebar"
      >
        body
      </Sidebar>
    ));
    const sepRight = screen.getByRole("separator");
    expect(sepRight).toHaveAttribute("aria-valuemax", "400");
    // Dragging LEFT grows a right sidebar
    fireEvent.pointerDown(sepRight, { clientX: 500, button: 0, pointerId: 2 });
    fireEvent.pointerMove(window, { clientX: 450, pointerId: 2 });
    fireEvent.pointerUp(window, { pointerId: 2 });
    expect(sepRight).toHaveAttribute("aria-valuenow", "370");
    expect(localStorage.getItem("my-right-sidebar")).toBe("370");
    fireEvent.keyDown(sepRight, { key: "ArrowLeft" });
    expect(sepRight).toHaveAttribute("aria-valuenow", "386");
    expect(localStorage.getItem("my-right-sidebar")).toBe("386");
  });

  it("supports collapsible rail (uncontrolled, persisted, controlled, and custom collapsedContent)", async () => {
    const user = userEvent.setup();
    const onCollapsedChange = vi.fn();

    function InnerControls() {
      const ctx = useSidebar();
      return (
        <button type="button" onClick={() => ctx?.setCollapsed(true)}>
          Collapse me
        </button>
      );
    }

    const { container, unmount } = render(() => (
      <Sidebar
        collapsible
        collapsedStorageKey="sidebar-collapsed-key"
        onCollapsedChange={onCollapsedChange}
        label="Explorer"
      >
        <InnerControls />
      </Sidebar>
    ));

    const aside = screen.getByRole("complementary", { name: "Explorer" });
    expect(aside).not.toHaveAttribute("data-collapsed");
    expect(screen.getByRole("separator")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Collapse me" }));
    expect(aside).toHaveAttribute("data-collapsed", "true");
    expect(aside).toHaveClass("w-11");
    expect(screen.queryByRole("separator")).toBeNull();
    expect(localStorage.getItem("sidebar-collapsed-key")).toBe("true");
    expect(onCollapsedChange).toHaveBeenCalledWith(true);
    expect(await axe(container)).toHaveNoViolations();

    // Expand via default rail button
    await user.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(aside).not.toHaveAttribute("data-collapsed");
    expect(localStorage.getItem("sidebar-collapsed-key")).toBe("false");
    expect(screen.getByRole("button", { name: "Collapse me" })).toBeInTheDocument();
    unmount();

    // Controlled collapsed + custom collapsedContent
    const [collapsed, setCollapsed] = createSignal(true);
    render(() => (
      <Sidebar
        collapsible
        collapsed={collapsed()}
        onCollapsedChange={setCollapsed}
        collapsedContent={<button type="button" onClick={() => setCollapsed(false)}>Custom Expand</button>}
        label="Custom Rail"
      >
        <div>Expanded Body</div>
      </Sidebar>
    ));
    expect(screen.queryByText("Expanded Body")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Custom Expand" }));
    expect(screen.getByText("Expanded Body")).toBeInTheDocument();
  });

  it("disables popOut by default on both Sidebar and ChatSidebar", () => {
    const { unmount } = render(() => (
      <Sidebar side="left" minWidth={260} maxWidth={400} defaultWidth={380} label="Plain">
        content
      </Sidebar>
    ));
    const sep = screen.getByRole("separator");
    fireEvent.pointerDown(sep, { clientX: 380, button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 700, pointerId: 1 });
    const aside = screen.getByRole("complementary", { name: "Plain" });
    expect(aside).not.toHaveAttribute("data-popout-pulling");
    expect(aside).not.toHaveAttribute("data-popped-out");
    expect(sep).toHaveAttribute("aria-valuenow", "400");
    fireEvent.pointerUp(window, { pointerId: 1 });

    // Enter/Space does not pop out when disabled
    const enterEv = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    sep.dispatchEvent(enterEv);
    expect(enterEv.defaultPrevented).toBe(false);
    expect(aside).not.toHaveAttribute("data-popped-out");
    unmount();

    render(() => (
      <ChatSidebar open onClose={vi.fn()} maxWidth={500} defaultWidth={480}>
        chat content
      </ChatSidebar>
    ));
    const chatSep = screen.getByRole("separator");
    fireEvent.pointerDown(chatSep, { clientX: 1000, button: 0, pointerId: 2 });
    fireEvent.pointerMove(window, { clientX: 500, pointerId: 2 });
    const chatAside = screen.getByRole("complementary", { name: "Assistant" });
    expect(chatAside).not.toHaveAttribute("data-popped-out");
    expect(chatSep).toHaveAttribute("aria-valuenow", "500");
    fireEvent.pointerUp(window, { pointerId: 2 });
  });

  it("supports pull-to-pop-out physics on left side: resistance, snap-back before threshold, snap-off past threshold, haptic, FLIP, and state preservation", async () => {
    const vibrateMock = vi.fn(() => true);
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrateMock });

    const animateMock = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);
    const onPoppedOutChange = vi.fn();
    let mountCount = 0;
    let unmountCount = 0;
    let latestCtx: SidebarContextValue | undefined;

    function StatefulChild() {
      latestCtx = useSidebar();
      const [draft, setDraft] = createSignal("");
      onMount(() => {
        mountCount += 1;
      });
      onCleanup(() => {
        unmountCount += 1;
      });
      return (
        <div>
          <input
            aria-label="Draft note"
            value={draft()}
            onInput={(e) => setDraft(e.currentTarget.value)}
          />
          <span data-testid="progress">{latestCtx?.popOutProgress().toFixed(2)}</span>
        </div>
      );
    }

    const { container } = render(() => (
      <Sidebar
        side="left"
        minWidth={260}
        maxWidth={400}
        defaultWidth={400}
        storageKey="left-popout-width"
        popOut={{ threshold: 80, resistance: 20 }}
        onPoppedOutChange={onPoppedOutChange}
        label="Notes"
      >
        <StatefulChild />
      </Sidebar>
    ));

    const aside = screen.getByRole("complementary", { name: "Notes" });
    aside.animate = animateMock;
    aside.getBoundingClientRect = () => new DOMRect(0, 0, 400, 800);

    // Type into child input to prove state survives pop-out and dock-back
    const input = screen.getByRole("textbox", { name: "Draft note" }) as HTMLInputElement;
    fireEvent.input(input, { target: { value: "keep me alive" } });
    expect(input.value).toBe("keep me alive");
    expect(mountCount).toBe(1);

    const sep = screen.getByRole("separator");

    // 1. Pull past maxWidth by 40px (half of 80px threshold) -> resistance zone, not armed
    fireEvent.pointerDown(sep, { clientX: 400, button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 440, pointerId: 1 });
    expect(aside).toHaveAttribute("data-popout-pulling", "true");
    expect(aside).not.toHaveAttribute("data-popout-armed");
    expect(aside.style.getPropertyValue("--pelen-sidebar-stretch")).not.toBe("");
    expect(screen.getByTestId("progress").textContent).toBe("0.50");
    expect(container.querySelector("[data-sidebar-popout-indicator]")).not.toBeNull();

    // 2. Pull to 72px (90% >= 85%) -> armed!
    fireEvent.pointerMove(window, { clientX: 472, pointerId: 1 });
    expect(aside).toHaveAttribute("data-popout-armed", "true");
    expect(screen.getByTestId("progress").textContent).toBe("0.90");

    // 3. Release BEFORE threshold -> springs back, stays docked, persists maxWidth
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(aside).not.toHaveAttribute("data-popout-pulling");
    expect(aside).not.toHaveAttribute("data-popout-armed");
    expect(aside).not.toHaveAttribute("data-popped-out");
    expect(screen.getByTestId("progress").textContent).toBe("0.00");
    expect(localStorage.getItem("left-popout-width")).toBe("400");
    expect(vibrateMock).not.toHaveBeenCalled();

    // 4. Pull past threshold (400 + 90 -> overshoot 90 >= 80) -> pops out!
    fireEvent.pointerDown(sep, { clientX: 400, button: 0, pointerId: 2 });
    fireEvent.pointerMove(window, { clientX: 490, pointerId: 2 });

    expect(vibrateMock).toHaveBeenCalledWith([10, 18, 14]);
    expect(onPoppedOutChange).toHaveBeenCalledWith(true);
    expect(aside).toHaveAttribute("data-popped-out", "true");
    expect(aside).toHaveAttribute("role", "dialog");
    expect(aside).toHaveAttribute("aria-modal", "true");
    expect(screen.queryByRole("separator")).toBeNull();
    expect(container.querySelector("[data-sidebar-backdrop]")).not.toBeNull();
    expect(animateMock).toHaveBeenCalledOnce();
    // Child component stayed mounted and preserved its input value!
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);
    expect((screen.getByRole("textbox", { name: "Draft note" }) as HTMLInputElement).value).toBe(
      "keep me alive",
    );
    expect(await axe(container)).toHaveNoViolations();

    // 5. Dock back via built-in dock button
    const dockBtn = screen.getByRole("button", { name: "Dock sidebar" });
    fireEvent.click(dockBtn);
    expect(onPoppedOutChange).toHaveBeenCalledWith(false);
    expect(aside).not.toHaveAttribute("data-popped-out");
    expect(aside).toHaveAttribute("role", "complementary");
    expect(container.querySelector("[data-sidebar-backdrop]")).toBeNull();
    expect(container.firstElementChild).toBe(aside);
    expect(animateMock).toHaveBeenCalledTimes(2);
    // Child STILL never unmounted or remounted!
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);
    expect((screen.getByRole("textbox", { name: "Draft note" }) as HTMLInputElement).value).toBe(
      "keep me alive",
    );
  });

  it("supports pull-to-pop-out on right side, skips FLIP under reduced motion, and respects haptic: false", () => {
    const reducedMedia = mockMatchMedia(REDUCED_MOTION_QUERY, true);
    const vibrateMock = vi.fn(() => true);
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrateMock });
    const animateMock = vi.fn(() => ({ cancel: vi.fn() }) as unknown as Animation);

    try {
      const { unmount } = render(() => (
        <Sidebar
          side="right"
          minWidth={260}
          maxWidth={400}
          defaultWidth={400}
          popOut={{ threshold: 80, haptic: false }}
          label="Right Panel"
        >
          body
        </Sidebar>
      ));

      const aside = screen.getByRole("complementary", { name: "Right Panel" });
      aside.animate = animateMock;
      aside.getBoundingClientRect = () => new DOMRect(1200, 0, 400, 800);

      const sep = screen.getByRole("separator");
      // Right side grows when dragging LEFT (clientX decreases)
      fireEvent.pointerDown(sep, { clientX: 1200, button: 0, pointerId: 1 });
      fireEvent.pointerMove(window, { clientX: 1150, pointerId: 1 });
      expect(aside).toHaveAttribute("data-popout-pulling", "true");

      // Cross threshold (overshoot 90 >= 80)
      fireEvent.pointerMove(window, { clientX: 1110, pointerId: 1 });
      expect(aside).toHaveAttribute("data-popped-out", "true");
      expect(vibrateMock).not.toHaveBeenCalled();
      expect(animateMock).not.toHaveBeenCalled();
      unmount();
    } finally {
      reducedMedia.restore();
    }
  });

  it("docks via backdrop click, Escape (without calling onClose), and useSidebar().dock(), and respects dockOnBackdropClick/dockOnEscape/hideDockButton", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    let ctx: SidebarContextValue | undefined;

    function Actions() {
      ctx = useSidebar();
      return (
        <div>
          <button type="button" onClick={() => ctx?.popOut()}>
            Pop out
          </button>
          <button type="button" onClick={() => ctx?.dock()}>
            Dock via hook
          </button>
        </div>
      );
    }

    const { container, unmount } = render(() => (
      <Sidebar mode="overlay" onClose={onClose} popOut label="Floating">
        <Actions />
      </Sidebar>
    ));

    // Pop out via keyboard Enter on separator
    const sep = screen.getByRole("separator");
    fireEvent.keyDown(sep, { key: "Enter" });
    expect(screen.getByRole("dialog", { name: "Floating" })).toHaveAttribute("data-popped-out", "true");

    // Backdrop click docks back
    const backdrop = container.querySelector("[data-sidebar-backdrop]") as HTMLElement;
    await user.click(backdrop);
    expect(screen.getByRole("complementary", { name: "Floating" })).not.toHaveAttribute("data-popped-out");

    // Pop out via Space on separator
    fireEvent.keyDown(screen.getByRole("separator"), { key: " " });
    expect(screen.getByRole("dialog", { name: "Floating" })).toHaveAttribute("data-popped-out", "true");

    // First Escape docks back WITHOUT calling onClose
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("complementary", { name: "Floating" })).not.toHaveAttribute("data-popped-out");
    expect(onClose).not.toHaveBeenCalled();

    // Second Escape (now docked in overlay mode) calls onClose
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
    onClose.mockClear();

    // Pop out and dock via useSidebar().dock()
    await user.click(screen.getByRole("button", { name: "Pop out" }));
    expect(ctx?.poppedOut()).toBe(true);
    await user.click(screen.getByRole("button", { name: "Dock via hook" }));
    expect(ctx?.poppedOut()).toBe(false);
    unmount();

    // Verify dockOnBackdropClick: false, dockOnEscape: false, hideDockButton: true
    const { container: c2 } = render(() => (
      <Sidebar
        mode="overlay"
        onClose={onClose}
        defaultPoppedOut
        popOut={{
          dockOnBackdropClick: false,
          dockOnEscape: false,
          hideDockButton: true,
        }}
        label="Locked Popup"
      >
        <div>content</div>
      </Sidebar>
    ));
    expect(screen.getByRole("dialog", { name: "Locked Popup" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dock sidebar" })).toBeNull();
    await user.click(c2.querySelector("[data-sidebar-backdrop]") as HTMLElement);
    expect(screen.getByRole("dialog", { name: "Locked Popup" })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Locked Popup" })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("applies custom popupClass, popupStyle, backdropClass, and CSS custom properties when popped out", () => {
    const { container } = render(() => (
      <Sidebar
        defaultPoppedOut
        popOut={{
          popupClass: "w-[48rem] rounded-2xl",
          popupStyle: {
            "--pelen-sidebar-popup-max-width": "60rem",
            "--pelen-sidebar-popup-height": "36rem",
          },
          backdropClass: "bg-black/75",
        }}
        label="Styled Popup"
      >
        body
      </Sidebar>
    ));

    const dialog = screen.getByRole("dialog", { name: "Styled Popup" });
    expect(dialog).toHaveClass("w-[48rem]", "rounded-2xl");
    expect(dialog.style.getPropertyValue("--pelen-sidebar-popup-max-width")).toBe("60rem");
    expect(dialog.style.getPropertyValue("--pelen-sidebar-popup-height")).toBe("36rem");
    expect(container.querySelector("[data-sidebar-backdrop]")).toHaveClass("bg-black/75");
  });

  it("withdraws push insetCssVar while popped out or collapsed and restores it on dock or expand", async () => {
    const user = userEvent.setup();
    const media = mockDesktopMediaQuery(true);
    try {
      const [mode, setMode] = createSignal<SidebarMode>("push");
      const [poppedOut, setPoppedOut] = createSignal(false);
      const [collapsed, setCollapsed] = createSignal(false);

      const { unmount } = render(() => (
        <Sidebar
          side="right"
          mode={mode()}
          defaultWidth={380}
          insetCssVar="--pelen-sidebar-inset"
          collapsible
          collapsed={collapsed()}
          onCollapsedChange={setCollapsed}
          popOut
          poppedOut={poppedOut()}
          onPoppedOutChange={setPoppedOut}
          label="Push Panel"
        >
          body
        </Sidebar>
      ));

      expect(document.documentElement.style.getPropertyValue("--pelen-sidebar-inset")).toBe("380px");

      // Popping out withdraws the inset
      setPoppedOut(true);
      expect(document.documentElement.style.getPropertyValue("--pelen-sidebar-inset")).toBe("");

      // Docking restores the inset
      await user.click(screen.getByRole("button", { name: "Dock sidebar" }));
      expect(document.documentElement.style.getPropertyValue("--pelen-sidebar-inset")).toBe("380px");

      // Collapsing withdraws the inset
      setCollapsed(true);
      expect(document.documentElement.style.getPropertyValue("--pelen-sidebar-inset")).toBe("");

      // Expanding restores the inset
      setCollapsed(false);
      expect(document.documentElement.style.getPropertyValue("--pelen-sidebar-inset")).toBe("380px");

      // Switching to inline clears the inset
      setMode("inline");
      expect(document.documentElement.style.getPropertyValue("--pelen-sidebar-inset")).toBe("");
      unmount();
    } finally {
      media.restore();
    }
  });

  it("supports opt-in popOut on ChatSidebar with header dock button, inset withdrawal, and axe compliance", async () => {
    const user = userEvent.setup();
    const media = mockDesktopMediaQuery(true);
    try {
      const onClose = vi.fn();
      const { container, unmount } = render(() => (
        <ChatSidebar open mode="push" onClose={onClose} popOut maxWidth={500} defaultWidth={500}>
          <input aria-label="Chat draft" />
        </ChatSidebar>
      ));

      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("500px");
      const draft = screen.getByRole("textbox", { name: "Chat draft" }) as HTMLInputElement;
      fireEvent.input(draft, { target: { value: "hello assistant" } });

      // Pull past threshold on right-docked ChatSidebar (clientX moves left by 100px)
      const sep = screen.getByRole("separator", { name: "Resize assistant" });
      fireEvent.pointerDown(sep, { clientX: 1000, button: 0, pointerId: 1 });
      fireEvent.pointerMove(window, { clientX: 900, pointerId: 1 });

      const dialog = screen.getByRole("dialog", { name: "Assistant" });
      expect(dialog).toHaveAttribute("data-popped-out", "true");
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("");
      expect((screen.getByRole("textbox", { name: "Chat draft" }) as HTMLInputElement).value).toBe(
        "hello assistant",
      );
      // Integrated dock button in header (not duplicated floating corner pill)
      expect(screen.getAllByRole("button", { name: "Dock sidebar" })).toHaveLength(1);
      expect(container.querySelector("[data-sidebar-dock-button]")).toBeNull();
      expect(await axe(container)).toHaveNoViolations();

      // Dock back restores --pelen-chat-inset
      await user.click(screen.getByRole("button", { name: "Dock sidebar" }));
      expect(screen.getByRole("complementary", { name: "Assistant" })).toBeInTheDocument();
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("500px");
      expect(onClose).not.toHaveBeenCalled();
      unmount();
    } finally {
      media.restore();
    }
  });
});
