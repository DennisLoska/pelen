import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatComposer } from "../../src/ui/chat/chat-composer.js";
import { ChatLauncher } from "../../src/ui/chat/chat-launcher.js";
import { ChatSessionList, type ChatSessionAction } from "../../src/ui/chat/chat-session-list.js";
import { ChatSidebar, clampChatWidth, type ChatSidebarMode } from "../../src/ui/chat/chat-sidebar.js";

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

describe("ChatLauncher", () => {
  it("renders the fixed launcher with an accessible label and opens", async () => {
    const user = userEvent.setup(); const onOpen = vi.fn();
    render(() => <ChatLauncher open={false} onOpen={onOpen} />);
    const button = screen.getByRole("button", { name: "Open assistant" });
    expect(button).toHaveClass(
      "fixed",
      "right-4",
      "bottom-[calc(1rem+var(--pelen-bottom-nav-inset,0px)+var(--pelen-launcher-offset,0px))]",
      "z-40",
      "size-12",
      "rounded-full",
      "shadow-lg",
    );
    await user.click(button); expect(onOpen).toHaveBeenCalledOnce();
  });

  it("is hidden when open or explicitly hidden", () => {
    const { unmount } = render(() => <ChatLauncher open onOpen={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Open assistant" })).toBeNull(); unmount();
    render(() => <ChatLauncher open={false} hidden onOpen={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Open assistant" })).toBeNull();
  });
});

describe("ChatSidebar", () => {
  beforeEach(() => { Object.defineProperty(window, "innerWidth", { configurable: true, value: 1600 }); localStorage.clear(); });
  afterEach(() => {
    localStorage.clear();
    document.documentElement.style.removeProperty("--pelen-chat-inset");
    delete document.documentElement.dataset.pelenChatResizing;
  });

  it("restores focus to the launcher after closing", async () => {
    const user = userEvent.setup(); const [open, setOpen] = createSignal(false);
    render(() => <><ChatLauncher open={open()} onOpen={() => setOpen(true)} /><ChatSidebar open={open()} onClose={() => setOpen(false)}>content</ChatSidebar></>);
    const launcher = screen.getByRole("button", { name: "Open assistant" }); await user.click(launcher);
    await user.click(screen.getByRole("button", { name: "Close assistant" }));
    expect(document.activeElement).toBe(launcher);
  });

  it("renders the labelled aside and accessible vertical resize handle", () => {
    const { container } = render(() => <ChatSidebar open onClose={vi.fn()}>content</ChatSidebar>);
    const aside = screen.getByRole("complementary", { name: "Assistant" });
    expect(aside).toHaveClass("fixed", "top-0", "right-0", "z-40", "h-dvh", "w-full", "md:w-[var(--pelen-chat-width)]");
    expect(aside).toHaveStyle({ "--pelen-chat-width": "420px" });
    const separator = screen.getByRole("separator");
    expect(separator).toHaveAttribute("aria-orientation", "vertical");
    expect(separator).toHaveAttribute("aria-valuemin", "340"); expect(separator).toHaveAttribute("aria-valuemax", "760");
    expect(separator).toHaveAttribute("aria-valuenow", "420"); expect(separator).toHaveAttribute("tabindex", "0");
    expect(separator).toHaveClass("z-10");
    expect(container.firstElementChild).toBe(aside);
  });

  it("resizes by dragging, clamps to bounds, and persists the width", () => {
    const { unmount } = render(() => <ChatSidebar open onClose={vi.fn()}>content</ChatSidebar>);
    const separator = screen.getByRole("separator");
    fireEvent.pointerDown(separator, { clientX: 1000 }); fireEvent.pointerMove(document, { clientX: 900 }); fireEvent.pointerUp(document);
    expect(separator).toHaveAttribute("aria-valuenow", "520"); expect(screen.getByRole("complementary")).toHaveStyle({ "--pelen-chat-width": "520px" });
    expect(localStorage.getItem("pelen-chat-width")).toBe("520");
    fireEvent.pointerDown(separator, { clientX: 900 }); fireEvent.pointerMove(document, { clientX: 0 }); fireEvent.pointerUp(document);
    expect(separator).toHaveAttribute("aria-valuenow", "760");
    fireEvent.pointerDown(separator, { clientX: 0 }); fireEvent.pointerMove(document, { clientX: 2000 }); fireEvent.pointerUp(document);
    expect(separator).toHaveAttribute("aria-valuenow", "340"); unmount();
  });

  it("clamps the maximum to the viewport width", () => {
    expect(clampChatWidth(900, 340, 760, 800)).toBe(600);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
    render(() => <ChatSidebar open onClose={vi.fn()} defaultWidth={760}>content</ChatSidebar>);
    expect(screen.getByRole("separator")).toHaveAttribute("aria-valuemax", "600");
    expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "600");
  });

  it("resizes with keyboard and persists, with shift using a larger step", () => {
    render(() => <ChatSidebar open onClose={vi.fn()}>content</ChatSidebar>); const separator = screen.getByRole("separator");
    fireEvent.keyDown(separator, { key: "ArrowLeft" }); expect(separator).toHaveAttribute("aria-valuenow", "436");
    fireEvent.keyDown(separator, { key: "ArrowRight" }); expect(separator).toHaveAttribute("aria-valuenow", "420");
    fireEvent.keyDown(separator, { key: "ArrowLeft", shiftKey: true }); expect(separator).toHaveAttribute("aria-valuenow", "484");
    expect(localStorage.getItem("pelen-chat-width")).toBe("484");
  });

  it("resets width on double click", () => {
    localStorage.setItem("pelen-chat-width", "600"); render(() => <ChatSidebar open onClose={vi.fn()}>content</ChatSidebar>);
    const separator = screen.getByRole("separator"); fireEvent.doubleClick(separator);
    expect(separator).toHaveAttribute("aria-valuenow", "420"); expect(localStorage.getItem("pelen-chat-width")).toBe("420");
  });

  it.each([["600", "600"], ["9999", "760"], ["abc", "420"]])("loads and validates saved width %s", (saved, expected) => {
    localStorage.setItem("pelen-chat-width", saved); render(() => <ChatSidebar open onClose={vi.fn()}>content</ChatSidebar>);
    expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", expected);
  });

  it("closes on an unhandled Escape key and respects defaultPrevented", () => {
    const onClose = vi.fn(); render(() => <ChatSidebar open onClose={onClose}>content</ChatSidebar>);
    fireEvent.keyDown(document, { key: "Escape" }); expect(onClose).toHaveBeenCalledOnce(); onClose.mockClear();
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }); event.preventDefault();
    fireEvent(document, event); expect(onClose).not.toHaveBeenCalled();
  });

  it("stops a streaming composer on Escape without closing the sidebar, then closes once idle", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onStop = vi.fn();
    const [streaming, setStreaming] = createSignal(true);
    render(() => (
      <ChatSidebar open={true} onClose={onClose}>
        <ChatComposer streaming={streaming()} onSend={vi.fn()} onStop={onStop} />
      </ChatSidebar>
    ));

    const textarea = screen.getByRole("textbox", { name: "Message" });
    textarea.focus();
    await user.keyboard("{Escape}");
    expect(onStop).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();

    setStreaming(false);
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("renders header actions and calls close", async () => {
    const user = userEvent.setup(); const onClose = vi.fn(); const onNewChat = vi.fn();
    render(() => <ChatSidebar open onClose={onClose} expandHref="/assistant" onNewChat={onNewChat}>content</ChatSidebar>);
    expect(screen.getByRole("link", { name: "Open full page" })).toHaveAttribute("href", "/assistant");
    await user.click(screen.getByRole("button", { name: "New chat" })); await user.click(screen.getByRole("button", { name: "Close assistant" }));
    expect(onNewChat).toHaveBeenCalledOnce(); expect(onClose).toHaveBeenCalledOnce();
  });

  it("renders nothing when closed", () => {
    const { container } = render(() => <ChatSidebar open={false} onClose={vi.fn()}>content</ChatSidebar>);
    expect(container).toBeEmptyDOMElement();
  });

  it("passes axe with an open chat sidebar", async () => {
    const { container } = render(() => <ChatSidebar open onClose={vi.fn()}>content</ChatSidebar>);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("stays open when Escape closes a session menu or an inline rename", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(() => (
      <ChatSidebar open onClose={onClose}>
        <ChatSessionList
          sessions={[{ id: "s1", title: "First", updatedAt: 1, messageCount: 1 }]}
          onSelect={() => {}}
          onNew={() => {}}
          onRename={() => {}}
        />
      </ChatSidebar>
    ));
    const trigger = () => screen.getByRole("button", { name: "Actions for First" });

    await user.click(trigger());
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
    expect(onClose).not.toHaveBeenCalled();

    await user.click(trigger());
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const input = await screen.findByRole("textbox", { name: "Rename First" });
    await waitFor(() => expect(document.activeElement).toBe(input));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(trigger()));
    expect(onClose).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps both the inline rename editor and sidebar open on Escape during IME composition", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(() => (
      <ChatSidebar open onClose={onClose}>
        <ChatSessionList
          sessions={[{ id: "s1", title: "First", updatedAt: 1, messageCount: 1 }]}
          onSelect={() => {}}
          onNew={() => {}}
          onRename={() => {}}
        />
      </ChatSidebar>
    ));

    await user.click(screen.getByRole("button", { name: "Actions for First" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    const input = await screen.findByRole("textbox", { name: "Rename First" });
    await waitFor(() => expect(document.activeElement).toBe(input));

    const composingEscape = new KeyboardEvent("keydown", {
      key: "Escape",
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(composingEscape);

    expect(composingEscape.defaultPrevented).toBe(false);
    expect(screen.getByRole("textbox", { name: "Rename First" })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("clears open session menu state when loading transitions to true so Escape closes the sidebar", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const [loading, setLoading] = createSignal(false);
    render(() => (
      <ChatSidebar open onClose={onClose}>
        <ChatSessionList
          sessions={[{ id: "s1", title: "First", updatedAt: 1, messageCount: 1 }]}
          loading={loading()}
          onSelect={() => {}}
          onNew={() => {}}
          onRename={() => {}}
        />
      </ChatSidebar>
    ));

    await user.click(screen.getByRole("button", { name: "Actions for First" }));
    await screen.findByRole("menu");

    setLoading(true);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("clears open session menu state when sessionActions becomes empty so Escape closes the sidebar and restoring actions does not reopen it", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const initialActions: readonly ChatSessionAction[] = [
      { id: "export", label: "Export", onSelect: vi.fn() },
    ];
    const [actions, setActions] = createSignal<readonly ChatSessionAction[]>(initialActions);
    render(() => (
      <ChatSidebar open onClose={onClose}>
        <ChatSessionList
          sessions={[{ id: "s1", title: "First", updatedAt: 1, messageCount: 1 }]}
          onSelect={() => {}}
          onNew={() => {}}
          sessionActions={() => actions()}
        />
      </ChatSidebar>
    ));

    await user.click(screen.getByRole("button", { name: "Actions for First" }));
    await screen.findByRole("menu");
    const row = screen.getByRole("listitem");
    expect(row).toHaveAttribute("data-menu-open", "true");

    setActions([]);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(row).not.toHaveAttribute("data-menu-open"));

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();

    setActions(initialActions);
    await screen.findByRole("button", { name: "Actions for First" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(row).not.toHaveAttribute("data-menu-open");
  });

  it("defaults to overlay mode with shadow-xl and never publishes --pelen-chat-inset", () => {
    const media = mockDesktopMediaQuery(true);
    try {
      const { unmount } = render(() => <ChatSidebar open onClose={vi.fn()}>content</ChatSidebar>);
      const aside = screen.getByRole("complementary", { name: "Assistant" });
      expect(aside).toHaveAttribute("data-mode", "overlay");
      expect(aside).toHaveClass("shadow-xl");
      expect(aside).not.toHaveClass("md:shadow-none");
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("");
      unmount();
    } finally {
      media.restore();
    }
  });

  it("publishes --pelen-chat-inset in push mode on desktop, updates on resize/reset/viewport, and removes desktop shadow", async () => {
    const media = mockDesktopMediaQuery(true);
    try {
      const [open, setOpen] = createSignal(false);
      const [mode, setMode] = createSignal<ChatSidebarMode>("push");
      const onWidthChange = vi.fn();

      const { container, unmount } = render(() => (
        <ChatSidebar open={open()} mode={mode()} onClose={() => setOpen(false)} onWidthChange={onWidthChange}>
          content
        </ChatSidebar>
      ));

      expect(onWidthChange).toHaveBeenCalledWith(420);
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("");

      setOpen(true);
      const aside = screen.getByRole("complementary", { name: "Assistant" });
      expect(aside).toHaveAttribute("data-mode", "push");
      expect(aside).toHaveClass("shadow-xl", "md:shadow-none", "border-l");
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("420px");
      expect(await axe(container)).toHaveNoViolations();

      // Pointer drag disables transition lag via data-pelen-chat-resizing and updates inset live
      const separator = screen.getByRole("separator");
      fireEvent.pointerDown(separator, { clientX: 1000, button: 0, pointerId: 1 });
      expect(document.documentElement.dataset.pelenChatResizing).toBe("true");
      fireEvent.pointerMove(window, { clientX: 900, pointerId: 1 });
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("520px");
      expect(onWidthChange).toHaveBeenLastCalledWith(520);
      fireEvent.pointerUp(window, { pointerId: 1 });
      expect(document.documentElement.dataset.pelenChatResizing).toBeUndefined();
      expect(localStorage.getItem("pelen-chat-width")).toBe("520");

      // Keyboard resize and double-click reset keep --pelen-chat-inset in sync
      fireEvent.keyDown(separator, { key: "ArrowLeft" });
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("536px");
      expect(onWidthChange).toHaveBeenLastCalledWith(536);

      fireEvent.keyDown(separator, { key: "End" });
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("760px");
      expect(onWidthChange).toHaveBeenLastCalledWith(760);

      fireEvent.keyDown(separator, { key: "Home" });
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("340px");
      expect(onWidthChange).toHaveBeenLastCalledWith(340);

      fireEvent.doubleClick(separator);
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("420px");
      expect(onWidthChange).toHaveBeenLastCalledWith(420);

      // Switching mode to overlay clears the inset immediately
      setMode("overlay");
      expect(aside).toHaveAttribute("data-mode", "overlay");
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("");

      // Switching back to push restores the inset
      setMode("push");
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("420px");

      // Closing clears the inset
      setOpen(false);
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("");

      // Reopen and unmount clears the inset even if open
      setOpen(true);
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("420px");
      unmount();
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("");
    } finally {
      media.restore();
    }
  });

  it("falls back to overlay below md in push mode and restores inset on returning to desktop", () => {
    const media = mockDesktopMediaQuery(false);
    try {
      const { unmount } = render(() => (
        <ChatSidebar open mode="push" onClose={vi.fn()}>
          content
        </ChatSidebar>
      ));
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("");

      media.setMatches(true);
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("420px");

      media.setMatches(false);
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("");

      unmount();
    } finally {
      media.restore();
    }
  });

  it("supports publishInset={false} for embedded previews while still firing onWidthChange", () => {
    const media = mockDesktopMediaQuery(true);
    try {
      const onWidthChange = vi.fn();
      const { unmount } = render(() => (
        <ChatSidebar open mode="push" publishInset={false} onWidthChange={onWidthChange} onClose={vi.fn()}>
          content
        </ChatSidebar>
      ));
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("");
      expect(onWidthChange).toHaveBeenCalledWith(420);

      fireEvent.keyDown(screen.getByRole("separator"), { key: "ArrowLeft" });
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("");
      expect(onWidthChange).toHaveBeenLastCalledWith(436);
      unmount();
    } finally {
      media.restore();
    }
  });

  it("re-clamps and updates --pelen-chat-inset when window resizes narrower, suppressing transition transiently", () => {
    vi.useFakeTimers();
    const media = mockDesktopMediaQuery(true);
    try {
      const onWidthChange = vi.fn();
      const { unmount } = render(() => (
        <ChatSidebar open mode="push" defaultWidth={760} onWidthChange={onWidthChange} onClose={vi.fn()}>
          content
        </ChatSidebar>
      ));
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("760px");
      expect(document.documentElement.dataset.pelenChatResizing).toBeUndefined();

      Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
      window.dispatchEvent(new Event("resize"));
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("600px");
      expect(document.documentElement.dataset.pelenChatResizing).toBe("true");
      expect(onWidthChange).toHaveBeenLastCalledWith(600);

      vi.advanceTimersByTime(150);
      expect(document.documentElement.dataset.pelenChatResizing).toBeUndefined();
      unmount();
    } finally {
      media.restore();
      vi.useRealTimers();
    }
  });

  it("cleans up data-pelen-chat-resizing if unmounted mid-drag", () => {
    const media = mockDesktopMediaQuery(true);
    try {
      const { unmount } = render(() => (
        <ChatSidebar open mode="push" onClose={vi.fn()}>
          content
        </ChatSidebar>
      ));
      fireEvent.pointerDown(screen.getByRole("separator"), { clientX: 1000, button: 0, pointerId: 1 });
      expect(document.documentElement.dataset.pelenChatResizing).toBe("true");
      unmount();
      expect(document.documentElement.dataset.pelenChatResizing).toBeUndefined();
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("");
    } finally {
      media.restore();
    }
  });

  it("coordinates multiple push sidebars without an inactive sidebar clearing an active inset", () => {
    const media = mockDesktopMediaQuery(true);
    try {
      const [secondOpen, setSecondOpen] = createSignal(false);
      const { unmount } = render(() => (
        <>
          <ChatSidebar open mode="push" defaultWidth={400} storageKey="push-a" onClose={vi.fn()}>
            first
          </ChatSidebar>
          <ChatSidebar open={secondOpen()} mode="push" defaultWidth={500} storageKey="push-b" onClose={() => setSecondOpen(false)}>
            second
          </ChatSidebar>
        </>
      ));
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("400px");

      setSecondOpen(true);
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("500px");

      setSecondOpen(false);
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("400px");

      unmount();
      expect(document.documentElement.style.getPropertyValue("--pelen-chat-inset")).toBe("");
    } finally {
      media.restore();
    }
  });
});
