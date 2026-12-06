import { For, Match, Show, Switch, type JSX } from "solid-js";
import { PALETTES, THEMES, type ThemePreference } from "../../themes/index.js";
import { cn } from "../cn.js";
import { IconCheck, IconMonitor, IconMoon, IconSun } from "../icons.js";
import { buttonVariants } from "../primitives/button.js";
import { Popover, PopoverContent, PopoverTrigger } from "../primitives/popover.js";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "../primitives/sheet.js";
import { createTheme } from "./create-theme.js";

interface ThemeOption {
  readonly id: ThemePreference;
  readonly label: string;
  readonly swatches: readonly [string, string, string];
}

const THEME_OPTIONS: readonly ThemeOption[] = [
  {
    id: "system",
    label: "System",
    swatches: [
      PALETTES["tokyo-night"].colors.background,
      PALETTES.light.colors.background,
      PALETTES["tokyo-night"].colors.primary,
    ],
  },
  ...THEMES,
];

/** Props for {@link ThemeSwitcher}. */
export interface ThemeSwitcherProps {
  /** Additional classes merged onto both desktop and mobile trigger buttons. */
  class?: string;
  /** Horizontal alignment of the desktop popover relative to its trigger. @default "end" */
  align?: "start" | "end";
}

function ThemeRadioGroup(props: {
  preference: () => ThemePreference;
  onSelect: (next: ThemePreference) => void;
}): JSX.Element {
  return (
    <div role="radiogroup" aria-label="Theme" class="flex flex-col gap-1">
      <For each={THEME_OPTIONS}>
        {(option) => {
          const isSelected = () => props.preference() === option.id;
          return (
            <button
              type="button"
              role="radio"
              aria-checked={isSelected()}
              onClick={() => props.onSelect(option.id)}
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
                {option.label}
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

/** Responsive theme selector using a desktop {@link Popover} and a mobile bottom {@link Sheet}. */
export function ThemeSwitcher(props: ThemeSwitcherProps): JSX.Element {
  const theme = createTheme();

  const renderIcon = (): JSX.Element => (
    <Switch fallback={<IconMoon size={16} />}>
      <Match when={theme.preference() === "system"}>
        <IconMonitor size={16} />
      </Match>
      <Match when={theme.resolved() === "light"}>
        <IconSun size={16} />
      </Match>
    </Switch>
  );

  return (
    <>
      <Popover placement={props.align === "start" ? "bottom-start" : "bottom-end"}>
        <PopoverTrigger
          aria-label="Change theme"
          class={cn(
            buttonVariants({ variant: "ghost", size: "icon" }),
            "hidden md:inline-flex",
            props.class,
          )}
        >
          {renderIcon()}
        </PopoverTrigger>
        <PopoverContent aria-label="Theme" class="w-56 p-2">
          <ThemeRadioGroup
            preference={theme.preference}
            onSelect={(next) => theme.setPreference(next)}
          />
        </PopoverContent>
      </Popover>

      <Sheet>
        <SheetTrigger
          aria-label="Select theme"
          class={cn(
            buttonVariants({ variant: "ghost", size: "icon" }),
            "inline-flex md:hidden",
            props.class,
          )}
        >
          {renderIcon()}
        </SheetTrigger>
        <SheetContent side="bottom">
          <SheetTitle class="mb-3">Theme</SheetTitle>
          <ThemeRadioGroup
            preference={theme.preference}
            onSelect={(next) => theme.setPreference(next)}
          />
        </SheetContent>
      </Sheet>
    </>
  );
}
