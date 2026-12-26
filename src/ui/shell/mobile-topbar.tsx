import { children, Show, splitProps, type JSX } from "solid-js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconMenu } from "../icons.js";
import { IconButton } from "../primitives/icon-button.js";
import { hasResolvedContent } from "./nav-utils.js";

/** Props for {@link MobileTopbar}. */
export interface MobileTopbarProps {
  /** Brand mark or application title shown next to the menu button. */
  brand: JSX.Element;
  /** Callback invoked when the default mobile menu button is clicked. */
  onMenu?: () => void;
  /**
   * Custom menu trigger rendered in place of the default "Open navigation" button,
   * e.g. a dialog trigger so focus returns to it when the drawer closes.
   */
  menuTrigger?: JSX.Element;
  /** Hides the menu trigger button (used when mobile navigation is rendered in a {@link MobileBottomNav}). @default false */
  hideMenu?: boolean;
  /** Optional action controls aligned to the right of the topbar. */
  actions?: JSX.Element;
  /** Additional classes merged onto the `<header>` element. */
  class?: string;
}

/**
 * Sticky mobile header with an optional navigation drawer trigger, brand slot, and right-aligned actions.
 *
 * @example
 * ```tsx
 * import { createSignal } from "solid-js";
 * import { MobileTopbar, ThemeSwitcher } from "@pelen/kit/ui";
 *
 * export function Topbar() {
 *   const [menuOpen, setMenuOpen] = createSignal(false);
 *   return (
 *     <MobileTopbar
 *       brand={<span>Acme AI {menuOpen() ? "(menu)" : ""}</span>}
 *       onMenu={() => setMenuOpen(true)}
 *       actions={<ThemeSwitcher mode="sheet" />}
 *     />
 *   );
 * }
 * ```
 */
export function MobileTopbar(props: MobileTopbarProps): JSX.Element {
  const ui = usePelenUi();
  const [local] = splitProps(props, ["brand", "onMenu", "menuTrigger", "hideMenu", "actions", "class"]);
  const actions = children(() => local.actions);
  const menuTrigger = children(() => local.menuTrigger);
  const hasActions = () => hasResolvedContent(actions());
  const hasMenuTrigger = () => hasResolvedContent(menuTrigger());

  return (
    <header
      class={cn(
        "sticky top-0 z-30 flex h-14 w-full shrink-0 items-center gap-2 border-b border-border bg-background/80 px-3 backdrop-blur md:hidden",
        local.class,
      )}
    >
      <Show when={!local.hideMenu}>
        <Show
          when={hasMenuTrigger()}
          fallback={
            <IconButton
              label={ui.messages().shell.openNavigation}
              variant="ghost"
              onClick={() => local.onMenu?.()}
            >
              <IconMenu />
            </IconButton>
          }
        >
          {menuTrigger()}
        </Show>
      </Show>
      <div class="flex min-w-0 flex-1 items-center font-semibold text-foreground">
        {local.brand}
      </div>
      <Show when={hasActions()}>
        <div class="flex shrink-0 items-center gap-1">{actions()}</div>
      </Show>
    </header>
  );
}
