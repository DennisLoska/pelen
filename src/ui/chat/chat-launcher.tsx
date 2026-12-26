import { createEffect, createMemo, on, onCleanup, Show, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconMessage } from "../icons.js";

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
  /** Additional classes merged onto the button. */
  class?: string;
}

const LAUNCHER_INSET_PROP = "--pelen-launcher-inset";
const LAUNCHER_INSET_VALUE = "4rem";

const activeLauncherInsets = new Map<symbol, string>();

const ZERO_UNITLESS_RE = /^[+-]?(?:0(?:\.0+)?|\.0+)$/;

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

/**
 * Floating round button in the bottom-right corner that opens the chat.
 * It hides while the chat is open and takes focus back when the chat closes.
 *
 * @remarks
 * Composes `--pelen-bottom-nav-inset` (published by {@link MobileBottomNav}) and optional
 * `bottomOffset` so it clears sticky mobile footers automatically. On desktop (`>= 48rem`),
 * also clears `--pelen-chat-inset` published by a push-mode {@link ChatSidebar}. While visible
 * it sets `--pelen-launcher-inset` on the document root so {@link Toaster} and page content stay clear.
 * @example
 * ```tsx
 * import { ChatLauncher } from "@pelen/kit/ui";
 * import { createSignal } from "solid-js";
 *
 * const [open, setOpen] = createSignal(false);
 * const view = <ChatLauncher open={open()} onOpen={() => setOpen(true)} />;
 * ```
 */
export function ChatLauncher(props: ChatLauncherProps): JSX.Element {
  const ui = usePelenUi();
  let disposed = false;
  let buttonEl: HTMLButtonElement | undefined;
  onCleanup(() => {
    disposed = true;
  });

  const isVisible = (): boolean => !props.open && !props.hidden;
  const resolvedOffset = createMemo(() => normalizeBottomOffset(props.bottomOffset));
  const launcherInsetValue = createMemo(() => {
    const offset = resolvedOffset();
    return offset ? `calc(${LAUNCHER_INSET_VALUE} + ${offset})` : LAUNCHER_INSET_VALUE;
  });

  createEffect(() => {
    if (!isVisible() || typeof document === "undefined") {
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

  const buttonStyle = createMemo((): JSX.CSSProperties | undefined => {
    const offset = resolvedOffset();
    return offset ? { "--pelen-launcher-offset": offset } : undefined;
  });

  // Created once and re-inserted, so focus returns to the same element the user pressed.
  const button = (
    <button
      ref={(el) => (buttonEl = el)}
      type="button"
      aria-label={props.label ?? ui.messages().chat.openAssistant}
      onClick={() => props.onOpen()}
      style={buttonStyle()}
      class={cn(
        "fixed right-4 md:right-[calc(1rem+var(--pelen-chat-inset,0px))] bottom-[calc(1rem+var(--pelen-bottom-nav-inset,0px)+var(--pelen-launcher-offset,0px))] z-40 inline-flex size-12 cursor-pointer items-center justify-center rounded-full shadow-lg",
        "bg-primary text-primary-foreground transition-[transform,right] duration-[var(--pelen-chat-transition-duration,200ms)] ease-[var(--ease-out-expo)] hover:scale-105 hover:bg-primary/90 active:scale-95",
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
        if (prev === true && !open && !props.hidden) {
          queueMicrotask(() => {
            if (!disposed && !props.open) {
              buttonEl?.focus();
            }
          });
        }
      },
    ),
  );

  return <Show when={isVisible()}>{button}</Show>;
}
