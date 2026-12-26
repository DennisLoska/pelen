import {
  DropdownMenu as KobalteDropdownMenu,
  type DropdownMenuRootProps,
} from "@kobalte/core/dropdown-menu";
import { Show, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconCheck, IconMinus } from "../icons.js";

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

/**
 * Accessible action menu backed by `@kobalte/core/dropdown-menu`.
 *
 * @example
 * ```tsx
 * import {
 *   DropdownMenu,
 *   DropdownMenuContent,
 *   DropdownMenuItem,
 *   DropdownMenuLabel,
 *   DropdownMenuSeparator,
 *   DropdownMenuTrigger,
 * } from "@pelen/kit/ui";
 *
 * export function SessionMenu() {
 *   return (
 *     <DropdownMenu placement="bottom-end">
 *       <DropdownMenuTrigger>Session</DropdownMenuTrigger>
 *       <DropdownMenuContent>
 *         <DropdownMenuLabel>Chat session</DropdownMenuLabel>
 *         <DropdownMenuItem shortcut="F2" onSelect={() => console.log("rename")}>Rename</DropdownMenuItem>
 *         <DropdownMenuSeparator />
 *         <DropdownMenuItem destructive onSelect={() => console.log("delete")}>Delete</DropdownMenuItem>
 *       </DropdownMenuContent>
 *     </DropdownMenu>
 *   );
 * }
 * ```
 */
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

/**
 * Button that opens its parent {@link DropdownMenu}.
 *
 * @example
 * ```tsx
 * import {
 *   DropdownMenu,
 *   DropdownMenuContent,
 *   DropdownMenuItem,
 *   DropdownMenuLabel,
 *   DropdownMenuSeparator,
 *   DropdownMenuTrigger,
 * } from "@pelen/kit/ui";
 *
 * export function SessionMenu() {
 *   return (
 *     <DropdownMenu placement="bottom-end">
 *       <DropdownMenuTrigger>Session</DropdownMenuTrigger>
 *       <DropdownMenuContent>
 *         <DropdownMenuLabel>Chat session</DropdownMenuLabel>
 *         <DropdownMenuItem shortcut="F2" onSelect={() => console.log("rename")}>Rename</DropdownMenuItem>
 *         <DropdownMenuSeparator />
 *         <DropdownMenuItem destructive onSelect={() => console.log("delete")}>Delete</DropdownMenuItem>
 *       </DropdownMenuContent>
 *     </DropdownMenu>
 *   );
 * }
 * ```
 */
export function DropdownMenuTrigger(props: DropdownMenuTriggerProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <KobalteDropdownMenu.Trigger class={cn(local.class)} {...rest} />;
}

/** Props for {@link DropdownMenuContent}. */
export interface DropdownMenuContentProps {
  /** Additional classes merged onto the menu panel. */
  class?: string;
  /**
   * Called after the menu has closed and unmounted, just before focus returns to the trigger.
   * To focus another element, do so in a microtask.
   */
  onCloseAutoFocus?: (event: Event) => void;
  /** Menu items, labels, and separators. */
  children?: JSX.Element;
}

/**
 * Portaled dropdown menu surface containing menu items.
 *
 * @example
 * ```tsx
 * import {
 *   DropdownMenu,
 *   DropdownMenuContent,
 *   DropdownMenuItem,
 *   DropdownMenuLabel,
 *   DropdownMenuSeparator,
 *   DropdownMenuTrigger,
 * } from "@pelen/kit/ui";
 *
 * export function SessionMenu() {
 *   return (
 *     <DropdownMenu placement="bottom-end">
 *       <DropdownMenuTrigger>Session</DropdownMenuTrigger>
 *       <DropdownMenuContent>
 *         <DropdownMenuLabel>Chat session</DropdownMenuLabel>
 *         <DropdownMenuItem shortcut="F2" onSelect={() => console.log("rename")}>Rename</DropdownMenuItem>
 *         <DropdownMenuSeparator />
 *         <DropdownMenuItem destructive onSelect={() => console.log("delete")}>Delete</DropdownMenuItem>
 *       </DropdownMenuContent>
 *     </DropdownMenu>
 *   );
 * }
 * ```
 */
export function DropdownMenuContent(props: DropdownMenuContentProps): JSX.Element {
  const ui = usePelenUi();
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <KobalteDropdownMenu.Portal>
      <div role="region" aria-label={ui.messages().primitives.menu}>
        <KobalteDropdownMenu.Content
          class={cn(
            "z-50 min-w-40 overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none [transform-origin:var(--kb-popper-content-transform-origin)] data-[expanded]:animate-[pelen-pop-in_150ms_var(--ease-out-expo)] data-[closed]:animate-[pelen-pop-out_120ms_ease-in_forwards]",
            local.class,
          )}
          {...rest}
        />
      </div>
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
  /** Applies destructive text and hover tint styling when `true`. @default false */
  destructive?: boolean;
  /** Optional leading icon rendered before the label. */
  icon?: JSX.Element;
  /** Optional right-aligned keyboard shortcut hint. */
  shortcut?: string;
  /** Additional classes merged onto the menu item. */
  class?: string;
  /** Menu item label and optional icon or shortcut. */
  children?: JSX.Element;
}

/**
 * Interactive action row rendered inside {@link DropdownMenuContent}.
 *
 * @example
 * ```tsx
 * import {
 *   DropdownMenu,
 *   DropdownMenuContent,
 *   DropdownMenuItem,
 *   DropdownMenuLabel,
 *   DropdownMenuSeparator,
 *   DropdownMenuTrigger,
 * } from "@pelen/kit/ui";
 *
 * export function SessionMenu() {
 *   return (
 *     <DropdownMenu placement="bottom-end">
 *       <DropdownMenuTrigger>Session</DropdownMenuTrigger>
 *       <DropdownMenuContent>
 *         <DropdownMenuLabel>Chat session</DropdownMenuLabel>
 *         <DropdownMenuItem shortcut="F2" onSelect={() => console.log("rename")}>Rename</DropdownMenuItem>
 *         <DropdownMenuSeparator />
 *         <DropdownMenuItem destructive onSelect={() => console.log("delete")}>Delete</DropdownMenuItem>
 *       </DropdownMenuContent>
 *     </DropdownMenu>
 *   );
 * }
 * ```
 */
export function DropdownMenuItem(props: DropdownMenuItemProps): JSX.Element {
  const [local, rest] = splitProps(props, ["destructive", "icon", "shortcut", "class", "children"]);
  return (
    <KobalteDropdownMenu.Item
      class={cn(
        "relative flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none transition-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        local.destructive &&
          "text-destructive data-[highlighted]:bg-destructive/12 data-[highlighted]:text-destructive",
        local.class,
      )}
      {...rest}
    >
      <Show when={local.icon}>
        {(icon) => <span class="inline-flex shrink-0 items-center text-current">{icon()}</span>}
      </Show>
      <span class="flex-1 truncate">{local.children}</span>
      <Show when={local.shortcut}>
        <span class="ml-auto pl-4 font-mono text-xs tracking-widest text-muted-foreground">
          {local.shortcut}
        </span>
      </Show>
    </KobalteDropdownMenu.Item>
  );
}

/** Props for {@link DropdownMenuCheckboxItem}. */
export interface DropdownMenuCheckboxItemProps {
  /** Controlled checked state. */
  checked?: boolean;
  /** Initial checked state in uncontrolled mode. */
  defaultChecked?: boolean;
  /** Renders an indeterminate checkbox state when `true`. */
  indeterminate?: boolean;
  /** Called when the checked state toggles. */
  onChange?: (checked: boolean) => void;
  /** Prevents toggling this item when `true`. @default false */
  disabled?: boolean;
  /** Closes the menu after toggling when `true`. @default true */
  closeOnSelect?: boolean;
  /** Additional classes merged onto the checkbox menu item. */
  class?: string;
  /** Checkbox item label content. */
  children?: JSX.Element;
}

/**
 * Toggleable checkbox item rendered inside {@link DropdownMenuContent}.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import {
 *   DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup,
 *   DropdownMenuGroupLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
 * } from "@pelen/kit/ui";
 *
 * export function ViewMenu() {
 *   const [wrap, setWrap] = createSignal(true);
 *   const [density, setDensity] = createSignal("comfortable");
 *   return (
 *     <DropdownMenu>
 *       <DropdownMenuTrigger>View</DropdownMenuTrigger>
 *       <DropdownMenuContent>
 *         <DropdownMenuCheckboxItem checked={wrap()} onChange={setWrap}>Wrap lines</DropdownMenuCheckboxItem>
 *         <DropdownMenuGroup>
 *           <DropdownMenuGroupLabel>Density</DropdownMenuGroupLabel>
 *           <DropdownMenuRadioGroup value={density()} onChange={setDensity}>
 *             <DropdownMenuRadioItem value="comfortable">Comfortable</DropdownMenuRadioItem>
 *             <DropdownMenuRadioItem value="compact">Compact</DropdownMenuRadioItem>
 *           </DropdownMenuRadioGroup>
 *         </DropdownMenuGroup>
 *       </DropdownMenuContent>
 *     </DropdownMenu>
 *   );
 * }
 * ```
 */
export function DropdownMenuCheckboxItem(props: DropdownMenuCheckboxItemProps): JSX.Element {
  const [local, rest] = splitProps(props, ["closeOnSelect", "indeterminate", "class", "children"]);
  return (
    <KobalteDropdownMenu.CheckboxItem
      closeOnSelect={local.closeOnSelect ?? true}
      indeterminate={local.indeterminate}
      class={cn(
        "relative flex cursor-pointer select-none items-center gap-2 rounded-sm py-1.5 pl-2 pr-2 text-sm outline-none transition-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        local.class,
      )}
      {...rest}
    >
      <span class="inline-flex size-4 shrink-0 items-center justify-center">
        <Show
          when={local.indeterminate}
          fallback={
            <KobalteDropdownMenu.ItemIndicator>
              <IconCheck size={14} class="text-primary" />
            </KobalteDropdownMenu.ItemIndicator>
          }
        >
          <IconMinus size={12} class="text-primary" />
        </Show>
      </span>
      <span class="flex-1 truncate">{local.children}</span>
    </KobalteDropdownMenu.CheckboxItem>
  );
}

/** Props for {@link DropdownMenuRadioGroup}. */
export interface DropdownMenuRadioGroupProps {
  /** Controlled selected radio item value. */
  value?: string;
  /** Initial selected radio item value in uncontrolled mode. */
  defaultValue?: string;
  /** Called when the selected radio item changes. */
  onChange?: (value: string) => void;
  /** Disables all radio items in the group when `true`. */
  disabled?: boolean;
  /** Additional classes merged onto the radio group container. */
  class?: string;
  /** {@link DropdownMenuRadioItem} children. */
  children?: JSX.Element;
}

/**
 * Single-selection radio group inside {@link DropdownMenuContent}.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import {
 *   DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup,
 *   DropdownMenuGroupLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
 * } from "@pelen/kit/ui";
 *
 * export function ViewMenu() {
 *   const [wrap, setWrap] = createSignal(true);
 *   const [density, setDensity] = createSignal("comfortable");
 *   return (
 *     <DropdownMenu>
 *       <DropdownMenuTrigger>View</DropdownMenuTrigger>
 *       <DropdownMenuContent>
 *         <DropdownMenuCheckboxItem checked={wrap()} onChange={setWrap}>Wrap lines</DropdownMenuCheckboxItem>
 *         <DropdownMenuGroup>
 *           <DropdownMenuGroupLabel>Density</DropdownMenuGroupLabel>
 *           <DropdownMenuRadioGroup value={density()} onChange={setDensity}>
 *             <DropdownMenuRadioItem value="comfortable">Comfortable</DropdownMenuRadioItem>
 *             <DropdownMenuRadioItem value="compact">Compact</DropdownMenuRadioItem>
 *           </DropdownMenuRadioGroup>
 *         </DropdownMenuGroup>
 *       </DropdownMenuContent>
 *     </DropdownMenu>
 *   );
 * }
 * ```
 */
export function DropdownMenuRadioGroup(props: DropdownMenuRadioGroupProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <KobalteDropdownMenu.RadioGroup class={cn(local.class)} {...rest} />;
}

/** Props for {@link DropdownMenuRadioItem}. */
export interface DropdownMenuRadioItemProps {
  /** Unique option value within its parent {@link DropdownMenuRadioGroup}. */
  value: string;
  /** Prevents selecting this item when `true`. @default false */
  disabled?: boolean;
  /** Closes the menu after selection when `true`. @default true */
  closeOnSelect?: boolean;
  /** Additional classes merged onto the radio menu item. */
  class?: string;
  /** Radio item label content. */
  children?: JSX.Element;
}

/**
 * Selectable radio option rendered inside {@link DropdownMenuRadioGroup}.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import {
 *   DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup,
 *   DropdownMenuGroupLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
 * } from "@pelen/kit/ui";
 *
 * export function ViewMenu() {
 *   const [wrap, setWrap] = createSignal(true);
 *   const [density, setDensity] = createSignal("comfortable");
 *   return (
 *     <DropdownMenu>
 *       <DropdownMenuTrigger>View</DropdownMenuTrigger>
 *       <DropdownMenuContent>
 *         <DropdownMenuCheckboxItem checked={wrap()} onChange={setWrap}>Wrap lines</DropdownMenuCheckboxItem>
 *         <DropdownMenuGroup>
 *           <DropdownMenuGroupLabel>Density</DropdownMenuGroupLabel>
 *           <DropdownMenuRadioGroup value={density()} onChange={setDensity}>
 *             <DropdownMenuRadioItem value="comfortable">Comfortable</DropdownMenuRadioItem>
 *             <DropdownMenuRadioItem value="compact">Compact</DropdownMenuRadioItem>
 *           </DropdownMenuRadioGroup>
 *         </DropdownMenuGroup>
 *       </DropdownMenuContent>
 *     </DropdownMenu>
 *   );
 * }
 * ```
 */
export function DropdownMenuRadioItem(props: DropdownMenuRadioItemProps): JSX.Element {
  const [local, rest] = splitProps(props, ["closeOnSelect", "class", "children"]);
  return (
    <KobalteDropdownMenu.RadioItem
      closeOnSelect={local.closeOnSelect ?? true}
      class={cn(
        "relative flex cursor-pointer select-none items-center gap-2 rounded-sm py-1.5 pl-2 pr-2 text-sm outline-none transition-colors data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        local.class,
      )}
      {...rest}
    >
      <span class="inline-flex size-4 shrink-0 items-center justify-center">
        <KobalteDropdownMenu.ItemIndicator>
          <span class="size-1.5 rounded-full bg-primary" />
        </KobalteDropdownMenu.ItemIndicator>
      </span>
      <span class="flex-1 truncate">{local.children}</span>
    </KobalteDropdownMenu.RadioItem>
  );
}

/** Props for {@link DropdownMenuGroup}. */
export interface DropdownMenuGroupProps {
  /** Additional classes merged onto the group container. */
  class?: string;
  /** Grouped menu items and optional {@link DropdownMenuGroupLabel}. */
  children?: JSX.Element;
}

/**
 * Semantic grouping container for related items inside {@link DropdownMenuContent}.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import {
 *   DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup,
 *   DropdownMenuGroupLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
 * } from "@pelen/kit/ui";
 *
 * export function ViewMenu() {
 *   const [wrap, setWrap] = createSignal(true);
 *   const [density, setDensity] = createSignal("comfortable");
 *   return (
 *     <DropdownMenu>
 *       <DropdownMenuTrigger>View</DropdownMenuTrigger>
 *       <DropdownMenuContent>
 *         <DropdownMenuCheckboxItem checked={wrap()} onChange={setWrap}>Wrap lines</DropdownMenuCheckboxItem>
 *         <DropdownMenuGroup>
 *           <DropdownMenuGroupLabel>Density</DropdownMenuGroupLabel>
 *           <DropdownMenuRadioGroup value={density()} onChange={setDensity}>
 *             <DropdownMenuRadioItem value="comfortable">Comfortable</DropdownMenuRadioItem>
 *             <DropdownMenuRadioItem value="compact">Compact</DropdownMenuRadioItem>
 *           </DropdownMenuRadioGroup>
 *         </DropdownMenuGroup>
 *       </DropdownMenuContent>
 *     </DropdownMenu>
 *   );
 * }
 * ```
 */
export function DropdownMenuGroup(props: DropdownMenuGroupProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return <KobalteDropdownMenu.Group class={cn(local.class)} {...rest} />;
}

/** Props for {@link DropdownMenuGroupLabel}. */
export interface DropdownMenuGroupLabelProps {
  /** Additional classes merged onto the group label. */
  class?: string;
  /** Accessible group heading text. */
  children?: JSX.Element;
}

/**
 * Accessible label describing a {@link DropdownMenuGroup}.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import {
 *   DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup,
 *   DropdownMenuGroupLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
 * } from "@pelen/kit/ui";
 *
 * export function ViewMenu() {
 *   const [wrap, setWrap] = createSignal(true);
 *   const [density, setDensity] = createSignal("comfortable");
 *   return (
 *     <DropdownMenu>
 *       <DropdownMenuTrigger>View</DropdownMenuTrigger>
 *       <DropdownMenuContent>
 *         <DropdownMenuCheckboxItem checked={wrap()} onChange={setWrap}>Wrap lines</DropdownMenuCheckboxItem>
 *         <DropdownMenuGroup>
 *           <DropdownMenuGroupLabel>Density</DropdownMenuGroupLabel>
 *           <DropdownMenuRadioGroup value={density()} onChange={setDensity}>
 *             <DropdownMenuRadioItem value="comfortable">Comfortable</DropdownMenuRadioItem>
 *             <DropdownMenuRadioItem value="compact">Compact</DropdownMenuRadioItem>
 *           </DropdownMenuRadioGroup>
 *         </DropdownMenuGroup>
 *       </DropdownMenuContent>
 *     </DropdownMenu>
 *   );
 * }
 * ```
 */
export function DropdownMenuGroupLabel(props: DropdownMenuGroupLabelProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <KobalteDropdownMenu.GroupLabel
      class={cn("px-2 py-1.5 text-xs font-semibold text-muted-foreground", local.class)}
      {...rest}
    />
  );
}

/** Props for {@link DropdownMenuSeparator}. */
export interface DropdownMenuSeparatorProps {
  /** Additional classes merged onto the separator line. */
  class?: string;
}

/**
 * Horizontal divider between groups of {@link DropdownMenuItem} rows.
 *
 * @example
 * ```tsx
 * import {
 *   DropdownMenu,
 *   DropdownMenuContent,
 *   DropdownMenuItem,
 *   DropdownMenuLabel,
 *   DropdownMenuSeparator,
 *   DropdownMenuTrigger,
 * } from "@pelen/kit/ui";
 *
 * export function SessionMenu() {
 *   return (
 *     <DropdownMenu placement="bottom-end">
 *       <DropdownMenuTrigger>Session</DropdownMenuTrigger>
 *       <DropdownMenuContent>
 *         <DropdownMenuLabel>Chat session</DropdownMenuLabel>
 *         <DropdownMenuItem shortcut="F2" onSelect={() => console.log("rename")}>Rename</DropdownMenuItem>
 *         <DropdownMenuSeparator />
 *         <DropdownMenuItem destructive onSelect={() => console.log("delete")}>Delete</DropdownMenuItem>
 *       </DropdownMenuContent>
 *     </DropdownMenu>
 *   );
 * }
 * ```
 */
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

/**
 * Non-interactive section heading inside {@link DropdownMenuContent}.
 *
 * @example
 * ```tsx
 * import {
 *   DropdownMenu,
 *   DropdownMenuContent,
 *   DropdownMenuItem,
 *   DropdownMenuLabel,
 *   DropdownMenuSeparator,
 *   DropdownMenuTrigger,
 * } from "@pelen/kit/ui";
 *
 * export function SessionMenu() {
 *   return (
 *     <DropdownMenu placement="bottom-end">
 *       <DropdownMenuTrigger>Session</DropdownMenuTrigger>
 *       <DropdownMenuContent>
 *         <DropdownMenuLabel>Chat session</DropdownMenuLabel>
 *         <DropdownMenuItem shortcut="F2" onSelect={() => console.log("rename")}>Rename</DropdownMenuItem>
 *         <DropdownMenuSeparator />
 *         <DropdownMenuItem destructive onSelect={() => console.log("delete")}>Delete</DropdownMenuItem>
 *       </DropdownMenuContent>
 *     </DropdownMenu>
 *   );
 * }
 * ```
 */
export function DropdownMenuLabel(props: DropdownMenuLabelProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <div
      class={cn("px-2 py-1.5 text-xs font-semibold text-muted-foreground", local.class)}
      {...rest}
    />
  );
}
