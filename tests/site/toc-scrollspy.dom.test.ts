import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observeActiveHeading } from "../../site/src/docs/toc-scrollspy.js";

interface MockIntersectionObserverRecord {
  callback: IntersectionObserverCallback;
  observed: Element[];
  disconnect: ReturnType<typeof vi.fn<() => void>>;
}

function setViewportMetrics(metrics: { scrollY: number; innerHeight: number; scrollHeight: number }): void {
  Object.defineProperty(window, "scrollY", { value: metrics.scrollY, configurable: true, writable: true });
  Object.defineProperty(window, "innerHeight", { value: metrics.innerHeight, configurable: true, writable: true });
  Object.defineProperty(document.documentElement, "scrollHeight", {
    value: metrics.scrollHeight,
    configurable: true,
    writable: true,
  });
}

function createHeadings(positions: Record<string, number>): Map<string, HTMLElement> {
  document.body.innerHTML = "";
  const map = new Map<string, HTMLElement>();
  for (const [id, top] of Object.entries(positions)) {
    const el = document.createElement("h2");
    el.id = id;
    el.textContent = id;
    el.getBoundingClientRect = () =>
      ({
        top,
        bottom: top + 32,
        left: 0,
        right: 600,
        width: 600,
        height: 32,
        x: 0,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    document.body.append(el);
    map.set(id, el);
  }
  return map;
}

function setHeadingTops(map: Map<string, HTMLElement>, positions: Record<string, number>): void {
  for (const [id, top] of Object.entries(positions)) {
    const el = map.get(id);
    if (!el) continue;
    el.getBoundingClientRect = () =>
      ({
        top,
        bottom: top + 32,
        left: 0,
        right: 600,
        width: 600,
        height: 32,
        x: 0,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
  }
}

describe("observeActiveHeading (DOM lifecycle)", () => {
  const originalIO = globalThis.IntersectionObserver;
  let ioRecords: MockIntersectionObserverRecord[];

  beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState(null, "", "/docs/test");
    ioRecords = [];
    class MockIntersectionObserver implements IntersectionObserver {
      readonly root = null;
      readonly rootMargin = "";
      readonly scrollMargin = "";
      readonly thresholds = [0];
      private record: MockIntersectionObserverRecord;
      constructor(callback: IntersectionObserverCallback) {
        this.record = { callback, observed: [], disconnect: vi.fn<() => void>() };
        ioRecords.push(this.record);
      }
      observe(target: Element): void {
        this.record.observed.push(target);
      }
      unobserve(): void {}
      disconnect(): void {
        this.record.disconnect();
      }
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }
    globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver;
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.IntersectionObserver = originalIO;
    document.body.innerHTML = "";
    window.history.replaceState(null, "", "/");
  });

  it("tracks active heading across top, middle, and bottom scroll positions", () => {
    const headings = createHeadings({ overview: 160, setup: 680, usage: 1250, faq: 1920 });
    setViewportMetrics({ scrollY: 0, innerHeight: 800, scrollHeight: 2200 });

    const seen: Array<string | undefined> = [];
    const controller = observeActiveHeading({
      headingIds: ["overview", "setup", "usage", "faq"],
      onActiveChange: (id) => seen.push(id),
    });

    expect(seen.at(-1)).toBe("overview");
    expect(ioRecords).toHaveLength(1);
    expect(ioRecords[0]!.observed).toHaveLength(4);

    // Scroll to middle section
    setViewportMetrics({ scrollY: 640, innerHeight: 800, scrollHeight: 2200 });
    setHeadingTops(headings, { overview: -480, setup: 40, usage: 610, faq: 1280 });
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(20);
    expect(seen.at(-1)).toBe("setup");

    // Scroll to bottom where last heading is short and still below activation offset
    setViewportMetrics({ scrollY: 1400, innerHeight: 800, scrollHeight: 2200 });
    setHeadingTops(headings, { overview: -1240, setup: -720, usage: -150, faq: 520 });
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(20);
    expect(seen.at(-1)).toBe("faq");

    // Scroll back near top
    setViewportMetrics({ scrollY: 4, innerHeight: 800, scrollHeight: 2200 });
    setHeadingTops(headings, { overview: 156, setup: 676, usage: 1246, faq: 1916 });
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(20);
    expect(seen.at(-1)).toBe("overview");

    controller.dispose();
  });

  it("activates URL hash target immediately on load and on hashchange", () => {
    const headings = createHeadings({ overview: 160, setup: 680, usage: 1250, faq: 1920 });
    setViewportMetrics({ scrollY: 0, innerHeight: 800, scrollHeight: 2200 });
    window.history.replaceState(null, "", "/docs/test#usage");

    let active: string | undefined;
    const controller = observeActiveHeading({
      headingIds: ["overview", "setup", "usage", "faq"],
      onActiveChange: (id) => {
        active = id;
      },
    });
    expect(active).toBe("usage");

    // Browser hashchange to another heading
    window.history.replaceState(null, "", "/docs/test#faq");
    window.dispatchEvent(new Event("hashchange"));
    expect(active).toBe("faq");

    // Clearing hash falls back to scroll position
    setViewportMetrics({ scrollY: 640, innerHeight: 800, scrollHeight: 2200 });
    setHeadingTops(headings, { overview: -480, setup: 40, usage: 610, faq: 1280 });
    window.history.replaceState(null, "", "/docs/test");
    window.dispatchEvent(new Event("hashchange"));
    expect(active).toBe("setup");

    controller.dispose();
  });

  it("immediately reflects TOC click and resists immediate bottom-jump override until settled or user scrolls", () => {
    const headings = createHeadings({ overview: 160, setup: 680, usage: 1250, faq: 1920 });
    setViewportMetrics({ scrollY: 0, innerHeight: 800, scrollHeight: 2200 });

    let active: string | undefined;
    const controller = observeActiveHeading({
      headingIds: ["overview", "setup", "usage", "faq"],
      onActiveChange: (id) => {
        active = id;
      },
    });
    expect(active).toBe("overview");

    // Click near-bottom heading #usage, browser jumps to max scroll
    controller.selectHeading("usage");
    expect(active).toBe("usage");

    setViewportMetrics({ scrollY: 1400, innerHeight: 800, scrollHeight: 2200 });
    setHeadingTops(headings, { overview: -1240, setup: -720, usage: 220, faq: 520 });
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(20);
    // Still pinned to clicked heading during anchor jump settle window
    expect(active).toBe("usage");

    // Once settled and user scrolls further, scrollspy resumes normally
    vi.advanceTimersByTime(200);
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(20);
    expect(active).toBe("faq");

    // Immediate user wheel interaction also unlocks early
    controller.selectHeading("setup");
    expect(active).toBe("setup");
    window.dispatchEvent(new Event("wheel"));
    setViewportMetrics({ scrollY: 1400, innerHeight: 800, scrollHeight: 2200 });
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(20);
    expect(active).toBe("faq");

    controller.dispose();
  });

  it("reacts to IntersectionObserver notifications and works without IntersectionObserver", () => {
    const headings = createHeadings({ overview: 160, setup: 680, usage: 1250 });
    setViewportMetrics({ scrollY: 640, innerHeight: 800, scrollHeight: 2200 });
    setHeadingTops(headings, { overview: -480, setup: 40, usage: 610 });

    let active: string | undefined;
    const controller = observeActiveHeading({
      headingIds: ["overview", "setup", "usage"],
      onActiveChange: (id) => {
        active = id;
      },
    });
    expect(active).toBe("setup");

    // Simulate layout shift detected by IntersectionObserver without a scroll event
    setHeadingTops(headings, { overview: -1000, setup: -300, usage: 50 });
    ioRecords[0]!.callback([], {} as IntersectionObserver);
    vi.advanceTimersByTime(20);
    expect(active).toBe("usage");
    controller.dispose();

    // Also works cleanly when IntersectionObserver is unavailable
    // @ts-expect-error simulating environment without IntersectionObserver
    globalThis.IntersectionObserver = undefined;
    let fallbackActive: string | undefined;
    const fallbackController = observeActiveHeading({
      headingIds: ["overview", "setup", "usage"],
      onActiveChange: (id) => {
        fallbackActive = id;
      },
    });
    expect(fallbackActive).toBe("usage");
    fallbackController.dispose();
  });

  it("cleans up observers, listeners, and pending frames on dispose and route change", () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    const pageOneHeadings = createHeadings({ a1: 120, a2: 600, a3: 1100 });
    setViewportMetrics({ scrollY: 0, innerHeight: 800, scrollHeight: 2000 });

    const onChange = vi.fn();
    const first = observeActiveHeading({
      headingIds: ["a1", "a2", "a3"],
      onActiveChange: onChange,
    });
    expect(onChange).toHaveBeenLastCalledWith("a1");

    // Queue a scroll update and dispose before rAF fires
    setViewportMetrics({ scrollY: 560, innerHeight: 800, scrollHeight: 2000 });
    setHeadingTops(pageOneHeadings, { a1: -440, a2: 40, a3: 540 });
    window.dispatchEvent(new Event("scroll"));
    first.dispose();

    expect(ioRecords[0]!.disconnect).toHaveBeenCalledTimes(1);
    const addedTypes = addSpy.mock.calls.map(([type]) => type).sort();
    const removedTypes = removeSpy.mock.calls.map(([type]) => type).sort();
    expect(removedTypes).toEqual(addedTypes);

    // Pending rAF was cancelled and subsequent scrolls do not trigger old callback
    onChange.mockClear();
    vi.advanceTimersByTime(50);
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(50);
    expect(onChange).not.toHaveBeenCalled();

    // Re-mounting for a new route initializes cleanly for new headings
    createHeadings({ b1: 100, b2: 500, b3: 900 });
    setViewportMetrics({ scrollY: 0, innerHeight: 800, scrollHeight: 1800 });
    const onChangePageTwo = vi.fn();
    const second = observeActiveHeading({
      headingIds: ["b1", "b2", "b3"],
      onActiveChange: onChangePageTwo,
    });
    expect(onChangePageTwo).toHaveBeenCalledWith("b1");
    second.dispose();

    addSpy.mockRestore();
    removeSpy.mockRestore();
  });
});
