import { fireEvent, render, screen, waitFor, within } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { axe } from "vitest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CodeToken } from "../../src/chat/index.js";
import { CodeBlock } from "../../src/ui/code/code-block.js";
import { AssetGrid } from "../../src/ui/media/asset-grid.js";
import { AudioPlayer } from "../../src/ui/media/audio-player.js";
import { ImageViewer } from "../../src/ui/media/image-viewer.js";
import { MediaCard, type MediaCardItem } from "../../src/ui/media/media-card.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CodeBlock", () => {
  it("tokenizes code via tokenizeCode with --syn-* vars, renders filename/language header, and toggles line numbers", () => {
    const { container } = render(() => (
      <main>
        <CodeBlock
          code={`const a = 1;\nconst b = 2;`}
          language="ts"
          filename="math.ts"
          showLineNumbers
          maxHeight="240px"
        />
      </main>
    ));

    expect(screen.getByText("math.ts")).toBeInTheDocument();

    const keyword = container.querySelector('[data-token="keyword"]');
    expect(keyword?.textContent).toBe("const");
    expect(keyword?.getAttribute("style") ?? "").toContain("--syn-");

    const numberTok = container.querySelector('[data-token="number"]');
    expect(numberTok?.textContent).toBe("1");

    const lineNumbers = container.querySelectorAll("[data-line-number]");
    expect(lineNumbers).toHaveLength(2);
    expect(lineNumbers[0]?.textContent?.trim()).toBe("1");
    expect(lineNumbers[1]?.textContent?.trim()).toBe("2");

    const pre = container.querySelector("pre");
    expect(pre).not.toBeNull();
    expect(
      pre?.getAttribute("style")?.includes("240px") ||
        pre?.parentElement?.getAttribute("style")?.includes("240px"),
    ).toBe(true);
  });

  it("falls back to language or lang alias in header and omits line numbers by default", () => {
    const { container } = render(() => (
      <CodeBlock code={`echo "hello"`} lang="bash" />
    ));

    expect(screen.getByText("bash")).toBeInTheDocument();
    expect(container.querySelectorAll("[data-line-number]")).toHaveLength(0);
  });

  it("lets the keyboard reach and name the scrollable code", () => {
    render(() => <CodeBlock code="const value = 1;" filename="value.ts" showLineNumbers maxHeight={40} />);
    const code = screen.getByRole("group", { name: "value.ts" });
    expect(code.tagName).toBe("PRE");
    expect(code).toHaveAttribute("tabindex", "0");
    // A faded line number drops below the AA contrast ratio.
    expect(code.querySelector("[data-line-number]")).toHaveClass("text-muted-foreground");
  });

  it("supports a custom highlight override callback", () => {
    const highlight = vi.fn(
      (code: string): readonly CodeToken[] => [
        { type: "function", value: code.toUpperCase() },
      ],
    );

    const { container } = render(() => (
      <CodeBlock code="ping()" language="ts" highlight={highlight} />
    ));

    expect(highlight).toHaveBeenCalledWith("ping()", "ts");
    const customTok = container.querySelector('[data-token="function"]');
    expect(customTok?.textContent).toBe("PING()");
  });

  it("copies code to clipboard and swaps copy icon to check feedback", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    render(() => <CodeBlock code="export const ok = true;" language="ts" />);

    const copyBtn = screen.getByRole("button", { name: /copy/i });
    const svgBefore = copyBtn.querySelector("svg")?.innerHTML ?? "";
    expect(svgBefore.length).toBeGreaterThan(0);

    await fireEvent.click(copyBtn);

    expect(writeText).toHaveBeenCalledWith("export const ok = true;");
    await waitFor(() => {
      const svgAfter = copyBtn.querySelector("svg")?.innerHTML ?? "";
      expect(svgAfter).not.toBe(svgBefore);
    });
  });

  it("has no axe accessibility violations", async () => {
    const { container } = render(() => (
      <main>
        <CodeBlock
          code={`function add(a: number, b: number) {\n  return a + b;\n}`}
          language="ts"
          filename="add.ts"
          showLineNumbers
        />
      </main>
    ));

    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("AudioPlayer", () => {
  it("renders inline and standalone variants with tabular-nums time, download link, and 32-bar slider", () => {
    const { container } = render(() => (
      <main>
        <AudioPlayer
          src="/sample.mp3"
          title="Voice Memo"
          subtitle="Studio take"
          durationSec={60}
          variant="standalone"
          downloadName="voice-memo.mp3"
        />
        <AudioPlayer
          src="/clip.mp3"
          title="Quick Clip"
          durationSec={15}
          variant="inline"
        />
      </main>
    ));

    expect(screen.getByText("Voice Memo")).toBeInTheDocument();
    expect(screen.getByText("Studio take")).toBeInTheDocument();
    expect(screen.getByText("Quick Clip")).toBeInTheDocument();

    const audios = container.querySelectorAll("audio");
    expect(audios).toHaveLength(2);
    expect(audios[0]?.getAttribute("src")).toBe("/sample.mp3");

    const sliders = screen.getAllByRole("slider");
    expect(sliders).toHaveLength(2);
    expect(sliders[0]).toHaveAttribute("aria-valuemin", "0");
    expect(sliders[0]).toHaveAttribute("aria-valuemax", "60");
    expect(sliders[0]).toHaveAttribute("aria-valuenow", "0");

    const downloadLink = screen.getByRole("link", { name: /download/i });
    expect(downloadLink).toHaveAttribute("href", "/sample.mp3");
    expect(downloadLink).toHaveAttribute("download", "voice-memo.mp3");

    expect(container.querySelector(".tabular-nums")).not.toBeNull();
  });

  it("supports keyboard seeking on the role=slider scrubber (ArrowRight, ArrowLeft, End, Home)", async () => {
    render(() => (
      <AudioPlayer src="/sample.mp3" title="Voice Memo" durationSec={60} variant="inline" />
    ));

    const slider = screen.getByRole("slider");
    expect(Number(slider.getAttribute("aria-valuenow"))).toBe(0);

    await fireEvent.keyDown(slider, { key: "ArrowRight" });
    const afterRight = Number(slider.getAttribute("aria-valuenow"));
    expect(afterRight).toBeGreaterThan(0);

    await fireEvent.keyDown(slider, { key: "ArrowLeft" });
    const afterLeft = Number(slider.getAttribute("aria-valuenow"));
    expect(afterLeft).toBeLessThan(afterRight);

    await fireEvent.keyDown(slider, { key: "End" });
    expect(Number(slider.getAttribute("aria-valuenow"))).toBe(60);

    await fireEvent.keyDown(slider, { key: "Home" });
    expect(Number(slider.getAttribute("aria-valuenow"))).toBe(0);
  });

  it("cycles playback rate 1x -> 1.25x -> 1.5x -> 2x -> 1x and toggles mute", async () => {
    const { container } = render(() => (
      <AudioPlayer src="/sample.mp3" title="Voice Memo" durationSec={60} />
    ));

    const rateBtn = screen.getByRole("button", { name: /playback rate|speed/i });
    expect(rateBtn.textContent).toContain("1x");

    await fireEvent.click(rateBtn);
    expect(rateBtn.textContent).toContain("1.25x");

    await fireEvent.click(rateBtn);
    expect(rateBtn.textContent).toContain("1.5x");

    await fireEvent.click(rateBtn);
    expect(rateBtn.textContent).toContain("2x");

    await fireEvent.click(rateBtn);
    expect(rateBtn.textContent).toContain("1x");

    const audio = container.querySelector("audio") as HTMLAudioElement | null;
    expect(audio).not.toBeNull();

    const muteBtn = screen.getByRole("button", { name: /mute/i });
    const wasMuted = audio?.muted ?? false;
    await fireEvent.click(muteBtn);
    expect(audio?.muted).toBe(!wasMuted);

    const unmuteBtn = screen.getByRole("button", { name: /mute|unmute/i });
    await fireEvent.click(unmuteBtn);
    expect(audio?.muted).toBe(wasMuted);
  });

  it("rejects unsafe javascript: URLs and renders a safe fallback without an audio src", () => {
    const { container } = render(() => (
      <AudioPlayer
        src="javascript:alert(1)"
        title="Malicious Audio"
        downloadName="evil.mp3"
      />
    ));

    expect(container.querySelector("audio")).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(screen.getByText(/invalid|unsafe|unavailable|blocked/i)).toBeInTheDocument();
  });

  it("plays and pauses via button, scrubs on left-button pointer drag, and ignores right-click and modified slider keys", async () => {
    const { container } = render(() => (
      <AudioPlayer src="/sample.mp3" title="Voice Memo" durationSec={100} />
    ));

    const audio = container.querySelector("audio") as HTMLAudioElement;
    const playSpy = vi.spyOn(audio, "play").mockResolvedValue(undefined);
    const pauseSpy = vi.spyOn(audio, "pause").mockImplementation(() => {});

    const playBtn = screen.getByRole("button", { name: "Play audio" });
    await fireEvent.click(playBtn);
    expect(playSpy).toHaveBeenCalledTimes(1);

    const pauseBtn = screen.getByRole("button", { name: "Pause audio" });
    await fireEvent.click(pauseBtn);
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Play audio" })).toBeInTheDocument();

    const slider = screen.getByRole("slider");
    vi.spyOn(slider, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 20,
      width: 100,
      height: 20,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const setPointerCapture = vi.fn(() => {
      throw new Error("capture unsupported");
    });
    Object.defineProperty(slider, "setPointerCapture", {
      value: setPointerCapture,
      configurable: true,
    });

    // Right-click must not start dragging or seek
    await fireEvent.pointerDown(slider, { button: 2, clientX: 50, pointerId: 1 });
    await fireEvent.pointerMove(slider, { clientX: 80 });
    expect(setPointerCapture).not.toHaveBeenCalled();
    expect(Number(slider.getAttribute("aria-valuenow"))).toBe(0);

    // Left-click drags even if setPointerCapture throws, and stops on lostpointercapture
    await fireEvent.pointerDown(slider, { button: 0, clientX: 25, pointerId: 1 });
    expect(setPointerCapture).toHaveBeenCalledWith(1);
    expect(Number(slider.getAttribute("aria-valuenow"))).toBe(25);

    await fireEvent.pointerMove(slider, { clientX: 75 });
    expect(Number(slider.getAttribute("aria-valuenow"))).toBe(75);

    fireEvent(slider, new Event("lostpointercapture"));
    await fireEvent.pointerMove(slider, { clientX: 10 });
    expect(Number(slider.getAttribute("aria-valuenow"))).toBe(75);

    // Modifier keys on slider should be ignored
    await fireEvent.keyDown(slider, { key: "ArrowRight", altKey: true });
    await fireEvent.keyDown(slider, { key: "ArrowLeft", ctrlKey: true });
    await fireEvent.keyDown(slider, { key: "Home", metaKey: true });
    expect(Number(slider.getAttribute("aria-valuenow"))).toBe(75);
  });

  it("pauses on reactive src change, preserves playbackRate and muted state, and cleans up on unmount", async () => {
    const [src, setSrc] = createSignal("/first.mp3");
    const { container, unmount } = render(() => (
      <AudioPlayer src={src()} title="Track" durationSec={60} />
    ));

    const audio = container.querySelector("audio") as HTMLAudioElement;
    const pauseSpy = vi.spyOn(audio, "pause").mockImplementation(() => {});

    const rateBtn = screen.getByRole("button", { name: /playback rate/i });
    await fireEvent.click(rateBtn);
    expect(rateBtn.textContent).toContain("1.25x");
    expect(audio.playbackRate).toBe(1.25);
    expect(audio.defaultPlaybackRate).toBe(1.25);

    const muteBtn = screen.getByRole("button", { name: "Mute audio" });
    await fireEvent.click(muteBtn);
    expect(audio.muted).toBe(true);

    // Simulate browser resetting playbackRate when src changes
    audio.playbackRate = 1;
    setSrc("/second.mp3");

    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(audio.getAttribute("src")).toBe("/second.mp3");
    expect(audio.defaultPlaybackRate).toBe(1.25);
    expect(audio.playbackRate).toBe(1.25);
    expect(audio.muted).toBe(true);

    // Re-sync after loadedmetadata if browser reset rate during media load
    audio.playbackRate = 1;
    await fireEvent(audio, new Event("loadedmetadata"));
    expect(audio.defaultPlaybackRate).toBe(1.25);
    expect(audio.playbackRate).toBe(1.25);
    expect(audio.muted).toBe(true);

    unmount();
    expect(pauseSpy).toHaveBeenCalledTimes(2);
  });

  it("renders minimal layout as a strictly single-row player with play left, waveform middle, secondary controls right, and accessible title tooltip", async () => {
    const { container } = render(() => (
      <main>
        <AudioPlayer
          src="/sample.mp3"
          layout="minimal"
          title="Voice Memo"
          subtitle="48 kHz · stereo"
          durationSec={60}
          downloadName="voice-memo.mp3"
        />
        <AudioPlayer
          src="/inline-minimal.mp3"
          variant="inline"
          layout="minimal"
          title="Compact Clip"
          durationSec={20}
        />
      </main>
    ));

    const minimalGroup = screen.getByRole("group", { name: "Audio player: Voice Memo" });
    expect(minimalGroup).toHaveAttribute("data-layout", "minimal");
    expect(minimalGroup).toHaveAttribute("data-variant", "standalone");
    expect(minimalGroup).toHaveAttribute("data-playing", "false");
    expect(minimalGroup).toHaveAttribute("title", "Voice Memo · 48 kHz · stereo");
    expect(minimalGroup.className).toContain("flex-nowrap");
    expect(minimalGroup.className).toContain("items-center");

    // Title and subtitle must not add a second visible row in minimal layout.
    expect(within(minimalGroup).queryByText("Voice Memo")).toBeNull();
    expect(within(minimalGroup).queryByText("48 kHz · stereo")).toBeNull();

    // Direct visual children inside the single row (excluding hidden <audio>):
    // [Play button, interactive waveform slider, secondary controls group].
    const visualChildren = Array.from(minimalGroup.children).filter(
      (el) => el.tagName.toLowerCase() !== "audio",
    );
    expect(visualChildren).toHaveLength(3);

    const playBtn = within(minimalGroup).getByRole("button", { name: "Play audio" });
    const slider = within(minimalGroup).getByRole("slider", { name: "Seek Voice Memo" });
    const rateBtn = within(minimalGroup).getByRole("button", { name: "Playback rate 1x" });
    const muteBtn = within(minimalGroup).getByRole("button", { name: "Mute audio" });
    const downloadLink = within(minimalGroup).getByRole("link", { name: "Download Voice Memo" });

    expect(visualChildren[0]).toBe(playBtn);
    expect(visualChildren[1]).toBe(slider);
    expect(visualChildren[2]?.contains(rateBtn)).toBe(true);
    expect(visualChildren[2]?.contains(muteBtn)).toBe(true);
    expect(visualChildren[2]?.contains(downloadLink)).toBe(true);

    // Secondary controls and keyboard seeking work identically in minimal layout.
    await fireEvent.click(rateBtn);
    expect(rateBtn).toHaveTextContent("1.25x");
    await fireEvent.click(muteBtn);
    expect(within(minimalGroup).getByRole("button", { name: "Unmute audio" })).toBeInTheDocument();
    await fireEvent.keyDown(slider, { key: "ArrowRight" });
    expect(Number(slider.getAttribute("aria-valuenow"))).toBeGreaterThan(0);

    const inlineMinimal = screen.getByRole("group", { name: "Audio player: Compact Clip" });
    expect(inlineMinimal).toHaveAttribute("data-layout", "minimal");
    expect(inlineMinimal).toHaveAttribute("data-variant", "inline");

    expect(await axe(container)).toHaveNoViolations();
  });

  it("animates waveform bars while playing in default and minimal layouts and guards against stale play rejections", async () => {
    let rejectFirstPlay!: (reason?: unknown) => void;
    const { container } = render(() => (
      <main>
        <AudioPlayer src="/default.mp3" title="Default Track" durationSec={40} />
        <AudioPlayer src="/minimal.mp3" layout="minimal" title="Minimal Track" durationSec={40} />
      </main>
    ));

    const players = container.querySelectorAll<HTMLElement>("[data-layout]");
    expect(players).toHaveLength(2);
    const defaultPlayer = players[0]!;
    const minimalPlayer = players[1]!;
    expect(defaultPlayer).toHaveAttribute("data-layout", "default");
    expect(minimalPlayer).toHaveAttribute("data-layout", "minimal");

    const minimalAudio = minimalPlayer.querySelector("audio") as HTMLAudioElement;
    const playMock = vi
      .spyOn(minimalAudio, "play")
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectFirstPlay = reject;
          }),
      )
      .mockResolvedValueOnce(undefined);
    vi.spyOn(minimalAudio, "pause").mockImplementation(() => {});

    // Idle bars do not animate (minimal layout uses 20 bars to stay crisp in narrow containers).
    const barsBefore = Array.from(minimalPlayer.querySelectorAll<HTMLElement>("[data-waveform-bar]"));
    expect(barsBefore.length).toBe(20);
    expect(barsBefore.every((bar) => !bar.className.includes("pelen-audio-wave"))).toBe(true);

    // First play -> pause -> second play, then reject first promise: must stay playing.
    await fireEvent.click(within(minimalPlayer).getByRole("button", { name: "Play audio" }));
    await fireEvent.click(within(minimalPlayer).getByRole("button", { name: "Pause audio" }));
    await fireEvent.click(within(minimalPlayer).getByRole("button", { name: "Play audio" }));
    rejectFirstPlay(new Error("aborted"));
    await Promise.resolve();

    expect(playMock).toHaveBeenCalledTimes(2);
    expect(minimalPlayer).toHaveAttribute("data-playing", "true");
    const barsPlaying = Array.from(minimalPlayer.querySelectorAll<HTMLElement>("[data-waveform-bar]"));
    expect(
      barsPlaying.every(
        (bar) =>
          bar.className.includes("pelen-audio-wave") &&
          bar.className.includes("motion-reduce:animate-none") &&
          Boolean(bar.style.animationDuration) &&
          Boolean(bar.style.animationDelay),
      ),
    ).toBe(true);

    // Pausing stops wave animation cleanly.
    await fireEvent.click(within(minimalPlayer).getByRole("button", { name: "Pause audio" }));
    expect(minimalPlayer).toHaveAttribute("data-playing", "false");
    expect(barsPlaying.every((bar) => !bar.className.includes("pelen-audio-wave"))).toBe(true);
    expect(barsPlaying.every((bar) => bar.style.animationDuration === "")).toBe(true);

    // Default layout also animates on play and clears on ended.
    const defaultAudio = defaultPlayer.querySelector("audio") as HTMLAudioElement;
    vi.spyOn(defaultAudio, "play").mockResolvedValue(undefined);
    await fireEvent.click(within(defaultPlayer).getByRole("button", { name: "Play audio" }));
    expect(defaultPlayer).toHaveAttribute("data-playing", "true");
    const defaultBars = Array.from(defaultPlayer.querySelectorAll<HTMLElement>("[data-waveform-bar]"));
    expect(defaultBars.length).toBe(32);
    expect(defaultBars.every((bar) => bar.className.includes("pelen-audio-wave"))).toBe(true);

    await fireEvent(defaultAudio, new Event("ended"));
    expect(defaultPlayer).toHaveAttribute("data-playing", "false");
    expect(defaultBars.every((bar) => !bar.className.includes("pelen-audio-wave"))).toBe(true);
  });

  it("trims whitespace-only titles for slider/download labels and resets hover/drag state on layout change", async () => {
    const [layout, setLayout] = createSignal<"default" | "minimal">("minimal");
    render(() => (
      <main>
        <AudioPlayer
          src="/sample.mp3"
          layout={layout()}
          title="   "
          durationSec={60}
          downloadName="clip.mp3"
        />
      </main>
    ));

    const slider = screen.getByRole("slider", { name: "Audio timeline" });
    expect(screen.getByRole("link", { name: "Download clip.mp3" })).toBeInTheDocument();

    vi.spyOn(slider, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 20,
      width: 100,
      height: 20,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    await fireEvent.pointerDown(slider, { button: 0, clientX: 50, pointerId: 1 });
    expect(Number(slider.getAttribute("aria-valuenow"))).toBe(30);

    // Switching layout resets dragging and hoverRatio so moving over the new slider does not drag-seek.
    setLayout("default");
    const nextSlider = screen.getByRole("slider", { name: "Audio timeline" });
    vi.spyOn(nextSlider, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 20,
      width: 100,
      height: 20,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    await fireEvent.pointerMove(nextSlider, { clientX: 90 });
    expect(Number(nextSlider.getAttribute("aria-valuenow"))).toBe(30);
  });

  it("has no axe accessibility violations for inline and standalone variants", async () => {
    const { container } = render(() => (
      <main>
        <AudioPlayer src="/sample.mp3" title="Standalone Track" durationSec={90} variant="standalone" />
        <AudioPlayer src="/inline.mp3" title="Inline Track" durationSec={30} variant="inline" />
      </main>
    ));

    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("ImageViewer", () => {
  const sampleImages = [
    {
      url: "/one.png",
      alt: "First",
      title: "Frame One",
      caption: "First shot",
      downloadName: "one.png",
      meta: ["PNG", "1920×1080"],
    },
    {
      url: "/two.png",
      alt: "Second",
      title: "Frame Two",
      caption: "Second shot",
      downloadName: "two.png",
    },
  ] as const;

  it("navigates via ArrowRight/ArrowLeft and buttons, displays counter pill and caption, and closes on Escape", async () => {
    const onOpenChange = vi.fn();
    render(() => (
      <ImageViewer
        open
        onOpenChange={onOpenChange}
        images={sampleImages}
        initialIndex={0}
      />
    ));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    expect(screen.getByAltText("First")).toHaveAttribute("src", "/one.png");
    expect(screen.getByText("First shot")).toBeInTheDocument();

    await fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("2 / 2")).toBeInTheDocument();
    expect(screen.getByAltText("Second")).toHaveAttribute("src", "/two.png");
    expect(screen.getByText("Second shot")).toBeInTheDocument();

    const prevBtn = screen.getByRole("button", { name: /prev/i });
    await fireEvent.click(prevBtn);
    expect(screen.getByText("1 / 2")).toBeInTheDocument();

    const nextBtn = screen.getByRole("button", { name: /next/i });
    await fireEvent.click(nextBtn);
    expect(screen.getByText("2 / 2")).toBeInTheDocument();

    const closeBtn = screen.getByRole("button", { name: /close/i });
    await fireEvent.click(closeBtn);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("toggles 1x <-> 2x zoom via zoom button and clicking the image", async () => {
    render(() => (
      <ImageViewer
        open
        onOpenChange={() => {}}
        images={sampleImages}
        initialIndex={0}
      />
    ));

    const dialog = screen.getByRole("dialog");
    const img = within(dialog).getByAltText("First");
    const isZoomed = (): boolean =>
      img.getAttribute("data-zoom") === "2" ||
      img.getAttribute("data-zoomed") === "true" ||
      (img.getAttribute("style") ?? "").includes("scale(2") ||
      dialog.textContent?.includes("2x") === true;

    expect(isZoomed()).toBe(false);

    const zoomBtn = within(dialog).getByRole("button", { name: /zoom/i });
    await fireEvent.click(zoomBtn);
    expect(isZoomed()).toBe(true);

    await fireEvent.click(img);
    expect(isZoomed()).toBe(false);

    // Keyboard zoom shortcuts: '+' (with shiftKey on US keyboards), '-', '=', '0'
    await fireEvent.keyDown(window, { key: "+", shiftKey: true });
    expect(isZoomed()).toBe(true);
    await fireEvent.keyDown(window, { key: "-" });
    expect(isZoomed()).toBe(false);
    await fireEvent.keyDown(window, { key: "=" });
    expect(isZoomed()).toBe(true);
    await fireEvent.keyDown(window, { key: "0" });
    expect(isZoomed()).toBe(false);
  });

  it("filters unsafe URLs so javascript: images and download links are never rendered", () => {
    render(() => (
      <ImageViewer
        open
        onOpenChange={() => {}}
        images={[
          { url: "javascript:alert(1)", alt: "Bad Image", caption: "Unsafe" },
          { url: "/safe.png", alt: "Safe Image", caption: "Safe" },
        ]}
        initialIndex={0}
      />
    ));

    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector('img[src^="javascript:"]')).toBeNull();
    expect(dialog.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it("invokes onOpenChange(false) when Escape is pressed", async () => {
    const onOpenChange = vi.fn();
    render(() => (
      <ImageViewer
        open
        onOpenChange={onOpenChange}
        images={sampleImages}
        initialIndex={0}
      />
    ));

    const dialog = screen.getByRole("dialog");
    await fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it("resets uncontrolled active index to initialIndex when reopened", async () => {
    const [open, setOpen] = createSignal(true);
    const [initialIndex, setInitialIndex] = createSignal(0);

    render(() => (
      <ImageViewer
        open={open()}
        onOpenChange={setOpen}
        images={sampleImages}
        initialIndex={initialIndex()}
      />
    ));

    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    await fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("2 / 2")).toBeInTheDocument();

    setOpen(false);
    setInitialIndex(0);
    setOpen(true);

    expect(await screen.findByText("1 / 2")).toBeInTheDocument();
    expect(screen.getByAltText("First")).toHaveAttribute("src", "/one.png");

    setOpen(false);
    setInitialIndex(1);
    setOpen(true);

    expect(await screen.findByText("2 / 2")).toBeInTheDocument();
    expect(screen.getByAltText("Second")).toHaveAttribute("src", "/two.png");
  });

  it("resets zoom when controlled index prop changes externally", async () => {
    const [index, setIndex] = createSignal(0);
    render(() => (
      <ImageViewer
        open
        onOpenChange={() => {}}
        images={sampleImages}
        index={index()}
        onIndexChange={setIndex}
      />
    ));

    const dialog = screen.getByRole("dialog");
    const zoomBtn = within(dialog).getByRole("button", { name: /zoom in/i });
    await fireEvent.click(zoomBtn);
    expect(within(dialog).getByAltText("First")).toHaveAttribute("data-zoomed", "true");

    setIndex(1);

    const secondImg = within(dialog).getByAltText("Second");
    expect(secondImg).toHaveAttribute("data-zoomed", "false");
    expect(secondImg).toHaveAttribute("data-zoom", "1");
  });

  it("ignores modified ArrowRight/ArrowLeft shortcuts and keeps Prev/Next outside the scroll container", async () => {
    render(() => (
      <ImageViewer
        open
        onOpenChange={() => {}}
        images={sampleImages}
        initialIndex={0}
      />
    ));

    expect(screen.getByText("1 / 2")).toBeInTheDocument();

    await fireEvent.keyDown(window, { key: "ArrowRight", altKey: true });
    await fireEvent.keyDown(window, { key: "ArrowRight", ctrlKey: true });
    await fireEvent.keyDown(window, { key: "ArrowRight", metaKey: true });
    await fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    expect(screen.getByText("1 / 2")).toBeInTheDocument();

    const dialog = screen.getByRole("dialog");
    const img = within(dialog).getByAltText("First");
    const scrollContainer = img.parentElement;
    const prevBtn = within(dialog).getByRole("button", { name: /previous image/i });
    const nextBtn = within(dialog).getByRole("button", { name: /next image/i });

    expect(scrollContainer).not.toBeNull();
    expect(scrollContainer?.className).toContain("overflow-auto");
    expect(scrollContainer?.contains(prevBtn)).toBe(false);
    expect(scrollContainer?.contains(nextBtn)).toBe(false);
  });

  it("uses trimmed non-empty fallback for dialog title and download aria-label when title is empty", () => {
    render(() => (
      <ImageViewer
        open
        onOpenChange={() => {}}
        images={[{ url: "/untitled.png", title: "", alt: "   " }]}
      />
    ));

    const dialog = screen.getByRole("dialog", { name: "Image viewer" });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Download image" })).toBeInTheDocument();
  });

  it("has no axe accessibility violations when open", async () => {
    render(() => (
      <main>
        <ImageViewer
          open
          onOpenChange={() => {}}
          images={sampleImages}
          initialIndex={0}
        />
      </main>
    ));

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(await axe(document.body)).toHaveNoViolations();
  });
});

describe("MediaCard and AssetGrid", () => {
  const items: readonly MediaCardItem[] = [
    {
      id: "1",
      kind: "image",
      url: "/a.png",
      title: "Sunset",
      alt: "Golden sunset",
      meta: ["PNG", "1024×768"],
    },
    {
      id: "2",
      kind: "video",
      url: "/clip.mp4",
      posterUrl: "/clip-poster.png",
      title: "Demo Reel",
      meta: { codec: "H.264", fps: 60 },
    },
    {
      id: "3",
      kind: "audio",
      url: "/b.mp3",
      title: "Narration",
      durationSec: 42,
      meta: ["MP3"],
    },
  ];

  it("renders image, video, and audio MediaCards with metadata pills, selection checkbox, actions slot, and safe URL check", async () => {
    const onSelectChange = vi.fn();
    const onOpen = vi.fn();

    const { container } = render(() => (
      <main>
        <MediaCard
          item={items[0]!}
          selectable
          selected={false}
          onSelectChange={onSelectChange}
          onOpen={onOpen}
          actions={<button type="button">Star</button>}
        />
        <MediaCard item={items[1]!} />
        <MediaCard item={items[2]!} />
        <MediaCard
          item={{
            id: "bad",
            kind: "image",
            url: "javascript:alert(1)",
            title: "Blocked Asset",
          }}
        />
      </main>
    ));

    expect(screen.getByText("Sunset")).toBeInTheDocument();
    expect(screen.getByText("PNG")).toBeInTheDocument();
    expect(screen.getByText("1024×768")).toBeInTheDocument();
    expect(screen.getByText("Demo Reel")).toBeInTheDocument();
    expect(screen.getByText(/H\.264/)).toBeInTheDocument();
    expect(screen.getByText(/60/)).toBeInTheDocument();
    expect(screen.getByText("Narration")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Star" })).toBeInTheDocument();

    expect(container.querySelector('img[src^="javascript:"]')).toBeNull();

    const checkbox = screen.getByRole("checkbox");
    await fireEvent.click(checkbox);
    expect(onSelectChange).toHaveBeenCalledWith(true);

    await fireEvent.click(screen.getByRole("button", { name: /open sunset/i }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "1" }));
  });

  it("renders AssetGrid with responsive classes, multi-select toggle, onItemOpen, and built-in lightbox", async () => {
    const onOpen = vi.fn();
    const [selectedIds, setSelectedIds] = createSignal<ReadonlySet<string>>(new Set(["1"]));
    const onToggleSelect = vi.fn((id: string) => {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    });

    const { container } = render(() => (
      <main>
        <AssetGrid
          items={items}
          selectedIds={selectedIds()}
          onToggleSelect={onToggleSelect}
          onItemOpen={onOpen}
          renderActions={(item) => (
            <button type="button">{`Inspect ${item.title}`}</button>
          )}
        />
      </main>
    ));

    const gridEl = container.querySelector(".grid");
    expect(gridEl).not.toBeNull();
    expect(gridEl?.className).toContain("grid-cols-1");
    expect(gridEl?.className).toContain("sm:grid-cols-2");
    expect(gridEl?.className).toContain("lg:grid-cols-3");

    expect(screen.getByRole("button", { name: "Inspect Sunset" })).toBeInTheDocument();

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(3);
    expect(checkboxes[0]).toBeChecked();
    expect(checkboxes[1]).not.toBeChecked();

    await fireEvent.click(checkboxes[1]!);
    expect(onToggleSelect).toHaveBeenCalledWith("2");

    await fireEvent.click(screen.getByRole("button", { name: /open sunset/i }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "1" }), 0);

    // Built-in ImageViewer lightbox opens by default when clicking an image item
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("1 / 1")).toBeInTheDocument();
  });

  it("suppresses built-in lightbox when lightbox={false} and renders emptyState when items is empty", async () => {
    const onOpen = vi.fn();
    render(() => (
      <main>
        <AssetGrid items={[items[0]!]} lightbox={false} onItemOpen={onOpen} />
        <AssetGrid items={[]} emptyState={<p>No assets uploaded yet</p>} />
      </main>
    ));

    expect(screen.getByText("No assets uploaded yet")).toBeInTheDocument();

    await fireEvent.click(screen.getByRole("button", { name: /open sunset/i }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "1" }), 0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("defers emptyState mounting until items are empty and keeps lightbox closed after emptying and repopulating items", async () => {
    const onEmptyMount = vi.fn();
    function LazyEmptyState() {
      onEmptyMount();
      return <p>Deferred empty state</p>;
    }

    const [list, setList] = createSignal<readonly MediaCardItem[]>(items);

    render(() => (
      <main>
        <AssetGrid items={list()} emptyState={<LazyEmptyState />} />
      </main>
    ));

    // emptyState must not mount while items are non-empty
    expect(onEmptyMount).not.toHaveBeenCalled();

    // Open built-in lightbox on first image
    await fireEvent.click(screen.getByRole("button", { name: /open sunset/i }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();

    // Emptying items mounts emptyState once and closes lightbox
    setList([]);
    expect(onEmptyMount).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Deferred empty state")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();

    // Repopulating items must NOT spontaneously reopen the lightbox
    setList(items);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Sunset")).toBeInTheDocument();
  });

  it("renders structured metadata sections (collapsible and static), custom body/footer slots, and interactive dropdowns without triggering onOpen", async () => {
    const onOpen = vi.fn();
    render(() => (
      <main>
        <MediaCard
          item={{
            ...items[0]!,
            subtitle: "Golden hour study",
            sections: [
              {
                title: "Camera",
                entries: { Lens: "50mm", ISO: 200 },
              },
              {
                title: "Advanced",
                collapsible: true,
                defaultOpen: false,
                entries: [{ label: "Seed", value: 42 }],
              },
            ],
          }}
          selectable
          selected
          onOpen={onOpen}
          footer={<span data-testid="card-footer">Approved</span>}
        >
          <button type="button">Card menu</button>
        </MediaCard>
      </main>
    ));

    expect(screen.getByText("Golden hour study")).toBeInTheDocument();
    expect(screen.getByText("Camera")).toBeInTheDocument();
    expect(screen.getByText("50mm")).toBeInTheDocument();
    expect(screen.queryByText("42")).toBeNull();

    const toggle = screen.getByRole("button", { name: "Advanced" });
    await fireEvent.click(toggle);
    expect(screen.getByText("42")).toBeInTheDocument();

    await fireEvent.click(screen.getByRole("button", { name: "Card menu" }));
    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.getByTestId("card-footer")).toHaveTextContent("Approved");
  });

  it("shows a fallback state in ImageViewer when an image fails to load and recovers when navigating to a valid image", async () => {
    render(() => (
      <ImageViewer
        open
        onOpenChange={() => {}}
        images={[
          { url: "/broken.png", alt: "Broken", title: "Broken Frame" },
          { url: "/valid.png", alt: "Valid", title: "Valid Frame" },
        ]}
      />
    ));

    const brokenImg = screen.getByAltText("Broken");
    await fireEvent.error(brokenImg);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(/unable to load image preview/i);
    expect(status.className).toContain("m-auto");

    await fireEvent.click(screen.getByRole("button", { name: /next image/i }));
    expect(screen.getByAltText("Valid")).toHaveAttribute("src", "/valid.png");
  });

  it("has no axe accessibility violations for AssetGrid", async () => {
    const { container } = render(() => (
      <main>
        <AssetGrid
          items={items}
          selectedIds={new Set(["1"])}
          onToggleSelect={() => {}}
          onItemOpen={() => {}}
        />
      </main>
    ));

    expect(await axe(container)).toHaveNoViolations();
  });

  it("toggles inline video playback on click in MediaCard and AssetGrid when onOpen is not provided", async () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});

    try {
      const { container } = render(() => (
        <main>
          <AssetGrid items={items} />
        </main>
      ));

      const playBtn = screen.getByRole("button", { name: "Play Demo Reel" });
      await fireEvent.click(playBtn);
      expect(playSpy).toHaveBeenCalledTimes(1);

      const pauseBtn = screen.getByRole("button", { name: "Pause Demo Reel" });
      await fireEvent.click(pauseBtn);
      expect(pauseSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: "Play Demo Reel" })).toBeInTheDocument();

      expect(await axe(container)).toHaveNoViolations();
    } finally {
      playSpy.mockRestore();
      pauseSpy.mockRestore();
    }
  });

  it("plays and pauses audio on click inside AssetGrid and animates waveform bars while playing", async () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    const onToggleSelect = vi.fn();

    try {
      const [list, setList] = createSignal<readonly MediaCardItem[]>(items);
      const { container, unmount } = render(() => (
        <main>
          <AssetGrid items={list()} onToggleSelect={onToggleSelect} />
        </main>
      ));

      const audioCard = container.querySelector<HTMLElement>('article[data-kind="audio"]');
      expect(audioCard).not.toBeNull();
      const audioEl = audioCard!.querySelector("audio") as HTMLAudioElement | null;
      expect(audioEl).not.toBeNull();
      expect(audioEl?.getAttribute("src")).toBe("/b.mp3");

      // Clicking the selection checkbox must not trigger audio playback.
      const selectCheckbox = within(audioCard!).getByRole("checkbox", { name: "Select Narration" });
      await fireEvent.click(selectCheckbox);
      expect(onToggleSelect).toHaveBeenCalledWith("3");
      expect(playSpy).not.toHaveBeenCalled();

      // Clicking the audio card preview plays audio and starts waveform animation.
      const playBtn = within(audioCard!).getByRole("button", { name: "Play Narration" });
      expect(playBtn).toHaveAttribute("aria-pressed", "false");
      await fireEvent.click(playBtn);
      expect(playSpy).toHaveBeenCalledTimes(1);

      const pauseBtn = within(audioCard!).getByRole("button", { name: "Pause Narration" });
      expect(pauseBtn).toHaveAttribute("aria-pressed", "true");
      const waveform = audioCard!.querySelector<HTMLElement>("[data-audio-waveform]");
      expect(waveform).toHaveAttribute("data-playing", "true");
      const bars = Array.from(audioCard!.querySelectorAll<HTMLElement>("[data-waveform-bar]"));
      expect(bars.length).toBe(24);
      expect(
        bars.every(
          (bar) =>
            bar.className.includes("pelen-audio-wave") &&
            bar.className.includes("motion-reduce:animate-none") &&
            Boolean(bar.style.animationDuration),
        ),
      ).toBe(true);

      // Rebuilding cloned items (like polling or flagging) must keep audio playing without remounting.
      setList(list().map((entry) => ({ ...entry })));
      expect(within(audioCard!).getByRole("button", { name: "Pause Narration" })).toBeInTheDocument();
      expect(waveform).toHaveAttribute("data-playing", "true");

      // Time updates advance played progress bars.
      Object.defineProperty(audioEl!, "currentTime", { value: 21, configurable: true });
      await fireEvent(audioEl!, new Event("timeupdate"));
      expect(bars[0]?.getAttribute("data-played")).toBe("true");
      expect(bars[bars.length - 1]?.getAttribute("data-played")).toBe("false");

      // Clicking again pauses audio and stops waveform animation.
      await fireEvent.click(pauseBtn);
      expect(pauseSpy).toHaveBeenCalledTimes(1);
      expect(within(audioCard!).getByRole("button", { name: "Play Narration" })).toBeInTheDocument();
      expect(waveform).toHaveAttribute("data-playing", "false");
      expect(bars.every((bar) => !bar.className.includes("pelen-audio-wave"))).toBe(true);

      expect(await axe(container)).toHaveNoViolations();
      unmount();
    } finally {
      playSpy.mockRestore();
      pauseSpy.mockRestore();
    }
  });

  it("plays audio inside AssetGrid even when onItemOpen is provided without triggering onOpen or nesting buttons", async () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    const onItemOpen = vi.fn();

    try {
      const { container } = render(() => (
        <main>
          <AssetGrid items={items} onItemOpen={onItemOpen} />
        </main>
      ));

      const audioCard = container.querySelector<HTMLElement>('article[data-kind="audio"]')!;
      const playBtn = within(audioCard).getByRole("button", { name: "Play Narration" });
      await fireEvent.click(playBtn);
      expect(playSpy).toHaveBeenCalledTimes(1);
      expect(onItemOpen).not.toHaveBeenCalled();
      expect(within(audioCard).getByRole("button", { name: "Pause Narration" })).toBeInTheDocument();
      expect(audioCard.querySelector("[data-audio-waveform]")).toHaveAttribute("data-playing", "true");

      // Clicking the card open button still fires onItemOpen.
      const openBtn = within(audioCard).getByRole("button", { name: "Open Narration" });
      await fireEvent.click(openBtn);
      expect(onItemOpen).toHaveBeenCalledWith(expect.objectContaining({ id: "3" }), 2);

      expect(await axe(container)).toHaveNoViolations();
    } finally {
      playSpy.mockRestore();
      pauseSpy.mockRestore();
    }
  });

  it("supports embedded default and minimal AudioPlayer inside AssetGrid slots without triggering onItemOpen", async () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const onItemOpen = vi.fn();

    try {
      render(() => (
        <main>
          <AssetGrid
            items={[
              { id: "slot-default", kind: "image", url: "/a.png", title: "Default Host" },
              { id: "slot-minimal", kind: "image", url: "/b.png", title: "Minimal Host" },
            ]}
            onItemOpen={onItemOpen}
            renderBody={(item) => (
              <AudioPlayer
                src={`/${item.id}.mp3`}
                layout={item.id === "slot-minimal" ? "minimal" : "default"}
                title={item.title}
                durationSec={12}
              />
            )}
          />
        </main>
      ));

      const playButtons = screen.getAllByRole("button", { name: "Play audio" });
      expect(playButtons).toHaveLength(2);
      await fireEvent.click(playButtons[0]!);
      await fireEvent.click(playButtons[1]!);
      expect(playSpy).toHaveBeenCalledTimes(2);
      expect(onItemOpen).not.toHaveBeenCalled();
      expect(screen.getAllByRole("button", { name: "Pause audio" })).toHaveLength(2);
    } finally {
      playSpy.mockRestore();
    }
  });

  it("keeps standalone MediaCard audio playback and loaded duration intact when unrelated item fields change", async () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});

    try {
      const [item, setItem] = createSignal<MediaCardItem>({
        id: "standalone-audio",
        kind: "audio",
        url: "/track.mp3",
        title: "Take 01",
        subtitle: "Draft",
      });

      const { container } = render(() => (
        <main>
          <MediaCard item={item()} />
        </main>
      ));

      const audio = container.querySelector("audio") as HTMLAudioElement;
      Object.defineProperty(audio, "duration", { value: 45, configurable: true });
      await fireEvent(audio, new Event("loadedmetadata"));

      await fireEvent.click(screen.getByRole("button", { name: "Play Take 01" }));
      expect(playSpy).toHaveBeenCalledTimes(1);
      expect(container.querySelector("[data-audio-waveform]")).toHaveAttribute("data-playing", "true");

      // Update unrelated metadata (title, subtitle, meta) with the same kind and URL.
      setItem({
        ...item(),
        title: "Take 01 (Approved)",
        subtitle: "Final",
        meta: ["Approved"],
      });

      expect(pauseSpy).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Pause Take 01 (Approved)" })).toBeInTheDocument();
      expect(container.querySelector("[data-audio-waveform]")).toHaveAttribute("data-playing", "true");
      expect(container.textContent).toContain("0:45");
    } finally {
      playSpy.mockRestore();
      pauseSpy.mockRestore();
    }
  });
});
