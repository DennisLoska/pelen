import { fireEvent, render, screen } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatLauncher, type ChatLauncherPosition } from "../../src/ui/chat/chat-launcher.js";
import { ChatSidebar } from "../../src/ui/chat/chat-sidebar.js";

const DESKTOP_MEDIA_QUERY = "(min-width: 48rem)";

function mockDesktopMediaQuery(initialMatches: boolean) {
  const original = window.matchMedia;
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  window.matchMedia = ((query: string) => ({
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
  }) as unknown as MediaQueryList) as typeof window.matchMedia;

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

function setViewport(width: number, height: number): void {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
}

describe("ChatLauncher dragging and positioning", () => {
  beforeEach(() => {
    setViewport(1280, 720);
    localStorage.clear();
    document.documentElement.style.removeProperty("--pelen-launcher-inset");
    document.documentElement.style.removeProperty("--pelen-bottom-nav-inset");
    document.documentElement.style.removeProperty("--pelen-chat-inset");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.clear();
    document.documentElement.style.removeProperty("--pelen-launcher-inset");
    document.documentElement.style.removeProperty("--pelen-bottom-nav-inset");
    document.documentElement.style.removeProperty("--pelen-chat-inset");
  });

  it("applies draggable cursor and touch-action by default and opens on small pointer movement (< 6px)", () => {
    const onOpen = vi.fn();
    render(() => <ChatLauncher open={false} onOpen={onOpen} />);
    const button = screen.getByRole("button", { name: "Open assistant" });

    expect(button).toHaveClass("cursor-grab", "active:cursor-grabbing", "touch-none", "select-none");
    expect(button).not.toHaveAttribute("data-dragging");

    // 5px diagonal jitter stays below the 6px drag threshold
    fireEvent.pointerDown(button, { clientX: 1230, clientY: 670, button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 1227, clientY: 666, pointerId: 1 });
    expect(button).not.toHaveAttribute("data-dragging");
    fireEvent.pointerUp(window, { clientX: 1227, clientY: 666, pointerId: 1 });
    fireEvent.click(button);

    expect(onOpen).toHaveBeenCalledOnce();
    expect(button.style.left).toBe("");
    expect(button.style.top).toBe("");
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("4rem");
  });

  it("drags past the movement threshold, suppresses the click, disables transitions during drag, and updates position", async () => {
    const onOpen = vi.fn();
    const onPositionChange = vi.fn();
    const { container } = render(() => (
      <ChatLauncher open={false} onOpen={onOpen} onPositionChange={onPositionChange} />
    ));
    const button = screen.getByRole("button", { name: "Open assistant" });

    // Default bottom-right anchor in 1280x720 with 48px button and 16px margin: (1216, 656)
    fireEvent.pointerDown(button, { clientX: 1240, clientY: 680, button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 1040, clientY: 480, pointerId: 1 });

    expect(button).toHaveAttribute("data-dragging", "true");
    expect(button).toHaveClass("transition-none", "cursor-grabbing");
    expect(button.style.left).toBe("1016px");
    expect(button.style.top).toBe("456px");
    expect(onPositionChange).toHaveBeenLastCalledWith({ x: 1016, y: 456 });

    fireEvent.pointerUp(window, { clientX: 1040, clientY: 480, pointerId: 1 });
    expect(button).not.toHaveAttribute("data-dragging");
    expect(button).not.toHaveClass("transition-none");

    // Immediate synthetic click after drag must be suppressed
    fireEvent.click(button);
    expect(onOpen).not.toHaveBeenCalled();

    // Subsequent intentional click opens chat normally
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("allows keyboard Enter/Space activation and focus restoration after dragging", async () => {
    vi.useFakeTimers();
    const [open, setOpen] = createSignal(false);
    render(() => (
      <>
        <ChatLauncher open={open()} onOpen={() => setOpen(true)} />
        <ChatSidebar open={open()} onClose={() => setOpen(false)}>
          content
        </ChatSidebar>
      </>
    ));

    const launcher = screen.getByRole("button", { name: "Open assistant" });

    // Drag and release WITHOUT a synthesized click (simulating pointer released outside element)
    fireEvent.pointerDown(launcher, { clientX: 1240, clientY: 680, button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 440, clientY: 280, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 440, clientY: 280, pointerId: 1 });
    expect(launcher.style.left).toBe("416px");
    expect(launcher.style.top).toBe("256px");

    // Let the click-suppression fallback timer clear
    vi.advanceTimersByTime(10);
    vi.useRealTimers();

    const user = userEvent.setup();
    launcher.focus();
    await user.keyboard("{Enter}");
    expect(open()).toBe(true);
    expect(screen.queryByRole("button", { name: "Open assistant" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Close assistant" }));
    expect(open()).toBe(false);
    const restored = screen.getByRole("button", { name: "Open assistant" });
    expect(document.activeElement).toBe(restored);
    expect(restored.style.left).toBe("416px");
    expect(restored.style.top).toBe("256px");

    await user.keyboard(" ");
    expect(open()).toBe(true);
  });

  it("supports touch dragging, ignores non-primary buttons and secondary pointers", () => {
    const onOpen = vi.fn();
    render(() => <ChatLauncher open={false} onOpen={onOpen} />);
    const button = screen.getByRole("button", { name: "Open assistant" });

    // Right-click (button 2) and middle-click (button 1) must be ignored
    fireEvent.pointerDown(button, { clientX: 1240, clientY: 680, button: 2, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 900, clientY: 400, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 900, clientY: 400, pointerId: 1 });
    expect(button.style.left).toBe("");

    fireEvent.pointerDown(button, { clientX: 1240, clientY: 680, button: 1, pointerId: 2 });
    fireEvent.pointerMove(window, { clientX: 900, clientY: 400, pointerId: 2 });
    fireEvent.pointerUp(window, { clientX: 900, clientY: 400, pointerId: 2 });
    expect(button.style.left).toBe("");

    // Touch drag with secondary pointer interference ignored
    fireEvent.pointerDown(button, { clientX: 1240, clientY: 680, button: 0, pointerId: 5, pointerType: "touch", isPrimary: true });
    fireEvent.pointerMove(window, { clientX: 1140, clientY: 580, pointerId: 5, pointerType: "touch" });
    expect(button.style.left).toBe("1116px");
    expect(button.style.top).toBe("556px");

    // Secondary pointer must not move or end the active drag
    fireEvent.pointerDown(button, { clientX: 100, clientY: 100, button: 0, pointerId: 6, pointerType: "touch", isPrimary: false });
    fireEvent.pointerMove(window, { clientX: 200, clientY: 200, pointerId: 6, pointerType: "touch" });
    fireEvent.pointerUp(window, { clientX: 200, clientY: 200, pointerId: 6, pointerType: "touch" });
    expect(button).toHaveAttribute("data-dragging", "true");
    expect(button.style.left).toBe("1116px");

    fireEvent.pointerMove(window, { clientX: 1040, clientY: 480, pointerId: 5, pointerType: "touch" });
    fireEvent.pointerUp(window, { clientX: 1040, clientY: 480, pointerId: 5, pointerType: "touch" });
    expect(button).not.toHaveAttribute("data-dragging");
    expect(button.style.left).toBe("1016px");
    expect(button.style.top).toBe("456px");

    // Non-primary touch finger and macOS Ctrl+Click must not initiate a drag
    fireEvent.pointerDown(button, { clientX: 1040, clientY: 480, button: 0, pointerId: 7, pointerType: "touch", isPrimary: false });
    fireEvent.pointerMove(window, { clientX: 500, clientY: 200, pointerId: 7, pointerType: "touch" });
    fireEvent.pointerUp(window, { clientX: 500, clientY: 200, pointerId: 7, pointerType: "touch" });
    expect(button.style.left).toBe("1016px");

    fireEvent.pointerDown(button, { clientX: 1040, clientY: 480, button: 0, pointerId: 8, pointerType: "mouse", ctrlKey: true });
    fireEvent.pointerMove(window, { clientX: 500, clientY: 200, pointerId: 8, pointerType: "mouse" });
    fireEvent.pointerUp(window, { clientX: 500, clientY: 200, pointerId: 8, pointerType: "mouse" });
    expect(button.style.left).toBe("1016px");
  });

  it("captures pointer, tolerates capture errors, and reverts without persisting on pointercancel or lostpointercapture", () => {
    render(() => <ChatLauncher open={false} onOpen={vi.fn()} storageKey="launcher-cancel" />);
    const button = screen.getByRole("button", { name: "Open assistant" });

    const setPointerCapture = vi.fn();
    const hasPointerCapture = vi.fn(() => true);
    const releasePointerCapture = vi.fn();
    Object.assign(button, { setPointerCapture, hasPointerCapture, releasePointerCapture });

    fireEvent.pointerDown(button, { clientX: 1240, clientY: 680, button: 0, pointerId: 9 });
    expect(setPointerCapture).toHaveBeenCalledWith(9);
    fireEvent.pointerMove(window, { clientX: 800, clientY: 300, pointerId: 9 });
    expect(button.style.left).toBe("776px");

    fireEvent.pointerCancel(window, { pointerId: 9 });
    expect(releasePointerCapture).toHaveBeenCalledWith(9);
    expect(button).not.toHaveAttribute("data-dragging");
    // Reverts to pre-drag default anchor and never persists cancelled drag
    expect(button.style.left).toBe("");
    expect(localStorage.getItem("launcher-cancel")).toBeNull();

    // lostpointercapture also tears down and reverts
    fireEvent.pointerDown(button, { clientX: 1240, clientY: 680, button: 0, pointerId: 10 });
    fireEvent.pointerMove(window, { clientX: 700, clientY: 250, pointerId: 10 });
    const lost = new Event("lostpointercapture");
    Object.defineProperty(lost, "pointerId", { value: 10 });
    button.dispatchEvent(lost);
    expect(button).not.toHaveAttribute("data-dragging");
    expect(button.style.left).toBe("");
    expect(localStorage.getItem("launcher-cancel")).toBeNull();

    // Pointer capture throwing still allows dragging cleanly
    Object.assign(button, {
      setPointerCapture: () => {
        throw new Error("no capture");
      },
      hasPointerCapture: () => {
        throw new Error("no capture");
      },
    });
    fireEvent.pointerDown(button, { clientX: 1240, clientY: 680, button: 0, pointerId: 11 });
    fireEvent.pointerMove(window, { clientX: 640, clientY: 280, pointerId: 11 });
    fireEvent.pointerUp(window, { clientX: 640, clientY: 280, pointerId: 11 });
    expect(button.style.left).toBe("616px");
    expect(button.style.top).toBe("256px");
    expect(localStorage.getItem("launcher-cancel")).toBe(JSON.stringify({ x: 616, y: 256 }));
  });

  it("disables dragging completely when draggable={false}", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onPositionChange = vi.fn();
    render(() => (
      <ChatLauncher open={false} onOpen={onOpen} draggable={false} onPositionChange={onPositionChange} />
    ));
    const button = screen.getByRole("button", { name: "Open assistant" });

    expect(button).toHaveClass("cursor-pointer");
    expect(button).not.toHaveClass("cursor-grab", "touch-none");

    fireEvent.pointerDown(button, { clientX: 1240, clientY: 680, button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 500, clientY: 300, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 500, clientY: 300, pointerId: 1 });

    expect(button.style.left).toBe("");
    expect(button.style.top).toBe("");
    expect(onPositionChange).not.toHaveBeenCalled();

    await user.click(button);
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("clamps position to viewport margins, respects bottomOffset, --pelen-bottom-nav-inset, and desktop --pelen-chat-inset", async () => {
    const media = mockDesktopMediaQuery(true);
    try {
      document.documentElement.style.setProperty(
        "--pelen-bottom-nav-inset",
        "calc(3.75rem + env(safe-area-inset-bottom, 0px))",
      );
      document.documentElement.style.setProperty("--pelen-chat-inset", "420px");

      const { unmount } = render(() => (
        <ChatLauncher open={false} onOpen={vi.fn()} bottomOffset={24} defaultPosition={{ x: 5000, y: 5000 }} />
      ));
      const button = screen.getByRole("button", { name: "Open assistant" });

      // Viewport 1280x720, button 48x48, margin 16:
      // maxX = 1280 - 48 - 16 - 420 = 796
      // maxY = 720 - 48 - 16 - (60 + 24) = 572
      expect(button.style.left).toBe("796px");
      expect(button.style.top).toBe("572px");

      // Drag past top-left clamps to (16, 16)
      fireEvent.pointerDown(button, { clientX: 800, clientY: 580, button: 0, pointerId: 1 });
      fireEvent.pointerMove(window, { clientX: -200, clientY: -200, pointerId: 1 });
      fireEvent.pointerUp(window, { clientX: -200, clientY: -200, pointerId: 1 });
      expect(button.style.left).toBe("16px");
      expect(button.style.top).toBe("16px");
      unmount();

      // Below md (mobile), --pelen-chat-inset is ignored
      media.setMatches(false);
      setViewport(390, 844);
      render(() => (
        <ChatLauncher open={false} onOpen={vi.fn()} defaultPosition={{ x: 5000, y: 5000 }} />
      ));
      const mobileButton = screen.getByRole("button", { name: "Open assistant" });
      // maxX = 390 - 48 - 16 = 326; maxY = 844 - 48 - 16 - 60 = 720
      expect(mobileButton.style.left).toBe("326px");
      expect(mobileButton.style.top).toBe("720px");
    } finally {
      media.restore();
    }
  });

  it("re-clamps on window resize from desktop to mobile and restores preference when widened back", () => {
    render(() => <ChatLauncher open={false} onOpen={vi.fn()} defaultPosition={{ x: 1100, y: 600 }} />);
    const button = screen.getByRole("button", { name: "Open assistant" });
    expect(button.style.left).toBe("1100px");
    expect(button.style.top).toBe("600px");

    setViewport(390, 500);
    fireEvent(window, new Event("resize"));
    // maxX = 390 - 48 - 16 = 326, maxY = 500 - 48 - 16 = 436
    expect(button.style.left).toBe("326px");
    expect(button.style.top).toBe("436px");

    setViewport(1280, 720);
    fireEvent(window, new Event("resize"));
    expect(button.style.left).toBe("1100px");
    expect(button.style.top).toBe("600px");
  });

  it("clears --pelen-launcher-inset when dragged away from the bottom-right corner and restores it when returned", () => {
    render(() => <ChatLauncher open={false} onOpen={vi.fn()} />);
    const button = screen.getByRole("button", { name: "Open assistant" });
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("4rem");

    // Drag to top-left corner -> clears --pelen-launcher-inset so bottom-right Toaster drops down
    fireEvent.pointerDown(button, { clientX: 1240, clientY: 680, button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 40, clientY: 40, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 40, clientY: 40, pointerId: 1 });
    expect(button.style.left).toBe("16px");
    expect(button.style.top).toBe("16px");
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("");

    // Drag back to bottom-right corner -> restores --pelen-launcher-inset
    fireEvent.pointerDown(button, { clientX: 40, clientY: 40, button: 0, pointerId: 2 });
    fireEvent.pointerMove(window, { clientX: 1240, clientY: 680, pointerId: 2 });
    fireEvent.pointerUp(window, { clientX: 1240, clientY: 680, pointerId: 2 });
    expect(button.style.left).toBe("1216px");
    expect(button.style.top).toBe("656px");
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("4rem");
  });

  it("persists and restores validated positions via storageKey and handles restricted or malformed storage", () => {
    localStorage.setItem("chat-pos", JSON.stringify({ x: 240, y: 180 }));
    const { unmount } = render(() => (
      <ChatLauncher open={false} onOpen={vi.fn()} storageKey="chat-pos" />
    ));
    const button = screen.getByRole("button", { name: "Open assistant" });
    expect(button.style.left).toBe("240px");
    expect(button.style.top).toBe("180px");
    unmount();

    // Malformed / invalid JSON falls back cleanly to defaultPosition or default anchor
    for (const bad of ["not-json", "{}", JSON.stringify({ x: "10", y: 20 }), JSON.stringify({ x: null, y: 20 })]) {
      localStorage.setItem("chat-pos-bad", bad);
      const view = render(() => (
        <ChatLauncher open={false} onOpen={vi.fn()} storageKey="chat-pos-bad" />
      ));
      expect(screen.getByRole("button", { name: "Open assistant" }).style.left).toBe("");
      view.unmount();
    }

    // Throwing localStorage does not crash mount or drag
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    render(() => <ChatLauncher open={false} onOpen={vi.fn()} storageKey="chat-pos-blocked" />);
    const blockedButton = screen.getByRole("button", { name: "Open assistant" });
    fireEvent.pointerDown(blockedButton, { clientX: 1240, clientY: 680, button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 640, clientY: 380, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 640, clientY: 380, pointerId: 1 });
    expect(blockedButton.style.left).toBe("616px");
    expect(blockedButton.style.top).toBe("356px");
  });

  it("supports controlled position and onPositionChange", () => {
    const [pos, setPos] = createSignal<ChatLauncherPosition>({ x: 100, y: 120 });
    const onPositionChange = vi.fn((next: ChatLauncherPosition) => setPos(next));
    render(() => (
      <ChatLauncher open={false} onOpen={vi.fn()} position={pos()} onPositionChange={onPositionChange} />
    ));
    const button = screen.getByRole("button", { name: "Open assistant" });
    expect(button.style.left).toBe("100px");
    expect(button.style.top).toBe("120px");

    fireEvent.pointerDown(button, { clientX: 120, clientY: 140, button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 220, clientY: 240, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 220, clientY: 240, pointerId: 1 });

    expect(onPositionChange).toHaveBeenCalledWith({ x: 200, y: 220 });
    expect(pos()).toEqual({ x: 200, y: 220 });
    expect(button.style.left).toBe("200px");
    expect(button.style.top).toBe("220px");
  });

  it("does not write to localStorage when storageKey is omitted and cleans up listeners on unmount", () => {
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const { unmount } = render(() => <ChatLauncher open={false} onOpen={vi.fn()} />);
    const button = screen.getByRole("button", { name: "Open assistant" });

    fireEvent.pointerDown(button, { clientX: 1240, clientY: 680, button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 840, clientY: 480, pointerId: 1 });
    unmount();

    expect(setItemSpy).not.toHaveBeenCalled();
    expect(removeSpy.mock.calls.map(([type]) => type)).toEqual(
      expect.arrayContaining(["pointermove", "pointerup", "pointercancel", "resize"]),
    );
  });

  it("reacts to live --pelen-bottom-nav-inset and --pelen-chat-inset mutations and CSS calc/unit offsets", async () => {
    const media = mockDesktopMediaQuery(true);
    try {
      render(() => (
        <ChatLauncher
          open={false}
          onOpen={vi.fn()}
          bottomOffset="calc(2rem - 8px)"
          defaultPosition={{ x: 5000, y: 5000 }}
        />
      ));
      const button = screen.getByRole("button", { name: "Open assistant" });
      // bottomOffset = 32 - 8 = 24px -> maxY = 720 - 48 - 16 - 24 = 632
      expect(button.style.left).toBe("1216px");
      expect(button.style.top).toBe("632px");

      document.documentElement.style.setProperty("--pelen-chat-inset", "320px");
      document.documentElement.style.setProperty("--pelen-bottom-nav-inset", "4rem");
      await Promise.resolve();

      // maxX = 1280 - 48 - 16 - 320 = 896; maxY = 720 - 48 - 16 - (64 + 24) = 568
      expect(button.style.left).toBe("896px");
      expect(button.style.top).toBe("568px");
    } finally {
      media.restore();
    }
  });

  it("handles reactive storageKey switches, mid-drag open/disable, controlled cancel, and degenerate coordinates", () => {
    localStorage.setItem("launcher-a", JSON.stringify({ x: 300, y: 200 }));
    const [storageKey, setStorageKey] = createSignal("launcher-a");
    const [draggable, setDraggable] = createSignal(true);

    const { unmount } = render(() => (
      <ChatLauncher
        open={false}
        onOpen={vi.fn()}
        storageKey={storageKey()}
        draggable={draggable()}
      />
    ));
    const button = screen.getByRole("button", { name: "Open assistant" });
    expect(button.style.left).toBe("300px");
    expect(button.style.top).toBe("200px");

    // Start dragging on key A, then switch key before release
    fireEvent.pointerDown(button, { clientX: 320, clientY: 220, button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 420, clientY: 320, pointerId: 1 });
    expect(button.style.left).toBe("400px");

    setStorageKey("launcher-b");
    expect(button).not.toHaveAttribute("data-dragging");
    expect(button.style.left).toBe("");
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(localStorage.getItem("launcher-a")).toBe(JSON.stringify({ x: 300, y: 200 }));
    expect(localStorage.getItem("launcher-b")).toBeNull();

    // Switching draggable={false} mid-drag tears down cleanly
    fireEvent.pointerDown(button, { clientX: 1240, clientY: 680, button: 0, pointerId: 2 });
    fireEvent.pointerMove(window, { clientX: 900, clientY: 400, pointerId: 2 });
    expect(button).toHaveAttribute("data-dragging", "true");
    setDraggable(false);
    expect(button).not.toHaveAttribute("data-dragging");
    unmount();

    // Controlled cancel reverts via onPositionChange
    const onPosChange = vi.fn();
    const [controlledPos, setControlledPos] = createSignal<ChatLauncherPosition>({ x: 100, y: 100 });
    const ctrlView = render(() => (
      <ChatLauncher
        open={false}
        onOpen={vi.fn()}
        position={controlledPos()}
        onPositionChange={(next) => {
          onPosChange(next);
          setControlledPos(next);
        }}
      />
    ));
    const ctrlBtn = screen.getByRole("button", { name: "Open assistant" });
    fireEvent.pointerDown(ctrlBtn, { clientX: 120, clientY: 120, button: 0, pointerId: 3 });
    fireEvent.pointerMove(window, { clientX: 250, clientY: 250, pointerId: 3 });
    expect(controlledPos()).toEqual({ x: 230, y: 230 });
    fireEvent.pointerCancel(window, { pointerId: 3 });
    expect(controlledPos()).toEqual({ x: 100, y: 100 });
    expect(onPosChange).toHaveBeenLastCalledWith({ x: 100, y: 100 });
    ctrlView.unmount();

    // Degenerate coordinates (NaN / Infinity) clamp safely
    const degView = render(() => (
      <ChatLauncher
        open={false}
        onOpen={vi.fn()}
        defaultPosition={{ x: Number.NaN, y: Number.POSITIVE_INFINITY }}
      />
    ));
    const degBtn = screen.getByRole("button", { name: "Open assistant" });
    expect(degBtn.style.left).toBe("1216px");
    expect(degBtn.style.top).toBe("656px");
    degView.unmount();
  });

  it("supports controlled position starting as undefined, resetting to default anchor, and never leaking into storageKey", () => {
    const [pos, setPos] = createSignal<ChatLauncherPosition | undefined>(undefined);
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
    render(() => (
      <ChatLauncher
        open={false}
        onOpen={vi.fn()}
        position={pos()}
        onPositionChange={(next) => setPos(next)}
        storageKey="controlled-should-not-write"
      />
    ));
    const button = screen.getByRole("button", { name: "Open assistant" });
    expect(button.style.left).toBe("");
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("4rem");

    fireEvent.pointerDown(button, { clientX: 1240, clientY: 680, button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 240, clientY: 180, pointerId: 1 });
    fireEvent.pointerUp(window, { clientX: 240, clientY: 180, pointerId: 1 });
    expect(pos()).toEqual({ x: 216, y: 156 });
    expect(button.style.left).toBe("216px");
    expect(button.style.top).toBe("156px");
    expect(setItemSpy).not.toHaveBeenCalled();

    // Resetting controlled position back to undefined returns cleanly to the default anchor
    setPos(undefined);
    expect(button.style.left).toBe("");
    expect(button.style.top).toBe("");
    expect(document.documentElement.style.getPropertyValue("--pelen-launcher-inset")).toBe("4rem");
  });

  it("ignores CSS hover scale transforms when measuring start position/size, respects layout viewport clientWidth, and suppresses click after mid-drag teardown", () => {
    const onOpen = vi.fn();
    const parentClick = vi.fn();
    const [draggable, setDraggable] = createSignal(true);
    const origClientWidth = Object.getOwnPropertyDescriptor(document.documentElement, "clientWidth");
    const origClientHeight = Object.getOwnPropertyDescriptor(document.documentElement, "clientHeight");
    Object.defineProperty(document.documentElement, "clientWidth", { configurable: true, value: 1265 });
    Object.defineProperty(document.documentElement, "clientHeight", { configurable: true, value: 720 });

    try {
      render(() => (
        <div onClick={parentClick}>
          <ChatLauncher open={false} onOpen={onOpen} draggable={draggable()} />
        </div>
      ));
      const button = screen.getByRole("button", { name: "Open assistant" });
      expect(button).toHaveClass("motion-reduce:transition-none");

      // Simulate hover:scale-105 on a 48x48 button anchored at (1201, 656) in a 1265x720 layout viewport
      Object.defineProperty(button, "offsetWidth", { configurable: true, value: 48 });
      Object.defineProperty(button, "offsetHeight", { configurable: true, value: 48 });
      vi.spyOn(button, "getBoundingClientRect").mockReturnValue({
        left: 1199.8,
        top: 654.8,
        width: 50.4,
        height: 50.4,
        right: 1250.2,
        bottom: 705.2,
        x: 1199.8,
        y: 654.8,
        toJSON: () => ({}),
      });

      fireEvent.pointerDown(button, { clientX: 1225, clientY: 680, button: 0, pointerId: 1 });
      // Drag 200px left and 100px up -> exact untransformed target (1001, 556), no 1.2px scale jump
      fireEvent.pointerMove(window, { clientX: 1025, clientY: 580, pointerId: 1 });
      expect(button.style.left).toBe("1001px");
      expect(button.style.top).toBe("556px");

      // Drag far right -> clamps to layout clientWidth (1265 - 48 - 16 = 1201), not window.innerWidth (1280 -> 1216)
      fireEvent.pointerMove(window, { clientX: 2000, clientY: 680, pointerId: 1 });
      expect(button.style.left).toBe("1201px");

      // Switching draggable to false mid-drag must still suppress the release click and stop propagation
      setDraggable(false);
      fireEvent.click(button);
      expect(onOpen).not.toHaveBeenCalled();
      expect(parentClick).not.toHaveBeenCalled();
    } finally {
      if (origClientWidth) {
        Object.defineProperty(document.documentElement, "clientWidth", origClientWidth);
      } else {
        delete (document.documentElement as unknown as Record<string, unknown>).clientWidth;
      }
      if (origClientHeight) {
        Object.defineProperty(document.documentElement, "clientHeight", origClientHeight);
      } else {
        delete (document.documentElement as unknown as Record<string, unknown>).clientHeight;
      }
    }
  });
});
