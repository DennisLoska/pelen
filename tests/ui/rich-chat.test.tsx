import { fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { userEvent } from "@testing-library/user-event";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  scriptedReply,
  scriptedTransport,
  type ChatEvent,
  type ChatTransport,
  type ToolPart,
  type UiMessage,
} from "../../src/chat/index.js";
import { AttachmentStrip } from "../../src/ui/chat/attachment-strip.js";
import { ChatActivityIndicator } from "../../src/ui/chat/chat-activity-indicator.js";
import { ChatMessage } from "../../src/ui/chat/chat-message.js";
import { ChatPanel } from "../../src/ui/chat/chat-panel.js";
import { ChatThread } from "../../src/ui/chat/chat-thread.js";
import { createPelenChat } from "../../src/ui/chat/create-pelen-chat.js";
import { Markdown } from "../../src/ui/chat/markdown.js";
import { splitTableRow } from "../../src/ui/chat/markdown-parser.js";

afterEach(() => {
  vi.restoreAllMocks();
});

function makeMessage(
  role: "user" | "assistant",
  parts: UiMessage["parts"],
  extra: Partial<UiMessage> = {},
): UiMessage {
  return {
    id: extra.id ?? "m1",
    role,
    parts,
    status: extra.status ?? "done",
    createdAt: extra.createdAt ?? 1,
    ...extra,
  };
}

function makeTool(overrides: Partial<ToolPart> = {}): ToolPart {
  return {
    type: "tool",
    id: overrides.id ?? "t1",
    name: overrides.name ?? "fetch_docs",
    args: overrides.args ?? { topic: "themes" },
    status: overrides.status ?? "done",
    ...(overrides.activityLabel !== undefined ? { activityLabel: overrides.activityLabel } : {}),
    ...(overrides.summary !== undefined ? { summary: overrides.summary } : {}),
    ...(overrides.result !== undefined ? { result: overrides.result } : {}),
  };
}

describe("Markdown rich blocks", () => {
  it("renders GFM tables with alignment, strikethrough, CodeBlock tokens/copy, and safe images", async () => {
    const onImageClick = vi.fn();
    const md = [
      "| Feature | Status | Score |",
      "|:---|---:|:---:|",
      "| Tables | ~~old~~ **new** | 100 |",
      "",
      "![Safe diagram](/ok.png)",
      "![Remote photo](https://example.com/photo.png)",
      "![Bad JS](javascript:alert(1))",
      "![Bad SVG](data:image/svg+xml,<svg/>)",
      "![Bad Proto](//evil.example/x.png)",
      "",
      "```ts",
      "const ok = true;",
      "```",
    ].join("\n");

    const { container } = render(() => (
      <main>
        <Markdown text={md} onImageClick={onImageClick} />
      </main>
    ));

    // GFM table + alignment + inline formatting
    const table = container.querySelector("table");
    expect(table).not.toBeNull();
    const headers = [...container.querySelectorAll<HTMLTableCellElement>("thead th")];
    expect(headers.map((th) => th.textContent?.trim())).toEqual(["Feature", "Status", "Score"]);

    const rightHeader = headers[1]!;
    const centerHeader = headers[2]!;
    const hasRightAlign =
      rightHeader.style.textAlign === "right" ||
      rightHeader.getAttribute("align") === "right" ||
      rightHeader.className.includes("text-right");
    const hasCenterAlign =
      centerHeader.style.textAlign === "center" ||
      centerHeader.getAttribute("align") === "center" ||
      centerHeader.className.includes("text-center");
    expect(hasRightAlign).toBe(true);
    expect(hasCenterAlign).toBe(true);

    expect(container.querySelector("del")?.textContent).toBe("old");
    expect(container.querySelector("strong")?.textContent).toBe("new");

    // Safe images render; unsafe URLs are blocked
    const safeImg = container.querySelector('img[src="/ok.png"]');
    expect(safeImg).not.toBeNull();
    expect(safeImg).toHaveAttribute("alt", "Safe diagram");
    expect(container.querySelector('img[src="https://example.com/photo.png"]')).not.toBeNull();

    expect(container.querySelector('img[src^="javascript:"]')).toBeNull();
    expect(container.querySelector('img[src^="data:image/svg"]')).toBeNull();
    expect(container.querySelector('img[src^="//"]')).toBeNull();

    // Image click callback
    await fireEvent.click(safeImg!);
    expect(onImageClick).toHaveBeenCalledWith("/ok.png", "Safe diagram");

    // Fenced code block rendered via CodeBlock with syntax tokens and copy button
    const keyword = container.querySelector('[data-token="keyword"]');
    expect(keyword?.textContent).toBe("const");
    expect(screen.getByRole("button", { name: /copy/i })).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();
  });

  it("allocates only a single <img> node per markdown image when onImageClick is omitted", () => {
    const origImportNode = document.importNode.bind(document);
    const origCloneNode = Node.prototype.cloneNode;
    let imgAllocations = 0;
    const countImgs = (node: Node): void => {
      if (node instanceof HTMLImageElement) {
        imgAllocations += 1;
      } else if (node instanceof DocumentFragment || node instanceof Element) {
        imgAllocations += node.querySelectorAll("img").length;
      }
    };
    vi.spyOn(document, "importNode").mockImplementation((node, deep) => {
      const imported = origImportNode(node, deep);
      countImgs(imported);
      return imported;
    });
    vi.spyOn(Node.prototype, "cloneNode").mockImplementation(function (this: Node, deep?: boolean) {
      const cloned = origCloneNode.call(this, deep);
      countImgs(cloned);
      return cloned;
    });

    const { container } = render(() => <Markdown text="![Solo](/solo.png)" />);
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(container.querySelector('img[src="/solo.png"]')).not.toBeNull();
    expect(imgAllocations).toBe(1);
  });

  it("preserves GFM table column boundaries when a cell ends with an escaped backslash before a pipe", () => {
    expect(splitTableRow("| path \\\\| next |")).toEqual(["path \\\\", "next"]);
    expect(splitTableRow("| a \\| b | c |")).toEqual(["a | b", "c"]);
    const md = ["| Path | Next |", "| --- | --- |", "| path \\\\| next |"].join("\n");
    const { container } = render(() => <Markdown text={md} />);
    const cells = [...container.querySelectorAll("tbody td")].map((td) => td.textContent?.trim());
    expect(cells).toEqual(["path \\", "next"]);
  });
});

describe("ChatActivityIndicator", () => {
  it("renders calm live status label while streaming and defaults to Thinking…", async () => {
    const { container, unmount } = render(() => (
      <main>
        <ChatActivityIndicator streaming label="Searching codebase…" steps={[]} />
      </main>
    ));
    expect(screen.getByText("Searching codebase…")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
    unmount();

    const runningStep = makeTool({
      id: "t-run",
      name: "search_index",
      status: "running",
      activityLabel: "Indexing documentation…",
    });
    const { unmount: unmountRunning } = render(() => (
      <ChatActivityIndicator streaming steps={[runningStep]} />
    ));
    expect(screen.getByText("Indexing documentation…")).toBeInTheDocument();
    unmountRunning();

    render(() => <ChatActivityIndicator streaming steps={[]} />);
    expect(screen.getByText(/thinking/i)).toBeInTheDocument();
  });

  it("prioritizes an active running tool step over a fallback status label", () => {
    const runningWithoutLabel = makeTool({
      id: "t-run-no-label",
      name: "fetch_docs",
      status: "running",
    });
    render(() => (
      <ChatActivityIndicator
        streaming
        label="Analyzing prompt…"
        steps={[runningWithoutLabel]}
      />
    ));
    expect(screen.getByText("Fetch docs…")).toBeInTheDocument();
    expect(screen.queryByText("Analyzing prompt…")).toBeNull();
  });

  it("folds completed tool steps behind a disclosure toggle and expands ToolCallPills on click", async () => {
    const steps: ToolPart[] = [
      makeTool({ id: "t1", name: "fetch_docs", status: "done", summary: "Loaded docs" }),
      makeTool({ id: "t2", name: "query_metrics", status: "done", summary: "Queried metrics" }),
    ];

    const { container } = render(() => (
      <main>
        <ChatActivityIndicator streaming={false} steps={steps} />
      </main>
    ));

    const toggle = screen.getByRole("button", { name: /2 steps/i });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("fetch_docs")).toBeNull();
    expect(screen.queryByText("query_metrics")).toBeNull();

    expect(await axe(container)).toHaveNoViolations();

    await fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("fetch_docs")).toBeInTheDocument();
    expect(screen.getByText("query_metrics")).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();
  });

  it("uses singular step wording for a single completed step", () => {
    render(() => (
      <ChatActivityIndicator streaming={false} steps={[makeTool({ id: "t1", status: "done" })]} />
    ));
    expect(screen.getByRole("button", { name: /\b1 step\b/i })).toBeInTheDocument();
  });
});

describe("ChatMessage and ChatThread rich media & calm tool visibility", () => {
  it("hides raw tool cards by default behind ChatActivityIndicator and expands on click, while showToolDetails={true} renders inline", async () => {
    const message = makeMessage("assistant", [
      makeTool({
        id: "t1",
        name: "fetch_docs",
        activityLabel: "Reading docs…",
        status: "done",
        result: "ok",
      }),
      { type: "text", text: "Done." },
    ]);

    const { unmount } = render(() => <ChatMessage message={message} />);
    expect(screen.queryByRole("button", { name: /fetch_docs/i })).toBeNull();
    const toggle = screen.getByRole("button", { name: /\b1 step\b/i });
    await fireEvent.click(toggle);
    expect(screen.getByText(/fetch_docs/i)).toBeInTheDocument();
    unmount();

    // showToolDetails={true} restores inline ToolCallPills (also forwarded via ChatThread)
    render(() => <ChatThread messages={[message]} showToolDetails />);
    expect(screen.getByRole("button", { name: /fetch_docs/i })).toBeInTheDocument();
  });

  it("renders user image, video, audio, and file attachments visually and opens ImageViewer on image click", async () => {
    const userMessage = makeMessage("user", [{ type: "text", text: "Check these files" }], {
      id: "u1",
      attachments: [
        {
          id: "a-img",
          name: "diagram.png",
          mimeType: "image/png",
          size: 2048,
          url: "/user-photo.png",
        },
        {
          id: "a-vid",
          name: "demo.mp4",
          mimeType: "video/mp4",
          size: 4096,
          url: "/user-clip.mp4",
        },
        {
          id: "a-aud",
          name: "voice-note.mp3",
          mimeType: "audio/mpeg",
          size: 1024,
          url: "/user-voice.mp3",
        },
        {
          id: "a-pdf",
          name: "report.pdf",
          mimeType: "application/pdf",
          size: 512,
          url: "/report.pdf",
        },
        {
          id: "a-bad",
          name: "evil.png",
          mimeType: "image/png",
          size: 128,
          url: "javascript:alert(1)",
        },
      ],
    });

    const { container } = render(() => (
      <main>
        <ChatMessage message={userMessage} />
      </main>
    ));

    // Image thumbnail -> opens ImageViewer lightbox on click
    const thumb = container.querySelector('img[src="/user-photo.png"]');
    expect(thumb).not.toBeNull();

    // Video renders VideoPlayer with playback controls
    const video = container.querySelector("video");
    expect(video).not.toBeNull();
    expect(video?.getAttribute("src")).toBe("/user-clip.mp4");
    expect(screen.getByRole("button", { name: "Play video" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mute video" })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Seek demo.mp4" })).toBeInTheDocument();

    // Audio renders inline AudioPlayer
    const inlineAudio = container.querySelector('[data-variant="inline"]');
    expect(inlineAudio).not.toBeNull();
    expect(container.querySelector('audio[src="/user-voice.mp3"]')).not.toBeNull();

    // Non-media file renders chip
    expect(screen.getByText("report.pdf")).toBeInTheDocument();

    // Unsafe URL never rendered as media src
    expect(container.querySelector('img[src^="javascript:"]')).toBeNull();

    expect(await axe(container)).toHaveNoViolations();

    // Clicking the thumbnail button/image opens ImageViewer
    await fireEvent.click(thumb!.closest("button") ?? thumb!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("1 / 1")).toBeInTheDocument();
  });

  it("renders assistant MediaParts (gallery grid + ImageViewer lightbox, video, inline AudioPlayer) and hover action bar", async () => {
    const onRetry = vi.fn();
    const assistantMsg = makeMessage("assistant", [
      { type: "text", text: "Here are the generated assets:" },
      { type: "media", kind: "image", url: "/gen-1.png", alt: "Render 1", title: "Render 1" },
      { type: "media", kind: "image", url: "/gen-2.png", alt: "Render 2", title: "Render 2" },
      { type: "media", kind: "image", url: "/gen-3.png", alt: "Render 3", title: "Render 3" },
      {
        type: "media",
        kind: "video",
        url: "/preview.mp4",
        poster: "/poster.png",
        title: "Turntable",
      },
      {
        type: "media",
        kind: "audio",
        url: "/narration.mp3",
        title: "Narration",
        durationSec: 25,
      },
    ]);

    const { container } = render(() => (
      <main>
        <ChatMessage message={assistantMsg} onRetry={onRetry} />
      </main>
    ));

    // 3+ images render in a responsive grid
    const img1 = screen.getByAltText("Render 1");
    const img2 = screen.getByAltText("Render 2");
    const img3 = screen.getByAltText("Render 3");
    expect(img1).toHaveAttribute("src", "/gen-1.png");
    expect(img2).toHaveAttribute("src", "/gen-2.png");
    expect(img3).toHaveAttribute("src", "/gen-3.png");
    expect(img1.closest(".grid")).not.toBeNull();

    // Video MediaPart
    const video = container.querySelector('video[src="/preview.mp4"]');
    expect(video).not.toBeNull();
    expect(video).toHaveAttribute("controls");
    expect(video).toHaveAttribute("poster", "/poster.png");

    // Audio MediaPart -> inline AudioPlayer
    expect(container.querySelector('[data-variant="inline"]')).not.toBeNull();
    expect(container.querySelector('audio[src="/narration.mp3"]')).not.toBeNull();

    // Action bar includes copy and retry/regenerate icon buttons
    expect(screen.getByRole("button", { name: "Copy message" })).toBeInTheDocument();
    const retryBtn = screen.getByRole("button", { name: /retry|regenerate/i });
    await fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledWith("m1");

    expect(await axe(container)).toHaveNoViolations();

    // Clicking the 2nd gallery image opens ImageViewer lightbox at index 1 ("2 / 3")
    await fireEvent.click(img2.closest("button") ?? img2);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("2 / 3")).toBeInTheDocument();
  });

  it("preserves earlier segment DOM nodes (<details>, <video>, <AudioPlayer>, image gallery) when streaming appends new parts", () => {
    const reasoningPart = { type: "reasoning", text: "Initial thought" } as const;
    const videoPart = { type: "media", kind: "video", url: "/stream-clip.mp4", title: "Clip" } as const;
    const audioPart = { type: "media", kind: "audio", url: "/stream-audio.mp3", title: "Track" } as const;
    const imgPart1 = { type: "media", kind: "image", url: "/stream-1.png", alt: "Frame 1" } as const;
    const imgPart2 = { type: "media", kind: "image", url: "/stream-2.png", alt: "Frame 2" } as const;

    const [message, setMessage] = createSignal<UiMessage>(
      makeMessage("assistant", [reasoningPart, videoPart, audioPart, imgPart1], {
        id: "m-stream",
        status: "streaming",
      }),
    );

    const { container } = render(() => <ChatMessage message={message()} />);

    const detailsBefore = container.querySelector("details");
    const videoBefore = container.querySelector("video");
    const audioBefore = container.querySelector('[data-variant="inline"]');
    const img1Before = container.querySelector('img[src="/stream-1.png"]');
    expect(detailsBefore).not.toBeNull();
    expect(videoBefore).not.toBeNull();
    expect(audioBefore).not.toBeNull();
    expect(img1Before).not.toBeNull();

    // User opens the reasoning disclosure while streaming
    detailsBefore!.open = true;

    // Stream appends a second contiguous image and a trailing text part
    setMessage((prev) => ({
      ...prev,
      parts: [...prev.parts, imgPart2, { type: "text", text: "Finished rendering." }],
    }));

    expect(container.querySelector("details")).toBe(detailsBefore);
    expect(detailsBefore!.open).toBe(true);
    expect(container.querySelector("video")).toBe(videoBefore);
    expect(container.querySelector('[data-variant="inline"]')).toBe(audioBefore);
    expect(container.querySelector('img[src="/stream-1.png"]')).toBe(img1Before);
    expect(container.querySelector('img[src="/stream-2.png"]')).not.toBeNull();
    expect(screen.getByText("Finished rendering.")).toBeInTheDocument();
  });
});

describe("ChatPanel URL preservation, activityLabel, and AttachmentStrip media distinction", () => {
  it("preserves attachment url (url ?? previewUrl) when sending so user images remain visible in the thread", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const chat = createPelenChat({
      transport: scriptedTransport({
        speed: 0,
        script: () => scriptedReply("Looks great!", { sessionId: "s1", messageId: "a1" }),
      }),
    });

    const { unmount } = render(() => (
      <ChatPanel
        chat={chat}
        composer={{
          attachments: [
            {
              id: "att-1",
              name: "shot.png",
              size: 1024,
              mimeType: "image/png",
              status: "ready",
              previewUrl: "blob:http://localhost/shot-preview",
            },
          ],
        }}
      />
    ));

    await user.type(screen.getByRole("textbox"), "Check this{enter}");
    expect(await screen.findByText("Looks great!")).toBeInTheDocument();

    // Sent user message renders the preserved previewUrl thumbnail
    const log = screen.getByRole("log");
    expect(log.querySelector('img[src="blob:http://localhost/shot-preview"]')).not.toBeNull();
    unmount();

    // Explicit `url` takes precedence over `previewUrl` in readyAttachmentRefs
    render(() => (
      <ChatPanel
        chat={chat}
        onSend={onSend}
        composer={{
          attachments: [
            {
              id: "att-2",
              name: "remote.png",
              size: 2048,
              mimeType: "image/png",
              status: "ready",
              url: "https://cdn.example.com/remote.png",
              previewUrl: "blob:http://localhost/local-preview",
            },
          ],
        }}
      />
    ));

    await user.click(screen.getByRole("button", { name: "Send message" }));
    expect(onSend).toHaveBeenCalledWith("", [
      expect.objectContaining({
        id: "att-2",
        name: "remote.png",
        mimeType: "image/png",
        size: 2048,
        url: "https://cdn.example.com/remote.png",
      }),
    ]);
  });

  it("shows live activityLabel from streaming tool calls inside ChatPanel", async () => {
    const user = userEvent.setup();
    let releaseStream!: () => void;
    const hold = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });

    const transport: ChatTransport = async function* (): AsyncIterable<ChatEvent> {
      yield { type: "session", sessionId: "s1", messageId: "a-live" };
      yield {
        type: "tool_call",
        id: "tc1",
        name: "inspect_cluster",
        args: { node: "gpu-0" },
        activityLabel: "Inspecting GPU cluster…",
      };
      await hold;
      yield { type: "tool_result", id: "tc1", ok: true, summary: "Healthy" };
      yield { type: "delta", text: "All nodes healthy." };
      yield { type: "done", finishReason: "stop" };
    };

    const chat = createPelenChat({ transport });
    render(() => <ChatPanel chat={chat} />);

    await user.type(screen.getByRole("textbox"), "Check cluster{enter}");
    expect(await screen.findByText("Inspecting GPU cluster…")).toBeInTheDocument();

    releaseStream();
    expect(await screen.findByText("All nodes healthy.")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /\b1 step\b/i })).toBeInTheDocument();
    });
  });

  it("updates live activity across multi-step streams (status -> tool without activityLabel -> tool_result -> delta) without stale labels sticking", async () => {
    const user = userEvent.setup();
    const gates: Array<() => void> = [];
    const nextGate = (): Promise<void> =>
      new Promise<void>((resolve) => {
        gates.push(resolve);
      });

    const transport: ChatTransport = async function* (): AsyncIterable<ChatEvent> {
      yield { type: "session", sessionId: "s-multi", messageId: "a-multi" };
      yield { type: "status", phase: "thinking", label: "Analyzing prompt…" };
      await nextGate();
      yield { type: "tool_call", id: "tc1", name: "fetch_docs", args: { topic: "ui" } };
      await nextGate();
      yield { type: "tool_result", id: "tc1", ok: true, summary: "Loaded docs" };
      await nextGate();
      yield { type: "delta", text: "Here are the docs." };
      await nextGate();
      yield { type: "done", finishReason: "stop" };
    };

    const chat = createPelenChat({ transport });
    render(() => <ChatPanel chat={chat} />);

    await user.type(screen.getByRole("textbox"), "Show docs{enter}");
    expect(await screen.findByText("Analyzing prompt…")).toBeInTheDocument();

    // Tool without activityLabel takes priority over prior status label
    gates.shift()!();
    expect(await screen.findByText("Fetch docs…")).toBeInTheDocument();
    expect(screen.queryByText("Analyzing prompt…")).toBeNull();

    // Tool completes: stale labels clear and fallback cleanly to Thinking…
    gates.shift()!();
    expect(await screen.findByText("Thinking…")).toBeInTheDocument();
    expect(screen.queryByText("Fetch docs…")).toBeNull();
    expect(screen.queryByText("Analyzing prompt…")).toBeNull();
    expect(screen.getByRole("button", { name: /\b1 step\b/i })).toBeInTheDocument();

    // Text delta streams without resurrecting stale status/tool labels
    gates.shift()!();
    expect(await screen.findByText("Here are the docs.")).toBeInTheDocument();
    expect(screen.queryByText("Analyzing prompt…")).toBeNull();
    expect(screen.queryByText("Fetch docs…")).toBeNull();

    // Stream completes
    gates.shift()!();
    await waitFor(() => {
      expect(screen.queryByText("Thinking…")).toBeNull();
    });
    expect(screen.getByRole("button", { name: /\b1 step\b/i })).toBeInTheDocument();
  });

  it("visually distinguishes video/* and audio/* attachments in AttachmentStrip", async () => {
    const { container } = render(() => (
      <main>
        <AttachmentStrip
          attachments={[
            {
              id: "i1",
              name: "photo.png",
              size: 1024,
              mimeType: "image/png",
              status: "ready",
              previewUrl: "/thumb.png",
            },
            {
              id: "v1",
              name: "clip.mp4",
              size: 4096,
              mimeType: "video/mp4",
              status: "ready",
            },
            {
              id: "a1",
              name: "memo.mp3",
              size: 2048,
              mimeType: "audio/mpeg",
              status: "ready",
            },
            {
              id: "f1",
              name: "notes.pdf",
              size: 512,
              mimeType: "application/pdf",
              status: "ready",
            },
          ]}
          onRemove={() => {}}
        />
      </main>
    ));

    const items = [...container.querySelectorAll("li")];
    expect(items).toHaveLength(4);
    expect(items[0]?.querySelector('img[src="/thumb.png"]')).not.toBeNull();

    const videoSvg = items[1]?.querySelector("svg")?.innerHTML ?? "";
    const audioSvg = items[2]?.querySelector("svg")?.innerHTML ?? "";
    const fileSvg = items[3]?.querySelector("svg")?.innerHTML ?? "";
    expect(videoSvg.length).toBeGreaterThan(0);
    expect(audioSvg.length).toBeGreaterThan(0);
    expect(videoSvg).not.toBe(fileSvg);
    expect(audioSvg).not.toBe(fileSvg);
    expect(videoSvg).not.toBe(audioSvg);

    expect(await axe(container)).toHaveNoViolations();
  });
});
