import { Dialog as KobalteDialog } from "@kobalte/core/dialog";
import { createContext, Show, splitProps, useContext, type Accessor, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { IconX } from "../icons.js";
import { IconButton } from "./icon-button.js";

const DialogModalContext = createContext<Accessor<boolean>>(() => true);

/** Props for {@link Dialog}. */
export interface DialogProps {
  /** Controlled open state of the dialog. */
  open?: boolean;
  /** Initial open state in uncontrolled mode. */
  defaultOpen?: boolean;
  /** Called when the dialog opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** Traps focus and marks outside content inert when `true`. @default true */
  modal?: boolean;
  /** Prevents body scrolling while open. */
  preventScroll?: boolean;
  /** Trigger and content children. */
  children?: JSX.Element;
}

/**
 * Accessible modal dialog backed by `@kobalte/core/dialog`.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@pelen/kit/ui";
 *
 * export function ConfirmReset() {
 *   const [open, setOpen] = createSignal(false);
 *   return (
 *     <Dialog open={open()} onOpenChange={setOpen}>
 *       <DialogTrigger>Reset settings</DialogTrigger>
 *       <DialogContent>
 *         <DialogHeader>
 *           <DialogTitle>Reset to defaults?</DialogTitle>
 *           <DialogDescription>The model override will be removed.</DialogDescription>
 *         </DialogHeader>
 *         <DialogFooter>
 *           <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
 *           <Button variant="destructive" onClick={() => setOpen(false)}>Reset</Button>
 *         </DialogFooter>
 *       </DialogContent>
 *     </Dialog>
 *   );
 * }
 * ```
 */
export function Dialog(props: DialogProps): JSX.Element {
  const isModal = () => props.modal ?? true;
  return (
    <DialogModalContext.Provider value={isModal}>
      <KobalteDialog {...props} />
    </DialogModalContext.Provider>
  );
}

/** Props for {@link DialogTrigger}. */
export interface DialogTriggerProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Additional classes merged onto the trigger button. */
  class?: string;
  /** Trigger label or element content. */
  children?: JSX.Element;
}

/**
 * Button that opens its parent {@link Dialog}.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@pelen/kit/ui";
 *
 * export function ConfirmReset() {
 *   const [open, setOpen] = createSignal(false);
 *   return (
 *     <Dialog open={open()} onOpenChange={setOpen}>
 *       <DialogTrigger>Reset settings</DialogTrigger>
 *       <DialogContent>
 *         <DialogHeader>
 *           <DialogTitle>Reset to defaults?</DialogTitle>
 *           <DialogDescription>The model override will be removed.</DialogDescription>
 *         </DialogHeader>
 *         <DialogFooter>
 *           <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
 *           <Button variant="destructive" onClick={() => setOpen(false)}>Reset</Button>
 *         </DialogFooter>
 *       </DialogContent>
 *     </Dialog>
 *   );
 * }
 * ```
 */
export function DialogTrigger(props: DialogTriggerProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <KobalteDialog.Trigger class={cn(local.class)} {...rest} />;
}

/** Props for {@link DialogContent}. */
export interface DialogContentProps {
  /** Additional classes merged onto the dialog surface. */
  class?: string;
  /** Dialog body content. */
  children?: JSX.Element;
}

/**
 * Portaled overlay and centered modal surface with an accessible close button.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@pelen/kit/ui";
 *
 * export function ConfirmReset() {
 *   const [open, setOpen] = createSignal(false);
 *   return (
 *     <Dialog open={open()} onOpenChange={setOpen}>
 *       <DialogTrigger>Reset settings</DialogTrigger>
 *       <DialogContent>
 *         <DialogHeader>
 *           <DialogTitle>Reset to defaults?</DialogTitle>
 *           <DialogDescription>The model override will be removed.</DialogDescription>
 *         </DialogHeader>
 *         <DialogFooter>
 *           <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
 *           <Button variant="destructive" onClick={() => setOpen(false)}>Reset</Button>
 *         </DialogFooter>
 *       </DialogContent>
 *     </Dialog>
 *   );
 * }
 * ```
 */
export function DialogContent(props: DialogContentProps): JSX.Element {
  const isModal = useContext(DialogModalContext);
  const [local, rest] = splitProps(props, ["class", "children"]);
  return (
    <KobalteDialog.Portal>
      <Show when={isModal()}>
        <KobalteDialog.Overlay class="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs data-[expanded]:animate-[pelen-fade-in_150ms_ease-out] data-[closed]:animate-[pelen-fade-out_120ms_ease-in_forwards]" />
      </Show>
      <KobalteDialog.Content
        class={cn(
          "fixed left-1/2 top-1/2 z-50 max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-popover p-6 text-popover-foreground shadow-lg focus:outline-none data-[expanded]:animate-[pelen-pop-in_180ms_var(--ease-out-expo)] data-[closed]:animate-[pelen-pop-out_120ms_ease-in_forwards]",
          local.class,
        )}
        {...rest}
      >
        {local.children}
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

/** Props for {@link DialogHeader}. */
export interface DialogHeaderProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Additional classes merged onto the header stack. */
  class?: string;
}

/**
 * Top section grouping {@link DialogTitle} and {@link DialogDescription}.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@pelen/kit/ui";
 *
 * export function ConfirmReset() {
 *   const [open, setOpen] = createSignal(false);
 *   return (
 *     <Dialog open={open()} onOpenChange={setOpen}>
 *       <DialogTrigger>Reset settings</DialogTrigger>
 *       <DialogContent>
 *         <DialogHeader>
 *           <DialogTitle>Reset to defaults?</DialogTitle>
 *           <DialogDescription>The model override will be removed.</DialogDescription>
 *         </DialogHeader>
 *         <DialogFooter>
 *           <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
 *           <Button variant="destructive" onClick={() => setOpen(false)}>Reset</Button>
 *         </DialogFooter>
 *       </DialogContent>
 *     </Dialog>
 *   );
 * }
 * ```
 */
export function DialogHeader(props: DialogHeaderProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <div class={cn("flex flex-col gap-1.5 text-left", local.class)} {...rest} />;
}

/** Props for {@link DialogTitle}. */
export interface DialogTitleProps {
  /** Additional classes merged onto the title element. */
  class?: string;
  /** Accessible dialog heading text. */
  children?: JSX.Element;
}

/**
 * Accessible heading that labels the parent {@link Dialog}.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@pelen/kit/ui";
 *
 * export function ConfirmReset() {
 *   const [open, setOpen] = createSignal(false);
 *   return (
 *     <Dialog open={open()} onOpenChange={setOpen}>
 *       <DialogTrigger>Reset settings</DialogTrigger>
 *       <DialogContent>
 *         <DialogHeader>
 *           <DialogTitle>Reset to defaults?</DialogTitle>
 *           <DialogDescription>The model override will be removed.</DialogDescription>
 *         </DialogHeader>
 *         <DialogFooter>
 *           <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
 *           <Button variant="destructive" onClick={() => setOpen(false)}>Reset</Button>
 *         </DialogFooter>
 *       </DialogContent>
 *     </Dialog>
 *   );
 * }
 * ```
 */
export function DialogTitle(props: DialogTitleProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <KobalteDialog.Title
      class={cn("text-lg font-semibold leading-none tracking-tight", local.class)}
      {...rest}
    />
  );
}

/** Props for {@link DialogDescription}. */
export interface DialogDescriptionProps {
  /** Additional classes merged onto the description element. */
  class?: string;
  /** Accessible supporting description text. */
  children?: JSX.Element;
}

/**
 * Supporting description linked to the dialog via `aria-describedby`.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@pelen/kit/ui";
 *
 * export function ConfirmReset() {
 *   const [open, setOpen] = createSignal(false);
 *   return (
 *     <Dialog open={open()} onOpenChange={setOpen}>
 *       <DialogTrigger>Reset settings</DialogTrigger>
 *       <DialogContent>
 *         <DialogHeader>
 *           <DialogTitle>Reset to defaults?</DialogTitle>
 *           <DialogDescription>The model override will be removed.</DialogDescription>
 *         </DialogHeader>
 *         <DialogFooter>
 *           <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
 *           <Button variant="destructive" onClick={() => setOpen(false)}>Reset</Button>
 *         </DialogFooter>
 *       </DialogContent>
 *     </Dialog>
 *   );
 * }
 * ```
 */
export function DialogDescription(props: DialogDescriptionProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <KobalteDialog.Description
      class={cn("text-sm text-muted-foreground", local.class)}
      {...rest}
    />
  );
}

/** Props for {@link DialogFooter}. */
export interface DialogFooterProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Additional classes merged onto the footer action row. */
  class?: string;
}

/**
 * Bottom action row for dialog confirmation and cancel controls.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@pelen/kit/ui";
 *
 * export function ConfirmReset() {
 *   const [open, setOpen] = createSignal(false);
 *   return (
 *     <Dialog open={open()} onOpenChange={setOpen}>
 *       <DialogTrigger>Reset settings</DialogTrigger>
 *       <DialogContent>
 *         <DialogHeader>
 *           <DialogTitle>Reset to defaults?</DialogTitle>
 *           <DialogDescription>The model override will be removed.</DialogDescription>
 *         </DialogHeader>
 *         <DialogFooter>
 *           <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
 *           <Button variant="destructive" onClick={() => setOpen(false)}>Reset</Button>
 *         </DialogFooter>
 *       </DialogContent>
 *     </Dialog>
 *   );
 * }
 * ```
 */
export function DialogFooter(props: DialogFooterProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <div
      class={cn("mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", local.class)}
      {...rest}
    />
  );
}
