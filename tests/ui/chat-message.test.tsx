import { fireEvent, render, screen } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { ChatMessage } from "../../src/ui/chat/chat-message.js";
import type { UiMessage } from "../../src/chat/index.js";

const msg = (role: "user" | "assistant", parts: UiMessage["parts"], extra: Partial<UiMessage> = {}): UiMessage => ({ id: "m1", role, parts, status: "done", createdAt: 0, ...extra });
describe("ChatMessage", () => {
  it("aligns user messages and renders assistant markdown and reasoning", () => {
    const { container, unmount } = render(() => <ChatMessage message={msg("user", [{ type: "text", text: "hello" }])} />); expect(container.firstElementChild).toHaveClass("ml-auto", "bg-primary"); unmount();
    const rendered = render(() => <ChatMessage message={msg("assistant", [{ type: "text", text: "**bold**" }, { type: "reasoning", text: "thinking" }])} />); expect(rendered.container.querySelector("strong")).toHaveTextContent("bold"); expect(screen.getByText("Reasoning").closest("summary")).toBeInTheDocument();
    expect(rendered.container.querySelector('[data-role="assistant"]')).toHaveClass("relative");
  });
  it("expands tool details and renders status icons", () => {
    const part = (status: "running" | "done" | "failed") => ({ type: "tool" as const, id: status, name: "search", args: { q: "x" }, status, summary: "Found it" });
    const { unmount } = render(() => <ChatMessage message={msg("assistant", [part("running"), part("done"), part("failed")])} showToolDetails />);
    const pills = screen.getAllByRole("button", { name: /search/i }); expect(pills).toHaveLength(3); const pill = pills[0]!; expect(pill).toHaveAttribute("aria-expanded", "false"); fireEvent.click(pill); expect(screen.getByText(/"q": "x"/)).toBeInTheDocument(); expect(screen.getByText("Found it")).toBeInTheDocument(); expect(document.querySelector(".animate-spin")).toBeInTheDocument(); expect(document.querySelector(".text-destructive")).toBeInTheDocument(); expect(document.querySelector("svg")).toBeInTheDocument(); unmount();
  });
  it("copies text, offers retry for retryable errors, and allows custom text rendering", async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    try {
    const writeText = vi.fn().mockResolvedValue(undefined); Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } }); const onCopy = vi.fn(); const onRetry = vi.fn();
    render(() => <ChatMessage message={msg("assistant", [{ type: "text", text: "copy me" }], { error: { code: "unavailable", message: "Down", retryable: true } })} onCopy={onCopy} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy message" })); expect(writeText).toHaveBeenCalledWith("copy me"); await vi.waitFor(() => expect(onCopy).toHaveBeenCalledWith("copy me")); expect(screen.getByRole("button", { name: "Copy message" })).toHaveAttribute("data-copied", "true"); expect(screen.getByText("Down")).toBeInTheDocument(); fireEvent.click(screen.getByRole("button", { name: "Retry" })); expect(onRetry).toHaveBeenCalledWith("m1");
    const renderContent = vi.fn(() => <span>custom content</span>); render(() => <ChatMessage message={msg("assistant", [{ type: "text", text: "raw" }])} renderContent={renderContent} />); expect(screen.getByText("custom content")).toBeInTheDocument(); expect(renderContent).toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(navigator, "clipboard", original); else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });
});
