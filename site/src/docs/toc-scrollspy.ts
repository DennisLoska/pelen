/** Default viewport top offset (px) at or above which a heading becomes active. */
export const DEFAULT_ACTIVATION_OFFSET = 96;

/** Default distance (px) from the top or bottom of the page that snaps to the first or last heading. */
export const DEFAULT_EDGE_THRESHOLD = 16;

const DEFAULT_PIN_DURATION_MS = 150;

const USER_SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);

export interface HeadingPosition {
  id: string;
  /** Distance from the top of the viewport (`element.getBoundingClientRect().top`). */
  top: number;
}

export interface ActiveHeadingContext {
  /** Measured headings in document order. */
  headings: readonly HeadingPosition[];
  /** Current vertical scroll offset (`window.scrollY`). */
  scrollY: number;
  /** Viewport height (`window.innerHeight`). */
  viewportHeight: number;
  /** Total document height (`document.documentElement.scrollHeight`). */
  documentHeight: number;
  /** Viewport top offset (px) at or above which a heading counts as active. @default 96 */
  activationOffset?: number;
  /** Tolerance (px) from the top of the page to highlight the first heading. @default 16 */
  topThreshold?: number;
  /** Tolerance (px) from the bottom of the page to highlight the last heading. @default 16 */
  bottomThreshold?: number;
}

/**
 * Pure scrollspy calculation: selects the active heading ID given heading viewport positions
 * and current scroll/viewport metrics.
 */
export function computeActiveHeadingId(context: ActiveHeadingContext): string | undefined {
  const { headings, scrollY, viewportHeight, documentHeight } = context;
  if (headings.length === 0) return undefined;
  if (headings.length === 1) return headings[0]?.id;

  const activationOffset = context.activationOffset ?? DEFAULT_ACTIVATION_OFFSET;
  const topThreshold = context.topThreshold ?? DEFAULT_EDGE_THRESHOLD;
  const bottomThreshold = context.bottomThreshold ?? DEFAULT_EDGE_THRESHOLD;

  const maxScroll = documentHeight > viewportHeight ? documentHeight - viewportHeight : 0;
  const effectiveTopThreshold = maxScroll > 0 ? Math.min(topThreshold, maxScroll / 2) : topThreshold;

  if (scrollY <= effectiveTopThreshold) {
    return headings[0]?.id;
  }

  if (maxScroll > 0) {
    const effectiveBottomThreshold = Math.min(bottomThreshold, maxScroll / 2);
    if (scrollY >= maxScroll - effectiveBottomThreshold) {
      return headings[headings.length - 1]?.id;
    }
  }

  let active = headings[0]?.id;
  for (const heading of headings) {
    if (heading.top <= activationOffset) {
      active = heading.id;
    }
  }
  return active;
}

/** Safely decodes a URL `#hash` fragment and returns it only when it matches one of `headingIds`. */
export function parseHashHeadingId(
  hash: string | undefined,
  headingIds: readonly string[],
): string | undefined {
  if (!hash || hash.length <= 1) return undefined;
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw) return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return undefined;
  }
  return headingIds.includes(decoded) ? decoded : undefined;
}

export interface ObserveActiveHeadingOptions {
  /** Heading IDs in document order. */
  headingIds: readonly string[];
  /** Invoked whenever the active heading ID changes (and once on initialization). */
  onActiveChange: (id: string | undefined) => void;
  /** Optional initial URL hash (defaults to `window.location.hash` in browsers). */
  initialHash?: string;
  activationOffset?: number;
  topThreshold?: number;
  bottomThreshold?: number;
  /** Milliseconds to hold an explicit click/hash target across the browser's anchor jump. @default 150 */
  pinDurationMs?: number;
}

export interface ActiveHeadingObserver {
  /** Immediately activates `id` (if valid) and holds it briefly across the browser's anchor jump. */
  selectHeading: (id: string) => void;
  /** Syncs active state to a URL hash change (e.g. router navigation or `hashchange`). */
  syncHash: (hash: string | undefined) => void;
  /** Recomputes the active heading immediately from current DOM positions. */
  update: () => void;
  /** Disconnects observers, removes all listeners, and cancels pending frames/timers. */
  dispose: () => void;
}

/**
 * SSR-safe DOM scrollspy controller combining `IntersectionObserver` with a rAF-coalesced
 * passive `scroll`/`resize` listener and `hashchange` handling.
 */
export function observeActiveHeading(options: ObserveActiveHeadingOptions): ActiveHeadingObserver {
  const { headingIds, onActiveChange } = options;
  const pinDurationMs = options.pinDurationMs ?? DEFAULT_PIN_DURATION_MS;

  let disposed = false;
  let hasEmitted = false;
  let lastEmitted: string | undefined;

  const emit = (next: string | undefined): void => {
    if (disposed) return;
    if (hasEmitted && next === lastEmitted) return;
    hasEmitted = true;
    lastEmitted = next;
    onActiveChange(next);
  };

  if (typeof window === "undefined" || typeof document === "undefined") {
    const initial = parseHashHeadingId(options.initialHash, headingIds) ?? headingIds[0];
    emit(initial);
    return {
      selectHeading: (id: string) => {
        if (!disposed && headingIds.includes(id)) emit(id);
      },
      syncHash: (hash: string | undefined) => {
        if (disposed) return;
        emit(parseHashHeadingId(hash, headingIds) ?? headingIds[0]);
      },
      update: () => {},
      dispose: () => {
        disposed = true;
      },
    };
  }

  if (headingIds.length === 0) {
    emit(undefined);
    return {
      selectHeading: () => {},
      syncHash: () => {},
      update: () => {},
      dispose: () => {
        disposed = true;
      },
    };
  }

  let rafId: number | undefined;
  let pinTimerId: ReturnType<typeof setTimeout> | undefined;
  let pinned = false;

  const cancelPendingFrame = (): void => {
    if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId);
    }
    rafId = undefined;
  };

  const clearPin = (): void => {
    pinned = false;
    if (pinTimerId !== undefined) {
      clearTimeout(pinTimerId);
      pinTimerId = undefined;
    }
  };

  const pinTemporarily = (): void => {
    clearPin();
    pinned = true;
    pinTimerId = setTimeout(() => {
      pinned = false;
      pinTimerId = undefined;
    }, pinDurationMs);
  };

  const measureAndEmit = (): void => {
    if (disposed) return;
    const positions: HeadingPosition[] = [];
    for (const id of headingIds) {
      const el = document.getElementById(id);
      if (el) {
        positions.push({ id, top: el.getBoundingClientRect().top });
      }
    }
    if (positions.length === 0) {
      emit(headingIds[0]);
      return;
    }
    const next = computeActiveHeadingId({
      headings: positions,
      scrollY: window.scrollY,
      viewportHeight: window.innerHeight,
      documentHeight: document.documentElement.scrollHeight,
      activationOffset: options.activationOffset,
      topThreshold: options.topThreshold,
      bottomThreshold: options.bottomThreshold,
    });
    emit(next);
  };

  const scheduleUpdate = (): void => {
    if (disposed || pinned) return;
    if (rafId !== undefined) return;
    if (typeof requestAnimationFrame === "function") {
      rafId = requestAnimationFrame(() => {
        rafId = undefined;
        if (!disposed && !pinned) {
          measureAndEmit();
        }
      });
    } else {
      measureAndEmit();
    }
  };

  const selectHeading = (id: string): void => {
    if (disposed || !headingIds.includes(id)) return;
    cancelPendingFrame();
    emit(id);
    pinTemporarily();
  };

  const syncHash = (hash: string | undefined): void => {
    if (disposed) return;
    const matched = parseHashHeadingId(hash, headingIds);
    if (matched) {
      selectHeading(matched);
      return;
    }
    clearPin();
    cancelPendingFrame();
    measureAndEmit();
  };

  const onHashChange = (): void => {
    syncHash(window.location.hash);
  };

  const onUserScrollKey = (event: KeyboardEvent): void => {
    if (USER_SCROLL_KEYS.has(event.key)) {
      clearPin();
    }
  };

  const initialHash = options.initialHash ?? window.location.hash;
  const initialHashMatch = parseHashHeadingId(initialHash, headingIds);
  if (initialHashMatch) {
    selectHeading(initialHashMatch);
  } else {
    measureAndEmit();
  }

  let observer: IntersectionObserver | undefined;
  if (typeof IntersectionObserver === "function") {
    observer = new IntersectionObserver(
      () => {
        scheduleUpdate();
      },
      {
        rootMargin: "0px 0px -65% 0px",
        threshold: [0, 1],
      },
    );
    for (const id of headingIds) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }
  }

  window.addEventListener("scroll", scheduleUpdate, { passive: true });
  window.addEventListener("resize", scheduleUpdate, { passive: true });
  window.addEventListener("hashchange", onHashChange);
  window.addEventListener("wheel", clearPin, { passive: true });
  window.addEventListener("touchmove", clearPin, { passive: true });
  window.addEventListener("keydown", onUserScrollKey, { passive: true });

  return {
    selectHeading,
    syncHash,
    update: measureAndEmit,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      clearPin();
      cancelPendingFrame();
      observer?.disconnect();
      observer = undefined;
      window.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
      window.removeEventListener("hashchange", onHashChange);
      window.removeEventListener("wheel", clearPin);
      window.removeEventListener("touchmove", clearPin);
      window.removeEventListener("keydown", onUserScrollKey);
    },
  };
}
