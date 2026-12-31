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
    document.body.style.overflow = "";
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

    // 1. Pull past maxWidth by 40px (half of 80px threshold) -> resistance zone, not armed, no floating pill
    fireEvent.pointerDown(sep, { clientX: 400, button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 440, pointerId: 1 });
    expect(aside).toHaveAttribute("data-popout-pulling", "true");
    expect(aside).not.toHaveAttribute("data-popout-armed");
    expect(aside.style.getPropertyValue("--pelen-sidebar-stretch")).not.toBe("");
    expect(screen.getByTestId("progress").textContent).toBe("0.50");
    expect(container.querySelector("[data-sidebar-popout-indicator]")).toBeNull();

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

    // 4. Pull past threshold (400 + 90 -> overshoot 90 >= 80) -> pops out as non-modal floating window!
    fireEvent.pointerDown(sep, { clientX: 400, button: 0, pointerId: 2 });
    fireEvent.pointerMove(window, { clientX: 490, pointerId: 2 });

    expect(vibrateMock).toHaveBeenCalledWith([10, 18, 14]);
    expect(onPoppedOutChange).toHaveBeenCalledWith(true);
    expect(aside).toHaveAttribute("data-popped-out", "true");
    expect(aside).toHaveAttribute("role", "dialog");
    expect(aside).not.toHaveAttribute("aria-modal");
    expect(screen.queryByRole("separator")).toBeNull();
    expect(container.querySelector("[data-sidebar-backdrop]")).toBeNull();
    expect(document.body.style.overflow).toBe("");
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
      <Sidebar mode="overlay" onClose={onClose} popOut={{ backdrop: true }} label="Floating">
        <Actions />
      </Sidebar>
    ));

    // Pop out via keyboard Enter on separator
    const sep = screen.getByRole("separator");
    fireEvent.keyDown(sep, { key: "Enter" });
    expect(screen.getByRole("dialog", { name: "Floating" })).toHaveAttribute("data-popped-out", "true");

    // Backdrop click docks back when backdrop: true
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
          backdrop: true,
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
          backdrop: true,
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

  it("uses inset-0 m-auto z-[51] fit-content layout without bleeding docked props.class or props.style into popped-out surface", () => {
    const { container } = render(() => (
      <Sidebar
        side="left"
        mode="inline"
        class="docked-only-class hidden xl:flex z-10"
        style={{ "background-color": "rgb(1, 2, 3)" }}
        defaultPoppedOut
        popOut={{
          backdrop: true,
          popupClass: "custom-popup-class",
          popupStyle: { "--pelen-sidebar-popup-width": "32rem" },
        }}
        label="Modal Surface"
      >
        <div>body</div>
      </Sidebar>
    ));

    const backdrop = container.querySelector("[data-sidebar-backdrop]") as HTMLElement;
    const dialog = screen.getByRole("dialog", { name: "Modal Surface" });
    expect(backdrop).toHaveClass("z-50", "motion-reduce:animate-none");
    expect(dialog).toHaveClass(
      "fixed",
      "inset-0",
      "z-[51]",
      "m-auto",
      "w-[var(--pelen-sidebar-popup-width,fit-content)]",
      "h-[var(--pelen-sidebar-popup-height,fit-content)]",
      "custom-popup-class",
    );
    expect(dialog).not.toHaveClass("docked-only-class", "hidden", "xl:flex", "z-10", "left-1/2", "-translate-x-1/2");
    expect(dialog.style.backgroundColor).toBe("");
    expect(dialog.style.getPropertyValue("--pelen-sidebar-popup-width")).toBe("32rem");
    // Built-in dock button renders in a non-overlapping flex header bar
    const header = container.querySelector("[data-sidebar-popup-header]") as HTMLElement;
    expect(header).not.toBeNull();
    expect(header).toHaveClass("shrink-0", "border-b");
    expect(header).not.toHaveClass("absolute");
  });

  it("scopes inline shrink-0 to the desktop breakpoint and keeps ChatSidebar popup sizing CSS-var driven", () => {
    const { unmount } = render(() => (
      <Sidebar side="left" mode="inline" desktopBreakpoint="lg" label="Inline LG">
        body
      </Sidebar>
    ));
    const aside = screen.getByRole("complementary", { name: "Inline LG" });
    expect(aside).toHaveClass("w-full", "lg:shrink-0", "lg:w-[var(--pelen-sidebar-width)]");
    expect(aside).not.toHaveClass("shrink-0");
    unmount();

    // ChatSidebar uses popupClass var() fallbacks instead of shadowing inline --pelen-sidebar-popup-width
    render(() => (
      <ChatSidebar open onClose={vi.fn()} popOut defaultPoppedOut>
        chat
      </ChatSidebar>
    ));
    const chatDialog = screen.getByRole("dialog", { name: "Assistant" });
    expect(chatDialog).toHaveClass(
      "w-[var(--pelen-sidebar-popup-width,min(92vw,44rem))]",
      "h-[var(--pelen-sidebar-popup-height,min(84dvh,46rem))]",
    );
    expect(chatDialog.style.getPropertyValue("--pelen-sidebar-popup-width")).toBe("");
    expect(chatDialog.style.getPropertyValue("--pelen-sidebar-popup-height")).toBe("");
  });

  it("suppresses CSS transition before measuring dock-back FLIP rect, restores it on finish, captures mid-FLIP rect before cancel, and drops stale controlled veto rect", async () => {
    let transitionAtMeasure = "";
    const animations: Array<{ cancel: ReturnType<typeof vi.fn>; onfinish: (() => void) | null; oncancel: (() => void) | null }> = [];
    const callOrder: string[] = [];

    const [popped, setPopped] = createSignal(false);
    let allowChange = true;
    const { unmount } = render(() => (
      <Sidebar
        side="left"
        style={{ transition: "width 200ms linear" }}
        popOut
        poppedOut={popped()}
        onPoppedOutChange={(next) => {
          if (allowChange) {
            setPopped(next);
          }
        }}
        label="FLIP Panel"
      >
        <div>body</div>
      </Sidebar>
    ));

    const el = screen.getByRole("complementary", { name: "FLIP Panel" });
    el.getBoundingClientRect = () => {
      callOrder.push("measure");
      transitionAtMeasure = el.style.transition;
      return new DOMRect(0, 0, 360, 700);
    };
    el.animate = vi.fn(() => {
      const anim = {
        cancel: vi.fn(() => {
          callOrder.push("cancel");
          anim.oncancel?.();
        }),
        onfinish: null as (() => void) | null,
        oncancel: null as (() => void) | null,
      };
      animations.push(anim);
      return anim as unknown as Animation;
    });

    // Pop out via separator Enter
    fireEvent.keyDown(screen.getByRole("separator"), { key: "Enter" });
    expect(animations).toHaveLength(1);
    expect(transitionAtMeasure).toBe("none");
    expect(el.style.transition).toBe("none");

    // Rapid toggle mid-FLIP (dock while first animation is still running)
    callOrder.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Dock sidebar" }));
    // Visual rect must be measured BEFORE canceling the in-flight animation
    expect(callOrder.indexOf("measure")).toBeLessThan(callOrder.indexOf("cancel"));
    expect(animations).toHaveLength(2);
    expect(transitionAtMeasure).toBe("none");

    // Finishing the dock-back animation restores the original transition
    animations[1]!.onfinish?.();
    expect(el.style.transition).toBe("width 200ms linear");

    // Controlled veto: parent ignores onPoppedOutChange -> stale rect cleared on microtask
    allowChange = false;
    fireEvent.keyDown(screen.getByRole("separator"), { key: "Enter" });
    expect(el).not.toHaveAttribute("data-popped-out");
    await Promise.resolve();
    // Now parent flips poppedOut directly without a fresh capture -> no stale animation runs
    setPopped(true);
    expect(animations).toHaveLength(2);
    unmount();
  });

  it("traps Tab focus inside popped-out dialog, restores focus on dock, and ref-counts body scroll lock", async () => {
    const user = userEvent.setup();
    document.body.style.overflow = "auto";
    const [firstPopped, setFirstPopped] = createSignal(false);
    const [secondPopped, setSecondPopped] = createSignal(false);

    const { unmount } = render(() => (
      <>
        <button type="button" onClick={() => setFirstPopped(true)}>
          Open First Pop
        </button>
        <Sidebar
          side="left"
          popOut={{ backdrop: true }}
          poppedOut={firstPopped()}
          onPoppedOutChange={setFirstPopped}
          label="First Dialog"
        >
          <div>
            <button type="button">First Action</button>
            <button type="button">Last Action</button>
          </div>
        </Sidebar>
        <Sidebar
          side="right"
          popOut={{ backdrop: true, hideDockButton: true }}
          poppedOut={secondPopped()}
          onPoppedOutChange={setSecondPopped}
          label="Empty Dialog"
        >
          <div>No focusable controls</div>
        </Sidebar>
      </>
    ));

    const trigger = screen.getByRole("button", { name: "Open First Pop" });
    trigger.focus();
    fireEvent.click(trigger);
    await Promise.resolve();

    expect(document.body.style.overflow).toBe("hidden");
    const dockBtn = screen.getByRole("button", { name: "Dock sidebar" });
    const lastAction = screen.getByRole("button", { name: "Last Action" });

    // Tab wraps from last focusable back to first (dock button)
    lastAction.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(dockBtn);

    // Shift+Tab wraps from first focusable back to last
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(lastAction);

    // Second popped-out dialog with zero focusables locks scroll (ref count = 2) and keeps focus on dialog
    setSecondPopped(true);
    await Promise.resolve();
    const emptyDialog = screen.getByRole("dialog", { name: "Empty Dialog" });
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(emptyDialog);

    // Docking second keeps body scroll locked (ref count = 1)
    setSecondPopped(false);
    expect(document.body.style.overflow).toBe("hidden");

    // Docking first via Dock button (which unmounts and would drop focus to body) restores overflow AND focus to external trigger
    await user.click(dockBtn);
    await Promise.resolve();
    expect(document.body.style.overflow).toBe("auto");
    expect(document.activeElement).toBe(trigger);

    // Keyboard Enter on separator restores focus to separator on Escape
    const firstSep = screen.getAllByRole("separator")[0]!;
    expect(firstSep).toHaveAttribute("aria-keyshortcuts", "Enter Space");
    firstSep.focus();
    fireEvent.keyDown(firstSep, { key: "Enter" });
    await Promise.resolve();
    fireEvent.keyDown(document, { key: "Escape" });
    await Promise.resolve();
    expect(document.activeElement).toBe(screen.getAllByRole("separator")[0]);

    unmount();
    expect(document.body.style.overflow).toBe("auto");
  });

  it("coordinates module-level Escape stack across multiple modals and docked overlays", () => {
    const onCloseOverlay1 = vi.fn();
    const onCloseOverlay2 = vi.fn();

    render(() => (
      <>
        <Sidebar mode="overlay" onClose={onCloseOverlay1} label="Overlay 1">
          o1
        </Sidebar>
        <Sidebar mode="overlay" onClose={onCloseOverlay2} popOut defaultPoppedOut label="Modal 1">
          m1
        </Sidebar>
        <Sidebar mode="overlay" onClose={vi.fn()} popOut defaultPoppedOut label="Modal 2">
          m2
        </Sidebar>
      </>
    ));

    // Escape 1: only docks topmost Modal 2
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("complementary", { name: "Modal 2" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Modal 1" })).toBeInTheDocument();
    expect(onCloseOverlay1).not.toHaveBeenCalled();
    expect(onCloseOverlay2).not.toHaveBeenCalled();

    // Escape 2: docks Modal 1 without closing docked overlays
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("complementary", { name: "Modal 1" })).toBeInTheDocument();
    expect(onCloseOverlay1).not.toHaveBeenCalled();
    expect(onCloseOverlay2).not.toHaveBeenCalled();

    // Escape 3: only closes the topmost docked overlay (Modal 1 became topmost when it docked)
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onCloseOverlay2).toHaveBeenCalledOnce();
    expect(onCloseOverlay1).not.toHaveBeenCalled();
  });

  it("supports pull feedback when resistance is 0 and cancels active drag on resize, mobile drop, collapse, or resizable=false", () => {
    const media = mockDesktopMediaQuery(true);
    try {
      const [resizable, setResizable] = createSignal(true);
      const [collapsed, setCollapsed] = createSignal(false);

      const { container, unmount } = render(() => (
        <Sidebar
          side="left"
          minWidth={260}
          maxWidth={400}
          defaultWidth={400}
          resizable={resizable()}
          collapsible
          collapsed={collapsed()}
          onCollapsedChange={setCollapsed}
          popOut={{ threshold: 80, resistance: 0 }}
          resizingDataAttr="customResizingAttr"
          label="Drag Guard"
        >
          body
        </Sidebar>
      ));

      const aside = screen.getByRole("complementary", { name: "Drag Guard" });
      const sep = screen.getByRole("separator");

      // resistance: 0 still exposes pulling/armed state without any floating pill indicator
      fireEvent.pointerDown(sep, { clientX: 400, button: 0, pointerId: 1 });
      expect(aside).toHaveAttribute("data-resizing", "true");
      expect(document.documentElement.dataset.customResizingAttr).toBe("true");
      fireEvent.pointerMove(window, { clientX: 472, pointerId: 1 });
      expect(aside).toHaveAttribute("data-popout-pulling", "true");
      expect(aside).toHaveAttribute("data-popout-armed", "true");
      expect(container.querySelector("[data-sidebar-popout-indicator]")).toBeNull();

      // Window resize cancels the active drag
      window.dispatchEvent(new Event("resize"));
      expect(aside).not.toHaveAttribute("data-resizing");
      expect(aside).not.toHaveAttribute("data-popout-pulling");
      expect(document.documentElement.dataset.customResizingAttr).toBeUndefined();

      // Dropping below desktop breakpoint cancels an active drag
      fireEvent.pointerDown(sep, { clientX: 400, button: 0, pointerId: 2 });
      expect(aside).toHaveAttribute("data-resizing", "true");
      media.setMatches(false);
      expect(aside).not.toHaveAttribute("data-resizing");
      media.setMatches(true);

      // Collapsing cancels an active drag
      fireEvent.pointerDown(screen.getByRole("separator"), { clientX: 400, button: 0, pointerId: 3 });
      expect(aside).toHaveAttribute("data-resizing", "true");
      setCollapsed(true);
      expect(aside).not.toHaveAttribute("data-resizing");
      setCollapsed(false);

      // Setting resizable=false cancels an active drag
      fireEvent.pointerDown(screen.getByRole("separator"), { clientX: 400, button: 0, pointerId: 4 });
      expect(aside).toHaveAttribute("data-resizing", "true");
      setResizable(false);
      expect(aside).not.toHaveAttribute("data-resizing");
      unmount();
    } finally {
      media.restore();
    }
  });

  it("resets internalPoppedOut when open toggles false->true or popOut toggles true->false->true, and guards duplicate setCollapsed", () => {
    const onCollapsedChange = vi.fn();
    let ctx: SidebarContextValue | undefined;
    function Probe() {
      ctx = useSidebar();
      return <div>probe</div>;
    }

    const [open, setOpen] = createSignal(true);
    const [popOutEnabled, setPopOutEnabled] = createSignal(true);

    render(() => (
      <Sidebar
        open={open()}
        popOut={popOutEnabled()}
        collapsible
        onCollapsedChange={onCollapsedChange}
        label="Resettable"
      >
        <Probe />
      </Sidebar>
    ));

    // Guard duplicate setCollapsed calls
    ctx?.setCollapsed(false);
    expect(onCollapsedChange).not.toHaveBeenCalled();
    ctx?.setCollapsed(true);
    ctx?.setCollapsed(true);
    expect(onCollapsedChange).toHaveBeenCalledTimes(1);
    ctx?.setCollapsed(false);

    // Pop out -> close -> reopen starts docked
    ctx?.popOut();
    expect(screen.getByRole("dialog", { name: "Resettable" })).toBeInTheDocument();
    setOpen(false);
    setOpen(true);
    expect(screen.getByRole("complementary", { name: "Resettable" })).toBeInTheDocument();

    // Pop out -> disable popOut -> re-enable popOut starts docked
    ctx?.popOut();
    expect(screen.getByRole("dialog", { name: "Resettable" })).toBeInTheDocument();
    setPopOutEnabled(false);
    expect(screen.getByRole("complementary", { name: "Resettable" })).toBeInTheDocument();
    setPopOutEnabled(true);
    expect(screen.getByRole("complementary", { name: "Resettable" })).toBeInTheDocument();
  });

  it("supports dragging the floating window via built-in or custom drag handle, clamping to viewport, and drag-to-dock on left and right edges", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });

    const { container, unmount } = render(() => (
      <Sidebar side="left" popOut defaultPoppedOut label="Draggable Left">
        <div>
          <button type="button">Body Button</button>
        </div>
      </Sidebar>
    ));

    const dialog = screen.getByRole("dialog", { name: "Draggable Left" });
    dialog.getBoundingClientRect = () => new DOMRect(440, 150, 400, 500);

    // No backdrop, no aria-modal, no scroll lock by default
    expect(container.querySelector("[data-sidebar-backdrop]")).toBeNull();
    expect(dialog).not.toHaveAttribute("aria-modal");
    expect(document.body.style.overflow).toBe("");

    // Clicking the Dock button inside the drag handle does NOT start a floating drag
    const dockBtn = screen.getByRole("button", { name: "Dock sidebar" });
    fireEvent.pointerDown(dockBtn, { clientX: 800, clientY: 165, button: 0, pointerId: 1 });
    expect(dialog).not.toHaveAttribute("data-floating-dragging");

    // Dragging the built-in popup header moves the window via translate3d and clamps to viewport
    const header = container.querySelector("[data-sidebar-popup-header]") as HTMLElement;
    expect(header).toHaveAttribute("data-sidebar-drag-handle");
    fireEvent.pointerDown(header, { clientX: 500, clientY: 170, button: 0, pointerId: 2 });
    expect(dialog).toHaveAttribute("data-floating-dragging", "true");
    fireEvent.pointerMove(window, { clientX: 700, clientY: 250, pointerId: 2 });
    expect(dialog.style.transform).toBe("translate3d(640px, 230px, 0px)");
    expect(dialog).not.toHaveAttribute("data-dock-zone");

    // Clamp past bottom-right viewport edge (vw=1280, winW=400 -> maxX=880; vh=800, winH=500 -> maxY=300)
    fireEvent.pointerMove(window, { clientX: 2000, clientY: 2000, pointerId: 2 });
    expect(dialog.style.transform).toBe("translate3d(880px, 300px, 0px)");
    fireEvent.pointerUp(window, { pointerId: 2 });
    expect(dialog).not.toHaveAttribute("data-floating-dragging");
    expect(dialog).toHaveAttribute("data-popped-out", "true");

    // Drag near left screen edge -> activates magnetic dock zone, and releasing docks back!
    fireEvent.pointerDown(header, { clientX: 900, clientY: 320, button: 0, pointerId: 3 });
    fireEvent.pointerMove(window, { clientX: 20, clientY: 320, pointerId: 3 });
    expect(dialog).toHaveAttribute("data-dock-zone", "true");
    const dockZone = container.querySelector("[data-sidebar-dock-zone]");
    expect(dockZone).not.toBeNull();
    expect(dockZone).toHaveAttribute("data-side", "left");
    fireEvent.pointerUp(window, { pointerId: 3 });

    expect(screen.getByRole("complementary", { name: "Draggable Left" })).not.toHaveAttribute(
      "data-popped-out",
    );
    expect(container.querySelector("[data-sidebar-dock-zone]")).toBeNull();
    unmount();

    // Right side + custom dragHandle selector + drag-to-dock on right edge
    const { container: c2 } = render(() => (
      <Sidebar
        side="right"
        popOut={{ hideDockButton: true, dragHandle: ".custom-titlebar" }}
        defaultPoppedOut
        label="Draggable Right"
      >
        <div class="custom-titlebar">Custom Handle</div>
      </Sidebar>
    ));
    const rightDialog = screen.getByRole("dialog", { name: "Draggable Right" });
    rightDialog.getBoundingClientRect = () => new DOMRect(400, 150, 400, 500);
    const customHandle = c2.querySelector(".custom-titlebar") as HTMLElement;
    fireEvent.pointerDown(customHandle, { clientX: 600, clientY: 170, button: 0, pointerId: 4 });
    fireEvent.pointerMove(window, { clientX: 1260, clientY: 170, pointerId: 4 });
    expect(rightDialog).toHaveAttribute("data-dock-zone", "true");
    expect(c2.querySelector('[data-sidebar-dock-zone][data-side="right"]')).not.toBeNull();
    fireEvent.pointerUp(window, { pointerId: 4 });
    expect(screen.getByRole("complementary", { name: "Draggable Right" })).not.toHaveAttribute(
      "data-popped-out",
    );
  });

  it("supports opt-in floating window resizing from edges and corners when popOut.resizable is true", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });

    // Disabled by default
    const { container: c1, unmount: unmount1 } = render(() => (
      <Sidebar popOut defaultPoppedOut label="Fixed Floating">
        <div>body</div>
      </Sidebar>
    ));
    expect(c1.querySelector("[data-sidebar-resize-handle]")).toBeNull();
    unmount1();

    // Enabled when popOut.resizable is true
    const { container } = render(() => (
      <Sidebar
        side="left"
        minWidth={260}
        popOut={{ resizable: true }}
        defaultPoppedOut
        label="Resizable Floating"
      >
        <div>body</div>
      </Sidebar>
    ));

    const dialog = screen.getByRole("dialog", { name: "Resizable Floating" });
    dialog.getBoundingClientRect = () => new DOMRect(300, 100, 420, 460);
    expect(dialog).toHaveAttribute("data-floating-resizable", "true");

    const seHandle = container.querySelector('[data-sidebar-resize-handle="se"]') as HTMLElement;
    expect(seHandle).not.toBeNull();

    // Grow width (+120) and height (+80) from bottom-right corner
    fireEvent.pointerDown(seHandle, { clientX: 720, clientY: 560, button: 0, pointerId: 1 });
    expect(dialog).toHaveAttribute("data-floating-resizing", "true");
    fireEvent.pointerMove(window, { clientX: 840, clientY: 640, pointerId: 1 });
    expect(dialog.style.width).toBe("540px");
    expect(dialog.style.height).toBe("540px");
    expect(dialog.style.transform).toBe("translate3d(300px, 100px, 0px)");

    // Shrink below minimum clamps to minWidth (260) and minHeight (200)
    fireEvent.pointerMove(window, { clientX: 350, clientY: 150, pointerId: 1 });
    expect(dialog.style.width).toBe("260px");
    expect(dialog.style.height).toBe("200px");
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(dialog).not.toHaveAttribute("data-floating-resizing");

    // Resize from north-west corner adjusts both position and size
    const nwHandle = container.querySelector('[data-sidebar-resize-handle="nw"]') as HTMLElement;
    fireEvent.pointerDown(nwHandle, { clientX: 300, clientY: 100, button: 0, pointerId: 2 });
    fireEvent.pointerMove(window, { clientX: 250, clientY: 60, pointerId: 2 });
    expect(dialog.style.transform).toBe("translate3d(250px, 60px, 0px)");
    expect(dialog.style.width).toBe("310px");
    expect(dialog.style.height).toBe("240px");
    fireEvent.pointerUp(window, { pointerId: 2 });

    // Docking resets floating size/position
    fireEvent.click(screen.getByRole("button", { name: "Dock sidebar" }));
    const docked = screen.getByRole("complementary", { name: "Resizable Floating" });
    expect(docked.style.transform).toBe("");
    expect(docked.style.height).toBe("");
  });
});
