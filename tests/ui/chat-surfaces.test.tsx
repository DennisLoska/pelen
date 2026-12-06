import { render, screen } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import { scriptedReply, scriptedTransport } from "../../src/chat/index.js";
import { ChatPanel } from "../../src/ui/chat/chat-panel.js";
import { ChatSessionList } from "../../src/ui/chat/chat-session-list.js";
import { ChatSidebar } from "../../src/ui/chat/chat-sidebar.js";
import { createPelenChat } from "../../src/ui/chat/create-pelen-chat.js";

describe("ChatSessionList", () => {
  it("selects sessions, marks the active item, and starts a new chat", async () => {
    const user = userEvent.setup(); const onNew = vi.fn(); const onSelect = vi.fn();
    render(() => <ChatSessionList sessions={[{ id: "s1", title: "First", updatedAt: 1, messageCount: 2 }, { id: "s2", title: "Second", updatedAt: 2, messageCount: 1 }]} activeId="s2" onSelect={onSelect} onNew={onNew} />);
    await user.click(screen.getByRole("button", { name: "New chat" }));
    await user.click(screen.getByRole("button", { name: "First" }));
    expect(onNew).toHaveBeenCalledOnce(); expect(onSelect).toHaveBeenCalledWith("s1");
    expect(screen.getByRole("button", { name: "Second" })).toHaveAttribute("aria-current", "true");
  });

  it("shows an empty state and three loading skeletons", () => {
    const props = { onSelect: vi.fn(), onNew: vi.fn() };
    const { unmount } = render(() => <ChatSessionList sessions={[]} {...props} />);
    expect(screen.getByText("No conversations yet")).toBeInTheDocument();
    unmount();
    const { container } = render(() => <ChatSessionList sessions={[]} loading {...props} />);
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(3);
  });
});

describe("ChatPanel", () => {
  const makeChat = () => createPelenChat({ transport: scriptedTransport({ speed: 0, script: (req) => scriptedReply("Reply: " + req.message.content, { sessionId: "s1", messageId: "m1" }) }) });

  it("renders a page thread and composer, and streams a suggestion reply", async () => {
    const user = userEvent.setup();
    render(() => <ChatPanel chat={makeChat()} variant="page" suggestions={["What is pelen?"]} />);
    expect(screen.getByRole("log")).toBeInTheDocument(); expect(screen.getByRole("textbox")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "What is pelen?" }));
    expect(await screen.findByText("Reply: What is pelen?")).toBeInTheDocument();
  });

  it("places notice above the thread, supports drawer sizing, attachments and voice", () => {
    const { container } = render(() => <ChatPanel chat={makeChat()} variant="drawer" notice={<div>Notice</div>} composer={{ allowAttachments: true, voice: { state: "idle", onToggle: vi.fn() } }} />);
    const notice = screen.getByText("Notice"); const thread = screen.getByRole("log");
    expect(notice.compareDocumentPosition(thread) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.firstElementChild).toHaveClass("h-full");
    expect(screen.getByRole("button", { name: "Attach files" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start voice input" })).toBeInTheDocument();
  });

  it("sends through the composer and renders the streamed reply", async () => {
    const user = userEvent.setup(); render(() => <ChatPanel chat={makeChat()} />);
    await user.type(screen.getByRole("textbox"), "hello{enter}");
    expect(await screen.findByText("Reply: hello")).toBeInTheDocument();
  });
});

describe("Chat surface accessibility", () => {
  it("keeps a sidebar containing a chat panel accessible", async () => {
    const { container } = render(() => <ChatSidebar open onClose={vi.fn()}><ChatPanel chat={createPelenChat({ transport: scriptedTransport({ speed: 0, script: () => scriptedReply("hello", { sessionId: "s1", messageId: "m1" }) }) })} /></ChatSidebar>);
    expect(await axe(container)).toHaveNoViolations();
  });
});
