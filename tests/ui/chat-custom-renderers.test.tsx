import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { afterEach, expect, it, vi } from "vitest";
import {
  initialChatState,
  reduceChat,
  scriptedTransport,
  type ChatAttachmentRef,
  type ChatEvent,
  type ChatRequest,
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
  type ComposerAttachment,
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

it("updates custom text while preserving the card through same-ID stream updates", () => {
  let state = reduceChat(initialChatState(), { type: "session", sessionId: "s", messageId: "a" });
  state = reduceChat(state, { type: "custom", part: card(0) });
  const [messages, setMessages] = createSignal(state.messages);

  let mounts = 0;
  const cardRenderer: ChatPartRenderer<CustomPart> = (part) => {
    mounts += 1;
    const [expanded, setExpanded] = createSignal(false);
    const progress = (): number => {
      const data = part.data;
      return data !== null && typeof data === "object" && "pct" in data ? Number(data.pct) : 0;
    };
    return (
      <div role="group" aria-label="Job">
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
    <ChatThread
      sessionId="s"
      messages={messages()}
      renderContent={(part, msg) => <span>{part.text} ({msg.status})</span>}
      renderers={{ "demo.job": cardRenderer }}
    />
  ));

  const job = screen.getByRole("group", { name: "Job" });
  fireEvent.click(screen.getByRole("button", { name: "Expand job" }));
  const note = screen.getByRole("textbox", { name: "Job note" }) as HTMLInputElement;
  note.focus();
  fireEvent.input(note, { target: { value: "Keep this" } });

  const apply = (event: ChatEvent): void => {
    state = reduceChat(state, event);
    setMessages(state.messages);
  };

  const expectCard = (pct: number): void => {
    expect(screen.getByRole("group", { name: "Job" })).toBe(job);
    expect(screen.getByRole("textbox", { name: "Job note" })).toBe(note);
    expect(document.activeElement).toBe(note);
    expect(note.value).toBe("Keep this");
    expect(screen.getByText(`Expanded ${pct}%`)).toBeInTheDocument();
    expect(mounts).toBe(1);
  };

  apply({ type: "delta", text: "Hello" });
  expect(screen.getByText("Hello (streaming)")).toBeInTheDocument();
  expectCard(0);

  apply({ type: "delta", text: " world" });
  expect(screen.getByText("Hello world (streaming)")).toBeInTheDocument();
  expectCard(0);

  apply({ type: "custom", part: card(50) });
  expect(screen.getByText("Hello world (streaming)")).toBeInTheDocument();
  expectCard(50);

  apply({ type: "custom", part: card(100) });
  apply({ type: "done", finishReason: "stop" });
  expect(screen.getByText("Hello world (done)")).toBeInTheDocument();
  expectCard(100);
});

it("updates reasoning and default Markdown in the same streaming message", () => {
  let state = reduceChat(initialChatState(), { type: "session", sessionId: "s", messageId: "a" });
  state = reduceChat(state, { type: "reasoning", text: "Thinking" });
  const [messages, setMessages] = createSignal(state.messages);
  const { container } = render(() => <ChatThread sessionId="s" messages={messages()} />);

  const details = screen.getByText("Reasoning").closest("details")!;
  details.open = true;
  expect(details).toHaveTextContent("Thinking");

  state = reduceChat(state, { type: "reasoning", text: " through the problem" });
  setMessages(state.messages);
  expect(screen.getByText("Reasoning").closest("details")).toBe(details);
  expect(details.open).toBe(true);
  expect(details).toHaveTextContent("Thinking through the problem");

  state = reduceChat(state, { type: "delta", text: "**Hello" });
  setMessages(state.messages);
  expect(screen.getByText("**Hello")).toBeInTheDocument();

  state = reduceChat(state, { type: "delta", text: " world**" });
  setMessages(state.messages);
  expect(container.querySelector("strong")).toHaveTextContent("Hello world");
  expect(screen.getByText("Reasoning").closest("details")).toBe(details);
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

it("sends text only from a custom card button while preserving pending composer draft and attachments", async () => {
  const user = userEvent.setup();
  const requests: ChatRequest["message"][] = [];
  const transport = scriptedTransport({
    speed: 0,
    script: ({ message }) => {
      requests.push(message);
      const done = { type: "done", finishReason: "stop" } as const;
      if (message.content !== "Offer the example job") return [done];
      return [
        { type: "session", sessionId: "demo-session", messageId: "proposal-message" },
        {
          type: "custom",
          part: {
            type: "custom",
            id: "proposal",
            kind: "demo.proposal",
            data: { label: "Run the example job" },
          },
        },
        done,
      ];
    },
  });

  const chat = createPelenChat({ transport });
  const [draft, setDraft] = createSignal("");
  const [attachments, setAttachments] = createSignal<ComposerAttachment[]>([]);

  const onSend = vi.fn((...args: [text: string, attachments?: ChatAttachmentRef[]]) => {
    if (args.length >= 2) {
      setDraft("");
      setAttachments([]);
    }
    return chat.send(...args);
  });

  const { container } = render(() => (
    <ChatPanel
      chat={chat}
      onSend={onSend}
      suggestions={["Offer the example job"]}
      composer={{
        get value() {
          return draft();
        },
        onInput: setDraft,
        allowAttachments: true,
        get attachments() {
          return attachments();
        },
        onAttach: (files) => {
          setAttachments((prev) => [
            ...prev,
            ...files.map((file, index) => ({
              id: `att-${prev.length + index + 1}`,
              name: file.name,
              mimeType: file.type || "application/octet-stream",
              size: file.size,
              status: "ready" as const,
            })),
          ]);
        },
        onRemoveAttachment: (id) => {
          setAttachments((prev) => prev.filter((item) => item.id !== id));
        },
      }}
      renderers={{
        "demo.proposal": (_part, ctx) => (
          <button type="button" onClick={() => void ctx.send("Start the example job")}>
            Start job
          </button>
        ),
      }}
    />
  ));

  const composer = screen.getByRole("textbox");
  await user.click(screen.getByRole("button", { name: "Offer the example job" }));
  const start = await screen.findByRole("button", { name: "Start job" });

  const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await user.upload(fileInput, new File(["draft"], "notes.txt", { type: "text/plain" }));
  await user.type(composer, "My pending draft");
  expect(screen.getByRole("button", { name: "Remove notes.txt" })).toBeVisible();

  await user.click(start);
  await waitFor(() => expect(onSend).toHaveBeenCalledTimes(2));
  expect(onSend.mock.calls[1]).toEqual(["Start the example job"]);
  expect(onSend.mock.calls[1]).toHaveLength(1);
  expect(requests[1]).toEqual({ content: "Start the example job" });
  expect(composer).toHaveValue("My pending draft");
  expect(screen.getByRole("button", { name: "Remove notes.txt" })).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(onSend).toHaveBeenCalledTimes(3));
  expect(onSend.mock.calls[2]).toEqual([
    "My pending draft",
    [{ id: "att-1", name: "notes.txt", mimeType: "text/plain", size: 5 }],
  ]);
  expect(requests[2]).toEqual({
    content: "My pending draft",
    attachments: [{ id: "att-1", name: "notes.txt", mimeType: "text/plain", size: 5 }],
  });
  expect(composer).toHaveValue("");
  expect(screen.queryByRole("button", { name: "Remove notes.txt" })).toBeNull();
});
