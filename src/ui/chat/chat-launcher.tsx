import { createEffect, createMemo, createSignal, on, onCleanup, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconMessage } from "../icons.js";
import { isPropOmitted, useIsDesktop } from "../shell/nav-utils.js";
import { useChatSettings } from "./chat-settings.js";

/** Viewport-relative top-left coordinates in pixels for {@link ChatLauncher}. */
export interface ChatLauncherPosition {
  /** Horizontal offset from the viewport's left edge in pixels. */
  x: number;
  /** Vertical offset from the viewport's top edge in pixels. */
  y: number;
}

/** Props for {@link ChatLauncher}. */
export interface ChatLauncherProps {
  /** Whether the chat surface it opens is currently open; the launcher hides while open. */
  open: boolean;
  /** Called when the launcher is pressed. */
  onOpen: () => void;
  /** Hides the launcher regardless of `open` (for example on the full-page chat route). */
  hidden?: boolean;
  /** Accessible name of the button. @default "Open assistant" */
  label?: string;
  /**
   * Extra vertical offset added above the default bottom margin and `--pelen-bottom-nav-inset`
   * (for custom fixed or sticky footers). Numbers are treated as pixels; strings accept any CSS length.
   */
  bottomOffset?: string | number;
  /**
   * Enables pointer dragging (mouse and touch) to reposition the launcher anywhere within safe
   * viewport margins. Set to `false` to lock the launcher in place.
   * @default true
   */
  draggable?: boolean;
  /**
   * Controlled viewport-relative position (top-left coordinates in pixels). Passing this prop
   * puts the launcher in controlled mode; `undefined` renders at the default bottom-right anchor.
   */
  position?: ChatLauncherPosition;
  /** Initial uncontrolled viewport-relative position when nothing is saved under `storageKey`. */
  defaultPosition?: ChatLauncherPosition;
  /** Called with the clamped viewport-relative position whenever the launcher is dragged. */
  onPositionChange?: (position: ChatLauncherPosition) => void;
  /**
   * Optional `localStorage` key used to persist the dragged position across sessions in
   * uncontrolled mode. When omitted, dragged positions remain in memory for the current session only.
   */
  storageKey?: string;
  /** Additional classes merged onto the button. */
  class?: string;
}

interface LauncherBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const LAUNCHER_INSET_PROP = "--pelen-launcher-inset";
const BOTTOM_NAV_INSET_PROP = "--pelen-bottom-nav-inset";
const CHAT_INSET_PROP = "--pelen-chat-inset";
const LAUNCHER_INSET_VALUE = "4rem";

const EDGE_MARGIN_PX = 16;
const DEFAULT_LAUNCHER_SIZE_PX = 48;
const DEFAULT_VIEWPORT_WIDTH = 1280;
const DEFAULT_VIEWPORT_HEIGHT = 720;
const DEFAULT_ROOT_FONT_SIZE = 16;
const DRAG_THRESHOLD_PX = 6;
const DEFAULT_CORNER_PROXIMITY_PX = 64;
const SUPPRESS_CLICK_TIMEOUT_MS = 50;

const activeLauncherInsets = new Map<symbol, string>();

const ZERO_UNITLESS_RE = /^[+-]?(?:0(?:\.0+)?|\.0+)$/;
const PX_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))px$/i;
const REM_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))rem$/i;
const VW_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))d?vw$/i;
const VH_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))d?vh$/i;
const PCT_RE = /^([+-]?(?:\d+\.?\d*|\.\d+))%$/;

function normalizeBottomOffset(value: string | number | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value === 0) return undefined;
    return `${value}px`;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || ZERO_UNITLESS_RE.test(trimmed)) return undefined;
  return trimmed;
}

function syncLauncherInset(): void {
  if (typeof document === "undefined") {
    return;
  }
  let latest: string | undefined;
  for (const value of activeLauncherInsets.values()) {
    latest = value;
  }
  if (latest !== undefined) {
    document.documentElement.style.setProperty(LAUNCHER_INSET_PROP, latest);
  } else {
    document.documentElement.style.removeProperty(LAUNCHER_INSET_PROP);
  }
}

function storage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function isValidPosition(value: unknown): value is ChatLauncherPosition {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.x === "number" &&
    Number.isFinite(candidate.x) &&
    typeof candidate.y === "number" &&
    Number.isFinite(candidate.y)
  );
}

function safeReadPosition(key: string | undefined): ChatLauncherPosition | null {
  if (!key) {
    return null;
  }
  try {
    const raw = storage()?.getItem(key);
    if (raw == null || raw.trim() === "") {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    return isValidPosition(parsed) ? { x: parsed.x, y: parsed.y } : null;
  } catch {
    return null;
  }
}

function safeWritePosition(key: string | undefined, position: ChatLauncherPosition): void {
  if (!key) {
    return;
  }
  try {
    storage()?.setItem(key, JSON.stringify({ x: position.x, y: position.y }));
  } catch {
    // Storage may be full, disabled, or blocked; the position simply is not persisted.
  }
}

function viewportNow(): { width: number; height: number } {
  if (typeof window === "undefined") {
    return { width: DEFAULT_VIEWPORT_WIDTH, height: DEFAULT_VIEWPORT_HEIGHT };
  }
  const innerW =
    Number.isFinite(window.innerWidth) && window.innerWidth > 0
      ? window.innerWidth
      : DEFAULT_VIEWPORT_WIDTH;
  const innerH =
    Number.isFinite(window.innerHeight) && window.innerHeight > 0
      ? window.innerHeight
      : DEFAULT_VIEWPORT_HEIGHT;
  if (typeof document !== "undefined" && document.compatMode === "CSS1Compat") {
    const clientW = document.documentElement.clientWidth;
    const clientH = document.documentElement.clientHeight;
    return {
      width: Number.isFinite(clientW) && clientW > 0 ? Math.min(clientW, innerW) : innerW,
      height: Number.isFinite(clientH) && clientH > 0 ? Math.min(clientH, innerH) : innerH,
    };
  }
  return { width: innerW, height: innerH };
}

function rootFontSizePx(): number {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return DEFAULT_ROOT_FONT_SIZE;
  }
  const parsed = Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_ROOT_FONT_SIZE;
}

function readRootProperty(name: string): string {
  if (typeof document === "undefined") {
    return "";
  }
  const inline = document.documentElement.style.getPropertyValue(name).trim();
  if (inline.length > 0) {
    return inline;
  }
  if (typeof window === "undefined") {
    return "";
  }
  return window.getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function splitTopLevelCalc(expr: string): Array<{ sign: 1 | -1; term: string }> {
  const parts: Array<{ sign: 1 | -1; term: string }> = [];
  let depth = 0;
  let sign: 1 | -1 = 1;
  let start = 0;
  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i];
    if (ch === "(") {
      depth += 1;
    } else if (ch === ")") {
      depth = Math.max(0, depth - 1);
    } else if (
      depth === 0 &&
      (ch === "+" || ch === "-") &&
      i > 0 &&
      i < expr.length - 1 &&
      /\s/.test(expr[i - 1]!) &&
      /\s/.test(expr[i + 1]!)
    ) {
      parts.push({ sign, term: expr.slice(start, i).trim() });
      sign = ch === "-" ? -1 : 1;
      start = i + 1;
    }
  }
  parts.push({ sign, term: expr.slice(start).trim() });
  return parts;
}

function parseFallbackCssLengthPx(
  raw: string,
  axis: "x" | "y",
  viewportWidth: number,
  viewportHeight: number,
  rootFontSize: number,
): number {
  const value = raw.trim();
  if (value.length === 0 || ZERO_UNITLESS_RE.test(value)) {
    return 0;
  }
  const pxMatch = PX_RE.exec(value);
  if (pxMatch) {
    return Number(pxMatch[1]);
  }
  const remMatch = REM_RE.exec(value);
  if (remMatch) {
    return Number(remMatch[1]) * rootFontSize;
  }
  const vwMatch = VW_RE.exec(value);
  if (vwMatch) {
    return (Number(vwMatch[1]) / 100) * viewportWidth;
  }
  const vhMatch = VH_RE.exec(value);
  if (vhMatch) {
    return (Number(vhMatch[1]) / 100) * viewportHeight;
  }
  const pctMatch = PCT_RE.exec(value);
  if (pctMatch) {
    return (Number(pctMatch[1]) / 100) * (axis === "x" ? viewportWidth : viewportHeight);
  }
  if (/^env\(/i.test(value) && value.endsWith(")")) {
    const inner = value.slice(4, -1);
    const commaIndex = inner.indexOf(",");
    if (commaIndex === -1) {
      return 0;
    }
    return parseFallbackCssLengthPx(
      inner.slice(commaIndex + 1),
      axis,
      viewportWidth,
      viewportHeight,
      rootFontSize,
    );
  }
  if (/^calc\(/i.test(value) && value.endsWith(")")) {
    const inner = value.slice(5, -1);
    let total = 0;
    for (const part of splitTopLevelCalc(inner)) {
      total +=
        part.sign *
        parseFallbackCssLengthPx(part.term, axis, viewportWidth, viewportHeight, rootFontSize);
    }
    return total;
  }
  if (value.startsWith("(") && value.endsWith(")")) {
    return parseFallbackCssLengthPx(
      value.slice(1, -1),
      axis,
      viewportWidth,
      viewportHeight,
      rootFontSize,
    );
  }
  return 0;
}

function resolveCssLengthPx(
  raw: string | undefined,
  axis: "x" | "y",
  viewportWidth: number,
  viewportHeight: number,
): number {
  if (!raw) {
    return 0;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || ZERO_UNITLESS_RE.test(trimmed)) {
    return 0;
  }
  const pxMatch = PX_RE.exec(trimmed);
  if (pxMatch) {
    const px = Number(pxMatch[1]);
    return Number.isFinite(px) ? Math.max(0, px) : 0;
  }
  const rootFontSize = rootFontSizePx();
  const remMatch = REM_RE.exec(trimmed);
  if (remMatch) {
    const px = Number(remMatch[1]) * rootFontSize;
    return Number.isFinite(px) ? Math.max(0, px) : 0;
  }
  if (typeof document !== "undefined" && typeof window !== "undefined" && document.body) {
    const probe = document.createElement("div");
    probe.style.position = "fixed";
    probe.style.visibility = "hidden";
    probe.style.pointerEvents = "none";
    probe.style.boxSizing = "content-box";
    probe.style.top = "0";
    probe.style.left = "0";
    if (axis === "x") {
      probe.style.width = trimmed;
      probe.style.height = "0";
    } else {
      probe.style.width = "0";
      probe.style.height = trimmed;
    }
    document.body.appendChild(probe);
    const computedStyle = window.getComputedStyle(probe);
    const computed = axis === "x" ? computedStyle.width : computedStyle.height;
    probe.remove();
    const computedPx = PX_RE.exec(computed.trim());
    if (computedPx) {
      const px = Number(computedPx[1]);
      if (Number.isFinite(px)) {
        return Math.max(0, px);
      }
    }
  }
  const fallback = parseFallbackCssLengthPx(
    trimmed,
    axis,
    viewportWidth,
    viewportHeight,
    rootFontSize,
  );
  return Number.isFinite(fallback) ? Math.max(0, fallback) : 0;
}

function resolveLauncherBounds(
  viewportWidth: number,
  viewportHeight: number,
  buttonWidth: number,
  buttonHeight: number,
  rightInset: number,
  bottomInset: number,
): LauncherBounds {
  const safeMinX = Math.min(EDGE_MARGIN_PX, Math.max(0, viewportWidth - buttonWidth));
  const safeMaxX = Math.max(safeMinX, viewportWidth - buttonWidth - EDGE_MARGIN_PX - rightInset);
  const safeMinY = Math.min(EDGE_MARGIN_PX, Math.max(0, viewportHeight - buttonHeight));
  const safeMaxY = Math.max(safeMinY, viewportHeight - buttonHeight - EDGE_MARGIN_PX - bottomInset);
  return { minX: safeMinX, maxX: safeMaxX, minY: safeMinY, maxY: safeMaxY };
}

function clampLauncherPosition(
  position: ChatLauncherPosition,
  bounds: LauncherBounds,
): ChatLauncherPosition {
  const x = Number.isNaN(position.x)
    ? bounds.maxX
    : Math.min(Math.max(Math.round(position.x), bounds.minX), bounds.maxX);
  const y = Number.isNaN(position.y)
    ? bounds.maxY
    : Math.min(Math.max(Math.round(position.y), bounds.minY), bounds.maxY);
  return { x, y };
}

/**
 * Floating round button in the bottom-right corner that opens the chat and can be dragged
 * to any preferred position within the viewport.
 * It hides while the chat is open and takes focus back when the chat closes.
 *
 * @remarks
 * Composes `--pelen-bottom-nav-inset` (published by {@link MobileBottomNav}) and optional
 * `bottomOffset` so it clears sticky mobile footers automatically. On desktop (`>= 48rem`),
 * also clears `--pelen-chat-inset` published by a push-mode {@link ChatSidebar}. Dragging uses
 * Pointer Events (mouse and touch) with a `6px` movement threshold so normal clicks and taps
 * still invoke `onOpen`, while dragged positions clamp cleanly to safe viewport margins and
 * re-clamp on window resize. While visible near its default bottom-right anchor (unmoved or
 * within `64px` of the bottom-right clamp bounds), it sets `--pelen-launcher-inset` on the
 * document root so {@link Toaster} and page content stay clear; dragging it elsewhere clears
 * `--pelen-launcher-inset` until it returns to that corner.
 * @example
 * ```tsx
 * import { ChatLauncher } from "@pelen/kit/ui";
 * import { createSignal } from "solid-js";
 *
 * const [open, setOpen] = createSignal(false);
 * const view = <ChatLauncher open={open()} onOpen={() => setOpen(true)} storageKey="app-chat-launcher" />;
 * ```
 */
export function ChatLauncher(props: ChatLauncherProps): JSX.Element {
  const ui = usePelenUi();
  const isDesktop = useIsDesktop();
  const chatSettings = useChatSettings();
  let disposed = false;
  let buttonEl: HTMLButtonElement | undefined;
  let stopDrag: (() => void) | undefined;
  let suppressNextClick = false;
  let suppressClickTimer: ReturnType<typeof setTimeout> | undefined;

  const isHidden = (): boolean =>
    Boolean(props.hidden) || (chatSettings !== undefined && !chatSettings.showFloatingButton());
  const isVisible = (): boolean => !props.open && !isHidden();
  const isDraggable = (): boolean => props.draggable !== false;
  const isControlled = (): boolean => !isPropOmitted(props, "position");
  const resolvedOffset = createMemo(() => normalizeBottomOffset(props.bottomOffset));
  const launcherInsetValue = createMemo(() => {
    const offset = resolvedOffset();
    return offset ? `calc(${LAUNCHER_INSET_VALUE} + ${offset})` : LAUNCHER_INSET_VALUE;
  });

  const [viewport, setViewport] = createSignal(viewportNow());
  const [buttonSize, setButtonSize] = createSignal({
    width: DEFAULT_LAUNCHER_SIZE_PX,
    height: DEFAULT_LAUNCHER_SIZE_PX,
  });
  const [insetsVersion, setInsetsVersion] = createSignal(0);
  const [isDragging, setIsDragging] = createSignal(false);
  const [uncontrolledPosition, setUncontrolledPosition] = createSignal<ChatLauncherPosition | null>(
    isControlled()
      ? null
      : (safeReadPosition(props.storageKey) ??
          (props.defaultPosition ? { ...props.defaultPosition } : null)),
  );

  const clearSuppressClick = (): void => {
    suppressNextClick = false;
    if (suppressClickTimer !== undefined) {
      clearTimeout(suppressClickTimer);
      suppressClickTimer = undefined;
    }
  };

  const scheduleSuppressClickReset = (): void => {
    suppressNextClick = true;
    if (suppressClickTimer !== undefined) {
      clearTimeout(suppressClickTimer);
    }
    suppressClickTimer = setTimeout(() => {
      suppressNextClick = false;
      suppressClickTimer = undefined;
    }, SUPPRESS_CLICK_TIMEOUT_MS);
  };

  const bounds = createMemo((): LauncherBounds => {
    // Re-evaluate when root inset CSS custom properties change.
    insetsVersion();
    const { width: viewportWidth, height: viewportHeight } = viewport();
    const { width: btnWidth, height: btnHeight } = buttonSize();
    const bottomNavPx = resolveCssLengthPx(
      readRootProperty(BOTTOM_NAV_INSET_PROP),
      "y",
      viewportWidth,
      viewportHeight,
    );
    const offsetPx = resolveCssLengthPx(resolvedOffset(), "y", viewportWidth, viewportHeight);
    const chatInsetPx = isDesktop()
      ? resolveCssLengthPx(readRootProperty(CHAT_INSET_PROP), "x", viewportWidth, viewportHeight)
      : 0;
    return resolveLauncherBounds(
      viewportWidth,
      viewportHeight,
      btnWidth,
      btnHeight,
      chatInsetPx,
      bottomNavPx + offsetPx,
    );
  });

  const rawPosition = createMemo((): ChatLauncherPosition | null => {
    if (isControlled()) {
      return props.position !== undefined ? { x: props.position.x, y: props.position.y } : null;
    }
    return uncontrolledPosition();
  });

  const clampedPosition = createMemo((): ChatLauncherPosition | null => {
    const pos = rawPosition();
    if (!pos) {
      return null;
    }
    return clampLauncherPosition(pos, bounds());
  });

  const shouldPublishInset = createMemo((): boolean => {
    if (!isVisible()) {
      return false;
    }
    const pos = clampedPosition();
    if (!pos) {
      return true;
    }
    const currentBounds = bounds();
    return (
      Math.abs(pos.x - currentBounds.maxX) <= DEFAULT_CORNER_PROXIMITY_PX &&
      Math.abs(pos.y - currentBounds.maxY) <= DEFAULT_CORNER_PROXIMITY_PX
    );
  });

  createEffect(() => {
    if (!shouldPublishInset() || typeof document === "undefined") {
      return;
    }
    const token = Symbol("pelen-chat-launcher");
    activeLauncherInsets.set(token, launcherInsetValue());
    syncLauncherInset();
    onCleanup(() => {
      activeLauncherInsets.delete(token);
      syncLauncherInset();
    });
  });

  createEffect(
    on(
      () => props.storageKey,
      (key) => {
        stopDrag?.();
        if (!isControlled()) {
          setUncontrolledPosition(
            safeReadPosition(key) ?? (props.defaultPosition ? { ...props.defaultPosition } : null),
          );
        }
      },
      { defer: true },
    ),
  );

  createEffect(() => {
    if (!isVisible() || !isDraggable()) {
      stopDrag?.();
    }
  });

  if (typeof window !== "undefined") {
    const onResize = (): void => {
      setViewport(viewportNow());
    };
    window.addEventListener("resize", onResize);
    onCleanup(() => {
      window.removeEventListener("resize", onResize);
    });
  }

  if (typeof document !== "undefined" && typeof MutationObserver !== "undefined") {
    let prevBottomNav = readRootProperty(BOTTOM_NAV_INSET_PROP);
    let prevChatInset = readRootProperty(CHAT_INSET_PROP);
    const observer = new MutationObserver(() => {
      const nextBottomNav = readRootProperty(BOTTOM_NAV_INSET_PROP);
      const nextChatInset = readRootProperty(CHAT_INSET_PROP);
      if (nextBottomNav !== prevBottomNav || nextChatInset !== prevChatInset) {
        prevBottomNav = nextBottomNav;
        prevChatInset = nextChatInset;
        setInsetsVersion((v) => v + 1);
      }
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    onCleanup(() => observer.disconnect());
  }

  onCleanup(() => {
    disposed = true;
    stopDrag?.();
    clearSuppressClick();
  });

  const onPointerDown = (e: PointerEvent): void => {
    if (
      !isDraggable() ||
      stopDrag !== undefined ||
      typeof window === "undefined" ||
      e.button !== 0 ||
      (e.isPrimary === false && (e.isTrusted || e.pointerType === "touch")) ||
      (e.pointerType === "mouse" && e.ctrlKey)
    ) {
      return;
    }
    clearSuppressClick();
    // Refresh layout viewport so scrollbar visibility changes without a resize event are respected.
    setViewport(viewportNow());

    const target = e.currentTarget as HTMLButtonElement;
    const activePointerId = e.pointerId;
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const rect = target.getBoundingClientRect();
    const measuredW = target.offsetWidth > 0 ? target.offsetWidth : Math.round(rect.width);
    const measuredH = target.offsetHeight > 0 ? target.offsetHeight : Math.round(rect.height);
    if (measuredW > 0 && measuredH > 0) {
      const current = buttonSize();
      if (current.width !== measuredW || current.height !== measuredH) {
        setButtonSize({ width: measuredW, height: measuredH });
      }
    }

    const currentBounds = bounds();
    const currentClamped = clampedPosition();
    const hasRenderedRect =
      rect.width > 0 || rect.height > 0 || rect.left !== 0 || rect.top !== 0;
    const effectiveW = measuredW > 0 ? measuredW : buttonSize().width;
    const effectiveH = measuredH > 0 ? measuredH : buttonSize().height;
    const startPos: ChatLauncherPosition =
      currentClamped !== null
        ? currentClamped
        : hasRenderedRect
          ? {
              x: Math.round(rect.left + (rect.width - effectiveW) / 2),
              y: Math.round(rect.top + (rect.height - effectiveH) / 2),
            }
          : { x: currentBounds.maxX, y: currentBounds.maxY };

    const preDragUncontrolled = uncontrolledPosition();
    let hasDragged = false;
    let lastReported: ChatLauncherPosition | null = currentClamped;

    try {
      target.setPointerCapture?.(activePointerId);
    } catch {
      // Capture is best-effort; window listeners still track the drag.
    }

    const cleanupDrag = (revert: boolean): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      target.removeEventListener("lostpointercapture", onLostCapture);
      try {
        if (target.hasPointerCapture?.(activePointerId)) {
          target.releasePointerCapture(activePointerId);
        }
      } catch {
        // Ignore: the pointer may already be released.
      }
      setIsDragging(false);
      stopDrag = undefined;
      if (revert && hasDragged) {
        if (!isControlled()) {
          setUncontrolledPosition(preDragUncontrolled);
        } else if (
          lastReported &&
          (lastReported.x !== startPos.x || lastReported.y !== startPos.y)
        ) {
          props.onPositionChange?.(startPos);
        }
      }
    };

    const onMove = (ev: PointerEvent): void => {
      if (ev.pointerId !== activePointerId) {
        return;
      }
      if (!Number.isFinite(ev.clientX) || !Number.isFinite(ev.clientY)) {
        return;
      }
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;
      if (!hasDragged) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) {
          return;
        }
        hasDragged = true;
        setIsDragging(true);
      }
      const next = clampLauncherPosition({ x: startPos.x + dx, y: startPos.y + dy }, bounds());
      if (!isControlled()) {
        setUncontrolledPosition(next);
      }
      if (!lastReported || lastReported.x !== next.x || lastReported.y !== next.y) {
        lastReported = next;
        props.onPositionChange?.(next);
      }
    };

    const onUp = (ev: PointerEvent): void => {
      if (ev.pointerId !== activePointerId) {
        return;
      }
      const dragged = hasDragged;
      const committed = lastReported;
      cleanupDrag(false);
      if (dragged) {
        scheduleSuppressClickReset();
        if (!isControlled() && committed) {
          safeWritePosition(props.storageKey, committed);
        }
      }
    };

    const onCancel = (ev: PointerEvent): void => {
      if (ev.pointerId !== activePointerId) {
        return;
      }
      const dragged = hasDragged;
      cleanupDrag(true);
      if (dragged) {
        scheduleSuppressClickReset();
      }
    };

    const onLostCapture = (ev: PointerEvent): void => {
      if (ev.pointerId !== activePointerId) {
        return;
      }
      const dragged = hasDragged;
      cleanupDrag(true);
      if (dragged) {
        scheduleSuppressClickReset();
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    target.addEventListener("lostpointercapture", onLostCapture);
    stopDrag = () => {
      const dragged = hasDragged;
      cleanupDrag(false);
      if (dragged && !disposed) {
        scheduleSuppressClickReset();
      }
    };
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === "Enter" || e.key === " ") {
      clearSuppressClick();
    }
  };

  const onClick = (e: MouseEvent): void => {
    if (suppressNextClick) {
      clearSuppressClick();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    props.onOpen();
  };

  const buttonStyle = createMemo((): JSX.CSSProperties | undefined => {
    const offset = resolvedOffset();
    const pos = clampedPosition();
    if (!offset && !pos) {
      return undefined;
    }
    const style: JSX.CSSProperties = {};
    if (offset) {
      style["--pelen-launcher-offset"] = offset;
    }
    if (pos) {
      style.left = `${pos.x}px`;
      style.top = `${pos.y}px`;
    }
    return style;
  });

  // Created once and re-inserted, so focus returns to the same element the user pressed.
  const button = (
    <button
      ref={(el) => (buttonEl = el)}
      type="button"
      aria-label={props.label ?? ui.messages().chat.openAssistant}
      data-dragging={isDragging() ? "true" : undefined}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onClick={onClick}
      style={buttonStyle()}
      class={cn(
        "fixed z-40 inline-flex size-12 items-center justify-center rounded-full shadow-lg bg-primary text-primary-foreground",
        clampedPosition() === null &&
          "right-4 md:right-[calc(1rem+var(--pelen-chat-inset,0px))] bottom-[calc(1rem+var(--pelen-bottom-nav-inset,0px)+var(--pelen-launcher-offset,0px))]",
        isDraggable()
          ? isDragging()
            ? "cursor-grabbing touch-none select-none transition-none"
            : "cursor-grab active:cursor-grabbing touch-none select-none"
          : "cursor-pointer",
        !isDragging() &&
          (clampedPosition() === null
            ? "transition-[transform,right] duration-[var(--pelen-chat-transition-duration,200ms)] ease-[var(--ease-out-expo)] hover:scale-105 hover:bg-primary/90 active:scale-95 motion-reduce:transition-none"
            : "transition-transform duration-[var(--pelen-chat-transition-duration,200ms)] ease-[var(--ease-out-expo)] hover:scale-105 hover:bg-primary/90 active:scale-95 motion-reduce:transition-none"),
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        props.class,
      )}
    >
      <IconMessage size={22} />
    </button>
  );

  createEffect(
    on(
      () => props.open,
      (open, prev) => {
        if (prev === true && !open && !isHidden()) {
          queueMicrotask(() => {
            if (!disposed && !props.open && !isHidden()) {
              buttonEl?.focus();
            }
          });
        }
      },
    ),
  );

  return <Show when={isVisible()}>{button}</Show>;
}
