import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { safeArtifactUrl } from "../../src/eval/index.js";
import { VideoPlayer } from "../../src/ui/media/video-player.js";

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const clip = () => screen.getByTestId("clip") as HTMLVideoElement;

function stubMedia() {
  return {
    play: vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined),
    pause: vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {}),
  };
}

let media: ReturnType<typeof stubMedia>;
beforeEach(() => {
  media = stubMedia();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("VideoPlayer URL validation", () => {
  it.each([
    ["blob:https://app.example.com/3f0c", "blob:https://app.example.com/3f0c"],
    ["blob:null/3f0c", "blob:null/3f0c"],
    ["  blob:https://app.example.com/3f0c ", "blob:https://app.example.com/3f0c"],
    ["data:video/webm;base64,GkXf", "data:video/webm;base64,GkXf"],
    ["/clips/a.mp4", "/clips/a.mp4"],
  ])("accepts src %s", (src, expected) => {
    render(() => <VideoPlayer src={src} data-testid="clip" />);
    expect(clip()).toHaveAttribute("src", expected);
  });

  it.each([
    "blob:javascript:alert(1)",
    "blob:https://",
    "javascript:alert(1)",
    "data:text/html;base64,PGI+",
    "data:image/png;base64,iVBORw0KGgo=",
  ])("rejects src %s", (src) => {
    const { container } = render(() => <VideoPlayer src={src} />);
    expect(container.querySelector("video")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/unsafe/i);
  });

  it("validates blob posters and leaves safeArtifactUrl strict", () => {
    const [poster, setPoster] = createSignal("blob:https://app.example.com/poster");
    render(() => <VideoPlayer src="/a.mp4" poster={poster()} data-testid="clip" />);
    expect(clip()).toHaveAttribute("poster", "blob:https://app.example.com/poster");
    setPoster("blob:javascript:alert(1)");
    expect(clip()).not.toHaveAttribute("poster");
    expect(safeArtifactUrl("blob:https://app.example.com/3f0c")).toBeNull();
  });
});

describe("VideoPlayer layout and attributes", () => {
  it("applies maxHeight to the stage, except in fullscreen", () => {
    render(() => <VideoPlayer src="/a.mp4" maxHeight="60vh" data-testid="clip" />);
    const stage = clip().parentElement as HTMLElement;
    const root = screen.getByRole("group", { name: "Video player" });
    const setFullscreenElement = (value: Element | null): void => {
      Object.defineProperty(document, "fullscreenElement", { configurable: true, value });
      document.dispatchEvent(new Event("fullscreenchange"));
    };
    expect(stage.style.maxHeight).toBe("60vh");
    try {
      setFullscreenElement(root);
      expect(stage.style.maxHeight).toBe("");
      setFullscreenElement(null);
      expect(stage.style.maxHeight).toBe("60vh");
    } finally {
      Reflect.deleteProperty(document, "fullscreenElement");
    }
  });

  it("sets no max-height by default", () => {
    render(() => <VideoPlayer src="/a.mp4" data-testid="clip" />);
    expect((clip().parentElement as HTMLElement).style.maxHeight).toBe("");
  });

  it("names the root group and makes its tab stop configurable", () => {
    render(() => (
      <>
        <VideoPlayer src="/a.mp4" title="Intro" />
        <VideoPlayer src="/b.mp4" />
        <VideoPlayer src="/c.mp4" title="Outro" aria-label="Render preview" tabIndex={-1} />
      </>
    ));
    expect(screen.getByRole("group", { name: "Video player: Intro" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("group", { name: "Video player" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("group", { name: "Render preview" })).toHaveAttribute("tabindex", "-1");
  });

  it("puts data-testid on the fallback when the source is invalid", () => {
    render(() => <VideoPlayer src="javascript:alert(1)" data-testid="clip" />);
    expect(screen.getByTestId("clip")).toBe(screen.getByRole("status"));
  });

  it("gives player controls and settings rows 44px targets below md", async () => {
    render(() => <VideoPlayer src="/a.mp4" downloadName="a.mp4" />);
    for (const name of ["Play video", "Skip back 10 seconds", "Skip forward 10 seconds", "Mute video", "Video settings", "Fullscreen"]) {
      expect(screen.getByRole("button", { name })).toHaveClass(
        "shrink-0", "min-h-11", "min-w-11", "md:min-h-0", "md:min-w-0", "md:size-8",
      );
    }
    await fireEvent.click(screen.getByRole("button", { name: "Video settings" }));
    for (const name of ["1.5x", "Loop video"]) {
      expect(screen.getByRole("button", { name })).toHaveClass("min-h-11", "md:min-h-0", "md:h-7");
    }
    expect(screen.getByRole("link", { name: /download clip/i })).toHaveClass("min-h-11");
    expect(screen.getByRole("dialog", { name: "Video settings menu" })).toHaveClass("w-72", "md:w-60");
  });

  it("has no axe violations with a custom label or in the fallback", async () => {
    const { container } = render(() => (
      <main>
        <VideoPlayer src="/a.mp4" aria-label="Render preview" />
        <VideoPlayer src="javascript:alert(1)" data-testid="clip" />
      </main>
    ));
    expect(await axe(container)).toHaveNoViolations();
  });

  it("toggles play and pause when clicking anywhere on the stage and keeps the bottom gradient overlay non-blocking", async () => {
    render(() => <VideoPlayer src="/a.mp4" title="Walkthrough" data-testid="clip" />);
    const stage = clip().parentElement as HTMLElement;
    const bottomOverlay = stage.querySelector(".bg-gradient-to-t") as HTMLElement | null;
    expect(bottomOverlay).not.toBeNull();
    expect(bottomOverlay).toHaveClass("pointer-events-none");

    // Clicking the stage (e.g. center play area or letterbox) starts playback
    await fireEvent.click(stage);
    expect(media.play).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Pause video" })).toBeInTheDocument();

    // Clicking the stage again pauses playback
    await fireEvent.click(stage);
    expect(media.pause).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Play video" })).toBeInTheDocument();
  });
});

describe("VideoPlayer autoplay", () => {
  it("plays once on mount and once per source, after the reset", async () => {
    const [src, setSrc] = createSignal("/a.mp4");
    render(() => <VideoPlayer src={src()} autoplay data-testid="clip" />);
    expect(clip()).not.toHaveAttribute("autoplay");
    await flush();
    expect(media.play).toHaveBeenCalledTimes(1);
    setSrc("/b.mp4");
    await flush();
    expect(media.play).toHaveBeenCalledTimes(2);
    expect(media.pause).toHaveBeenCalledTimes(1);
    expect(media.pause.mock.invocationCallOrder[0]!).toBeLessThan(media.play.mock.invocationCallOrder[1]!);
  });

  it("does not play by default or when autoplay is enabled later", async () => {
    const [autoplay, setAutoplay] = createSignal(false);
    render(() => <VideoPlayer src="/a.mp4" autoplay={autoplay()} />);
    await flush();
    setAutoplay(true);
    await flush();
    expect(media.play).not.toHaveBeenCalled();
  });

  it("sees a muted update made in the same tick as the source update", async () => {
    const seen: boolean[] = [];
    media.play.mockImplementation(function (this: HTMLMediaElement) {
      seen.push(this.muted);
      return Promise.resolve();
    });
    const [src, setSrc] = createSignal("/a.mp4");
    const [muted, setMuted] = createSignal(false);
    render(() => <VideoPlayer src={src()} muted={muted()} autoplay />);
    await flush();
    setSrc("/b.mp4");
    setMuted(true);
    await flush();
    expect(seen).toEqual([false, true]);
  });

  it("ignores a policy rejection without showing Pause", async () => {
    media.play.mockRejectedValue(new DOMException("blocked", "NotAllowedError"));
    render(() => <VideoPlayer src="/a.mp4" autoplay />);
    expect(screen.queryByRole("button", { name: "Pause video" })).toBeNull();
    await flush();
    expect(media.play).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Play video" })).toBeInTheDocument();
  });

  it("cancels a pending autoplay on unmount", async () => {
    const { unmount } = render(() => <VideoPlayer src="/a.mp4" autoplay />);
    unmount();
    await flush();
    expect(media.play).not.toHaveBeenCalled();
  });

  it("ignores a late rejection from the previous source", async () => {
    let rejectFirst: (reason: unknown) => void = () => {};
    media.play.mockImplementationOnce(
      () => new Promise<void>((_resolve, reject) => { rejectFirst = reject; }),
    );
    const [src, setSrc] = createSignal("/a.mp4");
    render(() => <VideoPlayer src={src()} autoplay data-testid="clip" />);
    await flush();
    setSrc("/b.mp4");
    await flush();
    await fireEvent(clip(), new Event("play"));
    rejectFirst(new DOMException("aborted", "AbortError"));
    await flush();
    expect(screen.getByRole("button", { name: "Pause video" })).toBeInTheDocument();
  });
});

describe("VideoPlayer ref and metadata", () => {
  it("forwards each mounted video element after syncing its properties", () => {
    const refs: { el: HTMLVideoElement; muted: boolean }[] = [];
    const [src, setSrc] = createSignal("/a.mp4");
    render(() => (
      <VideoPlayer src={src()} muted ref={(el) => { refs.push({ el, muted: el.muted }); }} data-testid="clip" />
    ));
    const first = clip();
    setSrc("/b.mp4");
    expect(refs).toEqual([{ el: first, muted: true }]);
    setSrc("javascript:alert(1)");
    expect(refs).toHaveLength(1);
    setSrc("/c.mp4");
    expect(refs).toHaveLength(2);
    expect(refs[1]!.el).toBe(clip());
    expect(refs[1]!.el).not.toBe(first);
  });

  it("reports metadata once per load, and again after emptied or a source change", async () => {
    const onLoadedMetadata = vi.fn();
    const [src, setSrc] = createSignal("/a.mp4");
    render(() => <VideoPlayer src={src()} onLoadedMetadata={onLoadedMetadata} data-testid="clip" />);
    Object.defineProperty(clip(), "duration", { configurable: true, value: 12 });
    const fire = (type: string) => fireEvent(clip(), new Event(type));

    await fire("loadedmetadata");
    await fire("loadedmetadata");
    expect(onLoadedMetadata).toHaveBeenCalledTimes(1);
    expect(onLoadedMetadata).toHaveBeenCalledWith(clip());
    expect(screen.getByText("0:00 / 0:12")).toHaveClass("shrink-0", "tabular-nums");

    await fire("emptied");
    await fire("loadedmetadata");
    expect(onLoadedMetadata).toHaveBeenCalledTimes(2);

    setSrc("/b.mp4");
    await fire("loadedmetadata");
    expect(onLoadedMetadata).toHaveBeenCalledTimes(3);
  });

  it("reports immediately when metadata is already available", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(1);
    const onLoadedMetadata = vi.fn();
    render(() => <VideoPlayer src="/a.mp4" onLoadedMetadata={onLoadedMetadata} data-testid="clip" />);
    expect(onLoadedMetadata).toHaveBeenCalledTimes(1);
    await fireEvent(clip(), new Event("loadedmetadata"));
    expect(onLoadedMetadata).toHaveBeenCalledTimes(1);
  });
});

describe("VideoPlayer idle controls", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const player = () => screen.getByRole("group", { name: "Video player" });
  const state = () => player().getAttribute("data-controls");
  const playButton = () => screen.getByRole("button", { name: /^(play|pause) video$/i });

  async function start() {
    render(() => <VideoPlayer src="/a.mp4" data-testid="clip" />);
    await fireEvent.click(clip());
  }

  it("keeps controls while paused and hides them 2.5 s after the last activity while playing", async () => {
    render(() => <VideoPlayer src="/a.mp4" data-testid="clip" />);
    vi.advanceTimersByTime(10_000);
    expect(state()).toBe("visible");

    await fireEvent.click(clip());
    vi.advanceTimersByTime(2499);
    expect(state()).toBe("visible");
    vi.advanceTimersByTime(1);
    expect(state()).toBe("hidden");
    expect(clip()).toHaveClass("cursor-none");

    await fireEvent.pointerMove(clip(), { pointerType: "mouse" });
    expect(state()).toBe("visible");
    vi.advanceTimersByTime(2500);
    expect(state()).toBe("hidden");

    await fireEvent.click(clip());
    expect(state()).toBe("visible");
  });

  it("hides after a pointer click on a bar button but not while the bar is keyboard focused", async () => {
    await start();
    await fireEvent.pointerDown(playButton(), { button: 0, pointerType: "mouse" });
    playButton().focus();
    vi.advanceTimersByTime(2500);
    expect(state()).toBe("hidden");

    await fireEvent.keyDown(playButton(), { key: "Shift" });
    vi.advanceTimersByTime(10_000);
    expect(state()).toBe("visible");

    playButton().blur();
    vi.advanceTimersByTime(2500);
    expect(state()).toBe("hidden");

    screen.getByRole("button", { name: "Fullscreen" }).focus();
    await fireEvent.keyDown(screen.getByRole("button", { name: "Fullscreen" }), { key: "Tab" });
    vi.advanceTimersByTime(10_000);
    expect(state()).toBe("visible");
  });

  it("keeps controls while the settings menu is open", async () => {
    await start();
    await fireEvent.click(screen.getByRole("button", { name: "Video settings" }));
    vi.advanceTimersByTime(10_000);
    expect(state()).toBe("visible");
  });

  it("only reveals hidden controls on the first touch tap", async () => {
    await start();
    vi.advanceTimersByTime(2500);
    await fireEvent.pointerDown(clip(), { button: 0, pointerType: "touch" });
    await fireEvent.click(clip());
    expect(state()).toBe("visible");
    expect(media.pause).not.toHaveBeenCalled();

    await fireEvent.pointerDown(clip(), { button: 0, pointerType: "touch" });
    await fireEvent.click(clip());
    expect(media.pause).toHaveBeenCalledTimes(1);
  });

  it("keeps a bar that only keyboard focus holds up pressable by touch", async () => {
    await start();
    playButton().focus();
    await fireEvent.keyDown(playButton(), { key: "Tab" });
    vi.advanceTimersByTime(10_000);
    expect(state()).toBe("visible");

    await fireEvent.pointerDown(playButton(), { button: 0, pointerType: "touch" });
    expect(playButton().closest('[class*="pointer-events-"]')).toHaveClass("pointer-events-auto");
  });

  it("leaves the hidden bar inert until the revealing touch tap is over", async () => {
    const bar = () => playButton().closest('[class*="pointer-events-"]');
    await start();
    vi.advanceTimersByTime(2500);

    // The browser hit-tests a tap's click after pointerdown, so the bar must not take it.
    await fireEvent.pointerDown(clip(), { button: 0, pointerType: "touch" });
    expect(state()).toBe("visible");
    expect(bar()).toHaveClass("pointer-events-none");
    await fireEvent.click(clip());
    expect(bar()).toHaveClass("pointer-events-auto");

    // A tap that turns into a scroll has no click.
    vi.advanceTimersByTime(2500);
    await fireEvent.pointerDown(clip(), { button: 0, pointerType: "touch" });
    await fireEvent.pointerCancel(clip(), { pointerType: "touch" });
    expect(bar()).toHaveClass("pointer-events-auto");
  });
});

describe("VideoPlayer skip interval", () => {
  const pick = async (name: string) => {
    await fireEvent.click(screen.getByRole("button", { name: "Video settings" }));
    await flush();
    await fireEvent.click(screen.getByRole("button", { name }));
  };

  it("lets the user choose 5 or 10 seconds for the buttons and arrow keys", async () => {
    render(() => <VideoPlayer src="/a.mp4" data-testid="clip" durationSec={60} />);
    await pick("5 seconds");
    expect(screen.getByRole("button", { name: "5 seconds" })).toHaveAttribute("aria-pressed", "true");
    clip().currentTime = 20;
    await fireEvent.click(screen.getByRole("button", { name: "Skip forward 5 seconds" }));
    expect(clip().currentTime).toBe(25);
    await fireEvent.keyDown(screen.getByRole("group", { name: "Video player" }), { key: "ArrowLeft" });
    expect(clip().currentTime).toBe(20);
  });

  it("offers a custom skipSeconds next to 5 and 10, and follows later prop changes", async () => {
    const [seconds, setSeconds] = createSignal(30);
    render(() => <VideoPlayer src="/a.mp4" skipSeconds={seconds()} />);
    await fireEvent.click(screen.getByRole("button", { name: "Video settings" }));
    await flush();
    const group = screen.getByRole("group", { name: "Skip interval" });
    expect([...group.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["5s", "10s", "30s"]);
    await fireEvent.click(screen.getByRole("button", { name: "5 seconds" }));
    setSeconds(15);
    expect(screen.getByRole("button", { name: "Skip forward 15 seconds" })).toBeInTheDocument();
  });
});
