import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  Show,
  useContext,
  type Accessor,
  type JSX,
} from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconGrip, IconPanelLeftClose, IconPanelLeftOpen } from "../icons.js";
import { Button } from "../primitives/button.js";
import { IconButton } from "../primitives/icon-button.js";

/** Edge of the viewport or container to which {@link Sidebar} docks. */
export type SidebarSide = "left" | "right";

/** Desktop layout presentation mode for {@link Sidebar}. */
export type SidebarMode = "inline" | "overlay" | "push";

/** Responsive breakpoint above which {@link Sidebar} uses its desktop resizable layout. */
export type SidebarBreakpoint = "md" | "lg";

/** Configuration options for opt-in pull-to-pop-out behavior on {@link Sidebar}. */
export interface SidebarPopOutOptions {
  /**
   * Cursor travel in pixels past the maximum width required to snap off into a floating pop-up.
   * @default 88
   */
  threshold?: number;
  /**
   * Maximum elastic rubber-band stretch in pixels while pulling past the maximum width.
   * @default 22
   */
  resistance?: number;
  /**
   * Renders a modal backdrop overlay behind the popped-out surface, locks background scroll,
   * traps Tab focus, and marks the dialog `aria-modal="true"`.
   * When `false` (default), the popped-out sidebar behaves as a true non-modal floating window
   * so users can keep interacting with content underneath.
   * @default false
   */
  backdrop?: boolean;
  /**
   * Enables pointer resizing of the popped-out floating window from its edges and corners,
   * clamped to minimum dimensions and viewport bounds.
   * @default false
   */
  resizable?: boolean;
  /**
   * Optional CSS selector identifying a custom drag handle inside the popped-out sidebar,
   * in addition to the built-in popped-out header bar and any `[data-sidebar-drag-handle]` element.
   * @default undefined
   */
  dragHandle?: string;
  /**
   * Additional classes merged onto the popped-out surface.
   * @default undefined
   */
  popupClass?: string;
  /**
   * Additional inline styles or CSS custom properties merged onto the popped-out surface
   * (such as `--pelen-sidebar-popup-width`, `--pelen-sidebar-popup-min-width`,
   * `--pelen-sidebar-popup-max-width`, `--pelen-sidebar-popup-height`,
   * `--pelen-sidebar-popup-max-height`, or `--pelen-sidebar-popup-radius`).
   * @default undefined
   */
  popupStyle?: JSX.CSSProperties;
  /**
   * Additional classes merged onto the backdrop behind the popped-out surface (applies when `backdrop` is `true`).
   * @default undefined
   */
  backdropClass?: string;
  /**
   * Docks the sidebar back when the user clicks the backdrop (applies when `backdrop` is `true`).
   * @default true
   */
  dockOnBackdropClick?: boolean;
  /**
   * Docks the sidebar back when the user presses Escape while popped out.
   * @default true
   */
  dockOnEscape?: boolean;
  /**
   * Hides the built-in dock-back header bar in the popped-out surface.
   * @default false
   */
  hideDockButton?: boolean;
  /**
   * Triggers subtle haptic vibration via `navigator.vibrate` on snap-off when supported.
   * @default true
   */
  haptic?: boolean;
}

/** Reactive state and actions exposed to descendants of {@link Sidebar} via {@link useSidebar}. */
export interface SidebarContextValue {
  /** Docked side of the sidebar (`"left"` or `"right"`). */
  side: Accessor<SidebarSide>;
  /** Active desktop layout mode (`"inline"`, `"overlay"`, or `"push"`). */
  mode: Accessor<SidebarMode>;
  /** Active clamped docked width in pixels. */
  width: Accessor<number>;
  /** Whether the sidebar is currently collapsed into its compact rail. */
  collapsed: Accessor<boolean>;
  /** Whether the sidebar is currently popped out into a floating dialog window. */
  poppedOut: Accessor<boolean>;
  /** Whether pull-to-pop-out is enabled for this sidebar. */
  popOutEnabled: Accessor<boolean>;
  /** Normalized `0..1` tension progress while pulling past the maximum width toward pop-out. */
  popOutProgress: Accessor<number>;
  /** Transitions the sidebar into its popped-out floating window when `popOut` is enabled. */
  popOut: () => void;
  /** Docks a popped-out sidebar back into its docked position. */
  dock: () => void;
  /** Updates the collapsed rail state when `collapsible` is enabled. */
  setCollapsed: (next: boolean) => void;
}

/** Props for {@link Sidebar}. */
export interface SidebarProps {
  /** Whether the sidebar is shown; renders nothing while `false`. @default true */
  open?: boolean;
  /** Called on an unhandled Escape key while docked (when `closeOnEscape` is active). */
  onClose?: () => void;
  /** Side of the layout to which the sidebar docks. @default "left" */
  side?: SidebarSide;
  /**
   * Desktop presentation mode:
   * - `"inline"` (default): renders in normal flex flow alongside sibling content.
   * - `"overlay"`: fixed drawer floating above page content with a drop shadow.
   * - `"push"`: fixed drawer that docks cleanly at desktop width and optionally publishes `insetCssVar`.
   * @default "inline"
   */
  mode?: SidebarMode;
  /**
   * Responsive breakpoint (`"md"` = `48rem`, `"lg"` = `64rem`) for desktop width and push-mode inset.
   * @default "md"
   */
  desktopBreakpoint?: SidebarBreakpoint;
  /** Accessible name of the landmark (`aria-label`) when `labelledBy` is not set. */
  label?: string;
  /** Element ID providing the accessible name (`aria-labelledby`). */
  labelledBy?: string;
  /** Enables horizontal resizing via pointer drag and keyboard on the inner edge separator. @default true */
  resizable?: boolean;
  /** Accessible label for the vertical resize separator. */
  resizeLabel?: string;
  /** Minimum docked width in pixels. @default 260 */
  minWidth?: number;
  /** Maximum docked width in pixels, also capped by `maxViewportRatio`. @default 640 */
  maxWidth?: number;
  /** Initial width in pixels when nothing is stored, and the double-click reset target. @default 360 */
  defaultWidth?: number;
  /** Maximum fraction of the viewport width (`0 < ratio <= 1`) the sidebar may occupy. @default 0.75 */
  maxViewportRatio?: number;
  /** Optional `localStorage` key persisting the chosen width; omitted disables persistence. */
  storageKey?: string;
  /** Called with the active clamped width in pixels on mount and whenever it changes. */
  onWidthChange?: (width: number) => void;
  /** CSS custom property published on the sidebar surface with the active width. @default "--pelen-sidebar-width" */
  widthCssVar?: string;
  /**
   * Optional CSS custom property published on `document.documentElement` when `mode === "push"`,
   * open, at desktop width, not popped out, and not collapsed.
   */
  insetCssVar?: string;
  /**
   * `document.documentElement.dataset` key set to `"true"` while actively resizing to disable
   * width transition lag.
   * @default "pelenSidebarResizing"
   */
  resizingDataAttr?: string;
  /** Enables collapsing the docked sidebar into a narrow rail. @default false */
  collapsible?: boolean;
  /** Controlled collapsed state (applies when `collapsible` is `true`). */
  collapsed?: boolean;
  /** Initial collapsed state for uncontrolled collapsing. @default false */
  defaultCollapsed?: boolean;
  /** Called with the next collapsed state whenever it changes. */
  onCollapsedChange?: (collapsed: boolean) => void;
  /** Optional `localStorage` key persisting the collapsed state when uncontrolled. */
  collapsedStorageKey?: string;
  /** Custom content rendered inside the narrow rail when collapsed; defaults to an expand button. */
  collapsedContent?: JSX.Element;
  /**
   * Opt-in pull-to-pop-out behavior allowing the user to pull past `maxWidth` (or press Enter/Space
   * on the resize handle) to morph the sidebar into a centered floating window.
   * @default false
   */
  popOut?: boolean | SidebarPopOutOptions;
  /** Controlled popped-out state (applies when `popOut` is enabled). */
  poppedOut?: boolean;
  /** Initial popped-out state for uncontrolled pop-out. @default false */
  defaultPoppedOut?: boolean;
  /** Called with the next popped-out state whenever it changes. */
  onPoppedOutChange?: (poppedOut: boolean) => void;
  /** Moves focus to the sidebar container automatically when opened. @default false */
  autoFocus?: boolean;
  /**
   * Calls `onClose` on an unhandled Escape key while docked.
   * Defaults to `false` for `"inline"` mode and `true` for `"overlay"` / `"push"` when `onClose` is set.
   */
  closeOnEscape?: boolean;
  /** Additional classes merged onto the docked sidebar container (use `popOut.popupClass` for popped-out styling). */
  class?: string;
  /** Additional inline styles merged onto the docked sidebar container (use `popOut.popupStyle` for popped-out styling). */
  style?: JSX.CSSProperties;
  /** Sidebar content. */
  children: JSX.Element;
}

const DEFAULT_MIN_WIDTH = 260;
const DEFAULT_MAX_WIDTH = 640;
const DEFAULT_WIDTH = 360;
const DEFAULT_VIEWPORT_WIDTH = 1280;
const DEFAULT_VIEWPORT_HEIGHT = 800;
const DEFAULT_MAX_VIEWPORT_RATIO = 0.75;
const DEFAULT_WIDTH_CSS_VAR = "--pelen-sidebar-width";
const CHAT_WIDTH_CSS_VAR = "--pelen-chat-width";
const DEFAULT_RESIZING_DATA_ATTR = "pelenSidebarResizing";
const DEFAULT_POPOUT_THRESHOLD = 88;
const DEFAULT_POPOUT_RESISTANCE = 22;
const DOCK_ZONE_EDGE_PX = 36;
const DOCK_ZONE_POINTER_PX = 48;
const FLOATING_MIN_HEIGHT = 200;
const FLOATING_VIEWPORT_MARGIN = 16;
const KEY_STEP = 16;
const KEY_STEP_LARGE = 64;

type FloatingResizeDir = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const INTERACTIVE_DRAG_IGNORE = [
  "button",
  "a",
  "input",
  "select",
  "textarea",
  '[role="button"]',
  '[contenteditable="true"]',
  "[data-sidebar-no-drag]",
  "[data-sidebar-resize-handle]",
].join(", ");

const MD_MEDIA_QUERY = "(min-width: 48rem)";
const LG_MEDIA_QUERY = "(min-width: 64rem)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(", ");

const SidebarContext = createContext<SidebarContextValue | undefined>(undefined);

const activeInsetsByVar = new Map<string, Map<symbol, string>>();
const activeResizingByAttr = new Map<string, Set<symbol>>();
const activeScrollLocks = new Set<symbol>();
let savedBodyOverflow: string | undefined;

interface ModalStackEntry {
  token: symbol;
  getEl: () => HTMLElement | undefined;
  isModal: () => boolean;
  dockOnEscape: () => boolean;
  dock: () => void;
}

interface OverlayStackEntry {
  token: symbol;
  onClose: () => void;
}

const poppedOutModalStack: ModalStackEntry[] = [];
const dockedOverlayStack: OverlayStackEntry[] = [];
let globalKeydownAttached = false;

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
  const result: HTMLElement[] = [];
  for (const el of candidates) {
    if (
      el.getAttribute("aria-hidden") === "true" ||
      el.hasAttribute("inert") ||
      el.closest("[inert]") !== null ||
      el.closest('[aria-hidden="true"]') !== null
    ) {
      continue;
    }
    result.push(el);
  }
  return result;
}

function handleGlobalKeyDown(e: KeyboardEvent): void {
  if (e.key === "Tab" && poppedOutModalStack.length > 0) {
    const top = poppedOutModalStack[poppedOutModalStack.length - 1];
    if (!top?.isModal()) {
      return;
    }
    const el = top.getEl();
    if (!el) {
      return;
    }
    const focusables = getFocusableElements(el);
    if (focusables.length === 0) {
      e.preventDefault();
      el.focus();
      return;
    }
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    const active = el.ownerDocument.activeElement;
    if (e.shiftKey) {
      if (active === first || active === el || !el.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last || !el.contains(active)) {
      e.preventDefault();
      first.focus();
    }
    return;
  }

  if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) {
    return;
  }

  if (poppedOutModalStack.length > 0) {
    const top = poppedOutModalStack[poppedOutModalStack.length - 1];
    if (top && top.dockOnEscape()) {
      e.preventDefault();
      top.dock();
    }
    return;
  }

  if (dockedOverlayStack.length > 0) {
    const top = dockedOverlayStack[dockedOverlayStack.length - 1];
    if (top) {
      e.preventDefault();
      top.onClose();
    }
  }
}

function syncGlobalKeydown(): void {
  if (typeof document === "undefined") {
    return;
  }
  const needed = poppedOutModalStack.length > 0 || dockedOverlayStack.length > 0;
  if (needed && !globalKeydownAttached) {
    document.addEventListener("keydown", handleGlobalKeyDown);
    globalKeydownAttached = true;
  } else if (!needed && globalKeydownAttached) {
    document.removeEventListener("keydown", handleGlobalKeyDown);
    globalKeydownAttached = false;
  }
}

function pushModalStack(entry: ModalStackEntry): void {
  const existing = poppedOutModalStack.findIndex((item) => item.token === entry.token);
  if (existing !== -1) {
    poppedOutModalStack.splice(existing, 1);
  }
  poppedOutModalStack.push(entry);
  syncGlobalKeydown();
}

function removeModalStack(token: symbol): void {
  const idx = poppedOutModalStack.findIndex((item) => item.token === token);
  if (idx !== -1) {
    poppedOutModalStack.splice(idx, 1);
    syncGlobalKeydown();
  }
}

function pushOverlayStack(entry: OverlayStackEntry): void {
  const existing = dockedOverlayStack.findIndex((item) => item.token === entry.token);
  if (existing !== -1) {
    dockedOverlayStack.splice(existing, 1);
  }
  dockedOverlayStack.push(entry);
  syncGlobalKeydown();
}

function removeOverlayStack(token: symbol): void {
  const idx = dockedOverlayStack.findIndex((item) => item.token === token);
  if (idx !== -1) {
    dockedOverlayStack.splice(idx, 1);
    syncGlobalKeydown();
  }
}

function lockBodyScroll(token: symbol): void {
  if (typeof document === "undefined" || !document.body) {
    return;
  }
  if (activeScrollLocks.has(token)) {
    return;
  }
  if (activeScrollLocks.size === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  activeScrollLocks.add(token);
}

function unlockBodyScroll(token: symbol): void {
  if (typeof document === "undefined" || !document.body) {
    return;
  }
  if (!activeScrollLocks.delete(token)) {
    return;
  }
  if (activeScrollLocks.size === 0) {
    document.body.style.overflow = savedBodyOverflow ?? "";
    savedBodyOverflow = undefined;
  }
}

function syncInsetVar(varName: string): void {
  if (typeof document === "undefined") {
    return;
  }
  const map = activeInsetsByVar.get(varName);
  let latest: string | undefined;
  if (map) {
    for (const value of map.values()) {
      latest = value;
    }
  }
  if (latest !== undefined) {
    document.documentElement.style.setProperty(varName, latest);
  } else {
    document.documentElement.style.removeProperty(varName);
  }
}

function setInsetEntry(varName: string, token: symbol, value: string): void {
  let map = activeInsetsByVar.get(varName);
  if (!map) {
    map = new Map();
    activeInsetsByVar.set(varName, map);
  }
  if (map.get(token) !== value) {
    map.set(token, value);
    syncInsetVar(varName);
  }
}

function deleteInsetEntry(varName: string, token: symbol): void {
  const map = activeInsetsByVar.get(varName);
  if (map && map.delete(token)) {
    if (map.size === 0) {
      activeInsetsByVar.delete(varName);
    }
    syncInsetVar(varName);
  }
}

function syncResizingAttr(attr: string): void {
  if (typeof document === "undefined") {
    return;
  }
  const set = activeResizingByAttr.get(attr);
  if (set && set.size > 0) {
    document.documentElement.dataset[attr] = "true";
  } else {
    delete document.documentElement.dataset[attr];
  }
}

function addResizingEntry(attr: string, token: symbol): void {
  let set = activeResizingByAttr.get(attr);
  if (!set) {
    set = new Set();
    activeResizingByAttr.set(attr, set);
  }
  set.add(token);
  syncResizingAttr(attr);
}

function deleteResizingEntry(attr: string, token: symbol): void {
  const set = activeResizingByAttr.get(attr);
  if (set && set.delete(token)) {
    if (set.size === 0) {
      activeResizingByAttr.delete(attr);
    }
    syncResizingAttr(attr);
  }
}

function resolveSidebarBounds(
  min: number,
  max: number,
  viewportWidth: number,
  maxViewportRatio: number = DEFAULT_MAX_VIEWPORT_RATIO,
): { min: number; max: number } {
  const safeMin = Number.isFinite(min) ? min : DEFAULT_MIN_WIDTH;
  const safeMax = Number.isFinite(max) ? max : DEFAULT_MAX_WIDTH;
  const safeViewport = Number.isFinite(viewportWidth) ? viewportWidth : DEFAULT_VIEWPORT_WIDTH;
  const safeRatio =
    Number.isFinite(maxViewportRatio) && maxViewportRatio > 0 && maxViewportRatio <= 1
      ? maxViewportRatio
      : DEFAULT_MAX_VIEWPORT_RATIO;
  return {
    min: safeMin,
    max: Math.max(safeMin, Math.min(safeMax, Math.floor(safeRatio * safeViewport))),
  };
}

/**
 * Clamps a sidebar width (rounded to whole pixels) between `min` and
 * `max(min, min(max, floor(maxViewportRatio * viewportWidth)))`. `NaN` clamps to `min`,
 * while positive and negative infinity clamp to the upper and lower bounds.
 *
 * @param width - Requested width in pixels.
 * @param min - Minimum width in pixels; non-finite values fall back to `260`.
 * @param max - Maximum width in pixels; non-finite values fall back to `640`.
 * @param viewportWidth - Current viewport width in pixels; non-finite values fall back to `1280`.
 * @param maxViewportRatio - Maximum viewport ratio (`0 < ratio <= 1`); invalid values fall back to `0.75`.
 * @returns The clamped, rounded width in pixels.
 * @example
 * ```ts
 * import { clampSidebarWidth } from "@pelen/kit/ui";
 *
 * clampSidebarWidth(800, 260, 640, 1280); // 640
 * clampSidebarWidth(800, 260, 640, 800, 0.5); // 400
 * clampSidebarWidth(120, 260, 640, 1280); // 260
 * ```
 */
export function clampSidebarWidth(
  width: number,
  min: number,
  max: number,
  viewportWidth: number,
  maxViewportRatio: number = DEFAULT_MAX_VIEWPORT_RATIO,
): number {
  const bounds = resolveSidebarBounds(min, max, viewportWidth, maxViewportRatio);
  if (Number.isNaN(width)) {
    return bounds.min;
  }
  return Math.min(Math.max(Math.round(width), bounds.min), bounds.max);
}

/**
 * Returns the nearest ancestor {@link Sidebar} context value, or `undefined` when called outside a sidebar.
 *
 * @returns The reactive {@link SidebarContextValue} from the enclosing {@link Sidebar}, or `undefined`.
 * @example
 * ```tsx
 * import { Button, Sidebar, useSidebar } from "@pelen/kit/ui";
 *
 * function SidebarToolbar() {
 *   const sidebar = useSidebar();
 *   return (
 *     <Button variant="ghost" onClick={() => (sidebar?.poppedOut() ? sidebar.dock() : sidebar?.popOut())}>
 *       {sidebar?.poppedOut() ? "Dock" : "Pop out"}
 *     </Button>
 *   );
 * }
 *
 * export function Inspector() {
 *   return (
 *     <Sidebar popOut>
 *       <SidebarToolbar />
 *     </Sidebar>
 *   );
 * }
 * ```
 */
export function useSidebar(): SidebarContextValue | undefined {
  return useContext(SidebarContext);
}

function getStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function safeReadNumber(key: string | undefined): number | null {
  if (!key) {
    return null;
  }
  try {
    const raw = getStorage()?.getItem(key);
    if (raw == null || raw.trim() === "") {
      return null;
    }
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function safeWriteNumber(key: string | undefined, value: number): void {
  if (!key) {
    return;
  }
  try {
    getStorage()?.setItem(key, String(value));
  } catch {
    // Storage may be full, disabled, or blocked; the width simply is not persisted.
  }
}

function safeReadBoolean(key: string | undefined): boolean | null {
  if (!key) {
    return null;
  }
  try {
    const raw = getStorage()?.getItem(key);
    if (raw === "true") {
      return true;
    }
    if (raw === "false") {
      return false;
    }
    return null;
  } catch {
    return null;
  }
}

function safeWriteBoolean(key: string | undefined, value: boolean): void {
  if (!key) {
    return;
  }
  try {
    getStorage()?.setItem(key, value ? "true" : "false");
  } catch {
    // Storage may be full, disabled, or blocked; the collapsed state simply is not persisted.
  }
}

function viewportWidthNow(): number {
  return typeof window === "undefined" ? DEFAULT_VIEWPORT_WIDTH : window.innerWidth;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  try {
    return window.matchMedia(REDUCED_MOTION_QUERY).matches;
  } catch {
    return false;
  }
}

function useBreakpointDesktop(breakpoint: Accessor<SidebarBreakpoint>): Accessor<boolean> {
  const [matches, setMatches] = createSignal(true);
  createEffect(() => {
    const query = breakpoint() === "lg" ? LG_MEDIA_QUERY : MD_MEDIA_QUERY;
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      setMatches(true);
      return;
    }
    const media = window.matchMedia(query);
    setMatches(media.matches);
    const onChange = (event: MediaQueryListEvent): void => {
      setMatches(event.matches);
    };
    media.addEventListener("change", onChange);
    onCleanup(() => media.removeEventListener("change", onChange));
  });
  return matches;
}

interface NormalizedPopOutOptions {
  threshold: number;
  resistance: number;
  backdrop: boolean;
  resizable: boolean;
  dragHandle?: string;
  popupClass?: string;
  popupStyle?: JSX.CSSProperties;
  backdropClass?: string;
  dockOnBackdropClick: boolean;
  dockOnEscape: boolean;
  hideDockButton: boolean;
  haptic: boolean;
}

/**
 * Renders a reusable, resizable sidebar landmark with optional collapsible rail and opt-in
 * pull-to-pop-out morphing into a floating dialog window.
 *
 * Supports `"left"` and `"right"` docking, `"inline"`, `"overlay"`, and `"push"` desktop modes,
 * keyboard and pointer resizing with double-click reset, optional `localStorage` persistence, and
 * reactive descendant access through {@link useSidebar}. When `popOut` is enabled, dragging past
 * `maxWidth` engages elastic rubber-band resistance before snapping off into a centered floating
 * surface with a FLIP transition while keeping child component state mounted.
 *
 * @remarks Browser-oriented: reads `window.innerWidth`, `window.matchMedia`, `localStorage`,
 * `navigator.vibrate`, and the Web Animations API when available, falling back cleanly in SSR
 * or restricted environments.
 * @example
 * ```tsx
 * import { Sidebar } from "@pelen/kit/ui";
 *
 * export function Workspace() {
 *   return (
 *     <div class="flex h-dvh">
 *       <Sidebar side="left" mode="inline" popOut label="Inspector">
 *         <div class="p-4">Inspector details</div>
 *       </Sidebar>
 *       <main class="flex-1 p-6">Main workspace</main>
 *     </div>
 *   );
 * }
 * ```
 */
export function Sidebar(props: SidebarProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().shell;

  const isOpen = (): boolean => props.open ?? true;
  const side = (): SidebarSide => props.side ?? "left";
  const mode = (): SidebarMode => props.mode ?? "inline";
  const desktopBreakpoint = (): SidebarBreakpoint => props.desktopBreakpoint ?? "md";
  const resizable = (): boolean => props.resizable ?? true;
  const rawMinWidth = (): number => props.minWidth ?? DEFAULT_MIN_WIDTH;
  const rawMaxWidth = (): number => props.maxWidth ?? DEFAULT_MAX_WIDTH;
  const defaultWidth = (): number => props.defaultWidth ?? DEFAULT_WIDTH;
  const maxViewportRatio = (): number => props.maxViewportRatio ?? DEFAULT_MAX_VIEWPORT_RATIO;
  const storageKey = (): string | undefined => props.storageKey;
  const collapsedStorageKey = (): string | undefined => props.collapsedStorageKey;
  const widthCssVar = (): string => props.widthCssVar ?? DEFAULT_WIDTH_CSS_VAR;
  const insetCssVar = (): string | undefined => props.insetCssVar;
  const resizingDataAttr = (): string => props.resizingDataAttr ?? DEFAULT_RESIZING_DATA_ATTR;
  const isCollapsible = (): boolean => Boolean(props.collapsible);
  const popOutEnabled = (): boolean => Boolean(props.popOut);

  const popOutOptions = createMemo((): NormalizedPopOutOptions => {
    const raw = typeof props.popOut === "object" && props.popOut !== null ? props.popOut : undefined;
    const threshold =
      raw?.threshold !== undefined && Number.isFinite(raw.threshold) && raw.threshold > 0
        ? raw.threshold
        : DEFAULT_POPOUT_THRESHOLD;
    const resistance =
      raw?.resistance !== undefined && Number.isFinite(raw.resistance) && raw.resistance >= 0
        ? raw.resistance
        : DEFAULT_POPOUT_RESISTANCE;
    return {
      threshold,
      resistance,
      backdrop: raw?.backdrop ?? false,
      resizable: raw?.resizable ?? false,
      dragHandle: raw?.dragHandle,
      popupClass: raw?.popupClass,
      popupStyle: raw?.popupStyle,
      backdropClass: raw?.backdropClass,
      dockOnBackdropClick: raw?.dockOnBackdropClick ?? true,
      dockOnEscape: raw?.dockOnEscape ?? true,
      hideDockButton: raw?.hideDockButton ?? false,
      haptic: raw?.haptic ?? true,
    };
  });

  const isDesktop = useBreakpointDesktop(desktopBreakpoint);
  const [viewportWidth, setViewportWidth] = createSignal(viewportWidthNow());
  const [width, setWidth] = createSignal(safeReadNumber(storageKey()) ?? defaultWidth());
  const [internalCollapsed, setInternalCollapsed] = createSignal(
    safeReadBoolean(collapsedStorageKey()) ?? Boolean(props.defaultCollapsed),
  );
  const [internalPoppedOut, setInternalPoppedOut] = createSignal(Boolean(props.defaultPoppedOut));
  const [popOutProgress, setPopOutProgress] = createSignal(0);
  const [pullStretch, setPullStretch] = createSignal(0);
  const [hasPoppedOutOnce, setHasPoppedOutOnce] = createSignal(false);
  const [isDragging, setIsDragging] = createSignal(false);
  const [isWindowResizing, setIsWindowResizing] = createSignal(false);
  const [floatingPos, setFloatingPos] = createSignal<{ x: number; y: number } | null>(null);
  const [floatingSize, setFloatingSize] = createSignal<{ width: number; height: number } | null>(
    null,
  );
  const [isFloatingDragging, setIsFloatingDragging] = createSignal(false);
  const [isFloatingResizing, setIsFloatingResizing] = createSignal(false);
  const [isDockZoneActive, setIsDockZoneActive] = createSignal(false);

  const bounds = createMemo(() =>
    resolveSidebarBounds(rawMinWidth(), rawMaxWidth(), viewportWidth(), maxViewportRatio()),
  );
  const normalizedMin = (): number => bounds().min;
  const maxAllowed = (): number => bounds().max;
  const clampedWidth = createMemo(() =>
    clampSidebarWidth(width(), rawMinWidth(), rawMaxWidth(), viewportWidth(), maxViewportRatio()),
  );

  const isCollapsed = createMemo(
    () =>
      isCollapsible() &&
      (props.collapsed !== undefined ? props.collapsed : internalCollapsed()),
  );
  const isPoppedOut = createMemo(
    () =>
      popOutEnabled() &&
      (props.poppedOut !== undefined ? props.poppedOut : internalPoppedOut()),
  );
  const showCollapsedRail = createMemo(() => isCollapsed() && !isPoppedOut());
  const showSeparator = createMemo(() => resizable() && !isPoppedOut() && !showCollapsedRail());
  const showDockButton = createMemo(() => isPoppedOut() && !popOutOptions().hideDockButton);
  const isActivelyResizing = createMemo(() => isDragging() || isWindowResizing());

  const isPushInsetActive = (): boolean =>
    Boolean(insetCssVar()) &&
    mode() === "push" &&
    isOpen() &&
    isDesktop() &&
    !isPoppedOut() &&
    !isCollapsed();

  const shouldCloseOnEscape = (): boolean => {
    if (props.closeOnEscape !== undefined) {
      return props.closeOnEscape;
    }
    return mode() !== "inline" && props.onClose !== undefined;
  };

  const clamp = (value: number): number =>
    clampSidebarWidth(value, rawMinWidth(), rawMaxWidth(), viewportWidth(), maxViewportRatio());

  const commitWidth = (value: number): void => {
    const next = clamp(value);
    setWidth(next);
    safeWriteNumber(storageKey(), next);
  };

  let disposed = false;
  let asideEl: HTMLElement | undefined;
  let separatorEl: HTMLElement | undefined;
  let stopDrag: (() => void) | undefined;
  let stopFloatingDrag: (() => void) | undefined;
  let stopFloatingResize: (() => void) | undefined;
  let resizeSettleTimer: ReturnType<typeof setTimeout> | undefined;
  let activeFlipAnimation: Animation | undefined;
  let restoreFlipTransition: (() => void) | undefined;
  let pendingFlipRect: DOMRect | undefined;
  let registeredInsetVar: string | undefined;
  let activeWindowResizeAttr: string | undefined;
  let previouslyFocusedEl: HTMLElement | undefined;
  let previouslyFocusedWasSeparator = false;

  const insetToken = Symbol("pelen-sidebar-inset");
  const dragResizeToken = Symbol("pelen-sidebar-drag-resize");
  const windowResizeToken = Symbol("pelen-sidebar-window-resize");
  const modalStackToken = Symbol("pelen-sidebar-modal");
  const overlayStackToken = Symbol("pelen-sidebar-overlay");
  const scrollLockToken = Symbol("pelen-sidebar-scroll-lock");

  const clearWindowResize = (): void => {
    if (resizeSettleTimer !== undefined) {
      clearTimeout(resizeSettleTimer);
      resizeSettleTimer = undefined;
    }
    setIsWindowResizing(false);
    if (activeWindowResizeAttr !== undefined) {
      deleteResizingEntry(activeWindowResizeAttr, windowResizeToken);
      activeWindowResizeAttr = undefined;
    }
  };

  const cancelFlipAnimation = (): void => {
    if (activeFlipAnimation) {
      const anim = activeFlipAnimation;
      activeFlipAnimation = undefined;
      try {
        anim.cancel();
      } catch {
        // Ignore cancellation errors on finished or detached animations.
      }
    }
    restoreFlipTransition?.();
  };

  const captureRectForFlip = (): DOMRect | undefined => {
    // Capture current visual rect BEFORE canceling any in-flight FLIP animation.
    const rect =
      asideEl && typeof asideEl.getBoundingClientRect === "function"
        ? asideEl.getBoundingClientRect()
        : undefined;
    cancelFlipAnimation();
    return rect;
  };

  const rememberPrePopOutFocus = (): void => {
    if (typeof document === "undefined") {
      return;
    }
    const active = document.activeElement;
    if (separatorEl && active === separatorEl) {
      previouslyFocusedWasSeparator = true;
      previouslyFocusedEl = undefined;
      return;
    }
    previouslyFocusedWasSeparator = false;
    if (active instanceof HTMLElement && active !== document.body) {
      previouslyFocusedEl = active;
    } else {
      previouslyFocusedEl = undefined;
    }
  };

  const setPoppedOutState = (next: boolean, preCapturedRect?: DOMRect): void => {
    if (next && !popOutEnabled()) {
      return;
    }
    if (next === isPoppedOut()) {
      return;
    }
    if (next) {
      rememberPrePopOutFocus();
    }
    const captured = preCapturedRect ?? captureRectForFlip();
    pendingFlipRect = captured;
    if (props.poppedOut === undefined) {
      setInternalPoppedOut(next);
    }
    props.onPoppedOutChange?.(next);
    // If controlled `poppedOut` vetoes the update, drop the stale rect on the next microtask.
    if (props.poppedOut !== undefined && captured !== undefined) {
      queueMicrotask(() => {
        if (pendingFlipRect === captured) {
          pendingFlipRect = undefined;
        }
      });
    }
  };

  const popOut = (): void => {
    setPoppedOutState(true);
  };

  const dock = (): void => {
    setPoppedOutState(false);
  };

  const setCollapsed = (next: boolean): void => {
    if (!isCollapsible() || next === isCollapsed()) {
      return;
    }
    if (props.collapsed === undefined) {
      setInternalCollapsed(next);
      safeWriteBoolean(collapsedStorageKey(), next);
    }
    props.onCollapsedChange?.(next);
  };

  createEffect(
    on(clampedWidth, (next) => {
      props.onWidthChange?.(next);
    }),
  );

  // Non-deferred sync so controlled or initial popped-out state never desyncs `hasPoppedOutOnce`.
  createEffect(() => {
    if (isPoppedOut()) {
      setHasPoppedOutOnce(true);
    }
  });

  // Reset internal popped-out state when `popOut` is disabled so re-enabling starts docked.
  createEffect(() => {
    if (!popOutEnabled()) {
      setInternalPoppedOut(false);
    }
  });

  // Cancel any active pointer drag if the separator disappears or viewport leaves desktop.
  createEffect(() => {
    if (!showSeparator() || !isDesktop()) {
      stopDrag?.();
    }
  });

  createEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const nextVar = insetCssVar();
    if (registeredInsetVar !== undefined && registeredInsetVar !== nextVar) {
      deleteInsetEntry(registeredInsetVar, insetToken);
      registeredInsetVar = undefined;
    }
    if (isPushInsetActive() && nextVar) {
      registeredInsetVar = nextVar;
      setInsetEntry(nextVar, insetToken, `${clampedWidth()}px`);
    } else if (registeredInsetVar !== undefined) {
      deleteInsetEntry(registeredInsetVar, insetToken);
      registeredInsetVar = undefined;
    }
  });

  // Coordinate background scroll lock and module-level modal/overlay Escape + Tab stacks.
  createEffect(() => {
    if (isOpen() && isPoppedOut()) {
      if (popOutOptions().backdrop) {
        lockBodyScroll(scrollLockToken);
      } else {
        unlockBodyScroll(scrollLockToken);
      }
      removeOverlayStack(overlayStackToken);
      pushModalStack({
        token: modalStackToken,
        getEl: () => asideEl,
        isModal: () => popOutOptions().backdrop,
        dockOnEscape: () => popOutOptions().dockOnEscape,
        dock,
      });
      return;
    }
    unlockBodyScroll(scrollLockToken);
    removeModalStack(modalStackToken);
    if (isOpen() && shouldCloseOnEscape()) {
      pushOverlayStack({
        token: overlayStackToken,
        onClose: () => props.onClose?.(),
      });
    } else {
      removeOverlayStack(overlayStackToken);
    }
  });

  createEffect(
    on(
      storageKey,
      (key) => {
        stopDrag?.();
        setWidth(safeReadNumber(key) ?? defaultWidth());
      },
      { defer: true },
    ),
  );

  createEffect(
    on(
      collapsedStorageKey,
      (key) => {
        if (props.collapsed === undefined) {
          setInternalCollapsed(safeReadBoolean(key) ?? Boolean(props.defaultCollapsed));
        }
      },
      { defer: true },
    ),
  );

  // Run FLIP morph animation and focus management when poppedOut toggles while mounted.
  createEffect(
    on(
      isPoppedOut,
      (nowPoppedOut) => {
        if (nowPoppedOut) {
          if (previouslyFocusedEl === undefined && !previouslyFocusedWasSeparator) {
            rememberPrePopOutFocus();
          }
          stopDrag?.();
          setPopOutProgress(0);
          setPullStretch(0);
        } else {
          stopFloatingDrag?.();
          stopFloatingResize?.();
          setFloatingPos(null);
          setFloatingSize(null);
          setIsDockZoneActive(false);
        }

        const firstRect = pendingFlipRect;
        pendingFlipRect = undefined;
        const el = asideEl;

        if (
          el &&
          firstRect &&
          typeof el.animate === "function" &&
          typeof el.getBoundingClientRect === "function" &&
          !prefersReducedMotion()
        ) {
          // Suppress CSS width transitions before measuring `lastRect` so dock-back measures the final rect.
          const prevTransition = el.style.transition;
          el.style.transition = "none";
          const lastRect = el.getBoundingClientRect();
          let startedAnimation = false;

          if (
            firstRect.width > 0 &&
            firstRect.height > 0 &&
            lastRect.width > 0 &&
            lastRect.height > 0
          ) {
            const dx =
              firstRect.left + firstRect.width / 2 - (lastRect.left + lastRect.width / 2);
            const dy =
              firstRect.top + firstRect.height / 2 - (lastRect.top + lastRect.height / 2);
            const sx = firstRect.width / lastRect.width;
            const sy = firstRect.height / lastRect.height;

            cancelFlipAnimation();
            el.style.transition = "none";
            let restored = false;
            const restoreTransition = (): void => {
              if (restored) {
                return;
              }
              restored = true;
              if (el.style.transition === "none") {
                el.style.transition = prevTransition;
              }
              if (restoreFlipTransition === restoreTransition) {
                restoreFlipTransition = undefined;
              }
            };
            restoreFlipTransition = restoreTransition;

            try {
              const anim = el.animate(
                [
                  {
                    transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
                    opacity: nowPoppedOut ? 0.94 : 0.96,
                  },
                  {
                    transform: "translate(0px, 0px) scale(1, 1)",
                    opacity: 1,
                  },
                ],
                {
                  duration: nowPoppedOut ? 320 : 240,
                  easing: nowPoppedOut
                    ? "cubic-bezier(0.22, 1.12, 0.36, 1)"
                    : "cubic-bezier(0.22, 1, 0.36, 1)",
                  fill: "none",
                },
              );
              activeFlipAnimation = anim;
              startedAnimation = true;
              anim.onfinish = () => {
                if (activeFlipAnimation === anim) {
                  activeFlipAnimation = undefined;
                }
                restoreTransition();
              };
              anim.oncancel = () => {
                if (activeFlipAnimation === anim) {
                  activeFlipAnimation = undefined;
                }
                restoreTransition();
              };
            } catch {
              restoreTransition();
            }
          }

          if (!startedAnimation) {
            if (typeof requestAnimationFrame === "function") {
              requestAnimationFrame(() => {
                if (el.style.transition === "none") {
                  el.style.transition = prevTransition;
                }
              });
            } else {
              el.style.transition = prevTransition;
            }
          }
        }

        if (nowPoppedOut) {
          queueMicrotask(() => {
            if (
              isOpen() &&
              isPoppedOut() &&
              !disposed &&
              asideEl &&
              !asideEl.contains(asideEl.ownerDocument.activeElement)
            ) {
              asideEl.focus();
            }
          });
        } else {
          const savedEl = previouslyFocusedEl;
          const restoreSep = previouslyFocusedWasSeparator;
          previouslyFocusedEl = undefined;
          previouslyFocusedWasSeparator = false;
          queueMicrotask(() => {
            if (!isOpen() || isPoppedOut() || disposed || !asideEl) {
              return;
            }
            const doc = asideEl.ownerDocument;
            const active = doc.activeElement;
            const focusLostOrOnContainer =
              active === null ||
              active === doc.body ||
              active === asideEl ||
              !asideEl.contains(active);
            if (!focusLostOrOnContainer) {
              return;
            }
            if (restoreSep && separatorEl && separatorEl.isConnected) {
              separatorEl.focus();
            } else if (savedEl && savedEl.isConnected && savedEl !== doc.body) {
              savedEl.focus();
            } else {
              asideEl.focus();
            }
          });
        }
      },
      { defer: true },
    ),
  );

  if (typeof window !== "undefined") {
    const onResize = (): void => {
      stopDrag?.();
      stopFloatingDrag?.();
      stopFloatingResize?.();
      const prevWidth = clampedWidth();
      setViewportWidth(window.innerWidth);
      if (isOpen() && isPoppedOut()) {
        const vw = window.innerWidth || DEFAULT_VIEWPORT_WIDTH;
        const vh = window.innerHeight || DEFAULT_VIEWPORT_HEIGHT;
        const curSize = floatingSize();
        const rect = asideEl?.getBoundingClientRect();
        let nextW = curSize?.width ?? (rect && rect.width > 0 ? rect.width : clampedWidth());
        let nextH = curSize?.height ?? (rect && rect.height > 0 ? rect.height : 400);
        if (curSize !== null) {
          const minW = Math.min(normalizedMin(), Math.max(200, vw - FLOATING_VIEWPORT_MARGIN));
          const minH = Math.min(FLOATING_MIN_HEIGHT, Math.max(160, vh - FLOATING_VIEWPORT_MARGIN));
          nextW = Math.round(Math.min(Math.max(curSize.width, minW), Math.max(minW, vw - FLOATING_VIEWPORT_MARGIN)));
          nextH = Math.round(Math.min(Math.max(curSize.height, minH), Math.max(minH, vh - FLOATING_VIEWPORT_MARGIN)));
          if (nextW !== curSize.width || nextH !== curSize.height) {
            setFloatingSize({ width: nextW, height: nextH });
          }
        }
        const curPos = floatingPos();
        if (curPos !== null) {
          const clampedX = Math.round(Math.min(Math.max(curPos.x, 0), Math.max(0, vw - nextW)));
          const clampedY = Math.round(Math.min(Math.max(curPos.y, 0), Math.max(0, vh - nextH)));
          if (clampedX !== curPos.x || clampedY !== curPos.y) {
            setFloatingPos({ x: clampedX, y: clampedY });
          }
        }
      }
      if (isOpen() && !isPoppedOut() && clampedWidth() !== prevWidth) {
        const attr = resizingDataAttr();
        if (activeWindowResizeAttr !== undefined && activeWindowResizeAttr !== attr) {
          deleteResizingEntry(activeWindowResizeAttr, windowResizeToken);
        }
        activeWindowResizeAttr = attr;
        setIsWindowResizing(true);
        addResizingEntry(attr, windowResizeToken);
        if (resizeSettleTimer !== undefined) {
          clearTimeout(resizeSettleTimer);
        }
        resizeSettleTimer = setTimeout(() => {
          resizeSettleTimer = undefined;
          setIsWindowResizing(false);
          if (activeWindowResizeAttr !== undefined) {
            deleteResizingEntry(activeWindowResizeAttr, windowResizeToken);
            activeWindowResizeAttr = undefined;
          }
        }, 150);
      }
    };
    window.addEventListener("resize", onResize);
    onCleanup(() => {
      window.removeEventListener("resize", onResize);
      clearWindowResize();
    });
  }

  onCleanup(() => {
    disposed = true;
    stopDrag?.();
    stopFloatingDrag?.();
    stopFloatingResize?.();
    cancelFlipAnimation();
    clearWindowResize();
    unlockBodyScroll(scrollLockToken);
    removeModalStack(modalStackToken);
    removeOverlayStack(overlayStackToken);
    if (registeredInsetVar !== undefined) {
      deleteInsetEntry(registeredInsetVar, insetToken);
      registeredInsetVar = undefined;
    }
    asideEl = undefined;
    separatorEl = undefined;
  });

  createEffect(
    on(isOpen, (open, prevOpen) => {
      if (!open) {
        stopDrag?.();
        stopFloatingDrag?.();
        stopFloatingResize?.();
        cancelFlipAnimation();
        clearWindowResize();
        setPopOutProgress(0);
        setPullStretch(0);
        setFloatingPos(null);
        setFloatingSize(null);
        setIsDockZoneActive(false);
        asideEl = undefined;
        separatorEl = undefined;
        previouslyFocusedEl = undefined;
        previouslyFocusedWasSeparator = false;
        if (prevOpen) {
          setInternalPoppedOut(false);
          setHasPoppedOutOnce(false);
        }
        return;
      }
      if (props.autoFocus) {
        queueMicrotask(() => {
          if (
            isOpen() &&
            !disposed &&
            asideEl &&
            !asideEl.contains(asideEl.ownerDocument.activeElement)
          ) {
            asideEl.focus();
          }
        });
      }
    }),
  );

  const onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 || stopDrag !== undefined || typeof window === "undefined") {
      return;
    }
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    const activePointerId = e.pointerId;
    const startX = e.clientX;
    const startWidth = clampedWidth();
    const dragSide = side();
    const dragResizeAttr = resizingDataAttr();
    setIsDragging(true);
    addResizingEntry(dragResizeAttr, dragResizeToken);
    try {
      handle.setPointerCapture?.(activePointerId);
    } catch {
      // Capture is best-effort; window listeners still track the drag.
    }

    const endDrag = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      handle.removeEventListener("lostpointercapture", onLostCapture);
      setIsDragging(false);
      deleteResizingEntry(dragResizeAttr, dragResizeToken);
      setPopOutProgress(0);
      setPullStretch(0);
      try {
        if (handle.hasPointerCapture?.(activePointerId)) {
          handle.releasePointerCapture(activePointerId);
        }
      } catch {
        // Ignore: the pointer may already be released.
      }
      stopDrag = undefined;
    };

    const onMove = (ev: PointerEvent): void => {
      if (ev.pointerId !== activePointerId) {
        return;
      }
      if (!Number.isFinite(ev.clientX)) {
        return;
      }
      const delta = dragSide === "left" ? ev.clientX - startX : startX - ev.clientX;
      const rawWidth = startWidth + delta;
      const currentMax = maxAllowed();
      const overshoot = rawWidth - currentMax;

      if (popOutEnabled() && overshoot > 0) {
        const opts = popOutOptions();
        setWidth(currentMax);
        if (overshoot >= opts.threshold) {
          if (
            opts.haptic &&
            typeof navigator !== "undefined" &&
            typeof navigator.vibrate === "function"
          ) {
            try {
              navigator.vibrate([10, 18, 14]);
            } catch {
              // Ignore vibration errors on restricted platforms.
            }
          }
          const firstRect = captureRectForFlip();
          endDrag();
          safeWriteNumber(storageKey(), currentMax);
          setPoppedOutState(true, firstRect);
          return;
        }
        const progress = Math.min(1, overshoot / opts.threshold);
        const stretch = opts.resistance * (1 - Math.exp((-2.2 * overshoot) / opts.threshold));
        setPopOutProgress(progress);
        setPullStretch(stretch);
        return;
      }

      setWidth(clamp(rawWidth));
      if (popOutProgress() !== 0) {
        setPopOutProgress(0);
      }
      if (pullStretch() !== 0) {
        setPullStretch(0);
      }
    };

    const onUp = (ev: PointerEvent): void => {
      if (ev.pointerId !== activePointerId) {
        return;
      }
      endDrag();
      safeWriteNumber(storageKey(), clampedWidth());
    };

    const onCancel = (ev: PointerEvent): void => {
      if (ev.pointerId !== activePointerId) {
        return;
      }
      endDrag();
    };

    const onLostCapture = (ev: PointerEvent): void => {
      if (ev.pointerId !== activePointerId) {
        return;
      }
      endDrag();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    handle.addEventListener("lostpointercapture", onLostCapture);
    stopDrag = endDrag;
  };

  const onSeparatorKeyDown = (e: KeyboardEvent): void => {
    const step = e.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    const growKey = side() === "left" ? "ArrowRight" : "ArrowLeft";
    const shrinkKey = side() === "left" ? "ArrowLeft" : "ArrowRight";
    switch (e.key) {
      case growKey:
        commitWidth(clampedWidth() + step);
        break;
      case shrinkKey:
        commitWidth(clampedWidth() - step);
        break;
      case "Home":
        commitWidth(normalizedMin());
        break;
      case "End":
        commitWidth(maxAllowed());
        break;
      case "Enter":
      case " ":
        if (!popOutEnabled()) {
          return;
        }
        popOut();
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const onBackdropClick = (): void => {
    if (popOutOptions().dockOnBackdropClick) {
      dock();
    }
  };

  const onFloatingPointerDown = (e: PointerEvent): void => {
    if (
      !isPoppedOut() ||
      e.button !== 0 ||
      stopFloatingDrag !== undefined ||
      stopFloatingResize !== undefined ||
      typeof window === "undefined" ||
      !asideEl
    ) {
      return;
    }
    const target = e.target;
    if (!(target instanceof Element)) {
      return;
    }
    if (target.closest(INTERACTIVE_DRAG_IGNORE) !== null) {
      return;
    }
    const customSelector = popOutOptions().dragHandle;
    let matchedHandle = target.closest("[data-sidebar-drag-handle]") !== null;
    if (!matchedHandle && customSelector) {
      try {
        matchedHandle = target.closest(customSelector) !== null;
      } catch {
        matchedHandle = false;
      }
    }
    if (!matchedHandle) {
      return;
    }

    e.preventDefault();
    cancelFlipAnimation();

    const activePointerId = e.pointerId;
    const rect = asideEl.getBoundingClientRect();
    const vw = window.innerWidth || DEFAULT_VIEWPORT_WIDTH;
    const vh = window.innerHeight || DEFAULT_VIEWPORT_HEIGHT;
    const startLeft = floatingPos()?.x ?? rect.left;
    const startTop = floatingPos()?.y ?? rect.top;
    const winW = floatingSize()?.width ?? (rect.width > 0 ? rect.width : clampedWidth());
    const winH = floatingSize()?.height ?? (rect.height > 0 ? rect.height : 400);
    const startX = e.clientX;
    const startY = e.clientY;
    const dragSide = side();
    let inDockZone = false;

    setIsFloatingDragging(true);

    const endFloatingDrag = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setIsFloatingDragging(false);
      setIsDockZoneActive(false);
      stopFloatingDrag = undefined;
    };

    const onMove = (ev: PointerEvent): void => {
      if (ev.pointerId !== activePointerId) {
        return;
      }
      if (!Number.isFinite(ev.clientX) || !Number.isFinite(ev.clientY)) {
        return;
      }
      const maxX = Math.max(0, vw - winW);
      const maxY = Math.max(0, vh - winH);
      const nextX = Math.round(Math.min(Math.max(startLeft + (ev.clientX - startX), 0), maxX));
      const nextY = Math.round(Math.min(Math.max(startTop + (ev.clientY - startY), 0), maxY));
      setFloatingPos({ x: nextX, y: nextY });

      if (dragSide === "left") {
        inDockZone = nextX <= DOCK_ZONE_EDGE_PX || ev.clientX <= DOCK_ZONE_POINTER_PX;
      } else {
        inDockZone =
          vw - (nextX + winW) <= DOCK_ZONE_EDGE_PX || vw - ev.clientX <= DOCK_ZONE_POINTER_PX;
      }
      setIsDockZoneActive(inDockZone);
    };

    const onUp = (ev: PointerEvent): void => {
      if (ev.pointerId !== activePointerId) {
        return;
      }
      const shouldDock = inDockZone;
      endFloatingDrag();
      if (shouldDock) {
        dock();
      }
    };

    const onCancel = (ev: PointerEvent): void => {
      if (ev.pointerId !== activePointerId) {
        return;
      }
      endFloatingDrag();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    stopFloatingDrag = endFloatingDrag;
  };

  const startFloatingResize = (dir: FloatingResizeDir, e: PointerEvent): void => {
    if (
      !isPoppedOut() ||
      !popOutOptions().resizable ||
      e.button !== 0 ||
      stopFloatingResize !== undefined ||
      stopFloatingDrag !== undefined ||
      typeof window === "undefined" ||
      !asideEl
    ) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    cancelFlipAnimation();

    const activePointerId = e.pointerId;
    const rect = asideEl.getBoundingClientRect();
    const vw = window.innerWidth || DEFAULT_VIEWPORT_WIDTH;
    const vh = window.innerHeight || DEFAULT_VIEWPORT_HEIGHT;
    const startLeft = floatingPos()?.x ?? rect.left;
    const startTop = floatingPos()?.y ?? rect.top;
    const startWidth = floatingSize()?.width ?? (rect.width > 0 ? rect.width : clampedWidth());
    const startHeight = floatingSize()?.height ?? (rect.height > 0 ? rect.height : 400);
    const startX = e.clientX;
    const startY = e.clientY;
    const minW = Math.min(normalizedMin(), Math.max(200, vw - FLOATING_VIEWPORT_MARGIN));
    const minH = Math.min(FLOATING_MIN_HEIGHT, Math.max(160, vh - FLOATING_VIEWPORT_MARGIN));
    const maxW = Math.max(minW, vw - FLOATING_VIEWPORT_MARGIN);
    const maxH = Math.max(minH, vh - FLOATING_VIEWPORT_MARGIN);

    setFloatingPos({ x: Math.round(startLeft), y: Math.round(startTop) });
    setFloatingSize({ width: Math.round(startWidth), height: Math.round(startHeight) });
    setIsFloatingResizing(true);

    const endFloatingResize = (): void => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      setIsFloatingResizing(false);
      stopFloatingResize = undefined;
    };

    const onMove = (ev: PointerEvent): void => {
      if (ev.pointerId !== activePointerId) {
        return;
      }
      if (!Number.isFinite(ev.clientX) || !Number.isFinite(ev.clientY)) {
        return;
      }
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      let nextLeft = startLeft;
      let nextTop = startTop;
      let nextWidth = startWidth;
      let nextHeight = startHeight;

      if (dir.includes("e")) {
        const limitW = Math.min(maxW, Math.max(minW, vw - startLeft));
        nextWidth = Math.min(Math.max(startWidth + dx, minW), limitW);
      } else if (dir.includes("w")) {
        const limitW = Math.min(maxW, Math.max(minW, startLeft + startWidth));
        nextWidth = Math.min(Math.max(startWidth - dx, minW), limitW);
        nextLeft = startLeft + (startWidth - nextWidth);
      }

      if (dir.includes("s")) {
        const limitH = Math.min(maxH, Math.max(minH, vh - startTop));
        nextHeight = Math.min(Math.max(startHeight + dy, minH), limitH);
      } else if (dir.includes("n")) {
        const limitH = Math.min(maxH, Math.max(minH, startTop + startHeight));
        nextHeight = Math.min(Math.max(startHeight - dy, minH), limitH);
        nextTop = startTop + (startHeight - nextHeight);
      }

      setFloatingPos({ x: Math.round(nextLeft), y: Math.round(nextTop) });
      setFloatingSize({ width: Math.round(nextWidth), height: Math.round(nextHeight) });
    };

    const onUp = (ev: PointerEvent): void => {
      if (ev.pointerId !== activePointerId) {
        return;
      }
      endFloatingResize();
    };

    const onCancel = (ev: PointerEvent): void => {
      if (ev.pointerId !== activePointerId) {
        return;
      }
      endFloatingResize();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    stopFloatingResize = endFloatingResize;
  };

  const contextValue: SidebarContextValue = {
    side,
    mode,
    width: clampedWidth,
    collapsed: isCollapsed,
    poppedOut: isPoppedOut,
    popOutEnabled,
    popOutProgress,
    popOut,
    dock,
    setCollapsed,
  };

  const desktopWidthClass = (): string => {
    if (showCollapsedRail()) {
      return "w-11";
    }
    const isChatVar = widthCssVar() === CHAT_WIDTH_CSS_VAR;
    if (desktopBreakpoint() === "lg") {
      return isChatVar
        ? "lg:w-[var(--pelen-chat-width)] lg:transition-[width] lg:duration-[var(--pelen-chat-transition-duration,200ms)] lg:ease-[var(--ease-out-expo)] data-[resizing]:transition-none motion-reduce:transition-none"
        : "lg:w-[var(--pelen-sidebar-width)] lg:transition-[width] lg:duration-[var(--pelen-sidebar-transition-duration,200ms)] lg:ease-[var(--ease-out-expo)] data-[resizing]:transition-none motion-reduce:transition-none";
    }
    return isChatVar
      ? "md:w-[var(--pelen-chat-width)] md:transition-[width] md:duration-[var(--pelen-chat-transition-duration,200ms)] md:ease-[var(--ease-out-expo)] data-[resizing]:transition-none motion-reduce:transition-none"
      : "md:w-[var(--pelen-sidebar-width)] md:transition-[width] md:duration-[var(--pelen-sidebar-transition-duration,200ms)] md:ease-[var(--ease-out-expo)] data-[resizing]:transition-none motion-reduce:transition-none";
  };

  const dockedAsideClass = (): string => {
    const currentSide = side();
    const currentMode = mode();
    const isLg = desktopBreakpoint() === "lg";
    const borderClass = currentSide === "left" ? "border-r border-border" : "border-l border-border";

    if (currentMode === "inline") {
      return cn(
        "group/sidebar relative flex flex-col bg-background outline-none",
        isLg ? "lg:shrink-0" : "md:shrink-0",
        borderClass,
        showCollapsedRail() ? "w-11 shrink-0" : "w-full",
        desktopWidthClass(),
        props.class,
      );
    }

    const slideAnim = hasPoppedOutOnce()
      ? undefined
      : currentSide === "left"
        ? "animate-[pelen-slide-in-left_200ms_var(--ease-out-expo)] motion-reduce:animate-none"
        : "animate-[pelen-slide-in-right_200ms_var(--ease-out-expo)] motion-reduce:animate-none";

    const shadowClass =
      currentMode === "push"
        ? isLg
          ? "shadow-xl lg:shadow-none"
          : "shadow-xl md:shadow-none"
        : "shadow-xl";

    return cn(
      "group/sidebar fixed top-0 z-40 flex h-dvh flex-col bg-background outline-none",
      currentSide === "left" ? "left-0" : "right-0",
      showCollapsedRail() ? "w-11" : "w-full",
      borderClass,
      slideAnim,
      desktopWidthClass(),
      shadowClass,
      props.class,
    );
  };

  const poppedOutAsideClass = (): string =>
    cn(
      "group/sidebar fixed z-[51] flex flex-col overflow-hidden border border-border bg-background shadow-2xl ring-1 ring-border/60 outline-none w-[var(--pelen-sidebar-popup-width,fit-content)] min-w-[var(--pelen-sidebar-popup-min-width,min(92vw,24rem))] max-w-[var(--pelen-sidebar-popup-max-width,min(92vw,56rem))] h-[var(--pelen-sidebar-popup-height,fit-content)] max-h-[var(--pelen-sidebar-popup-max-height,min(86dvh,48rem))] rounded-[var(--pelen-sidebar-popup-radius,var(--radius-xl,0.75rem))]",
      floatingPos() === null ? "inset-0 m-auto" : "left-0 top-0",
      isFloatingDragging() && "will-change-transform select-none transition-none",
      isFloatingResizing() && "select-none transition-none",
      isDockZoneActive() && "ring-2 ring-primary/60",
      popOutOptions().popupClass,
    );

  const asideStyle = (): JSX.CSSProperties | undefined => {
    if (isPoppedOut()) {
      const pos = floatingPos();
      const size = floatingSize();
      if (pos === null && size === null) {
        return popOutOptions().popupStyle;
      }
      const next: JSX.CSSProperties = {
        ...popOutOptions().popupStyle,
      };
      if (pos !== null) {
        next.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;
      }
      if (size !== null) {
        next.width = `${size.width}px`;
        next.height = `${size.height}px`;
        next["max-width"] = "100vw";
        next["max-height"] = "100dvh";
      }
      return next;
    }
    const cssVar = widthCssVar();
    const next: JSX.CSSProperties = {
      ...props.style,
      [cssVar]: `${clampedWidth()}px`,
    };
    if (cssVar !== DEFAULT_WIDTH_CSS_VAR && cssVar !== CHAT_WIDTH_CSS_VAR) {
      next[DEFAULT_WIDTH_CSS_VAR] = `${clampedWidth()}px`;
    }
    const stretch = pullStretch();
    if (stretch > 0 && !showCollapsedRail()) {
      const roundedStretch = Math.round(stretch * 100) / 100;
      next["--pelen-sidebar-stretch"] = `${roundedStretch}px`;
      if (isDesktop()) {
        next.width = `${Math.round((clampedWidth() + roundedStretch) * 100) / 100}px`;
      }
    }
    return next;
  };

  const isPulling = (): boolean => popOutProgress() > 0 && !isPoppedOut();
  const isArmed = (): boolean => isPulling() && popOutProgress() >= 0.85;

  const ariaLabel = (): string | undefined =>
    props.labelledBy ? undefined : (props.label ?? t().sidebar);

  const defaultCollapsedRail = (): JSX.Element => (
    <div class="flex h-full flex-col items-center py-2.5">
      <IconButton
        label={t().expandSidebar}
        variant="ghost"
        onClick={() => setCollapsed(false)}
      >
        <Show
          when={side() === "left"}
          fallback={<IconPanelLeftOpen size={16} class="rotate-180" />}
        >
          <IconPanelLeftOpen size={16} />
        </Show>
      </IconButton>
    </div>
  );

  return (
    <Show when={isOpen()}>
      <SidebarContext.Provider value={contextValue}>
        <Show when={isPoppedOut() && popOutOptions().backdrop}>
          <div
            data-sidebar-backdrop=""
            aria-hidden="true"
            onClick={onBackdropClick}
            class={cn(
              "fixed inset-0 z-50 bg-background/60 backdrop-blur-sm animate-[pelen-fade-in_180ms_ease-out] motion-reduce:animate-none",
              popOutOptions().backdropClass,
            )}
          />
        </Show>
        <Show when={isPoppedOut() && isDockZoneActive()}>
          <div
            data-sidebar-dock-zone=""
            data-side={side()}
            aria-hidden="true"
            class={cn(
              "pointer-events-none fixed inset-y-0 z-50 w-16 transition-opacity duration-150 motion-reduce:transition-none",
              side() === "left"
                ? "left-0 bg-gradient-to-r from-primary/25 via-primary/10 to-transparent"
                : "right-0 bg-gradient-to-l from-primary/25 via-primary/10 to-transparent",
            )}
          >
            <div
              class={cn(
                "absolute inset-y-2 w-1 rounded-full bg-primary/80 shadow-[0_0_20px_color-mix(in_oklab,var(--primary)_70%,transparent)]",
                side() === "left" ? "left-1" : "right-1",
              )}
            />
          </div>
        </Show>
        <div
          ref={(el) => (asideEl = el)}
          role={isPoppedOut() ? "dialog" : "complementary"}
          aria-modal={isPoppedOut() && popOutOptions().backdrop ? "true" : undefined}
          aria-label={ariaLabel()}
          aria-labelledby={props.labelledBy}
          data-side={side()}
          data-mode={mode()}
          data-collapsed={showCollapsedRail() ? "true" : undefined}
          data-resizing={isActivelyResizing() ? "true" : undefined}
          data-popped-out={isPoppedOut() ? "true" : undefined}
          data-popout-pulling={isPulling() ? "true" : undefined}
          data-popout-armed={isArmed() ? "true" : undefined}
          data-floating-dragging={isFloatingDragging() ? "true" : undefined}
          data-floating-resizing={isFloatingResizing() ? "true" : undefined}
          data-floating-resizable={isPoppedOut() && popOutOptions().resizable ? "true" : undefined}
          data-dock-zone={isDockZoneActive() ? "true" : undefined}
          tabindex={-1}
          onPointerDown={onFloatingPointerDown}
          class={isPoppedOut() ? poppedOutAsideClass() : dockedAsideClass()}
          style={asideStyle()}
        >
          <Show when={showSeparator()}>
            <div
              ref={(el) => (separatorEl = el)}
              role="separator"
              aria-label={props.resizeLabel ?? t().resizeSidebar}
              aria-orientation="vertical"
              aria-valuemin={normalizedMin()}
              aria-valuemax={maxAllowed()}
              aria-valuenow={clampedWidth()}
              aria-keyshortcuts={popOutEnabled() ? "Enter Space" : undefined}
              tabindex={0}
              onPointerDown={onPointerDown}
              onKeyDown={onSeparatorKeyDown}
              onDblClick={() => commitWidth(defaultWidth())}
              class={cn(
                "group absolute inset-y-0 z-10 hidden w-2 cursor-col-resize touch-none select-none items-center justify-center transition-colors hover:bg-primary/20 focus-visible:bg-primary/30 focus-visible:outline-none motion-reduce:transition-none",
                desktopBreakpoint() === "lg" ? "lg:flex" : "md:flex",
                side() === "left" ? "right-0 translate-x-1/2" : "left-0 -translate-x-1/2",
                isPulling() &&
                  "bg-primary/30 shadow-[0_0_16px_color-mix(in_oklab,var(--primary)_45%,transparent)]",
                isArmed() &&
                  "bg-primary/50 shadow-[0_0_22px_color-mix(in_oklab,var(--primary)_65%,transparent)]",
              )}
            >
              <IconGrip
                size={14}
                class={cn(
                  "text-muted-foreground/60 transition-colors group-hover:text-foreground group-focus-visible:text-foreground motion-reduce:transition-none",
                  isPulling() && "text-primary",
                )}
              />
            </div>
          </Show>

          <Show when={showDockButton()}>
            <div
              data-sidebar-popup-header=""
              data-sidebar-drag-handle=""
              class="group/drag relative flex shrink-0 cursor-grab select-none touch-none items-center justify-between gap-2 border-b border-border/70 bg-muted/30 px-3 py-1.5 active:cursor-grabbing"
            >
              <div class="flex min-w-0 items-center gap-1.5">
                <IconGrip
                  size={14}
                  class="shrink-0 text-muted-foreground/60 transition-colors group-hover/drag:text-foreground motion-reduce:transition-none"
                />
                <Show when={props.label}>
                  <span class="truncate text-xs font-medium text-muted-foreground">
                    {props.label}
                  </span>
                </Show>
              </div>
              <span
                aria-hidden="true"
                class="pointer-events-none absolute left-1/2 top-1/2 h-1 w-9 -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted-foreground/30 transition-colors group-hover/drag:bg-muted-foreground/50 motion-reduce:transition-none"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-sidebar-dock-button=""
                aria-label={t().dockSidebar}
                onClick={dock}
                class="h-8 shrink-0 gap-1.5 px-2 text-xs"
              >
                <Show
                  when={side() === "left"}
                  fallback={<IconPanelLeftClose size={14} class="rotate-180" />}
                >
                  <IconPanelLeftClose size={14} />
                </Show>
                <span>{t().dockSidebar}</span>
              </Button>
            </div>
          </Show>

          <Show when={showCollapsedRail()} fallback={props.children}>
            {props.collapsedContent !== undefined ? props.collapsedContent : defaultCollapsedRail()}
          </Show>

          <Show when={isPoppedOut() && popOutOptions().resizable}>
            <div
              data-sidebar-resize-handle="n"
              aria-hidden="true"
              onPointerDown={(e) => startFloatingResize("n", e)}
              class="absolute inset-x-3 top-0 z-20 h-1.5 cursor-ns-resize touch-none select-none"
            />
            <div
              data-sidebar-resize-handle="s"
              aria-hidden="true"
              onPointerDown={(e) => startFloatingResize("s", e)}
              class="absolute inset-x-3 bottom-0 z-20 h-1.5 cursor-ns-resize touch-none select-none"
            />
            <div
              data-sidebar-resize-handle="w"
              aria-hidden="true"
              onPointerDown={(e) => startFloatingResize("w", e)}
              class="absolute inset-y-3 left-0 z-20 w-1.5 cursor-ew-resize touch-none select-none"
            />
            <div
              data-sidebar-resize-handle="e"
              aria-hidden="true"
              onPointerDown={(e) => startFloatingResize("e", e)}
              class="absolute inset-y-3 right-0 z-20 w-1.5 cursor-ew-resize touch-none select-none"
            />
            <div
              data-sidebar-resize-handle="nw"
              aria-hidden="true"
              onPointerDown={(e) => startFloatingResize("nw", e)}
              class="absolute left-0 top-0 z-30 size-3 cursor-nwse-resize touch-none select-none"
            />
            <div
              data-sidebar-resize-handle="ne"
              aria-hidden="true"
              onPointerDown={(e) => startFloatingResize("ne", e)}
              class="absolute right-0 top-0 z-30 size-3 cursor-nesw-resize touch-none select-none"
            />
            <div
              data-sidebar-resize-handle="sw"
              aria-hidden="true"
              onPointerDown={(e) => startFloatingResize("sw", e)}
              class="absolute bottom-0 left-0 z-30 size-3 cursor-nesw-resize touch-none select-none"
            />
            <div
              data-sidebar-resize-handle="se"
              aria-hidden="true"
              onPointerDown={(e) => startFloatingResize("se", e)}
              class="absolute bottom-0 right-0 z-30 flex size-4 cursor-nwse-resize touch-none select-none items-end justify-end p-0.5 text-muted-foreground/50 transition-colors hover:text-foreground motion-reduce:transition-none"
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <path
                  d="M9 1L1 9M9 5L5 9"
                  stroke="currentColor"
                  stroke-width="1.25"
                  stroke-linecap="round"
                />
              </svg>
            </div>
          </Show>
        </div>
      </SidebarContext.Provider>
    </Show>
  );
}
