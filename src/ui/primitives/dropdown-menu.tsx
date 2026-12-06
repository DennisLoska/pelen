import {
  DropdownMenu as KobalteDropdownMenu,
  type DropdownMenuRootProps,
} from "@kobalte/core/dropdown-menu";
import { splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";

/** Props for {@link DropdownMenu}. */
export interface DropdownMenuProps {
  /** Controlled open state of the menu. */
  open?: boolean;
  /** Initial open state in uncontrolled mode. */
  defaultOpen?: boolean;
  /** Called when the menu opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** Preferred anchor placement around the trigger. */
  placement?: DropdownMenuRootProps["placement"];
  /** Distance in pixels between trigger and menu surface. @default 4 */
  gutter?: number;
  /** Traps focus inside the menu when `true`. @default false */
  modal?: boolean;
  /** Trigger and content children. */
  children?: JSX.Element;
}

/** Accessible action menu backed by `@kobalte/core/dropdown-menu`. */
export function DropdownMenu(props: DropdownMenuProps): JSX.Element {
  const [local, rest] = splitProps(props, ["gutter", "modal"]);
  return (
    <KobalteDropdownMenu
      gutter={local.gutter ?? 4}
      modal={local.modal ?? false}
      {...rest}
    />
  );
}

/** Props for {@link DropdownMenuTrigger}. */
export interface DropdownMenuTriggerProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Additional classes merged onto the trigger button. */
  class?: string;
  /** Trigger label or element content. */
  children?: JSX.Element;
}

/** Button that opens its parent {@link DropdownMenu}. */
export function DropdownMenuTrigger(props: DropdownMenuTriggerProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <KobalteDropdownMenu.Trigger class={cn(local.class)} {...rest} />;
}

/** Props for {@link DropdownMenuContent}. */
export interface DropdownMenuContentProps {
  /** Additional classes merged onto the menu panel. */
  class?: string;
  /** Menu items, labels, and separators. */
  children?: JSX.Element;
}

/** Portaled dropdown menu surface containing menu items. */
export function DropdownMenuContent(props: DropdownMenuContentProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <KobalteDropdownMenu.Portal>
      <KobalteDropdownMenu.Content
        class={cn(
          "z-50 min-w-40 overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none",
          local.class,
        )}
        {...rest}
      />
    </KobalteDropdownMenu.Portal>
  );
}

/** Props for {@link DropdownMenuItem}. */
export interface DropdownMenuItemProps {
  /** Called when the menu item is activated by click or keyboard. */
  onSelect?: () => void;
  /** Prevents activating this item when `true`. @default false */
  disabled?: boolean;
  /** Closes the menu after selection when `true`. @default true */
  closeOnSelect?: boolean;
  /** Applies destructive text styling when `true`. @default false */
  destructive?: boolean;
  /** Additional classes merged onto the menu item. */
  class?: string;
  /** Menu item label and optional icon or shortcut. */
  children?: JSX.Element;
}

/** Interactive action row rendered inside {@link DropdownMenuContent}. */
export function DropdownMenuItem(props: DropdownMenuItemProps): JSX.Element {
  const [local, rest] = splitProps(props, ["destructive", "class"]);
  return (
    <KobalteDropdownMenu.Item
      class={cn(
        "relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none transition-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        local.destructive && "text-destructive data-[highlighted]:text-destructive",
        local.class,
      )}
      {...rest}
    />
  );
}

/** Props for {@link DropdownMenuSeparator}. */
export interface DropdownMenuSeparatorProps {
  /** Additional classes merged onto the separator line. */
  class?: string;
}

/** Horizontal divider between groups of {@link DropdownMenuItem} rows. */
export function DropdownMenuSeparator(props: DropdownMenuSeparatorProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <KobalteDropdownMenu.Separator
      class={cn("-mx-1 my-1 h-px bg-border", local.class)}
      {...rest}
    />
  );
}

/** Props for {@link DropdownMenuLabel}. */
export interface DropdownMenuLabelProps extends JSX.HTMLAttributes<HTMLDivElement> {
  /** Additional classes merged onto the section label. */
  class?: string;
}

/** Non-interactive section heading inside {@link DropdownMenuContent}. */
export function DropdownMenuLabel(props: DropdownMenuLabelProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <div
      class={cn("px-2 py-1.5 text-xs font-semibold text-muted-foreground", local.class)}
      {...rest}
    />
  );
}
