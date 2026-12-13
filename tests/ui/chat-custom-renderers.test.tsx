import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, expect, it, vi } from "vitest";
import {
  initialChatState,
  reduceChat,
  type ChatEvent,
  type ChatTransport,
  type CustomPart,
  type UiMessage,
} from "../../src/chat/index.js";
import {
  ChatMessage,
  ChatPanel,
  ChatSidebar,
  ChatThread,
  createPelenChat,
  type ChatMediaSegment,
  type ChatPartRenderer,
  type ChatRenderContext,
  type ChatRendererMap,
} from "../../src/ui/index.js";

afterEach(() => {
  vi.restoreAllMocks();
});

const card = (pct: number): CustomPart => ({
  type: "custom",
  id: "job",
  kind: "demo.job",
  data: { pct },
});

function makeMessage(parts: UiMessage["parts"], extra: Partial<UiMessage> = {}): UiMessage {
  return {
    id: extra.id ?? "a",
    role: extra.role ?? "assistant",
    parts,
    status: extra.status ?? "done",
    createdAt: extra.createdAt ?? 0,
    ...extra,
  };
}

it("preserves focus, local state, and DOM identity through same-ID stream updates", () => {
  let state = reduceChat(initialChatState(), { type: "session", sessionId: "s", messageId: "a" });
  state = reduceChat(state, { type: "custom", part: card(0) });
  const [messages, setMessages] = createSignal(state.messages);

  let mounts = 0;
  const renderer: ChatPartRenderer<CustomPart> = (part) => {
    mounts += 1;
    const [expanded, setExpanded] = createSignal(false);
    const progress = (): number => {
      const data = part.data;
      return data !== null && typeof data === "object" && "pct" in data ? Number(data.pct) : 0;
    };
    return (
      <div>
        <input aria-label="Job note" />
        <button type="button" onClick={() => setExpanded(true)}>
          Expand job
        </button>
        <output>
          {expanded() ? "Expanded " : ""}
          {progress()}%
        </output>
      </div>
    );
  };

  render(() => (
    <ChatThread sessionId="s" messages={messages()} renderers={{ "demo.job": renderer }} />
  ));

  fireEvent.click(screen.getByRole("button", { name: "Expand job" }));
  const note = screen.getByRole("textbox", { name: "Job note" }) as HTMLInputElement;
  note.focus();
  fireEvent.input(note, { target: { value: "Keep this" } });

  for (const pct of [25, 50, 100]) {
    state = reduceChat(state, { type: "delta", text: `Step ${pct}. ` });
    state = reduceChat(state, { type: "custom", part: card(pct) });
    setMessages(state.messages);

    expect(screen.getByRole("textbox", { name: "Job note" })).toBe(note);
    expect(document.activeElement).toBe(note);
    expect(note.value).toBe("Keep this");
    expect(screen.getByText(`Expanded ${pct}%`)).toBeInTheDocument();
  }

  expect(mounts).toBe(1);
});

it("inherits registry entries, overrides by own key, and routes actions with IDs", async () => {
  const onAction = vi.fn();
  const onSend = vi.fn();
  const message = makeMessage([
    card(0),
    { ...card(0), id: "other", kind: "demo.other" },
  ]);

  render(() => (
    <ChatSidebar
      open
      onClose={() => undefined}
      onAction={onAction}
      renderers={{
        "demo.job": () => <span>Parent job</span>,
        "demo.other": () => <span>Inherited card</span>,
      }}
    >
      <ChatThread
        messages={[message]}
        sessionId="s"
        onSend={onSend}
        renderers={{
          "demo.job": (_part, ctx) => (
            <>
              <button type="button" onClick={() => void ctx.act({ name: "open", data: 1 })}>
                Open job
              </button>
              <button type="button" onClick={() => void ctx.send("Continue")}>
                Send follow-up
              </button>
            </>
          ),
        }}
      />
    </ChatSidebar>
  ));

  expect(screen.getByText("Inherited card")).toBeInTheDocument();
  expect(screen.queryByText("Parent job")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Open job" }));
  fireEvent.click(screen.getByRole("button", { name: "Send follow-up" }));

  await waitFor(() => {
    expect(onAction).toHaveBeenCalledWith(
      { name: "open", data: 1 },
      { sessionId: "s", messageId: "a" },
    );
    expect(onSend).toHaveBeenCalledWith("Continue");
  });
});

it("isolates throwing renderers and never exposes unknown card payloads", () => {
  const message = makeMessage([
    card(0),
    { ...card(0), id: "unknown", kind: "demo.unknown", data: "private payload" },
    { type: "text", text: "Still visible" },
  ]);

  const registry: ChatRendererMap<CustomPart> = Object.assign(
    Object.create({ "demo.unknown": () => <span>Inherited renderer</span> }),
    {
      "demo.job": () => {
        throw Error("private renderer failure");
      },
    },
  );

  render(() => <ChatMessage message={message} renderers={registry} />);

  expect(screen.getAllByRole("region", { name: "Unsupported chat card" })).toHaveLength(2);
  expect(screen.getByText("demo.unknown")).toBeInTheDocument();
  expect(screen.getByText("Still visible")).toBeInTheDocument();
  expect(screen.queryByText(/private|Inherited renderer/)).toBeNull();
});

it("gates streaming renderer sends, inlines registered tools, and sanitizes media", async () => {
  let releaseStream!: () => void;
  const hold = new Promise<void>((resolve) => {
    releaseStream = resolve;
  });

  const onSend = vi.fn();
  const mediaSegments: ChatMediaSegment[] = [];
  let rendererCtx: ChatRenderContext | undefined;
  let toolMounts = 0;

  const transport: ChatTransport = async function* (): AsyncIterable<ChatEvent> {
    yield { type: "session", sessionId: "s-live", messageId: "a-live" };
    yield { type: "custom", part: card(10) };
    yield { type: "tool_call", id: "tc1", name: "inspect_job", args: { job: "job" } };
    yield {
      type: "media",
      media: { type: "media", kind: "image", url: "https://example.com/ok.png", alt: "Job preview" },
    };
    yield {
      type: "media",
      media: { type: "media", kind: "image", url: "javascript:alert(1)", alt: "Unsafe preview" },
    };
    await hold;
    yield { type: "tool_result", id: "tc1", ok: true, summary: "Done" };
    yield { type: "done", finishReason: "stop" };
  };

  const chat = createPelenChat({ transport });
  const view = render(() => (
    <ChatPanel
      chat={chat}
      onSend={onSend}
      renderers={{
        "demo.job": (_part, ctx) => {
          rendererCtx = ctx;
          return <span>Live job</span>;
        },
      }}
      toolRenderers={{
        inspect_job: (part) => {
          toolMounts += 1;
          return <span>Tool {part.status}</span>;
        },
      }}
      renderMedia={(segment) => {
        mediaSegments.push(segment);
        return null;
      }}
    />
  ));

  void chat.send("Start");

  expect(await screen.findByText("Live job")).toBeInTheDocument();
  expect(await screen.findByText("Tool running")).toBeInTheDocument();

  expect(rendererCtx).toBeDefined();
  const ctx = rendererCtx!;

  // Streaming send gate rejects blank and busy submissions without reaching the host.
  expect(await ctx.send("  ")).toBe(false);
  expect(await ctx.send("Next")).toBe(false);
  expect(onSend).not.toHaveBeenCalled();

  releaseStream();

  await waitFor(() => {
    expect(screen.getByText("Tool done")).toBeInTheDocument();
  });
  await waitFor(() => {
    expect(chat.status()).toBe("idle");
  });

  expect(await ctx.send("Next")).toBe(true);
  expect(onSend.mock.calls[0]?.[0]).toBe("Next");
  expect(toolMounts).toBe(1);

  // Only the sanitized image reaches the override, and the nullish result falls back to the gallery.
  const mediaUrls = mediaSegments.flatMap((segment) =>
    segment.kind === "image" ? segment.items.map((item) => item.url) : [segment.item.url],
  );
  expect(mediaUrls.length).toBeGreaterThan(0);
  expect(mediaSegments.every((segment) => segment.kind === "image")).toBe(true);
  expect(mediaUrls.every((url) => url === "https://example.com/ok.png")).toBe(true);
  expect(view.container.querySelector('img[src="https://example.com/ok.png"]')).not.toBeNull();
  expect(view.container.querySelector('img[src^="javascript:"]')).toBeNull();
});

it("falls back to the built-in gallery when a media override returns null, undefined, or throws", () => {
  const message = makeMessage([
    {
      type: "media",
      kind: "image",
      url: "https://example.com/ok.png",
      alt: "Job preview",
    },
  ]);

  const nullishOverrides: ChatPartRenderer<ChatMediaSegment>[] = [
    () => null,
    () => undefined,
    () => {
      throw Error("media override failed");
    },
  ];

  for (const override of nullishOverrides) {
    const calls: ChatMediaSegment[] = [];
    const spy: ChatPartRenderer<ChatMediaSegment> = (segment, ctx) => {
      calls.push(segment);
      return override(segment, ctx);
    };

    const view = render(() => <ChatMessage message={message} renderMedia={spy} />);
    expect(calls.length).toBeGreaterThan(0);
    expect(view.container.querySelector('img[src="https://example.com/ok.png"]')).not.toBeNull();
    view.unmount();
  }
});

it("resolves missing standalone callbacks to false and propagates action rejections", async () => {
  const message = makeMessage([card(0)]);

  let standaloneCtx: ChatRenderContext | undefined;
  const standalone = render(() => (
    <ChatMessage
      message={message}
      renderers={{
        "demo.job": (_part, ctx) => {
          standaloneCtx = ctx;
          return <span>Standalone card</span>;
        },
      }}
    />
  ));

  expect(screen.getByText("Standalone card")).toBeInTheDocument();
  expect(standaloneCtx).toBeDefined();
  const ctx = standaloneCtx!;
  expect(await ctx.send("hi")).toBe(false);
  expect(await ctx.act({ name: "x" })).toBe(false);
  standalone.unmount();

  let rejectingCtx: ChatRenderContext | undefined;
  render(() => (
    <ChatMessage
      message={message}
      onAction={() => Promise.reject(new Error("denied"))}
      renderers={{
        "demo.job": (_part, nextCtx) => {
          rejectingCtx = nextCtx;
          return <span>Rejecting card</span>;
        },
      }}
    />
  ));

  expect(rejectingCtx).toBeDefined();
  await expect(rejectingCtx!.act({ name: "x" })).rejects.toThrow("denied");
});
