import { cn } from "pelen/ui";
import { THEMES } from "pelen/themes";
import { For, type Component, type JSX } from "solid-js";
import { Dynamic } from "solid-js/web";

export interface ThemeStripProps {
  /** Preview rendered once per theme. Each instance owns its own state. */
  preview: Component;
  class?: string;
}

/**
 * Renders the same preview side by side in Tokyo Night, Rosé Pine, and Light using scoped
 * `data-theme` containers (every `pelen/themes` token is defined per `[data-theme]`).
 */
export function ThemeStrip(props: ThemeStripProps): JSX.Element {
  return (
    <div class={cn("grid gap-4 md:grid-cols-3", props.class)}>
      <For each={THEMES}>
        {(theme) => (
          <div
            data-theme={theme.id}
            class={cn("flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-background text-foreground", theme.scheme === "dark" && "dark")}
            style={{ "color-scheme": theme.scheme }}
          >
            <div class="flex items-center justify-between border-b border-border px-3 py-2">
              <span class="text-xs font-medium text-muted-foreground">{theme.label}</span>
              <span class="flex gap-1" aria-hidden="true">
                <For each={theme.swatches}>
                  {(color) => <span class="size-2.5 rounded-full border border-border" style={{ background: color }} />}
                </For>
              </span>
            </div>
            <div class="relative flex min-h-40 flex-1 items-center justify-center overflow-x-auto p-4">
              <Dynamic component={props.preview} />
            </div>
          </div>
        )}
      </For>
    </div>
  );
}
