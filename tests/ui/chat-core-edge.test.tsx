import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createRoot, createSignal } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import {
  messageText,
  scriptedReply,
  scriptedTransport,
  type ChatEvent,
  type ChatRequest,
  type UiMessage,
} from "../../src/chat/index.js";
import { AttachmentStrip, formatBytes } from "../../src/ui/chat/attachment-strip.js";
import { ChatComposer, formatElapsed } from "../../src/ui/chat/chat-composer.js";
import { ChatMessage } from "../../src/ui/chat/chat-message.js";
import { ChatThread } from "../../src/ui/chat/chat-thread.js";
import { createPelenChat } from "../../src/ui/chat/create-pelen-chat.js";
import { Markdown, safeHref } from "../../src/ui/chat/markdown.js";
import { ToolCallPill } from "../../src/ui/chat/tool-call-pill.js";

function withChat(opts: Parameters<typeof createPelenChat>[0]) {
  let dispose!: () => void;
  const chat = createRoot((d) => {
    dispose = d;
    return createPelenChat(opts);
  });
  return { chat, dispose };
}

/** Transport that never yields until aborted, and ignores abort entirely when `deaf`. */
function hangingTransport(deaf = false) {
  const requests: ChatRequest[] = [];
  const transport = async function* (req: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
    requests.push(req);
    await new Promise<void>((resolve) => {
      if (!deaf) signal.addEventListener("abort", () => resolve(), { once: true });
    });
    yield { type: "aborted" };
  };
  return { transport, requests };
}

describe("createPelenChat edge cases", () => {
  it("seeds session and messages, uses idFactory and exposes the status label", async () => {
    let n = 0;
    const seen: string[] = [];
    let labelDuringStream: () => string | undefined = () => undefined;
    let observedLabel: string | undefined;
    const transport = async function* (req: ChatRequest): AsyncIterable<ChatEvent> {
      seen.push(req.sessionId ?? "none", req.clientMessageId ?? "");
      yield { type: "session", sessionId: "s9", messageId: "a1" };
      yield { type: "status", phase: "thinking", label: "Thinking hard" };
      // Captured here and asserted outside: a throw inside the transport would be
      // swallowed by streamChat's error handling.
      observedLabel = labelDuringStream();
      yield { type: "delta", text: "ok" };
      yield { type: "done", finishReason: "stop" };
    };
    const initial: UiMessage[] = [{ id: "old", role: "user", parts: [{ type: "text", text: "before" }], status: "done", createdAt: 0 }];
    const { chat, dispose } = withChat({ transport, sessionId: "s9", initialMessages: initial, idFactory: () => `id-${++n}` });
    labelDuringStream = chat.statusLabel;
    expect(chat.sessionId()).toBe("s9");
    await chat.send("hello");
    expect(observedLabel).toBe("Thinking hard");
    expect(seen).toEqual(["s9", "id-1"]);
    expect(chat.messages().map((m) => m.id)).toEqual(["old", "id-1", "a1"]);
    expect(chat.statusLabel()).toBeUndefined();
    dispose();
  });

  it("ignores blank sends and stop/retry when there is nothing to do", async () => {
    const transport = vi.fn(scriptedTransport({ speed: 0, script: [] }));
    const { chat, dispose } = withChat({ transport });
    await chat.send("   ");
    chat.stop();
    await chat.retry();
    await chat.retry("missing");
    expect(transport).not.toHaveBeenCalled();
    expect(chat.messages()).toEqual([]);
    dispose();
  });

  it("stop before the first assistant event records an aborted reply and settles send even with a deaf transport", async () => {
    const { transport } = hangingTransport(true);
    const { chat, dispose } = withChat({ transport });
    const pending = chat.send("hi");
    expect(chat.status()).toBe("streaming");
    chat.stop();
    await pending;
    expect(chat.status()).toBe("idle");
    expect(chat.messages().map((m) => [m.role, m.status])).toEqual([["user", "done"], ["assistant", "aborted"]]);
    dispose();
  });

  it("retries the last assistant by default, forwards attachments and session, and allows sending after stop", async () => {
    const requests: ChatRequest[] = [];
    let call = 0;
    const transport = async function* (req: ChatRequest): AsyncIterable<ChatEvent> {
      requests.push(req);
      call += 1;
      yield* scriptedReply(`reply ${call}`, { sessionId: "s1", messageId: `m${call}` });
    };
    const attachment = { id: "f", name: "f.png", mimeType: "image/png", size: 3 };
    const { chat, dispose } = withChat({ transport });
    await chat.send("look", [attachment]);
    await chat.retry();
    expect(requests[1]).toMatchObject({ sessionId: "s1", regenerate: true, message: { content: "look", attachments: [attachment] } });
    expect(requests[1]?.clientMessageId).toBe(chat.messages()[0]?.id);
    expect(chat.messages().map(messageText)).toEqual(["look", "reply 2"]);
    // retry by user message id regenerates the reply that follows it
    await chat.retry(chat.messages()[0]!.id);
    expect(chat.messages().map(messageText)).toEqual(["look", "reply 3"]);
    dispose();
  });

  it("does not retry when no user message precedes the assistant or when no assistant reply follows the latest user message", async () => {
    const transport = vi.fn(scriptedTransport({ speed: 0, script: [] }));
    const initial: UiMessage[] = [{ id: "a", role: "assistant", parts: [{ type: "text", text: "hi" }], status: "done", createdAt: 0 }];
    const { chat, dispose } = withChat({ transport, initialMessages: initial });
    await chat.retry("a");
    expect(transport).not.toHaveBeenCalled();
    dispose();

    const trailingUser: UiMessage[] = [
      { id: "u1", role: "user", parts: [{ type: "text", text: "first" }], status: "done", createdAt: 0 },
      { id: "a1", role: "assistant", parts: [{ type: "text", text: "reply" }], status: "done", createdAt: 1 },
      { id: "u2", role: "user", parts: [{ type: "text", text: "pending" }], status: "done", createdAt: 2 },
    ];
    const second = withChat({ transport, initialMessages: trailingUser });
    await second.chat.retry();
    expect(transport).not.toHaveBeenCalled();
    expect(second.chat.messages().map((m) => m.id)).toEqual(["u1", "a1", "u2"]);
    second.dispose();
  });

  it("recovers from a throwing callback and ignores late events from superseded streams", async () => {
    const { chat, dispose } = withChat({
      transport: scriptedTransport({ speed: 0, script: scriptedReply("x", { sessionId: "s", messageId: "m" }) }),
      onSession: () => {
        throw new Error("boom");
      },
    });
    await expect(chat.send("q")).rejects.toThrow("boom");
    expect(chat.status()).toBe("idle");
    expect(chat.messages().at(-1)?.status).toBe("aborted");
    dispose();

    const hanging = hangingTransport();
    const second = withChat({ transport: hanging.transport });
    const pending = second.chat.send("first");
    second.chat.loadSession("s2", [{ id: "u", role: "user", parts: [{ type: "text", text: "loaded" }], status: "done", createdAt: 0 }]);
    await pending;
    expect(second.chat.messages().map(messageText)).toEqual(["loaded"]);
    expect(second.chat.status()).toBe("idle");
    second.dispose();
  });

  it("works outside a reactive owner", async () => {
    const chat = createPelenChat({ transport: scriptedTransport({ speed: 0, script: scriptedReply("y") }) });
    await chat.send("z");
    expect(chat.messages()).toHaveLength(2);
  });
});

describe("Markdown edge cases", () => {
  it("handles escapes, rules, loose and ordered lists, nested quotes, tilde and unclosed fences", () => {
    const text = [
      "\\*not em\\* a * b * c",
      "",
      "---",
      "",
      "- one",
      "  continued",
      "",
      "- two",
      "",
      "3. three",
      "4) four",
      "",
      "> outer",
      "> > inner",
      "",
      "~~~",
      "plain",
      "~~~",
      "",
      "line one",
      "line two",
      "",
      "```js",
      "unclosed",
    ].join("\r\n");
    const { container } = render(() => <Markdown text={text} class="extra" />);
    expect(container.firstElementChild).toHaveClass("extra");
    expect(container.querySelector("em")).toBeNull();
    expect(container.textContent).toContain("*not em* a * b * c");
    expect(container.querySelector("hr")).toBeInTheDocument();
    expect(container.querySelectorAll("ul")).toHaveLength(1);
    // continuation lines join the item with a <br>, so textContent concatenates them
    expect([...container.querySelectorAll("ul li")].map((li) => li.textContent)).toEqual(["onecontinued", "two"]);
    expect(container.querySelector("ol")).toHaveAttribute("start", "3");
    expect(container.querySelectorAll("blockquote blockquote")).toHaveLength(1);
    expect(container.querySelector("pre > code:not([data-lang])")).toHaveTextContent("plain");
    expect(container.querySelector('code[data-lang="js"]')).toHaveTextContent("unclosed");
    expect(container.querySelectorAll("br").length).toBeGreaterThanOrEqual(1);
  });

  it("clamps headings, formats link labels and leaves unmatched syntax literal", () => {
    const { container } = render(() => (
      <>
        <Markdown text={"###### deep ##"} />
        <Markdown text={"# top"} headingOffset={-5} />
        <Markdown text={"[**bold link**](https://a.dev/x_(y)) [open `tick *star"} />
        <Markdown text={"**unclosed and [label](/relative)"} />
      </>
    ));
    expect(container.querySelector("h6")).toHaveTextContent(/^deep$/);
    expect(container.querySelector("h1")).toHaveTextContent("top");
    expect(container.querySelector('a[href="https://a.dev/x_(y)"] strong')).toHaveTextContent("bold link");
    expect(container.textContent).toContain("[open `tick *star");
    expect(container.textContent).toContain("**unclosed and [label](/relative)");
    expect(container.querySelectorAll("a")).toHaveLength(1);
  });

  it("re-renders when the text changes", () => {
    const [text, setText] = createSignal("one");
    const { container } = render(() => <Markdown text={text()} />);
    setText("**two**");
    expect(container.querySelector("strong")).toHaveTextContent("two");
  });

  it("safeHref accepts only absolute http(s)/mailto URLs", () => {
    expect(safeHref("  https://x.dev/a  ")).toBe("https://x.dev/a");
    expect(safeHref("HTTP://X.DEV")).toBe("HTTP://X.DEV");
    expect(safeHref("mailto:a@b.dev")).toBe("mailto:a@b.dev");
    for (const bad of ["", "   ", "/relative", "#hash", "java\tscript:alert(1)", "\u0001javascript:alert(1)", "data:text/html,x", "vbscript:x", "file:///etc/passwd", "ftp://x.dev", "https://x.dev/\u0000"]) {
      expect(safeHref(bad)).toBeNull();
    }
  });
});

describe("ToolCallPill, AttachmentStrip and ChatMessage edge cases", () => {
  it("falls back for circular and undefined tool args and collapses again", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    render(() => (
      <>
        <ToolCallPill part={{ type: "tool", id: "1", name: "loop", args: circular, status: "done" }} />
        <ToolCallPill part={{ type: "tool", id: "2", name: "none", args: undefined, status: "failed" }} class="x" />
      </>
    ));
    const loop = screen.getByRole("button", { name: /loop/ });
    fireEvent.click(loop);
    expect(loop).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("[object Object]")).toBeInTheDocument();
    fireEvent.click(loop);
    expect(loop).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByRole("button", { name: /none/ }));
    expect(screen.getByText("undefined")).toBeInTheDocument();
  });

  it("formats sizes and renders statuses and only safe previews", () => {
    expect(formatBytes(12)).toBe("12 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(-1)).toBe("");
    expect(formatBytes(Number.NaN)).toBe("");
    expect(formatElapsed(125_000)).toBe("2:05");
    expect(formatElapsed(-5)).toBe("0:00");
    const { container } = render(() => (
      <AttachmentStrip
        attachments={[
          { id: "1", name: "a.png", size: 10, mimeType: "image/png", status: "ready", previewUrl: "blob:http://x/1" },
          { id: "2", name: "b.png", size: 10, mimeType: "image/png", status: "uploading", previewUrl: "javascript:alert(1)" },
          { id: "3", name: "c.txt", size: 10, mimeType: "text/plain", status: "error", previewUrl: "blob:http://x/3" },
          { id: "4", name: "d.txt", size: 10, mimeType: "text/plain", status: "queued" },
        ]}
      />
    ));
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(container.querySelector("img")).toHaveAttribute("src", "blob:http://x/1");
    expect(container.querySelector('[data-status="error"]')).toHaveClass("text-destructive");
    expect(screen.getByText("Upload failed")).toBeInTheDocument();
    expect(screen.getAllByRole("status")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
  });

  it("renders user attachments, streaming, aborted states and suppresses copy feedback for missing or failing clipboards", async () => {
    const base = { createdAt: 0 };
    const { container } = render(() => (
      <>
        <ChatMessage message={{ ...base, id: "u", role: "user", parts: [{ type: "text", text: "see" }], attachments: [{ id: "f", name: "f.pdf", mimeType: "application/pdf", size: 1 }], status: "done" }} />
        <ChatMessage message={{ ...base, id: "s", role: "assistant", parts: [], status: "streaming" }} />
        <ChatMessage message={{ ...base, id: "x", role: "assistant", parts: [{ type: "text", text: "partial" }], status: "aborted" }} />
        <ChatMessage message={{ ...base, id: "e", role: "assistant", parts: [], status: "error", error: { code: "bad_request", message: "Nope", retryable: false } }} onRetry={vi.fn()} />
      </>
    ));
    expect(screen.getByText("f.pdf")).toBeInTheDocument();
    expect(screen.getByText("Assistant is thinking")).toBeInTheDocument();
    expect(screen.getByText("Stopped")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Nope");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(container.querySelectorAll("button[aria-label='Copy message']")).toHaveLength(1);

    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    try {
      const onCopy = vi.fn();
      const { unmount } = render(() => (
        <ChatMessage message={{ ...base, id: "c", role: "assistant", parts: [{ type: "text", text: "copy" }], status: "done" }} onCopy={onCopy} />
      ));
      const copyButtons = screen.getAllByRole("button", { name: "Copy message" });
      const copyButton = copyButtons[copyButtons.length - 1]!;
      const clipboards = [
        undefined,
        { writeText: () => { throw new Error("denied"); } },
        { writeText: () => Promise.reject(new Error("denied")) },
      ];
      for (const clipboard of clipboards) {
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
        fireEvent.click(copyButton);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(onCopy).not.toHaveBeenCalled();
        expect(copyButton).not.toHaveAttribute("data-copied");
        expect(screen.queryByText("Copied")).toBeNull();
      }
      unmount();
    } finally {
      if (original) {
        Object.defineProperty(navigator, "clipboard", original);
      } else {
        delete (navigator as { clipboard?: unknown }).clipboard;
      }
    }
  });
});

describe("ChatComposer and ChatThread edge cases", () => {
  it("sends with the button, hides attach without opt-in and respects disabled", () => {
    const onSend = vi.fn();
    const { unmount } = render(() => <ChatComposer onSend={onSend} placeholder="Ask" />);
    expect(screen.queryByRole("button", { name: "Attach files" })).toBeNull();
    const box = screen.getByPlaceholderText("Ask");
    fireEvent.input(box, { target: { value: "  hi  " } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(onSend).toHaveBeenCalledWith("hi");
    expect(box).toHaveValue("");
    fireEvent.keyDown(box, { key: "Enter", keyCode: 229 });
    unmount();
    render(() => <ChatComposer onSend={onSend} disabled value="text" />);
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("toggles recording from the built-in mic and ignores an empty file selection", () => {
    const onToggle = vi.fn();
    const onAttach = vi.fn();
    const { container } = render(() => <ChatComposer onSend={vi.fn()} onAttach={onAttach} voice={{ state: "recording", onToggle }} />);
    expect(container.querySelector(".animate-pulse")).toBeInTheDocument();
    expect(screen.getByText("0:00")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop recording" }));
    expect(onToggle).toHaveBeenCalledTimes(1);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input);
    expect(onAttach).not.toHaveBeenCalled();
  });

  it("forwards retry, marks streaming busy and follows growing tool parts", () => {
    const onRetry = vi.fn();
    const tool = (status: "running" | "done"): UiMessage => ({ id: "t", role: "assistant", parts: [{ type: "tool", id: "1", name: "search", args: {}, status }], status: "error", error: { code: "timeout", message: "Slow", retryable: true }, createdAt: 0 });
    const [messages, setMessages] = createSignal<UiMessage[]>([tool("running")]);
    const { container } = render(() => <ChatThread messages={messages()} streaming onRetry={onRetry} renderContent={(part) => <span>{part.text}</span>} emptyState={<p>Empty</p>} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    expect(log).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("Empty")).toBeNull();
    Object.defineProperty(log, "scrollHeight", { configurable: true, value: 900 });
    setMessages([tool("done")]);
    expect(log.scrollTop).toBe(900);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith("t");
    setMessages([]);
    expect(screen.getByText("Empty")).toBeInTheDocument();
  });
});
