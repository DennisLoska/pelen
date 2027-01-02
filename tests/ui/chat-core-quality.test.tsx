import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createRoot, createSignal } from "solid-js";
import { createStore } from "solid-js/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  scriptedReply,
  type ChatEvent,
  type ChatRequest,
  type UiMessage,
} from "../../src/chat/index.js";
import { ChatComposer } from "../../src/ui/chat/chat-composer.js";
import { ChatMessage } from "../../src/ui/chat/chat-message.js";
import { ChatThread } from "../../src/ui/chat/chat-thread.js";
import { createPelenChat } from "../../src/ui/chat/create-pelen-chat.js";
import { Markdown } from "../../src/ui/chat/markdown.js";
import { ToolCallPill } from "../../src/ui/chat/tool-call-pill.js";

function withChat(opts: Parameters<typeof createPelenChat>[0]) {
  let dispose!: () => void;
  const chat = createRoot((d) => {
    dispose = d;
    return createPelenChat(opts);
  });
  return { chat, dispose };
}

const userMsg = (id: string, text: string): UiMessage => ({ id, role: "user", parts: [{ type: "text", text }], status: "done", createdAt: 0 });
const assistantMsg = (id: string, text: string, extra: Partial<UiMessage> = {}): UiMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "text", text }],
  status: "done",
  createdAt: 0,
  ...extra,
});

/** Transport whose calls are scripted per invocation; records every request. */
function sequenceTransport(...scripts: ((req: ChatRequest) => Iterable<ChatEvent> | AsyncIterable<ChatEvent>)[]) {
  const requests: ChatRequest[] = [];
  let call = 0;
  const transport = async function* (req: ChatRequest): AsyncIterable<ChatEvent> {
    requests.push(req);
    const script = scripts[Math.min(call, scripts.length - 1)];
    call += 1;
    if (script) yield* script(req);
  };
  return { transport, requests };
}

async function* failBeforeSession(): AsyncIterable<ChatEvent> {
  yield { type: "error", code: "unavailable", message: "down", retryable: true };
}

describe("createPelenChat retry acknowledgement", () => {
  it("regenerates only after the server acknowledged the turn with a session event", async () => {
    const { transport, requests } = sequenceTransport(
      async function* () {
        yield { type: "session", sessionId: "s1", messageId: "m1" };
        yield { type: "error", code: "unavailable", message: "down", retryable: true };
      },
      () => scriptedReply("ok", { sessionId: "s1", messageId: "m2" }),
    );
    const { chat, dispose } = withChat({ transport });
    await chat.send("q");
    await chat.retry();
    expect(requests[1]).toMatchObject({ sessionId: "s1", regenerate: true, clientMessageId: requests[0]?.clientMessageId });
    dispose();
  });

  it("resubmits (without regenerate) a turn that failed before acknowledgement with no prior session", async () => {
    const { transport, requests } = sequenceTransport(failBeforeSession, () => scriptedReply("ok", { sessionId: "s1", messageId: "m1" }));
    const { chat, dispose } = withChat({ transport });
    await chat.send("hello");
    expect(chat.status()).toBe("error");
    await chat.retry();
    expect(requests[1]?.regenerate).toBeUndefined();
    expect(requests[1]?.sessionId).toBeUndefined();
    expect(requests[1]).toMatchObject({ message: { content: "hello" }, clientMessageId: requests[0]?.clientMessageId });
    expect(chat.messages().filter((m) => m.role === "user")).toHaveLength(1);
    expect(chat.messages().map((m) => m.role)).toEqual(["user", "assistant"]);
    dispose();
  });

  it("resubmits an unacknowledged turn on an existing session instead of regenerating the previous turn", async () => {
    const { transport, requests } = sequenceTransport(
      () => scriptedReply("first reply", { sessionId: "s1", messageId: "m1" }),
      failBeforeSession,
      () => scriptedReply("second reply", { sessionId: "s1", messageId: "m2" }),
    );
    let seq = 0;
    const { chat, dispose } = withChat({ transport, idFactory: () => `u${++seq}` });
    await chat.send("first");
    await chat.send("second");
    expect(chat.status()).toBe("error");
    await chat.retry();
    expect(requests[1]?.clientMessageId).toBe("u2");
    expect(requests[2]?.regenerate).toBeUndefined();
    expect(requests[2]).toMatchObject({ sessionId: "s1", message: { content: "second" }, clientMessageId: "u2" });
    expect(chat.messages().filter((m) => m.role === "user")).toHaveLength(2);
    dispose();
  });

  it("keeps an acknowledged turn regenerable even when a regenerate attempt fails before acknowledgement", async () => {
    const { transport, requests } = sequenceTransport(
      () => scriptedReply("first", { sessionId: "s1", messageId: "m1" }),
      failBeforeSession,
      () => scriptedReply("again", { sessionId: "s1", messageId: "m2" }),
    );
    const { chat, dispose } = withChat({ transport });
    await chat.send("q");
    await chat.retry();
    await chat.retry();
    expect(requests[1]?.regenerate).toBe(true);
    expect(requests[2]?.regenerate).toBe(true);
    dispose();
  });

  it("treats seeded and loaded session history as acknowledged and forgets it on reset", async () => {
    const { transport, requests } = sequenceTransport(() => scriptedReply("re", { sessionId: "s1", messageId: "m9" }));
    const seeded = withChat({ transport, sessionId: "s1", initialMessages: [userMsg("u1", "hi"), assistantMsg("a1", "yo")] });
    await seeded.chat.retry();
    expect(requests[0]).toMatchObject({ sessionId: "s1", regenerate: true, clientMessageId: "u1" });
    seeded.dispose();

    const loaded = withChat({ transport });
    loaded.chat.loadSession("s2", [userMsg("u2", "hey"), assistantMsg("a2", "there")]);
    await loaded.chat.retry();
    expect(requests[1]).toMatchObject({ sessionId: "s2", regenerate: true, clientMessageId: "u2" });
    loaded.chat.reset();
    expect(loaded.chat.messages()).toEqual([]);
    loaded.dispose();

    // Seeded messages without a session were never acknowledged by a server.
    const unsessioned = withChat({ transport, initialMessages: [userMsg("u3", "x"), assistantMsg("a3", "y")] });
    await unsessioned.chat.retry();
    expect(requests[2]?.regenerate).toBeUndefined();
    unsessioned.dispose();
  });
});

describe("createPelenChat stream cleanup", () => {
  it.each([
    ["onSession", { onSession: () => { throw new Error("boom"); } }],
    ["onError", { onError: () => { throw new Error("boom"); } }],
  ] as const)("aborts the controller and closes the transport when %s throws", async (_name, callbacks) => {
    let signalSeen: AbortSignal | undefined;
    let cleaned = false;
    const transport = async function* (_req: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
      signalSeen = signal;
      try {
        yield { type: "session", sessionId: "s", messageId: "m" };
        yield { type: "error", code: "unavailable", message: "down", retryable: true };
        yield { type: "delta", text: "never" };
      } finally {
        cleaned = true;
      }
    };
    const { chat, dispose } = withChat({ transport, ...callbacks });
    await expect(chat.send("q")).rejects.toThrow("boom");
    await vi.waitFor(() => expect(cleaned).toBe(true));
    expect(signalSeen?.aborted).toBe(true);
    expect(chat.status()).not.toBe("streaming");
    dispose();
  });

  it("keeps abort listeners bounded over a long stream", async () => {
    const add = vi.spyOn(EventTarget.prototype, "addEventListener");
    const remove = vi.spyOn(EventTarget.prototype, "removeEventListener");
    try {
      let signalSeen: AbortSignal | undefined;
      const outstanding = (): number => {
        const count = (spy: typeof add | typeof remove): number =>
          spy.mock.calls.filter((call, index) => call[0] === "abort" && spy.mock.contexts[index] === signalSeen).length;
        return count(add) - count(remove);
      };
      let maxOutstanding = 0;
      const transport = async function* (_req: ChatRequest, signal: AbortSignal): AsyncIterable<ChatEvent> {
        signalSeen = signal;
        yield { type: "session", sessionId: "s", messageId: "m" };
        for (let i = 0; i < 300; i += 1) {
          maxOutstanding = Math.max(maxOutstanding, outstanding());
          yield { type: "delta", text: "x" };
        }
        yield { type: "done", finishReason: "stop" };
      };
      const { chat, dispose } = withChat({ transport });
      await chat.send("go");
      expect(chat.messages().at(-1)?.status).toBe("done");
      expect(maxOutstanding).toBeLessThanOrEqual(2);
      expect(outstanding()).toBeLessThanOrEqual(1);
      dispose();
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });
});

describe("Markdown quality", () => {
  it("renders combined and nested bold/italic", () => {
    const { container } = render(() => (
      <>
        <Markdown text={"***bold italic***"} />
        <Markdown text={"**bold *and italic* bold**"} />
        <Markdown text={"*it **strong** it*"} />
        <Markdown text={"*a **b***"} />
      </>
    ));
    const roots = [...container.children];
    const triple = roots[0]!;
    expect(triple.querySelector("strong em, em strong")).toHaveTextContent(/^bold italic$/);
    expect(triple.textContent).toBe("bold italic");
    const nested = roots[1]!;
    expect(nested.querySelector("strong")).toHaveTextContent(/^bold and italic bold$/);
    expect(nested.querySelector("strong em")).toHaveTextContent(/^and italic$/);
    expect(roots[2]!.querySelector("em strong")).toHaveTextContent(/^strong$/);
    expect(roots[2]!.querySelector("em")).toHaveTextContent(/^it strong it$/);
    expect(roots[3]!.querySelector("em strong")).toHaveTextContent(/^b$/);
    expect(roots[3]!.textContent).toBe("a b");
  });

  it("honors escaped delimiters inside and around emphasis", () => {
    const { container } = render(() => (
      <>
        <Markdown text={"*a \\* b*"} />
        <Markdown text={"**x \\*\\* y**"} />
        <Markdown text={"\\\\*em*"} />
        <Markdown text={"\\`not code\\` and \\[not link](https://x.dev)"} />
      </>
    ));
    const roots = [...container.children];
    expect(roots[0]!.querySelector("em")).toHaveTextContent(/^a \* b$/);
    expect(roots[1]!.querySelector("strong")).toHaveTextContent(/^x \*\* y$/);
    expect(roots[2]!.textContent).toBe("\\em");
    expect(roots[2]!.querySelector("em")).toHaveTextContent(/^em$/);
    expect(roots[3]!.querySelector("code")).toBeNull();
    // The bare URL is a link of its own (GFM autolink), not the target of the escaped bracket.
    expect(roots[3]!.querySelector("a")).toHaveTextContent(/^https:\/\/x\.dev$/);
    expect(roots[3]!.textContent).toBe("`not code` and [not link](https://x.dev)");
  });

  it.each([
    ["unmatched emphasis", "*a ".repeat(20_000)],
    ["unmatched strong", "**a ".repeat(20_000)],
    ["unmatched brackets", "[a".repeat(30_000)],
    ["unmatched parens", "[a](".repeat(20_000)],
    ["star runs", `a${"*".repeat(50_000)}`],
    ["backticks", `a${"`".repeat(50_000)}`],
  ])("parses pathological %s in linear time", (_name, text) => {
    const started = performance.now();
    const { container } = render(() => <Markdown text={text} />);
    const elapsed = performance.now() - started;
    expect(container.textContent).toBe(text.trim());
    expect(elapsed).toBeLessThan(500);
  });

  it("only opens a fence on a complete opening line and keeps the first info word as the language", () => {
    const { container } = render(() => (
      <>
        <Markdown text={"```ts extra ```"} />
        <Markdown text={"```ts title=x\nconst a = 1\n```"} />
        <Markdown text={"~~~py`odd\nprint(1)\n~~~"} />
      </>
    ));
    const [malformed, info, tilde] = [...container.children];
    expect(malformed!.querySelector("pre")).toBeNull();
    expect(malformed!.textContent).toContain("ts extra");
    expect(info!.querySelector('pre > code[data-lang="ts"]')).toHaveTextContent("const a = 1");
    expect(tilde!.querySelector('pre > code[data-lang="py`odd"]')).toHaveTextContent("print(1)");
  });

  it("normalizes fractional and non-finite heading offsets", () => {
    const { container } = render(() => (
      <>
        <Markdown text={"# frac"} headingOffset={1.7} />
        <Markdown text={"# nan"} headingOffset={Number.NaN} />
        <Markdown text={"# inf"} headingOffset={Number.POSITIVE_INFINITY} />
      </>
    ));
    expect(container.querySelector("h2")).toHaveTextContent("frac");
    expect([...container.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["nan", "inf"]);
    for (const el of container.querySelectorAll("*")) {
      expect(el.tagName).toMatch(/^(DIV|H[1-6])$/);
    }
  });
});

describe("ToolCallPill unserializable args", () => {
  it("never throws for args whose JSON and string conversions both throw", () => {
    const hostile = {
      [Symbol.toPrimitive]() {
        throw new Error("boom");
      },
      get a() {
        throw new Error("boom");
      },
    };
    const bare = Object.create(null) as Record<string, unknown>;
    bare.self = bare;
    render(() => (
      <>
        <ToolCallPill part={{ type: "tool", id: "1", name: "hostile", args: hostile, status: "done" }} />
        <ToolCallPill part={{ type: "tool", id: "2", name: "bare", args: bare, status: "done" }} />
        <ToolCallPill part={{ type: "tool", id: "3", name: "sym", args: Symbol("s"), status: "done" }} />
      </>
    ));
    fireEvent.click(screen.getByRole("button", { name: /hostile/ }));
    fireEvent.click(screen.getByRole("button", { name: /bare/ }));
    fireEvent.click(screen.getByRole("button", { name: /sym/ }));
    expect(screen.getAllByText("[unserializable]")).toHaveLength(2);
    expect(screen.getByText("Symbol(s)")).toBeInTheDocument();
  });
});

describe("ChatComposer controlled sync, autogrow and focus", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the textarea in sync with a parent that rejects or clamps input", () => {
    const onSend = vi.fn();
    const [value, setValue] = createSignal("abcde");
    render(() => <ChatComposer value={value()} onInput={(v) => setValue(v.slice(0, 5))} onSend={onSend} />);
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.input(box, { target: { value: "abcdef" } });
    expect(value()).toBe("abcde");
    expect(box.value).toBe("abcde");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("abcde");

    const rejecting = render(() => <ChatComposer value="fixed" onInput={() => undefined} onSend={onSend} />);
    const fixed = rejecting.container.querySelector("textarea")!;
    fireEvent.input(fixed, { target: { value: "fixedX" } });
    expect(fixed.value).toBe("fixed");
  });

  it("autogrows for initial content and external controlled updates", () => {
    let height = 90;
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(() => height);
    const [value, setValue] = createSignal("initial");
    render(() => <ChatComposer value={value()} onSend={vi.fn()} />);
    const box = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(box.style.height).toBe("90px");
    height = 130;
    setValue("a\nb\nc");
    expect(box.value).toBe("a\nb\nc");
    expect(box.style.height).toBe("130px");
    height = 400;
    setValue("very\nlong");
    expect(box.style.height).toBe("160px");
  });

  it("shows a keyboard focus ring on the composer row", () => {
    render(() => <ChatComposer onSend={vi.fn()} />);
    const row = screen.getByRole("textbox").parentElement!;
    expect(row).toHaveClass("flex", "items-end", "rounded-2xl", "border-input", "bg-card", "focus-within:ring-2", "focus-within:ring-ring");
    expect(screen.getByRole("textbox")).toHaveClass("min-h-9", "max-h-[160px]");
  });
});

describe("ChatMessage copy feedback", () => {
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  afterEach(() => {
    if (original) {
      Object.defineProperty(navigator, "clipboard", original);
    } else {
      delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  const setClipboard = (value: unknown): void => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value });
  };

  it("reports a copy and shows feedback only after the clipboard write resolves", async () => {
    let resolveWrite!: () => void;
    const writeText = vi.fn(() => new Promise<void>((resolve) => (resolveWrite = resolve)));
    setClipboard({ writeText });
    const onCopy = vi.fn();
    render(() => <ChatMessage message={assistantMsg("a", "copy me")} onCopy={onCopy} />);
    const button = screen.getByRole("button", { name: "Copy message" });
    fireEvent.click(button);
    expect(writeText).toHaveBeenCalledWith("copy me");
    expect(onCopy).not.toHaveBeenCalled();
    expect(button).not.toHaveAttribute("data-copied");
    resolveWrite();
    await vi.waitFor(() => expect(onCopy).toHaveBeenCalledWith("copy me"));
    expect(button).toHaveAttribute("data-copied", "true");
    expect(screen.getByText("Copied")).toBeInTheDocument();
  });

  it.each([
    ["rejected", () => ({ writeText: vi.fn(() => Promise.reject(new Error("denied"))) })],
    ["throwing", () => ({ writeText: vi.fn(() => { throw new Error("denied"); }) })],
    ["unavailable", () => undefined],
    ["missing writeText", () => ({})],
  ])("suppresses onCopy and copied feedback when the clipboard is %s", async (_name, makeClipboard) => {
    setClipboard(makeClipboard());
    const onCopy = vi.fn();
    render(() => <ChatMessage message={assistantMsg("a", "copy me")} onCopy={onCopy} />);
    const button = screen.getByRole("button", { name: "Copy message" });
    fireEvent.click(button);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onCopy).not.toHaveBeenCalled();
    expect(button).not.toHaveAttribute("data-copied");
    expect(screen.queryByText("Copied")).toBeNull();
  });

  it("ignores a clipboard write that resolves after unmount", async () => {
    let resolveWrite!: () => void;
    setClipboard({ writeText: () => new Promise<void>((resolve) => (resolveWrite = resolve)) });
    const onCopy = vi.fn();
    const { unmount } = render(() => <ChatMessage message={assistantMsg("a", "copy me")} onCopy={onCopy} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
    unmount();
    resolveWrite();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onCopy).not.toHaveBeenCalled();
  });

  it("does not schedule a reset timer when onCopy synchronously unmounts the message", async () => {
    vi.useFakeTimers();
    try {
      setClipboard({ writeText: vi.fn(() => Promise.resolve()) });
      const onCopy = vi.fn(() => {
        rendered.unmount();
      });
      const rendered = render(() => <ChatMessage message={assistantMsg("a", "copy me")} onCopy={onCopy} />);
      fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
      await Promise.resolve();
      await Promise.resolve();
      expect(onCopy).toHaveBeenCalledWith("copy me");
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ChatThread bottom stickiness", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("follows content growth anywhere in the thread and disconnects its ResizeObserver", () => {
    const observers: MockResizeObserver[] = [];
    class MockResizeObserver {
      observed: Element[] = [];
      disconnect = vi.fn();
      constructor(public callback: ResizeObserverCallback) {
        observers.push(this);
      }
      observe(el: Element): void {
        this.observed.push(el);
      }
      unobserve(): void {}
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);

    const toolMessage: UiMessage = {
      id: "t",
      role: "assistant",
      parts: [{ type: "tool", id: "1", name: "search", args: {}, status: "running" }],
      status: "done",
      createdAt: 0,
    };
    const [state, setState] = createStore({ messages: [toolMessage, assistantMsg("b", "later")] });
    const { container, unmount } = render(() => <ChatThread messages={state.messages} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    let scrollHeight = 500;
    Object.defineProperty(log, "scrollHeight", { configurable: true, get: () => scrollHeight });
    Object.defineProperty(log, "clientHeight", { configurable: true, value: 200 });
    Object.defineProperty(log, "scrollTop", { configurable: true, writable: true, value: 300 });

    // An earlier message's tool result arrives and grows the content.
    scrollHeight = 700;
    setState("messages", 0, "parts", 0, { status: "done", summary: "Found 3 results" });
    expect(log.scrollTop).toBe(700);

    // Layout growth reported by the ResizeObserver also keeps the thread pinned.
    const observer = observers[0]!;
    expect(observer.observed.length).toBeGreaterThan(0);
    expect(observer.observed.every((el) => log.contains(el) && el !== log)).toBe(true);
    scrollHeight = 900;
    observer.callback([], observer as unknown as ResizeObserver);
    expect(log.scrollTop).toBe(900);

    // Once the user scrolls away, growth no longer moves the viewport.
    log.scrollTop = 100;
    fireEvent.scroll(log);
    scrollHeight = 1200;
    observer.callback([], observer as unknown as ResizeObserver);
    expect(log.scrollTop).toBe(100);

    unmount();
    expect(observer.disconnect).toHaveBeenCalled();
  });

  it("works without ResizeObserver", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const [messages, setMessages] = createSignal([assistantMsg("a", "one")]);
    const { container, unmount } = render(() => <ChatThread messages={messages()} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    Object.defineProperty(log, "scrollHeight", { configurable: true, value: 400 });
    setMessages([assistantMsg("a", "one"), assistantMsg("b", "two")]);
    expect(log.scrollTop).toBe(400);
    unmount();
  });
});
