import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it } from "vitest";
import { ChatThread } from "../../src/ui/chat/chat-thread.js";
import type { UiMessage } from "../../src/chat/index.js";

const message = (id: string, text = id): UiMessage => ({ id, role: "assistant", parts: [{ type: "text", text }], status: "done", createdAt: 0 });
describe("ChatThread", () => {
  it("exposes a polite log and follows new content while at bottom", () => {
    const [messages, setMessages] = createSignal([message("one")]); const { container } = render(() => <ChatThread messages={messages()} />); const log = container.querySelector('[role="log"]') as HTMLElement;
    expect(log).toHaveAttribute("aria-live", "polite"); Object.defineProperty(log, "scrollHeight", { configurable: true, value: 500 }); Object.defineProperty(log, "clientHeight", { configurable: true, value: 200 }); Object.defineProperty(log, "scrollTop", { configurable: true, writable: true, value: 300 });
    setMessages([message("one"), message("two")]); expect(log.scrollTop).toBe(500);
  });
  it("shows jump to latest when scrolled up and hides it after jumping", () => {
    const [messages, setMessages] = createSignal([message("one")]); const { container } = render(() => <ChatThread messages={messages()} />); const log = container.querySelector('[role="log"]') as HTMLElement;
    Object.defineProperty(log, "scrollHeight", { configurable: true, value: 500 }); Object.defineProperty(log, "clientHeight", { configurable: true, value: 200 }); Object.defineProperty(log, "scrollTop", { configurable: true, writable: true, value: 100 }); fireEvent.scroll(log);
    setMessages([message("one"), message("two")]); expect(log.scrollTop).toBe(100); const jump = screen.getByRole("button", { name: "Jump to latest" }); fireEvent.click(jump); expect(log.scrollTop).toBe(500); expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
  });
  it("renders a supplied empty state", () => { render(() => <ChatThread messages={[]} emptyState={<p>Start chatting</p>} />); expect(screen.getByText("Start chatting")).toBeInTheDocument(); });
  it("establishes a positioning containing block on the scroll log so sr-only descendants cannot inflate document scroll height", () => {
    const { container } = render(() => <ChatThread messages={[message("one", "Hello")]} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    expect(log).toHaveClass("relative", "overflow-y-auto");
  });
});
