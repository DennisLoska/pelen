# Media and Markdown Ergonomics Implementation Plan

> **For agentic workers:** REQUIRED SKILL: invoke the dispatch skill via the skill tool to implement this plan task-by-task. Execution is subagent-driven only: never execute inline. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the consumer ergonomics gaps in `VideoPlayer`, `MediaCard`, `AssetGrid`, and `Markdown` so consumers can drop their custom wrapper components without losing behavior or accessibility. All API changes are additive.

**Auto-approved:** auto-approve: true

**Architecture:** `VideoPlayer` branches `blob:` URLs to `safeMediaUrl` and coordinates autoplay and metadata reporting inside its single `safeSrc` effect. `AssetGrid` iterates unique string keys and hands slot renderers one stable, read-only live item per row (internal `src/ui/media/keyed-rows.ts`). `Markdown` maps heading styles to the authored `#` level and can run an internal linear scanner (`src/ui/chat/strip-thinking.ts`) before `parseBlocks`.

**Tech Stack:** SolidJS 1.9, strict TypeScript ESM, `@kobalte/core`, Tailwind v4, Vitest (`ui` project: jsdom, `@solidjs/testing-library`, `vitest-axe`), Playwright via `npm run verify:demo`.

**Spec:** `docs/specs/2026-12-25-media-markdown-ergonomics-design.md`

---

## Global Constraints

- Never output the emdash character (U+2014) anywhere.
- Add no dependencies, Entry Points, or public barrel exports. `src/ui/index.ts` stays untouched.
- Do not touch `select.tsx`, `checkbox.tsx`, `switch.tsx`, `tabs.tsx`, `dialog.tsx`, `sheet.tsx`, `input.tsx`, `button.tsx`, `icon-button.tsx`, `src/testing/*`, `src/chat/media-url.ts`, or `src/eval/artifact-url.ts`.
- Existing tests must pass unmodified, especially `tests/ui/eval-primitives.test.tsx`, `tests/ui/code-and-media.test.tsx`, and `tests/ui/markdown.test.tsx`.
- Commit only on `feat/media-markdown-ergonomics`.

## Waves and Checkpoints

| Wave | Tasks | Checkpoint |
| --- | --- | --- |
| 1 | Task 1, Task 2 (disjoint files, separate commits) | T3 Stage 1 (spec) + Stage 2 (quality) review of `blob:` trust boundary, play-request races, proxy invariants, and memo ownership |
| 2 | Task 3, then Task 4 | T3 Stage 1 (spec) + Stage 2 (quality) review of scanner linearity, fence/code preservation, URL rejoining, and docs sync |
| Final | Whole-branch verification | Final T3 task review, Verification Matrix V0/V1/V2/V3/V6/V9 + `verify:publish-media` + `verify:check` |

Do not start Wave 2 with an open blocking finding from Wave 1.

---

### Task 1: `VideoPlayer` ergonomics

**Files:**
- Create: `tests/ui/video-player-ergonomics.test.tsx`
- Modify: `src/ui/media/video-player.tsx`

- [ ] **Step 1: Write the failing tests**

Create `tests/ui/video-player-ergonomics.test.tsx`:

```tsx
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
        <VideoPlayer src="/b.mp4" title="Outro" aria-label="Render preview" tabIndex={-1} />
      </>
    ));
    expect(screen.getByRole("group", { name: "Video player: Intro" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("group", { name: "Render preview" })).toHaveAttribute("tabindex", "-1");
  });

  it("puts data-testid on the fallback when the source is invalid", () => {
    render(() => <VideoPlayer src="javascript:alert(1)" data-testid="clip" />);
    expect(screen.getByTestId("clip")).toBe(screen.getByRole("status"));
  });

  it("gives player controls and settings rows 44px targets below md", async () => {
    render(() => <VideoPlayer src="/a.mp4" downloadName="a.mp4" />);
    for (const name of ["Play video", "Mute video", "Video settings", "Fullscreen"]) {
      expect(screen.getByRole("button", { name })).toHaveClass(
        "shrink-0", "min-h-11", "min-w-11", "md:min-h-0", "md:min-w-0", "md:size-8",
      );
    }
    await fireEvent.click(screen.getByRole("button", { name: "Video settings" }));
    for (const name of ["1.5x", "-1 frame", "+1 frame", "Loop video"]) {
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
    expect(screen.getByText("0:00 / 0:12")).toHaveClass("min-w-0", "truncate");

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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project ui tests/ui/video-player-ergonomics.test.tsx`
Expected: FAIL on blob sources, `role="group"`, `data-testid`, autoplay, `ref`, metadata, and touch-target classes.

- [ ] **Step 3: Implement `VideoPlayer` ergonomics**

Modify `src/ui/media/video-player.tsx`:
- Import `safeMediaUrl` from `"../../chat/index.js"`.
- Update `VideoPlayerProps` with full TSDoc for `src`, `poster`, `maxHeight`, `autoplay`, `ref`, `onLoadedMetadata`, `"data-testid"`, `"aria-label"`, and `tabIndex`.
- Add constants `HAVE_METADATA = 1`, `BLOB_SCHEME_RE = /^\s*blob:/i`, `CONTROL_BUTTON_CLASS`, and `SETTINGS_ROW_CLASS`.
- Update `sanitizeVideoSrc` and `sanitizePosterUrl` to branch on `BLOB_SCHEME_RE.test(url)` -> `safeMediaUrl(url)` while keeping existing `safeArtifactUrl` checks for non-blob URLs.
- Add `playRequest` and `metadataReported` guards, `reportMetadata`, `pausePlayback`, `startPlayback`, and `requestAutoplay`.
- Replace deferred `safeSrc` effect with mount+change `safeSrc` effect that pauses/resets on `previousSrc !== undefined`, reports metadata immediately if `el.readyState >= HAVE_METADATA`, and schedules `requestAutoplay(el)` if `props.autoplay`.
- Increment `playRequest` inside `onCleanup`.
- Update `togglePlay` and `stepFrame` to use `pausePlayback` / `startPlayback`.
- Add `data-testid={props["data-testid"]}` to fallback `<div role="status">` and `<video>`.
- Add `role="group"`, `tabIndex={props.tabIndex ?? 0}`, and `aria-label={props["aria-label"] || (props.title ? \`Video player: ${props.title}\` : "Video player")}` on the root container.
- Add `style={{ "max-height": fullscreen() ? undefined : props.maxHeight }}` on the video stage.
- Call `props.ref?.(el)` inside `<video>` `ref`, add `onEmptied={() => { metadataReported = false; }}`, and wire `onLoadedMetadata={(e) => reportMetadata(e.currentTarget)}`.
- Apply `CONTROL_BUTTON_CLASS`, `SETTINGS_ROW_CLASS`, `w-72 md:w-60` popover width, `min-w-0` left cluster, `shrink-0` right cluster, and `min-w-0 truncate` time label.

- [ ] **Step 4: Run tests, typecheck, and lint**

Run: `npx vitest run --project ui tests/ui/video-player-ergonomics.test.tsx tests/ui/eval-primitives.test.tsx && npm run typecheck && npx eslint src/ui/media/video-player.tsx tests/ui/video-player-ergonomics.test.tsx`
Expected: PASS, 0 errors.

- [ ] **Step 5: Commit**

```bash
git add src/ui/media/video-player.tsx tests/ui/video-player-ergonomics.test.tsx
git commit -m "feat(ui): add VideoPlayer blob, autoplay, and a11y ergonomics"
```

---

### Task 2: `MediaCard` image errors and `AssetGrid` keyed stability

**Files:**
- Create: `src/ui/media/keyed-rows.ts`
- Create: `tests/ui/asset-grid-keying.test.tsx`
- Modify: `src/ui/media/media-card.tsx`
- Modify: `src/ui/media/asset-grid.tsx`

- [ ] **Step 1: Write the failing tests**

Create `tests/ui/asset-grid-keying.test.tsx`:

```tsx
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createComputed, createRoot, createSignal, onMount } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { axe } from "vitest-axe";
import { AssetGrid } from "../../src/ui/media/asset-grid.js";
import { createLiveItem } from "../../src/ui/media/keyed-rows.js";
import { MediaCard, type MediaCardItem } from "../../src/ui/media/media-card.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../src/ui/primitives/dropdown-menu.js";

const make = (id: string, extra: Partial<MediaCardItem> = {}): MediaCardItem => ({
  id,
  kind: "image",
  url: `/${id}.png`,
  title: `Asset ${id}`,
  meta: ["PNG"],
  ...extra,
});
const clone = (items: readonly MediaCardItem[]): MediaCardItem[] =>
  items.map((item) => ({ ...item, meta: Array.isArray(item.meta) ? [...item.meta] : item.meta }));

function createProbe() {
  const mounts: string[] = [];
  function Probe(props: { name: string }) {
    const [count, setCount] = createSignal(0);
    onMount(() => mounts.push(props.name));
    return (
      <button type="button" data-testid={props.name} onClick={() => setCount((n) => n + 1)}>
        {`${props.name}:${count()}`}
      </button>
    );
  }
  return { mounts, Probe };
}

describe("AssetGrid keyed stability", () => {
  it("keeps stateful slot children when items are replaced by clones", async () => {
    const { mounts, Probe } = createProbe();
    const [items, setItems] = createSignal([make("a")]);
    render(() => (
      <AssetGrid
        items={items()}
        renderActions={(item) => <Probe name={`actions-${item.id}`} />}
        renderBody={(item) => <Probe name={`body-${item.id}`} />}
        renderFooter={(item) => <Probe name={`footer-${item.id}`} />}
        renderSections={(item) => [{ title: "Details", content: <Probe name={`section-${item.id}`} /> }]}
      />
    ));
    const names = ["actions-a", "body-a", "footer-a", "section-a"];
    const card = screen.getByRole("article");
    const nodes = names.map((name) => screen.getByTestId(name));
    for (const node of nodes) await fireEvent.click(node);

    setItems(clone(items()));
    setItems(clone(items()));

    expect(screen.getByRole("article")).toBe(card);
    names.forEach((name, i) => {
      expect(screen.getByTestId(name)).toBe(nodes[i]);
      expect(nodes[i]).toHaveTextContent(`${name}:1`);
    });
    expect([...mounts].sort()).toEqual([...names].sort());
  });

  it("keeps an open dropdown mounted and updates its label in place", async () => {
    const [items, setItems] = createSignal([make("a")]);
    render(() => (
      <AssetGrid
        items={items()}
        renderActions={(item) => (
          <DropdownMenu defaultOpen>
            <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem>{`Rename ${item.title}`}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      />
    ));
    const menu = await screen.findByRole("menu");
    setItems([make("a", { title: "Renamed" })]);
    expect(screen.getByRole("menu")).toBe(menu);
    expect(screen.getByRole("menuitem")).toHaveTextContent("Rename Renamed");
  });

  it("re-runs a renderer body only when a field it read changes", () => {
    let runs = 0;
    const [items, setItems] = createSignal([make("a", { subtitle: "Draft" })]);
    render(() => (
      <AssetGrid
        items={items()}
        renderBody={(item) => {
          runs += 1;
          const title = item.title;
          const pills = item.meta;
          return <p>{`${title} ${String(pills)}`}</p>;
        }}
      />
    ));
    expect(runs).toBe(1);
    setItems([make("a", { subtitle: "Final" })]);
    expect(screen.getByText("Final")).toBeInTheDocument();
    expect(runs).toBe(1);
    setItems([make("a", { subtitle: "Final", title: "Renamed" })]);
    expect(runs).toBe(2);
    expect(screen.getByText("Renamed PNG")).toBeInTheDocument();
  });

  it("keeps outer signals reactive in renderer bodies", () => {
    const [flagged, setFlagged] = createSignal<ReadonlySet<string>>(new Set());
    render(() => (
      <AssetGrid
        items={[make("a")]}
        renderFooter={(item) => (flagged().has(item.id) ? <b>Flagged</b> : <i>Approved</i>)}
      />
    ));
    expect(screen.getByText("Approved")).toBeInTheDocument();
    setFlagged(new Set(["a"]));
    expect(screen.getByText("Flagged")).toBeInTheDocument();
  });

  it("moves, filters, inserts and removes rows without remounting survivors", () => {
    const { mounts, Probe } = createProbe();
    const [items, setItems] = createSignal([make("a"), make("b"), make("c")]);
    render(() => <AssetGrid items={items()} renderBody={(item) => <Probe name={item.id} />} />);
    const [a, , c] = screen.getAllByRole("article");
    setItems([make("c"), make("a"), make("d")]);
    const cards = screen.getAllByRole("article");
    expect(cards).toHaveLength(3);
    expect(cards[0]).toBe(c);
    expect(cards[1]).toBe(a);
    expect(mounts).toEqual(["a", "b", "c", "d"]);
    setItems([]);
    expect(screen.queryAllByRole("article")).toHaveLength(0);
  });

  it("renders duplicate ids by occurrence", () => {
    const pair = () => [make("dup", { title: "First" }), make("dup", { title: "Second" })];
    const [items, setItems] = createSignal(pair());
    render(() => <AssetGrid items={items()} />);
    const cards = screen.getAllByRole("article");
    expect(cards).toHaveLength(2);
    setItems(pair());
    expect(screen.getAllByRole("article")).toEqual(cards);
    setItems([make("dup", { title: "Only" })]);
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByText("Only")).toBeInTheDocument();
  });

  it("passes the raw current item to onItemOpen and onImageError", async () => {
    const onItemOpen = vi.fn<(item: MediaCardItem, index: number) => void>();
    const onImageError = vi.fn<(item: MediaCardItem, event: Event) => void>();
    const [items, setItems] = createSignal([make("a"), make("b")]);
    render(() => (
      <AssetGrid items={items()} lightbox={false} onItemOpen={onItemOpen} onImageError={onImageError} />
    ));
    const next = [make("b"), make("a")];
    setItems(next);
    await fireEvent.click(screen.getByRole("button", { name: "Open Asset a" }));
    await fireEvent.error(screen.getByRole("img", { name: "Asset b" }));
    expect(onItemOpen.mock.calls[0]![0]).toBe(next[1]);
    expect(onItemOpen.mock.calls[0]![1]).toBe(1);
    expect(onImageError.mock.calls[0]![0]).toBe(next[0]);
    expect(onImageError.mock.calls[0]![1]).toBeInstanceOf(Event);
  });

  it("has no axe violations with every slot filled", async () => {
    const { container } = render(() => (
      <main>
        <AssetGrid
          items={[make("a")]}
          onToggleSelect={() => {}}
          renderActions={() => <button type="button">Inspect</button>}
          renderSections={() => [{ title: "Details", collapsible: true, entries: { Format: "PNG" } }]}
          renderFooter={() => <span>Approved</span>}
        />
      </main>
    ));
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("MediaCard", () => {
  it("reports image load errors, but not rejected URLs", async () => {
    const onImageError = vi.fn();
    const item = make("a");
    const { container } = render(() => (
      <>
        <MediaCard item={item} onImageError={onImageError} />
        <MediaCard item={make("bad", { url: "javascript:alert(1)" })} onImageError={onImageError} />
      </>
    ));
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(onImageError).not.toHaveBeenCalled();
    await fireEvent.error(screen.getByRole("img", { name: "Asset a" }));
    expect(onImageError).toHaveBeenCalledTimes(1);
    expect(onImageError.mock.calls[0]![0]).toBe(item);
  });

  it("keeps a section collapsed when its object is rebuilt", async () => {
    const withSection = (value: number) =>
      make("a", { sections: [{ title: "Details", collapsible: true, entries: { Seed: value } }] });
    const [item, setItem] = createSignal(withSection(1));
    render(() => <MediaCard item={item()} />);
    const toggle = screen.getByRole("button", { name: "Details" });
    await fireEvent.click(toggle);
    setItem(withSection(2));
    expect(screen.getByRole("button", { name: "Details" })).toBe(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await fireEvent.click(toggle);
    expect(screen.getByText("2")).toBeInTheDocument();
  });
});

describe("createLiveItem", () => {
  it("supports spread and in, and rejects writes", () => {
    createRoot((dispose) => {
      const [current] = createSignal(make("a"));
      const live = createLiveItem(current);
      expect({ ...live }).toEqual(current());
      expect("title" in live).toBe(true);
      expect("subtitle" in live).toBe(false);
      expect(() => { live.title = "changed"; }).toThrow(TypeError);
      expect(Reflect.defineProperty(live, "title", { value: "changed" })).toBe(false);
      expect(Reflect.deleteProperty(live, "title")).toBe(false);
      expect(current().title).toBe("Asset a");
      dispose();
    });
  });

  it("gates tracked reads by value, and stays readable after disposal", () => {
    let metaRuns = 0;
    const { live, setCurrent, dispose } = createRoot((disposeRoot) => {
      const [current, set] = createSignal(make("a", { meta: { fps: 24, codec: "H.264" } }));
      const item = createLiveItem(current);
      createComputed(() => {
        metaRuns += 1;
        void item.meta;
      });
      return { live: item, setCurrent: set, dispose: disposeRoot };
    });
    setCurrent(make("a", { title: "Renamed", meta: { fps: 24, codec: "H.264" } }));
    expect(metaRuns).toBe(1);
    expect(live.title).toBe("Renamed");
    setCurrent(make("a", { meta: { codec: "H.264", fps: 24 } }));
    expect(metaRuns).toBe(2);
    dispose();
    createRoot((disposeReader) => {
      createComputed(() => expect(live.id).toBe("a"));
      disposeReader();
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project ui tests/ui/asset-grid-keying.test.tsx`
Expected: FAIL because `src/ui/media/keyed-rows.ts` does not exist.

- [ ] **Step 3: Create `src/ui/media/keyed-rows.ts`**

```ts
import {
  createMemo,
  getListener,
  getOwner,
  onCleanup,
  runWithOwner,
  untrack,
  type Accessor,
} from "solid-js";

/** Rows of a list, addressed by stable unique string keys. */
export interface KeyedRows<T extends object> {
  /** Unique row keys in list order; notifies only when the keys or their order change. */
  keys: Accessor<readonly string[]>;
  /** Creates an accessor of the latest value for `key`; keeps the last value once the row is gone. */
  row: (key: string) => Accessor<T>;
}

function sameArray(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** `Object.is`, or one-level equality for arrays and plain objects, including key order. */
function shallowFieldEquals(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) return sameArray(a, b);
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a);
    return sameArray(keys, Object.keys(b)) && keys.every((key) => Object.is(a[key], b[key]));
  }
  return false;
}

/** Keys rows by `keyOf`, numbering repeated ids by occurrence so that no row is dropped. */
export function createKeyedRows<T extends object>(
  list: Accessor<readonly T[]>,
  keyOf: (value: T) => string,
): KeyedRows<T> {
  const byKey = createMemo<ReadonlyMap<string, T>>(() => {
    const seen = new Map<string, number>();
    const rows = new Map<string, T>();
    for (const value of list()) {
      const id = keyOf(value);
      const nth = seen.get(id) ?? 0;
      seen.set(id, nth + 1);
      rows.set(`${nth}:${id}`, value);
    }
    return rows;
  });
  const keys = createMemo<readonly string[]>(() => Array.from(byKey().keys()), [], {
    equals: sameArray,
  });
  return {
    keys,
    row: (key) => {
      const initial = untrack(byKey).get(key)!;
      return createMemo<T>((previous) => byKey().get(key) ?? previous, initial);
    },
  };
}

/**
 * Creates a stable read-only view of `current()`. Tracked property reads subscribe to that
 * property's value only; untracked reads return the latest value.
 */
export function createLiveItem<T extends object>(current: Accessor<T>): T {
  const owner = getOwner();
  const fields = new Map<string, Accessor<unknown>>();
  let names: Accessor<readonly string[]> | undefined;
  let disposed = false;
  if (owner) {
    onCleanup(() => {
      disposed = true;
    });
  }

  // Memos belong to the row, not to the computation that happens to read the field first.
  const isTracked = (): boolean => !disposed && getListener() !== null;

  const readField = (key: string): unknown => {
    let field = fields.get(key);
    if (!field) {
      field = runWithOwner(owner, () =>
        createMemo<unknown>(() => Reflect.get(current(), key), undefined, {
          equals: shallowFieldEquals,
        }),
      )!;
      fields.set(key, field);
    }
    return field();
  };

  const readNames = (): readonly string[] => {
    if (!isTracked()) return Object.keys(untrack(current));
    names ??= runWithOwner(owner, () =>
      createMemo<readonly string[]>(() => Object.keys(current()), [], { equals: sameArray }),
    )!;
    return names();
  };

  const view: T = new Proxy({} as T, {
    get(_target, key) {
      return typeof key === "string" && isTracked()
        ? readField(key)
        : Reflect.get(untrack(current), key);
    },
    has(_target, key) {
      readNames();
      return Reflect.has(untrack(current), key);
    },
    ownKeys: () => [...readNames()],
    getOwnPropertyDescriptor(_target, key) {
      if (typeof key !== "string" || !readNames().includes(key)) return undefined;
      return { configurable: true, enumerable: true, get: () => Reflect.get(view, key) as unknown };
    },
    set: () => false,
    defineProperty: () => false,
    deleteProperty: () => false,
    preventExtensions: () => false,
  });
  return view;
}
```

- [ ] **Step 4: Update `MediaCard` and `AssetGrid`**

In `src/ui/media/media-card.tsx`:
- Import `createKeyedRows` from `"./keyed-rows.js"`.
- Add `onImageError?: (item: MediaCardItem, event: Event) => void` with TSDoc to `MediaCardProps`.
- Wire `onError={(event) => props.onImageError?.(props.item, event)}` onto the preview `<img>`.
- Key `sections()` via `const sectionRows = createKeyedRows(sections, (section) => section.title);` and iterate `<For each={sectionRows.keys()}>`.

In `src/ui/media/asset-grid.tsx`:
- Import `createKeyedRows, createLiveItem` from `"./keyed-rows.js"`.
- Add `onImageError?: (item: MediaCardItem, event: Event) => void` and update TSDoc on `renderActions`, `renderSections`, `renderBody`, and `renderFooter` to document the live read-only item contract.
- Replace `<For each={props.items}>` with `<For each={rows.keys()}>` where `rows = createKeyedRows(() => props.items, (item) => item.id)`, creating `current = rows.row(key)` and `item = createLiveItem(current)`.
- Pass raw `current()` to `handleOpen(current(), index())` and `props.onImageError?.(current(), event)`.

- [ ] **Step 5: Verify and commit**

Run: `npx vitest run --project ui tests/ui/asset-grid-keying.test.tsx tests/ui/code-and-media.test.tsx && npx vitest run --project node tests/boundaries.test.ts tests/scripts/verification-reach.test.ts && npm run typecheck && npx eslint src/ui/media tests/ui/asset-grid-keying.test.tsx`
Expected: PASS, 0 errors.

```bash
git add src/ui/media/keyed-rows.ts src/ui/media/media-card.tsx src/ui/media/asset-grid.tsx tests/ui/asset-grid-keying.test.tsx
git commit -m "feat(ui): key AssetGrid by id and add onImageError"
```

**Wave 1 checkpoint:** Run `npx vitest run --project ui`, then T3 Stage 1 (spec) + Stage 2 (quality) `task-reviewer` on Wave 1 (`c4122499..HEAD`).

---

### Task 3: `Markdown` heading scale, `size`, and `stripThinking`

**Files:**
- Create: `src/ui/chat/strip-thinking.ts`
- Create: `tests/ui/markdown-ergonomics.test.tsx`
- Modify: `src/ui/chat/markdown-blocks.ts`
- Modify: `src/ui/chat/markdown.tsx`

- [ ] **Step 1: Write the failing tests**

Create `tests/ui/markdown-ergonomics.test.tsx`:

```tsx
import { render } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it } from "vitest";
import { axe } from "vitest-axe";
import { Markdown } from "../../src/ui/chat/markdown.js";
import { stripThinking } from "../../src/ui/chat/strip-thinking.js";

const FENCE = "`".repeat(3);
const HEADINGS = [1, 2, 3, 4, 5, 6].map((level) => `${"#".repeat(level)} level ${level}`).join("\n\n");
const SCALE = {
  sm: [
    "text-lg font-semibold tracking-tight leading-tight",
    "text-base font-semibold tracking-tight leading-tight",
    "text-sm font-semibold leading-tight",
    "text-sm font-medium leading-tight",
    "text-xs font-semibold leading-tight",
    "text-xs font-medium leading-tight",
  ],
  base: [
    "text-2xl font-semibold tracking-tight leading-tight",
    "text-xl font-semibold tracking-tight leading-tight",
    "text-lg font-semibold leading-tight",
    "text-base font-semibold leading-tight",
    "text-sm font-semibold leading-tight",
    "text-xs font-semibold leading-tight",
  ],
} as const;

const headings = (container: HTMLElement) => [...container.querySelectorAll("h1,h2,h3,h4,h5,h6")];

describe("Markdown size and heading scale", () => {
  it.each(["sm", "base"] as const)("styles six distinct authored levels at size %s", (size) => {
    const { container } = render(() => <Markdown text={HEADINGS} size={size} />);
    expect(headings(container).map((h) => h.className)).toEqual(SCALE[size]);
    expect(new Set(SCALE[size]).size).toBe(6);
  });

  it("lets headingOffset change the tag, but not the style", () => {
    const { container } = render(() => <Markdown text={HEADINGS} headingOffset={0} />);
    expect(headings(container).map((h) => h.tagName)).toEqual(["H1", "H2", "H3", "H4", "H5", "H6"]);
    expect(headings(container).map((h) => h.className)).toEqual(SCALE.sm);
  });

  it("scales the root and tables, and defaults to sm", () => {
    const table = "| a |\n| --- |\n| 1 |";
    const { container } = render(() => (
      <>
        <Markdown text={table} />
        <Markdown text={table} size="base" />
      </>
    ));
    const [sm, base] = [...container.children];
    expect(sm).toHaveClass("space-y-2", "text-sm");
    expect(sm!.querySelector("table")).toHaveClass("text-xs");
    expect(base).toHaveClass("space-y-3", "text-base");
    expect(base!.querySelector("table")).toHaveClass("text-sm");
  });
});

describe("stripThinking", () => {
  it.each([
    ["closed pair", "<think>plan</think>Answer", "Answer"],
    ["case and whitespace", "<THINK >plan</Think >Answer", "Answer"],
    ["multiline thinking", "<thinking>\na\nb\n</thinking>\n\nAnswer", "\n\nAnswer"],
    ["pair inside text", "a <think>x</think>b", "a b"],
    ["first matching closer", "<think>a<think>b</think>c</think>d", "cd"],
    ["leading unclosed opener", "  <think>still going", "  "],
    ["mid-text unclosed opener", "Answer <think>more", "Answer more"],
    ["stray closer", "a</think>b</thinking>c", "abc"],
    ["partial opener", "<t", ""],
    ["partial thinking opener", "  <thinkin", "  "],
    ["partial opener after a pair", "<think>a</think><thi", ""],
    ["CRLF", "<think>a\r\nb</think>\r\nAnswer", "\nAnswer"],
    ["escaped backticks", "\\`<think>x</think>\\`", "\\`\\`"],
    ["unmatched backtick", "a ` b <think>x</think>c", "a ` b c"],
    ["text after a fence", `${FENCE}\nx\n${FENCE}\na <think>y</think>b`, `${FENCE}\nx\n${FENCE}\na b`],
    [
      "fence right after a closer",
      `<think>x</think>${FENCE}js\n<think>keep</think>\n${FENCE}`,
      `${FENCE}js\n<think>keep</think>\n${FENCE}`,
    ],
  ])("strips: %s", (_name, input, expected) => {
    expect(stripThinking(input)).toBe(expected);
  });

  it.each([
    ["plain text", "a < b and c > d"],
    ["a lone bracket", "<"],
    ["a partial opener after text", "a <thi"],
    ["another tag name", "<thinker>x</thinker>"],
    ["a tag with attributes", '<think id="1">x'],
    ["a backtick fence", `${FENCE}html\n<think>x</think>\n${FENCE}`],
    ["a tilde fence", "~~~\n<think>x</think>\n~~~"],
    ["an unclosed fence", `${FENCE}\n<think>x</think>`],
    ["inline code", "use `<think>` and ``a ` <think>`` now"],
  ])("preserves %s", (_name, input) => {
    expect(stripThinking(input)).toBe(input);
  });

  it.each([
    ["unclosed openers", `x ${"<think>".repeat(20_000)}`, "x "],
    ["alternating openers", `x ${"<think><thinking>".repeat(20_000)}`, "x "],
    ["closed pairs", "<think>a</think>".repeat(20_000), ""],
    ["indented pairs", " <think></think>".repeat(20_000), " ".repeat(20_000)],
    ["unfinished closers", `x <think>${"</think ".repeat(20_000)}`, `x ${"</think ".repeat(20_000)}`],
    ["unmatched backticks", `<think></think>${"` `` ".repeat(20_000)}`, "` `` ".repeat(20_000)],
  ])("stays linear for %s", (_name, input, expected) => {
    const start = performance.now();
    const output = stripThinking(input);
    const elapsed = performance.now() - start;
    expect(output === expected).toBe(true);
    expect(elapsed).toBeLessThan(500);
  });
});

describe("Markdown stripThinking", () => {
  it("is off by default", () => {
    const { container } = render(() => <Markdown text="<think>plan</think>Answer" />);
    expect(container).toHaveTextContent("<think>plan</think>Answer");
  });

  it("hides reasoning while it streams", () => {
    const [text, setText] = createSignal("<thi");
    const { container } = render(() => <Markdown text={text()} stripThinking />);
    expect(container).toHaveTextContent(/^$/);
    setText("<think>plan");
    expect(container).toHaveTextContent(/^$/);
    setText("<think>plan</think>\n\n# Answer");
    expect(container.querySelector("h3")).toHaveTextContent("Answer");
    expect(container).not.toHaveTextContent("plan");
  });

  it("validates URLs after stripping", () => {
    const { container } = render(() => (
      <Markdown
        stripThinking
        text={"[x](java<think></think>script:alert(1)) ![y](java<think></think>script:alert(1))"}
      />
    ));
    expect(container.querySelector("a, img")).toBeNull();
    expect(container).toHaveTextContent("[x](javascript:alert(1))");
  });

  it("has no axe violations", async () => {
    const { container } = render(() => (
      <main>
        <Markdown text={"<think>plan</think># Title\n\nBody"} headingOffset={0} size="base" stripThinking />
      </main>
    ));
    expect(await axe(container)).toHaveNoViolations();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project ui tests/ui/markdown-ergonomics.test.tsx`
Expected: FAIL because `src/ui/chat/strip-thinking.ts` does not exist.

- [ ] **Step 3: Export fence helpers and create `src/ui/chat/strip-thinking.ts`**

In `src/ui/chat/markdown-blocks.ts`:
- Export `FENCE_RE` and `isClosingFence`.

Create `src/ui/chat/strip-thinking.ts`:

```ts
import { FENCE_RE, isClosingFence } from "./markdown-blocks.js";

const TAG_HINT_RE = /<\/?think(?:ing)?\b/i;
const TAG_RE = /<(\/?)(think(?:ing)?)\s*>/iy;
const THINK_CLOSER_RE = /<\/think\s*>/gi;
const THINKING_CLOSER_RE = /<\/thinking\s*>/gi;
const NON_SPACE_RE = /\S/;
const LONGEST_OPENER = "<thinking>";

/** Whether `tail` is an opening tag that is still being streamed, such as `<thi`. */
function isPartialOpener(tail: string): boolean {
  return (
    tail.length >= 2 &&
    tail.length < LONGEST_OPENER.length &&
    LONGEST_OPENER.startsWith(tail.toLowerCase())
  );
}

function lineEnd(src: string, from: number): number {
  const end = src.indexOf("\n", from);
  return end === -1 ? src.length : end;
}

function backtickRun(src: string, start: number): number {
  let end = start;
  while (src.charAt(end) === "`") end += 1;
  return end - start;
}

/** End of the fenced block whose marker starts at `start`, or -1 when no fence opens there. */
function fencedBlockEnd(src: string, start: number): number {
  let end = lineEnd(src, start);
  const fence = FENCE_RE.exec(src.slice(start, end));
  if (!fence) return -1;
  const marker = fence[1] ?? fence[3] ?? "```";
  while (end < src.length) {
    const next = end + 1;
    end = lineEnd(src, next);
    if (isClosingFence(src.slice(next, end), marker)) return end;
  }
  return src.length;
}

/** Finds same-line code span ends; indexing each line once keeps unmatched backticks linear. */
function createCodeSpanFinder(src: string): (start: number) => number {
  const lastRunByLength = new Map<number, number>();
  let indexedTo = 0;
  return (start) => {
    if (start >= indexedTo) {
      lastRunByLength.clear();
      indexedTo = lineEnd(src, start);
      for (let j = start; j < indexedTo; ) {
        const run = backtickRun(src, j);
        if (run > 0) lastRunByLength.set(run, j);
        j += Math.max(1, run);
      }
    }
    const length = backtickRun(src, start);
    const contentStart = start + length;
    if ((lastRunByLength.get(length) ?? -1) <= start) return contentStart;
    for (let j = contentStart; j < indexedTo; ) {
      const run = backtickRun(src, j);
      if (run === length) return j + run;
      j += Math.max(1, run);
    }
    return contentStart;
  };
}

/** Finds the end of the first matching closer; a failed search is remembered per tag name. */
function createCloserFinder(src: string): (name: string, from: number) => number {
  const missing = new Set<string>();
  return (name, from) => {
    if (missing.has(name)) return -1;
    const re = name === "thinking" ? THINKING_CLOSER_RE : THINK_CLOSER_RE;
    re.lastIndex = from;
    if (re.exec(src)) return re.lastIndex;
    missing.add(name);
    return -1;
  };
}

/**
 * Removes `<think>` and `<thinking>` reasoning from Markdown source in linear time.
 * Fenced code and same-line code spans stay verbatim. An unclosed opener hides the rest of the
 * text only when nothing visible precedes it.
 */
export function stripThinking(input: string): string {
  if (!TAG_HINT_RE.test(input) && !isPartialOpener(input.trimStart())) return input;

  const src = input.replace(/\r\n?/g, "\n");
  const codeSpanEnd = createCodeSpanFinder(src);
  const closerEnd = createCloserFinder(src);
  let out = "";
  let copied = 0;
  let i = 0;
  let visible = false;
  // Whether the current output line is blank so far: only then can a fence open.
  let lineBlank = true;

  const drop = (end: number): void => {
    out += src.slice(copied, i);
    copied = end;
    i = end;
  };

  while (i < src.length) {
    const ch = src.charAt(i);
    if (ch === "\n") {
      lineBlank = true;
      i += 1;
      continue;
    }
    if (lineBlank && (ch === "`" || ch === "~")) {
      const end = fencedBlockEnd(src, i);
      if (end !== -1) {
        visible = true;
        i = end;
        continue;
      }
    }
    if (ch === "<") {
      TAG_RE.lastIndex = i;
      const tag = TAG_RE.exec(src);
      if (tag) {
        const afterTag = i + tag[0].length;
        if (tag[1] === "/") {
          drop(afterTag);
          continue;
        }
        const end = closerEnd((tag[2] ?? "").toLowerCase(), afterTag);
        if (end === -1 && !visible) return out + src.slice(copied, i);
        drop(end === -1 ? afterTag : end);
        continue;
      }
      if (!visible && src.length - i < LONGEST_OPENER.length && isPartialOpener(src.slice(i))) {
        return out + src.slice(copied, i);
      }
    }
    if (NON_SPACE_RE.test(ch)) {
      visible = true;
      lineBlank = false;
    }
    const next = src.charAt(i + 1);
    if (ch === "`") {
      i = codeSpanEnd(i);
    } else if (ch === "\\" && (next === "`" || next === "\\")) {
      i += 2;
    } else {
      i += 1;
    }
  }
  return out + src.slice(copied);
}
```

- [ ] **Step 4: Update `src/ui/chat/markdown.tsx`**

- Import `stripThinking` from `"./strip-thinking.js"`.
- Add `size?: "sm" | "base"` and `stripThinking?: boolean` with TSDoc to `MarkdownProps`.
- Add `size: "sm" | "base"` to `RenderContext` and define static `HEADING_CLASSES` lookup table for `sm` and `base` across levels 1..6.
- Apply `HEADING_CLASSES[ctx.size][block.level - 1]` on heading `<Dynamic>`.
- Apply `ctx.size === "base" ? "text-sm" : "text-xs"` on `<table>`.
- Apply `props.size === "base" ? "space-y-3 break-words text-base" : "space-y-2 break-words text-sm"` on root `<div>` and run `stripThinking(props.text)` before `parseBlocks` when `props.stripThinking` is truthy.

- [ ] **Step 5: Verify and commit**

Run: `npx vitest run --project ui tests/ui/markdown-ergonomics.test.tsx tests/ui/markdown.test.tsx tests/ui/chat-core-edge.test.tsx tests/ui/chat-core-quality.test.tsx && npm run typecheck && npx eslint src/ui/chat tests/ui/markdown-ergonomics.test.tsx`
Expected: PASS, 0 errors.

```bash
git add src/ui/chat/markdown-blocks.ts src/ui/chat/strip-thinking.ts src/ui/chat/markdown.tsx tests/ui/markdown-ergonomics.test.tsx
git commit -m "feat(ui): add Markdown heading scale, size, and stripThinking"
```

---

### Task 4: Demo regression wiring and docs sync

**Files:**
- Modify: `tests/e2e/insights.e2e.ts`
- Modify: `demo/src/views/InsightsView.tsx`
- Modify: `skills/pelen-ui/SKILL.md`
- Regenerate: `src/skills/data.ts`

- [ ] **Step 1: Extend `tests/e2e/insights.e2e.ts` (red step)**

Add the AssetGrid rebuild/focus/section-collapse stability assertions before `await checkA11y("insights");` and append the 390px phone-width 44px touch target check:

```ts
  const poppyCard = gallery.getByRole("article").filter({
    has: page.getByRole("heading", { level: 3, name: "Poppy Meadow · Watercolor Path" }),
  });
  const actions = poppyCard.getByRole("button", { name: "Actions for Poppy Meadow · Watercolor Path" });
  const metadata = poppyCard.getByRole("button", { name: "Metadata", exact: true });
  await metadata.click();
  await poppyCard.evaluate((card) => void Object.assign(card, { mountProbe: true }));
  await actions.click();
  await page.getByRole("menuitem", { name: "Flag for review" }).click();
  await expect(poppyCard.getByText("Cold-press watercolor landscape · Flagged")).toBeVisible();
  await expect(poppyCard.getByText("Needs review")).toBeVisible();
  await expect(metadata).toHaveAttribute("aria-expanded", "true");
  await expect(actions).toBeFocused();
  expect(await poppyCard.evaluate((card) => "mountProbe" in card)).toBe(true);
  await actions.click();
  await page.getByRole("menuitem", { name: "Clear review flag" }).click();
  await expect(poppyCard.getByText("Approved")).toBeVisible();
```

```ts
test("keeps the video controls at 44px on a phone", async ({ page, open }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open("insights");
  const player = page.getByRole("group", { name: "Video player", exact: true });
  await player.scrollIntoViewIfNeeded();
  const frame = (await player.boundingBox())!;
  for (const name of ["Play video", "Unmute video", "Video settings", "Fullscreen"]) {
    const box = (await player.getByRole("button", { name }).boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
  }
});
```

- [ ] **Step 2: Update `demo/src/views/InsightsView.tsx` and sync `skills/pelen-ui/SKILL.md`**

In `demo/src/views/InsightsView.tsx`:
- Ensure `createMemo` is imported from `"solid-js"`.
- In `MediaGallery`, derive `galleryItems` via `createMemo` so flagging rebuilds cloned item and section objects while keeping unflagged items visually identical, and pass `items={galleryItems()}` to `<AssetGrid>`.

In `skills/pelen-ui/SKILL.md`:
- Update the `Markdown` bullet entry to document `size="sm" | "base"`, `stripThinking`, and authored `#` level heading scaling decoupled from `headingOffset`.
- Update the `VideoPlayer`, `MediaCard`, and `AssetGrid` entries to document `blob:` URLs, `maxHeight`, `autoplay`, `ref`, `onLoadedMetadata`, `onImageError`, `item.id` keying, and the live read-only item contract.
- Run `npm run skills:write` to regenerate `src/skills/data.ts`.

- [ ] **Step 3: Verify and commit**

Run: `npm run build && npm run docs:coverage && npm run docs:check && npx vitest run tests/site tests/skills && npm run verify:demo -- --surface insights`
Expected: PASS.

```bash
git add demo/src/views/InsightsView.tsx tests/e2e/insights.e2e.ts skills/pelen-ui/SKILL.md src/skills/data.ts
git commit -m "feat(demo,skills): verify AssetGrid rebuilds and sync UI docs"
```

**Wave 2 checkpoint:** Run `npx vitest run --project ui`, then T3 Stage 1 (spec) + Stage 2 (quality) `task-reviewer` on Wave 2, followed by Final T3 task review across the whole branch.
