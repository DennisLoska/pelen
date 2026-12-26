import { For, Match, Show, Switch, useContext, type JSX } from "solid-js";
import { PALETTES, resolveTheme, THEMES, type ThemePreference } from "../../themes/index.js";
import { cn } from "../cn.js";
import { usePelenUi } from "../i18n/index.js";
import { IconCheck, IconMonitor, IconMoon, IconSun } from "../icons.js";
import { buttonVariants } from "../primitives/button.js";
import { Popover, PopoverContent, PopoverTrigger } from "../primitives/popover.js";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "../primitives/sheet.js";
import { createTheme } from "./create-theme.js";
import { ThemeSwitcherModeContext } from "./theme-switcher-context.js";

interface ThemeOption {
  readonly id: ThemePreference;
  readonly label: string;
  readonly swatches: readonly [string, string, string];
}

const systemDark = PALETTES[resolveTheme("system", true)];

const THEME_OPTIONS: readonly ThemeOption[] = [
  {
    id: "system",
    label: "System",
    swatches: [
      systemDark.colors.background,
      PALETTES.light.colors.background,
      systemDark.colors.primary,
    ],
  },
  ...THEMES,
];

/** Presentation mode for {@link ThemeSwitcher}. */
export type ThemeSwitcherMode = "auto" | "popover" | "sheet" | "inline";

/** Props for {@link ThemeSwitcher}. */
export interface ThemeSwitcherProps {
  /** Additional classes merged onto the trigger button(s) or inline wrapper. */
  class?: string;
  /** Horizontal alignment of the desktop popover relative to its trigger. @default "end" */
  align?: "start" | "end";
  /**
   * Presentation mode of the switcher.
   *
   * - `"auto"` (default): desktop popover + mobile bottom sheet.
   * - `"popover"`: popover trigger only.
   * - `"sheet"`: bottom sheet trigger only.
   * - `"inline"`: renders the theme radiogroup directly in place (e.g. inside a mobile drawer).
   *
   * Inside the {@link AppShell} footer, an omitted `mode` follows the shell (popover on desktop and in the mobile drawer).
   * @default "auto"
   */
  mode?: ThemeSwitcherMode;
}

function ThemeRadioGroup(props: {
  preference: () => ThemePreference;
  onSelect: (next: ThemePreference) => void;
}): JSX.Element {
  const ui = usePelenUi();
  const buttonRefs: Array<HTMLButtonElement | undefined> = [];

  const labelFor = (option: ThemeOption): string => {
    const themeMessages = ui.messages().theme;
    const baseLabel =
      option.id === "system"
        ? themeMessages.system
        : option.id === "light"
          ? themeMessages.light
          : option.label;
    return themeMessages.themeLabel ? themeMessages.themeLabel(option.id, baseLabel) : baseLabel;
  };

  const moveFocusAndSelect = (targetIndex: number): void => {
    const wrapped = (targetIndex + THEME_OPTIONS.length) % THEME_OPTIONS.length;
    const targetOption = THEME_OPTIONS[wrapped];
    if (!targetOption) return;
    props.onSelect(targetOption.id);
    buttonRefs[wrapped]?.focus();
  };

  const handleKeyDown = (index: number, event: KeyboardEvent): void => {
    switch (event.key) {
      case "ArrowDown":
      case "ArrowRight":
        event.preventDefault();
        moveFocusAndSelect(index + 1);
        break;
      case "ArrowUp":
      case "ArrowLeft":
        event.preventDefault();
        moveFocusAndSelect(index - 1);
        break;
      case "Home":
        event.preventDefault();
        moveFocusAndSelect(0);
        break;
      case "End":
        event.preventDefault();
        moveFocusAndSelect(THEME_OPTIONS.length - 1);
        break;
    }
  };

  return (
    <div role="radiogroup" aria-label={ui.messages().theme.theme} class="flex flex-col gap-1">
      <For each={THEME_OPTIONS}>
        {(option, index) => {
          const isSelected = () => props.preference() === option.id;
          return (
            <button
              ref={(el) => {
                buttonRefs[index()] = el;
              }}
              type="button"
              role="radio"
              aria-checked={isSelected()}
              tabIndex={isSelected() ? 0 : -1}
              onClick={() => props.onSelect(option.id)}
              onKeyDown={(event) => handleKeyDown(index(), event)}
              class={cn(
                "flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-2 text-sm text-popover-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isSelected() && "bg-accent/60 font-medium",
              )}
            >
              <div class="flex items-center gap-2.5">
                <div class="flex items-center gap-1" aria-hidden="true">
                  <For each={option.swatches}>
                    {(color) => (
                      <span
                        class="inline-block size-3 rounded-full border border-border"
                        style={{ background: color }}
                      />
                    )}
                  </For>
                </div>
                {labelFor(option)}
              </div>
              <Show when={isSelected()}>
                <IconCheck size={14} class="text-primary" />
              </Show>
            </button>
          );
        }}
      </For>
    </div>
  );
}

/**
 * Responsive theme selector using a desktop {@link Popover}, mobile bottom {@link Sheet}, or inline radiogroup.
 *
 * @example
 * ```tsx
 * import { ThemeSwitcher } from "@pelen/kit/ui";
 *
 * export function Header() {
 *   return (
 *     <header class="flex items-center justify-between">
 *       <span class="font-semibold">My app</span>
 *       <ThemeSwitcher mode="popover" align="end" />
 *     </header>
 *   );
 * }
 * ```
 */
export function ThemeSwitcher(props: ThemeSwitcherProps): JSX.Element {
  const ui = usePelenUi();
  const theme = createTheme();
  const inheritedMode = useContext(ThemeSwitcherModeContext);
  const mode = (): ThemeSwitcherMode => props.mode ?? inheritedMode ?? "auto";

  const renderIcon = (): JSX.Element => (
    <Switch fallback={<IconMoon size={16} />}>
      <Match when={theme.preference() === "system"}>
        <IconMonitor size={16} />
      </Match>
      <Match when={PALETTES[theme.resolved()].scheme === "light"}>
        <IconSun size={16} />
      </Match>
    </Switch>
  );

  const renderPopover = (responsive: boolean): JSX.Element => (
    <Popover placement={props.align === "start" ? "bottom-start" : "bottom-end"}>
      <PopoverTrigger
        aria-label={ui.messages().theme.changeTheme}
        class={cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          responsive ? "hidden md:inline-flex" : "inline-flex",
          props.class,
        )}
      >
        {renderIcon()}
      </PopoverTrigger>
      <PopoverContent aria-label={ui.messages().theme.theme} class="w-56 p-2">
        <div class="max-h-80 overflow-y-auto pr-0.5">
          <ThemeRadioGroup
            preference={theme.preference}
            onSelect={(next) => theme.setPreference(next)}
          />
        </div>
      </PopoverContent>
    </Popover>
  );

  const renderSheet = (responsive: boolean): JSX.Element => (
    <Sheet>
      <SheetTrigger
        aria-label={ui.messages().theme.selectTheme}
        class={cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          responsive ? "inline-flex md:hidden" : "inline-flex",
          props.class,
        )}
      >
        {renderIcon()}
      </SheetTrigger>
      <SheetContent side="bottom">
        <SheetTitle class="mb-3">{ui.messages().theme.theme}</SheetTitle>
        <div class="max-h-[60vh] overflow-y-auto pr-0.5">
          <ThemeRadioGroup
            preference={theme.preference}
            onSelect={(next) => theme.setPreference(next)}
          />
        </div>
      </SheetContent>
    </Sheet>
  );

  return (
    <Switch>
      <Match when={mode() === "inline"}>
        <div class={cn("max-h-80 overflow-y-auto pr-0.5", props.class)}>
          <ThemeRadioGroup
            preference={theme.preference}
            onSelect={(next) => theme.setPreference(next)}
          />
        </div>
      </Match>
      <Match when={mode() === "popover"}>{renderPopover(false)}</Match>
      <Match when={mode() === "sheet"}>{renderSheet(false)}</Match>
      <Match when={mode() === "auto"}>
        <>
          {renderPopover(true)}
          {renderSheet(true)}
        </>
      </Match>
    </Switch>
  );
}
