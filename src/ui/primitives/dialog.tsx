import { Dialog as KobalteDialog, type DialogContentOptions } from "@kobalte/core/dialog";
import {
  createContext,
  Show,
  splitProps,
  useContext,
  type Accessor,
  type JSX,
  type ValidComponent,
} from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconX } from "../icons.js";
import { createDialogContentBehavior, DialogCloseButtonBase } from "./dialog-behavior.js";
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
export interface DialogContentProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Element or component to render as the dialog surface. @default "div" */
  as?: ValidComponent;
  /** CSS selector or element getter focused when the dialog opens. */
  initialFocus?: string | (() => HTMLElement | null | undefined);
  /** Allows Escape and outside pointer dismissal when `true`. @default true */
  dismissible?: boolean;
  /** Hides the built-in top-right close button when `true`; defaults to `!dismissible`. */
  hideCloseButton?: boolean;
  /** Called when focus moves into the dialog after opening. */
  onOpenAutoFocus?: DialogContentOptions["onOpenAutoFocus"];
  /** Called when focus moves back after the dialog closes. */
  onCloseAutoFocus?: DialogContentOptions["onCloseAutoFocus"];
  /** Called when Escape is pressed while the dialog is open. */
  onEscapeKeyDown?: DialogContentOptions["onEscapeKeyDown"];
  /** Called when a pointer interaction starts outside the dialog surface. */
  onPointerDownOutside?: DialogContentOptions["onPointerDownOutside"];
  /** Called when a pointer or focus interaction happens outside the dialog surface. */
  onInteractOutside?: DialogContentOptions["onInteractOutside"];
  /** Additional classes merged onto the dialog surface. */
  class?: string;
  /** Test identifier forwarded to the dialog surface. */
  "data-testid"?: string;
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
  const ui = usePelenUi();
  const isModal = useContext(DialogModalContext);
  const [local, rest] = splitProps(props, [
    "as",
    "class",
    "children",
    "initialFocus",
    "dismissible",
    "hideCloseButton",
    "onOpenAutoFocus",
    "onCloseAutoFocus",
    "onEscapeKeyDown",
    "onPointerDownOutside",
    "onInteractOutside",
  ]);
  const behavior = createDialogContentBehavior(local);
  return (
    <KobalteDialog.Portal>
      <Show when={isModal()}>
        <KobalteDialog.Overlay class="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs data-[expanded]:animate-[pelen-fade-in_150ms_ease-out] data-[closed]:animate-[pelen-fade-out_120ms_ease-in_forwards]" />
      </Show>
      <KobalteDialog.Content<ValidComponent>
        as={local.as ?? "div"}
        class={cn(
          "fixed left-1/2 top-1/2 z-50 max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-popover p-6 text-popover-foreground shadow-lg focus:outline-none data-[expanded]:animate-[pelen-pop-in_180ms_var(--ease-out-expo)] data-[closed]:animate-[pelen-pop-out_120ms_ease-in_forwards]",
          local.class,
        )}
        {...rest}
        {...behavior}
      >
        {local.children}
        <Show when={!(local.hideCloseButton ?? local.dismissible === false)}>
          <KobalteDialog.CloseButton
            as={IconButton}
            variant="ghost"
            label={ui.messages().primitives.close}
            class="absolute right-3 top-3 max-md:right-2 max-md:top-2"
          >
            <IconX size={16} />
          </KobalteDialog.CloseButton>
        </Show>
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
export interface DialogTitleProps extends JSX.HTMLAttributes<HTMLHeadingElement> {
  /** Heading element or component to render. @default "h2" */
  as?: ValidComponent;
  /** Additional classes merged onto the title element. */
  class?: string;
  /** Test identifier forwarded to the title element. */
  "data-testid"?: string;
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
  const [local, rest] = splitProps(props, ["as", "class"]);
  return (
    <KobalteDialog.Title<ValidComponent>
      as={local.as ?? "h2"}
      class={cn("text-lg font-semibold leading-none tracking-tight", local.class)}
      {...rest}
    />
  );
}

/** Props for {@link DialogDescription}. */
export interface DialogDescriptionProps extends JSX.HTMLAttributes<HTMLParagraphElement> {
  /** Element or component to render for the description. @default "p" */
  as?: ValidComponent;
  /** Additional classes merged onto the description element. */
  class?: string;
  /** Test identifier forwarded to the description element. */
  "data-testid"?: string;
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
  const [local, rest] = splitProps(props, ["as", "class"]);
  return (
    <KobalteDialog.Description<ValidComponent>
      as={local.as ?? "p"}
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

/** Props for {@link DialogClose}. */
export interface DialogCloseProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Additional classes merged onto the close button. */
  class?: string;
  /** Button content; defaults to an accessible `"Close"` label when empty. */
  children?: JSX.Element;
}

/**
 * Button that closes its parent {@link Dialog}.
 *
 * @example
 * ```tsx
 * import { Dialog, DialogClose, DialogContent, DialogFooter, DialogTitle, DialogTrigger } from "@pelen/kit/ui";
 *
 * export function NoticeDialog() {
 *   return (
 *     <Dialog>
 *       <DialogTrigger>View notice</DialogTrigger>
 *       <DialogContent>
 *         <DialogTitle>Saved</DialogTitle>
 *         <DialogFooter>
 *           <DialogClose>Done</DialogClose>
 *         </DialogFooter>
 *       </DialogContent>
 *     </Dialog>
 *   );
 * }
 * ```
 */
export function DialogClose(props: DialogCloseProps): JSX.Element {
  return <DialogCloseButtonBase {...props} />;
}
