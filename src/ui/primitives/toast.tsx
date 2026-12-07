import { Toast as KobalteToast, toaster as kobalteToaster } from "@kobalte/core/toast";
import { cva } from "class-variance-authority";
import { mergeProps, Show, splitProps, type JSX } from "solid-js";
import { Portal } from "solid-js/web";
import { cn } from "../cn.js";
import { IconX } from "../icons.js";

const toastVariants = cva(
  "pointer-events-auto flex w-full items-start justify-between gap-3 rounded-lg border p-4 text-sm shadow-lg transition-all",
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

/** Semantic tone supported by {@link toast}. */
export type ToastVariant = "default" | "success" | "warning" | "destructive" | "info";

/** Configuration passed to {@link toast}. */
export interface ToastOptions {
  /** Primary notification heading. */
  title: string;
  /** Optional secondary detail line. */
  description?: string;
  /** Semantic color tone for the toast surface. @default "default" */
  variant?: ToastVariant;
  /** Auto-dismiss lifetime in milliseconds. */
  duration?: number;
}

/** Props for {@link Toaster}. */
export interface ToasterProps {
  /** Default auto-dismiss duration in milliseconds. @default 5000 */
  duration?: number;
  /** Maximum number of simultaneously visible toasts. @default 5 */
  limit?: number;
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

/** Portaled notification region backed by `@kobalte/core/toast`. */
export function Toaster(props: ToasterProps): JSX.Element {
  const merged = mergeProps({ duration: 5000, limit: 5 }, props);
  const [local, rest] = splitProps(merged, ["class"]);
  return (
    <Portal>
      <KobalteToast.Region
        duration={rest.duration}
        limit={rest.limit}
        class={cn(
          "fixed bottom-4 right-4 z-[60] flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2",
          local.class,
        )}
      >
        <KobalteToast.List class="flex flex-col gap-2 outline-none" />
      </KobalteToast.Region>
    </Portal>
  );
}

/** Imperatively shows a toast inside {@link Toaster}, or dismisses one via `toast.dismiss(id)`. */
export const toast: ToastFn = Object.assign(
  (opts: ToastOptions): number =>
    kobalteToaster.show((toastProps) => (
      <KobalteToast
        toastId={toastProps.toastId}
        data-toast-id={toastProps.toastId}
        duration={opts.duration}
        class={toastVariants({ variant: opts.variant })}
      >
        <div class="flex flex-1 flex-col gap-1">
          <KobalteToast.Title class="font-semibold leading-none">{opts.title}</KobalteToast.Title>
          <Show when={opts.description}>
            <KobalteToast.Description class="text-xs opacity-90">
              {opts.description}
            </KobalteToast.Description>
          </Show>
        </div>
        <KobalteToast.CloseButton
          aria-label="Close"
          class="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-current opacity-70 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <IconX size={14} />
        </KobalteToast.CloseButton>
      </KobalteToast>
    )),
  {
    dismiss: (id: number): void => {
      kobalteToaster.dismiss(id);
    },
  },
);
