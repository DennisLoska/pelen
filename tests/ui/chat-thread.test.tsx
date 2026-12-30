import { fireEvent, render, screen } from "@solidjs/testing-library";
import { batch, createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatThread } from "../../src/ui/chat/chat-thread.js";
import type { UiMessage } from "../../src/chat/index.js";

const message = (
  id: string,
  text = id,
  role: UiMessage["role"] = "assistant",
  status: UiMessage["status"] = "done",
): UiMessage => ({
  id,
  role,
  parts: [{ type: "text", text }],
  status,
  createdAt: 0,
});

function mockScrollMetrics(
  log: HTMLElement,
  opts: { scrollHeight: number; clientHeight: number; scrollTop: number },
): { setScrollHeight: (h: number) => void } {
  let scrollHeight = opts.scrollHeight;
  Object.defineProperty(log, "scrollHeight", { configurable: true, get: () => scrollHeight });
  Object.defineProperty(log, "clientHeight", { configurable: true, value: opts.clientHeight });
  Object.defineProperty(log, "scrollTop", { configurable: true, writable: true, value: opts.scrollTop });
  log.getBoundingClientRect = () =>
    ({
      top: 0,
      bottom: opts.clientHeight,
      left: 0,
      right: 400,
      width: 400,
      height: opts.clientHeight,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
  return {
    setScrollHeight: (h: number) => {
      scrollHeight = h;
    },
  };
}

function mockRowTop(el: HTMLElement, contentTop: number, log: HTMLElement, height = 60): void {
  el.getBoundingClientRect = () =>
    ({
      top: contentTop - log.scrollTop,
      bottom: contentTop - log.scrollTop + height,
      left: 0,
      right: 400,
      width: 400,
      height,
      x: 0,
      y: contentTop - log.scrollTop,
      toJSON: () => ({}),
    }) as DOMRect;
}

describe("ChatThread", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("exposes a polite log and follows new content while at bottom", () => {
    const [messages, setMessages] = createSignal([message("one")]);
    const { container } = render(() => <ChatThread messages={messages()} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    expect(log).toHaveAttribute("aria-live", "polite");
    Object.defineProperty(log, "scrollHeight", { configurable: true, value: 500 });
    Object.defineProperty(log, "clientHeight", { configurable: true, value: 200 });
    Object.defineProperty(log, "scrollTop", { configurable: true, writable: true, value: 300 });
    setMessages([message("one"), message("two")]);
    expect(log.scrollTop).toBe(500);
  });

  it("shows jump to latest when scrolled up and hides it after jumping", () => {
    const [messages, setMessages] = createSignal([message("one")]);
    const { container } = render(() => <ChatThread messages={messages()} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    Object.defineProperty(log, "scrollHeight", { configurable: true, value: 500 });
    Object.defineProperty(log, "clientHeight", { configurable: true, value: 200 });
    Object.defineProperty(log, "scrollTop", { configurable: true, writable: true, value: 100 });
    fireEvent.scroll(log);
    setMessages([message("one"), message("two")]);
    expect(log.scrollTop).toBe(100);
    const jump = screen.getByRole("button", { name: "Jump to latest" });
    fireEvent.click(jump);
    expect(log.scrollTop).toBe(500);
    expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
  });

  it("renders a supplied empty state", () => {
    render(() => <ChatThread messages={[]} emptyState={<p>Start chatting</p>} />);
    expect(screen.getByText("Start chatting")).toBeInTheDocument();
  });

  it("establishes a positioning containing block on the scroll log so sr-only descendants cannot inflate document scroll height", () => {
    const { container } = render(() => <ChatThread messages={[message("one", "Hello")]} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    expect(log).toHaveClass("relative", "overflow-y-auto");
  });

  it("stops scrolling once the user message reaches the top while a long answer streams", () => {
    const [messages, setMessages] = createSignal<UiMessage[]>([
      message("u1", "Earlier question", "user", "done"),
      message("a1", "Earlier answer", "assistant", "done"),
    ]);
    const [streaming, setStreaming] = createSignal(false);
    const { container } = render(() => <ChatThread messages={messages()} streaming={streaming()} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    const metrics = mockScrollMetrics(log, { scrollHeight: 800, clientHeight: 400, scrollTop: 400 });

    // User sends a new message at y=616, followed by a streaming assistant reply at y=680.
    metrics.setScrollHeight(860);
    setStreaming(true);
    setMessages([
      message("u1", "Earlier question", "user", "done"),
      message("a1", "Earlier answer", "assistant", "done"),
      message("u2", "Explain everything", "user", "done"),
      message("a2", "Part 1", "assistant", "streaming"),
    ]);

    const rows = container.querySelectorAll<HTMLElement>("[data-message-id]");
    const u2Row = Array.from(rows).find((el) => el.dataset.messageId === "u2")!;
    const a2Row = Array.from(rows).find((el) => el.dataset.messageId === "a2")!;
    expect(u2Row).toBeDefined();
    expect(a2Row).toBeDefined();
    mockRowTop(u2Row, 616, log, 48);
    mockRowTop(a2Row, 680, log, 160);

    // Answer grows moderately: maxScroll = 900 - 400 = 500 <= anchor (616 - 16 = 600).
    metrics.setScrollHeight(900);
    setMessages([
      message("u1", "Earlier question", "user", "done"),
      message("a1", "Earlier answer", "assistant", "done"),
      message("u2", "Explain everything", "user", "done"),
      message("a2", "Part 1 + Part 2", "assistant", "streaming"),
    ]);
    expect(log.scrollTop).toBe(500);

    // Answer grows much longer: maxScroll = 2400 - 400 = 2000 > anchor (600).
    // Scroll must stop at 600 so u2 stays at the top of the viewport.
    metrics.setScrollHeight(2400);
    setMessages([
      message("u1", "Earlier question", "user", "done"),
      message("a1", "Earlier answer", "assistant", "done"),
      message("u2", "Explain everything", "user", "done"),
      message("a2", "Very long streaming answer...", "assistant", "streaming"),
    ]);
    expect(log.scrollTop).toBe(600);

    // Further streaming tokens never move scrollTop past 600.
    metrics.setScrollHeight(3600);
    setMessages([
      message("u1", "Earlier question", "user", "done"),
      message("a1", "Earlier answer", "assistant", "done"),
      message("u2", "Explain everything", "user", "done"),
      message("a2", "Even longer streaming answer...", "assistant", "streaming"),
    ]);
    expect(log.scrollTop).toBe(600);

    // When the answer finishes and its start (680) is visible within [600..1000],
    // scroll stays at 600, completion cue marks the row, and no jump button appears.
    setStreaming(false);
    setMessages([
      message("u1", "Earlier question", "user", "done"),
      message("a1", "Earlier answer", "assistant", "done"),
      message("u2", "Explain everything", "user", "done"),
      message("a2", "Even longer streaming answer...", "assistant", "done"),
    ]);
    expect(log.scrollTop).toBe(600);
    expect(a2Row).toHaveAttribute("data-answer-complete", "true");
    expect(screen.queryByRole("button", { name: "Jump to answer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();
  });

  it("never moves scroll when the user scrolled manually and shows Jump to answer when done", () => {
    vi.useFakeTimers();
    const [messages, setMessages] = createSignal<UiMessage[]>([
      message("u1", "Old question", "user", "done"),
      message("a1", "Old answer", "assistant", "done"),
      message("u2", "New question", "user", "done"),
      message("a2", "Streaming...", "assistant", "streaming"),
    ]);
    const [streaming, setStreaming] = createSignal(true);
    const { container } = render(() => <ChatThread messages={messages()} streaming={streaming()} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    const metrics = mockScrollMetrics(log, { scrollHeight: 2000, clientHeight: 400, scrollTop: 600 });

    const u2Row = container.querySelector<HTMLElement>('[data-message-id="u2"]')!;
    const a2Row = container.querySelector<HTMLElement>('[data-message-id="a2"]')!;
    mockRowTop(u2Row, 616, log, 48);
    mockRowTop(a2Row, 680, log, 1200);

    // User manually scrolls up to read earlier messages.
    log.scrollTop = 100;
    fireEvent.scroll(log);

    // Streaming continues: scrollTop must stay at 100.
    metrics.setScrollHeight(2600);
    setMessages([
      message("u1", "Old question", "user", "done"),
      message("a1", "Old answer", "assistant", "done"),
      message("u2", "New question", "user", "done"),
      message("a2", "Streaming more and more...", "assistant", "streaming"),
    ]);
    expect(log.scrollTop).toBe(100);

    // Answer finishes while user is scrolled away (start of a2 at 680 is below viewport 100..500).
    setStreaming(false);
    setMessages([
      message("u1", "Old question", "user", "done"),
      message("a1", "Old answer", "assistant", "done"),
      message("u2", "New question", "user", "done"),
      message("a2", "Final long answer", "assistant", "done"),
    ]);
    expect(log.scrollTop).toBe(100);

    const jumpBtn = screen.getByRole("button", { name: "Jump to answer" });
    expect(jumpBtn).toHaveAttribute("data-answer-cue", "true");

    // Clicking Jump to answer jumps to the start of the answer (680 - 16 = 664), not the bottom (2600).
    fireEvent.click(jumpBtn);
    expect(log.scrollTop).toBe(664);
    expect(screen.queryByRole("button", { name: "Jump to answer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();

    // Completion highlight clears after the cue duration.
    vi.advanceTimersByTime(2000);
    expect(a2Row).not.toHaveAttribute("data-answer-complete");
  });

  it("hides Jump to answer automatically when the user manually scrolls the answer start into view", () => {
    const [messages, setMessages] = createSignal<UiMessage[]>([
      message("u1", "Question", "user", "done"),
      message("a1", "Streaming...", "assistant", "streaming"),
    ]);
    const [streaming, setStreaming] = createSignal(true);
    const { container } = render(() => <ChatThread messages={messages()} streaming={streaming()} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    mockScrollMetrics(log, { scrollHeight: 2400, clientHeight: 400, scrollTop: 1200 });

    const a1Row = container.querySelector<HTMLElement>('[data-message-id="a1"]')!;
    mockRowTop(a1Row, 100, log, 2000);

    // User is scrolled far below the start of the answer (100 < 1200).
    fireEvent.scroll(log);

    setStreaming(false);
    setMessages([
      message("u1", "Question", "user", "done"),
      message("a1", "Finished long answer", "assistant", "done"),
    ]);

    const jumpBtn = screen.getByRole("button", { name: "Jump to answer" });
    expect(jumpBtn).toBeInTheDocument();

    // User manually scrolls back up so the answer start (100) is visible.
    log.scrollTop = 80;
    fireEvent.scroll(log);
    expect(screen.queryByRole("button", { name: "Jump to answer" })).toBeNull();
  });

  it("re-anchors when the user sends a new message after manually scrolling up", () => {
    const [messages, setMessages] = createSignal<UiMessage[]>([
      message("u1", "First question", "user", "done"),
      message("a1", "First answer", "assistant", "done"),
    ]);
    const { container } = render(() => <ChatThread messages={messages()} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    const metrics = mockScrollMetrics(log, { scrollHeight: 1200, clientHeight: 400, scrollTop: 800 });

    // User scrolls up to read earlier history.
    log.scrollTop = 50;
    fireEvent.scroll(log);
    expect(screen.getByRole("button", { name: "Jump to latest" })).toBeInTheDocument();

    // User sends a new message u2.
    metrics.setScrollHeight(1300);
    setMessages([
      message("u1", "First question", "user", "done"),
      message("a1", "First answer", "assistant", "done"),
      message("u2", "Follow-up", "user", "done"),
      message("a2", "Streaming...", "assistant", "streaming"),
    ]);

    const u2Row = container.querySelector<HTMLElement>('[data-message-id="u2"]')!;
    mockRowTop(u2Row, 1116, log, 48);

    // Content grows; scroll advances to bring u2 to the top (1100), then stops.
    metrics.setScrollHeight(2400);
    setMessages([
      message("u1", "First question", "user", "done"),
      message("a1", "First answer", "assistant", "done"),
      message("u2", "Follow-up", "user", "done"),
      message("a2", "Streaming long reply...", "assistant", "streaming"),
    ]);
    expect(log.scrollTop).toBe(1100);
  });

  it("does not move scroll during ResizeObserver callbacks when anchored or manually scrolled", () => {
    let resizeCallback: ResizeObserverCallback | undefined;
    const OriginalResizeObserver = globalThis.ResizeObserver;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    try {
      const [messages, setMessages] = createSignal<UiMessage[]>([
        message("u1", "Question", "user", "done"),
        message("a1", "Streaming...", "assistant", "streaming"),
      ]);
      const { container } = render(() => <ChatThread messages={messages()} streaming />);
      const log = container.querySelector('[role="log"]') as HTMLElement;
      const metrics = mockScrollMetrics(log, { scrollHeight: 1400, clientHeight: 400, scrollTop: 100 });

      const u1Row = container.querySelector<HTMLElement>('[data-message-id="u1"]')!;
      mockRowTop(u1Row, 116, log, 48);

      // Anchor target is 100; ResizeObserver growth must not push scrollTop past 100.
      metrics.setScrollHeight(2200);
      resizeCallback?.([], {} as ResizeObserver);
      expect(log.scrollTop).toBe(100);

      // User manually scrolls to 20; ResizeObserver must keep scrollTop at 20.
      log.scrollTop = 20;
      fireEvent.scroll(log);
      metrics.setScrollHeight(3000);
      setMessages([
        message("u1", "Question", "user", "done"),
        message("a1", "Streaming even more...", "assistant", "streaming"),
      ]);
      resizeCallback?.([], {} as ResizeObserver);
      expect(log.scrollTop).toBe(20);
    } finally {
      globalThis.ResizeObserver = OriginalResizeObserver;
    }
  });

  it("clears the Jump to answer cue when switching sessions", () => {
    const [sessionId, setSessionId] = createSignal("s1");
    const [messages, setMessages] = createSignal<UiMessage[]>([
      message("u1", "Question", "user", "done"),
      message("a1", "Streaming...", "assistant", "streaming"),
    ]);
    const { container } = render(() => <ChatThread sessionId={sessionId()} messages={messages()} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    mockScrollMetrics(log, { scrollHeight: 2400, clientHeight: 400, scrollTop: 0 });
    const a1Row = container.querySelector<HTMLElement>('[data-message-id="a1"]')!;
    mockRowTop(a1Row, 900, log, 1000);

    fireEvent.scroll(log);
    setMessages([
      message("u1", "Question", "user", "done"),
      message("a1", "Done", "assistant", "done"),
    ]);
    expect(screen.getByRole("button", { name: "Jump to answer" })).toBeInTheDocument();

    setSessionId("s2");
    setMessages([message("u2", "Other session", "user", "done")]);
    expect(screen.queryByRole("button", { name: "Jump to answer" })).toBeNull();
  });

  it("preserves anchor follow mode when layout shrink clamps scrollTop during streaming (F1)", () => {
    const [messages, setMessages] = createSignal<UiMessage[]>([
      message("u1", "Earlier question", "user", "done"),
      message("a1", "Earlier answer", "assistant", "done"),
    ]);
    const [streaming, setStreaming] = createSignal(false);
    const { container } = render(() => <ChatThread messages={messages()} streaming={streaming()} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    let clientHeight = 400;
    let scrollHeight = 860;
    Object.defineProperty(log, "scrollHeight", { configurable: true, get: () => scrollHeight });
    Object.defineProperty(log, "clientHeight", { configurable: true, get: () => clientHeight });
    Object.defineProperty(log, "scrollTop", { configurable: true, writable: true, value: 460 });
    log.getBoundingClientRect = () =>
      ({
        top: 0,
        bottom: clientHeight,
        left: 0,
        right: 400,
        width: 400,
        height: clientHeight,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    // User sends a multi-line prompt; log scrolls to maxScroll = 460.
    setStreaming(true);
    setMessages([
      message("u1", "Earlier question", "user", "done"),
      message("a1", "Earlier answer", "assistant", "done"),
      message("u2", "Line 1\nLine 2\nLine 3\nLine 4", "user", "done"),
      message("a2", "", "assistant", "streaming"),
    ]);
    const u2Row = container.querySelector<HTMLElement>('[data-message-id="u2"]')!;
    mockRowTop(u2Row, 616, log, 80);

    // Multi-line composer shrinks after submit: log clientHeight grows 400 -> 460,
    // so maxScroll shrinks 460 -> 400 and browser clamps scrollTop to 400 and fires scroll.
    clientHeight = 460;
    log.scrollTop = 400;
    fireEvent.scroll(log);

    // Next streaming delta grows scrollHeight to 1000 (maxScroll = 540 <= anchor 600):
    // thread must still be following (not stuck in manual at 400).
    scrollHeight = 1000;
    setMessages([
      message("u1", "Earlier question", "user", "done"),
      message("a1", "Earlier answer", "assistant", "done"),
      message("u2", "Line 1\nLine 2\nLine 3\nLine 4", "user", "done"),
      message("a2", "Streaming answer...", "assistant", "streaming"),
    ]);
    expect(log.scrollTop).toBe(540);
  });

  it("opens a saved session at the bottom when loaded from an empty chat (F2)", () => {
    const [sessionId, setSessionId] = createSignal<string | undefined>(undefined);
    const [messages, setMessages] = createSignal<UiMessage[]>([]);
    const { container } = render(() => <ChatThread sessionId={sessionId()} messages={messages()} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    const metrics = mockScrollMetrics(log, { scrollHeight: 400, clientHeight: 400, scrollTop: 0 });

    // Load a saved session with a long completed answer from an empty chat (atomic like loadSession).
    metrics.setScrollHeight(2000);
    batch(() => {
      setSessionId("saved-1");
      setMessages([
        message("u1", "Saved question", "user", "done"),
        message("a1", "Very long saved answer", "assistant", "done"),
      ]);
    });

    // Loading a saved session opens at the bottom, not anchored at u1.
    expect(log.scrollTop).toBe(2000);
  });

  it("keeps following the bottom after clicking Jump to latest mid-stream (F3)", () => {
    const [messages, setMessages] = createSignal<UiMessage[]>([
      message("u1", "Question", "user", "done"),
      message("a1", "Chunk 1", "assistant", "streaming"),
    ]);
    const { container } = render(() => <ChatThread messages={messages()} streaming />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    const metrics = mockScrollMetrics(log, { scrollHeight: 1600, clientHeight: 400, scrollTop: 100 });
    const u1Row = container.querySelector<HTMLElement>('[data-message-id="u1"]')!;
    mockRowTop(u1Row, 16, log, 48);

    // User scrolls up mid-stream, then clicks Jump to latest.
    fireEvent.scroll(log);
    const jump = screen.getByRole("button", { name: "Jump to latest" });
    fireEvent.click(jump);
    expect(log.scrollTop).toBe(1600);

    // Subsequent streaming deltas must keep following the bottom.
    metrics.setScrollHeight(2200);
    setMessages([
      message("u1", "Question", "user", "done"),
      message("a1", "Chunk 1 + Chunk 2", "assistant", "streaming"),
    ]);
    expect(log.scrollTop).toBe(2200);
  });

  it("recomputes isNearBottom on streaming growth after a manual scroll near bottom (F7)", () => {
    const [messages, setMessages] = createSignal<UiMessage[]>([
      message("u1", "Question", "user", "done"),
      message("a1", "Chunk 1", "assistant", "streaming"),
    ]);
    const { container } = render(() => <ChatThread messages={messages()} streaming />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    const metrics = mockScrollMetrics(log, { scrollHeight: 800, clientHeight: 400, scrollTop: 390 });

    // User manually scrolls near the bottom during streaming -> manual mode, initially near bottom.
    fireEvent.scroll(log);
    expect(screen.queryByRole("button", { name: "Jump to latest" })).toBeNull();

    // Content grows far below the fold -> Jump to latest must appear without another scroll event.
    metrics.setScrollHeight(1600);
    setMessages([
      message("u1", "Question", "user", "done"),
      message("a1", "Chunk 1 + much more content", "assistant", "streaming"),
    ]);
    expect(log.scrollTop).toBe(390);
    expect(screen.getByRole("button", { name: "Jump to latest" })).toBeInTheDocument();
  });

  it("preserves follow mode across retry truncation followed by an async clamp scroll event (R2 F1)", () => {
    const [messages, setMessages] = createSignal<UiMessage[]>([
      message("u1", "Earlier question", "user", "done"),
      message("a1", "Earlier answer", "assistant", "done"),
      message("u2", "Regenerated prompt", "user", "done"),
      message("a2", "Long previous reply", "assistant", "done"),
    ]);
    const [streaming, setStreaming] = createSignal(false);
    const { container } = render(() => <ChatThread messages={messages()} streaming={streaming()} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    const metrics = mockScrollMetrics(log, { scrollHeight: 2000, clientHeight: 400, scrollTop: 1600 });
    const u2Row = container.querySelector<HTMLElement>('[data-message-id="u2"]')!;
    mockRowTop(u2Row, 616, log, 48);

    // Sync initial maxScroll = 1600 via a benign scroll at bottom.
    fireEvent.scroll(log);

    // Retry truncates a2 and starts streaming: scrollHeight shrinks 2000 -> 800,
    // browser clamps scrollTop to 400 before effect runs, and queues async scroll event.
    metrics.setScrollHeight(800);
    log.scrollTop = 400;
    batch(() => {
      setStreaming(true);
      setMessages([
        message("u1", "Earlier question", "user", "done"),
        message("a1", "Earlier answer", "assistant", "done"),
        message("u2", "Regenerated prompt", "user", "done"),
        message("a2-retry", "", "assistant", "streaming"),
      ]);
    });

    // Async browser clamp scroll event arrives on the next frame.
    fireEvent.scroll(log);

    // Regenerated answer grows: thread must keep following up to anchor (600), not stay stuck at 400.
    metrics.setScrollHeight(950);
    setMessages([
      message("u1", "Earlier question", "user", "done"),
      message("a1", "Earlier answer", "assistant", "done"),
      message("u2", "Regenerated prompt", "user", "done"),
      message("a2-retry", "Regenerated streaming reply...", "assistant", "streaming"),
    ]);
    expect(log.scrollTop).toBe(550);
  });

  it("preserves anchor mode across ResizeObserver shrink followed by an async clamp scroll event (R2 F1)", () => {
    let resizeCallback: ResizeObserverCallback | undefined;
    const OriginalResizeObserver = globalThis.ResizeObserver;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    try {
      const [messages, setMessages] = createSignal<UiMessage[]>([
        message("u1", "Earlier", "user", "done"),
        message("a1", "Earlier reply", "assistant", "done"),
        message("u2", "Prompt", "user", "done"),
        message("a2", "Streaming...", "assistant", "streaming"),
      ]);
      const { container } = render(() => <ChatThread messages={messages()} streaming />);
      const log = container.querySelector('[role="log"]') as HTMLElement;
      const metrics = mockScrollMetrics(log, { scrollHeight: 960, clientHeight: 400, scrollTop: 560 });
      const u2Row = container.querySelector<HTMLElement>('[data-message-id="u2"]')!;
      mockRowTop(u2Row, 616, log, 48);

      // Sync baseline maxScroll = 560 (anchorTarget = 600).
      metrics.setScrollHeight(960);
      resizeCallback?.([], {} as ResizeObserver);
      expect(log.scrollTop).toBe(560);

      // Sidebar widens mid-stream: scrollHeight shrinks 960 -> 860, browser clamps scrollTop -> 460.
      // ResizeObserver fires in the same frame before the async scroll event.
      metrics.setScrollHeight(860);
      log.scrollTop = 460;
      resizeCallback?.([], {} as ResizeObserver);

      // Async scroll event for the clamp arrives on the next frame.
      fireEvent.scroll(log);

      // Next streaming token grows scrollHeight -> 950 (maxScroll = 550 <= anchor 600):
      // thread must still follow, not stay stuck in manual at 460.
      metrics.setScrollHeight(950);
      setMessages([
        message("u1", "Earlier", "user", "done"),
        message("a1", "Earlier reply", "assistant", "done"),
        message("u2", "Prompt", "user", "done"),
        message("a2", "Streaming more...", "assistant", "streaming"),
      ]);
      expect(log.scrollTop).toBe(550);
    } finally {
      globalThis.ResizeObserver = OriginalResizeObserver;
    }
  });

  it("resets pinned-bottom when a stream finishes so a subsequent regenerate anchors at the prompt (R2 F2)", () => {
    const [messages, setMessages] = createSignal<UiMessage[]>([
      message("u1", "Prompt", "user", "done"),
      message("a1", "Chunk 1", "assistant", "streaming"),
    ]);
    const [streaming, setStreaming] = createSignal(true);
    const { container } = render(() => <ChatThread messages={messages()} streaming={streaming()} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    const metrics = mockScrollMetrics(log, { scrollHeight: 1600, clientHeight: 400, scrollTop: 100 });
    const u1Row = container.querySelector<HTMLElement>('[data-message-id="u1"]')!;
    mockRowTop(u1Row, 16, log, 48);

    // User scrolls up mid-stream and clicks Jump to latest -> enters pinned-bottom.
    fireEvent.scroll(log);
    fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));
    expect(log.scrollTop).toBe(1600);

    // Stream completes -> pinned-bottom must reset back to bottom.
    batch(() => {
      setStreaming(false);
      setMessages([
        message("u1", "Prompt", "user", "done"),
        message("a1", "Chunk 1 done", "assistant", "done"),
      ]);
    });

    // User clicks Regenerate (keeps same u1 ID, replaces a1 with new streaming message).
    metrics.setScrollHeight(500);
    log.scrollTop = 0;
    batch(() => {
      setStreaming(true);
      setMessages([
        message("u1", "Prompt", "user", "done"),
        message("a2", "Regenerated chunk 1", "assistant", "streaming"),
      ]);
    });

    // Regenerated reply grows far past viewport: must anchor at u1 (top = 0), NOT scroll to bottom (2000).
    metrics.setScrollHeight(2000);
    setMessages([
      message("u1", "Prompt", "user", "done"),
      message("a2", "Very long regenerated reply...", "assistant", "streaming"),
    ]);
    expect(log.scrollTop).toBe(0);
  });

  it("preserves clamp guard when switching from a tall session to a shorter streaming session (R3 F1)", () => {
    const [sessionId, setSessionId] = createSignal("s1");
    const [messages, setMessages] = createSignal<UiMessage[]>([
      message("u1", "Old question", "user", "done"),
      message("a1", "Very long old answer", "assistant", "done"),
    ]);
    const [streaming, setStreaming] = createSignal(false);
    const { container } = render(() => (
      <ChatThread sessionId={sessionId()} messages={messages()} streaming={streaming()} />
    ));
    const log = container.querySelector('[role="log"]') as HTMLElement;
    const metrics = mockScrollMetrics(log, { scrollHeight: 2000, clientHeight: 400, scrollTop: 1600 });
    fireEvent.scroll(log);

    // Switch to a shorter streaming session: browser clamps scrollTop 1600 -> 400 before effect runs.
    metrics.setScrollHeight(800);
    log.scrollTop = 400;
    batch(() => {
      setSessionId("s2");
      setStreaming(true);
      setMessages([
        message("u2-prev", "Earlier", "user", "done"),
        message("a2-prev", "Earlier reply", "assistant", "done"),
        message("u2", "Active prompt", "user", "done"),
        message("a2", "Streaming...", "assistant", "streaming"),
      ]);
    });
    const u2Row = container.querySelector<HTMLElement>('[data-message-id="u2"]')!;
    mockRowTop(u2Row, 616, log, 48);

    // Queued clamp scroll event fires on next frame; must NOT flip to manual.
    fireEvent.scroll(log);

    metrics.setScrollHeight(950);
    setMessages([
      message("u2-prev", "Earlier", "user", "done"),
      message("a2-prev", "Earlier reply", "assistant", "done"),
      message("u2", "Active prompt", "user", "done"),
      message("a2", "Streaming more...", "assistant", "streaming"),
    ]);
    expect(log.scrollTop).toBe(550);
  });

  it("preserves follow mode across consecutive layout clamps during drag widening (R3 F2)", () => {
    const [messages, setMessages] = createSignal<UiMessage[]>([
      message("u1", "Earlier", "user", "done"),
      message("a1", "Earlier reply", "assistant", "done"),
      message("u2", "Prompt", "user", "done"),
      message("a2", "Streaming...", "assistant", "streaming"),
    ]);
    const { container } = render(() => <ChatThread messages={messages()} streaming />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    const metrics = mockScrollMetrics(log, { scrollHeight: 960, clientHeight: 400, scrollTop: 560 });
    const u2Row = container.querySelector<HTMLElement>('[data-message-id="u2"]')!;
    mockRowTop(u2Row, 616, log, 48);

    // Sync baseline maxScroll = 560.
    metrics.setScrollHeight(960);
    setMessages([
      message("u1", "Earlier", "user", "done"),
      message("a1", "Earlier reply", "assistant", "done"),
      message("u2", "Prompt", "user", "done"),
      message("a2", "Streaming 1...", "assistant", "streaming"),
    ]);

    // Consecutive clamp 1: 560 -> 520, followed immediately by clamp 2 scroll event at 520.
    metrics.setScrollHeight(920);
    log.scrollTop = 520;
    fireEvent.scroll(log);
    fireEvent.scroll(log);

    // Next streaming delta must still follow (not stuck at 520 in manual mode).
    metrics.setScrollHeight(980);
    setMessages([
      message("u1", "Earlier", "user", "done"),
      message("a1", "Earlier reply", "assistant", "done"),
      message("u2", "Prompt", "user", "done"),
      message("a2", "Streaming 2...", "assistant", "streaming"),
    ]);
    expect(log.scrollTop).toBe(580);
  });

  it("re-anchors at the user prompt when regenerating after clicking Jump to answer (R3 F3)", () => {
    const [messages, setMessages] = createSignal<UiMessage[]>([
      message("u1", "Prompt", "user", "done"),
      message("a1", "Streaming...", "assistant", "streaming"),
    ]);
    const [streaming, setStreaming] = createSignal(true);
    const { container } = render(() => <ChatThread messages={messages()} streaming={streaming()} />);
    const log = container.querySelector('[role="log"]') as HTMLElement;
    const metrics = mockScrollMetrics(log, { scrollHeight: 1600, clientHeight: 400, scrollTop: 900 });
    const u1Row = container.querySelector<HTMLElement>('[data-message-id="u1"]')!;
    const a1Row = container.querySelector<HTMLElement>('[data-message-id="a1"]')!;
    mockRowTop(u1Row, 16, log, 48);
    mockRowTop(a1Row, 80, log, 1200);

    // User scrolled down past answer start; stream completes -> Jump to answer appears.
    fireEvent.scroll(log);
    batch(() => {
      setStreaming(false);
      setMessages([
        message("u1", "Prompt", "user", "done"),
        message("a1", "Completed answer", "assistant", "done"),
      ]);
    });
    fireEvent.click(screen.getByRole("button", { name: "Jump to answer" }));
    expect(log.scrollTop).toBe(64);

    // User clicks Regenerate: a1 is removed and replaced by a2 while u1 stays.
    metrics.setScrollHeight(500);
    log.scrollTop = 0;
    batch(() => {
      setStreaming(true);
      setMessages([
        message("u1", "Prompt", "user", "done"),
        message("a2", "Regenerated chunk 1", "assistant", "streaming"),
      ]);
    });

    // Long regenerated answer must anchor at u1 (0), NOT fall through to scrollToBottom (2000).
    metrics.setScrollHeight(2000);
    setMessages([
      message("u1", "Prompt", "user", "done"),
      message("a2", "Very long regenerated answer...", "assistant", "streaming"),
    ]);
    expect(log.scrollTop).toBe(0);
  });
});
