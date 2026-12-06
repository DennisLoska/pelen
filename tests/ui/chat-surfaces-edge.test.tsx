import { fireEvent, render, screen } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal, type Component } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatState, UiMessage } from "../../src/chat/index.js";
import { ChatLauncher } from "../../src/ui/chat/chat-launcher.js";
import { ChatPanel } from "../../src/ui/chat/chat-panel.js";
import { ChatSessionList } from "../../src/ui/chat/chat-session-list.js";
import { ChatSidebar, clampChatWidth } from "../../src/ui/chat/chat-sidebar.js";
import type { PelenChat } from "../../src/ui/chat/create-pelen-chat.js";
import type { ShellLinkProps } from "../../src/ui/shell/sidebar-nav.js";
import * as ui from "../../src/ui/index.js";

function fakeChat(initial: UiMessage[] = []) {
  const [messages, setMessages] = createSignal<UiMessage[]>(initial);
  const [status, setStatus] = createSignal<ChatState["status"]>("idle");
  const [statusLabel, setStatusLabel] = createSignal<string | undefined>(undefined);
  const chat: PelenChat = {
    messages,
    status,
    statusLabel,
    sessionId: () => undefined,
    send: vi.fn(() => Promise.resolve()),
    stop: vi.fn(),
    retry: vi.fn(() => Promise.resolve()),
    reset: vi.fn(),
    loadSession: vi.fn(),
  };
  return { chat, setMessages, setStatus, setStatusLabel };
}

const failedReply: UiMessage[] = [
  { id: "u1", role: "user", parts: [{ type: "text", text: "Hi" }], status: "done", createdAt: 1 },
  {
    id: "a1",
    role: "assistant",
    parts: [{ type: "text", text: "Partial" }],
    status: "error",
    error: { code: "timeout", message: "Timed out", retryable: true },
    createdAt: 2,
  },
];

describe("public exports", () => {
  it("exports the chat surfaces from pelen/ui", () => {
    expect(ui.ChatPanel).toBe(ChatPanel);
    expect(ui.ChatSessionList).toBe(ChatSessionList);
    expect(ui.ChatLauncher).toBe(ChatLauncher);
    expect(ui.ChatSidebar).toBe(ChatSidebar);
    expect(ui.clampChatWidth).toBe(clampChatWidth);
  });
});

describe("ChatSessionList edge cases", () => {
  it("shows message counts, a formatted timestamp, and skips invalid timestamps", () => {
    render(() => (
      <ChatSessionList
        class="custom-list"
        sessions={[
          { id: "a", title: "Dated", updatedAt: Date.UTC(2026, 0, 15, 12), messageCount: 1 },
          { id: "b", title: "Undated", updatedAt: Number.NaN, messageCount: 3 },
        ]}
        onSelect={vi.fn()}
        onNew={vi.fn()}
      />
    ));
    const dated = screen.getByRole("button", { name: "Dated" });
    expect(dated).toHaveAccessibleDescription(expect.stringContaining("1 message"));
    expect(dated.querySelector("time")).toHaveAttribute("datetime", "2026-01-15T12:00:00.000Z");
    const undated = screen.getByRole("button", { name: "Undated" });
    expect(undated).toHaveAccessibleDescription("3 messages");
    expect(undated.querySelector("time")).toBeNull();
    expect(undated).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("navigation", { name: "Conversations" })).toBeInTheDocument();
    expect(document.querySelector(".custom-list")).not.toBeNull();
  });
});

describe("ChatPanel edge cases", () => {
  it("uses the panel variant by default and renders a title bar", () => {
    const { chat } = fakeChat();
    const { container } = render(() => <ChatPanel chat={chat} title="Support" class="extra" />);
    expect(container.firstElementChild).toHaveClass("rounded-xl", "border", "bg-card", "extra");
    expect(screen.getByText("Support")).toBeInTheDocument();
  });

  it("prefers a custom header over the title", () => {
    const { chat } = fakeChat();
    render(() => <ChatPanel chat={chat} title="Ignored" header={<header>Custom header</header>} />);
    expect(screen.getByText("Custom header")).toBeInTheDocument();
    expect(screen.queryByText("Ignored")).toBeNull();
  });

  it("renders a custom empty state together with suggestions, and none when neither is set", async () => {
    const user = userEvent.setup();
    const { chat } = fakeChat();
    const { unmount } = render(() => (
      <ChatPanel chat={chat} emptyState={<p>Ask me anything</p>} suggestions={["One", "Two"]} />
    ));
    expect(screen.getByText("Ask me anything")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Suggestions" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Two" }));
    expect(chat.send).toHaveBeenCalledWith("Two");
    unmount();

    render(() => <ChatPanel chat={fakeChat().chat} suggestions={[]} />);
    expect(screen.queryByRole("list", { name: "Suggestions" })).toBeNull();
    expect(screen.getByRole("log").textContent).toBe("");
  });

  it("shows the status label only while streaming and stops through the composer", async () => {
    const user = userEvent.setup();
    const { chat, setStatus, setStatusLabel } = fakeChat();
    render(() => <ChatPanel chat={chat} />);
    setStatusLabel("Searching docs…");
    expect(screen.queryByRole("status")).toBeNull();
    setStatus("streaming");
    expect(screen.getByRole("status")).toHaveTextContent("Searching docs…");
    expect(screen.getByRole("log")).toHaveAttribute("aria-busy", "true");
    await user.click(screen.getByRole("button", { name: "Stop generating" }));
    expect(chat.stop).toHaveBeenCalledOnce();
    setStatusLabel(undefined);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("forwards retry and renderContent to messages", async () => {
    const user = userEvent.setup();
    const { chat } = fakeChat(failedReply);
    render(() => <ChatPanel chat={chat} renderContent={(part) => <em>custom:{part.text}</em>} />);
    expect(screen.getByText("custom:Partial")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(chat.retry).toHaveBeenCalledWith("a1");
  });

  it("keeps composer props and the chat instance reactive", () => {
    const first = fakeChat();
    const second = fakeChat(failedReply);
    const [placeholder, setPlaceholder] = createSignal("First…");
    const [chat, setChat] = createSignal(first.chat);
    render(() => <ChatPanel chat={chat()} composer={{ placeholder: placeholder() }} />);
    expect(screen.getByRole("textbox")).toHaveAttribute("placeholder", "First…");
    setPlaceholder("Second…");
    expect(screen.getByRole("textbox")).toHaveAttribute("placeholder", "Second…");
    expect(screen.queryByText("Hi")).toBeNull();
    setChat(second.chat);
    expect(screen.getByText("Hi")).toBeInTheDocument();
  });
});

describe("ChatLauncher edge cases", () => {
  it("supports a custom label and class", () => {
    render(() => <ChatLauncher open={false} onOpen={vi.fn()} label="Ask AI" class="custom-launcher" />);
    expect(screen.getByRole("button", { name: "Ask AI" })).toHaveClass("custom-launcher");
  });

  it("does not steal focus when closing while hidden", async () => {
    const [open, setOpen] = createSignal(true);
    render(() => <ChatLauncher open={open()} hidden onOpen={vi.fn()} />);
    const before = document.activeElement;
    setOpen(false);
    await Promise.resolve();
    expect(document.activeElement).toBe(before);
  });

  it("does not focus after unmounting", async () => {
    const [open, setOpen] = createSignal(true);
    const { unmount } = render(() => <ChatLauncher open={open()} onOpen={vi.fn()} />);
    setOpen(false);
    unmount();
    await Promise.resolve();
    expect(document.activeElement).toBe(document.body);
  });
});

describe("clampChatWidth", () => {
  it("rounds, clamps, and handles degenerate input", () => {
    expect(clampChatWidth(500.6, 340, 760, 1600)).toBe(501);
    expect(clampChatWidth(100, 340, 760, 1600)).toBe(340);
    expect(clampChatWidth(Number.NaN, 340, 760, 1600)).toBe(340);
    expect(clampChatWidth(Number.POSITIVE_INFINITY, 340, 760, 1600)).toBe(760);
    expect(clampChatWidth(Number.NEGATIVE_INFINITY, 340, 760, 1600)).toBe(340);
    expect(clampChatWidth(9999, 340, 760, Number.NaN)).toBe(760);
    expect(clampChatWidth(9999, Number.NaN, Number.NaN, 1600)).toBe(760);
    expect(clampChatWidth(9999, 340, 760, 200)).toBe(340);
  });
});

describe("ChatSidebar edge cases", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1600 });
    localStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("uses a custom title, storage key and router link", () => {
    const Link: Component<ShellLinkProps> = (props) => (
      <a data-router-link="" href={props.href} class={props.class}>
        {props.children}
      </a>
    );
    localStorage.setItem("my-key", "500");
    render(() => (
      <ChatSidebar open onClose={vi.fn()} title="Helper" storageKey="my-key" expandHref="/help" link={Link}>
        content
      </ChatSidebar>
    ));
    expect(screen.getByRole("complementary", { name: "Helper" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Helper" })).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Open full page" });
    expect(link).toHaveAttribute("data-router-link");
    expect(link).toHaveAttribute("href", "/help");
    expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "500");
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
  });

  it("focuses the aside when opened", async () => {
    render(() => (
      <ChatSidebar open onClose={vi.fn()}>
        content
      </ChatSidebar>
    ));
    await Promise.resolve();
    expect(document.activeElement).toBe(screen.getByRole("complementary"));
  });

  it("jumps to the bounds with Home and End and ignores other keys", () => {
    render(() => (
      <ChatSidebar open onClose={vi.fn()}>
        content
      </ChatSidebar>
    ));
    const separator = screen.getByRole("separator");
    fireEvent.keyDown(separator, { key: "End" });
    expect(separator).toHaveAttribute("aria-valuenow", "760");
    fireEvent.keyDown(separator, { key: "Home" });
    expect(separator).toHaveAttribute("aria-valuenow", "340");
    expect(localStorage.getItem("pelen-chat-width")).toBe("340");
    const event = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
    separator.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(separator).toHaveAttribute("aria-valuenow", "340");
  });

  it("captures the pointer and does not persist a cancelled drag", () => {
    render(() => (
      <ChatSidebar open onClose={vi.fn()}>
        content
      </ChatSidebar>
    ));
    const separator = screen.getByRole("separator");
    const setPointerCapture = vi.fn();
    const hasPointerCapture = vi.fn(() => true);
    const releasePointerCapture = vi.fn();
    Object.assign(separator, { setPointerCapture, hasPointerCapture, releasePointerCapture });
    fireEvent.pointerDown(separator, { clientX: 1000, pointerId: 7 });
    expect(setPointerCapture).toHaveBeenCalledWith(7);
    fireEvent.pointerMove(document, { clientX: 950 });
    expect(separator).toHaveAttribute("aria-valuenow", "470");
    fireEvent.pointerCancel(document);
    expect(releasePointerCapture).toHaveBeenCalledWith(7);
    expect(localStorage.getItem("pelen-chat-width")).toBeNull();
    fireEvent.pointerMove(document, { clientX: 500 });
    expect(separator).toHaveAttribute("aria-valuenow", "470");
  });

  it("tolerates pointer capture errors and ignores non-primary buttons", () => {
    render(() => (
      <ChatSidebar open onClose={vi.fn()}>
        content
      </ChatSidebar>
    ));
    const separator = screen.getByRole("separator");
    fireEvent.pointerDown(separator, { clientX: 1000, button: 2 });
    fireEvent.pointerMove(document, { clientX: 900 });
    expect(separator).toHaveAttribute("aria-valuenow", "420");
    Object.assign(separator, {
      setPointerCapture: () => {
        throw new Error("no capture");
      },
      hasPointerCapture: () => {
        throw new Error("no capture");
      },
    });
    fireEvent.pointerDown(separator, { clientX: 1000 });
    fireEvent.pointerMove(document, { clientX: 990 });
    fireEvent.pointerUp(document);
    expect(separator).toHaveAttribute("aria-valuenow", "430");
    expect(localStorage.getItem("pelen-chat-width")).toBe("430");
  });

  it("ends an active drag when closed", () => {
    const [open, setOpen] = createSignal(true);
    render(() => (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          reopen
        </button>
        <ChatSidebar open={open()} onClose={() => setOpen(false)}>
          content
        </ChatSidebar>
      </>
    ));
    fireEvent.pointerDown(screen.getByRole("separator"), { clientX: 1000 });
    setOpen(false);
    fireEvent.pointerMove(document, { clientX: 800 });
    fireEvent.pointerUp(document);
    expect(localStorage.getItem("pelen-chat-width")).toBeNull();
    setOpen(true);
    expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "420");
  });

  it("ends an active drag on unmount", () => {
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const { unmount } = render(() => (
      <ChatSidebar open onClose={vi.fn()}>
        content
      </ChatSidebar>
    ));
    fireEvent.pointerDown(screen.getByRole("separator"), { clientX: 1000 });
    unmount();
    const removed = removeSpy.mock.calls.map(([type]) => type);
    expect(removed).toEqual(expect.arrayContaining(["pointermove", "pointerup", "pointercancel", "resize"]));
  });

  it("stops listening for Escape once closed", () => {
    const onClose = vi.fn();
    const [open, setOpen] = createSignal(true);
    render(() => (
      <ChatSidebar open={open()} onClose={onClose}>
        content
      </ChatSidebar>
    ));
    setOpen(false);
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.keyDown(document, { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("re-clamps on viewport resize and bound changes without losing the preference", () => {
    const [maxWidth, setMaxWidth] = createSignal(760);
    localStorage.setItem("pelen-chat-width", "700");
    render(() => (
      <ChatSidebar open onClose={vi.fn()} maxWidth={maxWidth()} minWidth={300}>
        content
      </ChatSidebar>
    ));
    const separator = screen.getByRole("separator");
    expect(separator).toHaveAttribute("aria-valuenow", "700");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
    fireEvent(window, new Event("resize"));
    expect(separator).toHaveAttribute("aria-valuemax", "600");
    expect(separator).toHaveAttribute("aria-valuenow", "600");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1600 });
    fireEvent(window, new Event("resize"));
    expect(separator).toHaveAttribute("aria-valuenow", "700");
    setMaxWidth(500);
    expect(separator).toHaveAttribute("aria-valuemax", "500");
    expect(separator).toHaveAttribute("aria-valuenow", "500");
    expect(separator).toHaveAttribute("aria-valuemin", "300");
  });

  it("falls back to the default width when storage is empty or throws", () => {
    localStorage.setItem("pelen-chat-width", "  ");
    const { unmount } = render(() => (
      <ChatSidebar open onClose={vi.fn()}>
        content
      </ChatSidebar>
    ));
    expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "420");
    unmount();

    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    render(() => (
      <ChatSidebar open onClose={vi.fn()} defaultWidth={480}>
        content
      </ChatSidebar>
    ));
    const separator = screen.getByRole("separator");
    expect(separator).toHaveAttribute("aria-valuenow", "480");
    fireEvent.keyDown(separator, { key: "ArrowRight", shiftKey: true });
    expect(separator).toHaveAttribute("aria-valuenow", "416");
  });
});
