import { Dialog as KobalteDialog } from "@kobalte/core/dialog";
import { cva } from "class-variance-authority";
import { createContext, Show, splitProps, useContext, type Accessor, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { IconX } from "../icons.js";
import { IconButton } from "./icon-button.js";

const SheetModalContext = createContext<Accessor<boolean>>(() => true);

const sheetContentVariants = cva(
  "fixed z-50 flex flex-col bg-popover p-6 text-popover-foreground shadow-lg focus:outline-none",
  {
    variants: {
      side: {
        left: "inset-y-0 left-0 h-full w-72 max-w-[85vw] border-r border-border data-[expanded]:animate-[pelen-slide-in-left_200ms_var(--ease-out-expo)] data-[closed]:animate-[pelen-slide-out-left_150ms_ease-in_forwards]",
        right: "inset-y-0 right-0 h-full w-80 max-w-[85vw] border-l border-border data-[expanded]:animate-[pelen-slide-in-right_200ms_var(--ease-out-expo)] data-[closed]:animate-[pelen-slide-out-right_150ms_ease-in_forwards]",
        bottom: "inset-x-0 bottom-0 max-h-[85dvh] rounded-t-xl border-t border-border data-[expanded]:animate-[pelen-slide-in-bottom_200ms_var(--ease-out-expo)] data-[closed]:animate-[pelen-slide-out-bottom_150ms_ease-in_forwards]",
      },
    },
    defaultVariants: {
      side: "right",
    },
  },
);

/** Props for {@link Sheet}. */
export interface SheetProps {
  /** Controlled open state of the sheet. */
  open?: boolean;
  /** Initial open state in uncontrolled mode. */
  defaultOpen?: boolean;
  /** Called when the sheet opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** Traps focus and marks outside content inert when `true`. @default true */
  modal?: boolean;
  /** Trigger and content children. */
  children?: JSX.Element;
}

/**
 * Edge-docked drawer dialog backed by `@kobalte/core/dialog`.
 *
 * @example
 * ```tsx
 * import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@pelen/kit/ui";
 *
 * export function FiltersDrawer() {
 *   return (
 *     <Sheet>
 *       <SheetTrigger>Open filters</SheetTrigger>
 *       <SheetContent side="right">
 *         <SheetTitle>Filters</SheetTitle>
 *         <SheetClose>Done</SheetClose>
 *       </SheetContent>
 *     </Sheet>
 *   );
 * }
 * ```
 */
export function Sheet(props: SheetProps): JSX.Element {
  const isModal = () => props.modal ?? true;
  return (
    <SheetModalContext.Provider value={isModal}>
      <KobalteDialog {...props} />
    </SheetModalContext.Provider>
  );
}

/** Props for {@link SheetTrigger}. */
export interface SheetTriggerProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Additional classes merged onto the trigger button. */
  class?: string;
  /** Trigger label or element content. */
  children?: JSX.Element;
}

/**
 * Button that opens its parent {@link Sheet}.
 *
 * @example
 * ```tsx
 * import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@pelen/kit/ui";
 *
 * export function FiltersDrawer() {
 *   return (
 *     <Sheet>
 *       <SheetTrigger>Open filters</SheetTrigger>
 *       <SheetContent side="right">
 *         <SheetTitle>Filters</SheetTitle>
 *         <SheetClose>Done</SheetClose>
 *       </SheetContent>
 *     </Sheet>
 *   );
 * }
 * ```
 */
export function SheetTrigger(props: SheetTriggerProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <KobalteDialog.Trigger class={cn(local.class)} {...rest} />;
}

/** Props for {@link SheetContent}. */
export interface SheetContentProps {
  /** Viewport edge to anchor the drawer against. @default "right" */
  side?: "left" | "right" | "bottom";
  /** Additional classes merged onto the sheet surface. */
  class?: string;
  /** Drawer body content. */
  children: JSX.Element;
}

/**
 * Portaled overlay and edge-anchored sheet panel with an accessible close button.
 *
 * @example
 * ```tsx
 * import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@pelen/kit/ui";
 *
 * export function FiltersDrawer() {
 *   return (
 *     <Sheet>
 *       <SheetTrigger>Open filters</SheetTrigger>
 *       <SheetContent side="right">
 *         <SheetTitle>Filters</SheetTitle>
 *         <SheetClose>Done</SheetClose>
 *       </SheetContent>
 *     </Sheet>
 *   );
 * }
 * ```
 */
export function SheetContent(props: SheetContentProps): JSX.Element {
  const isModal = useContext(SheetModalContext);
  const [local, rest] = splitProps(props, ["side", "class", "children"]);
  return (
    <KobalteDialog.Portal>
      <Show when={isModal()}>
        <KobalteDialog.Overlay class="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs data-[expanded]:animate-[pelen-fade-in_150ms_ease-out] data-[closed]:animate-[pelen-fade-out_120ms_ease-in_forwards]" />
      </Show>
      <KobalteDialog.Content
        class={cn(sheetContentVariants({ side: local.side }), local.class)}
        {...rest}
      >
        <div class="flex flex-1 flex-col overflow-y-auto">{local.children}</div>
        <KobalteDialog.CloseButton
          as={IconButton}
          variant="ghost"
          label="Close"
          class="absolute right-3 top-3"
        >
          <IconX size={16} />
        </KobalteDialog.CloseButton>
      </KobalteDialog.Content>
    </KobalteDialog.Portal>
  );
}

/** Props for {@link SheetTitle}. */
export interface SheetTitleProps {
  /** Additional classes merged onto the sheet heading. */
  class?: string;
  /** Accessible sheet heading text. */
  children?: JSX.Element;
}

/**
 * Accessible heading that labels the parent {@link Sheet}.
 *
 * @example
 * ```tsx
 * import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@pelen/kit/ui";
 *
 * export function FiltersDrawer() {
 *   return (
 *     <Sheet>
 *       <SheetTrigger>Open filters</SheetTrigger>
 *       <SheetContent side="right">
 *         <SheetTitle>Filters</SheetTitle>
 *         <SheetClose>Done</SheetClose>
 *       </SheetContent>
 *     </Sheet>
 *   );
 * }
 * ```
 */
export function SheetTitle(props: SheetTitleProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <KobalteDialog.Title
      class={cn("text-base font-semibold leading-none tracking-tight", local.class)}
      {...rest}
    />
  );
}

/** Props for {@link SheetClose}. */
export interface SheetCloseProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Additional classes merged onto the close button. */
  class?: string;
  /** Close button content. */
  children?: JSX.Element;
}

/**
 * Button that closes its parent {@link Sheet}.
 *
 * @example
 * ```tsx
 * import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from "@pelen/kit/ui";
 *
 * export function FiltersDrawer() {
 *   return (
 *     <Sheet>
 *       <SheetTrigger>Open filters</SheetTrigger>
 *       <SheetContent side="right">
 *         <SheetTitle>Filters</SheetTitle>
 *         <SheetClose>Done</SheetClose>
 *       </SheetContent>
 *     </Sheet>
 *   );
 * }
 * ```
 */
export function SheetClose(props: SheetCloseProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <KobalteDialog.CloseButton class={cn(local.class)} {...rest} />;
}
