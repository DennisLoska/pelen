import { createMemo, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconMaximize, IconPanelLeftClose, IconPlus, IconX } from "../icons.js";
import { IconButton } from "../primitives/icon-button.js";
import {
  clampSidebarWidth,
  Sidebar,
  useSidebar,
  type SidebarPopOutOptions,
} from "../shell/sidebar.js";
import type { ShellLink } from "../shell/sidebar-nav.js";
import { ChatRendererScope, type ChatRendererProps } from "./chat-renderers.js";

/** Desktop presentation mode for {@link ChatSidebar} (`>= 48rem`, Tailwind `md`). */
export type ChatSidebarMode = "overlay" | "push";

/** Props for {@link ChatSidebar}. */
export interface ChatSidebarProps extends ChatRendererProps {
  /** Whether the sidebar is shown; renders nothing while `false`. */
  open: boolean;
  /** Called by the close button and an unhandled Escape key. */
  onClose: () => void;
  /**
   * Desktop presentation mode (`>= 48rem`):
   * - `"overlay"` (default): fixed right drawer floating above page content with a drop shadow.
   * - `"push"`: docks alongside page content with a crisp left border and publishes `--pelen-chat-inset`
   *   on `document.documentElement` so {@link AppShell}, {@link Toaster}, and custom full-screen views
   *   shift left in sync. Falls back to a full-width overlay drawer below `48rem`.
   * @default "overlay"
   */
  mode?: ChatSidebarMode;
  /**
   * Publishes `--pelen-chat-inset` on `document.documentElement` while open on desktop in `"push"` mode.
   * Set to `false` for embedded previews that manage layout locally via `onWidthChange`.
   * @default true
   */
  publishInset?: boolean;
  /** Called with the active clamped width in pixels on mount and whenever the width changes. */
  onWidthChange?: (width: number) => void;
  /** Header text and accessible name of the landmark. @default "Assistant" */
  title?: string;
  /** Shows an "Open full page" link to this href in the header. */
  expandHref?: string;
  /** Custom router link component for `expandHref`. Defaults to a native `<a>`. */
  link?: ShellLink;
  /** Shows a "New chat" button in the header. */
  onNewChat?: () => void;
  /** Minimum width in pixels. @default 340 */
  minWidth?: number;
  /** Maximum width in pixels, capped at 75% of the viewport subject to `minWidth`. @default 760 */
  maxWidth?: number;
  /** Initial width in pixels when nothing is stored, and the double-click reset target. @default 420 */
  defaultWidth?: number;
  /** `localStorage` key persisting the chosen width. @default "pelen-chat-width" */
  storageKey?: string;
  /**
   * Opt-in pull-to-pop-out behavior allowing the user to pull past `maxWidth` (or press Enter/Space
   * on the resize handle) to morph the chat sidebar into a centered floating dialog window.
   * @default false
   */
  popOut?: boolean | SidebarPopOutOptions;
  /** Controlled popped-out state (applies when `popOut` is enabled). */
  poppedOut?: boolean;
  /** Initial popped-out state for uncontrolled pop-out. @default false */
  defaultPoppedOut?: boolean;
  /** Called with the next popped-out state whenever it changes. */
  onPoppedOutChange?: (poppedOut: boolean) => void;
  /** Additional classes merged onto the docked sidebar container. */
  class?: string;
  /** Sidebar content, typically a `ChatPanel variant="drawer"`. */
  children: JSX.Element;
}

const DEFAULT_MIN_WIDTH = 340;
const DEFAULT_MAX_WIDTH = 760;
const DEFAULT_WIDTH = 420;
const DEFAULT_STORAGE_KEY = "pelen-chat-width";
const CHAT_INSET_PROP = "--pelen-chat-inset";
const CHAT_WIDTH_PROP = "--pelen-chat-width";
const CHAT_RESIZING_ATTR = "pelenChatResizing";
const CHAT_POPUP_DEFAULT_CLASS =
  "w-[var(--pelen-sidebar-popup-width,min(92vw,44rem))] h-[var(--pelen-sidebar-popup-height,min(84dvh,46rem))]";

/**
 * Clamps a sidebar width (rounded to whole pixels) between `min` and
 * `max(min, min(max, floor(0.75 * viewportWidth)))`. `NaN` clamps to `min`,
 * while positive and negative infinity clamp to the upper and lower bounds.
 *
 * @param width - Requested width in pixels.
 * @param min - Minimum width in pixels; non-finite values fall back to `340`.
 * @param max - Maximum width in pixels; non-finite values fall back to `760`.
 * @param viewportWidth - Current viewport width in pixels; non-finite values fall back to `1280`.
 * @returns The clamped, rounded width in pixels.
 * @example
 * ```ts
 * import { clampChatWidth } from "@pelen/kit/ui";
 *
 * clampChatWidth(900, 340, 760, 1280); // 760
 * clampChatWidth(900, 340, 760, 800); // 600 (75% of the viewport)
 * clampChatWidth(200, 340, 760, 1280); // 340
 * ```
 */
export function clampChatWidth(
  width: number,
  min: number,
  max: number,
  viewportWidth: number,
): number {
  const safeMin = Number.isFinite(min) ? min : DEFAULT_MIN_WIDTH;
  const safeMax = Number.isFinite(max) ? max : DEFAULT_MAX_WIDTH;
  return clampSidebarWidth(width, safeMin, safeMax, viewportWidth, 0.75);
}

const DefaultLink: ShellLink = (props) => <a {...props} />;

function ChatSidebarChrome(props: {
  title: string;
  expandHref?: string;
  link?: ShellLink;
  onNewChat?: () => void;
  onClose: () => void;
  hideDockButton: boolean;
  rendererOptions: ChatRendererProps;
  children: JSX.Element;
}): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().chat;
  const shellT = () => ui.messages().shell;
  const sidebar = useSidebar();

  const expandLink = (): JSX.Element => {
    const href = props.expandHref;
    if (href === undefined) {
      return undefined;
    }
    const Link = props.link ?? DefaultLink;
    return (
      <Link
        href={href}
        class="inline-flex size-8 items-center justify-center rounded-md text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <IconMaximize />
        <span class="sr-only">{t().openFullPage}</span>
      </Link>
    );
  };

  return (
    <>
      <div
        data-sidebar-drag-handle=""
        class={cn(
          "flex h-12 shrink-0 items-center gap-1 border-b border-border px-3",
          sidebar?.poppedOut() && "cursor-grab select-none touch-none active:cursor-grabbing",
        )}
      >
        <h2 class="truncate text-sm font-semibold text-foreground">{props.title}</h2>
        <div class="ml-auto flex items-center gap-1">
          <Show when={sidebar?.poppedOut() && !props.hideDockButton}>
            <IconButton
              label={shellT().dockSidebar}
              variant="ghost"
              onClick={() => sidebar?.dock()}
            >
              <IconPanelLeftClose size={16} class="rotate-180" />
            </IconButton>
          </Show>
          <Show when={props.onNewChat}>
            <IconButton label={t().newChat} variant="ghost" onClick={() => props.onNewChat?.()}>
              <IconPlus />
            </IconButton>
          </Show>
          {expandLink()}
          <IconButton label={t().closeAssistant} variant="ghost" onClick={() => props.onClose()}>
            <IconX />
          </IconButton>
        </div>
      </div>
      <div class="flex min-h-0 flex-1 flex-col">
        <ChatRendererScope options={props.rendererOptions}>{props.children}</ChatRendererScope>
      </div>
    </>
  );
}

/**
 * Renders the Chat Sidebar as a right-docked, horizontally resizable complementary landmark built on {@link Sidebar}.
 *
 * Supports two desktop modes: `"overlay"` (default) floats above the page with a shadow,
 * while `"push"` docks alongside page content with a crisp left border and publishes
 * `--pelen-chat-inset` on `document.documentElement` so {@link AppShell}, {@link Toaster},
 * and custom full-screen views shift left in sync on `>= 48rem` viewports (falling back
 * to a full-width overlay below `48rem`). Opt-in `popOut` enables pulling past `maxWidth`
 * to morph the sidebar into a centered floating dialog window without losing chat state.
 *
 * Descendant chat surfaces inherit its {@link ChatRendererProps}, including the
 * action handler and opt-in `showUsage` (default `false`), without duplicating the
 * compact session usage summary rendered by a nested {@link ChatPanel}. The left-edge
 * separator resizes by pointer drag or arrow keys (Shift for larger steps, Home/End
 * for the bounds, double-click to reset) and the sidebar saves the chosen width when
 * `localStorage` is writable.
 *
 * @remarks Browser-oriented: reads `window.innerWidth`, `window.matchMedia`, and `localStorage`
 * when available and falls back to a 1280px desktop viewport and an unpersisted width when they
 * are missing or blocked.
 * @example
 * ```tsx
 * import { ChatLauncher, ChatPanel, ChatSidebar, createPelenChat } from "@pelen/kit/ui";
 * import type { ChatTransport } from "@pelen/kit/chat";
 * import { createSignal } from "solid-js";
 *
 * declare const transport: ChatTransport;
 *
 * export function Assistant() {
 *   const [open, setOpen] = createSignal(false);
 *   const chat = createPelenChat({ transport });
 *   return (
 *     <>
 *       <ChatLauncher open={open()} onOpen={() => setOpen(true)} />
 *       <ChatSidebar open={open()} mode="push" onClose={() => setOpen(false)} onNewChat={() => chat.reset()}
 *         renderers={{ "app.status": part => <span>{String(part.data)}</span> }}>
 *         <ChatPanel chat={chat} variant="drawer" />
 *       </ChatSidebar>
 *     </>
 *   );
 * }
 * ```
 */
export function ChatSidebar(props: ChatSidebarProps): JSX.Element {
  const ui = usePelenUi();
  const t = () => ui.messages().chat;
  const title = (): string => props.title ?? t().assistantTitle;
  const hideDockButton = (): boolean =>
    typeof props.popOut === "object" && props.popOut !== null && Boolean(props.popOut.hideDockButton);

  const resolvedPopOut = createMemo((): boolean | SidebarPopOutOptions => {
    if (!props.popOut) {
      return false;
    }
    const userOpts: SidebarPopOutOptions =
      typeof props.popOut === "object" && props.popOut !== null ? props.popOut : {};
    return {
      ...userOpts,
      hideDockButton: true,
      popupClass: cn(CHAT_POPUP_DEFAULT_CLASS, userOpts.popupClass),
    };
  });

  const minWidth = createMemo(() =>
    typeof props.minWidth === "number" && Number.isFinite(props.minWidth)
      ? props.minWidth
      : DEFAULT_MIN_WIDTH,
  );
  const maxWidth = createMemo(() =>
    typeof props.maxWidth === "number" && Number.isFinite(props.maxWidth)
      ? props.maxWidth
      : DEFAULT_MAX_WIDTH,
  );
  const defaultWidth = createMemo(() =>
    typeof props.defaultWidth === "number" && Number.isFinite(props.defaultWidth)
      ? props.defaultWidth
      : DEFAULT_WIDTH,
  );

  return (
    <Sidebar
      open={props.open}
      onClose={props.onClose}
      side="right"
      mode={props.mode ?? "overlay"}
      label={title()}
      resizeLabel={t().resizeAssistant}
      minWidth={minWidth()}
      maxWidth={maxWidth()}
      defaultWidth={defaultWidth()}
      storageKey={props.storageKey ?? DEFAULT_STORAGE_KEY}
      onWidthChange={props.onWidthChange}
      widthCssVar={CHAT_WIDTH_PROP}
      insetCssVar={props.publishInset === false ? undefined : CHAT_INSET_PROP}
      resizingDataAttr={CHAT_RESIZING_ATTR}
      autoFocus
      closeOnEscape
      popOut={resolvedPopOut()}
      poppedOut={props.poppedOut}
      defaultPoppedOut={props.defaultPoppedOut}
      onPoppedOutChange={props.onPoppedOutChange}
      class={props.class}
    >
      <ChatSidebarChrome
        title={title()}
        expandHref={props.expandHref}
        link={props.link}
        onNewChat={props.onNewChat}
        onClose={props.onClose}
        hideDockButton={hideDockButton()}
        rendererOptions={props}
      >
        {props.children}
      </ChatSidebarChrome>
    </Sidebar>
  );
}
