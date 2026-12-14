import { render, screen } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { describe, expect, it, vi } from "vitest";
import { scriptedReply, scriptedTransport } from "../../src/chat/index.js";
import type { ComposerAttachment } from "../../src/ui/chat/attachment-strip.js";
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

  it("forwards ready attachment refs from composer.attachments on text and attachment-only submits", async () => {
    const user = userEvent.setup();
    const capturedRequests: Array<{ content: string; attachments?: unknown[] }> = [];
    const chat = createPelenChat({
      transport: scriptedTransport({
        speed: 0,
        script: (req) => {
          capturedRequests.push({
            content: req.message.content,
            ...(req.message.attachments ? { attachments: req.message.attachments } : {}),
          });
          return scriptedReply(`Got ${req.message.attachments?.length ?? 0} files: ${req.message.content}`, {
            sessionId: "s1",
            messageId: `m${capturedRequests.length}`,
          });
        },
      }),
    });

    const readyAttachment: ComposerAttachment = {
      id: "a-ready",
      name: "spec.png",
      size: 512,
      mimeType: "image/png",
      status: "ready",
      previewUrl: "blob:http://localhost/spec",
    };
    const [attachments, setAttachments] = createSignal<ComposerAttachment[]>([
      readyAttachment,
      { id: "a-uploading", name: "pending.pdf", size: 1024, mimeType: "application/pdf", status: "uploading" },
      { id: "a-error", name: "failed.txt", size: 64, mimeType: "text/plain", status: "error" },
    ]);

    render(() => <ChatPanel chat={chat} composer={{ get attachments() { return attachments(); } }} />);

    // Sending is gated while any attachment is uploading or failed.
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    setAttachments([readyAttachment]);

    // Attachment-only submit
    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByText("Got 1 files:")).toBeInTheDocument();
    expect(capturedRequests[0]).toEqual({
      content: "",
      attachments: [{ id: "a-ready", name: "spec.png", mimeType: "image/png", size: 512, url: "blob:http://localhost/spec" }],
    });
    expect(capturedRequests[0]?.attachments?.[0]).not.toHaveProperty("previewUrl");

    // Text + attachment submit
    await user.type(screen.getByRole("textbox"), "inspect this{enter}");
    expect(await screen.findByText("Got 1 files: inspect this")).toBeInTheDocument();
    expect(capturedRequests[1]).toEqual({
      content: "inspect this",
      attachments: [{ id: "a-ready", name: "spec.png", mimeType: "image/png", size: 512, url: "blob:http://localhost/spec" }],
    });
  });

  it("routes suggestion submissions through onSend with ready attachments", async () => {
    const user = userEvent.setup();
    const chat = makeChat();
    const sendSpy = vi.spyOn(chat, "send");
    const onSend = vi.fn();
    const readyNote: ComposerAttachment = {
      id: "r1",
      name: "notes.md",
      size: 128,
      mimeType: "text/markdown",
      status: "ready",
      previewUrl: "blob:private",
    };
    const [attachments, setAttachments] = createSignal<ComposerAttachment[]>([
      readyNote,
      { id: "r2", name: "pending.md", size: 256, mimeType: "text/markdown", status: "uploading" },
    ]);
    render(() => (
      <ChatPanel
        chat={chat}
        onSend={onSend}
        suggestions={["Summarize"]}
        composer={{ get attachments() { return attachments(); } }}
      />
    ));
    await user.click(screen.getByRole("button", { name: "Summarize" }));
    expect(onSend).not.toHaveBeenCalled();

    setAttachments([readyNote]);
    await user.click(screen.getByRole("button", { name: "Summarize" }));
    expect(onSend).toHaveBeenCalledExactlyOnceWith("Summarize", [
      { id: "r1", name: "notes.md", mimeType: "text/markdown", size: 128 },
    ]);
    expect(sendSpy).not.toHaveBeenCalled();
  });

  it("invokes custom onSend with text and ready attachment refs instead of calling chat.send directly", async () => {
    const user = userEvent.setup();
    const chat = makeChat();
    const sendSpy = vi.spyOn(chat, "send");
    const onSend = vi.fn();

    const { unmount } = render(() => (
      <ChatPanel
        chat={chat}
        onSend={onSend}
        composer={{
          attachments: [
            { id: "r1", name: "notes.md", size: 128, mimeType: "text/markdown", status: "ready" },
          ],
        }}
      />
    ));

    await user.type(screen.getByRole("textbox"), "summary{enter}");
    expect(onSend).toHaveBeenCalledWith("summary", [
      { id: "r1", name: "notes.md", mimeType: "text/markdown", size: 128 },
    ]);
    expect(sendSpy).not.toHaveBeenCalled();
    unmount();

    const onPlainSend = vi.fn();
    render(() => <ChatPanel chat={chat} onSend={onPlainSend} />);
    await user.type(screen.getByRole("textbox"), "plain{enter}");
    expect(onPlainSend).toHaveBeenCalledWith("plain", undefined);
    expect(sendSpy).not.toHaveBeenCalled();
  });
});

describe("Chat surface accessibility", () => {
  it("keeps a sidebar containing a chat panel accessible", async () => {
    const { container } = render(() => <ChatSidebar open onClose={vi.fn()}><ChatPanel chat={createPelenChat({ transport: scriptedTransport({ speed: 0, script: () => scriptedReply("hello", { sessionId: "s1", messageId: "m1" }) }) })} /></ChatSidebar>);
    expect(await axe(container)).toHaveNoViolations();
  });
});
