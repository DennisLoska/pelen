import { fireEvent, render, screen } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ChatComposer, formatElapsed } from "../../src/ui/chat/chat-composer.js";

describe("ChatComposer", () => {
  it("renders the single row and submits on Enter, preserving Shift+Enter", async () => {
    const user = userEvent.setup(); const onSend = vi.fn(); const { container } = render(() => <ChatComposer onSend={onSend} />);
    const textarea = screen.getByRole("textbox"); const row = textarea.parentElement!;
    expect(row).toHaveClass("flex", "items-end", "rounded-2xl", "border-input", "bg-card"); expect(textarea).toHaveAttribute("rows", "1"); expect(textarea).toHaveClass("min-h-9", "max-h-[160px]", "leading-5");
    await user.type(textarea, "hello{enter}"); expect(onSend).toHaveBeenCalledWith("hello"); expect(textarea).toHaveValue("");
    await user.type(textarea, "a"); await user.keyboard("{Shift>}{Enter}{/Shift}"); expect(onSend).toHaveBeenCalledTimes(1); expect(textarea).toHaveValue("a\n");
    expect(container.querySelector("textarea")).toBe(textarea);
  });
  it("handles disabled, whitespace, IME, and streaming stop", async () => {
    const user = userEvent.setup(); const onSend = vi.fn(); const onStop = vi.fn();
    const { unmount } = render(() => <ChatComposer onSend={onSend} onStop={onStop} />); const box = screen.getByRole("textbox");
    await user.type(box, "   "); expect(screen.getByRole("button", { name: /send/i })).toBeDisabled();
    await user.clear(box);
    await user.type(box, "hello");
    expect(screen.getByRole("button", { name: /send/i })).not.toBeDisabled();
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    expect(onSend).not.toHaveBeenCalled();
    unmount();
    render(() => <ChatComposer onSend={onSend} onStop={onStop} streaming />); const streamingBox = screen.getByRole("textbox");
    expect(screen.getByRole("button", { name: "Stop generating" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Stop generating" }));
    const escEvent = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    fireEvent(streamingBox, escEvent);
    expect(escEvent.defaultPrevented).toBe(true);
    fireEvent.keyDown(streamingBox, { key: "Enter" });
    expect(onStop).toHaveBeenCalledTimes(2);
    expect(onSend).not.toHaveBeenCalled();
  });
  it("uploads and removes attachments, supports voice modes, and autogrows", async () => {
    const user = userEvent.setup(); const onAttach = vi.fn(); const onRemoveAttachment = vi.fn(); const onToggle = vi.fn();
    const { container, unmount } = render(() => <ChatComposer onSend={vi.fn()} allowAttachments onAttach={onAttach} accept="image/*" attachments={[{ id: "a1", name: "report.pdf", size: 1024, mimeType: "application/pdf", status: "ready" }]} onRemoveAttachment={onRemoveAttachment} voice={{ state: "idle", onToggle }} />);
    const attach = screen.getByRole("button", { name: "Attach files" }); await user.click(attach); const input = container.querySelector<HTMLInputElement>('input[type="file"]')!; expect(input).toHaveAttribute("accept", "image/*"); expect(input).toHaveAttribute("multiple"); const file = new File(["x"], "x.png", { type: "image/png" }); await user.upload(input, file); expect(onAttach).toHaveBeenCalledWith([file]); expect(input.value).toBe("");
    await user.click(screen.getByRole("button", { name: "Remove report.pdf" })); expect(onRemoveAttachment).toHaveBeenCalledWith("a1"); expect(await screen.findByRole("button", { name: "Start voice input" })).toBeInTheDocument(); await user.click(screen.getByRole("button", { name: "Start voice input" })); expect(onToggle).toHaveBeenCalled(); unmount();
    render(() => <ChatComposer onSend={vi.fn()} voice={{ state: "recording", elapsedMs: 7300, onToggle }} />); expect(screen.getByRole("button", { name: "Stop recording" })).toHaveAttribute("aria-pressed", "true"); expect(screen.getByText("0:07")).toBeInTheDocument(); expect(container.querySelector(".animate-pulse")).toBeNull();
    expect(formatElapsed(7300)).toBe("0:07");
  });
  it("supports transcribing, full micSlot replacement, and controlled values", async () => {
    const user = userEvent.setup(); const onInput = vi.fn();
    const { unmount: unmountTranscribing } = render(() => (
      <ChatComposer onSend={vi.fn()} voice={{ state: "transcribing", onToggle: vi.fn() }} />
    ));
    expect(screen.getByRole("button", { name: "Transcribing…" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Start voice input" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Stop recording" })).toBeNull();
    unmountTranscribing();

    for (const voiceState of ["idle", "recording", "transcribing"] as const) {
      const { container, unmount } = render(() => (
        <ChatComposer
          onSend={vi.fn()}
          voice={{ state: voiceState, elapsedMs: 5000, onToggle: vi.fn() }}
          micSlot={<button type="button">Custom mic</button>}
        />
      ));
      expect(screen.getByRole("button", { name: "Custom mic" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Start voice input" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Stop recording" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Transcribing…" })).toBeNull();
      expect(screen.queryByText("0:05")).toBeNull();
      expect(container.querySelector(".animate-pulse")).toBeNull();
      unmount();
    }

    render(() => <ChatComposer value="external" onInput={onInput} onSend={vi.fn()} />);
    expect(screen.getByRole("textbox")).toHaveValue("external");
    await user.type(screen.getByRole("textbox"), "x");
    expect(onInput).toHaveBeenCalled();
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    Object.defineProperty(textarea, "scrollHeight", { configurable: true, value: 300 });
    fireEvent.input(textarea, { target: { value: "long" } });
    expect(textarea.style.height).toBe("160px");
  });
  it("falls back to built-in voice controls when micSlot is null, false, or undefined", async () => {
    const user = userEvent.setup();
    for (const emptySlot of [null, false, undefined] as const) {
      const onToggle = vi.fn();
      const { unmount } = render(() => (
        <ChatComposer
          onSend={vi.fn()}
          voice={{ state: "idle", onToggle }}
          micSlot={emptySlot}
        />
      ));
      const voiceBtn = screen.getByRole("button", { name: "Start voice input" });
      expect(voiceBtn).toBeInTheDocument();
      await user.click(voiceBtn);
      expect(onToggle).toHaveBeenCalledTimes(1);
      unmount();
    }
  });
  it("allows attachment-only submission when ready attachments exist, but blocks non-ready attachments with empty text", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const { unmount } = render(() => (
      <ChatComposer
        onSend={onSend}
        attachments={[
          { id: "q1", name: "queued.txt", size: 12, mimeType: "text/plain", status: "queued" },
          { id: "u1", name: "loading.png", size: 24, mimeType: "image/png", status: "uploading" },
          { id: "e1", name: "broken.pdf", size: 36, mimeType: "application/pdf", status: "error" },
        ]}
      />
    ));
    const sendBtn = screen.getByRole("button", { name: "Send message" });
    expect(sendBtn).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    unmount();

    const { unmount: unmountReady } = render(() => (
      <ChatComposer
        onSend={onSend}
        attachments={[
          { id: "r1", name: "photo.png", size: 2048, mimeType: "image/png", status: "ready", previewUrl: "blob:http://localhost/1" },
        ]}
      />
    ));
    const readySendBtn = screen.getByRole("button", { name: "Send message" });
    expect(readySendBtn).toBeEnabled();
    await user.click(readySendBtn);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenLastCalledWith("");

    const readyBox = screen.getByRole("textbox");
    await user.type(readyBox, "   ");
    fireEvent.keyDown(readyBox, { key: "Enter" });
    expect(onSend).toHaveBeenCalledTimes(2);
    expect(onSend).toHaveBeenLastCalledWith("");
    expect(readyBox).toHaveValue("");
    unmountReady();

    render(() => (
      <ChatComposer
        onSend={onSend}
        disabled
        attachments={[
          { id: "r2", name: "photo.png", size: 2048, mimeType: "image/png", status: "ready" },
        ]}
      />
    ));
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
  });
});
