import { Toast as KobalteToast, toaster as kobalteToaster } from "@kobalte/core/toast";
import { cva } from "class-variance-authority";
import { Match, mergeProps, Show, splitProps, Switch, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconAlert, IconCheck, IconInfo, IconX } from "../icons.js";

const toastVariants = cva(
  "pointer-events-auto flex w-full items-start justify-between gap-3 rounded-lg border p-4 text-sm shadow-lg transition-all data-[opened]:animate-[pelen-slide-in-bottom_180ms_var(--ease-out-expo)] data-[closed]:animate-[pelen-fade-out_120ms_ease-in_forwards]",
  {
    variants: {
      variant: {
        default: "border-border bg-popover text-popover-foreground",
        success: "border-success/50 bg-popover text-success",
        warning: "border-warning/50 bg-popover text-warning",
        destructive: "border-destructive/50 bg-popover text-destructive",
        info: "border-info/50 bg-popover text-info",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

const TOASTER_PLACEMENTS = {
  "bottom-right":
    "bottom-[calc(1rem+var(--pelen-bottom-nav-inset,0px)+var(--pelen-launcher-inset,0px))] right-4 md:right-[calc(1rem+var(--pelen-chat-inset,0px))] md:max-w-[min(24rem,calc(100vw-var(--pelen-chat-inset,0px)-2rem))] md:transition-[right] md:duration-[var(--pelen-chat-transition-duration,200ms)] md:ease-[var(--ease-out-expo)]",
  "bottom-left": "bottom-[calc(1rem+var(--pelen-bottom-nav-inset,0px))] left-4",
  "top-right":
    "top-4 right-4 md:right-[calc(1rem+var(--pelen-chat-inset,0px))] md:max-w-[min(24rem,calc(100vw-var(--pelen-chat-inset,0px)-2rem))] md:transition-[right] md:duration-[var(--pelen-chat-transition-duration,200ms)] md:ease-[var(--ease-out-expo)]",
  "top-left": "top-4 left-4",
} as const;

/** Semantic tone supported by {@link toast}. */
export type ToastVariant = "default" | "success" | "warning" | "destructive" | "info";

/** Viewport corner where {@link Toaster} anchors its notification stack. */
export type ToasterPlacement = keyof typeof TOASTER_PLACEMENTS;

/** Configuration passed to {@link toast}. */
export interface ToastOptions {
  /** Primary notification heading. */
  title: string;
  /** Optional secondary detail line. @default undefined — only the title is shown. */
  description?: string;
  /** Semantic color tone for the toast surface. @default "default" */
  variant?: ToastVariant;
  /**
   * Auto-dismiss lifetime in milliseconds.
   * @default undefined — falls back to the {@link ToasterProps.duration} of the mounted {@link Toaster} (5000 ms unless overridden).
   */
  duration?: number;
}

/** Props for {@link Toaster}. */
export interface ToasterProps {
  /** Default auto-dismiss duration in milliseconds. @default 5000 */
  duration?: number;
  /** Maximum number of simultaneously visible toasts. @default 5 */
  limit?: number;
  /** Viewport corner anchoring the toast region. @default "bottom-right" */
  placement?: ToasterPlacement;
  /** Additional classes merged onto the fixed toast region. */
  class?: string;
}

/** Callable notification dispatcher paired with `toast.dismiss(id)`. */
export interface ToastFn {
  /** Enqueues a toast notification in {@link Toaster} and returns its id. */
  (opts: ToastOptions): number;
  /** Dismisses an active or queued toast notification by id. */
  dismiss: (id: number) => void;
}

/**
 * Portaled notification region backed by `@kobalte/core/toast`.
 *
 * @example
 * ```tsx
 * import { Button, toast, Toaster } from "@pelen/kit/ui";
 *
 * export function App() {
 *   return (
 *     <>
 *       <Button onClick={() => toast({ title: "Saved", variant: "success" })}>Save</Button>
 *       <Toaster placement="top-right" duration={4000} limit={3} />
 *     </>
 *   );
 * }
 * ```
 */
export function Toaster(props: ToasterProps): JSX.Element {
  const merged = mergeProps(
    { duration: 5000, limit: 5, placement: "bottom-right" as ToasterPlacement },
    props,
  );
  const [local, rest] = splitProps(merged, ["class", "placement"]);
  return (
    <Portal>
      <KobalteToast.Region
        duration={rest.duration}
        limit={rest.limit}
        class={cn(
          "fixed z-[60] flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2",
          TOASTER_PLACEMENTS[local.placement],
          local.class,
        )}
      >
        <KobalteToast.List class="flex flex-col gap-2 outline-none" />
      </KobalteToast.Region>
    </Portal>
  );
}

function ToastLeadingIcon(props: { variant?: ToastVariant }): JSX.Element {
  return (
    <Switch>
      <Match when={props.variant === "success"}>
        <IconCheck size={16} class="mt-0.5 shrink-0" />
      </Match>
      <Match when={props.variant === "warning" || props.variant === "destructive"}>
        <IconAlert size={16} class="mt-0.5 shrink-0" />
      </Match>
      <Match when={props.variant === "info"}>
        <IconInfo size={16} class="mt-0.5 shrink-0" />
      </Match>
    </Switch>
  );
}

/**
 * Imperatively shows a toast inside {@link Toaster}, or dismisses one via `toast.dismiss(id)`.
 *
 * @param opts - Title, optional description, tone and lifetime of the toast.
 * @returns The toast id, accepted by `toast.dismiss(id)`.
 * @remarks
 * Toasts render only while a {@link Toaster} is mounted somewhere in the tree.
 * @example
 * ```tsx
 * import { Button, toast, Toaster } from "@pelen/kit/ui";
 *
 * export function SaveButton() {
 *   const save = () => {
 *     const id = toast({ title: "Saving…", duration: 60_000 });
 *     setTimeout(() => {
 *       toast.dismiss(id);
 *       toast({ title: "Saved", description: "Model override updated.", variant: "success" });
 *     }, 500);
 *   };
 *   return (
 *     <>
 *       <Button onClick={save}>Save</Button>
 *       <Toaster />
 *     </>
 *   );
 * }
 * ```
 */
export const toast: ToastFn = Object.assign(
  (opts: ToastOptions): number =>
    kobalteToaster.show((toastProps) => {
      const ui = usePelenUi();
      return (
        <KobalteToast
          toastId={toastProps.toastId}
          data-toast-id={toastProps.toastId}
          duration={opts.duration}
          class={toastVariants({ variant: opts.variant })}
        >
          <div class="flex min-w-0 flex-1 items-start gap-2.5">
            <ToastLeadingIcon variant={opts.variant} />
            <div class="flex min-w-0 flex-1 flex-col gap-1">
              <KobalteToast.Title class="font-semibold leading-none">{opts.title}</KobalteToast.Title>
              <Show when={opts.description}>
                <KobalteToast.Description class="text-xs opacity-90">
                  {opts.description}
                </KobalteToast.Description>
              </Show>
            </div>
          </div>
          <KobalteToast.CloseButton
            aria-label={ui.messages().primitives.close}
            class="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-current opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <IconX size={14} />
          </KobalteToast.CloseButton>
        </KobalteToast>
      );
    }),
  {
    dismiss: (id: number): void => {
      kobalteToaster.dismiss(id);
    },
  },
);
