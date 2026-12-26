import { useDialogContext, type DialogContentOptions } from "@kobalte/core/dialog";
import { children, createComputed, createContext, onCleanup, splitProps, type Accessor, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { isNativelyDisabled } from "./touch-target.js";

/**
 * Portal container provided by an enclosing modal dialog or sheet surface so nested popovers
 * stay inside the dialog's accessibility and focus scope instead of being hidden by `ariaHideOutside`.
 */
export const DialogPortalContainerContext = createContext<Accessor<HTMLElement | undefined>>(
  () => undefined,
);

/** Shared focus and dismissal options for Dialog and Sheet content surfaces. */
export interface DialogDismissibleContentProps {
  /** CSS selector or element getter focused when the overlay opens. */
  initialFocus?: string | (() => HTMLElement | null | undefined);
  /** Allows Escape and outside pointer dismissal when `true`. */
  dismissible?: boolean;
  /** Called when focus moves into the overlay on open. */
  onOpenAutoFocus?: DialogContentOptions["onOpenAutoFocus"];
  /** Called when focus restores after the overlay closes. */
  onCloseAutoFocus?: DialogContentOptions["onCloseAutoFocus"];
  /** Called when Escape is pressed while the overlay is open. */
  onEscapeKeyDown?: DialogContentOptions["onEscapeKeyDown"];
  /** Called when a pointer interaction starts outside the overlay. */
  onPointerDownOutside?: DialogContentOptions["onPointerDownOutside"];
  /** Called when a pointer or focus interaction occurs outside the overlay. */
  onInteractOutside?: DialogContentOptions["onInteractOutside"];
}

/** Handlers forwarded to Kobalte's `Dialog.Content` for focus restoration, initial focus and dismissal control. */
export function createDialogContentBehavior(
  props: DialogDismissibleContentProps,
): Pick<
  DialogContentOptions,
  | "onOpenAutoFocus"
  | "onCloseAutoFocus"
  | "onEscapeKeyDown"
  | "onPointerDownOutside"
  | "onInteractOutside"
> {
  const context = useDialogContext();
  let opener: HTMLElement | undefined;
  let focusTimer: ReturnType<typeof setTimeout> | undefined;

  const clearFocusTimer = () => {
    if (focusTimer !== undefined) {
      clearTimeout(focusTimer);
      focusTimer = undefined;
    }
  };

  createComputed<boolean>((wasOpen) => {
    const isOpen = context.isOpen();
    if (isOpen && !wasOpen && typeof document !== "undefined") {
      const active = document.activeElement;
      opener = active instanceof HTMLElement && active !== document.body ? active : undefined;
    }
    return isOpen;
  }, false);

  onCleanup(clearFocusTimer);

  return {
    onOpenAutoFocus: (event) => {
      props.onOpenAutoFocus?.(event);
      if (event.defaultPrevented || props.initialFocus === undefined) return;
      const content = event.currentTarget;
      if (!(content instanceof HTMLElement)) return;
      event.preventDefault();
      clearFocusTimer();
      const target = props.initialFocus;
      focusTimer = setTimeout(() => {
        focusTimer = undefined;
        if (!content.isConnected) return;
        const resolved =
          typeof target === "function"
            ? target()
            : (content.querySelector(target) ?? document.querySelector(target));
        const element =
          resolved instanceof HTMLElement && resolved.isConnected && !isNativelyDisabled(resolved)
            ? resolved
            : undefined;
        if (element) {
          element.focus({ preventScroll: true });
        }
        if (!element || document.activeElement !== element) {
          content.focus({ preventScroll: true });
        }
      }, 0);
    },
    onCloseAutoFocus: (event) => {
      clearFocusTimer();
      const target = opener;
      opener = undefined;
      props.onCloseAutoFocus?.(event);
      if (event.defaultPrevented || context.triggerRef() || !target?.isConnected) return;
      const active =
        document.activeElement instanceof HTMLElement &&
        document.activeElement !== document.body &&
        document.activeElement !== document.documentElement
          ? document.activeElement
          : undefined;
      const content =
        event.currentTarget instanceof HTMLElement ? event.currentTarget : context.contentRef();
      if (active && (!content || !content.contains(active))) return;
      event.preventDefault();
      target.focus({ preventScroll: true });
    },
    onEscapeKeyDown: (event) => {
      props.onEscapeKeyDown?.(event);
      if (props.dismissible === false) {
        event.preventDefault();
      }
    },
    onPointerDownOutside: (event) => {
      props.onPointerDownOutside?.(event);
      if (props.dismissible === false) {
        event.preventDefault();
      }
    },
    onInteractOutside: (event) => {
      props.onInteractOutside?.(event);
      if (props.dismissible === false) {
        event.preventDefault();
      }
    },
  };
}

function hasNonEmptyAttribute(element: Element, attribute: string): boolean {
  const value = element.getAttribute(attribute);
  return value !== null && value.trim().length > 0;
}

function hasAccessibleNode(node: unknown): boolean {
  if (node === null || node === undefined || typeof node === "boolean") return false;
  if (typeof node === "string") return node.trim().length > 0;
  if (typeof node === "number") return true;
  if (Array.isArray(node)) return node.some(hasAccessibleNode);
  if (typeof Node === "undefined" || !(node instanceof Node)) return false;
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? "").trim().length > 0;
  }
  if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
    return Array.from(node.childNodes).some(hasAccessibleNode);
  }
  if (typeof Element !== "undefined" && node instanceof Element) {
    if (node.getAttribute("aria-hidden") === "true") return false;
    if (
      hasNonEmptyAttribute(node, "aria-label") ||
      hasNonEmptyAttribute(node, "aria-labelledby") ||
      hasNonEmptyAttribute(node, "title") ||
      hasNonEmptyAttribute(node, "alt")
    ) {
      return true;
    }
    return Array.from(node.childNodes).some(hasAccessibleNode);
  }
  return false;
}

function hasAccessibleContent(nodes: readonly unknown[]): boolean {
  return nodes.some(hasAccessibleNode);
}

/** Native button that closes the enclosing Kobalte dialog and preserves accessible naming from children. */
export function DialogCloseButtonBase(
  props: JSX.ButtonHTMLAttributes<HTMLButtonElement>,
): JSX.Element {
  const ui = usePelenUi();
  const context = useDialogContext();
  const [local, rest] = splitProps(props, ["aria-label", "children", "class", "onClick", "type"]);
  const resolved = children(() => local.children);
  const hasLabelledBy = () =>
    typeof rest["aria-labelledby"] === "string" && rest["aria-labelledby"].trim().length > 0;
  const fallbackAriaLabel = () =>
    local["aria-label"] ??
    (hasLabelledBy() || hasAccessibleContent(resolved.toArray())
      ? undefined
      : ui.messages().primitives.close);
  const handleClick: JSX.EventHandler<HTMLButtonElement, MouseEvent> = (event) => {
    const handler = local.onClick;
    if (typeof handler === "function") {
      handler(event);
    } else if (Array.isArray(handler)) {
      handler[0](handler[1], event);
    }
    context.close();
  };
  return (
    <button
      type={local.type ?? "button"}
      aria-label={fallbackAriaLabel()}
      class={cn(local.class) || undefined}
      onClick={handleClick}
      {...rest}
    >
      {resolved()}
    </button>
  );
}
